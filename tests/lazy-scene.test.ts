import { describe, expect, it } from 'vitest';
import { shouldLoadScene } from '../src/ui/LazyScene';

describe('shouldLoadScene (гейтинг 3D-чанка)', () => {
  it('грузит на обычном устройстве и сети', () => {
    expect(shouldLoadScene({ reducedMotion: false })).toBe(true);
    expect(shouldLoadScene({
      reducedMotion: false, saveData: false, effectiveType: '4g',
      hardwareConcurrency: 8, deviceMemory: 8,
    })).toBe(true);
    expect(shouldLoadScene({
      reducedMotion: false, effectiveType: '3g',
      hardwareConcurrency: 4, deviceMemory: 2,
    })).toBe(true);
  });

  it('не грузит при prefers-reduced-motion', () => {
    expect(shouldLoadScene({ reducedMotion: true })).toBe(false);
    expect(shouldLoadScene({
      reducedMotion: true, effectiveType: '4g', hardwareConcurrency: 16,
    })).toBe(false);
  });

  it('не грузит при Save-Data и на 2g/slow-2g', () => {
    expect(shouldLoadScene({ reducedMotion: false, saveData: true })).toBe(false);
    expect(shouldLoadScene({ reducedMotion: false, effectiveType: '2g' })).toBe(false);
    expect(shouldLoadScene({ reducedMotion: false, effectiveType: 'slow-2g' })).toBe(false);
  });

  it('не грузит на слабом устройстве, если браузер сообщил характеристики', () => {
    expect(shouldLoadScene({ reducedMotion: false, hardwareConcurrency: 2 })).toBe(false);
    expect(shouldLoadScene({ reducedMotion: false, hardwareConcurrency: 1 })).toBe(false);
    expect(shouldLoadScene({ reducedMotion: false, deviceMemory: 1 })).toBe(false);
    expect(shouldLoadScene({ reducedMotion: false, deviceMemory: 0.5 })).toBe(false);
  });

  it('отсутствие подсказок (Safari/Firefox) не блокирует сцену', () => {
    expect(shouldLoadScene({
      reducedMotion: false, saveData: undefined, effectiveType: undefined,
      hardwareConcurrency: undefined, deviceMemory: undefined,
    })).toBe(true);
  });
});
