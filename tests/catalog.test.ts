import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSession, saveSession } from '../src/app/api';
import {
  fetchCatalog, fetchEpisodes, fetchMatchQueue, fetchReserveStream, fetchSchedule, fetchTitle,
  rejectMatch, resolveMatch, sourceLabel, statusLabel, titleAltName,
  titleName, titleSources, typeLabel, type CanonicalTitle,
} from '../src/app/catalog';

const user = { id: 'u1', username: 'nikita', avatarUrl: null, role: 'admin' };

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
    await fetchCatalog({ source: 'aniliberty', year: '2023', genre: 'Драма', limit: 60, offset: 120 });
    const [url, init] = fetchMock.mock.calls[0];
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/api/catalog/index');
    expect(parsed.searchParams.get('source')).toBe('aniliberty');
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

  it('title unwraps { title }, episodes encode sourceId', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ version: 2, title: { shikimoriId: 52991 } }))
      .mockResolvedValueOnce(jsonResponse({ shikimoriId: 52991, source: 'animelib', sourceId: 'a/b c', episodes: [] }));
    await expect(fetchTitle(52991)).resolves.toMatchObject({ shikimoriId: 52991 });
    await fetchEpisodes(52991, 'animelib', 'a/b c');
    expect(fetchMock.mock.calls[1][0]).toContain(
      '/api/catalog/title/52991/release/animelib/a%2Fb%20c/episodes',
    );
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

  it('type/status/source labels', () => {
    expect(typeLabel('tv')).toBe('TV');
    expect(typeLabel('movie')).toBe('Фильм');
    expect(typeLabel(null)).toBeNull();
    expect(statusLabel('ongoing')).toBe('Онгоинг');
    expect(sourceLabel('animevost')).toBe('AnimeVost');
    expect(sourceLabel('unknown')).toBe('unknown');
  });
});

describe('reserve stream client (ADR 0015)', () => {
  it('episode и подсказка озвучки уходят в query, ответ как данные', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      ok: true, dubLabel: 'AnimeVost',
      streams: [{ kind: 'hls', url: 'https://cdn.example/720.m3u8', quality: 720 }],
    }));
    const result = await fetchReserveStream(52991, 3, 'AnimeVost');
    const [url] = fetchMock.mock.calls[0];
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/api/catalog/title/52991/stream/kodik');
    expect(parsed.searchParams.get('episode')).toBe('3');
    expect(parsed.searchParams.get('dub')).toBe('AnimeVost');
    expect(result).toMatchObject({ ok: true, dubLabel: 'AnimeVost' });
  });

  it('отказ провайдера — ok:false с кодом, не исключение', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      ok: false, code: 'geo_blocked', message: 'недоступен',
    }));
    await expect(fetchReserveStream(52991, 1)).resolves
      .toMatchObject({ ok: false, code: 'geo_blocked' });
    const [url] = fetchMock.mock.calls[0];
    expect(new URL(url).searchParams.has('dub')).toBe(false);
  });
});
