// Локальный кэш каталога: синхронизация версии, устойчивость к 500/офлайн,
// локальный поиск/фильтры, тексты индикатора.
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/app/api';
import type { CanonicalTitle } from '../src/app/catalog';
import {
  applyCatalogDelta, catalogCacheStatusLabel, catalogVersionCheckDelayMs,
  CATALOG_VERSION_CHECK_MS, normalizeCatalogVersion,
  normalizeStoredSnapshot, shouldRunTriggeredVersionCheck, snapshotFromResponse,
  syncCatalogSnapshot,
  type CatalogSnapshotData, type CatalogSnapshotStore,
} from '../src/app/catalog-cache';
import { filterCatalogItems } from '../src/app/catalog-search';

function title(partial: Partial<CanonicalTitle>): CanonicalTitle {
  return {
    shikimoriId: 1,
    titles: { ru: 'Фрирен', en: 'Frieren', original: 'Sousou no Frieren' },
    posterUrl: null, year: 2023, type: 'tv', genres: ['Драма', 'Фэнтези'],
    rating: 9.3, status: 'released', episodes: 28, episodesAired: 28,
    nextEpisodeAt: null, releases: [], ...partial,
  };
}

function snapshot(version: number, items = [title({})]): CatalogSnapshotData {
  return {
    version, builtAt: '2026-12-19T18:28:00.000Z', sources: [], degraded: [],
    total: items.length, items, storedAt: '2026-12-19T18:30:00.000Z',
  };
}

function memoryStore(initial: CatalogSnapshotData | null = null) {
  let stored = initial;
  const store: CatalogSnapshotStore = {
    read: async () => stored,
    write: async (next) => { stored = next; },
  };
  return { store, get stored() { return stored; } };
}

const versionResponse = (version: number | null) => ({
  version, builtAt: '2026-12-19T18:28:00.000Z', total: 1, degraded: [],
});
const snapshotResponse = (version: number) => ({
  version, builtAt: '2026-12-19T18:28:00.000Z', total: 1, degraded: [],
  items: [title({ shikimoriId: version })],
});

describe('catalog-cache: форма снимка и версии', () => {
  it('версия числом и строкой, мусор — null', () => {
    expect(normalizeCatalogVersion(110)).toBe(110);
    expect(normalizeCatalogVersion('110')).toBe(110);
    expect(normalizeCatalogVersion(0)).toBeNull();
    expect(normalizeCatalogVersion(-1)).toBeNull();
    expect(normalizeCatalogVersion('v110')).toBeNull();
    expect(normalizeCatalogVersion(null)).toBeNull();
    expect(normalizeCatalogVersion(undefined)).toBeNull();
  });

  it('битый ответ снимка не превращается в копию', () => {
    expect(snapshotFromResponse(null)).toBeNull();
    expect(snapshotFromResponse({ version: 'x', builtAt: null, total: 0, items: [] })).toBeNull();
    expect(snapshotFromResponse(
      { version: 5, builtAt: null, total: 9, items: [title({}), null as never] },
    )).toBeNull();
    expect(snapshotFromResponse({ version: 5, builtAt: null, total: 2, items: [title({}), title({})] })).toBeNull();
    expect(normalizeStoredSnapshot('мусор')).toBeNull();
    expect(normalizeStoredSnapshot(snapshot(7))?.version).toBe(7);
  });
});

describe('catalog-cache: локальный поиск и фильтры зеркалят backend', () => {
  const items = [
    title({}),
    title({
      shikimoriId: 2, titles: { ru: 'Наруто', en: 'Naruto', original: null },
      year: 2002, type: 'tv', genres: ['Экшен'], status: 'released',
    }),
    title({
      shikimoriId: 3, titles: { ru: null, en: 'Ongoing Movie', original: null },
      year: 2023, type: 'movie', genres: ['Драма'], status: 'ongoing',
    }),
  ];
  const ids = (list: CanonicalTitle[]) => list.map((t) => t.shikimoriId);

  it('поиск по ru/en/original без учёта регистра', () => {
    expect(ids(filterCatalogItems(items, { q: 'фрир' }))).toEqual([1]);
    expect(ids(filterCatalogItems(items, { q: 'NARUTO' }))).toEqual([2]);
    expect(ids(filterCatalogItems(items, { q: 'sousou' }))).toEqual([1]);
    expect(ids(filterCatalogItems(items, { q: 'нет такого' }))).toEqual([]);
  });

  it('опечатка в запросе находит тайтл, точный поиск опечатками не разбавляется', () => {
    expect(ids(filterCatalogItems(items, { q: 'фрирн' }))).toEqual([1]);
    expect(ids(filterCatalogItems(items, { q: 'narito' }))).toEqual([2]);
    expect(ids(filterCatalogItems(items, { q: 'sousou friern' }))).toEqual([1]);
    // Точный результат есть — fuzzy-проход не добавляет лишнего.
    expect(ids(filterCatalogItems(items, { q: 'наруто' }))).toEqual([2]);
    // Фильтры действуют и на fuzzy-проходе.
    expect(ids(filterCatalogItems(items, { q: 'фрирн', year: '2002' }))).toEqual([]);
  });

  it('год, тип, жанр, статус — равенство, жанр без учёта регистра', () => {
    expect(ids(filterCatalogItems(items, { year: '2023' }))).toEqual([1, 3]);
    expect(ids(filterCatalogItems(items, { type: 'movie' }))).toEqual([3]);
    expect(ids(filterCatalogItems(items, { genre: 'драма' }))).toEqual([1, 3]);
    expect(ids(filterCatalogItems(items, { status: 'ongoing', year: '2023' }))).toEqual([3]);
    expect(ids(filterCatalogItems(items, {}))).toEqual([1, 2, 3]);
  });
});

describe('catalog-cache: синхронизация версии', () => {
  it('та же версия: снимок не качается, состояние current', async () => {
    const local = snapshot(110);
    const fetchSnapshot = vi.fn(async () => snapshotResponse(110));
    const result = await syncCatalogSnapshot(local, {
      store: memoryStore(local).store,
      fetchVersion: async () => versionResponse(110),
      fetchSnapshot,
    });
    expect(result.snapshot).toBe(local);
    expect(result.status).toMatchObject({ state: 'current', version: 110 });
    expect(fetchSnapshot).not.toHaveBeenCalled();
  });

  it('невалидная удалённая версия не помечает локальный снимок актуальным', async () => {
    const local = snapshot(110);
    const mem = memoryStore(local);
    const result = await syncCatalogSnapshot(local, {
      store: mem.store, fetchVersion: async () => versionResponse(null),
    });
    expect(result.snapshot).toBe(local);
    expect(result.status.state).toBe('stale');
    expect(result.error).toBeInstanceOf(Error);
  });

  it('новая версия: снимок скачан, записан в хранилище, состояние updating→current', async () => {
    const local = snapshot(110);
    const mem = memoryStore(local);
    const states: string[] = [];
    const result = await syncCatalogSnapshot(local, {
      store: mem.store,
      fetchVersion: async () => versionResponse(111),
      fetchSnapshot: async () => snapshotResponse(111),
      onStatus: (s) => states.push(s.state),
    });
    expect(result.snapshot?.version).toBe(111);
    expect(mem.stored?.version).toBe(111);
    expect(result.status.state).toBe('current');
    expect(states).toEqual(['checking', 'updating', 'current']);
  });

  it('первый визит без копии: снимок скачивается сразу', async () => {
    const mem = memoryStore();
    const result = await syncCatalogSnapshot(null, {
      store: mem.store,
      fetchVersion: async () => versionResponse(110),
      fetchSnapshot: async () => snapshotResponse(110),
    });
    expect(result.snapshot?.version).toBe(110);
    expect(mem.stored?.version).toBe(110);
  });

  it('500 на проверке версии: локальная копия остаётся, состояние stale', async () => {
    const local = snapshot(110);
    const result = await syncCatalogSnapshot(local, {
      store: memoryStore(local).store,
      fetchVersion: async () => { throw new ApiError('http_error', 'Сервер ответил 500', 500); },
      fetchSnapshot: async () => snapshotResponse(111),
      isOnline: () => true,
    });
    expect(result.snapshot).toBe(local);
    expect(result.status).toMatchObject({ state: 'stale', version: 110 });
  });

  it('нет сети на проверке версии: локальная копия, состояние offline', async () => {
    const local = snapshot(110);
    const result = await syncCatalogSnapshot(local, {
      store: memoryStore(local).store,
      fetchVersion: async () => { throw new ApiError('network_error', 'Сеть недоступна', 0); },
      isOnline: () => false,
    });
    expect(result.snapshot).toBe(local);
    expect(result.status.state).toBe('offline');
  });

  it('500 при скачивании нового снимка: старая копия не теряется', async () => {
    const local = snapshot(110);
    const mem = memoryStore(local);
    const result = await syncCatalogSnapshot(local, {
      store: mem.store,
      fetchVersion: async () => versionResponse(111),
      fetchSnapshot: async () => { throw new ApiError('http_error', 'Сервер ответил 500', 500); },
      isOnline: () => true,
    });
    expect(result.snapshot).toBe(local);
    expect(mem.stored).toBe(local);
    expect(result.status).toMatchObject({ state: 'stale', version: 110, remoteVersion: 111 });
  });

  it('без копии и без сети: unavailable, экран уйдёт в запасной путь', async () => {
    const result = await syncCatalogSnapshot(null, {
      store: memoryStore().store,
      fetchVersion: async () => { throw new ApiError('network_error', 'Сеть недоступна', 0); },
      isOnline: () => false,
    });
    expect(result.snapshot).toBeNull();
    expect(result.status.state).toBe('unavailable');
  });

  it('401 пробрасывается: каталог без сессии не показываем даже из копии', async () => {
    const local = snapshot(110);
    const error = new ApiError('unauthorized', 'Нужен вход', 401);
    const result = await syncCatalogSnapshot(local, {
      store: memoryStore(local).store,
      fetchVersion: async () => { throw error; },
    });
    expect(result.error).toBe(error);
    expect(result.status.state).toBe('unavailable');
  });

  it('версия сервера ниже локальной копию не даунгрейдит', async () => {
    const local = snapshot(111);
    const fetchSnapshot = vi.fn(async () => snapshotResponse(110));
    const result = await syncCatalogSnapshot(local, {
      store: memoryStore(local).store,
      fetchVersion: async () => versionResponse(110),
      fetchSnapshot,
    });
    expect(result.snapshot).toBe(local);
    expect(result.status.state).toBe('current');
    expect(fetchSnapshot).not.toHaveBeenCalled();
  });

  it('битый снимок новой версии старую копию не портит', async () => {
    const local = snapshot(110);
    const mem = memoryStore(local);
    const result = await syncCatalogSnapshot(local, {
      store: mem.store,
      fetchVersion: async () => versionResponse(111),
      fetchSnapshot: async () => ({ version: 'мусор', builtAt: null, total: 0, items: [] }),
    });
    expect(result.snapshot).toBe(local);
    expect(mem.stored).toBe(local);
    expect(result.status.state).toBe('stale');
  });
});

describe('catalog-cache: индикатор', () => {
  const label = (state: string, version: number | null, remoteVersion?: number) =>
    catalogCacheStatusLabel({
      state: state as never, version, builtAt: null, remoteVersion: remoteVersion ?? null,
    });

  it('честные тексты состояний с версией', () => {
    expect(label('current', 110)).toBe('Каталог v110 · актуален');
    expect(label('updating', 110, 111)).toBe('Обновляем каталог до v111…');
    expect(label('offline', 110)).toBe('Офлайн · локальная копия каталога v110');
    expect(label('stale', 110)).toContain('локальная копия каталога v110');
    expect(label('checking', 110)).toContain('v110');
    expect(label('loading', null)).toBe('Загружаем каталог…');
    expect(label('unavailable', null)).toBeNull();
  });
});


describe('catalog-cache: дельты снимка', () => {
  const delta = {
    status: 'ok', fromVersion: 110, toVersion: 111, version: 111,
    builtAt: '2026-12-20T00:00:00.000Z', total: 2, sources: [], degraded: [],
    deltaFromVersion: 110, upsertCount: 1, deletedCount: 1,
    steps: [{
      fromVersion: 110, toVersion: 111, upsertCount: 1, deletedCount: 1,
      upserts: [title({ shikimoriId: 3, titles: { ru: 'Новое', en: null, original: null } })],
      deletedIds: [1],
    }],
  };

  it('применяет upsert/delete и сохраняет порядок существующих', () => {
    const local = snapshot(110, [title({}), title({ shikimoriId: 2 })]);
    const applied = applyCatalogDelta(local, delta as never);
    expect(applied?.version).toBe(111);
    expect(applied?.items.map((item) => item.shikimoriId)).toEqual([2, 3]);
  });

  it('битая цепочка или total не применяются', () => {
    const local = snapshot(110, [title({}), title({ shikimoriId: 2 })]);
    expect(applyCatalogDelta(local, { ...delta, total: 3 } as never)).toBeNull();
    expect(applyCatalogDelta(local, { ...delta, fromVersion: 109 } as never)).toBeNull();
  });

  it('sync сначала берёт дельту и не качает полный снимок', async () => {
    const local = snapshot(110, [title({}), title({ shikimoriId: 2 })]);
    const mem = memoryStore(local);
    const fetchSnapshot = vi.fn(async () => snapshotResponse(111));
    const result = await syncCatalogSnapshot(local, {
      store: mem.store,
      fetchVersion: async () => ({ ...versionResponse(111), deltaFromVersion: 110 }),
      fetchDelta: async () => delta as never,
      fetchSnapshot,
    });
    expect(result.snapshot?.version).toBe(111);
    expect(mem.stored?.items.map((item) => item.shikimoriId)).toEqual([2, 3]);
    expect(fetchSnapshot).not.toHaveBeenCalled();
  });

  it('full_required честно откатывается на полный снимок', async () => {
    const local = snapshot(110);
    const result = await syncCatalogSnapshot(local, {
      store: memoryStore(local).store,
      fetchVersion: async () => ({ ...versionResponse(111), deltaFromVersion: 100 }),
      fetchDelta: async () => ({ ...delta, status: 'full_required', steps: [] }) as never,
      fetchSnapshot: async () => snapshotResponse(111),
    });
    expect(result.snapshot?.version).toBe(111);
  });
});


describe('catalog-cache: version poll 15 минут с jitter', () => {
  it('период 15 минут, jitter в пределах ±20%', () => {
    expect(CATALOG_VERSION_CHECK_MS).toBe(15 * 60_000);
    expect(catalogVersionCheckDelayMs(() => 0)).toBe(12 * 60_000);
    expect(catalogVersionCheckDelayMs(() => 0.5)).toBe(15 * 60_000);
    expect(catalogVersionCheckDelayMs(() => 1)).toBe(18 * 60_000);
    // Мусорный random не уводит задержку за границы.
    expect(catalogVersionCheckDelayMs(() => 5)).toBe(18 * 60_000);
    expect(catalogVersionCheckDelayMs(() => -1)).toBe(12 * 60_000);
  });

  it('триггеры focus/visible/online не чаще раза в минуту', () => {
    expect(shouldRunTriggeredVersionCheck(null, 1_000)).toBe(true);
    expect(shouldRunTriggeredVersionCheck(1_000, 30_000)).toBe(false);
    expect(shouldRunTriggeredVersionCheck(1_000, 61_000)).toBe(true);
  });

  it('модель: 3 часа активного каталога — 12 polls вместо 36, hidden — 0', () => {
    const activeMs = 3 * 60 * 60_000;
    expect(Math.floor(activeMs / CATALOG_VERSION_CHECK_MS)).toBe(12);
    expect(Math.floor(activeMs / (5 * 60_000))).toBe(36);
  });
});
