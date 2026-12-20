import { describe, expect, it } from 'vitest';
import {
  shuffledSplashOrder, splashIndexAt, SPLASH_ROTATE_MS,
} from '../src/ui/player/splash';

describe('player splash order', () => {
  it('is a permutation of all frame indexes', () => {
    const order = shuffledSplashOrder(8, () => 0.42);
    expect([...order].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('empty and single frame decks', () => {
    expect(shuffledSplashOrder(0)).toEqual([]);
    expect(shuffledSplashOrder(1)).toEqual([0]);
    expect(splashIndexAt([], 0)).toBe(-1);
    expect(splashIndexAt([0], 5)).toBe(0);
  });

  it('start frame depends on the shuffle (random per mount)', () => {
    // random()=0 всегда тянет j=0: колода предсказуемо переворачивается.
    expect(shuffledSplashOrder(4, () => 0)).toEqual([1, 2, 3, 0]);
    // random()≈1 оставляет порядок как есть.
    expect(shuffledSplashOrder(4, () => 0.999)).toEqual([0, 1, 2, 3]);
  });

  it('rotation walks the deck without repeats and wraps around', () => {
    const order = shuffledSplashOrder(5, () => 0.3);
    const seen = [0, 1, 2, 3, 4].map((pos) => splashIndexAt(order, pos));
    expect(new Set(seen).size).toBe(5);
    expect(splashIndexAt(order, 5)).toBe(order[0]);
    expect(splashIndexAt(order, 6)).toBe(order[1]);
    // Соседние кадры ротации никогда не совпадают при 2+ кадрах.
    for (let pos = 0; pos < 12; pos += 1) {
      expect(splashIndexAt(order, pos)).not.toBe(splashIndexAt(order, pos + 1));
    }
  });

  it('rotates about every six seconds', () => {
    expect(SPLASH_ROTATE_MS).toBe(6000);
  });
});
