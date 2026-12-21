import { describe, expect, it } from 'vitest';
import { defaultImpact, parseTitle } from '../scripts/release-impact.mjs';

describe('release impact по умолчанию из типа PR', () => {
  it.each([
    ['feat(catalog): поиск', 'minor'],
    ['feat: поиск', 'minor'],
    ['fix(player): серия', 'patch'],
    ['perf: быстрее каталог', 'patch'],
    ['revert: откатить поиск', 'patch'],
    ['deps: обновить зависимости', 'patch'],
    ['docs: инструкция', 'none'],
    ['style: форматирование', 'none'],
    ['refactor(app): модули', 'none'],
    ['test: сценарии', 'none'],
    ['build: сборка', 'none'],
    ['ci: workflow', 'none'],
    ['chore: уборка', 'none'],
  ])('%s -> %s', (title, impact) => {
    expect(defaultImpact(title)).toBe(impact);
  });

  it('несовместимость даёт major при любом типе', () => {
    expect(defaultImpact('feat!: новый вход')).toBe('major');
    expect(defaultImpact('fix(auth)!: новый вход')).toBe('major');
    expect(defaultImpact('refactor: контракт', 'BREAKING CHANGE: старый клиент не работает')).toBe('major');
    expect(defaultImpact('docs: контракт', 'BREAKING-CHANGE: старый клиент не работает')).toBe('major');
  });

  it('упоминание BREAKING CHANGE без футера major не даёт', () => {
    expect(defaultImpact('docs: про BREAKING CHANGE: в тексте')).toBe('none');
  });

  it('неизвестный или битый заголовок отклоняется', () => {
    for (const title of ['feature: поиск', 'поиск', 'feat:', 'feat: ', '', 'FEAT: поиск']) {
      expect(() => parseTitle(title), title).toThrow();
      expect(() => defaultImpact(title), title).toThrow();
    }
  });
});

import { resolveImpact } from '../scripts/release-impact.mjs';

describe('override impact только с причиной', () => {
  const body = (impact, extra = '') => `## Release impact\n\nImpact: ${impact}\n${extra}`;

  it('без секции действует значение по типу (служебный PR)', () => {
    expect(resolveImpact('docs(changelog): синхронизировать историю релизов', 'Копия changelog.'))
      .toEqual({ impact: 'none', default: 'none', overrideReason: null });
  });

  it('совпадающий с типом impact причины не требует', () => {
    expect(resolveImpact('feat: поиск', body('minor')).impact).toBe('minor');
  });

  it('override без причины или с короткой причиной отклоняется', () => {
    expect(() => resolveImpact('feat: поиск', body('patch'))).toThrow(/Override/);
    expect(() => resolveImpact('feat: поиск', body('patch', 'Override: так надо\n'))).toThrow(/Override/);
    expect(() => resolveImpact('docs: текст', body('minor'))).toThrow(/Override/);
  });

  it('override с причиной проходит и виден в результате', () => {
    expect(resolveImpact('feat: полировка', body('patch', 'Override: существующий сценарий, новой возможности нет\n')))
      .toEqual({ impact: 'patch', default: 'minor', overrideReason: 'существующий сценарий, новой возможности нет' });
    expect(resolveImpact('fix: вход', body('major', 'Override: всем нужен повторный вход после обновления\n')).impact)
      .toBe('major');
  });

  it('незаполненный шаблон и битое значение отклоняются', () => {
    expect(() => resolveImpact('feat: поиск', body('none | patch | minor | major'))).toThrow();
    expect(() => resolveImpact('feat: поиск', body('huge'))).toThrow();
    expect(() => resolveImpact('feat: поиск', '## Release impact\n\nminor\n')).toThrow();
  });

  it('причина из другой секции override не засчитывает', () => {
    const text = `${body('patch')}\n## Проверка\n\nOverride: причина не в той секции совсем\n`;
    expect(() => resolveImpact('feat: поиск', text)).toThrow(/Override/);
  });
});

import { impactTrailer, parseImpactTrailer, squashBody } from '../scripts/release-impact.mjs';

describe('trailer impact в squash-коммите', () => {
  it('записывается и читается обратно без потери, с причиной override', () => {
    const body = squashBody('## Изменения\n\nПоиск быстрее.', {
      impact: 'patch', overrideReason: 'существующий сценарий,\nновой возможности нет',
    });
    expect(body).toContain('Release-Impact: patch\nRelease-Impact-Override: существующий сценарий, новой возможности нет\n');
    expect(parseImpactTrailer(body)).toEqual({
      impact: 'patch', overrideReason: 'существующий сценарий, новой возможности нет',
    });
  });

  it('без override trailer один, пустое тело PR не ломает формат', () => {
    expect(impactTrailer({ impact: 'none', overrideReason: null })).toBe('Release-Impact: none');
    expect(parseImpactTrailer(squashBody('', { impact: 'minor', overrideReason: null })))
      .toEqual({ impact: 'minor', overrideReason: null });
  });

  it('старый коммит без trailer даёт null, битый trailer не засчитывается', () => {
    expect(parseImpactTrailer('feat: поиск (#1)\n\nОписание')).toBeNull();
    expect(parseImpactTrailer('Release-Impact: huge')).toBeNull();
    expect(() => impactTrailer({ impact: 'huge', overrideReason: null })).toThrow();
  });
});
