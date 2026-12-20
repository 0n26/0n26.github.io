// Типы и форматирование админ-агрегатов. Раньше это был единый ответ
// GET /api/admin/analytics; теперь те же блоки разделены по разделам
// админки (overview/catalog/system), клиент и нормализация — в admin.ts.

/** Прогресс полного курсорного перечисления источника по фазам пересборки. */
export interface SourceRebuildProgress {
  cursor: number;
  cycle: number;
  exhausted: boolean;
  seen: number;
  total: number | null;
  updatedAt: string;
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
  sourcesActive: number;
  sourcesFullCycleDone: number;
  enumerating: string[];
  degraded: string[];
  disabled: string[];
  cards: number;
  releases: number;
  uniqueTitles: number | null;
  metadataGap: number | null;
  missingMeta: number | null;
  matched: number | null;
  unmatched: number | null;
  backlog: number;
  queuePending: number;
  titlesWithoutReleases: number;
  perSource: {
    source: string;
    releases: number;
    titles: number;
    seen: number | null;
    total: number | null;
    coveragePercent: number | null;
    cycle: number | null;
    exhausted: boolean;
    fullCycleDone: boolean;
    degraded: boolean;
    disabled: boolean;
    queuePending: number;
    links: number;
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
  releases: number;
  titles: number;
  voices: number;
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
  titles: number;
  releases: number;
  sources: string[];
}

export interface AnalyticsProviderRow {
  provider: string;
  attempts: number;
  successes: number;
  failures: number;
  cacheHits: number;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastCode: string | null;
  countingSince: string | null;
}

export interface MatchingQuality {
  knownReleases: number;
  linkedPercent: number | null;
  autoPercent: number | null;
  manualPercent: number | null;
  lowConfidence: number;
  lowConfidencePercent: number | null;
  confidenceBuckets: { key: string; count: number }[];
  queueResolutionPercent: number | null;
  pendingPercent: number | null;
  oldestPendingAt: string | null;
  pendingOlderThan7Days: number;
  pendingOlderThan30Days: number;
  titlesWithReleasesPercent: number | null;
}

export interface CatalogAnalytics {
  snapshot: {
    present: boolean;
    version: number | null;
    builtAt: string | null;
    ageSeconds: number | null;
    titles: number;
    releases: number;
    titlesWithoutReleases: number;
    sources: string[];
    degraded: string[];
    stats: {
      releases: number; matched: number; queued: number; unmatched: number;
      uniqueTitles?: number; missingMeta?: number;
      backlog?: number; backlogSource?: string | null;
    } | null;
    byStatus: { key: string; count: number }[];
    byType: { key: string; count: number }[];
  };
  sources: AnalyticsSourceRow[];
  /** null — backend ещё не отдаёт блок полноты (старая версия). */
  completeness: CatalogCompleteness | null;
  voices: { distinct: number; releasesWithVoice: number; top: AnalyticsVoiceRow[] };
  matching: {
    queue: {
      total: number; pending: number; resolved: number; rejected: number;
      bySource: { source: string; total: number; pending: number; resolved: number; rejected: number }[];
    };
    links: {
      total: number; auto: number; manual: number; distinctTitles: number;
      avgConfidence: number | null;
      bySource: {
        source: string; total: number; auto: number; manual: number; titles: number;
        avgConfidence?: number | null; lowConfidence?: number;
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
    total: number; developers?: number; admins: number; moderators?: number;
    members: number; shikimoriLinked: number;
  } | null;
  sessions: {
    total: number; active: number; expired: number;
    usersWithActiveSessions: number; expiringWithin7Days: number;
  } | null;
  invites: {
    total: number; active: number; used: number; revoked: number; expired: number;
    developers?: number; admins: number; moderators?: number; members: number;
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
  if (!row.attempts) return null;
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

export function formatCount(value: number): string {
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
export function percentOfLimit(used: number | null | undefined, limit: number): string | null {
  if (used === null || used === undefined || !limit) return null;
  const percent = (used / limit) * 100;
  return `${percent.toLocaleString('ru-RU', { maximumFractionDigits: percent >= 10 ? 0 : 2 })}% лимита`;
}

/** Процент с одним знаком; null/мусор — честный прочерк. */
export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${value.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%`;
}
