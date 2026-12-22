import { describe, expect, it } from 'vitest';
import { buildLedger, changeFromCommit, renderLedger } from '../scripts/release-shadow.mjs';

const commit = (subject, body = '', date = '2026-12-22T00:00:00Z') =>
  changeFromCommit({ sha: 'a'.repeat(40), subject, body, date });

describe('release ledger и shadow-лог', () => {
  it('trailer важнее заявления PR, заявление важнее типа', () => {
    expect(commit('feat: поиск (#10)', '## Release impact\n\nImpact: patch\n\nRelease-Impact: minor'))
      .toMatchObject({ number: 10, impact: 'minor', impactSource: 'trailer' });
    expect(commit('feat: поиск (#10)', '## Release impact\n\nImpact: patch\nOverride: полировка существующего сценария'))
      .toMatchObject({ impact: 'patch', impactSource: 'pr', overrideReason: 'полировка существующего сценария' });
    expect(commit('fix: серия (#11)')).toMatchObject({ impact: 'patch', impactSource: 'pr' });
  });

  it('служебная синхронизация changelog в накопление не входит', () => {
    expect(commit('docs(changelog): синхронизировать историю релизов (#12)')).toBeNull();
  });

  it('ledger показывает решение, причину удержания и none-аудит', () => {
    const ledger = buildLedger({
      baseTag: 'v2.26.5',
      headSha: 'b'.repeat(40),
      now: '2026-12-24T00:00:00Z',
      changes: [
        commit('docs: текст (#1)', '', '2026-12-22T00:00:00Z'),
        commit('fix: серия (#2)', '', '2026-12-23T00:00:00Z'),
      ],
    });
    expect(ledger).toMatchObject({
      shadow: true, candidate: '2.26.6', userCount: 1, noneCount: 1, wouldRelease: false,
    });
    const text = renderLedger(ledger);
    expect(text).toContain('Релиз удерживается');
    expect(text).toContain('| #1 | none |');
    expect(text).toContain('возраст удержания: 1 дн.');
  });

  it('повторный расчёт на том же входе идемпотентен', () => {
    const input = {
      baseTag: 'v2.26.5', headSha: 'b'.repeat(40), now: '2026-12-24T00:00:00Z',
      changes: [commit('feat: поиск (#3)')],
    };
    expect(buildLedger(input)).toEqual(buildLedger(input));
    expect(renderLedger(buildLedger(input))).toBe(renderLedger(buildLedger(input)));
  });
});

import { replayHistory } from '../scripts/release-shadow.mjs';

describe('shadow на истории прошлых релизов', () => {
  it('кандидат совпадает с фактическим номером, none не мешает', () => {
    const rows = replayHistory([
      { tag: 'v2.27.0', baseTag: 'v2.26.5', changes: [commit('docs: текст (#1)'), commit('feat: поиск (#2)')] },
      { tag: 'v2.27.1', baseTag: 'v2.27.0', changes: [commit('fix: серия (#3)')] },
      { tag: 'v3.0.0', baseTag: 'v2.27.1', changes: [commit('feat!: новый вход (#4)')] },
    ]);
    expect(rows.map((row) => row.matchesActual)).toEqual([true, true, true]);
    expect(rows[0]).toMatchObject({ userCount: 1, noneCount: 1, candidate: '2.27.0', wouldRelease: false });
  });
});
