import { describe, expect, it } from 'vitest';
import {
  APP_VERSION, APP_VERSION_LABEL, CHANGELOG, formatChangelogDate,
  latestChangelogEntry,
} from '../src/app/changelog';

describe('changelog data', () => {
  it('next release is preview on top, 2.0.0 released below it', () => {
    const latest = latestChangelogEntry();
    expect(latest.version).toBe('2.0.1');
    expect(latest.status).toBe('preview');
    expect(latest.date).toBeNull();
    // Версия приложения меняется только с релизом, не с preview-записью.
    expect(APP_VERSION).toBe('2.0.0');
    expect(APP_VERSION_LABEL).toBe('AnHub 2.0.0');
    const released = CHANGELOG[1];
    expect(released.version).toBe('2.0.0');
    expect(released.status).toBe('released');
    expect(released.date).toBe('2026-12-20');
    expect(released.title).toContain('переключения');
  });

  it('2.0.0 entry describes AnHub switch-over', () => {
    const text = CHANGELOG[1].items.join('\n');
    expect(text).toContain('AnHub');
    expect(text).toContain('новый backend');
    expect(text).toContain('с чистого листа');
    expect(text).toContain('Shikimori ID');
    expect(text).toContain('Один плеер');
    expect(text).toContain('Роли в админке');
  });

  it('old app history below, up to 1.10.0, in one-two entries', () => {
    const history = CHANGELOG.slice(2);
    expect(history.length).toBeGreaterThanOrEqual(1);
    expect(history.length).toBeLessThanOrEqual(2);
    expect(history[0]).toMatchObject({
      version: '1.10.0', status: 'released', date: '2026-12-15',
    });
    for (const entry of history) expect(entry.status).toBe('released');
  });

  it('entries are unique and non-empty', () => {
    const versions = CHANGELOG.map((entry) => entry.version);
    expect(new Set(versions).size).toBe(versions.length);
    for (const entry of CHANGELOG) {
      expect(entry.title.length).toBeGreaterThan(0);
      expect(entry.items.length).toBeGreaterThan(0);
      for (const item of entry.items) expect(item.length).toBeGreaterThan(0);
    }
  });

  it('formats dates in Russian, missing date is soon', () => {
    expect(formatChangelogDate('2026-12-15')).toBe('15 декабря 2026');
    expect(formatChangelogDate('2026-01-01')).toBe('1 января 2026');
    expect(formatChangelogDate(null)).toBe('Скоро');
    expect(formatChangelogDate('garbage')).toBe('garbage');
  });
});
