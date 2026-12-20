// Прокрутка меню плеера к текущему пункту при открытии. Длинные списки
// озвучек и серий открывались сверху: выбранная озвучка из середины
// списка и серия 87 из 100 в fullscreen оказывались за пределами видимой
// части меню, хотя пункт отмечен. Чистая арифметика — тесты в
// tests/player-menu-scroll.test.ts, DOM-обвязка — в controls.tsx.

export interface RevealGeometry {
  scrollTop: number;
  clientHeight: number;
  /** Верх пункта в координатах прокручиваемого контента. */
  itemTop: number;
  itemHeight: number;
  scrollHeight: number;
}

/**
 * Целевой scrollTop, чтобы пункт был виден: уже виден целиком — не
 * трогаем прокрутку, иначе центрируем с клампом по краям контента.
 */
export function scrollTopToReveal(geometry: RevealGeometry): number {
  const { scrollTop, clientHeight, itemTop, itemHeight, scrollHeight } = geometry;
  const itemBottom = itemTop + itemHeight;
  if (itemTop >= scrollTop && itemBottom <= scrollTop + clientHeight) {
    return scrollTop;
  }
  const centered = itemTop - (clientHeight - itemHeight) / 2;
  const max = Math.max(0, scrollHeight - clientHeight);
  return Math.min(Math.max(0, centered), max);
}
