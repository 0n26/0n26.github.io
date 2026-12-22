import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PLAYER_SETTINGS, formatRate, isPlaybackRate, loadPlayerSettings,
  parsePlayerSettings, PLAYBACK_RATES, savePlayerSettings, SETTINGS_EVENT,
  SETTINGS_KEY, setThemeChoice, subscribeThemeChoice, THEME_EVENT,
} from '../src/app/settings';
import { THEME_KEY } from '../src/theme/theme';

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

type Listener = (event: never) => void;

function fakeWindow() {
  const listeners = new Map<string, Set<Listener>>();
  return {
    listeners,
    addEventListener: (type: string, fn: Listener) => {
      const set = listeners.get(type) ?? new Set();
      set.add(fn);
      listeners.set(type, set);
    },
    removeEventListener: (type: string, fn: Listener) => {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent: (event: Event) => {
      listeners.get(event.type)?.forEach((fn) => fn(event as never));
      return true;
    },
    matchMedia: () => ({ matches: false }),
  };
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  // Личные записи требуют сессию участника.
  localStorage.setItem('anhub.session', '{"sessionToken":"tok"}');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('player settings', () => {
  it('defaults: Anime4K off, rate 1, auto-next on (прежнее поведение)', () => {
    expect(loadPlayerSettings()).toEqual(DEFAULT_PLAYER_SETTINGS);
    expect(parsePlayerSettings(null)).toEqual({ anime4kDefault: false, defaultRate: 1, autoSkip: false, autoNextEpisode: true, preferredVoice: null });
  });

  it('rates match the player menu rates', () => {
    expect([...PLAYBACK_RATES]).toEqual([0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]);
    expect(isPlaybackRate(1.25)).toBe(true);
    expect(isPlaybackRate(1.1)).toBe(false);
    expect(isPlaybackRate('1.25')).toBe(false);
    expect(formatRate(1)).toBe('1×');
    expect(formatRate(1.25)).toBe('1,25×');
  });

  it('saves partial updates and keeps other fields', () => {
    expect(savePlayerSettings({ anime4kDefault: true }))
      .toEqual({ anime4kDefault: true, defaultRate: 1, autoSkip: false, autoNextEpisode: true, preferredVoice: null });
    expect(savePlayerSettings({ defaultRate: 1.5 }))
      .toEqual({ anime4kDefault: true, defaultRate: 1.5, autoSkip: false, autoNextEpisode: true, preferredVoice: null });
    expect(savePlayerSettings({ autoSkip: true }))
      .toEqual({ anime4kDefault: true, defaultRate: 1.5, autoSkip: true, autoNextEpisode: true, preferredVoice: null });
    expect(loadPlayerSettings()).toEqual({ anime4kDefault: true, defaultRate: 1.5, autoSkip: true, autoNextEpisode: true, preferredVoice: null });
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}'))
      .toEqual({ anime4kDefault: true, defaultRate: 1.5, autoSkip: true, autoNextEpisode: true, preferredVoice: null });
  });

  it('invalid patch values are ignored, broken storage falls back per field', () => {
    savePlayerSettings({ anime4kDefault: true, defaultRate: 2, autoSkip: false, autoNextEpisode: true, preferredVoice: null });
    expect(savePlayerSettings({ defaultRate: 3 as never }))
      .toEqual({ anime4kDefault: true, defaultRate: 2, autoSkip: false, autoNextEpisode: true, preferredVoice: null });
    expect(parsePlayerSettings('{broken')).toEqual(DEFAULT_PLAYER_SETTINGS);
    expect(parsePlayerSettings(JSON.stringify({ anime4kDefault: 'yes', defaultRate: 0.75 })))
      .toEqual({ anime4kDefault: false, defaultRate: 0.75, autoSkip: false, autoNextEpisode: true, preferredVoice: null });
    expect(parsePlayerSettings(JSON.stringify({ anime4kDefault: true, defaultRate: 9 })))
      .toEqual({ anime4kDefault: true, defaultRate: 1, autoSkip: false, autoNextEpisode: true, preferredVoice: null });
  });

  it('autoNextEpisode: false переживает перезагрузку, мусор откатывается к true', () => {
    expect(savePlayerSettings({ autoNextEpisode: false }).autoNextEpisode).toBe(false);
    expect(loadPlayerSettings().autoNextEpisode).toBe(false);
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}').autoNextEpisode).toBe(false);
    // Частичное обновление другого поля выключенный автопереход не воскрешает.
    expect(savePlayerSettings({ autoSkip: true }).autoNextEpisode).toBe(false);
    expect(parsePlayerSettings(JSON.stringify({ autoNextEpisode: 'no' })).autoNextEpisode)
      .toBe(true);
    expect(parsePlayerSettings(JSON.stringify({ autoNextEpisode: false })).autoNextEpisode)
      .toBe(false);
    expect(savePlayerSettings({ autoNextEpisode: 'no' as never }).autoNextEpisode).toBe(false);
  });

  it('save dispatches the settings event', () => {
    const win = fakeWindow();
    vi.stubGlobal('window', win);
    const seen: string[] = [];
    win.addEventListener(SETTINGS_EVENT, () => seen.push(SETTINGS_EVENT));
    savePlayerSettings({ defaultRate: 0.5 });
    expect(seen).toEqual([SETTINGS_EVENT]);
  });
});

describe('theme sync between header and profile', () => {
  it('setThemeChoice writes anhub-theme, applies and notifies subscribers', () => {
    const win = fakeWindow();
    const toggle = vi.fn();
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', {
      documentElement: { classList: { toggle }, style: {} },
    });
    const seen: string[] = [];
    const unsubscribe = subscribeThemeChoice((choice) => seen.push(choice));

    setThemeChoice('dark');
    expect(localStorage.getItem(THEME_KEY)).toBe('dark');
    expect(toggle).toHaveBeenCalledWith('dark', true);
    expect(seen).toEqual(['dark']);

    // Соседняя вкладка: storage по тому же ключу перечитывает выбор.
    localStorage.setItem(THEME_KEY, 'light');
    win.listeners.get('storage')?.forEach(
      (fn) => fn({ key: THEME_KEY } as never),
    );
    expect(seen).toEqual(['dark', 'light']);

    // Чужие ключи не будят подписчиков.
    win.listeners.get('storage')?.forEach(
      (fn) => fn({ key: 'anhub.session' } as never),
    );
    expect(seen).toEqual(['dark', 'light']);

    unsubscribe();
    setThemeChoice('system');
    expect(seen).toEqual(['dark', 'light']);
    expect(win.listeners.get(THEME_EVENT)?.size ?? 0).toBe(0);
  });
});
