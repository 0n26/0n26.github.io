import { describe, expect, it } from 'vitest';
import { planHotfix } from '../scripts/release-incident.mjs';

const sha = (n) => String(n).padStart(40, '0');
const now = '2026-12-22T00:00:00.000Z';
const fix = (impact = 'patch') => ({
  sha: sha(7), number: 590, title: 'fix(site): срочное исправление',
  impact, mergedAt: now,
});

describe('hotfix от production-тега', () => {
  it('patch без накопления, ветка и backport-трейлер по номеру', () => {
    const plan = planHotfix({
      productionTag: 'v2.28.3', fixSha: sha(7), changes: [fix()],
      now, reason: 'production недоступен',
    });
    expect(plan.kind).toBe('hotfix');
    expect(plan.candidate).toBe('2.28.4');
    expect(plan.branch).toBe('hotfix/v2.28.4');
    expect(plan.trigger).toBe('hotfix');
    expect(plan.changes).toHaveLength(1);
    expect(plan.backport).toEqual({
      state: 'pending', trailer: 'Hotfix-Backport: v2.28.4',
    });
    expect(plan.idempotencyKey).toBe(`hotfix:v2.28.3..${sha(7)}->v2.28.4`);
  });

  it('minor, пустой набор и отсутствие причины отклоняются', () => {
    const base = { productionTag: 'v2.28.3', fixSha: sha(7), now, reason: 'инцидент' };
    expect(() => planHotfix({ ...base, changes: [fix('minor')] }))
      .toThrow(/только patch/);
    expect(() => planHotfix({ ...base, changes: [fix('none')] }))
      .toThrow(/нет пользовательского/);
    expect(() => planHotfix({ ...base, changes: [] })).toThrow(/без изменений/);
    expect(() => planHotfix({ ...base, changes: [fix()], reason: ' ' }))
      .toThrow(/причину/);
    expect(() => planHotfix({ ...base, productionTag: 'main', changes: [fix()] }))
      .toThrow(/production-тег/);
  });
});
