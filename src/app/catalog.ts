// Клиент каталога AnHub (этап 3, 0N2-15/16/17/18/19/20, очередь 0N2-75).
// Контракт — STAGE3-BACKEND-NOTES.md: канонический тайтл по Shikimori ID,
// источники подключаются релизами, сессия обязательна для всех запросов.
// Пересборка плеера: тайтл отдаёт озвучки без дублей (voices), серии и поток
// запрашиваются по озвучке; источник и провайдер в UI не показываются,
// цепочка источников исчерпывается на backend.
import { ApiError, apiRequest, gatewayUrl } from './api';

// Активные источники каталога; AnimeGO отключён (подпись ниже осталась
// для строки disabled в админ-аналитике и исторических данных).
export type SourceId = 'aniliberty' | 'animevost' | 'animelib' | 'yummy';

export interface Titles {
  ru: string | null;
  en: string | null;
  original: string | null;
}

export interface Release {
  source: SourceId | string;
  sourceId: string;
  dubLabel: string | null;
  episodesTotal: number | null;
  posterUrl: string | null;
  year: number | null;
  type: string | null;
  updatedAt: string | null;
  scheduleDay: number | null;
}

/** Озвучка тайтла для плеера: без дублей, без указания источника. */
export interface Voice {
  id: string;
  name: string;
  episodeCount: number;
}

export interface CanonicalTitle {
  shikimoriId: number;
  titles: Titles;
  posterUrl: string | null;
  year: number | null;
  type: string | null;
  genres: string[];
  rating: number | null;
  status: string | null;
  episodes: number | null;
  episodesAired: number | null;
  nextEpisodeAt: string | null;
  /**
   * Описание с Shikimori: backend чистит BBCode/HTML до plain text
   * (абзацы — пустая строка) и отдаёт только в ответе тайтла, в списке
   * каталога поля нет. null/отсутствие — описания ещё нет, страница
   * просто не показывает блок.
   */
  description?: string | null;
  releases: Release[];
  /** Озвучки для встроенного плеера; может отсутствовать до деплоя backend. */
  voices?: Voice[];
  /**
   * Кадры Shikimori (абсолютные URL) для заставки плеера до первого старта;
   * может отсутствовать или быть пустым до деплоя backend.
   */
  screenshots?: string[];
}

export interface CatalogPage {
  version: number | string;
  builtAt: string | null;
  sources?: string[];
  degraded?: string[];
  total: number;
  limit: number;
  offset: number;
  items: CanonicalTitle[];
}

export interface CatalogFilters {
  q?: string;
  year?: string;
  type?: string;
  genre?: string;
  status?: string;
  limit?: number;
  offset?: number;
}

export interface ScheduleItem {
  shikimoriId: number;
  titles: Titles;
  posterUrl: string | null;
  nextEpisodeAt: string;
  episodes: number | null;
  episodesAired: number | null;
  releases: { source: string; sourceId: string; dubLabel: string | null }[];
}

export interface ScheduleResponse {
  version: number | string;
  builtAt: string | null;
  days: { day: number; items: ScheduleItem[] }[];
}

export type StreamKind = 'hls' | 'mp4' | 'embed';

export interface Stream {
  kind: StreamKind;
  url: string;
  quality: number | null;
  label?: string | null;
}

/** Серия выбранной озвучки; потоки запрашиваются отдельно на серию. */
export interface VoiceEpisode {
  number: number;
  title: string | null;
}

/** Сырой поток контракта stream: тип в поле type, качество числом или строкой. */
interface RawStream {
  url?: unknown;
  type?: unknown;
  kind?: unknown;
  quality?: unknown;
  label?: unknown;
}

function streamKind(raw: RawStream, url: string): StreamKind {
  const type = String(raw.type ?? raw.kind ?? '').toLowerCase();
  if (type.includes('hls') || type.includes('m3u8')) return 'hls';
  if (type.includes('mp4')) return 'mp4';
  if (type.includes('embed') || type.includes('iframe')) return 'embed';
  if (/\.m3u8($|\?)/i.test(url)) return 'hls';
  if (/\.mp4($|\?)/i.test(url)) return 'mp4';
  return 'embed';
}

/** Нормализация потоков контракта; битые записи отбрасываются. */
export function normalizeStreams(raw: unknown): Stream[] {
  if (!Array.isArray(raw)) return [];
  const result: Stream[] = [];
  for (const item of raw as RawStream[]) {
    if (!item || typeof item.url !== 'string' || !item.url) continue;
    const qualityRaw = typeof item.quality === 'string'
      ? Number.parseInt(item.quality, 10)
      : item.quality;
    // Относительный /api/... — прокси-поток gateway (Sibnet): video-элементу
    // нужен абсолютный URL, относительный ушёл бы на origin фронтенда.
    const url = item.url.startsWith('/api/') ? `${gatewayUrl()}${item.url}` : item.url;
    result.push({
      kind: streamKind(item, url),
      url,
      quality: typeof qualityRaw === 'number' && Number.isFinite(qualityRaw) && qualityRaw > 0
        ? Math.round(qualityRaw)
        : null,
      label: typeof item.label === 'string' && item.label.trim() ? item.label.trim() : null,
    });
  }
  return result;
}

/**
 * Озвучки без дублей: один id — одна запись; одно имя (без учёта регистра и
 * пробелов) — одна запись с наибольшим числом серий, порядок первой встречи.
 */
export function dedupeVoices(voices: Voice[] | null | undefined): Voice[] {
  if (!voices) return [];
  const byId = new Set<string>();
  const result: Voice[] = [];
  const indexByName = new Map<string, number>();
  for (const voice of voices) {
    if (!voice || typeof voice.id !== 'string' || !voice.id) continue;
    if (byId.has(voice.id)) continue;
    byId.add(voice.id);
    const name = typeof voice.name === 'string' && voice.name.trim() ? voice.name.trim() : 'Озвучка';
    const normalized: Voice = {
      id: voice.id,
      name,
      episodeCount: typeof voice.episodeCount === 'number' && voice.episodeCount > 0
        ? Math.floor(voice.episodeCount)
        : 0,
    };
    const nameKey = name.toLowerCase().replace(/\s+/g, ' ');
    const existing = indexByName.get(nameKey);
    if (existing === undefined) {
      indexByName.set(nameKey, result.length);
      result.push(normalized);
    } else if (normalized.episodeCount > result[existing].episodeCount) {
      result[existing] = normalized;
    }
  }
  return result;
}

export interface MatchCandidate {
  shikimoriId: number;
  name: string | null;
  russian: string | null;
  year: number | null;
  type: string | null;
  /** Число серий карточки; у старых записей очереди может отсутствовать. */
  episodes?: number | null;
  score: number;
}

export type MatchQueueStatus = 'pending' | 'resolved' | 'rejected';

export const MATCH_STATUS_LABELS: Record<MatchQueueStatus, string> = {
  pending: 'Ожидает проверки',
  resolved: 'Связан вручную',
  rejected: 'Отклонён',
};

export function normalizeMatchStatus(value: unknown): MatchQueueStatus {
  return value === 'resolved' || value === 'rejected' ? value : 'pending';
}

/** Решённая запись действий не принимает: backend отвечает 409 already_decided. */
export function matchItemDecided(item: Pick<MatchQueueItem, 'status'>): boolean {
  return item.status !== 'pending';
}

export interface MatchQueueItem {
  source: string;
  sourceId: string;
  release: {
    titles?: Titles;
    year?: number | null;
    type?: string | null;
    episodesTotal?: number | null;
    posterUrl?: string | null;
    dubLabel?: string | null;
  } | null;
  candidates: MatchCandidate[];
  /** Склейка сезонов/коллекция: решение ручное, флаг считает backend. */
  seasonGlue?: boolean;
  glueKind?: 'seasons' | 'collection' | null;
  status: MatchQueueStatus;
  /** Когда запись попала в очередь; null — backend дату не отдал. */
  createdAt: string | null;
  /** Когда запись последний раз менялась (решение меняет updatedAt). */
  updatedAt: string | null;
}

export interface MatchQueuePage {
  /** Всего записей статуса; null — backend не отдал, а не ноль. */
  total: number | null;
  limit: number;
  offset: number;
  /** Навигация от backend; null — старый ответ без поля. */
  page: number | null;
  totalPages: number | null;
  hasPrev: boolean | null;
  hasNext: boolean | null;
  items: MatchQueueItem[];
}

type MatchRaw = Record<string, unknown>;

function matchRecord(value: unknown): MatchRaw {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as MatchRaw) : {};
}
function matchString(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}
function matchNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function normalizeMatchQueueItem(raw: unknown): MatchQueueItem | null {
  const r = matchRecord(raw);
  const source = matchString(r.source);
  const sourceId = matchString(r.sourceId)
    ?? (typeof r.sourceId === 'number' ? String(r.sourceId) : null);
  if (!source || !sourceId) return null;
  const releaseRaw = r.release && typeof r.release === 'object' && !Array.isArray(r.release)
    ? matchRecord(r.release) : null;
  const titlesRaw = releaseRaw ? matchRecord(releaseRaw.titles) : {};
  const candidates = (Array.isArray(r.candidates) ? r.candidates : [])
    .map((candidate): MatchCandidate | null => {
      const c = matchRecord(candidate);
      const shikimoriId = matchNumber(c.shikimoriId);
      if (shikimoriId === null || shikimoriId <= 0) return null;
      return {
        shikimoriId,
        name: matchString(c.name),
        russian: matchString(c.russian),
        year: matchNumber(c.year),
        type: matchString(c.type),
        episodes: matchNumber(c.episodes),
        score: matchNumber(c.score) ?? 0,
      };
    })
    .filter((c): c is MatchCandidate => c !== null);
  return {
    source,
    sourceId,
    release: releaseRaw ? {
      titles: {
        ru: matchString(titlesRaw.ru),
        en: matchString(titlesRaw.en),
        original: matchString(titlesRaw.original),
      },
      year: matchNumber(releaseRaw.year),
      type: matchString(releaseRaw.type),
      episodesTotal: matchNumber(releaseRaw.episodesTotal),
      posterUrl: matchString(releaseRaw.posterUrl),
      dubLabel: matchString(releaseRaw.dubLabel),
    } : null,
    candidates,
    seasonGlue: r.seasonGlue === true,
    glueKind: r.glueKind === 'seasons' || r.glueKind === 'collection' ? r.glueKind : null,
    status: normalizeMatchStatus(r.status),
    createdAt: matchString(r.createdAt),
    updatedAt: matchString(r.updatedAt),
  };
}

export function normalizeMatchQueuePage(raw: unknown): MatchQueuePage {
  const r = matchRecord(raw);
  const items = (Array.isArray(r.items) ? r.items : [])
    .map(normalizeMatchQueueItem)
    .filter((item): item is MatchQueueItem => item !== null);
  return {
    total: matchNumber(r.total),
    limit: matchNumber(r.limit) ?? items.length,
    offset: matchNumber(r.offset) ?? 0,
    page: matchNumber(r.page),
    totalPages: matchNumber(r.totalPages),
    hasPrev: typeof r.hasPrev === 'boolean' ? r.hasPrev : null,
    hasNext: typeof r.hasNext === 'boolean' ? r.hasNext : null,
    items,
  };
}

export type MatchPageSort = 'updated-desc' | 'created-asc' | 'confidence-asc' | 'name';

/**
 * Поиск/фильтр источника/сортировка внутри уже загруженной страницы:
 * backend очереди даёт только status + limit/offset и порядок updatedAt desc,
 * поэтому экран обязан подписывать область «на этой странице».
 */
export function filterMatchPage(
  items: readonly MatchQueueItem[],
  query: string,
  sourceFilter: string,
  sort: MatchPageSort,
): MatchQueueItem[] {
  const q = query.trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (sourceFilter !== 'all' && item.source !== sourceFilter) return false;
    if (!q) return true;
    const haystack = [
      titleName(item.release?.titles),
      item.release?.titles?.en ?? '',
      item.release?.titles?.original ?? '',
      item.source,
      sourceLabel(item.source),
      item.sourceId,
      item.release?.dubLabel ?? '',
      ...item.candidates.flatMap((c) => [
        c.russian ?? '', c.name ?? '', String(c.shikimoriId),
      ]),
    ].join(' ').toLowerCase();
    return haystack.includes(q);
  });
  const time = (value: string | null) => {
    const parsed = value ? Date.parse(value) : NaN;
    return Number.isFinite(parsed) ? parsed : null;
  };
  const bestScore = (item: MatchQueueItem) => item.candidates.length > 0
    ? Math.max(...item.candidates.map((c) => c.score)) : null;
  return [...filtered].sort((a, b) => {
    if (sort === 'name') {
      return titleName(a.release?.titles).localeCompare(titleName(b.release?.titles), 'ru');
    }
    if (sort === 'confidence-asc') {
      const va = bestScore(a); const vb = bestScore(b);
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      return va - vb;
    }
    const va = time(sort === 'created-asc' ? a.createdAt : a.updatedAt);
    const vb = time(sort === 'created-asc' ? b.createdAt : b.updatedAt);
    if (va === null && vb === null) return 0;
    if (va === null) return 1;
    if (vb === null) return -1;
    return sort === 'created-asc' ? va - vb : vb - va;
  });
}

export interface MatchResolveResult {
  ok: boolean;
  status: string;
  shikimoriId: number;
  title?: { name: string; russian: string | null; year: number | null; kind: string | null };
  snapshotVersion?: number | null;
}

/**
 * Ручной ввод Shikimori ID: голое число или ссылка вида
 * https://shikimori.one/animes/52991-sousou-no-frieren (так ID копируют
 * из адресной строки). Всё остальное — null, ошибка показывается у поля.
 * Существование тайтла проверяет backend до записи связки.
 */
export function parseShikimoriIdInput(input: string): number | null {
  const value = input.trim();
  const match = /^\d+$/.test(value)
    ? value
    : /^https?:\/\/(?:www\.)?shikimori\.(?:one|io|me)\/animes\/(\d+)(?:[-/?#].*)?$/i.exec(value)?.[1];
  if (!match) return null;
  const id = Number(match);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export interface MatchQueuePagination {
  totalPages: number;
  /** Страница, зажатая в [1, totalPages]. */
  page: number;
  /** Диапазон показанных записей, 1-based; при total=0 оба 0. */
  from: number;
  to: number;
  /** Номера страниц для навигации, '…' — пропуск. */
  pages: (number | '…')[];
}

/** Пагинация очереди: окно номеров вокруг текущей, края всегда видны. */
export function matchQueuePagination(total: number, page: number, pageSize: number): MatchQueuePagination {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const clamped = Math.min(totalPages, Math.max(1, Math.floor(page) || 1));
  const from = total === 0 ? 0 : (clamped - 1) * pageSize + 1;
  const to = Math.min(total, clamped * pageSize);
  const wanted = [...new Set([1, 2, clamped - 1, clamped, clamped + 1, totalPages - 1, totalPages])]
    .filter((p) => p >= 1 && p <= totalPages)
    .sort((a, b) => a - b);
  const pages: (number | '…')[] = [];
  for (const p of wanted) {
    const prev = pages[pages.length - 1];
    if (typeof prev === 'number' && p - prev > 1) pages.push('…');
    pages.push(p);
  }
  return { totalPages, page: clamped, from, to, pages };
}

function queryString(filters: CatalogFilters): string {
  const params = new URLSearchParams();
  if (filters.q?.trim()) params.set('q', filters.q.trim());
  if (filters.year) params.set('year', filters.year);
  if (filters.type) params.set('type', filters.type);
  if (filters.genre) params.set('genre', filters.genre);
  if (filters.status) params.set('status', filters.status);
  params.set('limit', String(filters.limit ?? 60));
  params.set('offset', String(filters.offset ?? 0));
  return params.toString();
}

/** Лёгкая версия снимка каталога для локального кэша браузера. */
export interface CatalogVersionResponse {
  version: number | string | null;
  builtAt: string | null;
  total: number;
  sources?: string[];
  degraded?: string[];
  /** Число частей снимка ~512 КБ; null/нет — старый backend одним ответом. */
  parts?: number | null;
  /** Самая старая версия, от которой backend может отдать цепочку дельт. */
  deltaFromVersion?: number | null;
}

export interface CatalogDeltaStep {
  fromVersion: number;
  toVersion: number;
  upsertCount: number;
  deletedCount: number;
  upserts: CanonicalTitle[];
  deletedIds: number[];
}

export interface CatalogDeltaResponse {
  status: 'ok' | 'up_to_date' | 'full_required' | string;
  fromVersion: number;
  toVersion: number;
  version: number;
  builtAt: string | null;
  total: number;
  sources?: string[];
  degraded?: string[];
  deltaFromVersion?: number | null;
  steps: CatalogDeltaStep[];
  upsertCount?: number;
  deletedCount?: number;
  reason?: string;
}

/** Снимок каталога (карточки без описаний); part/parts — при загрузке частями. */
export interface CatalogSnapshotResponse {
  version: number | string;
  builtAt: string | null;
  sources?: string[];
  degraded?: string[];
  total: number;
  items: CanonicalTitle[];
  part?: number;
  parts?: number;
}

/**
 * Проверка версии снимка: маленький ответ version/builtAt/total, ETag
 * `anhub-catalog-v<version>`. Качается при открытии каталога и периодически
 * фоном; сам снимок — только при смене версии (catalog-cache.ts).
 */
export function fetchCatalogVersion(): Promise<CatalogVersionResponse> {
  return apiRequest<CatalogVersionResponse>('/api/catalog/version', { auth: true });
}

/** Дельта снимка от локальной версии: только изменившиеся карточки. */
export function fetchCatalogDelta(fromVersion: number): Promise<CatalogDeltaResponse> {
  return apiRequest<CatalogDeltaResponse>(
    `/api/catalog/delta?fromVersion=${encodeURIComponent(String(fromVersion))}`,
    { auth: true },
  );
}

async function fetchSnapshotPart(part: number, version?: number | string): Promise<CatalogSnapshotResponse> {
  const query = version === undefined
    ? `?part=${part}`
    : `?part=${part}&version=${encodeURIComponent(String(version))}`;
  // Одна повторная попытка части при 502/сети: часть маленькая, повтор
  // дешевле перезагрузки всего снимка, а локальная копия в IndexedDB
  // при итоговом сбое всё равно остаётся на экране (catalog-cache.ts).
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await apiRequest<CatalogSnapshotResponse>(`/api/catalog/snapshot${query}`, { auth: true });
    } catch (error) {
      const retryable = error instanceof ApiError
        && (error.status >= 500 || error.code === 'network_error');
      if (!retryable || attempt >= 1) throw error;
      await new Promise((resolve) => { setTimeout(resolve, 300); });
    }
  }
}

/**
 * Снимок целиком для IndexedDB частями ~512 КБ; вызывается только при
 * новой версии. Весь снимок одним ответом на выросшем каталоге убивал
 * воркер по CPU (502 snapshot): backend режет части из сырого KV-текста
 * без парсинга, клиент собирает их ограниченно параллельно и проверяет, что все
 * части одной версии. Смена версии посреди загрузки — один рестарт.
 * Старый backend без частей отвечает целым снимком на ?part=0 — принимаем.
 */
export async function fetchCatalogSnapshot(): Promise<CatalogSnapshotResponse> {
  for (let restart = 0; ; restart += 1) {
    const first = await fetchSnapshotPart(0);
    if (first.part !== 0 || typeof first.parts !== 'number' || first.parts < 1) {
      return first; // старый backend: весь снимок одним ответом
    }
    // Части качаем ограниченно параллельно: последовательные 38 запросов
    // платили RTT каждой части, а безлимитная параллельность устроила бы
    // шторм воркеру. Порядок сборки сохраняется по номеру части.
    const chunks: CatalogSnapshotResponse[] = [first];
    let changed = false;
    let nextPart = 1;
    const worker = async () => {
      while (!changed && nextPart < first.parts!) {
        const part = nextPart;
        nextPart += 1;
        try {
          const chunk = await fetchSnapshotPart(part, first.version);
          if (chunk.part !== part || chunk.parts !== first.parts
            || String(chunk.version) !== String(first.version)
            || !Array.isArray(chunk.items)) {
            changed = true;
            return;
          }
          chunks[part] = chunk;
        } catch (error) {
          if (error instanceof ApiError && error.code === 'snapshot_changed') {
            changed = true;
            return;
          }
          throw error;
        }
      }
    };
    await Promise.all(Array.from(
      { length: Math.min(4, Math.max(0, first.parts - 1)) },
      () => worker(),
    ));
    if (!changed) {
      const items = chunks.flatMap((chunk) => chunk.items);
      if (typeof first.total === 'number' && items.length !== first.total) {
        throw new Error('snapshot parts total mismatch');
      }
      return { ...first, items };
    }
    if (restart >= 1) throw new Error('snapshot version changed during download');
  }
}

/** Каталог или поиск: q непустой — /search, иначе /index. Фильтры общие. */
export function fetchCatalog(filters: CatalogFilters): Promise<CatalogPage> {
  const path = filters.q?.trim() ? '/api/catalog/search' : '/api/catalog/index';
  return apiRequest<CatalogPage>(`${path}?${queryString(filters)}`, { auth: true });
}

export function fetchSchedule(): Promise<ScheduleResponse> {
  return apiRequest<ScheduleResponse>('/api/catalog/schedule', { auth: true });
}

/**
 * Кадры заставки: только абсолютные http(s) URL, без дублей и мусора.
 * Контракт отдаёт screenshots и на верхнем уровне ответа, и в title —
 * fetchTitle сливает оба места.
 */
export function normalizeScreenshots(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const url = item.trim();
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    result.push(url);
  }
  return result;
}

/**
 * Описание тайтла: backend отдаёт очищенный plain text, клиент только
 * страхуется от мусора контракта. Не строка/пустое — null, блок описания
 * на странице не рендерится.
 */
export function normalizeDescription(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.replace(/\r\n?/g, '\n').trim();
  return text ? text : null;
}

/** Абзацы описания для страницы тайтла: пустая строка — граница абзаца. */
export function descriptionParagraphs(description: string | null | undefined): string[] {
  const text = normalizeDescription(description);
  if (!text) return [];
  return text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
}

export async function fetchTitle(shikimoriId: number): Promise<CanonicalTitle> {
  const data = await apiRequest<{
    version: number | string;
    title: CanonicalTitle;
    screenshots?: unknown;
  }>(
    `/api/catalog/title/${shikimoriId}`,
    { auth: true },
  );
  const screenshots = normalizeScreenshots([
    ...normalizeScreenshots(data.title.screenshots),
    ...normalizeScreenshots(data.screenshots),
  ]);
  return { ...data.title, description: normalizeDescription(data.title.description), screenshots };
}

/** Серии озвучки: сортировка по номеру, дубли номеров отбрасываются. */
export async function fetchVoiceEpisodes(
  shikimoriId: number,
  voiceId: string,
): Promise<VoiceEpisode[]> {
  const data = await apiRequest<{ episodes?: { number?: unknown; title?: unknown }[] }>(
    `/api/catalog/title/${shikimoriId}/voice/${encodeURIComponent(voiceId)}/episodes`,
    { auth: true },
  );
  const byNumber = new Map<number, VoiceEpisode>();
  for (const item of data.episodes ?? []) {
    const number = typeof item?.number === 'number' ? item.number : Number(item?.number);
    if (!Number.isSafeInteger(number) || number <= 0 || byNumber.has(number)) continue;
    byNumber.set(number, {
      number,
      title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : null,
    });
  }
  return [...byNumber.values()].sort((a, b) => a.number - b.number);
}

/**
 * Потоки серии выбранной озвучки. Цепочка источников исчерпывается на
 * backend: пустой список или ошибка запроса — уже исчерпанная цепочка,
 * плеер показывает ошибку с повтором. Провайдер в ответе и UI не фигурирует.
 */
export async function fetchStream(
  shikimoriId: number,
  voiceId: string,
  episode: number,
): Promise<Stream[]> {
  const params = new URLSearchParams({ voice: voiceId, episode: String(episode) });
  const data = await apiRequest<{ streams?: unknown }>(
    `/api/catalog/title/${shikimoriId}/stream?${params.toString()}`,
    { auth: true },
  );
  return normalizeStreams(data.streams);
}

export async function fetchMatchQueue(
  status = 'pending', limit = 50, offset = 0,
): Promise<MatchQueuePage> {
  const params = new URLSearchParams({ status, limit: String(limit), offset: String(offset) });
  return normalizeMatchQueuePage(
    await apiRequest<unknown>(`/api/admin/match-queue?${params.toString()}`, { auth: true }),
  );
}

export function resolveMatch(source: string, sourceId: string, shikimoriId: number): Promise<MatchResolveResult> {
  return apiRequest<MatchResolveResult>(
    `/api/admin/match-queue/${encodeURIComponent(source)}/${encodeURIComponent(sourceId)}/resolve`,
    { method: 'POST', auth: true, body: { shikimoriId } },
  );
}

export function rejectMatch(source: string, sourceId: string): Promise<unknown> {
  return apiRequest(
    `/api/admin/match-queue/${encodeURIComponent(source)}/${encodeURIComponent(sourceId)}/reject`,
    { method: 'POST', auth: true },
  );
}

// --- подписи для экранов ---

export const SOURCE_LABELS: Record<string, string> = {
  aniliberty: 'AniLiberty',
  animevost: 'AnimeVost',
  animelib: 'AnimeLIB',
  animego: 'AnimeGO',
  yummy: 'YummyAnime',
};

export function sourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source;
}

function normalizedDubName(value: string): string {
  return value.toLowerCase().replace(/[^a-zа-яё0-9]/gi, '');
}

// Внутренние названия: подписи источников и id yummy (подпись длиннее id).
// Озвучка с таким именем участникам не показывается.
const INTERNAL_DUB_NAMES = new Set([
  ...Object.values(SOURCE_LABELS).map(normalizedDubName),
  'yummy',
]);

/**
 * Озвучки для карточек участников: без пустых, без дублей и без внутренних
 * названий источников. Одна фильтрация на каталог и расписание.
 */
export function visibleDubLabels(
  releases: readonly { dubLabel: string | null }[],
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const release of releases) {
    const dub = typeof release.dubLabel === 'string'
      ? release.dubLabel.trim().replace(/\s+/g, ' ')
      : '';
    if (!dub || INTERNAL_DUB_NAMES.has(normalizedDubName(dub))) continue;
    const key = dub.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(dub);
  }
  return result;
}

const TYPE_LABELS: Record<string, string> = {
  tv: 'TV', movie: 'Фильм', ova: 'OVA', ona: 'ONA', special: 'Спешл',
  tv_special: 'TV-спешл', cm: 'CM', pv: 'PV', music: 'Музыка',
};

export function typeLabel(type: string | null | undefined): string | null {
  if (!type) return null;
  return TYPE_LABELS[type.toLowerCase()] ?? type.toUpperCase();
}

const STATUS_LABELS: Record<string, string> = {
  ongoing: 'Онгоинг', released: 'Вышло', anons: 'Анонс',
};

export function statusLabel(status: string | null | undefined): string | null {
  if (!status) return null;
  return STATUS_LABELS[status.toLowerCase()] ?? status;
}

/**
 * Подпись числа серий. episodesAired у Shikimori ненадёжен для завершённых
 * тайтлов (Фрирен: 27 из 28 при status=released и всех 28 в озвучках,
 * у старых тайтлов бывает 0), поэтому вышедшие считаем честно: завершённый
 * тайтл вышел целиком, иначе максимум из episodesAired и фактических серий
 * озвучек. Полный комплект показываем одним числом, без «27 из 28».
 */
export function episodesLabel(
  title: Pick<CanonicalTitle, 'status' | 'episodes' | 'episodesAired'>,
  voices?: Voice[] | null,
): string | null {
  const total = title.episodes && title.episodes > 0 ? title.episodes : null;
  let aired = title.episodesAired ?? 0;
  for (const voice of voices ?? []) {
    if (voice.episodeCount > aired) aired = voice.episodeCount;
  }
  if (title.status === 'released' && total) aired = total;
  if (total && aired > total) aired = total;
  if (total) return aired >= total ? `Серий: ${total}` : `Серий: ${aired || '—'} из ${total}`;
  return aired > 0 ? `Вышло серий: ${aired}` : null;
}

/** Основное название: русское, иначе английское, иначе оригинал. */
export function titleName(titles: Titles | null | undefined): string {
  return titles?.ru || titles?.en || titles?.original || 'Без названия';
}

/** Второе название для карточки, если отличается от основного. */
export function titleAltName(titles: Titles | null | undefined): string | null {
  const main = titleName(titles);
  for (const candidate of [titles?.en, titles?.original, titles?.ru]) {
    if (candidate && candidate !== main) return candidate;
  }
  return null;
}

/** Уникальные источники релизов в стабильном порядке. */
export function titleSources(title: CanonicalTitle): string[] {
  const order = ['aniliberty', 'animevost', 'animelib', 'yummy'];
  const present = new Set(title.releases.map((r) => r.source));
  return [...order.filter((s) => present.has(s)), ...[...present].filter((s) => !order.includes(s))];
}

/** Подпись склейки в очереди: что это и какое ручное решение принято. */
export function seasonGlueLabel(item: Pick<MatchQueueItem, 'seasonGlue' | 'glueKind'>): string | null {
  if (!item.seasonGlue) return null;
  return item.glueKind === 'collection'
    ? 'Коллекция фильмов: одной карточки нет, релиз отклоняется'
    : 'Склейка сезонов: связывать с первой частью вручную';
}
