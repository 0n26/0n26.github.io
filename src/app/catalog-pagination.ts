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

/**
 * Подпись состояния списка текущего фильтра/поиска. totalIsUpperBound:
 * итог ещё не точен (пресет в постраничном пути срезает промо-типы на
 * клиенте, скрытые в незагруженных страницах ещё не видны), поэтому
 * подпись честно говорит «не более», а не выдаёт оценку за точное число.
 */
export function catalogShownLabel(
  shown: number,
  total: number,
  totalIsUpperBound = false,
): string {
  const bound = totalIsUpperBound ? 'не более ' : '';
  return `Показано ${formatCatalogCount(shown)} из ${bound}${formatCatalogCount(total)}`;
}

/**
 * Счётчик над выдачей: без фильтров — размер каталога, с поиском или
 * фильтрами — сколько подходит, а не «тайтлов в каталоге» с чужим
 * числом. Общий размер добавляется, только когда он известен (локальный
 * снимок) и отличается; в постраничном пути без снимка он неизвестен и
 * не выдумывается.
 */
export function catalogCountLabel(
  total: number,
  catalogTotal: number | null,
  hasFilters: boolean,
  totalIsUpperBound = false,
): string {
  if (totalIsUpperBound) {
    return `Подходит по фильтрам: не больше ${formatCatalogCount(total)}`;
  }
  if (!hasFilters) return `Тайтлов в каталоге: ${formatCatalogCount(total)}`;
  if (catalogTotal !== null && catalogTotal !== total) {
    return `Подходит по фильтрам: ${formatCatalogCount(total)} из ${formatCatalogCount(catalogTotal)} в каталоге`;
  }
  return `Подходит по фильтрам: ${formatCatalogCount(total)}`;
}

/**
 * Сколько карточек в первом ряду сетки при данной ширине окна: только их
 * постеры грузятся с приоритетом (eager + fetchpriority), остальные lazy.
 * Формула повторяет .poster-grid в styles.css: контейнер до 2240 с полями
 * clamp(16px, 2.5vw, 40px), минимальная колонка и зазор по брейкпоинтам 640/820.
 */
export function catalogFirstRowCount(viewportWidth: number): number {
  const gutter = Math.min(40, Math.max(16, viewportWidth * 0.025));
  const content = Math.min(viewportWidth, 2240) - gutter * 2;
  const [minColumn, gap] = viewportWidth <= 640
    ? [128, 12]
    : viewportWidth <= 820
      ? [128, 16]
      : viewportWidth >= 2000 ? [176, 24] : viewportWidth >= 1280 ? [168, 24] : [160, 20];
  return Math.max(1, Math.floor((content + gap) / (minColumn + gap)));
}
