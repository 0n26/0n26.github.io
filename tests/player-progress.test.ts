import { describe, expect, it } from 'vitest';
import { WatchCoverage } from '../src/ui/player/progress';

function play(coverage: WatchCoverage, from: number, to: number, rate = 1) {
  let wall = 0;
  coverage.sample(from, wall, rate, true);
  for (let time = from + 1; time <= to; time += 1) {
    wall += 1000 / rate;
    coverage.sample(time, wall, rate, true);
  }
}

describe('покрытие просмотра серии', () => {
  it('85% реального просмотра достигает порога', () => {
    const coverage = new WatchCoverage();
    play(coverage, 0, 84);
    expect(coverage.reached(100)).toBe(false);
    play(coverage, 84, 85);
    expect(coverage.ratio(100)).toBeCloseTo(0.85);
    expect(coverage.reached(100)).toBe(true);
  });

  it('перемотка в конец без просмотра не засчитывает серию', () => {
    const coverage = new WatchCoverage();
    coverage.sample(0, 0, 1, true);
    coverage.sample(90, 250, 1, true);
    play(coverage, 90, 100);
    expect(coverage.ratio(100)).toBeCloseTo(0.1);
    expect(coverage.reached(100)).toBe(false);
  });

  it('повтор одного отрезка не накручивает покрытие', () => {
    const coverage = new WatchCoverage();
    for (let i = 0; i < 10; i += 1) play(coverage, 0, 10);
    expect(coverage.ratio(100)).toBeCloseTo(0.1);
  });

  it('скорость учитывается, пауза не создаёт покрытие', () => {
    const coverage = new WatchCoverage();
    play(coverage, 0, 20, 2);
    coverage.sample(20, 60_000, 2, false);
    coverage.sample(50, 61_000, 2, true);
    expect(coverage.ratio(100)).toBeCloseTo(0.2);
  });

  it('пропуск опенинга и эндинга не делает порог недостижимым у короткой серии', () => {
    // 12 минут: опенинг и эндинг по минуте — без засчёта сегментов
    // максимум покрытия 600/720 = 83% при просмотре всего остального.
    const coverage = new WatchCoverage();
    play(coverage, 0, 30);
    coverage.skipSegment(30, 90, 30_000);
    play(coverage, 90, 630);
    coverage.skipSegment(630, 690, 570_000);
    play(coverage, 690, 720);
    expect(coverage.ratio(720)).toBeCloseTo(1);
    expect(coverage.reached(720)).toBe(true);
  });

  it('ручная перемотка контента после пропуска сегмента покрытия не создаёт', () => {
    const coverage = new WatchCoverage();
    play(coverage, 0, 30);
    coverage.skipSegment(30, 90, 30_000);
    coverage.seek(600, 31_000);
    play(coverage, 600, 720);
    expect(coverage.reached(720)).toBe(false);
  });

  it('восстановленная позиция засчитывает ранее просмотренное начало', () => {
    const coverage = new WatchCoverage();
    coverage.seed(80);
    play(coverage, 80, 85);
    expect(coverage.reached(100)).toBe(true);
  });
});
