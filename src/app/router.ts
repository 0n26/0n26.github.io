// Лёгкий роутер чистых маршрутов на History API (без react-router).
// Этап 3: динамический /anime/<shikimori-id> (только цифры, мусор — 404).
// Админка с ролями: /admin/overview, /admin/catalog, /admin/matching,
// /admin/people, /admin/system (видимость по ролям — app/admin.ts).
// Алиасы: /admin и /admin/analytics ведут в обзор (moderator — в очередь),
// /admin/queue — в очередь матчинга; редиректы делает App.
// Соцслой (0N2-94): /members и /members/<id> (id — [\w-]+, мусор — 404).
export const routes = [
  { path: '/', title: 'Каталог — AnHub', label: 'Каталог' },
  { path: '/recommendations', title: 'Рекомендации — AnHub', label: 'Рекомендации' },
  { path: '/schedule', title: 'Расписание — AnHub', label: 'Расписание' },
  { path: '/members', title: 'Участники — AnHub', label: 'Участники' },
  { path: '/feed', title: 'Лента друзей — AnHub', label: 'Лента' },
  { path: '/shop', title: 'Магазин очков — AnHub', label: 'Магазин' },
  { path: '/inventory', title: 'Инвентарь — AnHub', label: 'Инвентарь' },
  { path: '/market', title: 'Торговая площадка — AnHub', label: 'Площадка' },
  { path: '/profile', title: 'Профиль — AnHub', label: 'Профиль' },
  { path: '/about', title: 'О проекте — AnHub', label: 'О проекте' },
  { path: '/changelog', title: 'Что нового — AnHub', label: 'Что нового' },
  { path: '/login', title: 'Вход — AnHub', label: 'Вход' },
  { path: '/register', title: 'Регистрация — AnHub', label: 'Регистрация' },
  { path: '/auth/callback', title: 'Вход — AnHub', label: 'Вход' },
  { path: '/auth/shikimori/callback', title: 'Привязка Shikimori — AnHub', label: 'Shikimori' },
  { path: '/admin', title: 'Админка — AnHub', label: 'Админка' },
  { path: '/admin/overview', title: 'Обзор — Админка AnHub', label: 'Обзор' },
  { path: '/admin/catalog', title: 'Каталог — Админка AnHub', label: 'Каталог' },
  { path: '/admin/matching', title: 'Очередь матчинга — Админка AnHub', label: 'Очередь' },
  { path: '/admin/queue', title: 'Очередь матчинга — Админка AnHub', label: 'Очередь' },
  { path: '/admin/people', title: 'Люди — Админка AnHub', label: 'Люди' },
  { path: '/admin/reports', title: 'Жалобы — Админка AnHub', label: 'Жалобы' },
  { path: '/admin/versions', title: 'Версии — Админка AnHub', label: 'Версии' },
  { path: '/admin/system', title: 'Система — Админка AnHub', label: 'Система' },
  { path: '/admin/analytics', title: 'Обзор — Админка AnHub', label: 'Обзор' },
] as const;

export type StaticRoutePath = (typeof routes)[number]['path'];
/** Динамические шаблоны: тайтл '/anime/:shikimoriId', участник '/members/:id'. */
export type RoutePath = StaticRoutePath | '/anime/:shikimoriId' | '/members/:id';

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

/** ID участника из /members/<id> ([\w-]+); null — не маршрут или мусор. */
export function parseMemberId(pathname: string): string | null {
  const match = /^\/members\/([\w-]+)$/.exec(normalizePath(pathname));
  return match ? match[1] : null;
}

export function memberPath(id: string): string {
  return `/members/${encodeURIComponent(id)}`;
}

export function matchRoute(pathname: string): RoutePath | null {
  const path = normalizePath(pathname);
  const found = routes.find((r) => r.path === path);
  if (found) return found.path;
  if (parseAnimeId(path) !== null) return '/anime/:shikimoriId';
  if (parseMemberId(path) !== null) return '/members/:id';
  return null;
}

export function titleFor(path: RoutePath | null): string {
  if (!path) return 'Страница не найдена — AnHub';
  if (path === '/anime/:shikimoriId') return 'Аниме — AnHub';
  if (path === '/members/:id') return 'Участник — AnHub';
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
