import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSession, saveSession } from '../src/app/api';
import {
  dedupeVoices, descriptionParagraphs, episodesLabel, fetchCatalog, fetchCatalogSnapshot,
  fetchCatalogVersion, fetchMatchQueue, fetchSchedule,
  matchItemDecided, matchQueuePagination, normalizeMatchQueuePage,
  parseShikimoriIdInput,
  fetchStream, fetchTitle, fetchVoiceEpisodes, normalizeDescription, normalizeScreenshots,
  normalizeStreams, rejectMatch, resolveMatch,
  statusLabel, titleAltName, titleName, titleSources, typeLabel, visibleRating,
  type CanonicalTitle,
} from '../src/app/catalog';
import {
  filterMatchPage, seasonGlueLabel, sourceLabel,
} from '../src/app/catalog-admin';

const user = { id: 'u1', username: 'nikita', avatarUrl: null, role: 'admin' as const };

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => [...map.keys()][i] ?? null,
    removeItem: (k) => { map.delete(k); },
    setItem: (k, v) => { map.set(k, String(v)); },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('sessionStorage', memoryStorage());
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  saveSession({ sessionToken: 'tok-1', user });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('catalog client', () => {
  it('index without query, filters and pagination in query string', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ total: 0, limit: 60, offset: 0, items: [] }));
    await fetchCatalog({ year: '2023', genre: 'Драма', limit: 60, offset: 120 });
    const [url, init] = fetchMock.mock.calls[0];
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/api/catalog/index');
    // Фильтра по источнику в каталоге нет: параметр не уходит на backend.
    expect(parsed.searchParams.has('source')).toBe(false);
    expect(parsed.searchParams.get('year')).toBe('2023');
    expect(parsed.searchParams.get('genre')).toBe('Драма');
    expect(parsed.searchParams.get('offset')).toBe('120');
    expect(init.headers.authorization).toContain('Bearer ');
  });

  it('search endpoint when q is non-empty, blank q falls back to index', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse({ total: 0, limit: 60, offset: 0, items: [] })));
    await fetchCatalog({ q: ' фрирен ' });
    expect(new URL(fetchMock.mock.calls[0][0]).pathname).toBe('/api/catalog/search');
    expect(new URL(fetchMock.mock.calls[0][0]).searchParams.get('q')).toBe('фрирен');
    await fetchCatalog({ q: '   ' });
    expect(new URL(fetchMock.mock.calls[1][0]).pathname).toBe('/api/catalog/index');
  });

  it('version и snapshot локального кэша: пути и Authorization', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse({ version: 110, total: 0, items: [] })));
    await fetchCatalogVersion();
    expect(new URL(fetchMock.mock.calls[0][0]).pathname).toBe('/api/catalog/version');
    expect(fetchMock.mock.calls[0][1].headers.authorization).toContain('Bearer ');
    await fetchCatalogSnapshot();
    expect(new URL(fetchMock.mock.calls[1][0]).pathname).toBe('/api/catalog/snapshot');
    expect(new URL(fetchMock.mock.calls[1][0]).searchParams.get('part')).toBe('0');
    expect(fetchMock.mock.calls[1][1].headers.authorization).toContain('Bearer ');
  });

  it('snapshot частями: собирает части одной версии, повторяет 502', async () => {
    let part1Calls = 0;
    fetchMock.mockImplementation((url: string) => {
      const part = new URL(url).searchParams.get('part');
      if (part === '1') {
        part1Calls += 1;
        if (part1Calls === 1) {
          return Promise.resolve(jsonResponse(
            { error: { code: 'upstream_unavailable', message: 'Сервис недоступен' } }, 502));
        }
      }
      return Promise.resolve(jsonResponse({
        version: 143, builtAt: null, total: 2, part: Number(part), parts: 2,
        items: [{ shikimoriId: Number(part) + 1 }],
      }));
    });
    const snapshot = await fetchCatalogSnapshot();
    expect(snapshot.items.map((t: any) => t.shikimoriId)).toEqual([1, 2]);
    expect(part1Calls).toBe(2);
    const urls = fetchMock.mock.calls.map((c: any) => new URL(c[0]));
    expect(urls[1].searchParams.get('version')).toBe('143');
  });

  it('title unwraps { title } with voices', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      version: 2,
      title: {
        shikimoriId: 52991,
        voices: [{ id: 'v1', name: 'AniLiberty', episodeCount: 28 }],
      },
    }));
    const title = await fetchTitle(52991);
    expect(title).toMatchObject({ shikimoriId: 52991 });
    expect(title.voices).toEqual([{ id: 'v1', name: 'AniLiberty', episodeCount: 28 }]);
    // Кадров ещё нет (backend не задеплоен) — пустой список, не undefined-мусор.
    expect(title.screenshots).toEqual([]);
  });

  it('title screenshots merged from title and top level, junk dropped', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      version: 2,
      screenshots: [
        'https://shikimori.one/system/screenshots/original/2.jpg',
        'https://shikimori.one/system/screenshots/original/1.jpg',
      ],
      title: {
        shikimoriId: 52991,
        screenshots: [
          'https://shikimori.one/system/screenshots/original/1.jpg',
          ' /relative.jpg ',
          42,
          '',
        ],
      },
    }));
    const title = await fetchTitle(52991);
    expect(title.screenshots).toEqual([
      'https://shikimori.one/system/screenshots/original/1.jpg',
      'https://shikimori.one/system/screenshots/original/2.jpg',
    ]);
    expect(normalizeScreenshots(undefined)).toEqual([]);
    expect(normalizeScreenshots('https://example.com/a.jpg')).toEqual([]);
  });

  it('title description: plain text от backend, пустое и мусор — null', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      version: 2,
      title: {
        shikimoriId: 52991,
        description: '  Отряд Химмеля вернулся домой.\n\nФрирен путешествует дальше.  ',
      },
    }));
    const title = await fetchTitle(52991);
    expect(title.description).toBe('Отряд Химмеля вернулся домой.\n\nФрирен путешествует дальше.');
    expect(descriptionParagraphs(title.description)).toEqual([
      'Отряд Химмеля вернулся домой.',
      'Фрирен путешествует дальше.',
    ]);
    // Пустое описание страницу не ломает: блок просто не рендерится.
    expect(normalizeDescription(null)).toBeNull();
    expect(normalizeDescription(undefined)).toBeNull();
    expect(normalizeDescription('   \n ')).toBeNull();
    expect(normalizeDescription(42)).toBeNull();
    expect(descriptionParagraphs(null)).toEqual([]);
    expect(descriptionParagraphs('')).toEqual([]);
    // Легитимные скобки и угловые скобки в plain text не режутся клиентом.
    expect(descriptionParagraphs('Сезон [2023], рейтинг <9>.\nОдна строка.'))
      .toEqual(['Сезон [2023], рейтинг <9>.\nОдна строка.']);
  });

  it('voice episodes: voiceId encoded, sorted, duplicates dropped', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      episodes: [
        { number: 2, title: 'Вторая' },
        { number: 1 },
        { number: 2, title: 'Дубль' },
        { number: 0 },
        { number: 'x' },
      ],
    }));
    await expect(fetchVoiceEpisodes(52991, 'voice/a b')).resolves.toEqual([
      { number: 1, title: null },
      { number: 2, title: 'Вторая' },
    ]);
    expect(fetchMock.mock.calls[0][0]).toContain(
      '/api/catalog/title/52991/voice/voice%2Fa%20b/episodes',
    );
  });

  it('voice episodes: родные сегменты нормализуются, битые отбрасываются', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      episodes: [
        { number: 1, title: null, skipSegments: [
          { kind: 'ed', start: 1320, end: 1410 },
          { kind: 'op', start: 12, end: 102 },
          { kind: 'op', start: 1, end: 91 },
        ] },
        { number: 2, title: null, skipSegments: [
          { kind: 'op', start: 90, end: 10 },
          { kind: 'recap', start: 0, end: 90 },
          { kind: 'ed', start: -5, end: 90 },
          { kind: 'ed', start: 0, end: 601 },
          { kind: 'op', start: '12', end: 102 },
        ] },
        { number: 3, title: null },
      ],
    }));
    await expect(fetchVoiceEpisodes(52991, 'v1')).resolves.toEqual([
      { number: 1, title: null, skipSegments: [
        { kind: 'op', start: 12, end: 102 },
        { kind: 'ed', start: 1320, end: 1410 },
      ] },
      { number: 2, title: null },
      { number: 3, title: null },
    ]);
  });

  it('stream: voice and episode in query, streams normalized', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      streams: [
        { url: 'https://cdn.example/720.m3u8', type: 'hls', quality: 720, label: '720p' },
        { url: 'https://cdn.example/480.mp4', type: 'mp4', quality: '480' },
        { url: 'https://player.example/embed/1', type: 'embed', quality: null },
        { url: '', type: 'hls', quality: 1080 },
        { type: 'hls', quality: 1080 },
      ],
    }));
    await expect(fetchStream(52991, 'v1', 3)).resolves.toEqual([
      { kind: 'hls', url: 'https://cdn.example/720.m3u8', quality: 720, label: '720p' },
      { kind: 'mp4', url: 'https://cdn.example/480.mp4', quality: 480, label: null },
      { kind: 'embed', url: 'https://player.example/embed/1', quality: null, label: null },
    ]);
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.pathname).toBe('/api/catalog/title/52991/stream');
    expect(url.searchParams.get('voice')).toBe('v1');
    expect(url.searchParams.get('episode')).toBe('3');
  });

  it('schedule and match queue endpoints', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ version: 2, builtAt: null, days: [] }))
      .mockResolvedValueOnce(jsonResponse({ total: 0, limit: 50, offset: 0, items: [] }));
    await fetchSchedule();
    expect(fetchMock.mock.calls[0][0]).toContain('/api/catalog/schedule');
    await fetchMatchQueue('pending');
    const url = new URL(fetchMock.mock.calls[1][0]);
    expect(url.pathname).toBe('/api/admin/match-queue');
    expect(url.searchParams.get('status')).toBe('pending');
  });

  it('match queue pagination params go to the API as limit/offset', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      total: 55, limit: 20, offset: 40, page: 3, totalPages: 3,
      hasPrev: true, hasNext: false, items: [],
    }));
    const page = await fetchMatchQueue('pending', 20, 40);
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.searchParams.get('limit')).toBe('20');
    expect(url.searchParams.get('offset')).toBe('40');
    expect(page).toMatchObject({ total: 55, page: 3, totalPages: 3, hasNext: false });
  });

  it('match queue: даты, статус решения, честный total и фильтр страницы', () => {
    const page = normalizeMatchQueuePage({
      total: 2, limit: 20, offset: 0, page: 1, totalPages: 1,
      hasPrev: false, hasNext: false,
      items: [
        {
          source: 'animelib', sourceId: 'a1', status: 'resolved',
          createdAt: '2026-12-19T10:00:00Z', updatedAt: '2026-12-20T10:00:00Z',
          release: { titles: { ru: 'Фрирен', en: 'Frieren', original: null } },
          candidates: [{ shikimoriId: 52991, russian: 'Фрирен', score: 0.91 }],
        },
        {
          source: 'yummy', sourceId: 'y1', status: 'pending',
          release: { titles: { ru: 'Другое', en: null, original: null } },
          candidates: [],
        },
        { sourceId: 'без источника' },
      ],
    });
    expect(page.items).toHaveLength(2);
    expect(page.items[0]).toMatchObject({
      status: 'resolved',
      createdAt: '2026-12-19T10:00:00Z',
      updatedAt: '2026-12-20T10:00:00Z',
    });
    expect(matchItemDecided(page.items[0])).toBe(true);
    expect(matchItemDecided(page.items[1])).toBe(false);
    expect(page.items[1].createdAt).toBeNull();
    expect(filterMatchPage(page.items, 'frieren', 'all', 'updated-desc')
      .map((item) => item.sourceId)).toEqual(['a1']);
    expect(filterMatchPage(page.items, '', 'yummy', 'name')
      .map((item) => item.sourceId)).toEqual(['y1']);
    expect(filterMatchPage(page.items, '', 'all', 'confidence-asc')
      .map((item) => item.sourceId)).toEqual(['a1', 'y1']);
    // Отсутствующий total — null, настоящий ноль сохраняется.
    expect(normalizeMatchQueuePage({ items: [] }).total).toBeNull();
    expect(normalizeMatchQueuePage({ total: 0, items: [] }).total).toBe(0);
  });

  it('parseShikimoriIdInput: число и ссылка да, мусор нет', () => {
    expect(parseShikimoriIdInput('52991')).toBe(52991);
    expect(parseShikimoriIdInput('  52991 ')).toBe(52991);
    expect(parseShikimoriIdInput('https://shikimori.one/animes/52991-sousou-no-frieren')).toBe(52991);
    expect(parseShikimoriIdInput('https://shikimori.io/animes/1')).toBe(1);
    for (const bad of ['', 'abc', '0', '-1', '1.5', '52 991', 'https://example.com/animes/1',
      'https://shikimori.one/mangas/1', 'shikimori 52991']) {
      expect(parseShikimoriIdInput(bad), bad).toBeNull();
    }
  });

  it('seasonGlueLabel: склейка сезонов, коллекция и обычный релиз', () => {
    expect(seasonGlueLabel({ seasonGlue: true, glueKind: 'seasons' }))
      .toContain('первой частью');
    expect(seasonGlueLabel({ seasonGlue: true, glueKind: 'collection' }))
      .toContain('отклоняется');
    expect(seasonGlueLabel({ seasonGlue: false, glueKind: null })).toBeNull();
    expect(seasonGlueLabel({})).toBeNull();
  });

  it('matchQueuePagination: диапазон, зажим страницы, окно номеров', () => {
    expect(matchQueuePagination(55, 3, 20)).toEqual({
      totalPages: 3, page: 3, from: 41, to: 55, pages: [1, 2, 3],
    });
    expect(matchQueuePagination(0, 5, 20)).toEqual({
      totalPages: 1, page: 1, from: 0, to: 0, pages: [1],
    });
    expect(matchQueuePagination(1000, 25, 20).pages)
      .toEqual([1, 2, '…', 24, 25, 26, '…', 49, 50]);
    expect(matchQueuePagination(1000, 999, 20).page).toBe(50);
    expect(matchQueuePagination(4, 1, 20)).toMatchObject({ totalPages: 1, from: 1, to: 4 });
  });

  it('resolve posts shikimoriId, reject posts empty, ids encoded', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse({ ok: true })));
    await resolveMatch('animevost', 'id/1', 52991);
    expect(fetchMock.mock.calls[0][0]).toContain('/api/admin/match-queue/animevost/id%2F1/resolve');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ shikimoriId: 52991 });
    await rejectMatch('animevost', 'id/1');
    expect(fetchMock.mock.calls[1][0]).toContain('/reject');
    expect(fetchMock.mock.calls[1][1].method).toBe('POST');
  });

  it('401 clears the session so screens can offer login', async () => {
    fetchMock.mockResolvedValue(jsonResponse(
      { error: { code: 'unauthorized', message: 'expired' } }, 401,
    ));
    await expect(fetchCatalog({})).rejects.toMatchObject({ status: 401 });
    expect(getSession()).toBeNull();
  });

  it('no session: request fails locally without fetch', async () => {
    localStorage.clear();
    sessionStorage.clear();
    await expect(fetchCatalog({})).rejects.toMatchObject({ code: 'unauthorized' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('catalog labels', () => {
  const title = {
    shikimoriId: 1,
    titles: { ru: 'Фрирен', en: 'Frieren', original: 'Sousou no Frieren' },
    releases: [
      { source: 'animelib' }, { source: 'aniliberty' }, { source: 'aniliberty' },
    ],
  } as unknown as CanonicalTitle;

  it('names prefer russian, alt is the next distinct', () => {
    expect(titleName(title.titles)).toBe('Фрирен');
    expect(titleAltName(title.titles)).toBe('Frieren');
    expect(titleName({ ru: null, en: null, original: null })).toBe('Без названия');
    expect(titleAltName({ ru: 'A', en: 'A', original: null })).toBeNull();
  });

  it('sources are unique in stable order', () => {
    expect(titleSources(title)).toEqual(['aniliberty', 'animelib']);
  });

  it('episodesLabel: released Frieren 27/28 in Shikimori shows full 28', () => {
    const frieren = { status: 'released', episodes: 28, episodesAired: 27 };
    expect(episodesLabel(frieren, [{ id: 'v', name: 'AniLiberty', episodeCount: 28 }])).toBe('Серий: 28');
    expect(episodesLabel(frieren)).toBe('Серий: 28');
    expect(episodesLabel({ status: 'released', episodes: 37, episodesAired: 0 })).toBe('Серий: 37');
    expect(episodesLabel({ status: 'ongoing', episodes: 12, episodesAired: 5 },
      [{ id: 'v', name: 'X', episodeCount: 6 }])).toBe('Серий: 6 из 12');
    expect(episodesLabel({ status: 'ongoing', episodes: null, episodesAired: 5 })).toBe('Вышло серий: 5');
  });

  it('visibleRating: 0 — отсутствие рейтинга, бейдж ★0.00 не показывается', () => {
    expect(visibleRating(0)).toBeNull();
    expect(visibleRating(null)).toBeNull();
    expect(visibleRating(undefined)).toBeNull();
    expect(visibleRating(-1)).toBeNull();
    expect(visibleRating(Number.NaN)).toBeNull();
    expect(visibleRating(0.5)).toBe(0.5);
    expect(visibleRating(9.31)).toBe(9.31);
  });

  it('type/status/source labels', () => {
    expect(typeLabel('tv')).toBe('TV');
    expect(typeLabel('movie')).toBe('Фильм');
    expect(typeLabel(null)).toBeNull();
    expect(statusLabel('ongoing')).toBe('Онгоинг');
    expect(sourceLabel('animevost')).toBe('AnimeVost');
    expect(sourceLabel('unknown')).toBe('unknown');
  });
});

describe('voices and stream normalization (player rebuild)', () => {
  it('dedupeVoices: by id and by name, keeps largest episode count', () => {
    expect(dedupeVoices([
      { id: 'v1', name: 'AniLiberty', episodeCount: 12 },
      { id: 'v1', name: 'AniLiberty', episodeCount: 28 },
      { id: 'v2', name: ' aniliberty ', episodeCount: 28 },
      { id: 'v3', name: 'AnimeVost', episodeCount: 10 },
      { id: 'v4', name: 'AnimeVost', episodeCount: 4 },
    ])).toEqual([
      { id: 'v2', name: 'aniliberty', studio: 'AniLibria', trackType: 'dub', episodeCount: 28 },
      { id: 'v3', name: 'AnimeVost', studio: 'AnimeVost', trackType: 'dub', episodeCount: 10 },
    ]);
    // Прежнее и каноничное написание одной студии — один пункт меню,
    // безымянные контейнеры схлопываются в одну подпись без номера.
    expect(dedupeVoices([
      { id: 'a', name: 'AniLiberty', episodeCount: 12 },
      { id: 'b', name: 'AniLibria.TV', episodeCount: 28 },
      { id: 'c', name: 'AnimeLIB', episodeCount: 10 },
      { id: 'd', name: 'YummyAnime', episodeCount: 28 },
      { id: 'e', name: '', episodeCount: 3 },
    ])).toEqual([
      { id: 'b', name: 'AniLibria.TV', studio: 'AniLibria', trackType: 'dub', episodeCount: 28 },
      { id: 'd', name: 'YummyAnime', studio: undefined, trackType: 'dub', episodeCount: 28 },
    ]);
    expect(dedupeVoices(undefined)).toEqual([]);
    expect(dedupeVoices(null)).toEqual([]);
  });

  it('normalizeStreams infers kind from url when type is unknown', () => {
    expect(normalizeStreams([
      { url: 'https://cdn.example/a.m3u8?token=1', quality: 720 },
      { url: 'https://cdn.example/b.mp4', quality: null },
      { url: 'https://player.example/watch/1' },
      'junk',
      null,
    ])).toEqual([
      { kind: 'hls', url: 'https://cdn.example/a.m3u8?token=1', quality: 720, label: null },
      { kind: 'mp4', url: 'https://cdn.example/b.mp4', quality: null, label: null },
      { kind: 'embed', url: 'https://player.example/watch/1', quality: null, label: null },
    ]);
    expect(normalizeStreams(undefined)).toEqual([]);
  });

  it('normalizeStreams makes relative /api/ proxy urls absolute via gateway', () => {
    expect(normalizeStreams([
      { url: '/api/catalog/title/52991/stream/sibnet/proxy?token=abc', type: 'mp4', quality: null, label: 'MP4' },
      { url: 'https://cdn.example/b.mp4', type: 'mp4' },
    ])).toEqual([
      {
        kind: 'mp4',
        url: 'https://anhub-gateway.0n26.workers.dev/api/catalog/title/52991/stream/sibnet/proxy?token=abc',
        quality: null, label: 'MP4',
      },
      { kind: 'mp4', url: 'https://cdn.example/b.mp4', quality: null, label: null },
    ]);
  });
});
