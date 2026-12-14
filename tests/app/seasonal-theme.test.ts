import { describe, expect, it } from 'vitest';
import { isNewYearPeriod, seasonForDate } from '../../src/app/seasonalTheme';

describe('seasonForDate', () => {
  it.each([
    [new Date(2026, 11, 14), 'winter'],
    [new Date(2027, 0, 1), 'winter'],
    [new Date(2027, 1, 28), 'winter'],
    [new Date(2027, 2, 1), 'spring'],
    [new Date(2027, 5, 1), 'summer'],
    [new Date(2027, 8, 1), 'autumn'],
  ] as const)('maps %s to %s', (date, season) => {
    expect(seasonForDate(date)).toBe(season);
  });
});

describe('isNewYearPeriod', () => {
  it.each([
    [new Date(2026, 11, 1), true],
    [new Date(2026, 11, 31), true],
    [new Date(2027, 0, 14), true],
    [new Date(2027, 0, 15), false],
    [new Date(2027, 10, 30), false],
  ])('checks %s', (date, expected) => {
    expect(isNewYearPeriod(date)).toBe(expected);
  });
});
