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

export interface CatalogSeason {
  /** Название сезона по-русски: Зима/Весна/Лето/Осень. */
  name: string;
  year: number;
  /** Подпись пресета: «Осень 2026». */
  label: string;
}

/**
 * Текущий аниме-сезон по календарным кварталам: зима — январь–март,
 * весна — апрель–июнь, лето — июль–сентябрь, осень — октябрь–декабрь.
 * Год сезона всегда календарный год его месяцев, поэтому пресет сезона
 * отбирает онгоинги этого года и старые PV/ONA прошлых лет в него не
 * попадают, даже если их статус в данных до сих пор ongoing.
 */
export function currentCatalogSeason(now = new Date()): CatalogSeason {
  const names = ['Зима', 'Весна', 'Лето', 'Осень'];
  const name = names[Math.floor(now.getMonth() / 3)];
  const year = now.getFullYear();
  return { name, year, label: `${name} ${year}` };
}

/**
 * Типы, которые не являются выходящим сериалом сезона: промо-ролики,
 * рекламные ролики и музыкальные клипы. Пресет онгоингов сезона их
 * исключает; по отдельности каждый тип выбирается фильтром «Тип».
 */
export const SEASON_ONGOING_EXCLUDED_TYPES = ['pv', 'cm', 'music'] as const;

/** Тайтл подходит пресету «Онгоинги сезона» на указанную дату. */
export function isSeasonOngoingTitle(
  title: { status: string | null; year: number | null; type: string | null },
  now = new Date(),
): boolean {
  return title.status?.toLowerCase() === 'ongoing'
    && title.year === currentCatalogSeason(now).year
    && !(SEASON_ONGOING_EXCLUDED_TYPES as readonly string[])
      .includes(title.type?.toLowerCase() ?? '');
}

/** Запасные годы до снимка: текущий и вниз до 1980, как раньше. */
export function fallbackYearItems(
  currentYear = new Date().getFullYear(),
): { value: string; label: string }[] {
  return Array.from({ length: Math.max(0, currentYear - 1979) }, (_, i) => {
    const year = String(currentYear - i);
    return { value: year, label: year };
  });
}
