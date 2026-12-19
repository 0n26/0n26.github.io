// Лёгкий роутер чистых маршрутов на History API (без react-router).
// Этап 3: динамический /anime/<shikimori-id> (только цифры, мусор — 404)
// и /admin/matching (очередь матчинга, только admin).
export const routes = [
  { path: '/', title: 'Каталог — AnHub', label: 'Каталог' },
  { path: '/schedule', title: 'Расписание — AnHub', label: 'Расписание' },
  { path: '/profile', title: 'Профиль — AnHub', label: 'Профиль' },
  { path: '/about', title: 'О проекте — AnHub', label: 'О проекте' },
  { path: '/login', title: 'Вход — AnHub', label: 'Вход' },
  { path: '/register', title: 'Регистрация — AnHub', label: 'Регистрация' },
  { path: '/auth/callback', title: 'Вход — AnHub', label: 'Вход' },
  { path: '/auth/shikimori/callback', title: 'Привязка Shikimori — AnHub', label: 'Shikimori' },
  { path: '/admin/matching', title: 'Очередь матчинга — AnHub', label: 'Матчинг' },
] as const;

export type StaticRoutePath = (typeof routes)[number]['path'];
/** '/anime/:shikimoriId' — шаблон динамического маршрута тайтла. */
export type RoutePath = StaticRoutePath | '/anime/:shikimoriId';

export function normalizePath(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith('/')) return pathname.slice(0, -1);
  return pathname || '/';
}

/** Shikimori ID из /anime/<id>; null — не маршрут тайтла или мусор. */
export function parseAnimeId(pathname: string): number | null {
  const match = /^\/anime\/(\d+)$/.exec(normalizePath(pathname));
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function animePath(shikimoriId: number): string {
  return `/anime/${shikimoriId}`;
}

export function matchRoute(pathname: string): RoutePath | null {
  const path = normalizePath(pathname);
  const found = routes.find((r) => r.path === path);
  if (found) return found.path;
  if (parseAnimeId(path) !== null) return '/anime/:shikimoriId';
  return null;
}

export function titleFor(path: RoutePath | null): string {
  if (!path) return 'Страница не найдена — AnHub';
  if (path === '/anime/:shikimoriId') return 'Аниме — AnHub';
  return routes.find((r) => r.path === path)?.title ?? 'AnHub';
}

export function navigate(path: string, options: { replace?: boolean } = {}): void {
  const current = window.location.pathname + window.location.search;
  if (current !== path) {
    if (options.replace) window.history.replaceState(null, '', path);
    else window.history.pushState(null, '', path);
  }
  window.dispatchEvent(new PopStateEvent('popstate'));
}

/** Перехват кликов по внутренним ссылкам: навигация без перезагрузки. */
export function handleLinkClick(event: MouseEvent): void {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const anchor = (event.target as HTMLElement).closest?.('a');
  if (!anchor) return;
  const href = anchor.getAttribute('href');
  if (!href || !href.startsWith('/') || anchor.target === '_blank') return;
  event.preventDefault();
  navigate(href);
}
