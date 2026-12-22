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

import {
  assertOrdinaryReleaseAllowed, parseBackportTrailer, pendingBackports,
} from '../scripts/release-incident.mjs';
import { changeFromCommit } from '../scripts/release-shadow.mjs';
import { impactOf, releaseEntry } from '../scripts/release.mjs';

describe('backport блокирует следующий обычный релиз', () => {
  it('pending до трейлера в main, после трейлера свободно', () => {
    expect(parseBackportTrailer('текст\n\nHotfix-Backport: v2.28.4\n')).toBe('v2.28.4');
    const pending = pendingBackports({
      hotfixVersions: ['2.28.4'], mainBodies: ['обычный коммит'],
    });
    expect(pending).toEqual(['v2.28.4']);
    expect(() => assertOrdinaryReleaseAllowed(pending)).toThrow(/заблокирован/);
    expect(() => freezeAccumulation({
      baseTag: 'v2.28.4', frozenSha: sha(9),
      changes: [{ sha: sha(1), title: 'fix(site): x', impact: 'patch', mergedAt: now }],
      now, stageReady: true, pendingBackports: pending,
    })).toThrow(/backport/);
    expect(pendingBackports({
      hotfixVersions: ['v2.28.4'],
      mainBodies: ['backport\n\nHotfix-Backport: v2.28.4'],
    })).toEqual([]);
    expect(assertOrdinaryReleaseAllowed([])).toBe(true);
  });

  it('backport не считается в порог и не дублируется в changelog', () => {
    const body = '## Изменения\n\nСрочное исправление\n\nHotfix-Backport: v2.28.4\nRelease-Impact: none';
    const change = changeFromCommit({
      sha: sha(3), subject: 'fix(site): срочное исправление (#591)',
      body, date: now,
    });
    expect(change.impact).toBe('none');
    expect(change.impactSource).toBe('backport');
    expect(impactOf('fix(site): срочное исправление', body)).toBe('none');
    const entry = releaseEntry('0n26/0n26.github.io', '2.28.4', '2.28.5', now, [
      { title: 'fix(site): срочное исправление', body, number: 591, sha: sha(3) },
      {
        title: 'fix(site): другое', number: 592, sha: sha(4),
        body: '## Изменения\n\nДругое исправление',
      },
    ]);
    expect(entry).toContain('Другое исправление');
    expect(entry).not.toContain('Срочное исправление');
  });
});
