// Локальный кэш каталога в браузере: весь снимок каталога в IndexedDB,
// контроль версии лёгким запросом, фоновое обновление при новой версии.
//
// Почему IndexedDB, а не Cache Storage (как оболочка и постеры в SW):
// снимок — структурированные данные (тысячи карточек), по которым клиент
// сам ищет, фильтрует и листает; Cache Storage хранит HTTP-ответы по URL
// и годится для страниц/картинок, но не для запроса по данным. Карточки и метаданные
// пишутся одной транзакцией: читатель никогда не видит полуобновлённый
// каталог, а дельта трогает только изменившиеся карточки. Постеры остаются в SW-кэше anhub-posters-v2,
// страницы тайтла/расписания — в SW-кэше anhub-catalog-v2 (офлайн-запасной
// путь), stream/auth/admin/видео не кэшируются нигде.
//
// Сохраняем только общие метаданные по allowlist, без raw-полей, ссылок
// на потоки и личных данных. При выходе эта копия остаётся; локальное
// хранилище не является границей авторизации.
import { ApiError } from './api';
import {
  CATALOG_LITE_FORMAT, fetchCatalogDelta, fetchCatalogSnapshot, fetchCatalogVersion,
  type CanonicalTitle, type CatalogDeltaResponse, type CatalogSnapshotResponse,
  type CatalogVersionResponse, type LiteDict,
} from './catalog';
import { CATALOG_DB_NAME, CATALOG_DB_VERSION } from './schemas';

/** Локальная копия снимка каталога целиком. */
export interface CatalogSnapshotData {
  version: number;
  builtAt: string | null;
  sources: string[];
  degraded: string[];
  /** Lite-копия имён источников не хранит, только число деградировавших. */
  degradedCount?: number;
  /** Формат, которым копия скачана; нет — копия прежнего формата. */
  format?: string | null;
  /** Append-only словарь lite: размеры уходят в запрос дельты. */
  liteDict?: LiteDict | null;
  total: number;
  items: CanonicalTitle[];
  /** Когда копия записана в этот браузер (ISO). */
  storedAt: string;
}

/**
 * Состояние локальной копии для индикатора:
 * - loading: локальной копии ещё нет, качаем первый снимок;
 * - checking: копия на экране, проверяем версию на сервере;
 * - current: версия совпала с серверной, каталог актуален;
 * - updating: на сервере новее, качаем снимок фоном, на экране старая копия;
 * - offline: сети нет, на экране локальная копия;
 * - stale: сервер недоступен/ответил ошибкой (500 и т.п.), на экране
 *   локальная копия, проверка повторится позже — каталог не ломается;
 * - unavailable: копии нет и скачать не вышло (экран уйдёт в запасной путь).
 */
export type CatalogCacheState =
  | 'loading' | 'checking' | 'current' | 'updating' | 'offline' | 'stale' | 'unavailable';

export interface CatalogCacheStatus {
  state: CatalogCacheState;
  /** Версия копии на экране; null — копии ещё нет. */
  version: number | null;
  builtAt: string | null;
  /** Версия на сервере, если проверка её узнала и она новее локальной. */
  remoteVersion?: number | null;
}

/**
 * Период фоновой проверки версии, пока открыт каталог: 15 минут вместо
 * прежних 5 — version poll был крупнейшей отдельной статьёй Workers
 * requests в модели 1000 DAU. Открытие, возврат фокуса/видимости и
 * online проверяют сразу, поэтому свежесть для активного участника
 * не страдает; в hidden таймер не срабатывает.
 */
export const CATALOG_VERSION_CHECK_MS = 15 * 60_000;

/** Задержка следующей периодической проверки: период ±20% jitter. */
export function catalogVersionCheckDelayMs(random: () => number = Math.random): number {
  const value = Math.min(1, Math.max(0, random()));
  return Math.round(CATALOG_VERSION_CHECK_MS * (0.8 + 0.4 * value));
}

/**
 * Защита от шторма триггеров: focus/visible/online могут прийти пачкой,
 * проверка не чаще раза в минуту по триггерам (периодическая и при
 * открытии идут своим путём, параллельный sync и так отсекается).
 */
export const CATALOG_VERSION_TRIGGER_MIN_GAP_MS = 60_000;

export function shouldRunTriggeredVersionCheck(
  lastCheckAt: number | null,
  now: number,
): boolean {
  return lastCheckAt === null
    || now - lastCheckAt >= CATALOG_VERSION_TRIGGER_MIN_GAP_MS;
}

/** Версия из ответа backend: число или цифровая строка; мусор — null. */
export function normalizeCatalogVersion(raw: unknown): number | null {
  const value = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : raw;
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function validCatalogItem(value: unknown): value is CanonicalTitle {
  if (!value || typeof value !== 'object') return false;
  const item = value as CanonicalTitle;
  return Number.isSafeInteger(item.shikimoriId) && item.shikimoriId > 0
    && Boolean(item.titles && typeof item.titles === 'object' && !Array.isArray(item.titles))
    && [item.titles.ru, item.titles.en, item.titles.original].every((v) => v == null || typeof v === 'string')
    && Array.isArray(item.genres) && item.genres.every((g) => typeof g === 'string')
    && Array.isArray(item.releases) && item.releases.every((release) => release && typeof release.source === 'string')
    && (item.type == null || typeof item.type === 'string')
    && (item.status == null || typeof item.status === 'string');
}

/** Ответ snapshot → локальная копия; битая форма — null, копию не трогаем. */
export function snapshotFromResponse(
  raw: CatalogSnapshotResponse | null | undefined,
  storedAt = new Date().toISOString(),
): CatalogSnapshotData | null {
  if (!raw || !Array.isArray(raw.items)) return null;
  const version = normalizeCatalogVersion(raw.version);
  if (version === null) return null;
  const items = raw.items;
  if (!Number.isSafeInteger(raw.total) || raw.total !== items.length
    || !items.every(validCatalogItem)
    || new Set(items.map((item) => item.shikimoriId)).size !== items.length) return null;
  return {
    version,
    builtAt: typeof raw.builtAt === 'string' ? raw.builtAt : null,
    sources: Array.isArray(raw.sources) ? raw.sources.filter((s) => typeof s === 'string') : [],
    degraded: Array.isArray(raw.degraded) ? raw.degraded.filter((s) => typeof s === 'string') : [],
    degradedCount: typeof raw.degradedCount === 'number' ? raw.degradedCount : undefined,
    format: typeof raw.format === 'string' ? raw.format : null,
    liteDict: raw.liteDict ?? null,
    total: raw.total,
    items,
    storedAt,
  };
}

/** Локальная копия из IndexedDB: та же проверка формы, что у ответа сети. */
export function normalizeStoredSnapshot(raw: unknown): CatalogSnapshotData | null {
  if (!raw || typeof raw !== 'object') return null;
  const stored = raw as Partial<CatalogSnapshotData>;
  const snapshot = snapshotFromResponse(
    stored as CatalogSnapshotResponse,
    typeof stored.storedAt === 'string' ? stored.storedAt : new Date(0).toISOString(),
  );
  return snapshot;
}

// --- хранилище снимка ---

export interface CatalogSnapshotMeta {
  storedAt: string | null;
  builtAt: string | null;
  version: number | null;
  total: number | null;
}

export interface CatalogSnapshotStore {
  read(): Promise<CatalogSnapshotData | null>;
  /** Только метаданные снимка, без чтения всех карточек (настройки PWA). */
  readMeta?(): Promise<CatalogSnapshotMeta | null>;
  write(snapshot: CatalogSnapshotData): Promise<void>;
  /** Записать только изменившиеся карточки дельты и метаданные версии. */
  writeDelta?(snapshot: CatalogSnapshotData, delta: CatalogDeltaResponse): Promise<void>;
}

/**
 * Применение дельты к локальной копии. Чистая функция: любая нестыковка
 * цепочки версий, счётчиков, дублей или итогового total — null, вызывающий
 * уходит в полную загрузку, старая копия не трогается. Порядок: существующие
 * карточки сохраняют позицию, удалённые вырезаются, новые добавляются в
 * конец в порядке шагов.
 */
export function applyCatalogDelta(
  local: CatalogSnapshotData,
  delta: CatalogDeltaResponse | null | undefined,
  storedAt = new Date().toISOString(),
): CatalogSnapshotData | null {
  if (!delta || delta.status !== 'ok' || !Array.isArray(delta.steps)) return null;
  if (delta.fromVersion !== local.version) return null;
  const toVersion = normalizeCatalogVersion(delta.toVersion);
  if (toVersion === null || toVersion <= local.version) return null;
  if (normalizeCatalogVersion(delta.version) !== toVersion) return null;
  const byId = new Map(local.items.map((item) => [item.shikimoriId, item]));
  const order = local.items.map((item) => item.shikimoriId);
  let expectedFrom = local.version;
  for (const step of delta.steps) {
    if (!step || step.fromVersion !== expectedFrom
      || !Array.isArray(step.upserts) || !Array.isArray(step.deletedIds)
      || step.upsertCount !== step.upserts.length
      || step.deletedCount !== step.deletedIds.length) return null;
    const upsertIds = new Set<number>();
    for (const item of step.upserts) {
      if (!validCatalogItem(item) || upsertIds.has(item.shikimoriId)) return null;
      upsertIds.add(item.shikimoriId);
    }
    const deletedIds = new Set(step.deletedIds);
    if (deletedIds.size !== step.deletedIds.length
      || step.deletedIds.some((id) => typeof id !== 'number' || upsertIds.has(id))) return null;
    for (const id of step.deletedIds) {
      if (byId.delete(id)) order.splice(order.indexOf(id), 1);
    }
    for (const item of step.upserts) {
      if (!byId.has(item.shikimoriId)) order.push(item.shikimoriId);
      byId.set(item.shikimoriId, item);
    }
    expectedFrom = step.toVersion;
  }
  if (expectedFrom !== toVersion) return null;
  const items = order.map((id) => byId.get(id)!).filter(Boolean);
  if (typeof delta.total !== 'number' || items.length !== delta.total) return null;
  return {
    version: toVersion,
    builtAt: typeof delta.builtAt === 'string' ? delta.builtAt : local.builtAt,
    sources: Array.isArray(delta.sources)
      ? delta.sources.filter((source) => typeof source === 'string') : local.sources,
    degraded: Array.isArray(delta.degraded)
      ? delta.degraded.filter((source) => typeof source === 'string') : local.degraded,
    degradedCount: typeof delta.degradedCount === 'number'
      ? delta.degradedCount : local.degradedCount,
    format: typeof delta.format === 'string' ? delta.format : local.format ?? null,
    liteDict: delta.liteDict ?? local.liteDict ?? null,
    total: delta.total,
    items,
    storedAt,
  };
}

const DB_NAME = CATALOG_DB_NAME;
const DB_VERSION = CATALOG_DB_VERSION;
const TITLES_STORE_NAME = 'titles';
const META_STORE_NAME = 'meta';
const RECORD_KEY = 'current';

interface CatalogMetaRecord {
  version: number;
  builtAt: string | null;
  sources: string[];
  degraded: string[];
  degradedCount?: number;
  format?: string | null;
  liteDict?: LiteDict | null;
  total: number;
  order: number[];
  storedAt: string;
}

function metaOf(snapshot: CatalogSnapshotData): CatalogMetaRecord {
  return {
    version: snapshot.version,
    builtAt: snapshot.builtAt,
    sources: snapshot.sources,
    degraded: snapshot.degraded,
    degradedCount: snapshot.degradedCount,
    format: snapshot.format ?? null,
    liteDict: snapshot.liteDict ?? null,
    total: snapshot.total,
    order: snapshot.items.map((item) => item.shikimoriId),
    storedAt: snapshot.storedAt,
  };
}

interface OpenedDb {
  db: IDBDatabase;
  /** База новее этой версии приложения: читаем, но не перезаписываем. */
  readOnly: boolean;
}

async function openDb(): Promise<OpenedDb> {
  const { migratePublicCatalog } = await import('./catalog-public');
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB недоступна'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      const tx = request.transaction;
      if (!db.objectStoreNames.contains(TITLES_STORE_NAME)) {
        db.createObjectStore(TITLES_STORE_NAME, { keyPath: 'shikimoriId' });
      }
      if (!db.objectStoreNames.contains(META_STORE_NAME)) {
        db.createObjectStore(META_STORE_NAME);
      }
      if (tx && event.oldVersion > 0) migratePublicCatalog(db, tx, event.oldVersion, normalizeStoredSnapshot, metaOf);
    };
    request.onsuccess = () => {
      const db = request.result;
      // Другая вкладка с новой версией базы не должна висеть на blocked:
      // закрываем соединение по её запросу апгрейда.
      db.onversionchange = () => db.close();
      resolve({ db, readOnly: false });
    };
    request.onerror = () => {
      // Downgrade после rollback: база уже новее DB_VERSION, открыть её
      // с понижением версии нельзя (VersionError) и затирать нельзя.
      // Открываем существующую версию как есть и читаем копию, если
      // store-ы на месте; записи такой базы эта версия не трогает.
      if (request.error?.name === 'VersionError') {
        const existing = indexedDB.open(DB_NAME);
        existing.onsuccess = () => {
          const db = existing.result;
          db.onversionchange = () => db.close();
          resolve({ db, readOnly: true });
        };
        existing.onerror = () => reject(
          existing.error ?? new Error('IndexedDB open failed'),
        );
        existing.onblocked = () => reject(new Error('IndexedDB blocked'));
        return;
      }
      reject(request.error ?? new Error('IndexedDB open failed'));
    };
    request.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
}

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB tx failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB tx aborted'));
  });
}

/**
 * IndexedDB-хранилище v3: только общие метаданные, карточки по shikimoriId + метаданные с порядком.
 * Полная замена и дельта — одна транзакция на оба store, читатель видит
 * либо старую, либо новую версию целиком. Сбой IndexedDB (приватный режим,
 * квота, блокировка) не роняет каталог: read отдаёт null, write молча не
 * сохраняет — экран работает на снимке из памяти. Копия также держится в
 * памяти вкладки: переходы Каталог/Рекомендации/Лента не перечитывают и
 * не десериализуют весь каталог заново.
 */
export function createIndexedDbCatalogStore(): CatalogSnapshotStore {
  let memory: CatalogSnapshotData | null = null;
  const persist = async (snapshot: CatalogSnapshotData, delta?: CatalogDeltaResponse) => {
    if (memory && memory.version > snapshot.version) return;
    try {
      const { publicCatalogSnapshot, publicCatalogCard } = await import('./catalog-public');
      const clean = publicCatalogSnapshot(snapshot);
      if (memory && memory.version > clean.version) return;
      memory = clean;
      const { db, readOnly } = await openDb();
      try {
        if (readOnly) return;
        const tx = db.transaction([TITLES_STORE_NAME, META_STORE_NAME], 'readwrite');
        const titles = tx.objectStore(TITLES_STORE_NAME);
        const metaStore = tx.objectStore(META_STORE_NAME);
        const done = txDone(tx);
        // Подписываемся сразу: ошибка запроса может прервать транзакцию до await done.
        void done.catch(() => {});
        try {
          const current = await idbRequest(metaStore.get(RECORD_KEY)) as CatalogMetaRecord | undefined;
          if (current && current.version > snapshot.version) {
            // Другая вкладка уже записала более новую копию: не откатываем БД.
            if (memory === clean) memory = null;
            await done;
            return;
          }
          if (delta && current?.version === delta.fromVersion && current.format === snapshot.format) {
            for (const step of delta.steps) {
              for (const id of step.deletedIds) titles.delete(id);
              for (const item of step.upserts) titles.put(publicCatalogCard(item));
            }
          } else {
            // База дельты поменялась в другой вкладке: пишем проверенный полный снимок.
            titles.clear();
            for (const item of clean.items) titles.put(item);
          }
          metaStore.put(metaOf(clean), RECORD_KEY);
          await done;
        } catch (error) {
          try { tx.abort(); } catch { /* уже завершилась */ }
          await done.catch(() => {});
          throw error;
        }
      } finally { db.close(); }
    } catch { /* квота/приватный режим: актуальная копия в памяти */ }
  };
  return {
    async read() {
      if (memory) return memory;
      try {
        const { db } = await openDb();
        try {
          const tx = db.transaction([TITLES_STORE_NAME, META_STORE_NAME], 'readonly');
          const [meta, titles] = await Promise.all([
            idbRequest(tx.objectStore(META_STORE_NAME).get(RECORD_KEY)) as Promise<CatalogMetaRecord | undefined>,
            idbRequest(tx.objectStore(TITLES_STORE_NAME).getAll()) as Promise<CanonicalTitle[]>,
          ]);
          if (!meta || !Array.isArray(meta.order)) return null;
          const byId = new Map(titles.map((item) => [item.shikimoriId, item]));
          const items = meta.order.map((id) => byId.get(id)).filter(Boolean) as CanonicalTitle[];
          if (items.length !== meta.total || items.length !== titles.length) return null;
          const snapshot = normalizeStoredSnapshot({ ...meta, items });
          if (!snapshot) return null;
          const { publicCatalogSnapshot } = await import('./catalog-public');
          memory = publicCatalogSnapshot(snapshot);
          return memory;
        } finally {
          db.close();
        }
      } catch {
        return null;
      }
    },
    async readMeta() {
      if (memory) {
        return {
          storedAt: memory.storedAt, builtAt: memory.builtAt,
          version: memory.version, total: memory.total,
        };
      }
      try {
        const { db } = await openDb();
        try {
          const tx = db.transaction([META_STORE_NAME], 'readonly');
          const meta = await idbRequest(
            tx.objectStore(META_STORE_NAME).get(RECORD_KEY),
          ) as CatalogMetaRecord | undefined;
          if (!meta) return null;
          return {
            storedAt: typeof meta.storedAt === 'string' ? meta.storedAt : null,
            builtAt: typeof meta.builtAt === 'string' ? meta.builtAt : null,
            version: typeof meta.version === 'number' ? meta.version : null,
            total: typeof meta.total === 'number' ? meta.total : null,
          };
        } finally {
          db.close();
        }
      } catch {
        return null;
      }
    },
    write: (snapshot) => persist(snapshot),
    writeDelta: (snapshot, delta) => persist(snapshot, delta),
  };
}

let defaultStore: CatalogSnapshotStore | null = null;
export function catalogSnapshotStore(): CatalogSnapshotStore {
  defaultStore ??= createIndexedDbCatalogStore();
  return defaultStore;
}

// --- локальный поиск и фильтры: зеркало backend filterTitles + search ---

export interface LocalCatalogFilters {
  q?: string;
  year?: string;
  type?: string;
  genre?: string;
  status?: string;
  /** Типы, которые надо исключить (пресет онгоингов сезона: pv/cm/music). */
  excludeTypes?: readonly string[];
}

/**
 * Фильтры без поискового запроса: год равенством, тип/статус/жанр без
 * учёта регистра, порядок снимка. Индекс для этого не нужен, поэтому
 * первый экран каталога и смена фильтров не строят его синхронно на всём
 * снимке; q здесь игнорируется — поиск живёт в ленивом catalog-search.ts
 * и вызывающий обязан не показывать результат без запроса как результат
 * поиска, пока индекс не готов.
 */
export function filterCatalogItemsByFacets(
  items: CanonicalTitle[],
  filters: LocalCatalogFilters,
): CanonicalTitle[] {
  const year = filters.year ? Number(filters.year) : null;
  const type = filters.type?.toLowerCase() ?? null;
  const genre = filters.genre?.toLowerCase() ?? null;
  const status = filters.status?.toLowerCase() ?? null;
  const excludeTypes = filters.excludeTypes?.length
    ? new Set(filters.excludeTypes.map((t) => t.toLowerCase()))
    : null;
  if (year === null && !type && !genre && !status && !excludeTypes) return items;
  return items.filter((title) => {
    if (year !== null && title.year !== year) return false;
    if (type && title.type?.toLowerCase() !== type) return false;
    if (excludeTypes?.has(title.type?.toLowerCase() ?? '')) return false;
    if (status && title.status?.toLowerCase() !== status) return false;
    if (genre && !title.genres.some((g) => g.toLowerCase() === genre)) return false;
    return true;
  });
}

// --- синхронизация: проверка версии и фоновое обновление ---

export interface CatalogSyncDeps {
  store: CatalogSnapshotStore;
  fetchVersion?: () => Promise<CatalogVersionResponse>;
  fetchSnapshot?: () => Promise<CatalogSnapshotResponse>;
  fetchDelta?: (fromVersion: number, dict?: LiteDict | null) => Promise<CatalogDeltaResponse>;
  /** navigator.onLine в момент сбоя: отличает офлайн от ошибки сервера. */
  isOnline?: () => boolean;
  onStatus?: (status: CatalogCacheStatus) => void;
}

export interface CatalogSyncResult {
  /** Копия для экрана после синхронизации; null — копии нет вовсе. */
  snapshot: CatalogSnapshotData | null;
  status: CatalogCacheStatus;
  /** Ошибка, если синхронизация не удалась (401 пробрасывается вызывающему). */
  error: unknown;
}

function statusOf(
  state: CatalogCacheState,
  snapshot: CatalogSnapshotData | null,
  remoteVersion?: number | null,
): CatalogCacheStatus {
  return {
    state,
    version: snapshot?.version ?? null,
    builtAt: snapshot?.builtAt ?? null,
    remoteVersion: remoteVersion ?? null,
  };
}

function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

function failureState(error: unknown, isOnline: () => boolean): 'offline' | 'stale' {
  if (!isOnline()) return 'offline';
  if (error instanceof ApiError && error.code === 'network_error') return 'offline';
  return 'stale';
}

/**
 * Проверка версии и обновление локальной копии.
 *
 * Локальная копия (если есть) остаётся на экране весь процесс: сначала
 * лёгкий запрос версии, при новой версии — дельта изменившихся карточек
 * (или полный снимок фоном) и атомарная замена в IndexedDB. Ошибка сети/500 на любом шаге копию
 * не теряет и не портит: состояние offline/stale, следующая проверка
 * повторит. Версия сервера ниже локальной (eventual consistency KV,
 * откат) копию не даунгрейдит. 401 — сессия истекла: ошибка возвращается
 * вызывающему, каталог без сессии не показываем.
 */
export async function syncCatalogSnapshot(
  local: CatalogSnapshotData | null,
  deps: CatalogSyncDeps,
): Promise<CatalogSyncResult> {
  const fetchVersion = deps.fetchVersion ?? fetchCatalogVersion;
  const fetchSnapshot = deps.fetchSnapshot ?? fetchCatalogSnapshot;
  const fetchDelta = deps.fetchDelta ?? fetchCatalogDelta;
  const isOnline = deps.isOnline
    ?? (() => typeof navigator === 'undefined' || navigator.onLine);
  const emit = (status: CatalogCacheStatus) => deps.onStatus?.(status);

  emit(statusOf(local ? 'checking' : 'loading', local));
  let remote: CatalogVersionResponse;
  try {
    remote = await fetchVersion();
  } catch (error) {
    if (isUnauthorized(error)) {
      return { snapshot: local, status: statusOf('unavailable', local), error };
    }
    // 500/нет сети на проверке версии: локальная копия продолжает работать,
    // контроль версии не ломается — повторим по расписанию/фокусу/online.
    const state = local ? failureState(error, isOnline) : 'unavailable';
    const status = statusOf(state, local);
    emit(status);
    return { snapshot: local, status, error };
  }

  const remoteVersion = normalizeCatalogVersion(remote?.version);
  if (remoteVersion === null) {
    const status = statusOf(local ? 'stale' : 'unavailable', local);
    emit(status);
    return { snapshot: local, status, error: new Error('catalog version invalid') };
  }
  // Копия прежнего формата при опубликованном lite один раз перекачивается
  // полностью даже на той же версии: в ней лежат релизы с источниками, а
  // lite-дельта от неё не строится. Дальше живут lite-дельты.
  const formatMigration = Boolean(local)
    && remote?.format === CATALOG_LITE_FORMAT
    && local!.format !== CATALOG_LITE_FORMAT;
  if (local && !formatMigration
    && remoteVersion <= local.version) {
    // Серверная версия та же (или ниже из-за eventual consistency):
    // локальная копия актуальна, тяжёлый снимок не качаем.
    const status = statusOf('current', local, remoteVersion);
    emit(status);
    return { snapshot: local, status, error: null };
  }

  emit(statusOf(local ? 'updating' : 'loading', local, remoteVersion));
  // Сначала дельта: изменившиеся карточки вместо всего снимка. Любой
  // отказ дельты (история кончилась, слишком большая, битая форма) —
  // честный откат на полную загрузку частями ниже.
  if (local && !formatMigration && typeof remote.deltaFromVersion === 'number'
    && remote.deltaFromVersion <= local.version) {
    try {
      const delta = await fetchDelta(local.version, local.liteDict ?? null);
      const applied = applyCatalogDelta(local, delta);
      if (applied && applied.version >= (remoteVersion ?? applied.version)) {
        if (deps.store.writeDelta) await deps.store.writeDelta(applied, delta);
        else await deps.store.write(applied);
        const stored = await deps.store.read();
        const latest = stored && stored.version > applied.version ? stored : applied;
        const status = statusOf('current', latest, latest.version);
        emit(status);
        return { snapshot: latest, status, error: null };
      }
    } catch (error) {
      if (isUnauthorized(error)) {
        return { snapshot: local, status: statusOf('unavailable', local), error };
      }
      /* дельта недоступна: полная загрузка ниже */
    }
  }
  let downloaded: CatalogSnapshotData | null;
  try {
    downloaded = snapshotFromResponse(await fetchSnapshot());
  } catch (error) {
    if (isUnauthorized(error)) {
      return { snapshot: local, status: statusOf('unavailable', local), error };
    }
    const state = local ? failureState(error, isOnline) : 'unavailable';
    const status = statusOf(state, local, remoteVersion);
    emit(status);
    return { snapshot: local, status, error };
  }
  if (!downloaded || downloaded.version < remoteVersion || (local && !formatMigration && downloaded.version < local.version)) {
    // Битый ответ или снимок старше локального (гонка фаз): копию не трогаем.
    const status = statusOf(local ? 'stale' : 'unavailable', local, remoteVersion);
    emit(status);
    return { snapshot: local, status, error: new Error('snapshot response invalid') };
  }

  await deps.store.write(downloaded);
  const stored = await deps.store.read();
  const latest = stored && stored.version > downloaded.version ? stored : downloaded;
  const status = statusOf('current', latest, latest.version);
  emit(status);
  return { snapshot: latest, status, error: null };
}

/** Текст индикатора версии каталога; null — показывать нечего. */
export function catalogCacheStatusLabel(status: CatalogCacheStatus): string | null {
  const v = status.version !== null ? `v${status.version}` : null;
  switch (status.state) {
    case 'loading':
      return 'Загружаем каталог…';
    case 'checking':
      return v ? `Каталог ${v} · проверяем обновления…` : 'Проверяем обновления каталога…';
    case 'current':
      return v ? `Каталог ${v} · актуален` : null;
    case 'updating':
      return status.remoteVersion
        ? `Обновляем каталог до v${status.remoteVersion}…`
        : 'Обновляем каталог…';
    case 'offline':
      return v ? `Офлайн · локальная копия каталога ${v}` : 'Офлайн · локальной копии каталога ещё нет';
    case 'stale':
      return v
        ? `Не удалось проверить обновления · локальная копия каталога ${v}`
        : 'Не удалось загрузить каталог';
    case 'unavailable':
      return null;
    default:
      return null;
  }
}
