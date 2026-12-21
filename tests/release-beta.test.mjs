import { describe, expect, it } from 'vitest';
import { betaInfo, isSitePath } from '../scripts/release-beta.mjs';

const at = (day) => `2026-12-${String(day).padStart(2, '0')}T00:00:00Z`;
const change = (impact, day, siteBuild = true) => ({ impact, mergedAt: at(day), siteBuild });
const info = (changes) => betaInfo({ baseVersion: '2.26.5', changes, now: at(10) });

describe('подпись beta кандидатом', () => {
  it('patch, minor и major дают свой следующий номер', () => {
    expect(info([change('patch', 9)]).label).toBe('2.26.6-beta.1');
    expect(info([change('minor', 9)]).label).toBe('2.27.0-beta.1');
    expect(info([change('major', 9)]).label).toBe('3.0.0-beta.1');
  });

  it('счётчик beta растёт на сборках сайта, а не на служебных PR', () => {
    const result = info([
      change('patch', 7),
      change('none', 8, false),
      change('patch', 9),
    ]);
    expect(result).toMatchObject({
      label: '2.26.6-beta.2', betaNumber: 2, userCount: 2, noneCount: 1,
    });
  });

  it('без пользовательских изменений кандидата нет', () => {
    expect(info([change('none', 9, false)])).toMatchObject({
      candidate: null, label: null, userCount: 0,
    });
    expect(info([]).label).toBeNull();
  });

  it('пути сайта совпадают с классификацией preview в CI', () => {
    for (const path of ['src/app/App.tsx', 'public/sw.js', 'index.html',
      'package.json', 'vite.config.ts', 'tsconfig.json', 'changelog.md']) {
      expect(isSitePath(path), path).toBe(true);
    }
    for (const path of ['scripts/release.mjs', 'tests/x.test.ts',
      '.github/workflows/ci.yml', 'docs/services.md', 'README.md']) {
      expect(isSitePath(path), path).toBe(false);
    }
  });
});

describe('пересчёт кандидата при росте impact', () => {
  const withCurrent = (merged, current) => betaInfo({
    baseVersion: '2.26.5', changes: merged, current, now: at(10),
  });

  it('patch -> minor и minor -> major меняют номер явно', () => {
    expect(withCurrent([change('patch', 8)], change('minor', 9))).toMatchObject({
      label: '2.27.0-beta.2', previousLabel: '2.26.6-beta.1',
    });
    expect(withCurrent([change('minor', 8)], change('major', 9))).toMatchObject({
      label: '3.0.0-beta.2', previousLabel: '2.27.0-beta.1',
    });
  });

  it('тот же номер и первое изменение пересчётом не считаются', () => {
    expect(withCurrent([change('patch', 8)], change('patch', 9)).previousLabel).toBeNull();
    expect(withCurrent([change('none', 8, false)], change('minor', 9)).previousLabel).toBeNull();
    expect(withCurrent([change('minor', 8)], change('none', 9)).previousLabel).toBeNull();
  });
});

describe('раздел «Готовится»: публичные пункты', () => {
  it('берёт только секцию «Изменения» пользовательских PR', async () => {
    const { publicItems } = await import('../scripts/release-beta.mjs');
    const items = publicItems([
      { impact: 'minor', title: 'feat: подпись', body: '## Изменения\n\n- Подпись кандидата на beta.\n\n## Задача\n\nFixes 0N2-263\n\n## Release impact\n\nImpact: minor\nOverride: служебная причина' },
      { impact: 'none', title: 'ci: внутреннее', body: '## Изменения\n\n- Внутренняя техника.' },
      { impact: 'patch', title: 'fix(player): кнопка пропуска не зависает', body: '' },
    ]);
    expect(items).toEqual([
      'Подпись кандидата на beta.',
      'кнопка пропуска не зависает',
    ]);
    expect(items.join(' ')).not.toMatch(/0N2|Override|служебн/);
  });
});

describe('бюджет сборок и none без сайта', () => {
  it('предупреждение у лимита, а не после него', async () => {
    const { quotaStatus, countRecentPreviewDeployments } =
      await import('../scripts/release-beta.mjs');
    expect(quotaStatus(120).level).toBe('ok');
    expect(quotaStatus(400).level).toBe('warn');
    expect(quotaStatus(500).level).toBe('over');
    expect(() => quotaStatus(-1)).toThrow();
    const deployments = [
      { environment: 'preview', created_on: '2026-12-20T00:00:00Z' },
      { environment: 'production', created_on: '2026-12-20T00:00:00Z' },
      { environment: 'preview', created_on: '2026-10-01T00:00:00Z' },
    ];
    expect(countRecentPreviewDeployments(deployments, at(22))).toBe(1);
  });
});
