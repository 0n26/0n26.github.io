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
