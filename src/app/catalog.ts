// Клиент каталога AnHub (этап 3, 0N2-15/16/17/18/19/20, очередь 0N2-75).
// Контракт — STAGE3-BACKEND-NOTES.md: канонический тайтл по Shikimori ID,
// источники подключаются релизами, сессия обязательна для всех запросов.
import { apiRequest } from './api';

export type SourceId = 'aniliberty' | 'animevost' | 'animelib';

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
  /** Описание может появиться в снимке позже; экран показывает, если пришло. */
  description?: string | null;
  releases: Release[];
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
  source?: string;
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

export interface Episode {
  number: number;
  title: string | null;
  streams: Stream[];
}

export interface EpisodesResponse {
  shikimoriId: number;
  source: string;
  sourceId: string;
  episodes: Episode[];
}

export interface MatchCandidate {
  shikimoriId: number;
  name: string | null;
  russian: string | null;
  year: number | null;
  type: string | null;
  score: number;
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
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface MatchQueuePage {
  total: number;
  limit: number;
  offset: number;
  items: MatchQueueItem[];
}

function queryString(filters: CatalogFilters): string {
  const params = new URLSearchParams();
  if (filters.q?.trim()) params.set('q', filters.q.trim());
  if (filters.year) params.set('year', filters.year);
  if (filters.type) params.set('type', filters.type);
  if (filters.genre) params.set('genre', filters.genre);
  if (filters.status) params.set('status', filters.status);
  if (filters.source) params.set('source', filters.source);
  params.set('limit', String(filters.limit ?? 60));
  params.set('offset', String(filters.offset ?? 0));
  return params.toString();
}

/** Каталог или поиск: q непустой — /search, иначе /index. Фильтры общие. */
export function fetchCatalog(filters: CatalogFilters): Promise<CatalogPage> {
  const path = filters.q?.trim() ? '/api/catalog/search' : '/api/catalog/index';
  return apiRequest<CatalogPage>(`${path}?${queryString(filters)}`, { auth: true });
}

export function fetchSchedule(): Promise<ScheduleResponse> {
  return apiRequest<ScheduleResponse>('/api/catalog/schedule', { auth: true });
}

export async function fetchTitle(shikimoriId: number): Promise<CanonicalTitle> {
  const data = await apiRequest<{ version: number | string; title: CanonicalTitle }>(
    `/api/catalog/title/${shikimoriId}`,
    { auth: true },
  );
  return data.title;
}

export function fetchEpisodes(
  shikimoriId: number,
  source: string,
  sourceId: string,
): Promise<EpisodesResponse> {
  return apiRequest<EpisodesResponse>(
    `/api/catalog/title/${shikimoriId}/release/${encodeURIComponent(source)}/${encodeURIComponent(sourceId)}/episodes`,
    { auth: true },
  );
}

/**
 * Резервный источник потока (ADR 0015): прямой HLS одной серии, когда у
 * релиза нет playable-потоков или они упали. Провайдер скрыт: в UI его имени
 * нет, ошибка цепочки — данные с кодом причины для лога, не исключение.
 */
export interface ReserveStreamResult {
  ok: boolean;
  dubLabel?: string | null;
  streams?: Stream[];
  code?: string;
  message?: string;
  cached?: boolean;
}

export function fetchReserveStream(
  shikimoriId: number,
  episode: number,
  dubHint?: string | null,
): Promise<ReserveStreamResult> {
  const params = new URLSearchParams({ episode: String(episode) });
  if (dubHint?.trim()) params.set('dub', dubHint.trim());
  return apiRequest<ReserveStreamResult>(
    `/api/catalog/title/${shikimoriId}/stream/kodik?${params.toString()}`,
    { auth: true },
  );
}

export function fetchMatchQueue(status = 'pending', limit = 50, offset = 0): Promise<MatchQueuePage> {
  const params = new URLSearchParams({ status, limit: String(limit), offset: String(offset) });
  return apiRequest<MatchQueuePage>(`/api/admin/match-queue?${params.toString()}`, { auth: true });
}

export function resolveMatch(source: string, sourceId: string, shikimoriId: number): Promise<unknown> {
  return apiRequest(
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
};

export function sourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source;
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
  const order = ['aniliberty', 'animevost', 'animelib'];
  const present = new Set(title.releases.map((r) => r.source));
  return [...order.filter((s) => present.has(s)), ...[...present].filter((s) => !order.includes(s))];
}
