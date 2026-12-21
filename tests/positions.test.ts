import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearEpisodeSeconds, episodeSecondsFor, formatTime, latestForTitle,
  continuePlacement, listContinue, positionKey, readWatchPosition,
  saveWatchPosition,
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
  voiceId: 'v1',
  episode: 3,
  seconds: 754,
  duration: 1440,
  title: 'Фрирен',
  posterUrl: null,
};

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  // Личные записи требуют сессию участника.
  localStorage.setItem('anhub.session', '{"sessionToken":"tok"}');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('watch positions (player rebuild)', () => {
  it('без сессии позиции не записываются (соседняя вкладка после выхода)', () => {
    localStorage.removeItem('anhub.session');
    saveWatchPosition({ ...base, seconds: 100 });
    expect(readWatchPosition(52991)).toBeNull();
  });

  it('key is per shikimoriId only', () => {
    expect(positionKey(52991)).toBe('anhub.watch.52991');
  });

  it('saves voice, episode and seconds; floors seconds', () => {
    saveWatchPosition({ ...base, seconds: 754.9 });
    expect(readWatchPosition(52991)).toMatchObject({
      voiceId: 'v1', episode: 3, seconds: 754, title: 'Фрирен',
    });
    expect(readWatchPosition(999)).toBeNull();
    expect(latestForTitle(52991)?.episode).toBe(3);
  });

  it('episode seconds are kept per episode across switches', () => {
    saveWatchPosition(base);
    saveWatchPosition({ ...base, episode: 4, seconds: 120 });
    const position = readWatchPosition(52991);
    expect(position).toMatchObject({ episode: 4, seconds: 120 });
    expect(episodeSecondsFor(position, 3)).toBe(754);
    expect(episodeSecondsFor(position, 4)).toBe(120);
    expect(episodeSecondsFor(position, 5)).toBe(0);
    expect(episodeSecondsFor(null, 3)).toBe(0);
  });

  it('voice switch keeps episode and second in the pointer', () => {
    saveWatchPosition(base);
    saveWatchPosition({ ...base, voiceId: 'v2', duration: null });
    expect(readWatchPosition(52991)).toMatchObject({
      voiceId: 'v2', episode: 3, seconds: 754,
    });
  });

  it('too early seconds clear only that episode, pointer stays', () => {
    saveWatchPosition(base);
    saveWatchPosition({ ...base, episode: 4, seconds: 2 });
    const position = readWatchPosition(52991);
    expect(position).toMatchObject({ episode: 4, seconds: 2 });
    expect(episodeSecondsFor(position, 4)).toBe(2);
    expect(episodeSecondsFor(position, 3)).toBe(754);
  });

  it('near the end clears episode seconds and pointer seconds', () => {
    saveWatchPosition(base);
    saveWatchPosition({ ...base, seconds: 1435 });
    const position = readWatchPosition(52991);
    expect(position?.seconds).toBe(0);
    expect(episodeSecondsFor(position, 3)).toBe(0);
  });

  it('clearEpisodeSeconds resets a finished episode only', () => {
    saveWatchPosition(base);
    saveWatchPosition({ ...base, episode: 4, seconds: 120 });
    clearEpisodeSeconds(52991, 3);
    const position = readWatchPosition(52991);
    expect(episodeSecondsFor(position, 3)).toBe(0);
    expect(episodeSecondsFor(position, 4)).toBe(120);
    clearEpisodeSeconds(52991, 4);
    expect(readWatchPosition(52991)?.seconds).toBe(0);
  });

  it('continue list is newest first, one entry per title, needs seconds', async () => {
    saveWatchPosition({ ...base, shikimoriId: 1, title: 'Первый' });
    await new Promise((r) => setTimeout(r, 2));
    saveWatchPosition({ ...base, shikimoriId: 2, title: 'Второй' });
    await new Promise((r) => setTimeout(r, 2));
    saveWatchPosition({ ...base, shikimoriId: 1, episode: 5, title: 'Первый' });
    saveWatchPosition({ ...base, shikimoriId: 3, seconds: 2, title: 'Ранний' });

    const list = listContinue();
    expect(list.map((p) => p.shikimoriId)).toEqual([1, 2]);
    expect(list[0].episode).toBe(5);
  });

  it('legacy stage-3 entries migrate: episode and second kept, voice unknown', () => {
    localStorage.setItem(
      'anhub.position.52991:aniliberty:frieren:3',
      JSON.stringify({
        shikimoriId: 52991, source: 'aniliberty', sourceId: 'frieren',
        episode: 3, time: 754, duration: 1440, title: 'Фрирен',
        posterUrl: null, updatedAt: 1000,
      }),
    );
    localStorage.setItem(
      'anhub.position.52991:animevost:frieren:4',
      JSON.stringify({
        shikimoriId: 52991, source: 'animevost', sourceId: 'frieren',
        episode: 4, time: 60, duration: 1440, title: 'Фрирен',
        posterUrl: null, updatedAt: 2000,
      }),
    );
    const position = readWatchPosition(52991);
    expect(position).toMatchObject({ voiceId: null, episode: 4, seconds: 60 });
    expect(episodeSecondsFor(position, 3)).toBe(754);
    expect(localStorage.getItem('anhub.position.52991:aniliberty:frieren:3')).toBeNull();
    expect(localStorage.getItem(positionKey(52991))).not.toBeNull();
  });

  it('broken entries are ignored', () => {
    localStorage.setItem(positionKey(1), '{broken');
    localStorage.setItem(positionKey(2), JSON.stringify({ seconds: 'no' }));
    expect(listContinue()).toEqual([]);
    expect(readWatchPosition(1)).toBeNull();
  });

  it('formatTime', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(754)).toBe('12:34');
    expect(formatTime(3725)).toBe('1:02:05');
  });
});


describe('continuePlacement', () => {
  it('незавершённый просмотр — выше витрин, пусто — в обзоре', () => {
    expect(continuePlacement(1)).toBe('above-showcases');
    expect(continuePlacement(12)).toBe('above-showcases');
    expect(continuePlacement(0)).toBe('overview-empty');
  });
});
