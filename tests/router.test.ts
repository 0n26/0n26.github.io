import { describe, expect, it } from 'vitest';
import { animePath, matchRoute, normalizePath, parseAnimeId, titleFor } from '../src/app/router';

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
    expect(matchRoute('/admin/matching')).toBe('/admin/matching');
  });
  it('matches anime title route by shikimori id', () => {
    expect(matchRoute('/anime/52991')).toBe('/anime/:shikimoriId');
    expect(matchRoute('/anime/52991/')).toBe('/anime/:shikimoriId');
    expect(parseAnimeId('/anime/52991')).toBe(52991);
    expect(animePath(52991)).toBe('/anime/52991');
    expect(titleFor('/anime/:shikimoriId')).toContain('AnHub');
  });
  it('anime garbage is 404', () => {
    for (const bad of ['/anime', '/anime/', '/anime/abc', '/anime/0', '/anime/-1',
      '/anime/12a', '/anime/1/2', '/anime/1.5', '/admin', '/admin/nope']) {
      expect(matchRoute(bad)).toBeNull();
      expect(parseAnimeId(bad)).toBeNull();
    }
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
