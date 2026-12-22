// Лёгкая часть фильтров каталога для главного чанка: запасной список до
// загрузки снимка и разбор года из ссылки. Сами фасеты со счётчиками
// считаются из снимка ленивым модулем catalog-facets.ts: для первого
// экрана они не нужны, снимок всё равно приходит асинхронно, а главный
// чанк держится в бюджете.

export interface CatalogFacetItem {
  value: string;
  label: string;
  count: number;
}

export interface CatalogFacets {
  genres: CatalogFacetItem[];
  years: CatalogFacetItem[];
  minYear: number | null;
  maxYear: number | null;
  total: number;
}

/**
 * Год из ссылки (?year=1974) принимается до загрузки снимка, если он в
 * разумном диапазоне: аниме раньше 1900 не существует, анонсы уходят на
 * несколько лет вперёд. Мусор и годы вне диапазона фильтр не включают.
 * Когда снимок загрузится, панель покажет фактические годы со счётчиками,
 * а выбранный год из ссылки останется в списке, даже если его нет в снимке.
 */
export function parseCatalogYearParam(
  raw: string | null,
  currentYear = new Date().getFullYear(),
): string | null {
  const text = raw?.trim() ?? '';
  const year = Number(text);
  return text.length === 4 && year >= 1900 && year <= currentYear + 5
    ? text
    : null;
}

/** Запасной список жанров до загрузки снимка: прежний набор, без счётчиков. */
export const FALLBACK_GENRES = [
  'Экшен', 'Приключения', 'Комедия', 'Драма', 'Фэнтези', 'Романтика',
  'Фантастика', 'Повседневность', 'Мистика', 'Триллер', 'Ужасы', 'Детектив',
  'Психология', 'Спорт', 'Музыка', 'Школа', 'Военное', 'История', 'Меха',
  'Вампиры', 'Демоны', 'Магия', 'Боевые искусства', 'Самураи', 'Космос',
  'Игры', 'Пародия', 'Сёнен', 'Сёдзё', 'Сэйнэн', 'Дзёсэй',
];

/** Запасные годы до снимка: текущий и вниз до 1980, как раньше. */
export function fallbackYearItems(
  currentYear = new Date().getFullYear(),
): { value: string; label: string }[] {
  return Array.from({ length: Math.max(0, currentYear - 1979) }, (_, i) => {
    const year = String(currentYear - i);
    return { value: year, label: year };
  });
}
