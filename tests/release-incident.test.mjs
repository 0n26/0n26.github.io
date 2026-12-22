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

import { recalculateCandidate } from '../scripts/release-accumulation.mjs';
import { betaInfo, publicBetaInfo } from '../scripts/release-beta.mjs';
import { reservedVersionsFromTags } from '../scripts/release-incident.mjs';
import { freezeAccumulation } from '../scripts/release-train.mjs';

describe('резерв номера hotfix и пересчёт кандидата', () => {
  it('patch-кандидат не обещает номер hotfix', () => {
    const result = recalculateCandidate({
      baseVersion: '2.28.3', maxImpact: 'patch', reservedVersions: ['2.28.4'],
    });
    expect(result.candidate).toBe('2.28.5');
    expect(result.previousCandidate).toBe('2.28.4');
    expect(result.explanation).toContain('2.28.4 -> 2.28.5');
  });

  it('minor выше резерва не двигается, minor на резерве пересчитывается', () => {
    expect(recalculateCandidate({
      baseVersion: '2.28.3', maxImpact: 'minor', reservedVersions: ['2.28.4'],
    }).candidate).toBe('2.29.0');
    expect(recalculateCandidate({
      baseVersion: '2.28.3', maxImpact: 'minor', reservedVersions: ['2.29.0'],
    }).candidate).toBe('2.30.0');
    expect(recalculateCandidate({
      baseVersion: '2.28.3', maxImpact: 'patch', reservedVersions: ['2.29.0'],
    }).candidate).toBe('2.29.1');
  });

  it('резерв — только теги новее базы', () => {
    expect(reservedVersionsFromTags(
      ['v2.28.2', 'v2.28.3', 'v2.28.4', 'junk'], '2.28.3',
    )).toEqual(['2.28.4']);
  });

  it('beta-подпись и заморозка пересчитываются явно, резерв не в бандле', () => {
    const changes = [{
      sha: sha(1), number: 591, title: 'fix(site): накопленное',
      impact: 'patch', mergedAt: now, siteBuild: true, body: '',
    }];
    const info = betaInfo({
      baseVersion: '2.28.3', changes, now, reservedVersions: ['2.28.4'],
    });
    expect(info.label).toBe('2.28.5-beta.1');
    expect(info.previousLabel).toBe('2.28.4-beta.1');
    expect(publicBetaInfo(info)).not.toHaveProperty('reservedVersions');
    const frozen = freezeAccumulation({
      baseTag: 'v2.28.3', frozenSha: sha(9), changes, now,
      stageReady: true, reservedVersions: ['2.28.4'],
    });
    expect(frozen.candidate).toBe('2.28.5');
    expect(frozen.previousCandidate).toBe('2.28.4');
    expect(frozen.candidateExplanation).toContain('занят');
  });
});
