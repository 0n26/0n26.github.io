// Чистое ядро полной PWA (ADR 0024, этап 2): release manifest, план
// staging-дельты, указатель поколений, безопасная точка применения и
// multi-tab лидерство. Исполнитель — стабильный SW-роутер public/sw.js:
// он не может импортировать TS, поэтому алгоритмы продублированы там с
// SYNC-комментариями, а расхождение констант/ключевых правил ловят тесты
// (tests/pwa-core.test.ts, tests/sw-rules.test.ts). Менеджер страницы
// (src/app/pwa-update.tsx, ленивый чанк) использует этот модуль напрямую.
//
// Поколение (generation) — полностью проверенный набор ассетов одной
// сборки в отдельном Cache Storage. На устройстве живут активная и
// предыдущая генерации (+ готовая pending до применения); каталог
// (IndexedDB + anhub-catalog-v2) и постеры поколениями не трогаются.

import { STORAGE_KEYS } from './schemas';

export const PWA_META_CACHE = 'anhub-pwa-meta-v1';
export const PWA_GENERATION_CACHE_PREFIX = 'anhub-gen-';
export const PWA_POINTER_PATH = '/__anhub/pwa-pointer.json';
export const PWA_MANIFEST_PATH = '/__anhub/release-manifest.json';
export const RELEASE_MANIFEST_URL = '/release-manifest.json';
export const PWA_BROADCAST_CHANNEL = 'anhub-pwa-update';
export const PWA_LOCK_NAME = 'anhub-pwa-update';
/** Запусков новой генерации без подтверждения boot до авто-rollback. */
export const PWA_BOOT_MAX_ATTEMPTS = 2;
/** Параллельность скачивания ассетов staging: быстро, но не шторм. */
export const PWA_DOWNLOAD_CONCURRENCY = 4;

export const PWA_PACKAGES = ['core', 'routes', 'player', 'scene3d', 'fonts', 'deferred'] as const;
export type PwaPackage = (typeof PWA_PACKAGES)[number];
export const PWA_REQUIRED_PACKAGES: readonly PwaPackage[] = ['core', 'routes', 'fonts'];
export const PWA_OPTIONAL_PACKAGES: readonly PwaPackage[] = ['player', 'scene3d', 'deferred'];

export interface ReleaseAsset {
  path: string;
  sha256: string;
  size: number;
  package: PwaPackage;
  required: boolean;
}

export interface ReleaseManifest {
  version: string;
  buildId: string;
  channel: 'stable' | 'beta';
  builtAt: string;
  apiContract: number;
  schemas: Record<string, number>;
  assets: ReleaseAsset[];
}

const SHA256_RE = /^[0-9a-f]{64}$/;

/**
 * Строгая валидация manifest с сервера: битый/подменённый файл не должен
 * приводить к staging мусора. Пути — только same-origin абсолютные без
 * traversal и query; хэш — SHA-256 hex; пакеты — известный набор;
 * обязательность согласована с пакетом; index.html обязан быть в core.
 */
export function validateReleaseManifest(raw: unknown): ReleaseManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (typeof m.version !== 'string' || !m.version) return null;
  if (typeof m.buildId !== 'string' || !m.buildId || m.buildId.length > 128) return null;
  if (m.channel !== 'stable' && m.channel !== 'beta') return null;
  if (typeof m.builtAt !== 'string' || !Number.isFinite(Date.parse(m.builtAt))) return null;
  if (typeof m.apiContract !== 'number' || !Number.isInteger(m.apiContract)) return null;
  if (!m.schemas || typeof m.schemas !== 'object' || Array.isArray(m.schemas)) return null;
  for (const value of Object.values(m.schemas as Record<string, unknown>)) {
    if (typeof value !== 'number' || !Number.isInteger(value)) return null;
  }
  if (!Array.isArray(m.assets) || m.assets.length === 0) return null;
  const seen = new Set<string>();
  const assets: ReleaseAsset[] = [];
  for (const item of m.assets) {
    if (!item || typeof item !== 'object') return null;
    const a = item as Record<string, unknown>;
    if (typeof a.path !== 'string' || !a.path.startsWith('/') || a.path.startsWith('//')) return null;
    if (a.path.includes('..') || a.path.includes('?') || a.path.includes('#')
      || a.path.includes('\\')) return null;
    if (seen.has(a.path)) return null;
    seen.add(a.path);
    if (typeof a.sha256 !== 'string' || !SHA256_RE.test(a.sha256)) return null;
    if (typeof a.size !== 'number' || !Number.isInteger(a.size) || a.size < 0) return null;
    if (!PWA_PACKAGES.includes(a.package as PwaPackage)) return null;
    const pkg = a.package as PwaPackage;
    const required = PWA_REQUIRED_PACKAGES.includes(pkg);
    if (a.required !== required) return null;
    assets.push({ path: a.path, sha256: a.sha256, size: a.size, package: pkg, required });
  }
  const index = assets.find((a) => a.path === '/index.html');
  if (!index || index.package !== 'core') return null;
  if (!assets.some((a) => a.package === 'core') || !assets.some((a) => a.package === 'routes')) {
    return null;
  }
  return {
    version: m.version,
    buildId: m.buildId,
    channel: m.channel,
    builtAt: m.builtAt,
    apiContract: m.apiContract,
    schemas: m.schemas as Record<string, number>,
    assets,
  };
}

/** Имя кэша генерации: buildId санитизируется, канал разделяет указатели. */
export function generationCacheName(buildId: string): string {
  const safe = buildId.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 80);
  return `${PWA_GENERATION_CACHE_PREFIX}${safe}`;
}

export function isGenerationCache(name: string): boolean {
  return name.startsWith(PWA_GENERATION_CACHE_PREFIX);
}

// ---------------------------------------------------------------------------
// План staging: что переносится по хэшу без сети, что качается.
// ---------------------------------------------------------------------------

export interface StagingPlan {
  /** Ассеты, чьё содержимое уже есть локально (по SHA-256). */
  transfer: ReleaseAsset[];
  /** Ассеты, которые надо скачать и проверить. */
  download: ReleaseAsset[];
  /** Размер дельты по сети, байты. */
  deltaBytes: number;
  /** Полный размер пакета(ов) плана, байты. */
  totalBytes: number;
}

/**
 * Дельта считается по хэшам, а не именам: ассет переносится, если его
 * SHA-256 есть среди локально доступных (активная+предыдущая генерации,
 * legacy-оболочка), даже под другим путём. packages ограничивает план:
 * обязательные пакеты — условие готовности, player/scene3d — фоном после.
 */
export function planStaging(
  manifest: ReleaseManifest,
  localHashes: ReadonlySet<string>,
  packages: readonly PwaPackage[],
): StagingPlan {
  const transfer: ReleaseAsset[] = [];
  const download: ReleaseAsset[] = [];
  for (const asset of manifest.assets) {
    if (!packages.includes(asset.package)) continue;
    if (localHashes.has(asset.sha256)) transfer.push(asset);
    else download.push(asset);
  }
  return {
    transfer,
    download,
    deltaBytes: download.reduce((sum, a) => sum + a.size, 0),
    totalBytes: [...transfer, ...download].reduce((sum, a) => sum + a.size, 0),
  };
}

/** Проверка скачанного/перенесённого ассета: размер и SHA-256 точно. */
export function verifyAssetBytes(
  asset: Pick<ReleaseAsset, 'sha256' | 'size'>,
  actualSize: number,
  actualSha256: string,
): boolean {
  return actualSize === asset.size && actualSha256 === asset.sha256;
}

// ---------------------------------------------------------------------------
// Указатель поколений: атомарные переходы чистой функцией.
// ---------------------------------------------------------------------------

export interface PwaPointer {
  channel: 'stable' | 'beta' | null;
  active: string | null;
  previous: string | null;
  /** Полностью проверенный staging, ждёт применения. */
  pending: string | null;
  /** Сборка, чей запуск не подтвердился: не предлагать до новой/ремонта. */
  failedBuildId: string | null;
  boot: { buildId: string; attempts: number; confirmed: boolean } | null;
  optionalReady: Record<string, Partial<Record<'player' | 'scene3d' | 'deferred', boolean>>>;
  lastCheckedAt: number;
  available: {
    version: string;
    buildId: string;
    deltaBytes: number;
    optionalDeltaBytes: number;
  } | null;
  lastError: string | null;
}

export function emptyPointer(): PwaPointer {
  return {
    channel: null,
    active: null,
    previous: null,
    pending: null,
    failedBuildId: null,
    boot: null,
    optionalReady: {},
    lastCheckedAt: 0,
    available: null,
    lastError: null,
  };
}

const POINTER_KNOWN_KEYS = new Set([
  'channel', 'active', 'previous', 'pending', 'failedBuildId', 'boot',
  'optionalReady', 'lastCheckedAt', 'available', 'lastError',
]);

export function normalizePointer(raw: unknown): PwaPointer {
  const base = emptyPointer();
  if (!raw || typeof raw !== 'object') return base;
  const p = raw as Partial<PwaPointer>;
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
  // Downgrade: неизвестные поля указателя новой версии сохраняются при
  // перезаписи старой, переходы указателя их пробрасывают spread-ом.
  const preserved = Object.fromEntries(
    Object.entries(raw as Record<string, unknown>)
      .filter(([key]) => !POINTER_KNOWN_KEYS.has(key)),
  );
  return {
    ...preserved,
    channel: p.channel === 'stable' || p.channel === 'beta' ? p.channel : null,
    active: str(p.active),
    previous: str(p.previous),
    pending: str(p.pending),
    failedBuildId: str(p.failedBuildId),
    boot: p.boot && typeof p.boot === 'object' && str(p.boot.buildId)
      ? {
        buildId: p.boot.buildId,
        attempts: Math.max(0, Math.floor(Number(p.boot.attempts) || 0)),
        confirmed: p.boot.confirmed === true,
      }
      : null,
    optionalReady: p.optionalReady && typeof p.optionalReady === 'object'
      ? p.optionalReady as PwaPointer['optionalReady']
      : {},
    lastCheckedAt: Math.max(0, Number(p.lastCheckedAt) || 0),
    available: p.available && typeof p.available === 'object' && str(p.available.buildId)
      ? {
        version: String(p.available.version ?? ''),
        buildId: p.available.buildId,
        deltaBytes: Math.max(0, Number(p.available.deltaBytes) || 0),
        optionalDeltaBytes: Math.max(0, Number(p.available.optionalDeltaBytes) || 0),
      }
      : null,
    lastError: str(p.lastError),
  } as PwaPointer;
}

/** Staging проверен: pending готов к применению, активная не тронута. */
export function markPendingReady(pointer: PwaPointer, manifest: ReleaseManifest,
  deltaBytes: number, optionalDeltaBytes: number): PwaPointer {
  return {
    ...pointer,
    channel: manifest.channel,
    pending: manifest.buildId,
    available: {
      version: manifest.version,
      buildId: manifest.buildId,
      deltaBytes,
      optionalDeltaBytes,
    },
    lastError: null,
  };
}

/**
 * Атомарное применение: pending становится активной, прежняя активной —
 * предыдущей (rollback), boot новой ждёт подтверждения запуском.
 * Первая генерация (active нет) boot не требует: страница уже работает.
 */
export function applyPending(pointer: PwaPointer): PwaPointer {
  if (!pointer.pending || pointer.pending === pointer.active) {
    return { ...pointer, pending: null, available: null };
  }
  return {
    ...pointer,
    previous: pointer.active,
    active: pointer.pending,
    pending: null,
    available: null,
    boot: pointer.active
      ? { buildId: pointer.pending, attempts: 1, confirmed: false }
      : null,
    lastError: null,
  };
}

/** Приложение запустилось на активной генерации: boot подтверждён. */
export function confirmBoot(pointer: PwaPointer, buildId: string): PwaPointer {
  if (!pointer.boot || pointer.boot.buildId !== pointer.active || buildId !== pointer.active) return pointer;
  return { ...pointer, boot: { ...pointer.boot, confirmed: true }, failedBuildId: null };
}

/**
 * Навигация при неподтверждённом boot: считаем попытки; после лимита —
 * rollback на предыдущую, битая сборка помечается failed и не предлагается
 * снова до следующей сборки или явного ремонта.
 */
export function registerBootAttempt(pointer: PwaPointer): { pointer: PwaPointer; rolledBack: boolean } {
  if (!pointer.boot || pointer.boot.confirmed || pointer.boot.buildId !== pointer.active) {
    return { pointer, rolledBack: false };
  }
  const attempts = pointer.boot.attempts + 1;
  if (attempts <= PWA_BOOT_MAX_ATTEMPTS || !pointer.previous) {
    return { pointer: { ...pointer, boot: { ...pointer.boot, attempts } }, rolledBack: false };
  }
  return { pointer: rollbackPointer(pointer), rolledBack: true };
}

/** Откат на предыдущую генерацию; текущая помечается failed. */
export function rollbackPointer(pointer: PwaPointer): PwaPointer {
  if (!pointer.previous) return pointer;
  return {
    ...pointer,
    failedBuildId: pointer.active,
    active: pointer.previous,
    previous: null,
    pending: null,
    available: null,
    boot: null,
    lastError: 'Новая версия не запустилась, вернули предыдущую.',
  };
}

/**
 * Какие кэши генераций можно удалить: всё, кроме активной, предыдущей и
 * pending. Каталог/постеры/meta сюда не попадают по построению (другой
 * префикс). protect — идущий staging, его кэш не трогаем.
 */
export function planGenerationCleanup(
  cacheNames: readonly string[],
  pointer: PwaPointer,
  protectBuildId: string | null = null,
): string[] {
  const keep = new Set(
    [pointer.active, pointer.previous, pointer.pending, protectBuildId]
      .filter((id): id is string => Boolean(id))
      .map(generationCacheName),
  );
  return cacheNames.filter((name) => isGenerationCache(name) && !keep.has(name));
}

// ---------------------------------------------------------------------------
// Безопасная точка применения и multi-tab лидерство.
// ---------------------------------------------------------------------------

export interface SafePointSignals {
  /** Видео играет или на паузе посреди просмотра. */
  watching: boolean;
  /** Есть несохранённый ввод (грязная форма/фокус в поле ввода). */
  dirtyForm: boolean;
  /** Идёт админское действие (aria-busy) на админском маршруте. */
  adminBusy: boolean;
}

export type SafePointBlock = 'watching' | 'dirty-form' | 'admin-busy' | null;

/** Обновление не применяется посреди просмотра, формы или админки. */
export function safePointBlock(signals: SafePointSignals): SafePointBlock {
  if (signals.watching) return 'watching';
  if (signals.adminBusy) return 'admin-busy';
  if (signals.dirtyForm) return 'dirty-form';
  return null;
}

export const SAFE_POINT_MESSAGES: Record<Exclude<SafePointBlock, null>, string> = {
  watching: 'Обновление применится после просмотра или при следующем запуске — перезагрузка сейчас не нужна.',
  'dirty-form': 'Есть несохранённый ввод: обновление применится при следующем запуске.',
  'admin-busy': 'Идёт действие в админке: обновление применится при следующем запуске.',
};

/**
 * Fallback-лидерство без Web Locks. Один общий ключ localStorage гонку
 * не решает: две вкладки одновременно видят его свободным и обе пишут
 * себя. Поэтому каждая вкладка пишет intent в свой ключ
 * anhub.pwa.lock.<owner>, ждёт окно выборов и побеждает самая ранняя
 * живая запись (startedAt, затем owner для детерминированности).
 * Общий ключ anhub.pwa.lock сохраняется как claim победителя для
 * вкладок предыдущей версии, которые intent-ключи не знают.
 */
export interface TabLockRecord {
  owner: string;
  startedAt: number;
  expiresAt: number;
}

export function parseTabLockRecord(raw: string | null): TabLockRecord | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<TabLockRecord>;
    if (typeof value.owner !== 'string' || !value.owner
      || typeof value.expiresAt !== 'number'
      || !Number.isFinite(value.expiresAt)) return null;
    return {
      owner: value.owner,
      // Записи предыдущей версии startedAt не несут: срок минус TTL.
      startedAt: typeof value.startedAt === 'number'
        && Number.isFinite(value.startedAt)
        ? value.startedAt
        : value.expiresAt - PWA_TAB_LOCK_TTL_MS,
      expiresAt: value.expiresAt,
    };
  } catch {
    return null;
  }
}

export function canAcquireTabLock(
  current: TabLockRecord | null,
  owner: string,
  now: number,
): boolean {
  if (!current) return true;
  if (current.owner === owner) return true;
  return current.expiresAt <= now;
}

/** Победитель выборов среди intent-записей: самая ранняя живая. */
export function tabLockWinner(
  records: readonly (TabLockRecord | null)[],
  now: number,
): TabLockRecord | null {
  const alive = records.filter(
    (record): record is TabLockRecord => Boolean(record && record.expiresAt > now),
  );
  alive.sort((a, b) => a.startedAt - b.startedAt
    || a.owner.localeCompare(b.owner));
  return alive[0] ?? null;
}

/**
 * Heartbeat продлевает только свой lock: чужой живой lock не
 * перезаписывается, потерянный свой не воскресает.
 */
export function heartbeatTabLock(
  current: TabLockRecord | null,
  owner: string,
  now: number,
): TabLockRecord | null {
  if (!current || current.owner !== owner) return null;
  return { ...current, expiresAt: now + PWA_TAB_LOCK_TTL_MS };
}

/**
 * Таймаут ответа SW по действию. Служебные get-state/boot-ok и переворот
 * указателя apply/rollback обязаны отвечать быстро: старый service
 * worker предыдущей оболочки на сообщения не отвечает вовсе, и ожидание
 * в 120 секунд блокировало применение нового роутера кнопкой и вешало
 * настройки приложения. Длинный таймаут — только скачиванию staging.
 */
export function swMessageTimeoutMs(action: string): number {
  if (action === 'get-state' || action === 'boot-ok') return 3_000;
  if (action === 'apply' || action === 'rollback') return 10_000;
  return 120_000;
}

export const PWA_TAB_LOCK_KEY = STORAGE_KEYS.tabLock;
export const PWA_TAB_LOCK_TTL_MS = 30_000;
/** Окно выборов fallback-lock: intent-ы одновременных вкладок видны всем. */
export const PWA_TAB_LOCK_ELECTION_MS = 60;

/** Человеческий размер дельты для prompt: КБ/МБ, без ложной точности. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 КБ';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1).replace('.', ',')} МБ`;
}

/** Прогресс скачивания 0..1; дельта 0 — сразу готово. */
export function downloadProgress(downloadedBytes: number, deltaBytes: number): number {
  if (deltaBytes <= 0) return 1;
  return Math.min(1, Math.max(0, downloadedBytes / deltaBytes));
}
