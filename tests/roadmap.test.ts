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

  it('снимок плана актуален: Telegram в beta, production не устарела', () => {
    const tasks = ROADMAP.areas.flatMap((a) => a.stages.flatMap((st) => st.tasks));
    expect(ROADMAP.updatedAt).toBe('2026-12-27');
    expect(ROADMAP.productionVersion).toBe('2.41.1');
    expect(tasks.find((t) => t.title.includes('вход через Telegram'))?.status).toBe('beta');
    expect(tasks.find((t) => t.title.includes('Codex'))?.status).toBe('done');
  });
  it('маршрут /roadmap чистый и с заголовком', () => {
    expect(matchRoute('/roadmap')).toBe('/roadmap');
    expect(matchRoute('/roadmap/')).toBe('/roadmap');
    expect(titleFor('/roadmap')).toContain('Roadmap');
  });
});

import { mergeRoadmapLive, type RoadmapLive } from '../src/app/roadmap';

describe('roadmap: живые статусы трекера', () => {
  const live = (issues: RoadmapLive['issues']): RoadmapLive => ({
    generatedAt: '2026-12-24T10:00:00.000Z',
    source: 'github-mirror',
    stale: false,
    versions: {
      production: { version: '2.41.0', builtAt: null },
      beta: { version: '2.42.0-beta.1', builtAt: null },
    },
    issues,
  });
  it('закрытая задача зеркала становится done, версия production живая', () => {
    const merged = mergeRoadmapLive(ROADMAP, live([
      { linear: null, github: 1118, state: 'done', updatedAt: null },
    ]));
    const task = merged.areas.flatMap((a) => a.stages.flatMap((s) => s.tasks))
      .find((t) => t.linear === '0N2-822');
    expect(task?.status).toBe('done');
    expect(merged.productionVersion).toBe('2.41.0');
    expect(merged.updatedAt).toBe('2026-12-24');
  });
  it('fallback и отсутствие данных не затирают снимок', () => {
    expect(mergeRoadmapLive(ROADMAP, null)).toBe(ROADMAP);
    expect(mergeRoadmapLive(ROADMAP, { ...live([]), source: 'fallback' })).toBe(ROADMAP);
    expect(mergeRoadmapLive(ROADMAP, { ok: true } as never)).toBe(ROADMAP);
  });
  it('открытое зеркало не затирает beta снимка', () => {
    const merged = mergeRoadmapLive(ROADMAP, live([
      { linear: null, github: 1103, state: 'open', updatedAt: null },
    ]));
    const task = merged.areas.flatMap((a) => a.stages.flatMap((s) => s.tasks))
      .find((t) => t.linear === '0N2-810');
    expect(task?.status).toBe('beta');
  });
});
