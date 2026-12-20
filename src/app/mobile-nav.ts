// Нижняя мобильная навигация (docs/mobile-pwa.md): пять пунктов одной
// рукой, остальные разделы остаются в drawer-меню шапки.
import type { RoutePath } from './router';

export const MOBILE_NAV_ITEMS = [
  { path: '/', label: 'Каталог', icon: 'grid' },
  { path: '/recommendations', label: 'Рекомендации', icon: 'compass' },
  { path: '/schedule', label: 'Расписание', icon: 'calendar' },
  { path: '/feed', label: 'Лента', icon: 'list' },
  { path: '/profile', label: 'Профиль', icon: 'user' },
] as const;

export type MobileNavPath = (typeof MOBILE_NAV_ITEMS)[number]['path'];

/** Страницы одного сценария: панель там только уводит с незавершённого входа. */
const HIDDEN_ON: ReadonlySet<RoutePath> = new Set([
  '/login', '/register', '/auth/callback', '/auth/shikimori/callback',
]);

export function mobileNavVisible(path: RoutePath | null): boolean {
  return path === null || !HIDDEN_ON.has(path);
}

/**
 * Активный пункт панели. Тайтл — часть каталога; чужие страницы
 * (участники, магазин, инвентарь, площадка, админка) не подсвечивают
 * ничего: панель ведёт в свои разделы, а не в похожие.
 */
export function mobileNavActive(path: RoutePath | null): MobileNavPath | null {
  if (path === '/anime/:shikimoriId') return '/';
  const item = MOBILE_NAV_ITEMS.find((entry) => entry.path === path);
  return item ? item.path : null;
}
