import { describe, expect, it } from 'vitest';
import { matchRoute, normalizePath, titleFor } from '../src/app/router';

describe('router', () => {
  it('matches clean routes', () => {
    expect(matchRoute('/')).toBe('/');
    expect(matchRoute('/schedule')).toBe('/schedule');
    expect(matchRoute('/profile')).toBe('/profile');
    expect(matchRoute('/about')).toBe('/about');
    expect(matchRoute('/login')).toBe('/login');
    expect(matchRoute('/register')).toBe('/register');
    expect(matchRoute('/auth/callback')).toBe('/auth/callback');
    expect(matchRoute('/auth/shikimori/callback')).toBe('/auth/shikimori/callback');
  });
  it('normalizes trailing slash', () => {
    expect(normalizePath('/about/')).toBe('/about');
    expect(matchRoute('/login/')).toBe('/login');
  });
  it('unknown path is 404', () => {
    expect(matchRoute('/nope')).toBeNull();
    expect(matchRoute('/#/profile')).toBeNull();
    expect(titleFor(null)).toContain('не найдена');
  });
  it('titles per route', () => {
    expect(titleFor('/')).toContain('Каталог');
    expect(titleFor('/login')).toContain('Вход');
  });
});
