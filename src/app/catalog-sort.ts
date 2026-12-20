// Локальная сортировка каталога (0N2-114, «умный каталог»): применяется
// к отфильтрованной локальной копии снимка, а в запасном постраничном
// пути — к уже загруженным карточкам (страница честно подписывает это).
// Значение хранится в URL-параметре sort, мусор в ссылке — порядок по
// умолчанию (порядок снимка, как раньше).
import { titleName, type CanonicalTitle } from './catalog';

export type CatalogSort = 'default' | 'rating' | 'year-desc' | 'year-asc' | 'title';

export const CATALOG_SORT_ITEMS: { value: CatalogSort; label: string }[] = [
  { value: 'default', label: 'По умолчанию' },
  { value: 'rating', label: 'По рейтингу' },
  { value: 'year-desc', label: 'Сначала новые' },
  { value: 'year-asc', label: 'Сначала старые' },
  { value: 'title', label: 'По названию' },
];

/**
 * Объяснение порядка «По умолчанию» для интерфейса. Фактическая логика:
 * фронтенд порядок не меняет, а снимок каталога backend собирает
 * сортировкой по рейтингу по убыванию (тайтлы без рейтинга — в конце).
 * Для остальных сортировок объяснения нет: их названия говорят сами.
 */
export function catalogSortHint(sort: CatalogSort): string | null {
  return sort === 'default'
    ? 'По умолчанию сначала идут тайтлы с самым высоким рейтингом, без рейтинга — в конце списка.'
    : null;
}

export function parseCatalogSort(value: string | null | undefined): CatalogSort {
  return CATALOG_SORT_ITEMS.some((item) => item.value === value)
    ? (value as CatalogSort)
    : 'default';
}

// Один Collator на модуль: localeCompare с опциями на каждое сравнение
// сортировал 24k карточек секунды, готовый коллатор — десятки миллисекунд.
const titleCollator = new Intl.Collator('ru', { sensitivity: 'base', numeric: true });

function compareTitle(a: CanonicalTitle, b: CanonicalTitle): number {
  const byName = titleCollator.compare(titleName(a.titles), titleName(b.titles));
  return byName !== 0 ? byName : a.shikimoriId - b.shikimoriId;
}

/** Число по убыванию, null всегда в конце. */
function compareDescNullLast(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

/** Число по возрастанию, null всегда в конце. */
function compareAscNullLast(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

/**
 * Сортировка копии списка; исходный массив не мутируется. 'default'
 * возвращает тот же массив (порядок снимка) без лишней работы.
 * Тай-брейки детерминированы: рейтинг -> год -> название -> id.
 */
export function sortCatalogItems(
  items: CanonicalTitle[],
  sort: CatalogSort,
): CanonicalTitle[] {
  if (sort === 'default' || items.length < 2) return items;
  const sorted = items.slice();
  switch (sort) {
    case 'rating':
      sorted.sort((a, b) =>
        compareDescNullLast(a.rating, b.rating)
        || compareDescNullLast(a.year, b.year)
        || compareTitle(a, b));
      break;
    case 'year-desc':
      sorted.sort((a, b) =>
        compareDescNullLast(a.year, b.year)
        || compareDescNullLast(a.rating, b.rating)
        || compareTitle(a, b));
      break;
    case 'year-asc':
      sorted.sort((a, b) =>
        compareAscNullLast(a.year, b.year)
        || compareDescNullLast(a.rating, b.rating)
        || compareTitle(a, b));
      break;
    case 'title':
      sorted.sort(compareTitle);
      break;
  }
  return sorted;
}
