import { catalogEntries } from '../catalogEntries.ts';
import type {
  AnimeSource, AnimeTitle, CatalogEntry, ChapterBlock, ChapterContent, ChapterEntry, Episode, EpisodeSources, ReadableSource,
} from '../source.ts';
import { positiveInteger, record, text, titleText } from '../values.ts';

const API = 'https://api.cdnlibs.org/api';
const PAGE_SIZE = 24;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const SLUG = /^[a-z0-9][a-z0-9-]*$/i;
const SLUG_URL = /^[a-z0-9]+--[a-z0-9-]+$/i;

export type LibSocialKey = 'animelib' | 'mangalib' | 'slashlib' | 'ranobelib' | 'hentailib';

interface LibSiteConfig {
  key: LibSocialKey;
  name: string;
  siteId: number;
  kind: 'anime' | 'manga' | 'ranobe';
  model: 'anime' | 'manga';
  origin: string;
}

const SITES: Readonly<Record<LibSocialKey, LibSiteConfig>> = {
  animelib: { key: 'animelib', name: 'AnimeLIB', siteId: 5, kind: 'anime', model: 'anime', origin: 'https://animelib.org' },
  mangalib: { key: 'mangalib', name: 'MangaLIB', siteId: 1, kind: 'manga', model: 'manga', origin: 'https://mangalib.me' },
  slashlib: { key: 'slashlib', name: 'SlashLIB', siteId: 2, kind: 'manga', model: 'manga', origin: 'https://slashlib.me' },
  ranobelib: { key: 'ranobelib', name: 'RanobeLIB', siteId: 3, kind: 'ranobe', model: 'manga', origin: 'https://ranobelib.me' },
  hentailib: { key: 'hentailib', name: 'HentaiLIB', siteId: 4, kind: 'manga', model: 'manga', origin: 'https://hentailib.me' },
};

const IMAGE_HOST_SUFFIXES = [
  '.cdnlibs.org', '.imglib.info', '.imgslib.link', '.hentaicdn.org', '.cdnrulib.link',
  '.mangalib.me', '.ranobelib.me', '.hentailib.me', '.shlib.life', '.slashlib.me', '.animelib.org',
] as const;

const FALLBACK_IMAGE_SERVERS: Readonly<Record<number, string>> = {
  1: 'https://img3.cdnlibs.org',
  2: 'https://img3.hentaicdn.org',
  3: 'https://img3.cdnlibs.org',
  4: 'https://img3h.hentaicdn.org',
};

function scalarText(value: unknown): string | undefined {
  if (typeof value === 'string') return text(value);
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function validAlias(value: unknown): string | undefined {
  const alias = text(value);
  if (!alias || alias.length > 256) return;
  return SLUG_URL.test(alias) || SLUG.test(alias) ? alias : undefined;
}

function labelFrom(value: unknown): string | undefined {
  return text(record(value)?.label) ?? text(value);
}

function allowedImageHost(hostname: string, config: LibSiteConfig): boolean {
  const host = hostname.toLowerCase();
  if (host === new URL(config.origin).hostname) return true;
  return IMAGE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

function imageUrl(value: unknown, config: LibSiteConfig): string | undefined {
  const raw = text(value);
  if (!raw) return;
  let url: URL;
  try {
    url = new URL(raw.startsWith('//') ? 'https:' + raw : raw);
  } catch {
    return;
  }
  if (url.protocol !== 'https:' || url.username || url.password || !allowedImageHost(url.hostname, config)) return;
  return url.href;
}

function httpsHref(value: unknown): string | undefined {
  const raw = text(value);
  if (!raw) return;
  try {
    const url = new URL(raw.startsWith('//') ? 'https:' + raw : raw);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
  } catch {
    return;
  }
}

function posterFrom(row: Record<string, unknown>, config: LibSiteConfig): string | undefined {
  const cover = record(row.cover);
  if (!cover) return;
  return imageUrl(cover.default, config) ?? imageUrl(cover.thumbnail, config) ?? imageUrl(cover.md, config);
}

function shikimoriIdFrom(row: Record<string, unknown>): number | undefined {
  const href = text(row.shikimori_href);
  const match = href ? /\/(?:animes?|mangas?|ranobe)\/(\d+)\b/.exec(href) : null;
  const id = match ? Number(match[1]) : record(row.shikimori)?.id;
  return positiveInteger(id) ? id : undefined;
}

function yearFrom(row: Record<string, unknown>): number | undefined {
  for (const value of [row.releaseDate, row.releaseDateString]) {
    const match = /((?:19|20)\d{2})/.exec(scalarText(value) ?? '');
    if (match) return Number(match[1]);
  }
}

function genresFrom(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return;
  const genres: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const name = text(record(item)?.name) ?? text(item);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    genres.push(name);
  }
  return genres.length > 0 ? genres : undefined;
}

function ageRatingFrom(value: unknown): string | undefined {
  const label = labelFrom(value);
  return label && label.length <= 12 && /^[A-Za-z0-9+\s-]+$/.test(label) ? label : undefined;
}

function catalogEntry(row: Record<string, unknown>, config: LibSiteConfig): CatalogEntry | undefined {
  const slug = text(row.slug);
  const alias = validAlias(row.slug_url)
    ?? (positiveInteger(row.id) && slug ? validAlias(row.id + '--' + slug) : undefined);
  if (!alias) return;
  const rus = titleText(row.rus_name);
  const main = titleText(row.name);
  const eng = titleText(row.eng_name);
  const name = rus ?? main ?? eng;
  if (!name) return;
  const alternateName = eng && eng !== name ? eng : main && main !== name ? main : undefined;
  return {
    alias,
    name,
    alternateName,
    poster: posterFrom(row, config),
    year: yearFrom(row),
    id: positiveInteger(row.id) ? row.id : undefined,
    shikimoriId: shikimoriIdFrom(row),
    ageRating: ageRatingFrom(row.ageRestriction),
    publishStatus: labelFrom(row.status),
    type: labelFrom(row.type),
    genres: genresFrom(row.genres),
  };
}

/** Extract readable text from a ProseMirror-style summary document (or a plain string). */
function summaryText(value: unknown, depth = 0): string | undefined {
  if (typeof value === 'string') return titleText(value);
  if (!value || depth > 24) return;
  if (Array.isArray(value)) {
    const parts = value.map((item) => summaryText(item, depth + 1)).filter(Boolean) as string[];
    return parts.length ? parts.join('\n\n') : undefined;
  }
  const node = record(value);
  if (!node) return;
  if (node.type === 'text') return text(node.text);
  if (node.type === 'paragraph' || node.type === 'heading') {
    const inner = summaryText(node.content, depth + 1);
    return inner ? titleText(inner) : undefined;
  }
  return summaryText(node.content, depth + 1);
}

function stripTags(html: string): string {
  return titleText(html.replace(/<[^>]*>/g, ' '))?.replace(/\s+/g, ' ') ?? '';
}

function contentBlocks(html: string, config: LibSiteConfig): ChapterBlock[] {
  const cleaned = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');
  const blocks: ChapterBlock[] = [];
  const pattern = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>|<p\b[^>]*>([\s\S]*?)<\/p>|<br\b[^>]*>/gi;
  let last = 0;
  let match: RegExpExecArray | null;
  const flush = (upto: number) => {
    const chunk = stripTags(cleaned.slice(last, upto));
    if (chunk) blocks.push({ type: 'text', text: chunk });
  };
  while ((match = pattern.exec(cleaned)) !== null) {
    flush(match.index);
    const whole = match[0];
    const doubleQuoted = match[1];
    const singleQuoted = match[2];
    const paragraph = match[3];
    if (paragraph !== undefined) {
      const value = stripTags(paragraph);
      if (value) blocks.push({ type: 'text', text: value });
    } else if (doubleQuoted !== undefined || singleQuoted !== undefined) {
      const src = (doubleQuoted ?? singleQuoted ?? '').trim();
      if (src) {
        try {
          const url = new URL(src, config.origin);
          if (url.protocol === 'https:' && !url.username && !url.password && allowedImageHost(url.hostname, config)) {
            blocks.push({ type: 'image', url: url.href });
          }
        } catch {
          // Ignore malformed image references in chapter HTML.
        }
      }
    }
    last = match.index + whole.length;
  }
  flush(cleaned.length);
  return blocks;
}

export function createLibSocialSource(key: LibSocialKey, fetcher: typeof fetch = globalThis.fetch): AnimeSource {
  const config = SITES[key];
  const imageServers = new Map<number, Promise<string>>();

  function headers(): Record<string, string> {
    return {
      Accept: 'application/json',
      'Accept-Language': 'ru,en;q=0.9',
      'Site-Id': String(config.siteId),
      Referer: config.origin + '/',
      'User-Agent': USER_AGENT,
    };
  }

  async function fetchJson(url: URL, signal: AbortSignal): Promise<unknown> {
    const response = await fetcher(url.href, { signal, credentials: 'omit', headers: headers() });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('LibSocial (' + config.key + '): HTTP ' + response.status);
    return response.json();
  }

  function apiUrl(path: string, params?: URLSearchParams): URL {
    const url = new URL(path, API + '/');
    if (params) url.search = params.toString();
    return url;
  }

  async function info(alias: string, signal: AbortSignal): Promise<Record<string, unknown> | null> {
    const fields = config.kind === 'anime'
      ? ['summary', 'genres', 'releaseDate', 'episodes_count']
      : ['summary', 'genres', 'releaseDate'];
    const withFields = new URLSearchParams();
    for (const field of fields) withFields.append('fields[]', field);
    let body: unknown;
    try {
      body = await fetchJson(apiUrl(config.model + '/' + encodeURIComponent(alias), withFields), signal);
    } catch (error) {
      // Some deployments reject optional fields with 422; plain info still carries the core fields.
      if (!(error instanceof Error) || !error.message.includes('HTTP 422')) throw error;
      body = await fetchJson(apiUrl(config.model + '/' + encodeURIComponent(alias)), signal);
    }
    if (body === null) return null;
    const root = record(body);
    const data = record(root?.data);
    if (!data || root?.data === undefined) return null;
    if (record(data)?.toast) return null;
    return data;
  }

  async function imageServerBase(signal: AbortSignal): Promise<string> {
    let pending = imageServers.get(config.siteId);
    if (!pending) {
      pending = (async () => {
        const params = new URLSearchParams();
        params.append('fields[]', 'imageServers');
        let body: unknown;
        try {
          body = await fetchJson(apiUrl('constants', params), signal);
        } catch {
          return FALLBACK_IMAGE_SERVERS[config.siteId] ?? config.origin;
        }
        const servers = record(record(body)?.data)?.imageServers;
        if (Array.isArray(servers)) {
          const preference: Readonly<Record<string, number>> = { compress: 0, secondary: 1, download: 2, main: 3 };
          const candidates = servers.flatMap((item) => {
            const row = record(item);
            if (!row) return [];
            const url = imageUrl(row.url, config)
              ?? (typeof row.url === 'string' && /^https:\/\//i.test(row.url) && !row.url.includes('@') ? row.url : undefined);
            const siteIds = Array.isArray(row.site_ids) ? row.site_ids : [];
            const id = text(row.id) ?? '';
            return url && siteIds.includes(config.siteId) ? [{ url, rank: preference[id] ?? 9 }] : [];
          }).sort((a, b) => a.rank - b.rank);
          if (candidates[0]) return candidates[0].url.replace(/\/$/, '');
        }
        return FALLBACK_IMAGE_SERVERS[config.siteId] ?? config.origin;
      })();
      imageServers.set(config.siteId, pending);
      pending.catch(() => imageServers.delete(config.siteId));
    }
    return pending;
  }

  async function getCatalog(query: string, page: number, signal: AbortSignal) {
    const params = new URLSearchParams();
    if (config.model === 'manga') params.append('site_id[]', String(config.siteId));
    params.set('page', String(page));
    params.set('limit', String(PAGE_SIZE));
    if (query) params.set('q', query);
    const body = record(await fetchJson(apiUrl(config.model, params), signal));
    const rows = body?.data;
    if (!body || !Array.isArray(rows)) throw new Error('LibSocial (' + config.key + '): invalid catalog response');
    const meta = record(body.meta);
    const currentPage = positiveInteger(meta?.current_page) ? meta.current_page : page;
    const hasNext = meta?.has_next_page === true || text(record(body.links)?.next) !== undefined;
    return {
      items: catalogEntries(rows, (row) => {
        const parsed = record(row);
        return parsed ? catalogEntry(parsed, config) : undefined;
      }),
      page: currentPage,
      // The API reports only has_next_page; expose the next page as a lower bound.
      totalPages: hasNext ? currentPage + 1 : currentPage,
    };
  }

  async function animeEpisodes(id: number, signal: AbortSignal): Promise<Episode[]> {
    const params = new URLSearchParams({ anime_id: String(id) });
    const body = record(await fetchJson(apiUrl('episodes', params), signal));
    if (!body || !Array.isArray(body.data)) throw new Error('LibSocial (' + config.key + '): invalid episode list');
    const episodes = new Map<string, Episode>();
    body.data.forEach((item, index) => {
      const row = record(item);
      if (!row) return;
      const idText = scalarText(row.id) ?? String(index + 1);
      if (episodes.has(idText)) return;
      const numberValue = Number(row.number);
      const itemNumber = Number(row.item_number);
      episodes.set(idText, {
        id: idText,
        number: Number.isFinite(numberValue) ? numberValue : Number.isFinite(itemNumber) ? itemNumber : index + 1,
        name: text(row.name),
        streams: [],
      });
    });
    return [...episodes.values()];
  }

  async function getTitle(alias: string, signal: AbortSignal): Promise<AnimeTitle | null> {
    if (!validAlias(alias)) return null;
    const data = await info(alias, signal);
    if (!data) return null;
    const entry = catalogEntry(data, config);
    if (!entry) throw new Error('LibSocial (' + config.key + '): invalid title response');
    const base: AnimeTitle = {
      ...entry,
      description: summaryText(data.summary),
      episodes: [],
    };
    if (config.kind !== 'anime') return base;
    const episodes = entry.id ? await animeEpisodes(entry.id, signal) : [];
    return {
      ...base,
      episodes,
      episodesTotal: episodes.length > 0 ? episodes.length : entry.episodesTotal,
    };
  }

  async function getEpisodeSources(episodeId: string, signal: AbortSignal): Promise<EpisodeSources> {
    if (!/^\d{1,20}$/.test(episodeId)) throw new Error('LibSocial (' + config.key + '): invalid episode id');
    const body = record(await fetchJson(apiUrl('episodes/' + encodeURIComponent(episodeId)), signal));
    const data = record(body?.data);
    if (!body || !data || !Array.isArray(data.players)) throw new Error('LibSocial (' + config.key + '): invalid episode response');
    const streams = new Map<string, { quality: number; url: string }>();
    let embedUrl: string | undefined;
    for (const item of data.players) {
      const player = record(item);
      if (!player) continue;
      const video = record(player.video);
      if (Array.isArray(video?.quality)) {
        for (const qualityItem of video.quality) {
          const row = record(qualityItem);
          const href = row ? httpsHref(row.href) : undefined;
          if (href && positiveInteger(row?.quality)) streams.set(href, { quality: row.quality, url: href });
        }
      }
      const rawSrc = text(player.src);
      if (!rawSrc) continue;
      let url: URL;
      try {
        url = new URL(rawSrc.startsWith('//') ? 'https:' + rawSrc : rawSrc);
      } catch {
        continue;
      }
      if (url.protocol !== 'https:' || url.username || url.password) continue;
      if (url.hostname === 'kodikplayer.com' && url.pathname.startsWith('/seria/')) {
        embedUrl ??= url.href;
      } else if (/\.(?:m3u8|mp4)$/i.test(url.pathname)) {
        const qualityMatch = /(?:^|\/)(\d{3,4})p?(?:\/|$)/.exec(url.pathname);
        const quality = qualityMatch ? Number(qualityMatch[1]) : 720;
        streams.set(url.href, { quality: positiveInteger(quality) ? quality : 720, url: url.href });
      }
    }
    return { streams: [...streams.values()], ...(embedUrl ? { embedUrl } : {}) };
  }

  async function getChapters(alias: string, signal: AbortSignal): Promise<readonly ChapterEntry[]> {
    if (!validAlias(alias)) throw new Error('LibSocial (' + config.key + '): invalid alias');
    const body = record(await fetchJson(apiUrl('manga/' + encodeURIComponent(alias) + '/chapters'), signal));
    if (!body || !Array.isArray(body.data)) throw new Error('LibSocial (' + config.key + '): invalid chapter list');
    return body.data.flatMap((item) => {
      const row = record(item);
      const volume = scalarText(row?.volume);
      const number = scalarText(row?.number);
      if (!row || !volume || !number) return [];
      const branches = (Array.isArray(row.branches) ? row.branches : []).flatMap((branchItem) => {
        const branch = record(branchItem);
        if (!branch) return [];
        const teams = (Array.isArray(branch.teams) ? branch.teams : [])
          .flatMap((teamItem) => {
            const teamName = text(record(teamItem)?.name);
            return teamName ? [teamName] : [];
          });
        const label = teams.length > 0 ? teams.join(' · ') : text(record(branch.user)?.username) ?? 'Основной перевод';
        return [{ id: scalarText(branch.branch_id) ?? null, label }];
      });
      return [{
        volume,
        number,
        numberSecondary: scalarText(row.number_secondary),
        name: text(row.name),
        branches: branches.length > 0 ? branches : [{ id: null, label: 'Основной перевод' }],
      }];
    });
  }

  async function getChapter(
    alias: string,
    chapter: { volume: string; number: string; branchId: string | null },
    signal: AbortSignal,
  ): Promise<ChapterContent | null> {
    if (!validAlias(alias) || !chapter.volume || !chapter.number
      || chapter.volume.length > 32 || chapter.number.length > 32) {
      throw new Error('LibSocial (' + config.key + '): invalid chapter');
    }
    const params = new URLSearchParams({ volume: chapter.volume, number: chapter.number });
    if (chapter.branchId !== null) {
      if (!/^[a-z0-9-]+$/i.test(chapter.branchId)) throw new Error('LibSocial (' + config.key + '): invalid branch');
      params.set('branch_id', chapter.branchId);
    }
    const body = record(await fetchJson(apiUrl('manga/' + encodeURIComponent(alias) + '/chapter', params), signal));
    if (body === null) return null;
    const data = record(body?.data);
    if (!data) throw new Error('LibSocial (' + config.key + '): invalid chapter response');

    let blocks: ChapterBlock[] = [];
    if (Array.isArray(data.pages) && data.pages.length > 0) {
      const base = await imageServerBase(signal);
      const pages = data.pages.flatMap((item) => {
        const page = record(item);
        const path = text(page?.url);
        if (!page || !path) return [];
        let url: URL;
        try {
          if (/^https:\/\//i.test(path)) {
            url = new URL(path);
            if (url.protocol !== 'https:' || !allowedImageHost(url.hostname, config)) return [];
          } else {
            url = new URL('/' + path.replace(/^\/+/, ''), base);
          }
        } catch {
          return [];
        }
        return [{
          url: url.href,
          slug: Number(page.slug),
          width: positiveInteger(page.width) ? page.width : undefined,
          height: positiveInteger(page.height) ? page.height : undefined,
        }];
      }).sort((a, b) => (Number.isFinite(a.slug) && Number.isFinite(b.slug) ? a.slug - b.slug : 0));
      blocks = pages.map((page) => ({
        type: 'image' as const,
        url: page.url,
        ...(page.width ? { width: page.width } : {}),
        ...(page.height ? { height: page.height } : {}),
      }));
    } else if (typeof data.content === 'string' && data.content) {
      blocks = contentBlocks(data.content, config);
    }

    return {
      volume: scalarText(data.volume) ?? chapter.volume,
      number: scalarText(data.number) ?? chapter.number,
      name: text(data.name),
      branchId: scalarText(data.branch_id) ?? chapter.branchId,
      blocks,
    };
  }

  const source: AnimeSource = {
    key: config.key,
    name: config.name,
    getCatalog,
    getTitle,
    ...(config.kind === 'anime' ? { getEpisodeSources } : {}),
  };
  if (config.kind === 'anime') return source;
  const readable: ReadableSource = {
    ...source,
    kind: config.kind,
    getChapters,
    getChapter,
  };
  return readable;
}

export function createAnimeLib(fetcher: typeof fetch = globalThis.fetch): AnimeSource {
  return createLibSocialSource('animelib', fetcher);
}

export function createMangaLib(fetcher: typeof fetch = globalThis.fetch): ReadableSource {
  return createLibSocialSource('mangalib', fetcher) as ReadableSource;
}

export function createSlashLib(fetcher: typeof fetch = globalThis.fetch): ReadableSource {
  return createLibSocialSource('slashlib', fetcher) as ReadableSource;
}

export function createRanobeLib(fetcher: typeof fetch = globalThis.fetch): ReadableSource {
  return createLibSocialSource('ranobelib', fetcher) as ReadableSource;
}

export function createHentaiLib(fetcher: typeof fetch = globalThis.fetch): ReadableSource {
  return createLibSocialSource('hentailib', fetcher) as ReadableSource;
}