import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, SESSION_KEY, getSession, resetMeCache, saveSession } from '../src/app/api';
import {
  buildTelegramWidgetUrl, fetchTelegramConfig, fetchTelegramStatus, linkTelegram,
  loginWithTelegram, parseTelegramWidgetMessage, telegramErrorMessage, unlinkTelegram,
} from '../src/app/telegram';

const user = { id: 'u1', username: 'nikita', avatarUrl: null, role: 'admin' as const };
const widgetUser = { id: 42, first_name: 'Nikita', username: 'pyw0w', auth_date: 1, hash: 'abc' };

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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('sessionStorage', memoryStorage());
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  resetMeCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('telegram client', () => {
  it('config normalizes bot username and configured flag', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ configured: true, botUsername: '@miaaaa_bot' }));
    await expect(fetchTelegramConfig()).resolves.toEqual({
      configured: true,
      botUsername: 'miaaaa_bot',
    });
    expect(fetchMock.mock.calls[0][0]).toContain('/api/auth/telegram/config');
  });

  it('status and link send Bearer and normalize account', async () => {
    saveSession({ sessionToken: 'tok-1', user });
    fetchMock.mockResolvedValueOnce(jsonResponse({
      configured: true,
      botUsername: 'miaaaa_bot',
      linked: false,
      telegram: null,
    }));
    await expect(fetchTelegramStatus()).resolves.toMatchObject({ linked: false, telegram: null });

    fetchMock.mockResolvedValueOnce(jsonResponse({
      configured: true,
      botUsername: 'miaaaa_bot',
      linked: true,
      telegram: { id: '42', username: 'pyw0w', firstName: 'Nikita', photoUrl: null, linkedAt: '2026-12-27' },
    }));
    await expect(linkTelegram(widgetUser)).resolves.toMatchObject({
      linked: true,
      telegram: { id: '42', username: 'pyw0w' },
    });
    expect(fetchMock.mock.calls[1][1].headers.authorization).toBe('Bearer tok-1');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ telegram: widgetUser });
  });

  it('login saves existing session shape and validates returnTo', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      sessionToken: 'tok-2',
      user,
      returnTo: '//evil.example',
    }));
    const result = await loginWithTelegram(widgetUser, '/profile');
    expect(result.returnTo).toBe('/');
    expect(getSession()).toEqual({ sessionToken: 'tok-2', user });
    expect(JSON.parse(localStorage.getItem(SESSION_KEY)!)).toEqual({ sessionToken: 'tok-2', user });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      telegram: widgetUser,
      returnTo: '/profile',
    });
  });

  it('unlink uses DELETE with Bearer', async () => {
    saveSession({ sessionToken: 'tok-1', user });
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    await unlinkTelegram();
    expect(fetchMock.mock.calls[0][1].method).toBe('DELETE');
    expect(fetchMock.mock.calls[0][1].headers.authorization).toBe('Bearer tok-1');
  });

  it('errors explain closed registration and conflicts without raw backend text', () => {
    expect(telegramErrorMessage(new ApiError('telegram_not_linked', 'raw', 403)))
      .toContain('Регистрация — только по приглашению');
    expect(telegramErrorMessage(new ApiError('telegram_already_linked', 'raw', 409)))
      .toContain('другому профилю');
    expect(telegramErrorMessage(new ApiError('telegram_auth_replayed', 'raw', 401)))
      .toContain('устарело');
    expect(telegramErrorMessage(new ApiError('telegram_not_configured', 'raw', 503)))
      .toContain('ещё не подключён');
  });
});

describe('telegram widget frame', () => {
  it('builds oauth iframe url without loader script', () => {
    const url = new URL(buildTelegramWidgetUrl(
      '@miaaaa_bot',
      'https://beta.0n26.pages.dev',
      'https://beta.0n26.pages.dev/login?returnTo=%2Fprofile',
    ));
    expect(url.origin).toBe('https://oauth.telegram.org');
    expect(url.pathname).toBe('/embed/miaaaa_bot');
    expect(url.searchParams.get('origin')).toBe('https://beta.0n26.pages.dev');
    expect(url.searchParams.get('return_to'))
      .toBe('https://beta.0n26.pages.dev/login?returnTo=%2Fprofile');
    expect(url.searchParams.get('size')).toBe('large');
    expect(url.searchParams.get('radius')).toBe('12');
  });

  it('parses auth_user payload and drops unknown fields', () => {
    expect(parseTelegramWidgetMessage(JSON.stringify({
      event: 'auth_user',
      auth_data: { ...widgetUser, extra: 'drop-me' },
    }))).toEqual({ event: 'auth_user', init: false, authData: widgetUser });
  });

  it('rejects malformed messages and incomplete auth payloads', () => {
    expect(parseTelegramWidgetMessage('not-json')).toBeNull();
    expect(parseTelegramWidgetMessage('{"width":238}')).toBeNull();
    expect(parseTelegramWidgetMessage(JSON.stringify({
      event: 'auth_user',
      auth_data: { id: 42, auth_date: 1 },
    }))?.authData).toBeUndefined();
    expect(parseTelegramWidgetMessage(JSON.stringify({
      event: 'resize', width: '238', height: 40,
    }))).toMatchObject({ event: 'resize', width: undefined, height: 40 });
  });
});
