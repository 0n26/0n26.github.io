const gatewayOrigin = 'https://gateway.pyw0w.workers.dev';
const callbackPath = '/auth/callback';
const callbackUrl = `https://0n26.github.io${callbackPath}`;
const tokenKey = '0n26:session';
const verifierKey = '0n26:login-verifier';
const attemptKey = '0n26:login-attempt';

export type SessionState = 'signed-in' | 'guest' | 'denied' | 'invalid' | 'unavailable';

function gatewayFetch(path: string, init: RequestInit) {
  const url = new URL(path, gatewayOrigin);
  if (url.origin !== gatewayOrigin) throw new Error('Gateway: invalid URL');
  return fetch(url.href, { ...init, cache: 'no-store', credentials: 'omit', redirect: 'error' });
}

function postAuth(path: string, body: object) {
  return gatewayFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: timeout(),
  });
}

type AccountAction = 'discord-start' | 'discord-complete' | 'connections' | 'link-start' | 'link-complete' | 'unlink'
  | 'invite-list' | 'invite-create' | 'invite-revoke';

function postAccount(action: AccountAction, body: Record<string, string>, signal: AbortSignal) {
  const token = sessionStorage.getItem(tokenKey);
  return gatewayFetch(`/auth/account/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(isBearer(token) ? bearer(token) : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.any([signal, timeout()]),
  });
}

export async function accountRequest(action: AccountAction, body: Record<string, string> = {}, signal = timeout()): Promise<unknown> {
  const response = await postAccount(action, body, signal);
  if (!response.ok) {
    if (response.status === 429) throw new Error(action === 'invite-create'
      ? 'Лимит приглашений достигнут. Отзовите неиспользованное приглашение или попробуйте позже.'
      : 'Слишком много попыток. Попробуйте позже.');
    if (response.status === 409) throw new Error(action === 'invite-revoke'
      ? 'Приглашение больше не действует. Обновите список.'
      : 'Этот аккаунт уже привязан.');
    if (response.status === 403) throw new Error('Действие недоступно для этого аккаунта или приглашения.');
    if (response.status === 400 || response.status === 401) throw new Error('Не удалось подтвердить запрос. Проверьте приглашение или войдите заново.');
    throw new Error('Сервис аккаунтов недоступен. Попробуйте позже.');
  }
  return response.json();
}

function isCredential(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

function isReturnPath(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 2048 && /^\/#\/[^\u0000-\u0020\u007f\\]*$/u.test(value);
}

function isBearer(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._~+/-]+=*$/.test(value);
}

function bearer(token: string) {
  return { Authorization: `Bearer ${token}` };
}

function timeout() {
  return AbortSignal.timeout(10_000);
}

function hex(bytes: Uint8Array) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function beginLogin(intent: 'legacy' | 'link' | 'login' | 'register' | 'upgrade' = 'legacy', registration?: { invite: string; nickname: string }) {
  const verifier = hex(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const hashPath = `/${location.hash}`;
  const link = intent === 'link';
  const upgrade = intent === 'upgrade';
  const discord = intent !== 'legacy' && !link;
  const returnTo = link || upgrade ? '/#/profile'
    : intent === 'register' ? '/#/'
      : isReturnPath(hashPath) ? hashPath : '/#/';
  const data = (discord ? await accountRequest('discord-start', { ...registration, mode: intent, returnTo, challenge })
    : link ? await accountRequest('link-start', { challenge })
      : await postAuth('/auth/start', { returnTo, challenge }).then(async response => {
        if (!response.ok) throw new Error('Не удалось начать вход через Shikimori.');
        return response.json();
      })) as { url?: unknown; state?: unknown } | null;
  if (typeof data?.url !== 'string') throw new Error('Invalid authorization URL');
  const url = new URL(data.url);
  const [state, ...extraStates] = url.searchParams.getAll('state');
  const [redirect, ...extraRedirects] = url.searchParams.getAll('redirect_uri');
  const provider = discord ? 'https://discord.com/oauth2/authorize' : 'https://shikimori.io/oauth/authorize';
  if (`${url.origin}${url.pathname}` !== provider || url.username || url.password
    || redirect !== callbackUrl || extraRedirects.length || !isCredential(state) || extraStates.length
    || (discord && data.state !== state)) {
    throw new Error('Invalid authorization URL');
  }
  sessionStorage.setItem(attemptKey, JSON.stringify({ state, verifier, returnTo,
    ...(link && { link: true }), ...(discord && { discord: true }), ...(upgrade && { upgrade: true }) }));
  location.assign(url.href);
}

function consumeAttempt() {
  const saved = sessionStorage.getItem(attemptKey);
  sessionStorage.removeItem(attemptKey);
  if (!saved) return null;
  try {
    const attempt = JSON.parse(saved);
    if (isCredential(attempt?.state) && isCredential(attempt.verifier) && isReturnPath(attempt.returnTo)) {
      return { state: attempt.state, verifier: attempt.verifier, returnTo: attempt.returnTo,
        link: attempt.link === true, discord: attempt.discord === true, upgrade: attempt.upgrade === true };
    }
  } catch {
    // An unreadable attempt cannot authenticate this tab.
  }
  return null;
}

async function completeCallback(url: URL): Promise<SessionState> {
  history.replaceState(history.state, '', '/');
  const attempt = consumeAttempt();
  if (!attempt) return 'invalid';
  const [state, ...extraStates] = url.searchParams.getAll('state');
  const [code, ...extraCodes] = url.searchParams.getAll('code');
  const [error, ...extraErrors] = url.searchParams.getAll('error');
  const issuers = url.searchParams.getAll('iss');
  const validIssuer = attempt.discord ? issuers.length === 1 && issuers[0] === 'https://discord.com' : issuers.length === 0;
  const valid = validIssuer && state === attempt.state && !extraStates.length && !!code && code.length <= 2048
    && !extraCodes.length && error === undefined;

  if (attempt.link || attempt.upgrade) {
    const token = sessionStorage.getItem(tokenKey);
    if (!isBearer(token)) return 'guest';
    try {
      if (valid) {
        const fields = { code, state, verifier: attempt.verifier };
        if (attempt.upgrade) {
          const data = await accountRequest('discord-complete', fields) as { token?: unknown; returnTo?: unknown } | null;
          if (isBearer(data?.token) && data.returnTo === attempt.returnTo) {
            history.replaceState(history.state, '', attempt.returnTo);
            return await verifySession(data.token);
          }
        } else {
          await accountRequest('link-complete', fields);
          history.replaceState(history.state, '', attempt.returnTo);
          return await verifySession(token);
        }
      }
    } catch {
      // Failing to change an integration must not sign the user out.
    }
    history.replaceState(history.state, '', `/#/profile?connection=${attempt.upgrade ? 'discord-failed' : 'failed'}`);
    return verifySession(token);
  }

  sessionStorage.removeItem(tokenKey);
  history.replaceState(history.state, '', attempt.returnTo);
  if (!valid) {
    return validIssuer && state === attempt.state && !extraStates.length && !extraErrors.length
      && error === 'access_denied' && code === undefined ? 'denied' : 'invalid';
  }
  const fields = { code, state, verifier: attempt.verifier };
  const response = attempt.discord ? await postAccount('discord-complete', fields, timeout())
    : await postAuth('/auth/complete', fields);
  if (response.status === 400 || response.status === 401) return 'invalid';
  if (response.status === 403 || response.status === 409) return 'denied';
  if (!response.ok) return 'unavailable';
  const data = await response.json();
  if (!isBearer(data?.token) || data.returnTo !== attempt.returnTo) return 'unavailable';
  return verifySession(data.token);
}

async function verifySession(token: string): Promise<SessionState> {
  const session = await gatewayFetch('/api/session', { headers: bearer(token), signal: timeout() });
  if (session.status === 401 || session.status === 403) return 'guest';
  if (!session.ok) return 'unavailable';
  const profile = await session.json();
  if (!Number.isSafeInteger(profile?.id) || profile.id < 1 || typeof profile.nickname !== 'string'
    || (profile.avatar !== null && typeof profile.avatar !== 'string') || typeof profile.tester !== 'boolean') {
    return 'unavailable';
  }
  sessionStorage.setItem(tokenKey, token);
  return 'signed-in';
}

export async function restoreSession(): Promise<SessionState> {
  try {
    const url = new URL(location.href);
    if (url.pathname === callbackPath || url.pathname === `${callbackPath}/`) return await completeCallback(url);

    const codes = url.searchParams.getAll('login_code');
    const errors = url.searchParams.getAll('login_error');
    let token: unknown;
    if (codes.length || errors.length) {
      url.searchParams.delete('login_code');
      url.searchParams.delete('login_error');
      history.replaceState(history.state, '', url);

      sessionStorage.removeItem(tokenKey);
      const verifier = sessionStorage.getItem(verifierKey);
      sessionStorage.removeItem(verifierKey);
      if (!codes.length && errors.length === 1) {
        if (errors[0] === 'denied' || errors[0] === 'unavailable') return errors[0];
        return 'invalid';
      }
      if (codes.length !== 1 || !codes[0] || errors.length || !isCredential(verifier)) {
        return 'invalid';
      }
      const exchange = await postAuth('/auth/exchange', { code: codes[0], verifier });
      if (exchange.status === 400 || exchange.status === 401) return 'invalid';
      if (!exchange.ok) return 'unavailable';
      const data = await exchange.json();
      token = data?.token;
      if (!isBearer(token)) return 'unavailable';
    } else {
      token = sessionStorage.getItem(tokenKey);
      // A reload during validation must not reuse an unverified token.
      sessionStorage.removeItem(tokenKey);
    }
    return isBearer(token) ? await verifySession(token) : 'guest';
  } catch {
    return 'unavailable';
  }
}

export async function logout() {
  const token = sessionStorage.getItem(tokenKey);
  sessionStorage.removeItem(tokenKey);
  sessionStorage.removeItem(verifierKey);
  sessionStorage.removeItem(attemptKey);
  if (!isBearer(token)) return;
  const response = await gatewayFetch('/auth/logout', { method: 'POST', headers: bearer(token), signal: timeout() });
  if (response.status !== 204 && response.status !== 401) throw new Error(`Gateway: HTTP ${response.status}`);
}

export function readApi<T>(path: string, signal: AbortSignal): Promise<T>;
export function readApi<T>(path: string, signal: AbortSignal, missing: null): Promise<T | null>;
export async function readApi<T>(path: string, signal: AbortSignal, missing?: null): Promise<T | null> {
  const token = sessionStorage.getItem(tokenKey);
  if (!isBearer(token)) throw new Error('Gateway: no session');
  const response = await gatewayFetch(path, { headers: bearer(token), signal });
  if (response.status === 401 && sessionStorage.getItem(tokenKey) === token) {
    sessionStorage.removeItem(tokenKey);
    window.location.reload();
  }
  if (response.status === 404 && missing === null) return null;
  if (!response.ok) throw new Error(`Gateway: HTTP ${response.status}`);
  return response.json();
}
