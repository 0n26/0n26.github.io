import { describe, expect, it } from 'vitest';
// @ts-expect-error plain mjs script without types
import { codexReviewedHead, unresolvedThreads } from '../scripts/check-pr-reviews.mjs';

describe('check-pr-reviews gate', () => {
  it('unresolved non-outdated threads block merge', () => {
    const threads = [
      { isResolved: false, isOutdated: false },
      { isResolved: true, isOutdated: false },
      { isResolved: false, isOutdated: true },
    ];
    expect(unresolvedThreads(threads)).toHaveLength(2);
  });
  it('codex review counts only for the current head', () => {
    const reviews = [{ author: { login: 'chatgpt-codex-connector' }, commit: { oid: 'abc' } }];
    expect(codexReviewedHead(reviews, 'abc')).toBe(true);
    expect(codexReviewedHead(reviews, 'def')).toBe(false);
  });
});
