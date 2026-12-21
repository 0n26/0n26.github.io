import { describe, expect, it } from 'vitest';
import { freezeAccumulation, partitionChanges } from '../scripts/release-train.mjs';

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
