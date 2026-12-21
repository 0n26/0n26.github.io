import { describe, expect, it } from 'vitest';
import { candidateVersion, decideAccumulation } from '../scripts/release-accumulation.mjs';

const at = (day) => `2026-12-${String(day).padStart(2, '0')}T00:00:00Z`;
const change = (impact, day) => ({ impact, mergedAt: at(day) });
const decide = (changes, now = at(10), extra = {}) =>
  decideAccumulation({ baseVersion: '2.26.5', changes, now, ...extra });

describe('логика накопления и триггеров', () => {
  it('кандидат номера по максимальному impact', () => {
    expect(candidateVersion('2.26.5', 'patch')).toBe('2.26.6');
    expect(candidateVersion('2.26.5', 'minor')).toBe('2.27.0');
    expect(candidateVersion('2.26.5', 'major')).toBe('3.0.0');
    expect(candidateVersion('2.26.5', 'none')).toBeNull();
    expect(() => candidateVersion('2.26', 'patch')).toThrow();
  });

  it('граница счётчика: 4 PR держат, 5 выпускают', () => {
    const four = decide([1, 2, 3, 4].map((d) => change('patch', d)), at(5));
    expect(four).toMatchObject({ userCount: 4, wouldRelease: false, trigger: null, candidate: '2.26.6' });
    const five = decide([1, 2, 3, 4, 5].map((d) => change('patch', d)), at(5));
    expect(five).toMatchObject({ userCount: 5, wouldRelease: true, trigger: 'count', state: 'ready' });
  });

  it('граница срока: 6 дней держат, 7 выпускают', () => {
    expect(decide([change('minor', 1)], at(7))).toMatchObject({ wouldRelease: false, ageDays: 6 });
    expect(decide([change('minor', 1)], at(8))).toMatchObject({ wouldRelease: true, trigger: 'age', candidate: '2.27.0' });
  });

  it('готовый этап выпускает раньше порогов, но не пустой набор', () => {
    expect(decide([change('patch', 9)], at(10), { stageReady: true }))
      .toMatchObject({ wouldRelease: true, trigger: 'stage' });
    expect(decide([change('none', 9)], at(10), { stageReady: true }))
      .toMatchObject({ wouldRelease: false, candidate: null });
  });

  it('none не входит в счётчик, не запускает срок и виден в наборе', () => {
    const result = decide(
      [change('none', 1), change('none', 2), change('patch', 9), change('none', 9)],
      at(10),
    );
    expect(result).toMatchObject({ userCount: 1, noneCount: 3, wouldRelease: false, firstUserAt: at(9) });
    expect(result.changes).toHaveLength(4);
  });

  it('рост impact пересчитывает кандидата явно', () => {
    expect(decide([change('patch', 9)], at(10)).candidate).toBe('2.26.6');
    expect(decide([change('patch', 9), change('minor', 10)], at(10)).candidate).toBe('2.27.0');
    expect(decide([change('minor', 9), change('major', 10)], at(10)).candidate).toBe('3.0.0');
  });

  it('порядок входа не важен, повторный расчёт идемпотентен', () => {
    const changes = [change('minor', 3), change('none', 1), change('patch', 2)];
    expect(decide(changes)).toEqual(decide([...changes].reverse()));
    expect(decide(changes)).toEqual(decide(changes));
  });

  it('битые impact и даты отклоняются', () => {
    expect(() => decide([{ impact: 'huge', mergedAt: at(1) }])).toThrow();
    expect(() => decide([{ impact: 'patch', mergedAt: 'garbage' }])).toThrow();
    expect(() => decide([], 'garbage')).toThrow();
  });
});

describe('основной триггер — самый ранний', () => {
  it('счётчик раньше срока и этапа, срок раньше позднего счётчика', () => {
    const five = [1, 2, 3, 4, 5].map((d) => change('patch', d));
    expect(decide(five, at(20), { stageReady: true }).trigger).toBe('count');
    const late = [change('patch', 1), change('patch', 10), change('patch', 11),
      change('patch', 12), change('patch', 13)];
    expect(decide(late, at(20)).trigger).toBe('age');
  });
});
