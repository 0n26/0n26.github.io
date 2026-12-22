// Типы и форматирование админ-агрегатов. Раньше это был единый ответ
// GET /api/admin/analytics; теперь те же блоки разделены по разделам
// админки (overview/catalog/system), клиент и нормализация — в admin.ts.
//
// Счётчики здесь — number | null: null значит «backend поле не отдал»
// (старая версия, битый блок), а настоящий 0 остаётся нулём. UI обязан
// показывать null прочерком/«нет данных», а не выдуманным нулём.

/** Счётчик админки: null — данных нет, 0 — честный ноль. */
export type Count = number | null;

/** Прогресс полного курсорного перечисления источника по фазам пересборки. */
export interface SourceRebuildProgress {
  cursor: Count;
  cycle: Count;
  exhausted: boolean;
  seen: Count;
  total: number | null;
  updatedAt: string | null;
  cycleCompletedAt?: string | null;
  fullCycleDueAt?: string | null;
  deltaCheckedAt?: string | null;
}

/**
 * Проверка полноты каталога из админ-аналитики backend: вердикт и
 * сверка цифр карточек/релизов по источникам. Полный цикл источника
 * завершён при исчерпанном перечислении или цикле втором и выше.
 */
export interface CatalogCompleteness {
  verdict: 'complete' | 'enumerating' | 'degraded' | 'no-snapshot';
  sourcesActive: Count;
  sourcesFullCycleDone: Count;
  enumerating: string[];
  degraded: string[];
  disabled: string[];
  cards: Count;
  releases: Count;
  uniqueTitles: number | null;
  metadataGap: number | null;
  missingMeta: number | null;
  matched: number | null;
  unmatched: number | null;
  backlog: Count;
  queuePending: Count;
  titlesWithoutReleases: Count;
  perSource: {
    source: string;
    releases: Count;
    titles: Count;
    seen: number | null;
    total: number | null;
    coveragePercent: number | null;
    cycle: number | null;
    exhausted: boolean;
    fullCycleDone: boolean;
    degraded: boolean;
    disabled: boolean;
    queuePending: Count;
    links: Count;
  }[];
}

export const COMPLETENESS_LABELS: Record<CatalogCompleteness['verdict'], string> = {
  complete: 'Каталог полный',
  enumerating: 'Идёт перечисление',
  degraded: 'Есть деградация',
  'no-snapshot': 'Снимка нет',
};

export interface AnalyticsSourceRow {
  source: string;
  releases: Count;
  titles: Count;
  voices: Count;
  inSnapshot: boolean;
  degraded: boolean;
  /** Источник отключён из пересборки (AnimeGO): не деградация. */
  disabled?: boolean;
  rebuild?: SourceRebuildProgress | null;
  lastError: { message: string; at: string } | null;
}

export interface AnalyticsVoiceRow {
  id: string;
  name: string;
  titles: Count;
  releases: Count;
  sources: string[];
}

export interface VoiceRegistrySummary {
  studios: Count; tracks: Count; dubTracks: Count; subsTracks: Count;
  ambiguous: Count; checkedTitles: Count; titlesTotal: Count;
  coveragePercent: number | null; degradedTitles: Count; degraded: boolean;
  lastCheckedAt: string | null; cycle: Count; lastBatchMs: Count;
  listedTitleVoices: Count; playableTitleVoices: Count; episodes: Count;
  /** Предохранитель реестра; null — backend ещё не отдаёт бюджет. */
  budget: {
    day: string | null;
    mode: 'normal' | 'slowed' | 'paused';
    rowsReadUsed: Count; rowsReadLimit: Count;
    rowsWrittenUsed: Count; rowsWrittenLimit: Count;
    titlesToday: Count;
    pausedUntil: string | null;
    projectedExhaustionAt: string | null;
    avgRowsWrittenPerTitle: Count;
    /** Цена тайтла в строках чтения; null — backend ещё не отдаёт. */
    avgRowsReadPerTitle: Count;
    /** Неизменных тайтлов за сутки UTC (diff-пропуски реестра). */
    unchangedTitlesToday: Count;
    /** Текущий потолок батча фазы реестра. */
    batchCeiling: Count;
  } | null;
}

export interface AnalyticsProviderRow {
  provider: string;
  attempts: Count;
  successes: Count;
  failures: Count;
  cacheHits: Count;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastCode: string | null;
  countingSince: string | null;
}

export interface MatchingQuality {
  knownReleases: Count;
  linkedPercent: number | null;
  autoPercent: number | null;
  manualPercent: number | null;
  lowConfidence: Count;
  lowConfidencePercent: number | null;
  confidenceBuckets: { key: string; count: Count }[];
  queueResolutionPercent: number | null;
  pendingPercent: number | null;
  oldestPendingAt: string | null;
  pendingOlderThan7Days: Count;
  pendingOlderThan30Days: Count;
  titlesWithReleasesPercent: number | null;
}

export interface CatalogAnalytics {
  snapshot: {
    present: boolean;
    version: number | null;
    builtAt: string | null;
    ageSeconds: number | null;
    titles: Count;
    releases: Count;
    titlesWithoutReleases: Count;
    sources: string[];
    degraded: string[];
    stats: {
      releases: Count; matched: Count; queued: Count; unmatched: Count;
      uniqueTitles?: Count; missingMeta?: Count;
      backlog?: Count; backlogSource?: string | null;
    } | null;
    byStatus: { key: string; count: Count }[];
    byType: { key: string; count: Count }[];
    /** Последняя фаза и её цена; null или нет поля: backend ещё не отдаёт. */
    phase?: {
      mode: string;
      checked: Count; unchanged: Count; changed: Count;
      newLinks: Count; queueRechecked: Count;
      metaFetched: Count; descriptions: Count;
      kvWrites: Count; subrequests: Count;
      at: string | null;
    } | null;
    /** Наборы шардов снимка; нет поля: backend ещё не отдаёт. */
    shards?: {
      dataset: string;
      shards: Count; bytes: Count; entries: Count;
      legacyBytes: Count;
      previousGeneration: boolean;
    }[];
  };
  sources: AnalyticsSourceRow[];
  /** null — backend ещё не отдаёт блок полноты (старая версия). */
  completeness: CatalogCompleteness | null;
  voices: { distinct: Count; releasesWithVoice: Count; top: AnalyticsVoiceRow[]; registry?: VoiceRegistrySummary | null };
  matching: {
    queue: {
      total: Count; pending: Count; resolved: Count; rejected: Count;
      bySource: { source: string; total: Count; pending: Count; resolved: Count; rejected: Count }[];
    };
    links: {
      total: Count; auto: Count; manual: Count; distinctTitles: Count;
      avgConfidence: number | null;
      bySource: {
        source: string; total: Count; auto: Count; manual: Count; titles: Count;
        avgConfidence?: number | null; lowConfidence?: Count;
        linkedPercent?: number | null;
      }[];
    };
    /** Качество связок долями; optional — старый backend без блока читается. */
    quality?: MatchingQuality | null;
  };
  errors: { source: string; message: string; at: string }[];
  providers: { items: AnalyticsProviderRow[] };
}

export interface AdminAnalytics {
  generatedAt: string;
  catalog: CatalogAnalytics | null;
  users: {
    total: Count; developers?: Count; admins: Count; moderators?: Count;
    members: Count; shikimoriLinked: Count;
  } | null;
  sessions: {
    total: Count; active: Count; expired: Count;
    usersWithActiveSessions: Count; expiringWithin7Days: Count;
  } | null;
  invites: {
    total: Count; active: Count; used: Count; revoked: Count; expired: Count;
    developers?: Count; admins: Count; moderators?: Count; members: Count;
  } | null;
  unavailableBlocks: string[];
  gaps: string[];
}

export const PROVIDER_LABELS: Record<string, string> = {
  native: 'Родные релизы',
  'stream-cache': 'Кэш потока',
  kodik: 'Kodik',
  cdnvideohub: 'CDNVideoHub',
  sibnet: 'Sibnet',
};

export function providerLabel(provider: string): string {
  return PROVIDER_LABELS[provider] ?? provider;
}

/** Доля успехов провайдера в процентах; null — попыток ещё не было. */
export function successRate(row: Pick<AnalyticsProviderRow, 'attempts' | 'successes'>): number | null {
  if (!row.attempts || row.successes === null) return null;
  return Math.round((row.successes / row.attempts) * 100);
}

/** Возраст снимка человеческим текстом. */
export function formatAge(ageSeconds: number | null): string {
  if (ageSeconds === null || !Number.isFinite(ageSeconds)) return '—';
  if (ageSeconds < 60) return `${ageSeconds} с назад`;
  const minutes = Math.floor(ageSeconds / 60);
  if (minutes < 60) return `${minutes} мин назад`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} ч ${minutes % 60} мин назад`;
  return `${Math.floor(hours / 24)} дн назад`;
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('ru-RU', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

export function formatCount(value: Count | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return value.toLocaleString('ru-RU');
}

/** Размер в байтах человеческим текстом (КБ/МБ/ГБ, десятичные). */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—';
  if (bytes < 1000) return `${bytes} Б`;
  const units = ['КБ', 'МБ', 'ГБ', 'ТБ'];
  let value = bytes;
  let unit = 'Б';
  for (const next of units) {
    if (value < 1000) break;
    value /= 1000;
    unit = next;
  }
  return `${value.toLocaleString('ru-RU', { maximumFractionDigits: value >= 100 ? 0 : 1 })} ${unit}`;
}

/** Доля от лимита процентами; null, если лимит неизвестен. */
export function percentOfLimit(used: number | null | undefined, limit: Count | undefined): string | null {
  if (used === null || used === undefined || !limit) return null;
  const percent = (used / limit) * 100;
  return `${percent.toLocaleString('ru-RU', { maximumFractionDigits: percent >= 10 ? 0 : 2 })}% лимита`;
}

/** Процент с одним знаком; null/мусор — честный прочерк. */
export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${value.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%`;
}
