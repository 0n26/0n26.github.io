import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SCHEMA_VERSIONS, STORAGE_KEYS, unknownRecordFields,
} from '../src/app/schemas';
import { savePlayerSettings } from '../src/app/settings';
import { positionKey, saveWatchPosition } from '../src/app/positions';
import { saveSession } from '../src/app/api';
import { normalizePointer } from '../src/app/pwa-core';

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

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  // Личные записи требуют сессию участника.
  localStorage.setItem('anhub.session', '{"sessionToken":"tok"}');
  vi.stubGlobal('sessionStorage', memoryStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('центральный реестр схем', () => {
  it('покрывает все локальные хранилища приложения', () => {
    expect(Object.keys(SCHEMA_VERSIONS).sort()).toEqual([
      'adminBadges', 'aniskip', 'catalog', 'communityDrafts', 'install', 'pointer',
      'policyObservation', 'positions', 'returnTo', 'session', 'settings',
      'tabLock', 'theme', 'updateEvents', 'updatePrompt',
    ]);
    expect(STORAGE_KEYS.session).toBe('anhub.session');
    expect(STORAGE_KEYS.tabLock).toBe('anhub.pwa.lock');
  });

  it('unknownRecordFields оставляет только неизвестные поля', () => {
    expect(unknownRecordFields('{"a":1,"future":{"x":2}}', ['a']))
      .toEqual({ future: { x: 2 } });
    expect(unknownRecordFields('not json', ['a'])).toEqual({});
    expect(unknownRecordFields(null, ['a'])).toEqual({});
  });
});

describe('downgrade не затирает данные новой версии', () => {
  it('настройки сохраняют неизвестные поля при перезаписи', () => {
    localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify({
      autoSkip: false, futureSetting: 'keep-me',
    }));
    savePlayerSettings({ autoSkip: true });
    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.settings)!))
      .toMatchObject({ autoSkip: true, futureSetting: 'keep-me' });
  });

  it('downgrade сохраняет autoNextEpisode: старая версия поле не знает', () => {
    // Старая версия знает только три поля: autoNextEpisode для неё
    // неизвестное и при перезаписи настроек сохраняется как есть.
    const raw = JSON.stringify({ autoSkip: false, autoNextEpisode: false });
    expect(unknownRecordFields(raw, ['anime4kDefault', 'defaultRate', 'autoSkip']))
      .toEqual({ autoNextEpisode: false });
    // Новая версия при частичном обновлении значение тоже не теряет.
    localStorage.setItem(STORAGE_KEYS.settings, raw);
    savePlayerSettings({ autoSkip: true });
    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.settings)!))
      .toMatchObject({ autoSkip: true, autoNextEpisode: false });
  });

  it('позиция сохраняет неизвестные поля при перезаписи', () => {
    localStorage.setItem(positionKey(52991), JSON.stringify({
      shikimoriId: 52991, episode: 1, seconds: 30, futureField: [1, 2],
    }));
    saveWatchPosition({
      shikimoriId: 52991, voiceId: 'v1', episode: 2, seconds: 120,
      duration: 1440, title: 'Фрирен', posterUrl: null,
    });
    expect(JSON.parse(localStorage.getItem(positionKey(52991))!))
      .toMatchObject({ episode: 2, seconds: 120, futureField: [1, 2] });
  });

  it('сессия сохраняет неизвестные поля при перезаписи', () => {
    localStorage.setItem(STORAGE_KEYS.session, JSON.stringify({
      sessionToken: 'old', user: { id: 'u1' }, futureField: true,
    }));
    saveSession({
      sessionToken: 'new',
      user: { id: 'u1', username: 'member', avatarUrl: null, role: 'member' },
    });
    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.session)!))
      .toMatchObject({ sessionToken: 'new', futureField: true });
  });

  it('указатель поколений сохраняет неизвестные поля', () => {
    const pointer = normalizePointer({
      active: 'build-1', futurePointerField: { nested: true },
    }) as unknown as Record<string, unknown>;
    expect(pointer.active).toBe('build-1');
    expect(pointer.futurePointerField).toEqual({ nested: true });
  });
});
