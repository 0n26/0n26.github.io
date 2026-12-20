import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  APP_VERSION, APP_VERSION_LABEL, CHANGELOG, formatChangelogDate,
  latestChangelogEntry, parseChangelog,
} from '../src/app/changelog';

describe('changelog from root changelog.md', () => {
  it('interface version is the latest release in the root file', () => {
    const markdown = readFileSync(new URL('../changelog.md', import.meta.url), 'utf8');
    const fromFile = parseChangelog(markdown);
    expect(CHANGELOG).toEqual(fromFile);
    expect(latestChangelogEntry().version).toBe(APP_VERSION);
    expect(APP_VERSION_LABEL).toBe(`AnHub ${APP_VERSION}`);
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('parses the whole release history, not a hand-written subset', () => {
    expect(CHANGELOG.length).toBeGreaterThan(30);
    const versions = CHANGELOG.map((entry) => entry.version);
    expect(new Set(versions).size).toBe(versions.length);
    expect(versions).toContain('2.0.0');
    expect(versions).toContain('1.10.0');
    expect(CHANGELOG.at(-1)).toMatchObject({ version: '0.0.1', date: '2026-11-18' });
    for (const entry of CHANGELOG) {
      expect(entry.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.sections.length).toBeGreaterThan(0);
      expect(entry.items.length).toBeGreaterThan(0);
    }
  });

  it('2.0.0 entry comes from the commit-built root history', () => {
    const entry = CHANGELOG.find((value) => value.version === '2.0.0')!;
    const text = entry.items.join('\n');
    expect(text).toContain('AnHub — релиз переключения 2.0.0');
    expect(text).toContain('новый backend');
    expect(text).toContain('с чистого листа');
    expect(text).toContain('экономика и торговая площадка');
    const change = entry.sections
      .flatMap((section) => section.changes)
      .find((value) => value.title.includes('релиз переключения'))!;
    expect(change.link).toEqual({
      label: '#172',
      url: 'https://github.com/0n26/0n26.github.io/pull/172',
    });
  });

  it('parses sections, PR links and wrapped commit bodies', () => {
    const [entry] = parseChangelog([
      '# Changelog',
      '',
      '## [3.0.0](https://example.test/compare/v2.0.0...v3.0.0) (2027-01-02)',
      '',
      '### Возможности',
      '',
      '* новая вещь ([#42](https://example.test/pull/42))',
      '',
      '  Описание `кода`, **важное** и [ссылка](https://example.test),',
      '  перенесённое на вторую строку.',
      '',
      '  - вложенный пункт',
      '  - второй пункт',
      '',
      '## 2.0.0 (2026-12-20)',
      '',
      '### Исправления',
      '',
      '* починка',
    ].join('\n'));
    expect(entry).toMatchObject({
      version: '3.0.0',
      date: '2027-01-02',
      compareUrl: 'https://example.test/compare/v2.0.0...v3.0.0',
    });
    expect(entry.sections[0].changes[0]).toEqual({
      title: 'новая вещь',
      link: { label: '#42', url: 'https://example.test/pull/42' },
      body: [
        'Описание кода, важное и ссылка, перенесённое на вторую строку.',
        '- вложенный пункт',
        '- второй пункт',
      ],
    });
  });

  it('hides service phrases and personal names from published history', () => {
    const [entry] = parseChangelog([
      '## 3.0.0 (2027-01-02)',
      '',
      '### Возможности',
      '',
      '* Linear 0N2-166. Фронтенд-конвейер по решению Никиты: проверки перед публикацией',
      '',
      '  Поиск прощает опечатки.',
      '',
      '  Merge — за Никитой.',
      '',
      '  Тесты: всё зелёное.',
    ].join('\n'));
    expect(entry.items.join('\n')).toContain('Фронтенд-конвейер: проверки перед публикацией');
    expect(entry.items.join('\n')).toContain('Поиск прощает опечатки.');
    expect(entry.items.join('\n')).not.toMatch(/Linear|0N2-|Никит|Тесты:/);
    expect(CHANGELOG.flatMap((value) => value.items).join('\n')).not.toMatch(/Linear|0N2-|Никит/);
    expect(CHANGELOG.flatMap((value) => value.sections.map((section) => section.title)))
      .not.toEqual(expect.arrayContaining(['Внутренние изменения', 'Документация']));
  });

  it('formats dates in Russian, missing date is soon', () => {
    expect(formatChangelogDate('2026-12-15')).toBe('15 декабря 2026');
    expect(formatChangelogDate('2026-01-01')).toBe('1 января 2026');
    expect(formatChangelogDate(null)).toBe('Скоро');
    expect(formatChangelogDate('garbage')).toBe('garbage');
  });
});
