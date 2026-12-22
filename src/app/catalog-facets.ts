// Фасеты фильтров каталога из фактического снимка со счётчиками, а не из
// зашитого списка: классика раньше 1980 и редкий жанр, которого не было в
// прежнем списке, выбираются из панели и сходятся с результатом локальной
// фильтрации (filterCatalogItems: жанр без учёта регистра, год равенством).
// Модуль ленивый: страница каталога импортирует его динамически, когда
// снимок уже есть, поэтому главный чанк счётчик фасетов не несёт.
import type { CanonicalTitle } from './catalog';
import type { CatalogFacetItem, CatalogFacets } from './catalog-filter-options';
import { formatCatalogCount } from './catalog-pagination';

export type { CatalogFacetItem, CatalogFacets };

/**
 * Один проход по снимку: жанры и годы считаются вместе, повторный вызов
 * на том же массиве отдаёт готовый результат из WeakMap (как поисковый
 * индекс), поэтому рендеры и смена фильтров снимок заново не сканируют.
 * Жанр внутри тайтла считается один раз без учёта регистра и пробелов по
 * краям, подпись — первая встречная форма; годы берутся как есть, включая
 * минимальный год снимка и анонсы будущих лет.
 */
export function buildCatalogFacets(items: CanonicalTitle[]): CatalogFacets {
  const genreCounts = new Map<string, number>();
  const genreNames = new Map<string, string>();
  const yearCounts = new Map<number, number>();
  for (const { genres, year } of items) {
    const seen = new Set<string>();
    for (const raw of genres) {
      const name = raw.trim();
      const key = name.toLowerCase();
      if (!name || seen.has(key)) continue;
      seen.add(key);
      if (!genreNames.has(key)) genreNames.set(key, name);
      genreCounts.set(key, (genreCounts.get(key) ?? 0) + 1);
    }
    if (year && Number.isInteger(year)) {
      yearCounts.set(year, (yearCounts.get(year) ?? 0) + 1);
    }
  }
  const facet = (value: string, count: number): CatalogFacetItem => ({
    value, count, label: `${value} (${formatCatalogCount(count)})`,
  });
  const years = [...yearCounts.keys()].sort((a, b) => b - a);
  return {
    genres: [...genreCounts]
      .map(([key, count]) => facet(genreNames.get(key)!, count))
      .sort((a, b) => a.value.localeCompare(b.value, 'ru')),
    years: years.map((year) => facet(String(year), yearCounts.get(year)!)),
    minYear: years.length ? years[years.length - 1] : null,
    maxYear: years.length ? years[0] : null,
    total: items.length,
  };
}

const facetsCache = new WeakMap<CanonicalTitle[], CatalogFacets>();

/** Фасеты живут столько же, сколько массив снимка: новая версия — новый проход. */
export function catalogFacetsFor(items: CanonicalTitle[]): CatalogFacets {
  let facets = facetsCache.get(items);
  if (!facets) {
    facets = buildCatalogFacets(items);
    facetsCache.set(items, facets);
  }
  return facets;
}
