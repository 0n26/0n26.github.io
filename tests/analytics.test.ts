import { describe, expect, it } from 'vitest';
import { formatAge, formatPercent, providerLabel, successRate } from '../src/app/analytics';
import { matchRoute, titleFor } from '../src/app/router';

describe('legacy admin analytics route', () => {
  it('/admin/analytics остаётся алиасом обзора, мусор — 404', () => {
    expect(matchRoute('/admin/analytics')).toBe('/admin/analytics');
    expect(matchRoute('/admin/analytics/')).toBe('/admin/analytics');
    expect(titleFor('/admin/analytics')).toContain('Обзор');
    expect(matchRoute('/admin/analytics/extra')).toBeNull();
  });
});

describe('analytics formatting', () => {
  it('successRate и подписи провайдеров', () => {
    expect(successRate({ attempts: 0, successes: 0 })).toBeNull();
    expect(successRate({ attempts: 4, successes: 3 })).toBe(75);
    expect(providerLabel('kodik')).toBe('Kodik');
    expect(providerLabel('cdnvideohub')).toBe('CDNVideoHub');
    expect(providerLabel('sibnet')).toBe('Sibnet');
    expect(providerLabel('unknown-x')).toBe('unknown-x');
  });

  it('formatAge', () => {
    expect(formatAge(null)).toBe('—');
    expect(formatAge(30)).toBe('30 с назад');
    expect(formatAge(300)).toBe('5 мин назад');
    expect(formatAge(3 * 3600 + 600)).toBe('3 ч 10 мин назад');
    expect(formatAge(3 * 24 * 3600)).toBe('3 дн назад');
  });
});

describe('formatPercent', () => {
  it('один знак, null и мусор — прочерк', () => {
    expect(formatPercent(97.6)).toBe('97,6%');
    expect(formatPercent(100)).toBe('100%');
    expect(formatPercent(null)).toBe('—');
    expect(formatPercent(undefined)).toBe('—');
    expect(formatPercent(Number.NaN)).toBe('—');
  });
});
