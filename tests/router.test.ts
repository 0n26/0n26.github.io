import { describe, expect, it } from 'vitest';
import {
  animePath, matchRoute, memberPath, normalizePath, parseAnimeId,
  parseMemberId, titleFor,
} from '../src/app/router';

describe('router', () => {
  it('matches clean routes', () => {
    expect(matchRoute('/')).toBe('/');
    expect(matchRoute('/schedule')).toBe('/schedule');
    expect(matchRoute('/profile')).toBe('/profile');
    expect(matchRoute('/members')).toBe('/members');
    expect(matchRoute('/members/')).toBe('/members');
    expect(matchRoute('/about')).toBe('/about');
    expect(matchRoute('/changelog')).toBe('/changelog');
    expect(matchRoute('/changelog/')).toBe('/changelog');
    expect(matchRoute('/login')).toBe('/login');
    expect(matchRoute('/register')).toBe('/register');
    expect(matchRoute('/auth/callback')).toBe('/auth/callback');
    expect(matchRoute('/auth/shikimori/callback')).toBe('/auth/shikimori/callback');
    expect(matchRoute('/admin/matching')).toBe('/admin/matching');
    expect(matchRoute('/admin/overview')).toBe('/admin/overview');
    expect(matchRoute('/admin/catalog')).toBe('/admin/catalog');
    expect(matchRoute('/admin/people')).toBe('/admin/people');
    expect(matchRoute('/admin/system')).toBe('/admin/system');
    expect(matchRoute('/admin/versions')).toBe('/admin/versions');
    expect(matchRoute('/admin/queue')).toBe('/admin/queue');
    expect(matchRoute('/admin')).toBe('/admin');
    expect(matchRoute('/feed')).toBe('/feed');
    expect(matchRoute('/feed/')).toBe('/feed');
    expect(matchRoute('/admin/reports')).toBe('/admin/reports');
    expect(titleFor('/feed')).toContain('Лента');
    expect(titleFor('/admin/reports')).toContain('Жалобы');
  });
  it('matches anime title route by shikimori id', () => {
    expect(matchRoute('/anime/52991')).toBe('/anime/:shikimoriId');
    expect(matchRoute('/anime/52991/')).toBe('/anime/:shikimoriId');
    expect(parseAnimeId('/anime/52991')).toBe(52991);
    expect(animePath(52991)).toBe('/anime/52991');
    expect(titleFor('/anime/:shikimoriId')).toContain('AnHub');
  });
  it('matches member profile route by id', () => {
    expect(matchRoute('/members/u123')).toBe('/members/:id');
    expect(matchRoute('/members/abc-def_9')).toBe('/members/:id');
    expect(matchRoute('/members/abc-def_9/')).toBe('/members/:id');
    expect(parseMemberId('/members/abc-def_9')).toBe('abc-def_9');
    expect(memberPath('abc-def_9')).toBe('/members/abc-def_9');
    expect(titleFor('/members')).toContain('Участники');
    expect(titleFor('/members/:id')).toContain('Участник');
  });
  it('member garbage is 404', () => {
    for (const bad of ['/members/u.1', '/members/u/1', '/members/%20',
      '/members/привет', '/member/u1']) {
      expect(matchRoute(bad), bad).toBeNull();
      expect(parseMemberId(bad), bad).toBeNull();
    }
    expect(parseMemberId('/members')).toBeNull();
  });
  it('anime garbage is 404', () => {
    for (const bad of ['/anime', '/anime/', '/anime/abc', '/anime/0', '/anime/-1',
      '/anime/12a', '/anime/1/2', '/anime/1.5', '/admin/nope', '/admin/people/1']) {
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
    expect(titleFor('/changelog')).toContain('Что нового');
  });
});
