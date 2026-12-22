// Локальный поиск по снимку каталога — ленивый чанк: страница каталога
// импортирует модуль динамически только когда появился поисковый запрос,
// поэтому индекс и транслит-варианты не лежат в главном чанке и первый
// экран без запроса индекс не строит. Построение идёт порциями вне
// критического рендера (buildCatalogIndexChunked); пока индекс не готов,
// страница честно показывает подготовку поиска, а не пустой результат.
import type { CanonicalTitle } from './catalog';
import type { LocalCatalogFilters } from './catalog-cache';
import {
  buildCatalogIndexChunked, catalogIndexFor, fuzzyPositions,
  readyCatalogIndex, rememberCatalogIndex, searchTokens,
  type ChunkedCatalogIndexOptions,
} from './catalog-index';
import { foldSearchText } from './search-translit';

export type { LocalCatalogFilters };

/**
 * Подготовить индекс снимка порциями. true — индекс готов и опубликован
 * для этого массива; false — построение отменено (снимок сменился).
 * Уже готовый индекс не пересобирается.
 */
export async function prepareCatalogSearch(
  items: CanonicalTitle[],
  options: ChunkedCatalogIndexOptions = {},
): Promise<boolean> {
  if (readyCatalogIndex(items)) return true;
  const index = await buildCatalogIndexChunked(items, options);
  if (!index) return false;
  rememberCatalogIndex(items, index);
  return true;
}

/**
 * Поиск и фильтры по локальной копии: q — подстрока без учёта регистра
 * в ru/en/original и их транслит/ромадзи-вариантах из поискового индекса
 * («ataka titanov» находит «Атаку титанов», «шингеки» — Shingeki,
 * «soso» и «sōsō» — Sousou), год — равенство, тип/статус/жанр —
 * равенство без учёта регистра. Порядок — порядок снимка, как в ответах
 * backend. Если точный поиск пуст, второй проход ищет с опечатками по
 * словам названия и их вариантам («фрирн» находит Фрирен): точные
 * результаты опечатки не разбавляют, а пустой экран при одной опечатке
 * не тупик.
 *
 * Страница вызывает это только с готовым индексом (prepareCatalogSearch),
 * поэтому в рендере построение не стартует; синхронный путь через
 * catalogIndexFor остаётся для тестов и прямых вызовов вне страницы.
 */
export function filterCatalogItems(
  items: CanonicalTitle[],
  filters: LocalCatalogFilters,
): CanonicalTitle[] {
  const q = foldSearchText(filters.q?.trim() ?? '');
  const year = filters.year ? Number(filters.year) : null;
  const type = filters.type?.toLowerCase() ?? null;
  const genre = filters.genre?.toLowerCase() ?? null;
  const status = filters.status?.toLowerCase() ?? null;
  const index = catalogIndexFor(items);
  const passes = (position: number) => {
    const entry = index.entries[position];
    if (year !== null && entry.title.year !== year) return false;
    if (type && entry.type !== type) return false;
    if (genre && !entry.genres.has(genre)) return false;
    if (status && entry.status !== status) return false;
    return true;
  };
  const exact: CanonicalTitle[] = [];
  index.entries.forEach((entry, position) => {
    if (passes(position) && (!q || entry.haystack.includes(q))) {
      exact.push(entry.title);
    }
  });
  if (!q || exact.length > 0) return exact;
  const queryTokens = searchTokens(q);
  if (queryTokens.length === 0) return exact;
  const positions = fuzzyPositions(index, queryTokens);
  return index.entries
    .filter((_, position) => positions.has(position) && passes(position))
    .map((entry) => entry.title);
}
