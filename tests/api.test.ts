import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError, SESSION_KEY, apiRequest, clearSession, friendlyError,
  gatewayUrl, getSession, handleDiscordCallback, handleShikimoriCallback,
  logout, me, resetMeCache, saveSession, startDiscord, startShikimori, unlinkShikimori, validateReturnTo,
} from '../src/app/api';
import {
  createInvite, deleteInvite, listInvites, listInvitesPage,
} from '../src/app/invites';

const user = { id: 'u1', username: 'nikita', avatarUrl: null, role: 'admin' as const };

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

describe('validateReturnTo', () => {
  it('accepts clean relative paths', () => {
    expect(validateReturnTo('/')).toBe('/');
    expect(validateReturnTo('/profile')).toBe('/profile');
    expect(validateReturnTo('/schedule?day=1')).toBe('/schedule?day=1');
    expect(validateReturnTo('/about/')).toBe('/about');
  });

  it('rejects open redirects and garbage', () => {
    for (const bad of [
      'https://evil.example/phish',
      '//evil.example/phish',
      '/\\evil.example',
      '\\\\evil.example',
      'javascript:alert(1)',
      'profile',
      '',
      '   ',
      '/profile with space',
      '/%2fevil.example',
      '/%5cevil.example',
      '/a/..//external.invalid',
      '/%2e%2e//external.invalid',
      '/profile\nSet-Cookie: x',
      null,
      undefined,
      42,
      {},
    ]) {
      expect(validateReturnTo(bad)).toBe('/');
    }
  });

  it('rejects auth pages to avoid loops and drops hash', () => {
    expect(validateReturnTo('/login')).toBe('/');
    expect(validateReturnTo('/register?returnTo=/profile')).toBe('/');
    expect(validateReturnTo('/auth/callback?code=x')).toBe('/');
    expect(validateReturnTo('/auth/shikimori/callback')).toBe('/');
    expect(validateReturnTo('/profile#section')).toBe('/profile');
  });
});

describe('gateway client', () => {
  it('defaults to the public gateway URL', () => {
    expect(gatewayUrl()).toBe('https://anhub-gateway.0n26.workers.dev');
  });

  it('startDiscord posts validated returnTo and invite code', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ authorizeUrl: 'https://discord.example/oauth' }));
    await expect(startDiscord('/profile', ' AN HUB\n-1 ')).resolves.toBe('https://discord.example/oauth');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://anhub-gateway.0n26.workers.dev/api/auth/discord/start');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ returnTo: '/profile', inviteCode: 'ANHUB-1' });
  });

  it('startDiscord sanitizes returnTo and omits empty invite code', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ authorizeUrl: 'https://discord.example/oauth' }));
    await startDiscord('//evil.example', '  ');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ returnTo: '/' });
  });

  it('friendlyError не показывает сырое сообщение backend', () => {
    const error = new ApiError('internal', 'D1 exploded at secret-table', 500);
    expect(friendlyError(error)).toBe('Что-то пошло не так. Попробуйте ещё раз.');
    expect(friendlyError(new ApiError('invite_invalid', 'raw', 400)))
      .toContain('Приглашение недействительно');
    expect(friendlyError(new ApiError('timeout', 'raw', 0)))
      .toContain('не ответил вовремя');
  });

  it('oauth_not_configured is shown honestly', async () => {
    fetchMock.mockResolvedValue(jsonResponse(
      { error: { code: 'oauth_not_configured', message: 'not configured' } }, 503,
    ));
    const error = await startDiscord('/').catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('oauth_not_configured');
    expect(friendlyError(error)).toBe(
      'Вход через Discord скоро подключим, приложение AnHub ещё не создано',
    );
    expect(friendlyError(error, 'shikimori')).toContain('Shikimori');
  });

  it('handleDiscordCallback saves session to localStorage and validates returnTo', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      sessionToken: 'tok-1', user, returnTo: '//evil.example',
    }));
    const result = await handleDiscordCallback('code1', 'state1');
    expect(result.returnTo).toBe('/');
    expect(result.user).toEqual(user);
    expect(JSON.parse(localStorage.getItem(SESSION_KEY)!)).toEqual({ sessionToken: 'tok-1', user });
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    expect(getSession()?.sessionToken).toBe('tok-1');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ code: 'code1', state: 'state1' });
  });

  it('me sends Bearer, refreshes stored user, 401 clears session', async () => {
    saveSession({ sessionToken: 'tok-1', user });
    fetchMock.mockResolvedValueOnce(jsonResponse({ user: { ...user, username: 'renamed' } }));
    await expect(me()).resolves.toMatchObject({ username: 'renamed' });
    expect(fetchMock.mock.calls[0][1].headers.authorization).toBe('Bearer tok-1');
    expect(getSession()?.user.username).toBe('renamed');
    // Оболочка и админка спрашивают me() одновременно и по разделам:
    // повторные вызовы в окне кэша сеть не трогают.
    await expect(Promise.all([me(), me(), me()])).resolves.toHaveLength(3);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    resetMeCache();

    fetchMock.mockResolvedValueOnce(jsonResponse(
      { error: { code: 'unauthorized', message: 'expired' } }, 401,
    ));
    await expect(me()).resolves.toBeNull();
    expect(getSession()).toBeNull();
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it('late me from a previous session never overwrites the new account', async () => {
    const next = { ...user, id: 'u2', username: 'second', role: 'member' as const };
    saveSession({ sessionToken: 'tok-1', user });
    let respond!: (response: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { respond = resolve; }));
    const pending = me();
    saveSession({ sessionToken: 'tok-2', user: next });
    respond(jsonResponse({ user }));
    await expect(pending).resolves.toEqual(next);
    expect(getSession()).toEqual({ sessionToken: 'tok-2', user: next });
  });

  it('late 401 from previous session never signs out the next account', async () => {
    const next = { ...user, id: 'u2', username: 'second' };
    saveSession({ sessionToken: 'tok-1', user });
    let respond!: (response: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { respond = resolve; }));
    const pending = apiRequest('/api/test', { auth: true });
    saveSession({ sessionToken: 'tok-2', user: next });
    localStorage.setItem('anhub.watch.2', 'new account');
    respond(jsonResponse({ error: { code: 'unauthorized' } }, 401));
    await expect(pending).rejects.toMatchObject({ code: 'session_changed' });
    expect(getSession()?.user).toEqual(next);
    expect(localStorage.getItem('anhub.watch.2')).toBe('new account');
  });

  it('account switch clears local viewing data and unknown account fields', () => {
    saveSession({ sessionToken: 'tok-1', user });
    localStorage.setItem(SESSION_KEY, JSON.stringify({ sessionToken: 'tok-1', user, futurePrivate: true }));
    localStorage.setItem('anhub.watch.1', 'old account');
    localStorage.setItem('anhub.settings', 'old preference');
    localStorage.setItem('unrelated', 'keep');
    saveSession({ sessionToken: 'same-owner-refresh', user });
    expect(localStorage.getItem('anhub.watch.1')).toBe('old account');
    saveSession({ sessionToken: 'tok-2', user: { ...user, id: 'u2' } });
    expect(localStorage.getItem('anhub.watch.1')).toBeNull();
    expect(localStorage.getItem('anhub.settings')).toBeNull();
    expect(localStorage.getItem('unrelated')).toBe('keep');
    expect(JSON.parse(localStorage.getItem(SESSION_KEY)!)).not.toHaveProperty('futurePrivate');
  });

  it('logout clears immediately and a late response cannot clear new login', async () => {
    saveSession({ sessionToken: 'tok-1', user });
    let respond!: (response: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { respond = resolve; }));
    const pending = logout();
    expect(getSession()).toBeNull();
    expect(fetchMock.mock.calls[0][1].headers.authorization).toBe('Bearer tok-1');
    const next = { ...user, id: 'u2' };
    saveSession({ sessionToken: 'tok-2', user: next });
    localStorage.setItem('anhub.watch.2', 'new account');
    respond(jsonResponse({ error: { code: 'unauthorized' } }, 401));
    await pending;
    expect(getSession()).toEqual({ sessionToken: 'tok-2', user: next });
    expect(localStorage.getItem('anhub.watch.2')).toBe('new account');
  });

  it('rejects invalid JSON success and permits HTTP 204', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html>bad</html>', { status: 200 }));
    await expect(apiRequest('/api/test')).rejects.toMatchObject({ code: 'invalid_response' });
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(apiRequest('/api/test')).resolves.toBeNull();
  });

  it('timeout covers response body reading, not only headers', async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementationOnce(async (_url, init) => new Response(new ReadableStream({
        start(controller) { init.signal.addEventListener('abort', () => controller.error(new Error('aborted'))); },
      })));
      const pending = apiRequest('/api/test', { timeoutMs: 100 });
      const checked = expect(pending).rejects.toMatchObject({ code: 'timeout' });
      await vi.advanceTimersByTimeAsync(200);
      await checked;
    } finally { vi.useRealTimers(); }
  });

  it('me without session does not call fetch', async () => {
    await expect(me()).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('logout posts with Bearer and always clears local session', async () => {
    saveSession({ sessionToken: 'tok-1', user });
    fetchMock.mockRejectedValue(new Error('offline'));
    await expect(logout()).resolves.toBeUndefined();
    expect(getSession()).toBeNull();
    expect(fetchMock.mock.calls[0][0]).toContain('/api/auth/logout');
    expect(fetchMock.mock.calls[0][1].headers.authorization).toBe('Bearer tok-1');
  });

  it('invites: list, create, delete with Bearer', async () => {
    saveSession({ sessionToken: 'tok-1', user });
    const invite = { id: 'i1', code: 'ANHUB-XXXX', expiresAt: '2026-12-26T00:00:00Z' };
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ invites: [invite] }))
      .mockResolvedValueOnce(jsonResponse({
        invites: [invite], total: 140, truncated: true,
      }))
      .mockResolvedValueOnce(jsonResponse({ invite }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));
    await expect(listInvites()).resolves.toEqual([invite]);
    await expect(listInvitesPage()).resolves.toEqual({
      invites: [invite], total: 140, truncated: true,
    });
    await expect(createInvite()).resolves.toEqual(invite);
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({ role: 'member' });
    await deleteInvite('i 1');
    expect(fetchMock.mock.calls[3][0]).toContain('/api/invites/i%201');
    expect(fetchMock.mock.calls[3][1].method).toBe('DELETE');
    for (const call of fetchMock.mock.calls) {
      expect(call[1].headers.authorization).toBe('Bearer tok-1');
    }
  });

  it('shikimori: start, callback updates session user, unlink', async () => {
    saveSession({ sessionToken: 'tok-1', user });
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ authorizeUrl: 'https://shikimori.example/oauth' }))
      .mockResolvedValueOnce(jsonResponse({ shikimori: { id: 's1', username: 'shiki' } }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));
    await expect(startShikimori('/profile')).resolves.toBe('https://shikimori.example/oauth');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ returnTo: '/profile' });

    const result = await handleShikimoriCallback('c', 's');
    expect(result).toEqual({ shikimori: { id: 's1', username: 'shiki' }, returnTo: '/profile' });
    expect(getSession()?.user.shikimori?.username).toBe('shiki');

    await unlinkShikimori();
    expect(fetchMock.mock.calls[2][1].method).toBe('DELETE');
    expect(getSession()?.user.shikimori).toBeNull();
  });

  it('network failure becomes a friendly network_error', async () => {
    fetchMock.mockRejectedValue(new TypeError('failed to fetch'));
    const error = await startDiscord('/').catch((e) => e);
    expect(error.code).toBe('network_error');
    expect(friendlyError(error)).toContain('Не удалось связаться');
  });

  it('clearSession removes the key', () => {
    saveSession({ sessionToken: 'tok-1', user });
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ sessionToken: 'old', user }));
    clearSession();
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    expect(getSession()).toBeNull();
  });

  it('session survives closing the tab and the browser (new sessionStorage)', () => {
    saveSession({ sessionToken: 'tok-1', user });
    // Закрытие вкладки/браузера: sessionStorage новой вкладки пуст,
    // localStorage того же origin сохраняется.
    vi.stubGlobal('sessionStorage', memoryStorage());
    expect(getSession()).toEqual({ sessionToken: 'tok-1', user });
  });

  it('migrates a pre-fix session from sessionStorage to localStorage', () => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ sessionToken: 'tok-old', user }));
    expect(getSession()).toEqual({ sessionToken: 'tok-old', user });
    expect(JSON.parse(localStorage.getItem(SESSION_KEY)!)).toEqual({ sessionToken: 'tok-old', user });
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    // После миграции закрытие вкладки сессию уже не теряет.
    vi.stubGlobal('sessionStorage', memoryStorage());
    expect(getSession()?.sessionToken).toBe('tok-old');
  });
});
