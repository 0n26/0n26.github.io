import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assertMonotonic, completeActive, createLedger, enqueueRelease,
  auditChangelog, evaluateGate, freezeAccumulation, partitionChanges,
  planPublish, renderDigest,
  renderTrainLedger, simulatePublish, smokeArtifact, transition, verifyPublish,
} from '../scripts/release-train.mjs';

const sha = (n) => String(n).padStart(40, '0');
const change = (n, impact, mergedAt = '2026-12-20T00:00:00.000Z') => ({
  sha: sha(n),
  number: 100 + n,
  title: `fix(site): изменение ${n}`,
  impact,
  mergedAt,
});
const now = '2026-12-22T00:00:00.000Z';

describe('release train: заморозка snapshot SHA', () => {
  it('готовый этап замораживает набор и кандидата на SHA', () => {
    const frozen = freezeAccumulation({
      baseTag: 'v2.28.3',
      frozenSha: sha(9),
      changes: [change(1, 'patch'), change(2, 'none'), change(3, 'minor')],
      now,
      stageReady: true,
    });
    expect(frozen.state).toBe('frozen');
    expect(frozen.candidate).toBe('2.29.0');
    expect(frozen.trigger).toBe('stage');
    expect(frozen.changes.map((c) => c.sha)).toEqual([sha(1), sha(2), sha(3)]);
    expect(frozen.nextAccumulationFrom).toBe(sha(9));
    expect(frozen.idempotencyKey).toBe(`v2.28.3..${sha(9)}->v2.29.0`);
  });

  it('PR во время проверок не попадает в релиз и виден в следующем накоплении', () => {
    const frozen = freezeAccumulation({
      baseTag: 'v2.28.3',
      frozenSha: sha(9),
      changes: [change(1, 'patch')],
      now,
      stageReady: true,
    });
    const late = change(4, 'minor', '2026-12-22T01:00:00.000Z');
    const parts = partitionChanges(frozen, [...frozen.changes, late]);
    expect(parts.included.map((c) => c.sha)).toEqual([sha(1)]);
    expect(parts.next).toEqual([late]);
    // Кандидат заморожен: поздний minor номер релиза не двигает.
    expect(frozen.candidate).toBe('2.28.4');
  });

  it('повторная заморозка того же накопления идемпотентна', () => {
    const input = {
      baseTag: 'v2.28.3',
      frozenSha: sha(9),
      changes: [change(1, 'patch')],
      now,
      stageReady: true,
    };
    expect(freezeAccumulation(input)).toEqual(freezeAccumulation(input));
  });

  it('без триггера и без пользовательских изменений заморозки нет', () => {
    expect(() => freezeAccumulation({
      baseTag: 'v2.28.3',
      frozenSha: sha(9),
      changes: [change(1, 'patch')],
      now,
    })).toThrow(/триггер не сработал/);
    expect(() => freezeAccumulation({
      baseTag: 'v2.28.3',
      frozenSha: sha(9),
      changes: [change(1, 'none')],
      now,
      stageReady: true,
    })).toThrow(/кандидата нет/);
  });

  it('счётчик и срок замораживают без готового этапа', () => {
    const five = [1, 2, 3, 4, 5].map((n) => change(n, 'patch'));
    expect(freezeAccumulation({
      baseTag: 'v2.28.3', frozenSha: sha(9), changes: five, now,
    }).trigger).toBe('count');
    expect(freezeAccumulation({
      baseTag: 'v2.28.3',
      frozenSha: sha(9),
      changes: [change(1, 'patch', '2026-12-14T00:00:00.000Z')],
      now,
    }).trigger).toBe('age');
  });

  it('битый SHA отклоняется, а не замораживается молча', () => {
    expect(() => freezeAccumulation({
      baseTag: 'v2.28.3',
      frozenSha: 'main',
      changes: [change(1, 'patch')],
      now,
      stageReady: true,
    })).toThrow(/frozen SHA/);
  });
});

const frozenLedger = () => createLedger(freezeAccumulation({
  baseTag: 'v2.28.3',
  frozenSha: sha(9),
  changes: [change(1, 'patch')],
  now,
  stageReady: true,
}));
const at = '2026-12-22T01:00:00.000Z';
const toDeploying = (ledger) => [
  ['gate-start', {}], ['gate-pass', {}], ['tag-start', {}],
  ['tag-done', { tag: 'v2.28.4' }], ['deploy-start', {}],
].reduce((acc, [event, extra]) => transition(acc, event, { at, ...extra }), ledger);

describe('release train: машина состояний и очередь', () => {
  it('счастливый путь frozen -> done только через gate, тег и оба зеркала', () => {
    let ledger = toDeploying(frozenLedger());
    ledger = transition(ledger, 'mirror-done', { at, mirror: 'cloudflare' });
    expect(() => transition(ledger, 'deploy-done', { at })).toThrow(/github/);
    ledger = transition(ledger, 'mirror-done', { at, mirror: 'github' });
    ledger = transition(ledger, 'deploy-done', { at });
    ledger = transition(ledger, 'smoke-pass', { at });
    expect(ledger.state).toBe('done');
    expect(ledger.tag).toBe('v2.28.4');
    expect(() => transition(ledger, 'retry', { at })).toThrow(/запрещён/);
  });

  it('в обход gate и тега выпустить нельзя', () => {
    const ledger = frozenLedger();
    expect(() => transition(ledger, 'tag-start', { at })).toThrow(/запрещён/);
    expect(() => transition(ledger, 'deploy-start', { at })).toThrow(/запрещён/);
    const gating = transition(ledger, 'gate-start', { at });
    expect(() => transition(gating, 'tag-done', { at, tag: 'v2.28.4' })).toThrow(/запрещён/);
  });

  it('красный gate удерживает релиз, номер не сгорает, нужен refreeze', () => {
    let ledger = transition(frozenLedger(), 'gate-start', { at });
    ledger = transition(ledger, 'gate-fail', { at, detail: 'функциональные тесты красные' });
    expect(ledger.state).toBe('held');
    expect(ledger.tag).toBeNull();
    expect(ledger.candidate).toBe('2.28.4');
    expect(ledger.holdReason).toContain('красные');
    expect(() => transition(ledger, 'retry', { at })).toThrow(/refreeze/);
    const refrozen = freezeAccumulation({
      baseTag: 'v2.28.3',
      frozenSha: sha(10),
      changes: [change(1, 'patch'), change(2, 'minor')],
      now,
      stageReady: true,
    });
    ledger = transition(ledger, 'refreeze', { at, refrozen });
    expect(ledger.state).toBe('frozen');
    expect(ledger.candidate).toBe('2.29.0');
    expect(ledger.previousCandidate).toBe('2.28.4');
    expect(renderTrainLedger(ledger, at)).toContain('2.28.4 -> 2.29.0');
    // История красного gate не теряется при refreeze.
    expect(ledger.history.map((row) => row.event))
      .toEqual(['freeze', 'gate-start', 'gate-fail', 'refreeze']);
  });

  it('сбой второго зеркала: retry того же релиза без второго номера', () => {
    let ledger = toDeploying(frozenLedger());
    ledger = transition(ledger, 'mirror-done', { at, mirror: 'cloudflare' });
    ledger = transition(ledger, 'mirror-fail', { at, mirror: 'github' });
    expect(ledger.state).toBe('deploying');
    expect(ledger.failedMirror).toBe('github');
    // Повторный mirror-done готового зеркала идемпотентен.
    expect(transition(ledger, 'mirror-done', { at, mirror: 'cloudflare' })).toBe(ledger);
    ledger = transition(ledger, 'retry', { at });
    ledger = transition(ledger, 'mirror-done', { at, mirror: 'github' });
    expect(ledger.candidate).toBe('2.28.4');
    expect(ledger.attempts).toBe(2);
    expect(transition(ledger, 'deploy-done', { at }).state).toBe('smoke');
  });

  it('два триггера одного накопления не выпускают два релиза', () => {
    const first = enqueueRelease({ active: null, waiting: [] }, frozenLedger());
    const second = enqueueRelease(first.queue, frozenLedger());
    expect(second.duplicate).toBe(true);
    expect(second.queue.waiting).toHaveLength(0);
    const other = createLedger(freezeAccumulation({
      baseTag: 'v2.28.4', frozenSha: sha(11), changes: [change(5, 'patch')], now, stageReady: true,
    }));
    const queued = enqueueRelease(first.queue, other);
    expect(queued.duplicate).toBe(false);
    expect(queued.queue.waiting).toHaveLength(1);
    expect(() => completeActive(queued.queue)).toThrow(/не done/);
  });

  it('монотонность: кандидат не новее production отклоняется', () => {
    expect(assertMonotonic(frozenLedger(), '2.28.3').candidate).toBe('2.28.4');
    expect(() => assertMonotonic(frozenLedger(), '2.28.4')).toThrow(/rollback/);
    expect(() => assertMonotonic(frozenLedger(), '2.29.0')).toThrow(/rollback/);
  });

  it('ledger показывает удержание с причиной и возрастом', () => {
    let ledger = transition(frozenLedger(), 'gate-start', { at });
    ledger = transition(ledger, 'gate-fail', { at, detail: 'smoke beta красный' });
    const text = renderTrainLedger(ledger, '2026-12-22T03:00:00.000Z');
    expect(text).toContain('Удержан: smoke beta красный');
    expect(text).toContain('возраст 120 мин');
    expect(text).toContain('номер не сгорел');
  });
});

describe('release train: финальный gate', () => {
  const gating = () => transition(frozenLedger(), 'gate-start', { at });
  const green = {
    functional: 'pass', artifactSmoke: 'pass', betaSmoke: 'pass',
    requireLocalE2e: true,
    localE2e: {
      result: 'pass', buildId: sha(9), version: '2.28.4',
      scenarios: ['desktop changelog', 'mobile changelog'],
    },
  };

  it('зелёный gate даёт ready-for-release, а не Done', () => {
    const ledger = evaluateGate(gating(), green, at);
    expect(ledger.state).toBe('ready-for-release');
    expect(ledger.tag).toBeNull();
  });

  it('красный gate удерживает релиз с причинами и без тега', () => {
    const ledger = evaluateGate(gating(), {
      ...green, functional: 'fail', betaSmoke: 'fail',
    }, at);
    expect(ledger.state).toBe('held');
    expect(ledger.tag).toBeNull();
    expect(ledger.candidate).toBe('2.28.4');
    expect(ledger.holdReason).toContain('функциональные тесты');
    expect(ledger.holdReason).toContain('smoke beta');
  });

  it('локальный e2e не по замороженному SHA gate не пропускает', () => {
    const ledger = evaluateGate(gating(), {
      ...green,
      localE2e: { ...green.localE2e, buildId: sha(10) },
    }, at);
    expect(ledger.state).toBe('held');
    expect(ledger.holdReason).toContain('не по замороженному SHA');
    const noEvidence = evaluateGate(gating(), { ...green, localE2e: null }, at);
    expect(noEvidence.state).toBe('held');
  });

  it('smoke артефакта ловит beta-канал, чужой buildId и каталог', () => {
    const dir = mkdtempSync(join(tmpdir(), 'train-artifact-'));
    writeFileSync(join(dir, 'release-manifest.json'), JSON.stringify({
      version: '2.28.4', buildId: sha(9), channel: 'stable',
    }));
    writeFileSync(join(dir, 'index.html'),
      '<meta content="{&quot;version&quot;:&quot;2.28.4&quot;}">');
    expect(smokeArtifact(dir, { version: '2.28.4', buildId: sha(9) }).ok).toBe(true);
    writeFileSync(join(dir, 'release-manifest.json'), JSON.stringify({
      version: '2.28.4', buildId: sha(10), channel: 'beta',
    }));
    writeFileSync(join(dir, 'catalog-index.json'), '{}');
    const bad = smokeArtifact(dir, { version: '2.28.4', buildId: sha(9) });
    expect(bad.ok).toBe(false);
    expect(bad.failures.join(' ')).toMatch(/buildId/);
    expect(bad.failures.join(' ')).toMatch(/канал beta/);
    expect(bad.failures.join(' ')).toMatch(/catalog-index/);
  });

  it('workflow поезда только ручной, очередь одна, секретов в gate нет', () => {
    const workflow = readFileSync(
      new URL('../.github/workflows/release-train.yml', import.meta.url), 'utf8',
    );
    expect(workflow).toContain('workflow_dispatch:');
    expect(workflow).not.toMatch(/^\s+(push|pull_request|schedule):/m);
    expect(workflow).toContain('group: release-train');
    expect(workflow).toContain('cancel-in-progress: false');
    expect(workflow).toContain('merge-base --is-ancestor');
    // Реальный релиз только с подтверждением номера и e2e evidence,
    // dry-run по умолчанию.
    expect(workflow).toContain('default: true');
    expect(workflow).toContain('release $CANDIDATE');
    expect(workflow).toContain('publish-guard');
    expect(workflow).toContain('frozen_sha должен быть полным SHA');
    expect(workflow).toContain('base_tag должен быть vX.Y.Z');
    const gate = workflow.slice(workflow.indexOf('\n  gate:'), workflow.indexOf('\n  dry-run:'));
    expect(gate).not.toContain('secrets.');
  });
});

describe('release train: тег и продвижение артефакта', () => {
  const ready = () => evaluateGate(
    transition(frozenLedger(), 'gate-start', { at }),
    {
      functional: 'pass', artifactSmoke: 'pass', betaSmoke: 'pass',
      requireLocalE2e: false,
    }, at,
  );

  it('план публикации: тег и оба зеркала одним артефактом', () => {
    const steps = planPublish(ready(), {
      productionVersion: '2.28.3',
      tag: { exists: false },
      mirrors: {
        cloudflare: { version: '2.28.3', buildId: sha(1) },
        github: { version: '2.28.3', buildId: sha(1) },
      },
    });
    expect(steps.map((x) => [x.step, x.action])).toEqual([
      ['tag', 'do'], ['deploy-cloudflare', 'do'], ['deploy-github', 'do'],
      ['smoke', 'do'], ['changelog-sync', 'do'], ['digest', 'do'],
    ]);
  });

  it('retry после частичного деплоя пропускает готовое и не плодит номер', () => {
    const steps = planPublish(ready(), {
      productionVersion: '2.28.4',
      tag: { exists: true, parentSha: sha(9), changelogVersion: '2.28.4' },
      mirrors: {
        cloudflare: { version: '2.28.4', buildId: sha(9) },
        github: { version: '2.28.3', buildId: sha(1) },
      },
    });
    expect(steps.filter((x) => x.action === 'skip').map((x) => x.step))
      .toEqual(['tag', 'deploy-cloudflare']);
    expect(steps.find((x) => x.step === 'deploy-github').action).toBe('do');
  });

  it('чужой тег того же номера и зеркало новее кандидата — стоп', () => {
    expect(() => planPublish(ready(), {
      productionVersion: '2.28.3',
      tag: { exists: true, parentSha: sha(10), changelogVersion: '2.28.4' },
      mirrors: {},
    })).toThrow(/не переиспользуется/);
    expect(() => planPublish(ready(), {
      productionVersion: '2.29.0',
      tag: { exists: false },
      mirrors: { cloudflare: { version: '2.29.0', buildId: sha(1) } },
    })).toThrow(/новее/);
    expect(() => planPublish(frozenLedger(), { mirrors: {} })).toThrow(/зелёный gate/);
  });

  it('учебная симуляция со сбоем второго зеркала завершает тот же релиз', () => {
    const done = simulatePublish(ready(), { at, failMirrorOnce: 'github' });
    expect(done.state).toBe('done');
    expect(done.candidate).toBe('2.28.4');
    expect(done.tag).toBe('v2.28.4');
    expect(done.mirrors).toEqual({ cloudflare: 'done', github: 'done' });
    expect(done.attempts).toBe(2);
  });
});

describe('release train: changelog и дайджест', () => {
  const entry = [
    '## [2.28.4](https://github.com/0n26/0n26.github.io/compare/v2.28.3...v2.28.4) (2026-12-22)',
    '',
    '### Исправления',
    '',
    '* поиск снова находит тайтлы с опечатками ([#590](https://github.com/0n26/0n26.github.io/pull/590))',
  ].join('\n');
  const changelog = `# Changelog\n\n${entry}\n\n## [2.28.3](https://example.test) (2026-12-21)\n\n### Исправления\n\n* прошлое\n`;

  it('одна запись кандидата первой и без служебного текста', () => {
    expect(auditChangelog(changelog, '2.28.4').ok).toBe(true);
    expect(auditChangelog(`${changelog}\n${entry}\n`, '2.28.4').ok).toBe(false);
    expect(auditChangelog(changelog.replace('поиск снова', 'Linear поиск снова'), '2.28.4').ok)
      .toBe(false);
    expect(auditChangelog(changelog, '2.29.0').ok).toBe(false);
  });

  it('дайджест только после smoke, пункты без ссылок на PR', () => {
    const readyLedger = evaluateGate(
      transition(frozenLedger(), 'gate-start', { at }),
      { functional: 'pass', artifactSmoke: 'pass', betaSmoke: 'pass', requireLocalE2e: false },
      at,
    );
    expect(() => renderDigest(readyLedger, entry)).toThrow(/после production smoke/);
    const done = simulatePublish(readyLedger, { at });
    const digest = renderDigest(done, entry);
    expect(digest).toContain('Релиз AnHub 2.28.4');
    expect(digest).toContain('• поиск снова находит тайтлы с опечатками');
    expect(digest).not.toContain('#590');
    expect(digest).toContain('https://0n26.pages.dev');
    expect(digest).not.toMatch(/Linear|0N2-/);
  });
});

describe('release train: перепроверка перед тегом', () => {
  const readyLedger = () => evaluateGate(
    transition(frozenLedger(), 'gate-start', { at }),
    { functional: 'pass', artifactSmoke: 'pass', betaSmoke: 'pass', requireLocalE2e: false },
    at,
  );
  it('база последний релиз и production на базе — публикация разрешена', () => {
    expect(verifyPublish(readyLedger(), {
      latestBaseTag: 'v2.28.3', productionVersion: '2.28.3',
    })).toEqual({ resume: false });
  });
  it('старая система выпустила версию во время gate — нужен refreeze', () => {
    expect(() => verifyPublish(readyLedger(), {
      latestBaseTag: 'v2.28.4', productionVersion: '2.28.4',
    })).toThrow(/refreeze/);
    expect(() => verifyPublish(readyLedger(), {
      latestBaseTag: 'v2.28.3', productionVersion: '2.29.0',
    })).toThrow(/refreeze/);
  });
  it('существующий тег того же кандидата — resume', () => {
    expect(verifyPublish(readyLedger(), {
      latestBaseTag: 'v2.28.4',
      productionVersion: '2.28.4',
      tag: { exists: true, parentSha: sha(9), changelogVersion: '2.28.4' },
    })).toEqual({ resume: true });
  });
});
