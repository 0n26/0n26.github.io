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

export type VoiceTrackType = 'dub' | 'subs';

/**
 * Озвучка тайтла: студия, тип дорожки и число серий. Источник, контейнер
 * и провайдер в контракт не входят и участнику не показываются. studio и
 * trackType могут отсутствовать в ответе прежнего backend окна — тогда
 * они восстанавливаются из name тем же словарём алиасов.
 */
export interface Voice {
  id: string;
  name: string;
  studio?: string;
  trackType?: VoiceTrackType;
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
   * Ключи дорожек материализованного агрегата плеера из реестра озвучек;
   * названия — словарь GET /api/catalog/voices. Нет поля — тайтл реестром
   * ещё не проверен, карточка показывает родные студии релизов.
   */
  voiceKeys?: string[];
  /** Счётчики серий по voiceKeys тем же порядком; нет — прежний backend. */
  voiceEpisodeCounts?: number[];
  /** Число релизов агрегатом: сами релизы lite-клиенту не отдаются. */
  releaseCount?: number;
  /** Дни выхода 0..6 агрегатом расписания. */
  scheduleDays?: number[];
  /**
   * Кадры Shikimori (абсолютные URL) для заставки плеера до первого старта;
   * может отсутствовать или быть пустым до деплоя backend.
   */
  screenshots?: string[];
}

export interface CatalogPage {
  version: number | string;
  builtAt: string | null;
  format?: string | null;
  sources?: string[];
  degraded?: string[];
  /** Lite-ответ имён источников не несёт, только число деградировавших. */
  degradedCount?: number;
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
  /** Агрегат озвучек тайтла, как у плеера; прежний backend может не отдать. */
  voices?: Voice[];
  /** Совместимые подписи студий агрегата. */
  dubLabels?: string[];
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
/**
 * Родной сегмент пропуска опенинга/эндинга серии этой озвучки
 * (0N2-403): секунды разреза озвучки из ответа серий backend.
 * Опционально: старый backend поля не отдаёт, плеер идёт прежним
 * запасным путём AniSkip.
 */
export interface EpisodeSkipSegment {
  kind: 'op' | 'ed';
  start: number;
  end: number;
}

export interface VoiceEpisode {
  number: number;
  title: string | null;
  skipSegments?: EpisodeSkipSegment[];
}

/**
 * Нормализация родных сегментов из ответа серий: те же границы, что
 * у AniSkip-нормализации плеера (конечные числа, 0 <= start < end,
 * длина не больше 600 с), только op/ed, дубль kind — первый валидный.
 * Битые интервалы отбрасываются: кнопки по ним не будет. Живёт здесь,
 * а не в плеере: клиент каталога в главном чанке, плеер ленивый.
 */
export function normalizeEpisodeSkipSegments(
  raw: unknown,
): EpisodeSkipSegment[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const byKind = new Map<'op' | 'ed', EpisodeSkipSegment>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const { kind, start, end } = item as {
      kind?: unknown; start?: unknown; end?: unknown;
    };
    if (kind !== 'op' && kind !== 'ed') continue;
    if (typeof start !== 'number' || typeof end !== 'number') continue;
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (start < 0 || end <= start || end - start > 600) continue;
    if (!byKind.has(kind)) byKind.set(kind, { kind, start, end });
  }
  const segments = [...byKind.values()].sort((a, b) => a.start - b.start);
  return segments.length > 0 ? segments : undefined;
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
      // label потока — только качество/тип: составная или внутренняя
      // подпись провайдера участнику не показывается.
      label: typeof item.label === 'string'
        && /^(?:\d{3,4}p|hls|mp4)$/i.test(item.label.trim())
        ? item.label.trim() : null,
    });
  }
  return result;
}

/**
 * Озвучки без дублей: один id — одна запись; одна подпись плеера
 * (displayVoiceNames, без учёта регистра) — одна запись с наибольшим
 * числом серий, порядок первой встречи.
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
    const name = typeof voice.name === 'string' && voice.name.trim() ? voice.name.trim() : 'Озвучка без названия';
    // Студия и тип дорожки: из контракта, а у прежнего backend окна —
    // восстановлены из имени тем же словарём алиасов.
    const fromName = normalizeVoiceLabels(voice.studio ?? name)[0];
    const normalized: Voice = {
      id: voice.id,
      name,
      studio: voice.studio ?? fromName?.studio,
      trackType: voice.trackType ?? fromName?.trackType ?? 'dub',
      episodeCount: typeof voice.episodeCount === 'number' && voice.episodeCount > 0
        ? Math.floor(voice.episodeCount)
        : 0,
    };
    // Ключ — подпись плеера: прежнее и каноничное написание одной студии
    // и безымянные контейнеры не дают двух одинаковых пунктов меню.
    const nameKey = displayVoiceNames([{ name }])[0].toLowerCase();
    const existing = indexByName.get(nameKey);
    if (existing === undefined) {
      indexByName.set(nameKey, result.length);
      result.push(normalized);
    } else if (normalized.episodeCount > result[existing].episodeCount) {
      result[existing] = normalized;
    }
  }
  // Порядок меню плеера: полнота серий и приоритет студии, как backend.
  return sortVoices(result);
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

/**
 * Lite-формат снимка (format=lite1): короткие ключи, omit null, словари
 * жанров/типов/статусов/озвучек/префиксов постеров. Релизов и имён
 * источников в payload нет — карточка несёт агрегаты voiceKeys со
 * счётчиками, releaseCount и scheduleDays. Декодирование на приёме в те
 * же объекты CanonicalTitle, схема IndexedDB не меняется. Словарь
 * append-only: дельта несёт хвост от размеров, известных клиенту.
 */
export const CATALOG_LITE_FORMAT = 'lite1';

export interface LiteDict {
  g: string[];
  t: string[];
  s: string[];
  v: string[];
  p: string[];
}

export function normalizeLiteDict(raw: unknown): LiteDict | null {
  if (!raw || typeof raw !== 'object') return null;
  const dict: LiteDict = { g: [], t: [], s: [], v: [], p: [] };
  for (const key of ['g', 't', 's', 'v', 'p'] as const) {
    const value = (raw as Record<string, unknown>)[key];
    if (!Array.isArray(value)
      || value.some((item) => typeof item !== 'string' || !item)) return null;
    dict[key] = [...value];
  }
  return dict;
}

export function liteDictSizes(dict: LiteDict): number[] {
  return [dict.g.length, dict.t.length, dict.s.length, dict.v.length, dict.p.length];
}

/** Хвост словаря дельты дописывается к локальному; битый хвост — null. */
export function mergeLiteDictTail(
  local: LiteDict | null | undefined,
  tail: unknown,
): LiteDict | null {
  const normalized = normalizeLiteDict(tail);
  if (!normalized) return null;
  if (!local) return normalized;
  return {
    g: [...local.g, ...normalized.g],
    t: [...local.t, ...normalized.t],
    s: [...local.s, ...normalized.s],
    v: [...local.v, ...normalized.v],
    p: [...local.p, ...normalized.p],
  };
}

/**
 * Lite-карточка → CanonicalTitle. Битый индекс словаря или форма — null,
 * вызывающий честно уходит в полную загрузку, локальная копия не трогается.
 */
export function decodeLiteCard(raw: unknown, dict: LiteDict): CanonicalTitle | null {
  if (!raw || typeof raw !== 'object') return null;
  const card = raw as Record<string, unknown>;
  const id = card.i;
  if (!Number.isInteger(id) || (id as number) <= 0) return null;
  const text = (value: unknown): string | null =>
    typeof value === 'string' && value ? value : null;
  const num = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) ? value : null;
  const dictValue = (values: string[], at: unknown): string | null | undefined => {
    if (at === undefined) return null;
    if (!Number.isInteger(at) || (at as number) < 0 || (at as number) >= values.length) {
      return undefined;
    }
    return values[at as number];
  };
  const type = dictValue(dict.t, card.t);
  const status = dictValue(dict.s, card.st);
  if (type === undefined || status === undefined) return null;
  const genres: string[] = [];
  if (card.g !== undefined) {
    if (!Array.isArray(card.g)) return null;
    for (const at of card.g) {
      const genre = dictValue(dict.g, at);
      if (!genre) return null;
      genres.push(genre);
    }
  }
  let posterUrl: string | null = null;
  if (typeof card.p === 'string') {
    posterUrl = card.p;
  } else if (Array.isArray(card.p) && card.p.length === 2) {
    const prefix = dictValue(dict.p, card.p[0]);
    const suffix = card.p[1];
    if (!prefix || typeof suffix !== 'string') return null;
    posterUrl = suffix.startsWith('#')
      ? `${prefix}${id}/main-${suffix.slice(1)}.webp`
      : `${prefix}${suffix}`;
  } else if (card.p !== undefined) {
    return null;
  }
  const voiceKeys: string[] = [];
  if (card.vk !== undefined) {
    if (!Array.isArray(card.vk)) return null;
    for (const at of card.vk) {
      const key = dictValue(dict.v, at);
      if (!key) return null;
      voiceKeys.push(key);
    }
  }
  const voiceEpisodeCounts = voiceKeys.map((_, i) => {
    const count = Array.isArray(card.vc) ? card.vc[i] : undefined;
    return Number.isInteger(count) && (count as number) > 0 ? count as number : 0;
  });
  const rating100 = num(card.rt);
  const nextEpoch = num(card.nx);
  return {
    shikimoriId: id as number,
    titles: { ru: text(card.r), en: text(card.e), original: text(card.o) },
    posterUrl,
    year: num(card.y),
    type,
    genres,
    rating: rating100 === null ? null : rating100 / 100,
    status,
    episodes: num(card.ep),
    episodesAired: num(card.ea) ?? 0,
    nextEpisodeAt: nextEpoch === null ? null : new Date(nextEpoch * 1000).toISOString(),
    releases: [],
    ...(voiceKeys.length > 0 ? { voiceKeys, voiceEpisodeCounts } : {}),
    releaseCount: num(card.rc) ?? 0,
    ...(Array.isArray(card.sd) && card.sd.length > 0
      ? { scheduleDays: card.sd.filter((day): day is number => Number.isInteger(day)) }
      : {}),
  };
}

function decodeLiteItems(raw: unknown, dict: LiteDict): CanonicalTitle[] | null {
  if (!Array.isArray(raw)) return null;
  const items: CanonicalTitle[] = [];
  for (const item of raw) {
    const decoded = decodeLiteCard(item, dict);
    if (!decoded) return null;
    items.push(decoded);
  }
  return items;
}

/** Лёгкая версия снимка каталога для локального кэша браузера. */
export interface CatalogVersionResponse {
  version: number | string | null;
  builtAt: string | null;
  total: number;
  /** lite1 — lite опубликован; null — backend lite ещё не отдаёт. */
  format?: string | null;
  sources?: string[];
  degraded?: string[];
  degradedCount?: number;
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
  format?: string | null;
  degradedCount?: number;
  /** Словарь после применения дельты: локальный + хвост, клиент хранит его. */
  liteDict?: LiteDict | null;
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
  format?: string | null;
  sources?: string[];
  degraded?: string[];
  degradedCount?: number;
  /** Словарь lite-снимка: клиент хранит его рядом с локальной копией. */
  liteDict?: LiteDict | null;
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
export async function fetchCatalogVersion(): Promise<CatalogVersionResponse> {
  const lite = await apiRequest<CatalogVersionResponse>(
    `/api/catalog/version?format=${CATALOG_LITE_FORMAT}`, { auth: true },
  );
  // format=null: lite ещё не опубликован (откат backend) — прежний ответ
  // без параметра, клиент работает по старому формату и не зацикливается.
  // Старший backend параметр игнорирует и поля format не отдаёт: его
  // ответ и так прежнего формата, второй запрос не нужен.
  if (lite.format !== null) return lite;
  return apiRequest<CatalogVersionResponse>('/api/catalog/version', { auth: true });
}

/** Дельта снимка от локальной версии: только изменившиеся карточки. */
interface RawCatalogDelta extends Omit<CatalogDeltaResponse, 'steps'> {
  dict?: unknown;
  dictTail?: unknown;
  steps: {
    fromVersion: number; toVersion: number;
    upsertCount: number; deletedCount: number;
    upserts: unknown[]; deletedIds: number[];
  }[];
}

/**
 * Дельта снимка: lite-шаги декодируются словарём локальной копии плюс
 * хвост из ответа (или весь словарь, если размеры клиента вне словаря).
 * Ответ прежнего формата (откат backend) принимается как есть.
 */
export async function fetchCatalogDelta(
  fromVersion: number,
  localDict?: LiteDict | null,
): Promise<CatalogDeltaResponse> {
  const params = new URLSearchParams({
    fromVersion: String(fromVersion),
    format: CATALOG_LITE_FORMAT,
  });
  if (localDict) params.set('dict', liteDictSizes(localDict).join(','));
  const raw = await apiRequest<RawCatalogDelta>(
    `/api/catalog/delta?${params.toString()}`, { auth: true },
  );
  if (raw.format !== CATALOG_LITE_FORMAT || raw.status !== 'ok') {
    return raw as CatalogDeltaResponse;
  }
  const dict = raw.dict !== undefined
    ? normalizeLiteDict(raw.dict)
    : mergeLiteDictTail(localDict, raw.dictTail);
  if (!dict || !Array.isArray(raw.steps)) {
    throw new Error('lite delta dictionary invalid');
  }
  const steps: CatalogDeltaStep[] = [];
  for (const step of raw.steps) {
    const upserts = decodeLiteItems(step?.upserts, dict);
    if (!upserts) throw new Error('lite delta card invalid');
    steps.push({ ...step, upserts });
  }
  return { ...raw, steps, liteDict: dict };
}

interface RawSnapshotPart extends Omit<CatalogSnapshotResponse, 'items'> {
  dict?: unknown;
  items: unknown[];
}

async function fetchSnapshotPart(
  part: number,
  version?: number | string,
  lite = true,
): Promise<RawSnapshotPart> {
  const params = new URLSearchParams({ part: String(part) });
  if (version !== undefined) params.set('version', String(version));
  if (lite) params.set('format', CATALOG_LITE_FORMAT);
  const query = `?${params.toString()}`;
  // Одна повторная попытка части при 502/сети: часть маленькая, повтор
  // дешевле перезагрузки всего снимка, а локальная копия в IndexedDB
  // при итоговом сбое всё равно остаётся на экране (catalog-cache.ts).
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await apiRequest<RawSnapshotPart>(`/api/catalog/snapshot${query}`, { auth: true });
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
    let first: RawSnapshotPart;
    try {
      first = await fetchSnapshotPart(0);
    } catch (error) {
      // Lite ещё не опубликован (откат backend): прежний снимок частями.
      if (!(error instanceof ApiError && error.code === 'lite_unavailable')) throw error;
      first = await fetchSnapshotPart(0, undefined, false);
    }
    const liteDict = first.format === CATALOG_LITE_FORMAT
      ? normalizeLiteDict(first.dict) : null;
    if (first.format === CATALOG_LITE_FORMAT && !liteDict) {
      throw new Error('lite snapshot dictionary invalid');
    }
    const decodePart = (chunk: RawSnapshotPart): CanonicalTitle[] => {
      if (!liteDict) return chunk.items as CanonicalTitle[];
      const items = decodeLiteItems(chunk.items, liteDict);
      if (!items) throw new Error('lite snapshot card invalid');
      return items;
    };
    if (first.part !== 0 || typeof first.parts !== 'number' || first.parts < 1) {
      return { ...first, items: decodePart(first), liteDict };
    }
    // Части качаем ограниченно параллельно: последовательные 38 запросов
    // платили RTT каждой части, а безлимитная параллельность устроила бы
    // шторм воркеру. Порядок сборки сохраняется по номеру части.
    const chunks: RawSnapshotPart[] = [first];
    let changed = false;
    let nextPart = 1;
    const worker = async () => {
      while (!changed && nextPart < first.parts!) {
        const part = nextPart;
        nextPart += 1;
        try {
          const chunk = await fetchSnapshotPart(part, first.version, Boolean(liteDict));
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
      const items = chunks.flatMap((chunk) => decodePart(chunk));
      if (typeof first.total === 'number' && items.length !== first.total) {
        throw new Error('snapshot parts total mismatch');
      }
      return { ...first, items, liteDict };
    }
    if (restart >= 1) throw new Error('snapshot version changed during download');
  }
}

/** Каталог или поиск: q непустой — /search, иначе /index. Фильтры общие. */
export async function fetchCatalog(filters: CatalogFilters): Promise<CatalogPage> {
  const path = filters.q?.trim() ? '/api/catalog/search' : '/api/catalog/index';
  const raw = await apiRequest<CatalogPage & { dict?: unknown; items: unknown[] }>(
    `${path}?${queryString(filters)}&format=${CATALOG_LITE_FORMAT}`, { auth: true },
  );
  if (raw.format !== CATALOG_LITE_FORMAT) return raw as CatalogPage;
  const dict = normalizeLiteDict(raw.dict);
  const items = dict ? decodeLiteItems(raw.items, dict) : null;
  if (!items) throw new Error('lite catalog page invalid');
  return { ...raw, items };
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
    `/api/catalog/title/${shikimoriId}?format=${CATALOG_LITE_FORMAT}`,
    { auth: true },
  );
  const screenshots = normalizeScreenshots([
    ...normalizeScreenshots(data.title.screenshots),
    ...normalizeScreenshots(data.screenshots),
  ]);
  return {
    ...data.title,
    // Lite-ответ релизов не несёт: плеер ходит за озвучками отдельными
    // ручками, карточка несёт агрегаты.
    releases: data.title.releases ?? [],
    description: normalizeDescription(data.title.description),
    screenshots,
  };
}

/** Серии озвучки: сортировка по номеру, дубли номеров отбрасываются. */
export async function fetchVoiceEpisodes(
  shikimoriId: number,
  voiceId: string,
): Promise<VoiceEpisode[]> {
  const data = await apiRequest<{
    episodes?: { number?: unknown; title?: unknown; skipSegments?: unknown }[];
  }>(
    `/api/catalog/title/${shikimoriId}/voice/${encodeURIComponent(voiceId)}/episodes`,
    { auth: true },
  );
  const byNumber = new Map<number, VoiceEpisode>();
  for (const item of data.episodes ?? []) {
    const number = typeof item?.number === 'number' ? item.number : Number(item?.number);
    if (!Number.isSafeInteger(number) || number <= 0 || byNumber.has(number)) continue;
    const skipSegments = normalizeEpisodeSkipSegments(item.skipSegments);
    byNumber.set(number, {
      number,
      title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : null,
      ...(skipSegments ? { skipSegments } : {}),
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

/**
 * Словарь алиасов студий озвучки — вровень backend (voices.ts): компактная
 * форма написания -> каноничные id и студия. AniLibria — каноничное имя,
 * AniLiberty — прежнее написание той же студии, id не меняется ради
 * сохранённых позиций.
 */
const VOICE_ALIASES: Record<string, { id: string; studio: string }> = {
  anilibria: { id: 'aniliberty', studio: 'AniLibria' },
  aniliberty: { id: 'aniliberty', studio: 'AniLibria' },
  animevost: { id: 'animevost', studio: 'AnimeVost' },
  anidub: { id: 'anidub', studio: 'AniDUB' },
  anistar: { id: 'anistar', studio: 'AniStar' },
  shiza: { id: 'shiza-project', studio: 'SHIZA Project' },
  shizaproject: { id: 'shiza-project', studio: 'SHIZA Project' },
  studioband: { id: 'studio-band', studio: 'Studio Band' },
  dreamcast: { id: 'dream-cast', studio: 'Dream Cast' },
  jam: { id: 'jam', studio: 'JAM' },
  deep: { id: 'deep', studio: 'DEEP' },
  reanimedia: { id: 'reanimedia', studio: 'Reanimedia' },
  sovetromantica: { id: 'sovetromantica', studio: 'SovetRomantica' },
  dubclub: { id: 'dub-club', studio: 'Dub Club' },
  fsg: { id: 'fsg', studio: 'FSG' },
  'студийнаябанда': { id: 'studio-band', studio: 'Studio Band' },
  freedub: { id: 'freedub-studio', studio: 'Freedub Studio' },
  freedubstudio: { id: 'freedub-studio', studio: 'Freedub Studio' },
};

/** Приоритет известных студий при равной полноте (меньше — выше), как backend. */
const STUDIO_PRIORITY: Record<string, number> = {
  aniliberty: 0,
  animevost: 1,
  anidub: 2,
  'shiza-project': 3,
  'studio-band': 4,
  'dream-cast': 5,
  jam: 6,
  deep: 7,
  reanimedia: 8,
};

/**
 * Внутренние части составной подписи: контейнер команд или провайдер
 * потока, а не студия. AniLibria и AnimeVost сюда не входят: это студии
 * озвучки и показываются названием везде — карточки, расписание, плеер.
 */
const INTERNAL_LABEL_PARTS = new Set([
  'kodik', 'sibnet', 'cdnvideohub', 'videohub', 'yummy', 'yummyanime',
  'yani', 'animelib', 'animego',
  'кодик', 'сибнет', 'ямми', 'яммианиме', 'анимелиб', 'анимего',
]);

function compactLabel(value: string): string {
  return value.toLowerCase().replace(/[^a-zа-яё0-9]/g, '');
}

function isInternalLabelPart(part: string): boolean {
  const key = compactLabel(part);
  if (!key) return true;
  if (INTERNAL_LABEL_PARTS.has(key)) return true;
  return /^(?:www|studio|team)?(?:kodik|sibnet|(?:cdn)?videohub|yummy(?:anime)?|yani|anime(?:lib|go)|кодик|сибнет|ямми(?:аниме)?|аниме(?:либ|го))(?:tv|тв|online|онлайн|club|top|org|me|ru|info|com|site|xyz|team|studio|player|dub|voice|озвучка|\d)*$/.test(key);
}

/** Составная подпись сводится к студийным частям, внутренние выбрасываются. */
function compositeLabelParts(label: string): string[] {
  const withoutInternalParens = label.replace(
    /\s*[[(]([^\])]*)[\])]/g,
    (whole, inner: string) => (isInternalLabelPart(inner) ? '' : whole),
  );
  return withoutInternalParens
    .split(/\s*(?:\/|\||\+|;|,)\s*|\s+[—–-]\s+|:\s+/)
    .map((part) => part.trim())
    .filter((part) => part && !isInternalLabelPart(part));
}

export interface NormalizedVoiceLabel {
  id: string;
  studio: string;
  trackType: VoiceTrackType;
  name: string;
}

function normalizeSingleVoiceLabel(raw: string): NormalizedVoiceLabel | null {
  let value = raw.replace(/\s+/g, ' ').trim();
  if (!value) return null;
  value = value.replace(/\s*\(\d+\s*эп\.\)\s*$/i, '').trim();
  let subs = false;
  const subsMarker = /[\s([]*(?:субтитры|суб|subs?|subtitles)[\s)\]]*$/i;
  if (subsMarker.test(value) && value.replace(subsMarker, '').trim()) {
    subs = true;
    value = value.replace(subsMarker, '').trim();
  } else if (/^(?:субтитры|subs?|subtitles|оригинал\s*\+\s*субтитры)$/i.test(value)) {
    return { id: 'subs', studio: 'Субтитры', trackType: 'subs', name: 'Субтитры' };
  }
  value = value
    .replace(/\s*[[(](?:озвучка|дубляж|voice|dub)[\])]\s*$/i, '')
    .replace(/^www\./i, '')
    .replace(/\.(?:tv|org|top|ru|com|me|info|site|xyz|club|online)$/i, '')
    .replace(/\s+tv$/i, '')
    .replace(/^[\s#@.\-–—]+/g, '')
    .replace(/[\s.\-–—]+$/g, '')
    .trim();
  if (!value || isInternalLabelPart(value)) return null;
  // Студия с доменным/служебным суффиксом целиком: AniLibria.TV, Team AniLibria.
  const compact = compactLabel(value);
  const studioMatch = /^(?:www|studio|team)?(anilib(?:erty|ria|erti)|animevost|анили(?:брия|берти)|анимевост)(?:tv|тв|online|онлайн|club|top|org|me|ru|info|com|site|xyz|team|studio|player|dub|voice|озвучка|\d)*$/.exec(compact);
  const aliasKey = studioMatch
    ? (studioMatch[1].startsWith('ani') && !studioMatch[1].startsWith('anime')
      || studioMatch[1].startsWith('анили') ? 'anilibria' : 'animevost')
    : compact;
  const alias = VOICE_ALIASES[aliasKey];
  const studio = alias?.studio ?? value;
  const baseId = alias?.id ?? compactLabel(value);
  return {
    id: subs ? `${baseId}-subs` : baseId,
    studio,
    trackType: subs ? 'subs' : 'dub',
    name: subs ? `${studio} (субтитры)` : studio,
  };
}

/** Все студии составной подписи; только внутренние части — пустой список. */
export function normalizeVoiceLabels(
  label: string | null | undefined,
): NormalizedVoiceLabel[] {
  const value = label?.replace(/\s+/g, ' ').trim() ?? '';
  if (!value) return [];
  if (/^(?:субтитры|subs?|subtitles|оригинал\s*\+\s*субтитры)$/i.test(value)) {
    const single = normalizeSingleVoiceLabel(value);
    return single ? [single] : [];
  }
  const subsTail = /[\s([]*(?:субтитры|суб|subs?|subtitles)[\s)\]]*$/i.test(value);
  const seen = new Set<string>();
  return compositeLabelParts(value).flatMap((part) => {
    const normalized = normalizeSingleVoiceLabel(
      subsTail && !/субтитры|суб|sub/i.test(part) ? `${part} (субтитры)` : part,
    );
    if (!normalized || seen.has(normalized.id)) return [];
    seen.add(normalized.id);
    return [normalized];
  });
}

/**
 * Подпись озвучки для участника: студия из подписи, иначе null.
 * AniLibria и AnimeVost показываются названием, контейнеры и провайдеры
 * (включая составные подписи и кириллицу) — никогда.
 */
export function visibleDubLabel(label: string | null | undefined): string | null {
  return normalizeVoiceLabels(label)[0]?.name ?? null;
}

/** Подписи озвучек для участника: без пустых, без дублей, без внутренних. */
export function visibleDubLabels(
  releases: readonly { dubLabel: string | null }[],
): string[] {
  return aggregateCardVoices(releases).map((voice) => voice.name);
}

/**
 * Агрегат озвучек карточки по релизам снимка — тот же порядок, что у
 * плеера: полнота серий, дубляж выше субтитров при равенстве, приоритет
 * студии, затем имя. Контейнеры и провайдеры в агрегат не попадают.
 */
export function aggregateCardVoices(
  releases: readonly { dubLabel: string | null; episodesTotal?: number | null }[],
): Voice[] {
  const byId = new Map<string, Voice>();
  for (const release of releases) {
    for (const normalized of normalizeVoiceLabels(release.dubLabel)) {
      const existing = byId.get(normalized.id);
      const episodeCount = release.episodesTotal ?? 0;
      if (!existing) {
        byId.set(normalized.id, { ...normalized, episodeCount });
      } else if (episodeCount > existing.episodeCount) {
        existing.episodeCount = episodeCount;
      }
    }
  }
  return sortVoices([...byId.values()]);
}

export interface VoiceDictionaryEntry {
  key: string;
  studio: string;
  trackType: VoiceTrackType;
  name: string;
}

/** Нормализация словаря озвучек; источники в контракт не входят. */
export function normalizeVoiceDictionary(raw: unknown): Map<string, VoiceDictionaryEntry> {
  const result = new Map<string, VoiceDictionaryEntry>();
  const items = (raw as { items?: unknown })?.items;
  if (!Array.isArray(items)) return result;
  for (const item of items as Partial<VoiceDictionaryEntry>[]) {
    if (!item || typeof item.key !== 'string' || !item.key
      || typeof item.studio !== 'string' || !item.studio.trim()) continue;
    const trackType = item.trackType === 'subs' ? 'subs' : 'dub';
    result.set(item.key, {
      key: item.key,
      studio: item.studio.trim(),
      trackType,
      name: typeof item.name === 'string' && item.name.trim()
        ? item.name.trim()
        : trackType === 'subs' ? `${item.studio.trim()} (субтитры)` : item.studio.trim(),
    });
  }
  return result;
}

let voiceDictionaryCache: Map<string, VoiceDictionaryEntry> | null = null;
let voiceDictionaryPromise: Promise<Map<string, VoiceDictionaryEntry>> | null = null;
const voiceDictionaryListeners = new Set<() => void>();

/** Словарь озвучек загружается один раз на сессию и кэшируется. */
export function loadVoiceDictionary(): Promise<Map<string, VoiceDictionaryEntry>> {
  if (voiceDictionaryCache) return Promise.resolve(voiceDictionaryCache);
  voiceDictionaryPromise ??= apiRequest<unknown>('/api/catalog/voices', { auth: true })
    .then((raw) => {
      voiceDictionaryCache = normalizeVoiceDictionary(raw);
      voiceDictionaryListeners.forEach((listener) => listener());
      return voiceDictionaryCache;
    })
    .catch(() => {
      voiceDictionaryPromise = null;
      return new Map<string, VoiceDictionaryEntry>();
    });
  return voiceDictionaryPromise;
}

export function voiceDictionarySnapshot(): Map<string, VoiceDictionaryEntry> | null {
  return voiceDictionaryCache;
}

export function subscribeVoiceDictionary(listener: () => void): () => void {
  voiceDictionaryListeners.add(listener);
  return () => voiceDictionaryListeners.delete(listener);
}

/**
 * Озвучки карточки: материализованный агрегат плеера по voiceKeys и
 * словарю, порядок реестра сохранён. Тайтл ещё не проверен реестром или
 * словарь недоступен — тот же агрегат по родным релизам снимка.
 */
export function cardVoices(
  title: Pick<CanonicalTitle, 'releases' | 'voiceKeys' | 'voiceEpisodeCounts'>,
  dictionary: Map<string, VoiceDictionaryEntry> | null | undefined,
): Voice[] {
  if (title.voiceKeys?.length && dictionary?.size) {
    const voices = title.voiceKeys.flatMap((key, index) => {
      const entry = dictionary.get(key);
      if (!entry) return [];
      return [{
        id: key.split('#')[0].replace(/:subs$/, '-subs'),
        name: entry.name,
        studio: entry.studio,
        trackType: entry.trackType,
        episodeCount: title.voiceEpisodeCounts?.[index] ?? 0,
      }];
    });
    if (voices.length > 0) return voices;
  }
  return aggregateCardVoices(title.releases);
}

/** Порядок озвучек: полнота, дубляж выше субтитров, приоритет студии, имя. */
export function sortVoices(voices: Voice[]): Voice[] {
  return [...voices].sort((a, b) =>
    b.episodeCount - a.episodeCount
    || Number(a.trackType === 'subs') - Number(b.trackType === 'subs')
    || (STUDIO_PRIORITY[a.id.replace(/-subs$/, '')] ?? 50)
      - (STUDIO_PRIORITY[b.id.replace(/-subs$/, '')] ?? 50)
    || a.name.localeCompare(b.name, 'ru'));
}

/**
 * Имена озвучек плеера: всегда название озвучки — студия канонично по
 * словарю алиасов, обычная команда как есть, составная подпись сведена к
 * студии. Контейнерное/провайдерное имя участнику не показывается:
 * вместо номера — «Озвучка без названия».
 */
export function displayVoiceNames(
  voices: readonly { name: string; studio?: string; trackType?: VoiceTrackType }[],
): string[] {
  return voices.map((voice) => {
    if (voice.studio) {
      const normalized = normalizeVoiceLabels(voice.studio)[0];
      const studio = normalized?.studio ?? voice.studio;
      return voice.trackType === 'subs' && studio !== 'Субтитры'
        ? `${studio} (субтитры)` : studio;
    }
    return normalizeVoiceLabels(voice.name ?? '')[0]?.name ?? 'Озвучка без названия';
  });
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
 * Рейтинг для показа и сортировки: 0 у Shikimori означает «оценок ещё
 * нет», а не настоящий ноль, поэтому ноль, отрицательное и нечисловое
 * значение трактуются как отсутствие рейтинга (null).
 */
export function visibleRating(rating: number | null | undefined): number | null {
  return typeof rating === 'number' && Number.isFinite(rating) && rating > 0
    ? rating
    : null;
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

function episodesWord(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return 'серия';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'серии';
  return 'серий';
}

/**
 * Компактная подпись серий для карточки каталога: дубли одного названия
 * различимы без открытия по году, типу и сериям. Онгоинг показывает
 * вышедшие из запланированных («5 из 12 серий»), завершённый — итог
 * («28 серий», episodesAired у Shikimori для него ненадёжен), анонс —
 * запланированные. Фильм и промо-типы бейджа не получают: их тип уже
 * всё говорит, а «1 серия» только шумит. Нет данных — null, бейджа нет.
 */
export function cardEpisodesLabel(
  title: Pick<CanonicalTitle, 'status' | 'type' | 'episodes' | 'episodesAired'>,
): string | null {
  const type = title.type?.toLowerCase() ?? '';
  if (type === 'movie' || type === 'pv' || type === 'cm' || type === 'music') return null;
  const total = title.episodes && title.episodes > 0 ? title.episodes : null;
  const aired = title.episodesAired && title.episodesAired > 0
    ? Math.min(title.episodesAired, total ?? title.episodesAired)
    : null;
  if (title.status?.toLowerCase() === 'ongoing') {
    if (aired !== null && total !== null && aired < total) {
      return `${aired} из ${total} ${episodesWord(total)}`;
    }
    if (aired !== null && total === null) return `Вышло серий: ${aired}`;
    return total !== null ? `${total} ${episodesWord(total)}` : null;
  }
  return total !== null ? `${total} ${episodesWord(total)}` : null;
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

