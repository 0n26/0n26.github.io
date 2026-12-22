// Поиск не блокирует первый экран: без запроса индекс не строится,
// построение по запросу идёт порциями с отдачей управления, отмена не
// публикует полуготовый индекс, результаты равны синхронному поиску.
import { describe, expect, it, vi } from 'vitest';
import type { CanonicalTitle } from '../src/app/catalog';
import { filterCatalogItemsByFacets } from '../src/app/catalog-cache';
import {
  buildCatalogIndexChunked, readyCatalogIndex,
} from '../src/app/catalog-index';
import { filterCatalogItems, prepareCatalogSearch } from '../src/app/catalog-search';

function title(partial: Partial<CanonicalTitle>): CanonicalTitle {
  return {
    shikimoriId: 1,
    titles: { ru: 'Фрирен', en: 'Frieren', original: 'Sousou no Frieren' },
    posterUrl: null, year: 2023, type: 'tv', genres: ['Драма'],
    rating: 9.3, status: 'released', episodes: 28, episodesAired: 28,
    nextEpisodeAt: null, releases: [], ...partial,
  };
}

function makeItems(count: number): CanonicalTitle[] {
  return Array.from({ length: count }, (_, i) => title({
    shikimoriId: i + 1,
    titles: {
      ru: `Атака титанов ${i}`,
      en: `Attack on Titan ${i}`,
      original: `Shingeki no Kyojin ${i}`,
    },
    year: 2000 + (i % 25),
    type: i % 5 ? 'tv' : 'movie',
    genres: [i % 2 ? 'Драма' : 'Экшен'],
    status: i % 4 ? 'released' : 'ongoing',
  }));
}

const ids = (list: CanonicalTitle[]) => list.map((t) => t.shikimoriId);

describe('catalog-search: индекс только по запросу, порциями', () => {
  it('фильтры без запроса индекс не строят', () => {
    const items = makeItems(500);
    expect(filterCatalogItemsByFacets(items, {})).toBe(items);
    expect(ids(filterCatalogItemsByFacets(items, { genre: 'драма' })))
      .toHaveLength(250);
    expect(ids(filterCatalogItemsByFacets(items, { year: '2001', type: 'TV' })))
      .toEqual(ids(items.filter((t) => t.year === 2001 && t.type === 'tv')));
    expect(readyCatalogIndex(items)).toBeUndefined();
  });

  it('chunked-построение отдаёт управление и даёт прежние результаты', async () => {
    const items = [
      title({}),
      title({
        shikimoriId: 2,
        titles: { ru: 'Атака титанов', en: 'Attack on Titan', original: 'Shingeki no Kyojin' },
        year: 2013, genres: ['Экшен'],
      }),
      ...makeItems(600).map((t) => ({ ...t, shikimoriId: t.shikimoriId + 100 })),
    ];
    const yieldControl = vi.fn(async () => {});
    // budgetMs 0: каждый срез уступает управление — построение не один
    // синхронный проход по всему снимку.
    const ready = await prepareCatalogSearch(items, { budgetMs: 0, yieldControl });
    expect(ready).toBe(true);
    expect(yieldControl.mock.calls.length).toBeGreaterThan(1);
    expect(readyCatalogIndex(items)).toBeDefined();
    // Точный, транслит и fuzzy поиск — как до ленивого индекса.
    expect(ids(filterCatalogItems(items, { q: 'фрир' }))).toEqual([1]);
    expect(ids(filterCatalogItems(items, { q: 'ataka titanov' }))).toContain(2);
    expect(ids(filterCatalogItems(items, { q: 'шингеки' }))).toContain(2);
    expect(ids(filterCatalogItems(items, { q: 'фрирн' }))).toEqual([1]);
    // Повторная подготовка готовый индекс не пересобирает.
    const again = vi.fn(async () => {});
    await expect(prepareCatalogSearch(items, { budgetMs: 0, yieldControl: again }))
      .resolves.toBe(true);
    expect(again).not.toHaveBeenCalled();
  });

  it('отмена не публикует полуготовый индекс', async () => {
    const items = makeItems(600);
    let cancelled = false;
    const index = await buildCatalogIndexChunked(items, {
      budgetMs: 0,
      yieldControl: async () => { cancelled = true; },
      isCancelled: () => cancelled,
    });
    expect(index).toBeNull();
    await expect(prepareCatalogSearch(items, {
      budgetMs: 0,
      yieldControl: async () => {},
      isCancelled: () => true,
    })).resolves.toBe(false);
    expect(readyCatalogIndex(items)).toBeUndefined();
  });
});
