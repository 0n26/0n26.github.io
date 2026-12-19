import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearPosition, formatTime, latestForTitle, listContinue, positionKey,
  readPosition, savePosition,
} from '../src/app/positions';

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => [...map.keys()][i] ?? null,
    removeItem: (k) => { map.delete(k); },
    setItem: (k, v) => { map.set(k, String(v)); },
  };
}

const base = {
  shikimoriId: 52991,
  source: 'aniliberty',
  sourceId: 'frieren',
  episode: 3,
  time: 754,
  duration: 1440,
  title: 'Фрирен',
  posterUrl: null,
};

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('watch positions', () => {
  it('key combines shikimoriId, source, sourceId and episode', () => {
    expect(positionKey(52991, 'aniliberty', 'a/b', 3))
      .toBe('anhub.position.52991:aniliberty:a%2Fb:3');
  });

  it('saves and reads back, floors time', () => {
    savePosition({ ...base, time: 754.9 });
    expect(readPosition(52991, 'aniliberty', 'frieren', 3))
      .toMatchObject({ time: 754, episode: 3, title: 'Фрирен' });
    expect(readPosition(52991, 'aniliberty', 'frieren', 4)).toBeNull();
    expect(readPosition(52991, 'animevost', 'frieren', 3)).toBeNull();
  });

  it('too early or near the end clears the entry', () => {
    savePosition(base);
    savePosition({ ...base, time: 3 });
    expect(readPosition(52991, 'aniliberty', 'frieren', 3)).toBeNull();

    savePosition(base);
    savePosition({ ...base, time: 1435 });
    expect(readPosition(52991, 'aniliberty', 'frieren', 3)).toBeNull();
  });

  it('clearPosition removes only that episode', () => {
    savePosition(base);
    savePosition({ ...base, episode: 4 });
    clearPosition(52991, 'aniliberty', 'frieren', 3);
    expect(readPosition(52991, 'aniliberty', 'frieren', 3)).toBeNull();
    expect(readPosition(52991, 'aniliberty', 'frieren', 4)).not.toBeNull();
  });

  it('continue list is newest first, one entry per title', async () => {
    savePosition({ ...base, shikimoriId: 1, title: 'Первый' });
    await new Promise((r) => setTimeout(r, 2));
    savePosition({ ...base, shikimoriId: 2, title: 'Второй' });
    await new Promise((r) => setTimeout(r, 2));
    savePosition({ ...base, shikimoriId: 1, episode: 5, title: 'Первый' });

    const list = listContinue();
    expect(list.map((p) => p.shikimoriId)).toEqual([1, 2]);
    expect(list[0].episode).toBe(5);
    expect(latestForTitle(1)?.episode).toBe(5);
    expect(latestForTitle(999)).toBeNull();
  });

  it('broken entries are ignored', () => {
    localStorage.setItem(positionKey(1, 'aniliberty', 'x', 1), '{broken');
    localStorage.setItem(positionKey(2, 'aniliberty', 'x', 1), JSON.stringify({ time: 'no' }));
    expect(listContinue()).toEqual([]);
    expect(readPosition(1, 'aniliberty', 'x', 1)).toBeNull();
  });

  it('formatTime', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(754)).toBe('12:34');
    expect(formatTime(3725)).toBe('1:02:05');
  });
});
