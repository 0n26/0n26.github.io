// Фасеты каталога из снимка: жанры и годы со счётчиками, минимальный год,
// редкий жанр вне прежнего списка, год из ссылки раньше 1980, запасной
// список до снимка и один проход на снимок.
import { describe, expect, it } from 'vitest';
import type { CanonicalTitle } from '../src/app/catalog';
import { filterCatalogItems } from '../src/app/catalog-search';
import { buildCatalogFacets, catalogFacetsFor } from '../src/app/catalog-facets';
import {
  FALLBACK_GENRES, fallbackYearItems, parseCatalogYearParam,
} from '../src/app/catalog-filter-options';

function title(partial: Partial<CanonicalTitle>): CanonicalTitle {
  return {
    shikimoriId: 1,
    titles: { ru: 'Тайтл', en: 'Title', original: null },
    posterUrl: null, year: 2023, type: 'tv', genres: ['Драма'],
    rating: 8, status: 'released', episodes: 12, episodesAired: 12,
    nextEpisodeAt: null, releases: [], ...partial,
  };
}

// Синтетический снимок: классика 1974, редкий жанр вне прежнего списка,
// дубли жанра в тайтле и разный регистр, тайтл без года и без жанров.
const items = [
  title({ shikimoriId: 1, year: 1974, genres: ['Космическая опера', 'Драма'] }),
  title({ shikimoriId: 2, year: 1974, genres: ['космическая опера'] }),
  title({ shikimoriId: 3, year: 2023, genres: ['Драма', 'драма', ' Драма '] }),
  title({ shikimoriId: 4, year: 2027, genres: ['Экшен'] }),
  title({ shikimoriId: 5, year: null, genres: [] }),
];

describe('catalog-facets: снимок', () => {
  it('минимальный год снимка есть в фильтре, годы по убыванию со счётчиками', () => {
    const facets = buildCatalogFacets(items);
    expect(facets.minYear).toBe(1974);
    expect(facets.maxYear).toBe(2027);
    expect(facets.total).toBe(5);
    expect(facets.years).toEqual([
      { value: '2027', label: '2027 (1)', count: 1 },
      { value: '2023', label: '2023 (1)', count: 1 },
      { value: '1974', label: '1974 (2)', count: 2 },
    ]);
  });

  it('редкий жанр вне прежнего списка выбирается, счётчики сходятся с фильтрацией', () => {
    expect(FALLBACK_GENRES).not.toContain('Космическая опера');
    const facets = buildCatalogFacets(items);
    const rare = facets.genres.find((g) => g.value === 'Космическая опера');
    expect(rare).toMatchObject({ count: 2, label: 'Космическая опера (2)' });
    for (const genre of facets.genres) {
      expect(filterCatalogItems(items, { genre: genre.value })).toHaveLength(genre.count);
    }
    for (const year of facets.years) {
      expect(filterCatalogItems(items, { year: year.value })).toHaveLength(year.count);
    }
  });

  it('дубли и регистр жанра внутри тайтла счётчик не раздувают', () => {
    const facets = buildCatalogFacets(items);
    expect(facets.genres.find((g) => g.value === 'Драма')?.count).toBe(2);
    expect(facets.genres.map((g) => g.value)).toEqual([
      'Драма', 'Космическая опера', 'Экшен',
    ]);
  });

  it('пустой снимок — пустые фасеты без выдуманных чисел', () => {
    expect(buildCatalogFacets([])).toEqual({
      genres: [], years: [], minYear: null, maxYear: null, total: 0,
    });
  });

  it('один проход на снимок: повторный вызов отдаёт тот же объект', () => {
    expect(catalogFacetsFor(items)).toBe(catalogFacetsFor(items));
    expect(catalogFacetsFor([...items])).not.toBe(catalogFacetsFor(items));
  });

  it('замер: фасеты полного снимка считаются одним проходом быстро', () => {
    const big = Array.from({ length: 24_528 }, (_, i) => title({
      shikimoriId: i + 1,
      year: 1974 + (i % 54),
      genres: [`Жанр ${i % 40}`, 'Драма'],
    }));
    const started = performance.now();
    const facets = buildCatalogFacets(big);
    const elapsed = performance.now() - started;
    console.log(`catalog facets 24528: ${elapsed.toFixed(1)} ms`);
    expect(facets.minYear).toBe(1974);
    expect(facets.genres).toHaveLength(41);
    expect(elapsed).toBeLessThan(1000);
  });
});

describe('catalog-facets: год из ссылки и запасной список', () => {
  it('год раньше 1980 принимается в разумном диапазоне', () => {
    expect(parseCatalogYearParam('1974', 2026)).toBe('1974');
    expect(parseCatalogYearParam('1917', 2026)).toBe('1917');
    expect(parseCatalogYearParam('2027', 2026)).toBe('2027');
    expect(parseCatalogYearParam(' 1974 ', 2026)).toBe('1974');
  });

  it('мусор и годы вне диапазона фильтр не включают', () => {
    expect(parseCatalogYearParam(null, 2026)).toBeNull();
    expect(parseCatalogYearParam('', 2026)).toBeNull();
    expect(parseCatalogYearParam('abc', 2026)).toBeNull();
    expect(parseCatalogYearParam('974', 2026)).toBeNull();
    expect(parseCatalogYearParam('19745', 2026)).toBeNull();
    expect(parseCatalogYearParam('1899', 2026)).toBeNull();
    expect(parseCatalogYearParam('2032', 2026)).toBeNull();
  });

  it('запасной список до снимка: прежние жанры и годы от текущего до 1980', () => {
    expect(FALLBACK_GENRES).toContain('Экшен');
    expect(FALLBACK_GENRES).toHaveLength(31);
    const years = fallbackYearItems(2026);
    expect(years[0]).toEqual({ value: '2026', label: '2026' });
    expect(years[years.length - 1]).toEqual({ value: '1980', label: '1980' });
    expect(years).toHaveLength(47);
  });
});
