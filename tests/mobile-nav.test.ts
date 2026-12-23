import { describe, expect, it } from 'vitest';
import {
  DRAWER_NAV_ITEMS, MOBILE_NAV_ITEMS, mobileNavActive, mobileNavVisible,
} from '../src/app/mobile-nav';

describe('mobile-nav: нижняя панель', () => {
  it('пять пунктов, все маршруты уникальны', () => {
    expect(MOBILE_NAV_ITEMS).toHaveLength(5);
    expect(new Set(MOBILE_NAV_ITEMS.map((item) => item.path)).size).toBe(5);
    expect(MOBILE_NAV_ITEMS.map((item) => item.path)).toEqual([
      '/', '/recommendations', '/schedule', '/feed', '/profile',
    ]);
  });

  it('боковое меню не дублирует нижнюю панель', () => {
    const bottom = new Set(MOBILE_NAV_ITEMS.map((item) => item.path));
    expect(DRAWER_NAV_ITEMS.every((item) => !bottom.has(item.path as never))).toBe(true);
    expect(DRAWER_NAV_ITEMS.map((item) => item.path)).toEqual([
      '/members', '/shop', '/inventory', '/market', '/about', '/changelog', '/roadmap',
    ]);
  });

  it('активный пункт: свои разделы и тайтл как каталог', () => {
    expect(mobileNavActive('/')).toBe('/');
    expect(mobileNavActive('/anime/:shikimoriId')).toBe('/');
    expect(mobileNavActive('/recommendations')).toBe('/recommendations');
    expect(mobileNavActive('/schedule')).toBe('/schedule');
    expect(mobileNavActive('/feed')).toBe('/feed');
    expect(mobileNavActive('/profile')).toBe('/profile');
  });

  it('чужие разделы ничего не подсвечивают', () => {
    for (const path of [
      '/members', '/members/:id', '/shop', '/inventory', '/market',
      '/about', '/changelog', '/admin/overview', null,
    ] as const) {
      expect(mobileNavActive(path), String(path)).toBeNull();
    }
  });

  it('панель скрыта на входе, регистрации и колбэках', () => {
    for (const path of [
      '/login', '/register', '/auth/callback', '/auth/shikimori/callback',
    ] as const) {
      expect(mobileNavVisible(path), path).toBe(false);
    }
    expect(mobileNavVisible('/')).toBe(true);
    expect(mobileNavVisible(null)).toBe(true);
  });
});
