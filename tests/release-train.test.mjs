import { describe, expect, it } from 'vitest';
import {
  assertMonotonic, completeActive, createLedger, enqueueRelease,
  freezeAccumulation, partitionChanges, renderTrainLedger, transition,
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
