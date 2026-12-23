import { describe, expect, it } from 'vitest';
import {
  ROADMAP, areaProgress, progressOf, roadmapProgress,
} from '../src/app/roadmap';
import { matchRoute, titleFor } from '../src/app/router';

describe('roadmap: источник правды и прогресс', () => {
  it('все области проекта на месте, достижения один раздел', () => {
    expect(ROADMAP.areas.map((a) => a.id)).toEqual([
      'catalog', 'player', 'social', 'economy', 'admin', 'pwa',
      'backend', 'design', 'community-ideas', 'achievements',
    ]);
    for (const area of ROADMAP.areas) {
      expect(area.stages.length).toBeGreaterThan(0);
      expect(area.decisions.length).toBeGreaterThan(0);
      expect(area.openQuestions.length).toBeGreaterThan(0);
    }
  });

  it('прогресс считается из статусов: beta 0.9, active 0.5', () => {
    const progress = progressOf([
      { title: 'a', status: 'done' },
      { title: 'b', status: 'beta' },
      { title: 'c', status: 'active' },
      { title: 'd', status: 'planned' },
    ]);
    expect(progress).toMatchObject({ total: 4, done: 1, beta: 1, active: 1, planned: 1 });
    expect(progress.percent).toBe(60);
  });

  it('общий прогресс равен сумме областей', () => {
    const total = roadmapProgress();
    const areas = ROADMAP.areas.map(areaProgress);
    expect(total.total).toBe(areas.reduce((sum, p) => sum + p.total, 0));
    expect(total.done).toBe(areas.reduce((sum, p) => sum + p.done, 0));
    expect(total.percent).toBeGreaterThan(0);
    expect(total.percent).toBeLessThan(100);
  });

  it('маршрут /roadmap чистый и с заголовком', () => {
    expect(matchRoute('/roadmap')).toBe('/roadmap');
    expect(matchRoute('/roadmap/')).toBe('/roadmap');
    expect(titleFor('/roadmap')).toContain('Roadmap');
  });
});
