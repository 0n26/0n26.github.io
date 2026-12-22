import { describe, expect, it } from 'vitest';
import {
  CONTRIBUTORS,
  commitSharePercent,
  contributorTotals,
  contributorsUpdatedLabel,
  formatCount,
  normalizeContributors,
} from '../src/app/contributors';

describe('contributors', () => {
  it('lists only real people, no bots or service accounts', () => {
    for (const contributor of CONTRIBUTORS) {
      expect(contributor.login).not.toMatch(/\[bot\]$/i);
      expect(contributor.login.toLowerCase()).not.toContain('dependabot');
      expect(contributor.login.toLowerCase()).not.toContain('github-actions');
      expect(contributor.profileUrl).toBe(`https://github.com/${contributor.login}`);
      expect(contributor.avatarUrl).toMatch(/^https:\/\/avatars\.githubusercontent\.com\//);
    }
  });

  it('is sorted by commits and every contribution is positive', () => {
    const commits = CONTRIBUTORS.map((contributor) => contributor.commits);
    expect(commits).toEqual([...commits].sort((a, b) => b - a));
    for (const contributor of CONTRIBUTORS) {
      expect(contributor.commits).toBeGreaterThan(0);
      expect(contributor.mergedPullRequests).toBeGreaterThan(0);
      expect(contributor.linesAdded).toBeGreaterThan(0);
      expect(contributor.linesDeleted).toBeGreaterThanOrEqual(0);
    }
  });

  it('totals and commit shares add up', () => {
    const totals = contributorTotals();
    expect(totals.commits).toBe(
      CONTRIBUTORS.reduce((sum, contributor) => sum + contributor.commits, 0),
    );
    expect(totals.mergedPullRequests).toBe(
      CONTRIBUTORS.reduce((sum, contributor) => sum + contributor.mergedPullRequests, 0),
    );
    const shareSum = CONTRIBUTORS.reduce(
      (sum, contributor) => sum + commitSharePercent(contributor, totals),
      0,
    );
    expect(Math.abs(shareSum - 100)).toBeLessThanOrEqual(0.1);
  });

  it('formats counts with Russian grouping', () => {
    expect(formatCount(24528)).toMatch(/^24\s528$/);
    expect(formatCount(6)).toBe('6');
  });
});

describe('contributors live aggregate', () => {
  it('normalizes live data and excludes bots/no merged PR', () => {
    const data = normalizeContributors({
      source: 'live',
      updatedAt: '2026-12-22T12:00:00.000Z',
      contributors: [
        { login: '0n26', commits: 300, mergedPullRequests: 270, linesAdded: 10, linesDeleted: 2 },
        { login: 'dependabot[bot]', commits: 99, mergedPullRequests: 99, linesAdded: 99, linesDeleted: 0 },
        { login: 'no-pr', commits: 2, mergedPullRequests: 0, linesAdded: 2, linesDeleted: 0 },
      ],
    });
    expect(data?.source).toBe('live');
    expect(data?.contributors.map((c) => c.login)).toEqual(['0n26']);
    expect(data?.totals.commits).toBe(300);
    expect(contributorsUpdatedLabel(data!)).toContain('обновлено');
  });

  it('broken aggregate falls back instead of inventing people', () => {
    expect(normalizeContributors({ contributors: [] })).toBeNull();
    expect(normalizeContributors(null)).toBeNull();
  });
});
