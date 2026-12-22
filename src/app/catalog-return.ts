// Возврат в каталог по Back/Forward: число подгруженных карточек,
// позиция прокрутки и карточка фокуса живут в history.state самой
// записи каталога. Прямая навигация (меню, логотип, ссылка «Каталог»)
// создаёт новую запись без состояния и открывается сверху, а Back
// возвращается ровно в ту запись, откуда ушли в тайтл.

export interface CatalogReturnState {
  shown: number;
  scrollY: number;
  focusHref: string | null;
}

/** Состояние возврата из history.state; мусор и чужие записи — null. */
export function parseCatalogReturnState(
  state: unknown,
  pageSize: number,
): CatalogReturnState | null {
  const raw = (state as { catalogReturn?: unknown } | null)?.catalogReturn;
  if (!raw || typeof raw !== 'object') return null;
  const { shown, scrollY, focusHref } = raw as Record<string, unknown>;
  if (!Number.isFinite(shown) || !Number.isFinite(scrollY)) return null;
  return {
    shown: Math.max(pageSize, Math.floor(shown as number)),
    scrollY: Math.max(0, Math.floor(scrollY as number)),
    focusHref: typeof focusHref === 'string' && /^\/anime\/\d+$/.test(focusHref)
      ? focusHref
      : null,
  };
}

/** Новое history.state с состоянием каталога; чужие ключи сохраняются. */
export function withCatalogReturnState(
  state: unknown,
  catalogReturn: CatalogReturnState,
): Record<string, unknown> {
  const base = state && typeof state === 'object'
    ? state as Record<string, unknown>
    : {};
  return { ...base, catalogReturn };
}

export type NavigationScrollAction = 'top' | 'restore' | 'keep';

/**
 * Что делать с прокруткой при popstate. Настоящий Back/Forward
 * (isTrusted) в каталог с сохранённым состоянием восстанавливает место,
 * Back к якорю тайтла (#reviews/#comments) не трогаем, чтобы браузер
 * сам вернул позицию якоря. Всё остальное, включая синтетическую
 * навигацию меню на ту же страницу, открывается сверху.
 */
export function navigationScrollAction(
  trusted: boolean,
  fromPath: string,
  toPath: string,
  hash: string,
  state: unknown,
  pageSize: number,
): NavigationScrollAction {
  if (trusted && toPath === '/' && parseCatalogReturnState(state, pageSize)) {
    return 'restore';
  }
  if (trusted && (hash === '#reviews' || hash === '#comments')) return 'keep';
  return fromPath !== toPath || !trusted ? 'top' : 'keep';
}
