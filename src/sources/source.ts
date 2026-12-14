export interface EpisodeRange {
  first: number;
  count: number;
}

export interface CatalogEntry {
  alias: string;
  name: string;
  alternateName?: string;
  searchName?: string;
  poster?: string;
  description?: string;
  year?: number;
  shikimoriId?: number;
  id?: number;
  ageRating?: string;
  publishStatus?: string;
  type?: string;
  season?: string;
  genres?: readonly string[];
  episodesTotal?: number;
  episodeDurationMinutes?: number;
  sourceKey?: string;
  sourceName?: string;
}

export interface CatalogResult {
  items: readonly CatalogEntry[];
  page: number;
  totalPages: number;
  incomplete?: boolean;
}

export interface CatalogOption {
  value: string;
  label: string;
  description?: string;
}

export interface CatalogFilters {
  genres?: readonly number[];
  types?: readonly string[];
  publishStatuses?: readonly string[];
  sorting?: string;
  seasons?: readonly string[];
  yearFrom?: number;
  yearTo?: number;
  ageRatings?: readonly string[];
}

export interface CatalogFilterOptions {
  genres: readonly { id: number; name: string }[];
  types: readonly CatalogOption[];
  publishStatuses: readonly CatalogOption[];
  sorting: readonly CatalogOption[];
  seasons: readonly CatalogOption[];
  years: readonly number[];
  ageRatings: readonly CatalogOption[];
  incomplete?: boolean;
}

export function hasCatalogFilters(filters?: CatalogFilters): boolean {
  return Boolean(
    filters?.genres?.length || filters?.types?.length || filters?.publishStatuses?.length
    || filters?.sorting || filters?.seasons?.length || filters?.yearFrom || filters?.yearTo
    || filters?.ageRatings?.length,
  );
}

export interface ScheduleEntry {
  day: number;
  alias: string;
  name: string;
  poster?: string;
  seasonComplete: boolean;
  publishedEpisode?: { id: string; number: number };
  nextEpisodeNumber?: number;
}

export interface Episode {
  id: string;
  number: number;
  name?: string;
  preview?: string;
  streams: readonly { quality: number; url: string }[];
  embedUrl?: string;
}

export interface AnimeTitle extends CatalogEntry {
  description?: string;
  episodes: readonly Episode[];
  restriction?: 'geo' | 'copyright' | 'unknown';
}

export interface FranchiseRelease extends CatalogEntry {
  order: number;
}

export interface Franchise {
  id: string;
  name: string;
  releases: readonly FranchiseRelease[];
}

export interface RelatedInfo {
  similar: readonly CatalogEntry[];
  /** Omitted when franchise data is unavailable; empty after a successful lookup with no matches. */
  franchises?: readonly Franchise[];
}

export interface ChapterBranch {
  id: string | null;
  label: string;
}

export interface ChapterEntry {
  volume: string;
  number: string;
  numberSecondary?: string;
  name?: string;
  branches: readonly ChapterBranch[];
}

export type ChapterBlock =
  | { type: 'image'; url: string; width?: number; height?: number }
  | { type: 'text'; text: string };

export interface ChapterContent {
  volume: string;
  number: string;
  name?: string;
  branchId: string | null;
  blocks: readonly ChapterBlock[];
}

export interface EpisodeSources {
  streams: readonly { quality: number; url: string }[];
  embedUrl?: string;
}

/** One external provider. Aliases are local to the provider; the catalog owns cross-provider links. */
export interface AnimeSource {
  key: string;
  name: string;
  getCatalog(query: string, page: number, signal: AbortSignal, filters?: CatalogFilters): Promise<CatalogResult>;
  getCatalogFilters?(signal: AbortSignal): Promise<CatalogFilterOptions>;
  getSchedule?(signal: AbortSignal): Promise<readonly ScheduleEntry[]>;
  /** Returns null for a missing title; transport or parsing failures reject. */
  getTitle(alias: string, signal: AbortSignal): Promise<AnimeTitle | null>;
  getRelated?(title: Pick<AnimeTitle, 'alias' | 'id'>, signal: AbortSignal): Promise<RelatedInfo>;
  /** Direct streams/embed for one episode, fetched on demand (some providers only expose them per episode). */
  getEpisodeSources?(episodeId: string, signal: AbortSignal): Promise<EpisodeSources>;
}

/** A provider whose titles are read as chapters (manga / ranobe) instead of watched as episodes. */
export interface ReadableSource extends AnimeSource {
  kind: 'manga' | 'ranobe';
  getChapters(alias: string, signal: AbortSignal): Promise<readonly ChapterEntry[]>;
  /** Returns null for a missing chapter; transport or parsing failures reject. */
  getChapter(alias: string, chapter: { volume: string; number: string; branchId: string | null }, signal: AbortSignal): Promise<ChapterContent | null>;
}

export function isReadableSource(source: AnimeSource): source is ReadableSource {
  const readable = source as Partial<ReadableSource>;
  return typeof readable.getChapters === 'function' && typeof readable.getChapter === 'function'
    && (readable.kind === 'manga' || readable.kind === 'ranobe');
}
