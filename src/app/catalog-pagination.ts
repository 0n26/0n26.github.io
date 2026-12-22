// Подписи подгрузки каталога: действие («Загрузить ещё 60») и состояние
// («Показано 60 из 24 528») разделены, кнопка не обещает весь остаток —
// только фактическую следующую порцию, у хвоста списка она меньше.

export const CATALOG_PAGE_SIZE = 60;

const countFormat = new Intl.NumberFormat('ru-RU');

/** Число с разделителями тысяч: 24528 -> «24 528». */
export function formatCatalogCount(value: number): string {
  return countFormat.format(Math.max(0, Math.floor(value)));
}

/** Размер следующей порции; 0, когда показано всё. */
export function catalogNextPageSize(
  shown: number,
  total: number,
  pageSize: number,
): number {
  return Math.max(0, Math.min(pageSize, total - shown));
}

function titlesWord(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return 'тайтл';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'тайтла';
  return 'тайтлов';
}

/** Видимая подпись кнопки подгрузки; null, когда подгружать нечего. */
export function catalogLoadMoreLabel(
  shown: number,
  total: number,
  pageSize: number,
): string | null {
  const next = catalogNextPageSize(shown, total, pageSize);
  return next > 0 ? `Загрузить ещё ${formatCatalogCount(next)}` : null;
}

/** Доступное имя кнопки: действие, порция и что именно загрузится. */
export function catalogLoadMoreAriaLabel(
  shown: number,
  total: number,
  pageSize: number,
): string | null {
  const next = catalogNextPageSize(shown, total, pageSize);
  return next > 0
    ? `Загрузить ещё ${formatCatalogCount(next)} ${titlesWord(next)}`
    : null;
}

/** Подпись состояния списка текущего фильтра/поиска. */
export function catalogShownLabel(shown: number, total: number): string {
  return `Показано ${formatCatalogCount(shown)} из ${formatCatalogCount(total)}`;
}
