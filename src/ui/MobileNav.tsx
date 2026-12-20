// Фиксированная нижняя панель на узком экране (docs/mobile-pwa.md).
// Видимость по ширине — CSS (.mobile-nav, брейкпоинт шапочной навигации),
// здесь только пункты, активный маршрут и скрытие на страницах входа.
import { MOBILE_NAV_ITEMS, mobileNavActive, mobileNavVisible } from '../app/mobile-nav';
import type { RoutePath } from '../app/router';

const ICON_PATHS: Record<(typeof MOBILE_NAV_ITEMS)[number]['icon'], string[]> = {
  grid: ['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'M13 13h7v7h-7z'],
  compass: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', 'm15.5 8.5-2 5-5 2 2-5z'],
  calendar: ['M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z', 'M4 10h16', 'M8 2v4', 'M16 2v4'],
  list: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3.5 6h.01', 'M3.5 12h.01', 'M3.5 18h.01'],
  user: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', 'M4 21c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5'],
};

export function MobileNav({ path }: { path: RoutePath | null }) {
  if (!mobileNavVisible(path)) return null;
  const active = mobileNavActive(path);
  return (
    <nav className="mobile-nav" aria-label="Мобильная навигация" data-testid="mobile-nav">
      {MOBILE_NAV_ITEMS.map((item) => (
        <a
          key={item.path}
          href={item.path}
          className={active === item.path ? 'mobile-nav-link active' : 'mobile-nav-link'}
          aria-current={active === item.path ? 'page' : undefined}
        >
          <svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {ICON_PATHS[item.icon].map((d) => <path key={d} d={d} />)}
          </svg>
          <span>{item.label}</span>
        </a>
      ))}
    </nav>
  );
}
