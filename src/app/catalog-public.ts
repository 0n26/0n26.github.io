// Persist only the catalog's public metadata contract. Never spread a backend
// object into a durable cache: future/private fields are deliberately dropped.
import type { CanonicalTitle, LiteDict } from './catalog';
import type { CatalogSnapshotData } from './catalog-cache';
import { isPosterHost } from './sw-rules';

const text = (value: unknown): string | null => typeof value === 'string' ? value : null;
const number = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
const integers = (value: unknown): number[] => Array.isArray(value) ? value.filter((v): v is number => Number.isSafeInteger(v) && v >= 0) : [];

export function publicPosterUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && isPosterHost(url.hostname) && !url.username && !url.password && !url.search && !url.hash
      && !/\/(?:stream|episodes|screenshots)(?:\/|$)/i.test(url.pathname)) return url.href;
  } catch { /* malformed or relative */ }
  return null;
}

export function publicCatalogCard(item: CanonicalTitle): CanonicalTitle {
  return {
    shikimoriId: item.shikimoriId,
    titles: { ru: text(item.titles.ru), en: text(item.titles.en), original: text(item.titles.original) },
    posterUrl: publicPosterUrl(item.posterUrl), year: number(item.year), type: text(item.type),
    genres: strings(item.genres), rating: number(item.rating), status: text(item.status),
    episodes: number(item.episodes), episodesAired: number(item.episodesAired),
    nextEpisodeAt: text(item.nextEpisodeAt), releases: [],
    releaseCount: number(item.releaseCount) ?? item.releases?.length ?? 0,
    ...(item.voiceKeys ? { voiceKeys: strings(item.voiceKeys), voiceEpisodeCounts: Array.isArray(item.voiceEpisodeCounts) ? item.voiceEpisodeCounts.map((n) => number(n) ?? 0) : [] } : {}),
    ...(item.scheduleDays ? { scheduleDays: integers(item.scheduleDays).filter((day) => day <= 6) } : {}),
  };
}

function publicDict(dict: LiteDict | null | undefined): LiteDict | null {
  if (!dict) return null;
  // Positional dictionaries must keep their length for a future delta. An
  // invalid/non-public poster prefix becomes a non-resolving sentinel.
  const sameLength = (v: unknown) => Array.isArray(v) ? v.map((x) => text(x) ?? 'unknown') : [];
  return {
    g: sameLength(dict.g), t: sameLength(dict.t), s: sameLength(dict.s), v: sameLength(dict.v),
    p: Array.isArray(dict.p) ? dict.p.map((p) => publicPosterUrl(p) ?? 'https://invalid.invalid/') : [],
  };
}

export function publicCatalogSnapshot(snapshot: CatalogSnapshotData): CatalogSnapshotData {
  return {
    version: snapshot.version, builtAt: text(snapshot.builtAt), sources: [], degraded: [],
    degradedCount: number(snapshot.degradedCount) ?? snapshot.degraded.length,
    format: text(snapshot.format), liteDict: publicDict(snapshot.liteDict),
    total: snapshot.items.length, items: snapshot.items.map(publicCatalogCard), storedAt: snapshot.storedAt,
  };
}

/** Scrub v1/v2 storage in a single IndexedDB versionchange transaction. */
export function migratePublicCatalog(
  db: IDBDatabase, tx: IDBTransaction, oldVersion: number,
  normalize: (value: unknown) => CatalogSnapshotData | null,
  metadataOf: (value: CatalogSnapshotData) => object,
): void {
  const titles = tx.objectStore('titles');
  const meta = tx.objectStore('meta');
  const replace = (snapshot: CatalogSnapshotData | null) => {
    titles.clear(); meta.clear();
    if (snapshot) {
      const clean = publicCatalogSnapshot(snapshot);
      for (const item of clean.items) titles.put(item);
      meta.put(metadataOf(clean), 'current');
    }
    if (db.objectStoreNames.contains('snapshot')) db.deleteObjectStore('snapshot');
  };
  if (oldVersion === 1 && db.objectStoreNames.contains('snapshot')) {
    const legacy = tx.objectStore('snapshot').get('current');
    legacy.onsuccess = () => replace(normalize(legacy.result));
    return;
  }
  const records = titles.getAll();
  const metadata = meta.get('current');
  const migrate = () => {
    if (records.readyState !== 'done' || metadata.readyState !== 'done') return;
    const row = metadata.result;
    const byId = new Map((records.result as CanonicalTitle[]).map((item) => [item.shikimoriId, item]));
    const items = Array.isArray(row?.order) ? row.order.map((id: number) => byId.get(id)) : [];
    replace(row && items.every(Boolean) && items.length === byId.size ? normalize({ ...row, items }) : null);
  };
  records.onsuccess = migrate;
  metadata.onsuccess = migrate;
}
