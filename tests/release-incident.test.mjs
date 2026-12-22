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

import {
  nextCandidateAfterRollback, planRollback, planRollbackPublish,
  renderRollbackDigest, simulateRollback,
} from '../scripts/release-incident.mjs';
import { verifyPublish } from '../scripts/release-train.mjs';

describe('rollback на предыдущий тег', () => {
  const plan = () => planRollback({
    productionVersion: '2.28.4', previousVersion: '2.28.3',
    targetTag: 'v2.28.3', targetSha: sha(5), now, reason: 'релиз ломает вход',
  });

  it('только предыдущий тег, причина обязательна', () => {
    expect(plan().reservedVersions).toEqual(['2.28.4']);
    expect(() => planRollback({
      productionVersion: '2.28.4', previousVersion: '2.28.3',
      targetTag: 'v2.28.2', targetSha: sha(5), now, reason: 'x',
    })).toThrow(/только на предыдущий/);
    expect(() => planRollback({
      productionVersion: '2.28.4', previousVersion: '2.28.3',
      targetTag: 'v2.28.3', targetSha: sha(5), now, reason: '',
    })).toThrow(/причину/);
  });

  it('плохой номер не переиспользуется, исправление новым patch', () => {
    expect(nextCandidateAfterRollback({ badVersion: '2.28.4', maxImpact: 'patch' }))
      .toMatchObject({ candidate: '2.28.5', reservedVersions: ['2.28.4'] });
    const frozen = freezeAccumulation({
      baseTag: 'v2.28.4', frozenSha: sha(9),
      changes: [{ sha: sha(1), title: 'fix(site): исправление', impact: 'patch', mergedAt: now }],
      now, stageReady: true, rolledBackFrom: 'v2.28.4',
    });
    expect(frozen.candidate).toBe('2.28.5');
    expect(verifyPublish(
      { ...frozen, state: 'ready-for-release' },
      { latestBaseTag: 'v2.28.4', productionVersion: '2.28.3' },
    )).toEqual({ resume: false });
  });

  it('симуляция со сбоем зеркала, план пропускает готовое, дайджест после smoke', () => {
    const steps = planRollbackPublish(plan(), {
      mirrors: {
        cloudflare: { version: '2.28.3', buildId: sha(5) },
        github: { version: '2.28.4', buildId: sha(6) },
      },
    });
    expect(steps.map((x) => [x.step, x.action])).toEqual([
      ['deploy-cloudflare', 'skip'], ['deploy-github', 'do'],
      ['smoke', 'do'], ['digest', 'do'],
    ]);
    expect(() => renderRollbackDigest(plan())).toThrow(/после smoke/);
    const done = simulateRollback(plan(), { at: now, failMirrorOnce: 'github' });
    expect(done.state).toBe('done');
    expect(done.mirrors).toEqual({ cloudflare: 'done', github: 'done' });
    expect(done.attempts).toBe(1);
    expect(renderRollbackDigest(done)).toContain('возвращён на версию 2.28.3');
    expect(renderRollbackDigest(done)).toContain('новым номером');
  });
});

import { readFileSync } from 'node:fs';
import {
  assertOperationMonotonic, completeOperation, enqueueOperation,
} from '../scripts/release-incident.mjs';
import { changelogSourceTag } from '../scripts/release-train.mjs';

describe('единая очередь против молчаливого отката', () => {
  const op = (kind, candidate, extra = {}) => ({
    kind, candidate, state: 'frozen',
    idempotencyKey: `${kind}-${candidate}`, ...extra,
  });

  it('активная не вытесняется, ожидание rollback -> hotfix -> релиз', () => {
    let queue = enqueueOperation({ active: null, waiting: [] }, op('release', '2.29.0')).queue;
    queue = enqueueOperation(queue, op('release', '2.30.0')).queue;
    queue = enqueueOperation(queue, op('hotfix', '2.28.4', { baseVersion: '2.28.3' })).queue;
    queue = enqueueOperation(queue, op('rollback', '2.28.3', { fromVersion: '2.28.4' })).queue;
    expect(queue.active.candidate).toBe('2.29.0');
    expect(queue.waiting.map((item) => item.kind)).toEqual(['rollback', 'hotfix', 'release']);
    const duplicate = enqueueOperation(queue, op('hotfix', '2.28.4'));
    expect(duplicate.duplicate).toBe(true);
  });

  it('устаревшая следующая операция блокируется, а не откатывает молча', () => {
    let queue = enqueueOperation({ active: null, waiting: [] },
      { ...op('hotfix', '2.28.4', { baseVersion: '2.28.3' }), state: 'done' }).queue;
    queue = enqueueOperation(queue, op('release', '2.28.4')).queue;
    const result = completeOperation(queue, '2.28.3');
    expect(result.productionVersion).toBe('2.28.4');
    expect(result.blocked.reason).toContain('refreeze');
    expect(result.queue.active.state).toBe('held');
    expect(result.queue.active.candidate).toBe('2.28.4');
    expect(() => assertOperationMonotonic(
      op('rollback', '2.28.3', { fromVersion: '2.28.4' }), '2.28.5',
    )).toThrow(/устарел/);
  });

  it('запись hotfix не теряется в следующем релизе', () => {
    expect(changelogSourceTag({ baseTag: 'v2.28.3', reservedVersions: ['2.28.4'] }))
      .toBe('v2.28.4');
    expect(changelogSourceTag({ baseTag: 'v2.28.3', reservedVersions: [] }))
      .toBe('v2.28.3');
  });

  it('workflow инцидентов ручной, та же очередь, dry-run по умолчанию', () => {
    const workflow = readFileSync(
      new URL('../.github/workflows/release-incident.yml', import.meta.url), 'utf8',
    );
    expect(workflow).toContain('workflow_dispatch:');
    expect(workflow).not.toMatch(/^\s+(push|pull_request|schedule):/m);
    expect(workflow).toContain('group: release-train');
    expect(workflow).toContain('cancel-in-progress: false');
    expect(workflow).toContain('default: true');
    expect(workflow).toContain('"$KIND $CANDIDATE"');
    const gate = workflow.slice(workflow.indexOf('\n  gate:'), workflow.indexOf('\n  publish-guard:'));
    expect(gate).not.toContain('secrets.');
    const deploy = workflow.slice(workflow.indexOf('\n  deploy-cloudflare:'),
      workflow.indexOf('\n  deploy-github:'));
    expect(deploy).not.toContain('actions/checkout@');
  });
});


import { buildLedger } from '../scripts/release-shadow.mjs';

describe('ревью гонок: shadow-кандидат с резервом', () => {
  it('shadow не обещает номер hotfix', () => {
    const ledger = buildLedger({
      baseTag: 'v2.28.3', headSha: sha(9), now,
      changes: [{ sha: sha(1), title: 'fix(site): x', impact: 'patch', mergedAt: now }],
      reservedVersions: ['2.28.4'],
    });
    expect(ledger.candidate).toBe('2.28.5');
    expect(ledger.previousCandidate).toBe('2.28.4');
  });
});

describe('ревью операционной безопасности workflow', () => {
  it('fetch hotfix-ветки перед тегом, сценарии e2e обязательны', () => {
    const workflow = readFileSync(
      new URL('../.github/workflows/release-incident.yml', import.meta.url), 'utf8',
    );
    expect(workflow).toContain('git fetch origin "refs/heads/$branch');
    expect(workflow).toContain('Нужны сценарии локального e2e');
    expect(workflow).toContain("if: inputs.kind == 'hotfix'\n        continue-on-error: true");
  });
});
