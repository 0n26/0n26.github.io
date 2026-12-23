// Lite-клиент каталога: декодирование снимка/дельты/страницы в те же
// объекты карточек, миграция старой локальной копии одним полным
// скачиванием, честный откат на прежний формат без lite на backend.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSession } from '../src/app/api';
import {
  cardVoices, decodeLiteCard, fetchCatalog, fetchCatalogDelta,
  fetchCatalogSnapshot, fetchCatalogVersion, fetchTitle,
  mergeLiteDictTail, normalizeLiteDict, type LiteDict,
} from '../src/app/catalog';
import {
  syncCatalogSnapshot, type CatalogSnapshotData, type CatalogSnapshotStore,
} from '../src/app/catalog-cache';

const dict: LiteDict = {
  g: ['Драма', 'Фэнтези'],
  t: ['tv'],
  s: ['released', 'ongoing'],
  v: ['anilibria#dub', 'animevost#dub'],
  p: ['https://shikimori.io/uploads/poster/animes/'],
};

const liteCard = {
  i: 52991, r: 'Фрирен', e: 'Frieren', p: [0, '#abc123'],
  y: 2023, t: 0, g: [0, 1], rt: 933, st: 0, ep: 28, ea: 28,
  vk: [0, 1], vc: [28, 12], rc: 3, sd: [5],
};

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
    status, headers: { 'content-type': 'application/json' },
  });
}

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('sessionStorage', memoryStorage());
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  saveSession({
    sessionToken: 'tok-1',
    user: { id: 'u1', username: 'nikita', avatarUrl: null, role: 'admin' },
  });
});

afterEach(() => { vi.unstubAllGlobals(); });

describe('lite-декодер карточки', () => {
  it('декодирует в тот же объект карточки без релизов и источников', () => {
    const card = decodeLiteCard(liteCard, dict);
    expect(card).toMatchObject({
      shikimoriId: 52991,
      titles: { ru: 'Фрирен', en: 'Frieren', original: null },
      posterUrl: 'https://shikimori.io/uploads/poster/animes/52991/main-abc123.webp',
      year: 2023, type: 'tv', genres: ['Драма', 'Фэнтези'], rating: 9.33,
      status: 'released', episodes: 28, episodesAired: 28,
      releases: [], voiceKeys: ['anilibria#dub', 'animevost#dub'],
      voiceEpisodeCounts: [28, 12], releaseCount: 3, scheduleDays: [5],
    });
    expect(JSON.stringify(card)).not.toContain('source');
  });

  it('битый индекс словаря и битая форма — null, а не полукарточка', () => {
    expect(decodeLiteCard({ ...liteCard, g: [99] }, dict)).toBeNull();
    expect(decodeLiteCard({ ...liteCard, vk: [7] }, dict)).toBeNull();
    expect(decodeLiteCard({ i: 'x' }, dict)).toBeNull();
    expect(decodeLiteCard(null, dict)).toBeNull();
    expect(normalizeLiteDict({ g: [1], t: [], s: [], v: [], p: [] })).toBeNull();
  });

  it('хвост словаря дописывается к локальному append-only', () => {
    const merged = mergeLiteDictTail(dict, { g: ['Экшен'], t: [], s: [], v: [], p: [] });
    expect(merged?.g).toEqual(['Драма', 'Фэнтези', 'Экшен']);
    expect(merged?.v).toEqual(dict.v);
  });

  it('cardVoices несёт счётчики серий из агрегата, а не нули', () => {
    const card = decodeLiteCard(liteCard, dict)!;
    const voices = cardVoices(card, new Map([
      ['anilibria#dub', { key: 'anilibria#dub', studio: 'AniLibria', trackType: 'dub' as const, name: 'AniLibria' }],
      ['animevost#dub', { key: 'animevost#dub', studio: 'AnimeVost', trackType: 'dub' as const, name: 'AnimeVost' }],
    ]));
    expect(voices.map((v) => [v.name, v.episodeCount])).toEqual([
      ['AniLibria', 28], ['AnimeVost', 12],
    ]);
  });
});

describe('lite-запросы каталога', () => {
  it('version с format=lite1; format=null — откат на прежний ответ', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({
      format: 'lite1', version: 230, builtAt: null, total: 1, degradedCount: 0,
      parts: 10, deltaFromVersion: 226,
    }));
    const lite = await fetchCatalogVersion();
    expect(lite.format).toBe('lite1');
    expect(new URL(fetchMock.mock.calls[0][0]).searchParams.get('format')).toBe('lite1');

    fetchMock.mockResolvedValueOnce(jsonResponse({
      format: null, version: 230, builtAt: null, total: 1, degradedCount: 0,
    }));
    fetchMock.mockResolvedValueOnce(jsonResponse({
      version: 230, builtAt: null, total: 1, sources: [], degraded: [],
      parts: 39, deltaFromVersion: 200,
    }));
    const fallback = await fetchCatalogVersion();
    expect(fallback.format).toBeUndefined();
    expect(fallback.parts).toBe(39);
    expect(new URL(fetchMock.mock.calls[2][0]).searchParams.has('format')).toBe(false);
  });

  it('snapshot частями: словарь с первой части, карточки декодированы', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      expect(parsed.searchParams.get('format')).toBe('lite1');
      const part = Number(parsed.searchParams.get('part'));
      return jsonResponse({
        format: 'lite1', version: 230, builtAt: null, total: 2,
        degradedCount: 1, part, parts: 2,
        ...(part === 0 ? { dict } : {}),
        items: [{ ...liteCard, i: 52991 + part }],
      });
    });
    const snapshot = await fetchCatalogSnapshot();
    expect(snapshot.items.map((item) => item.shikimoriId)).toEqual([52991, 52992]);
    expect(snapshot.items[0].releases).toEqual([]);
    expect(snapshot.liteDict).toEqual(dict);
    expect(snapshot.degradedCount).toBe(1);
  });

  it('snapshot lite_unavailable — прежний снимок частями без format', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(
      { error: { code: 'lite_unavailable', message: 'нет lite' } }, 409,
    ));
    fetchMock.mockResolvedValueOnce(jsonResponse({
      version: 230, builtAt: null, total: 0, sources: [], degraded: [],
      part: 0, parts: 1, items: [],
    }));
    const snapshot = await fetchCatalogSnapshot();
    expect(snapshot.format).toBeUndefined();
    expect(new URL(fetchMock.mock.calls[1][0]).searchParams.has('format')).toBe(false);
  });

  it('delta: размеры словаря в запросе, хвост сливается, upserts декодированы', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({
      status: 'ok', format: 'lite1', fromVersion: 230, toVersion: 231,
      version: 231, builtAt: null, total: 1, degradedCount: 0,
      dictTail: { g: ['Экшен'], t: [], s: [], v: [], p: [] },
      steps: [{
        fromVersion: 230, toVersion: 231, upsertCount: 1, deletedCount: 0,
        upserts: [{ ...liteCard, g: [2] }], deletedIds: [],
      }],
    }));
    const delta = await fetchCatalogDelta(230, dict);
    const parsed = new URL(fetchMock.mock.calls[0][0]);
    expect(parsed.searchParams.get('format')).toBe('lite1');
    expect(parsed.searchParams.get('dict')).toBe('2,1,2,2,1');
    expect(delta.steps[0].upserts[0].genres).toEqual(['Экшен']);
    expect(delta.liteDict?.g).toEqual(['Драма', 'Фэнтези', 'Экшен']);
  });

  it('index/search и title просят lite и не несут релизов', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({
      format: 'lite1', version: 230, builtAt: null, total: 1, limit: 60,
      offset: 0, degradedCount: 0, dict, items: [liteCard],
    }));
    const page = await fetchCatalog({});
    expect(page.items[0].releaseCount).toBe(3);
    expect(page.degradedCount).toBe(0);

    fetchMock.mockResolvedValueOnce(jsonResponse({
      format: 'lite1', version: 230,
      title: {
        shikimoriId: 52991, titles: { ru: 'Фрирен', en: null, original: null },
        posterUrl: null, year: 2023, type: 'tv', genres: [], rating: 9.33,
        status: 'released', episodes: 28, episodesAired: 28,
        nextEpisodeAt: null, voiceKeys: ['anilibria#dub'],
        voiceEpisodeCounts: [28], releaseCount: 3,
        description: 'Текст', voices: [], screenshots: [],
      },
      voices: [], screenshots: [],
    }));
    const title = await fetchTitle(52991);
    expect(title.releases).toEqual([]);
    expect(new URL(fetchMock.mock.calls[1][0]).searchParams.get('format')).toBe('lite1');
  });
});

describe('миграция локальной копии', () => {
  const localOld: CatalogSnapshotData = {
    version: 230, builtAt: null, sources: [], degraded: [], total: 1,
    items: [decodeLiteCard(liteCard, dict)!],
    storedAt: '2026-12-23T00:00:00.000Z',
  };

  function memoryStore() {
    let stored: CatalogSnapshotData | null = null;
    const store: CatalogSnapshotStore = {
      read: async () => stored,
      write: async (next) => { stored = next; },
    };
    return { store, get stored() { return stored; } };
  }

  it('копия прежнего формата на той же версии перекачивается полностью один раз', async () => {
    const { store } = memoryStore();
    const fetchDelta = vi.fn(async () => { throw new Error('delta не должна зваться'); });
    const result = await syncCatalogSnapshot(localOld, {
      store,
      fetchVersion: async () => ({
        format: 'lite1', version: 230, builtAt: null, total: 1,
        degradedCount: 0, parts: 10, deltaFromVersion: 226,
      }),
      fetchDelta,
      fetchSnapshot: async () => ({
        format: 'lite1', version: 230, builtAt: null, total: 1,
        degradedCount: 0, liteDict: dict,
        items: [decodeLiteCard(liteCard, dict)!],
      }),
    });
    expect(fetchDelta).not.toHaveBeenCalled();
    expect(result.snapshot?.format).toBe('lite1');
    expect(result.snapshot?.liteDict).toEqual(dict);
    expect(result.status.state).toBe('current');
  });

  it('lite-копия той же версии не перекачивается', async () => {
    const localLite = { ...localOld, format: 'lite1', liteDict: dict };
    const fetchSnapshot = vi.fn(async () => { throw new Error('snapshot не должен зваться'); });
    const result = await syncCatalogSnapshot(localLite, {
      store: memoryStore().store,
      fetchVersion: async () => ({
        format: 'lite1', version: 230, builtAt: null, total: 1,
        degradedCount: 0, parts: 10, deltaFromVersion: 226,
      }),
      fetchSnapshot,
    });
    expect(result.snapshot).toBe(localLite);
    expect(fetchSnapshot).not.toHaveBeenCalled();
  });

  it('откат backend без lite: старая копия не зацикливает перекачку', async () => {
    const fetchSnapshot = vi.fn(async () => { throw new Error('snapshot не должен зваться'); });
    const result = await syncCatalogSnapshot(localOld, {
      store: memoryStore().store,
      fetchVersion: async () => ({
        version: 230, builtAt: null, total: 1, sources: [], degraded: [],
        parts: 39, deltaFromVersion: 200,
      }),
      fetchSnapshot,
    });
    expect(result.snapshot).toBe(localOld);
    expect(result.status.state).toBe('current');
  });
});
