// Чистые сводки настроек приложения (ADR 0024, этап 4): пакеты и их
// офлайн-доступность, storage estimate/quota/persistent, классификация
// кэшей, состояние обновления и план сброса оболочки. Компонент —
// src/ui/AppSettings.tsx (ленивый чанк профиля), исполнитель действий —
// стабильный SW-роутер public/sw.js.
import {
  PWA_GENERATION_CACHE_PREFIX,
  PWA_META_CACHE,
  PWA_PACKAGES,
  formatBytes,
  type PwaPackage,
  type ReleaseManifest,
} from './pwa-core';

export const PACKAGE_LABELS: Record<PwaPackage, string> = {
  core: 'Оболочка',
  routes: 'Разделы',
  fonts: 'Шрифты',
  player: 'Плеер',
  scene3d: '3D-сцена',
  deferred: 'Админка и изменения',
};

export interface PackageSummary {
  package: PwaPackage;
  label: string;
  required: boolean;
  sizeBytes: number;
  assets: number;
  /** Доступен офлайн на устройстве сейчас. */
  offline: boolean;
  /** Честное состояние: готов / догружается / нет / неизвестно. */
  state: 'ready' | 'downloading' | 'missing' | 'unknown';
}

/**
 * Пакеты активной сборки: обязательные офлайн, если активная генерация
 * есть; player/scene3d — по optionalReady указателя. Без manifest или
 * активной генерации состояние честно unknown, а не выдуманный размер.
 */
export function summarizePackages(input: {
  manifest: ReleaseManifest | null;
  hasActiveGeneration: boolean;
  optionalReady?: Partial<Record<'player' | 'scene3d' | 'deferred', boolean>>;
  optionalStatus?: string | null;
  /** false — service worker недоступен: состояние пакетов неизвестно. */
  hasServiceWorker?: boolean;
}): PackageSummary[] {
  const { manifest } = input;
  return PWA_PACKAGES.map((pkg) => {
    const assets = manifest?.assets.filter((a) => a.package === pkg) ?? [];
    const required = pkg === 'core' || pkg === 'routes' || pkg === 'fonts';
    let state: PackageSummary['state'] = 'unknown';
    if (manifest && input.hasActiveGeneration) {
      if (required) state = 'ready';
      else if (input.optionalReady?.[pkg as 'player' | 'scene3d' | 'deferred']) state = 'ready';
      else if (input.optionalStatus === 'downloading') state = 'downloading';
      else state = 'missing';
    } else if (manifest && input.hasServiceWorker !== false) {
      state = 'missing';
    }
    return {
      package: pkg,
      label: PACKAGE_LABELS[pkg],
      required,
      sizeBytes: assets.reduce((sum, a) => sum + a.size, 0),
      assets: assets.length,
      offline: state === 'ready',
      state,
    };
  });
}

export type CacheKind = 'shell' | 'catalog' | 'posters' | 'other';

export function classifyCache(name: string): CacheKind {
  if (name === PWA_META_CACHE || name.startsWith(PWA_GENERATION_CACHE_PREFIX)) return 'shell';
  if (name === 'anhub-catalog-v1' || name === 'anhub-catalog-v2') return 'catalog';
  if (name.startsWith('anhub-posters-')) return 'posters';
  return 'other';
}

/**
 * Сброс оболочки атомарный: сначала текущая сборка заново ставится и
 * проверяется (staging обязательных пакетов), и только потом удаляются
 * остальные генерации. При сбое staging рабочая оболочка и указатель
 * остаются на месте. Каталог, постеры и сессия не трогаются.
 * Возвращает кэши к удалению после проверенной замены keepBuildId.
 */
export function planShellReset(
  cacheNames: readonly string[],
  keepBuildId: string,
): string[] {
  const keep = `${PWA_GENERATION_CACHE_PREFIX}${keepBuildId}`;
  // Указатель (meta) не удаляется, а переписывается на единственную
  // активную генерацию; удаляются только остальные генерации.
  return cacheNames.filter(
    (name) => name.startsWith(PWA_GENERATION_CACHE_PREFIX) && name !== keep,
  );
}

export interface StorageSummary {
  usageBytes: number | null;
  quotaBytes: number | null;
  /** Доля занятой квоты 0..1; null без честных чисел. */
  usageRatio: number | null;
  persistent: boolean | null;
  usageLabel: string;
  quotaLabel: string;
}

export function summarizeStorage(input: {
  usage?: number | null;
  quota?: number | null;
  persistent?: boolean | null;
}): StorageSummary {
  const usage = typeof input.usage === 'number' && Number.isFinite(input.usage)
    ? Math.max(0, input.usage) : null;
  const quota = typeof input.quota === 'number' && Number.isFinite(input.quota) && input.quota > 0
    ? input.quota : null;
  return {
    usageBytes: usage,
    quotaBytes: quota,
    usageRatio: usage !== null && quota !== null ? Math.min(1, usage / quota) : null,
    persistent: input.persistent ?? null,
    usageLabel: usage === null ? 'нет данных' : formatBytes(usage),
    quotaLabel: quota === null ? 'нет данных' : formatBytes(quota),
  };
}

export type UpdateStatusKind =
  | 'unknown' | 'checking' | 'downloading' | 'ready' | 'available' | 'error' | 'current';

export interface UpdateStatusSummary {
  kind: UpdateStatusKind;
  label: string;
  deltaBytes: number | null;
}

/** Состояние обновления из состояния SW для настроек, без выдумок. */
export function summarizeUpdateStatus(state: {
  status?: string | null;
  available?: { version: string; deltaBytes: number; ready: boolean } | null;
  error?: string | null;
  lastCheckedAt?: number | null;
} | null): UpdateStatusSummary {
  if (!state) return { kind: 'unknown', label: 'Состояние обновления пока неизвестно', deltaBytes: null };
  if (state.status === 'error' || state.error) {
    return {
      kind: 'error',
      label: state.error ?? 'Не удалось подготовить обновление',
      deltaBytes: state.available?.deltaBytes ?? null,
    };
  }
  if (state.status === 'downloading') {
    return {
      kind: 'downloading',
      label: 'Скачиваем обновление фоном',
      deltaBytes: state.available?.deltaBytes ?? null,
    };
  }
  if (state.available?.ready) {
    return {
      kind: 'ready',
      label: `Обновление ${state.available.version} скачано и проверено`,
      deltaBytes: state.available.deltaBytes,
    };
  }
  if (state.available) {
    return {
      kind: 'available',
      label: `Доступна версия ${state.available.version}`,
      deltaBytes: state.available.deltaBytes,
    };
  }
  if (state.status === 'checking') {
    return { kind: 'checking', label: 'Проверяем обновления…', deltaBytes: null };
  }
  return {
    kind: 'current',
    label: state.lastCheckedAt
      ? 'Установлена актуальная версия'
      : 'Обновлений не найдено',
    deltaBytes: null,
  };
}

/** Время каталога для настроек: когда копия записана и её версия. */
export function catalogTimeLabel(input: {
  storedAt?: string | null;
  builtAt?: string | null;
  version?: number | null;
  total?: number | null;
} | null, now: number): string {
  if (!input || (!input.storedAt && !input.builtAt)) {
    return 'Офлайн-копия каталога ещё не сохранена';
  }
  const stamp = input.storedAt ?? input.builtAt;
  const time = stamp ? Date.parse(stamp) : NaN;
  const when = Number.isFinite(time)
    ? new Intl.DateTimeFormat('ru-RU', {
      day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
    }).format(new Date(time))
    : 'время неизвестно';
  const ageMin = Number.isFinite(time) ? Math.max(0, Math.round((now - time) / 60_000)) : null;
  const age = ageMin === null ? ''
    : ageMin < 1 ? ' · только что'
      : ageMin < 60 ? ` · ${ageMin} мин назад`
        : ageMin < 60 * 24 ? ` · ${Math.round(ageMin / 60)} ч назад`
          : ` · ${Math.round(ageMin / (60 * 24))} дн назад`;
  const version = input.version ? ` · версия каталога ${input.version}` : '';
  const total = input.total ? ` · ${input.total.toLocaleString('ru-RU')} тайтлов` : '';
  return `Каталог сохранён ${when}${age}${version}${total}`;
}

export function channelLabel(channel: string | null | undefined, betaHost: boolean): string {
  if (channel === 'beta' || betaHost) return 'beta (предварительный)';
  if (channel === 'stable') return 'stable (основной)';
  return 'нет данных';
}
