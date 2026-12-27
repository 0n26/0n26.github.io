// Клиент Gateway AnHub (этап 2). Контракт — публичный воркер anhub-gateway;
// адрес переопределяется при сборке через VITE_GATEWAY_URL.
// Сессия хранится в localStorage (ключ anhub.session): переживает закрытие
// вкладки и браузера в пределах серверного срока (30 дней, SESSION_TTL_MS
// на backend), чистится при выходе и при 401. Кук нет, токен — Bearer.

import { CLIENT_POLICY_EVENT, clientIdentityHeaders } from './client-identity';
import {
  STORAGE_KEYS, clearPersonalStorageKeys, sessionOwnerId, unknownRecordFields,
} from './schemas';

export const SESSION_KEY = STORAGE_KEYS.session;
export const SESSION_EVENT = 'anhub:session';
const SHIKIMORI_RETURN_KEY = STORAGE_KEYS.returnTo;

const DEFAULT_GATEWAY_URL = 'https://anhub-gateway.0n26.workers.dev';

export function gatewayUrl(): string {
  const fromEnv = import.meta.env.VITE_GATEWAY_URL as string | undefined;
  return (fromEnv?.trim() || DEFAULT_GATEWAY_URL).replace(/\/+$/, '');
}

export interface ShikimoriAccount {
  id: string;
  username: string;
}

/** Роли AnHub: developer > admin > moderator > member. */
export type Role = 'developer' | 'admin' | 'moderator' | 'member';

export interface User {
  id: string;
  username: string;
  /** Отображаемое имя и статус-строка профиля (0N2-94); имя в UI — displayName || username. */
  displayName?: string | null;
  statusLine?: string | null;
  avatarUrl: string | null;
  role: Role;
  createdAt?: string | null;
  shikimori?: ShikimoriAccount | null;
}

export interface Invite {
  id: string;
  /**
   * Код отдаётся только в ответе POST /api/invites при создании.
   * В списках (GET /api/invites, /api/admin/people) кода нет.
   */
  code?: string | null;
  /** Роль, которую получит зарегистрировавшийся. */
  role?: Role;
  createdAt?: string | null;
  expiresAt: string;
  usedAt?: string | null;
  revokedAt?: string | null;
  createdBy?: string | { id?: string; username?: string } | null;
  status?: string | null;
}

export interface Session {
  sessionToken: string;
  user: User;
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  /** Вложенная политика из структурированного 426, если backend её прислал. */
  readonly clientPolicy: unknown;
  /** Проверенный сервером returnTo из ошибки invite_required. */
  readonly returnTo: string | null;

  constructor(
    code: string, message: string, status = 0,
    clientPolicy: unknown = null, returnTo: string | null = null,
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.clientPolicy = clientPolicy;
    this.returnTo = returnTo;
  }
}

/**
 * Честный текст по коду ошибки. Сырое сообщение backend участнику не
 * показываем: там могут быть служебные детали, а коды стабильны.
 */
export function friendlyError(error: unknown, provider: 'discord' | 'shikimori' = 'discord'): string {
  if (!(error instanceof ApiError)) return 'Что-то пошло не так. Попробуйте ещё раз.';
  const providerName = provider === 'shikimori' ? 'Shikimori' : 'Discord';
  switch (error.code) {
    case 'oauth_not_configured':
      return provider === 'shikimori'
        ? 'Привязку Shikimori скоро подключим, приложение AnHub ещё не создано'
        : 'Вход через Discord скоро подключим, приложение AnHub ещё не создано';
    case 'network_error':
      return 'Не удалось связаться с сервером AnHub. Проверьте соединение и попробуйте ещё раз.';
    case 'timeout':
      return 'Сервер AnHub не ответил вовремя. Проверьте соединение и попробуйте ещё раз.';
    case 'invite_required':
      return 'Аккаунта AnHub ещё нет: регистрация только по одноразовому приглашению.';
    case 'invite_invalid':
      return 'Приглашение недействительно, уже использовано или просрочено. Попросите новое у участника.';
    case 'state_invalid':
      return `Сессия входа через ${providerName} истекла. Начните ещё раз.`;
    case 'discord_auth_failed':
    case 'shikimori_auth_failed':
      return `${providerName} не подтвердил вход. Попробуйте ещё раз.`;
    case 'unauthorized':
      return 'Сессия закончилась. Войдите снова.';
    case 'forbidden':
      return 'Недостаточно прав для этого действия.';
    case 'rate_limited':
      return 'Слишком много попыток. Подождите минуту и попробуйте ещё раз.';
    case 'client_upgrade_required':
      return 'Нужно обновить AnHub, чтобы продолжить.';
    case 'source_error':
    case 'upstream_unavailable':
      return 'Сервис временно недоступен. Попробуйте ещё раз через минуту.';
    case 'not_found':
      return 'Не нашлось. Возможно, запись уже удалена.';
    case 'already_decided':
    case 'already_resolved':
      return 'Действие уже выполнено. Обновите список.';
    default:
      return 'Что-то пошло не так. Попробуйте ещё раз.';
  }
}

/** Код приглашения из вставки: пробелы и переносы не часть кода. */
export function normalizeInviteCode(value: string): string {
  return value.replace(/\s+/g, '');
}

// --- returnTo: только относительный чистый путь внутри AnHub ---

const AUTH_PATHS = new Set(['/login', '/register', '/auth/callback', '/auth/shikimori/callback']);

/**
 * Валидация returnTo против open redirect: принимаем только относительный
 * чистый путь вида /profile или /schedule?day=1. Абсолютные URL,
 * protocol-relative //evil, обратные слеши, закодированные разделители,
 * пробелы/управляющие символы и сами auth-страницы (петля) уходят на '/'.
 */
export function validateReturnTo(input: unknown): string {
  if (typeof input !== 'string') return '/';
  const value = input.trim();
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return '/';
  if (/[\s\\\u0000-\u001f\u007f]/.test(value)) return '/';
  // Закодированные разделители (%2f, %5c) и управляющие символы не пропускаем:
  // часть серверов/браузеров декодирует их раньше маршрутизации.
  if (/%(?:2f|5c|00|0a|0d|09)/i.test(value)) return '/';
  let url: URL;
  try {
    url = new URL(value, 'https://anhub.invalid');
  } catch {
    return '/';
  }
  if (url.origin !== 'https://anhub.invalid') return '/';
  const path = url.pathname.length > 1 && url.pathname.endsWith('/')
    ? url.pathname.slice(0, -1)
    : url.pathname;
  if (path.startsWith('//') || AUTH_PATHS.has(path)) return '/';
  return path + url.search;
}

// --- сессия в localStorage ---

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** Прежнее место сессии: только для миграции живой сессии из открытой вкладки. */
function legacyStorage(): Storage | null {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

function validUser(value: unknown): value is User {
  if (!value || typeof value !== 'object') return false;
  const user = value as Partial<User>;
  return typeof user.id === 'string' && Boolean(user.id)
    && typeof user.username === 'string' && Boolean(user.username)
    && ['developer', 'admin', 'moderator', 'member'].includes(user.role ?? '')
    && (user.avatarUrl === null || typeof user.avatarUrl === 'string');
}

function parseSession(raw: string | null): Session | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<Session>;
    if (typeof parsed.sessionToken === 'string' && parsed.sessionToken && validUser(parsed.user)) {
      return { sessionToken: parsed.sessionToken, user: parsed.user };
    }
  } catch {
    /* битая запись — считаем, что сессии нет */
  }
  return null;
}

function emitSessionChange(): void {
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(SESSION_EVENT));
  } catch {
    /* вне браузера (тесты) событие не нужно */
  }
}

export function getSession(): Session | null {
  const session = parseSession(storage()?.getItem(SESSION_KEY) ?? null);
  if (session) return session;
  // Миграция: сессия, созданная до перехода на localStorage, ещё лежит в
  // sessionStorage открытой вкладки — переносим, чтобы обновление не разлогинило.
  const legacy = parseSession(legacyStorage()?.getItem(SESSION_KEY) ?? null);
  if (!legacy) return null;
  storage()?.setItem(SESSION_KEY, JSON.stringify(legacy));
  legacyStorage()?.removeItem(SESSION_KEY);
  return legacy;
}

export function saveSession(session: Session): void {
  resetMeCache();
  const raw = storage()?.getItem(SESSION_KEY)
    ?? legacyStorage()?.getItem(SESSION_KEY) ?? null;
  // При смене владельца чистим личные данные до записи новой сессии.
  // Тот же участник при обновлении профиля или токена их сохраняет.
  const sameOwner = sessionOwnerId(raw) === session.user?.id;
  if (!sameOwner) {
    clearPersonalStorageKeys(storage());
    clearPersonalStorageKeys(legacyStorage());
  }
  // Не переносим неизвестные личные поля между разными участниками.
  const preserved = sameOwner ? unknownRecordFields(raw, ['sessionToken', 'user']) : {};
  storage()?.setItem(SESSION_KEY, JSON.stringify({ ...preserved, ...session }));
  legacyStorage()?.removeItem(SESSION_KEY);
  emitSessionChange();
}

/**
 * Сессия закончилась (выход или 401): личные данные устройства чистятся
 * синхронно здесь, в главном чанке, а не ленивым модулем — сбой загрузки
 * чанка или истёкшая сессия не должны оставлять настройки и позиции
 * следующему участнику общего устройства. Каталог, постеры и пакеты PWA
 * сохраняются; их кэши при выходе чистит personal-data.
 */
export function clearSession(): void {
  resetMeCache();
  clearPersonalStorageKeys(storage());
  clearPersonalStorageKeys(legacyStorage());
  emitSessionChange();
}

/** Обновить пользователя в сохранённой сессии (после /api/me, привязки и т.п.). */
export function updateSessionUser(user: User): void {
  const session = getSession();
  if (session?.user.id === user.id) saveSession({ sessionToken: session.sessionToken, user });
}

// --- HTTP ---

interface RequestOptions {
  method?: string;
  body?: unknown;
  auth?: boolean;
  /** Таймаут запроса, включая чтение тела; по умолчанию 30 секунд. */
  timeoutMs?: number;
}

/** Общий запрос к Gateway; каталог и админка этапа 3 ходят через него же. */
export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  // Идентичность активной сборки отдельными заголовками на каждый запрос
  // gateway: backend policy и 426 работают и до входа, Authorization
  // остаётся чистым Bearer.
  const headers: Record<string, string> = {
    accept: 'application/json',
    ...clientIdentityHeaders(),
  };
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  const token = options.auth ? getSession()?.sessionToken : undefined;
  if (options.auth) {
    if (!token) throw new ApiError('unauthorized', 'Сначала войдите в AnHub.', 401);
    headers.authorization = `Bearer ${token}`;
  }

  let response: Response;
  let text: string;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 30_000);
  try {
    response = await fetch(`${gatewayUrl()}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    text = await response.text();
  } catch (error) {
    if (controller.signal.aborted) {
      throw new ApiError('timeout', 'Сервер не ответил вовремя', 0);
    }
    throw new ApiError('network_error', 'Сеть недоступна', 0);
  } finally {
    clearTimeout(timer);
  }

  let data: unknown = null;
  let validJson = false;
  if (text) {
    try {
      data = JSON.parse(text);
      validJson = true;
    } catch {
      data = null;
    }
  }

  // Ответ предыдущей сессии не может обновить состояние новой или очистить ее.
  if (token && getSession()?.sessionToken !== token) {
    throw new ApiError('session_changed', 'Сессия изменилась во время запроса');
  }
  if (!response.ok) {
    if (response.status === 401 && token) clearSession();
    const err = (data as { error?: { code?: unknown; message?: unknown } } | null)?.error;
    const clientPolicy = (data as { clientPolicy?: unknown } | null)?.clientPolicy ?? null;
    if (response.status === 426 && clientPolicy) {
      // Менеджер версий (ленивый чанк) покажет force-экран в безопасной
      // точке; сам запрос честно падает с кодом обновления.
      try {
        window.dispatchEvent(new CustomEvent(CLIENT_POLICY_EVENT, { detail: clientPolicy }));
      } catch {
        /* вне браузера событие не нужно */
      }
    }
    const rawReturnTo = (data as { returnTo?: unknown } | null)?.returnTo;
    throw new ApiError(
      typeof err?.code === 'string' ? err.code : 'http_error',
      typeof err?.message === 'string' ? err.message : `Сервер ответил ${response.status}`,
      response.status,
      clientPolicy,
      typeof rawReturnTo === 'string' ? validateReturnTo(rawReturnTo) : null,
    );
  }
  if (!validJson && response.status !== 204 && response.status !== 205) {
    throw new ApiError('invalid_response', 'Сервер вернул некорректный JSON', response.status);
  }
  return data as T;
}

// --- auth Discord ---

/** Старт входа/регистрации: возвращает authorizeUrl для перехода в Discord. */
export async function startDiscord(returnTo: string, inviteCode?: string): Promise<string> {
  const body: { returnTo: string; inviteCode?: string } = { returnTo: validateReturnTo(returnTo) };
  const code = inviteCode ? normalizeInviteCode(inviteCode) : '';
  if (code) body.inviteCode = code;
  const data = await apiRequest<{ authorizeUrl: string }>('/api/auth/discord/start', {
    method: 'POST',
    body,
    timeoutMs: 15_000,
  });
  return data.authorizeUrl;
}

/** Обмен code/state с /auth/callback на сессию; returnTo уже провалидирован. */
export async function handleDiscordCallback(
  code: string,
  state: string,
): Promise<{ user: User; returnTo: string }> {
  const data = await apiRequest<{ sessionToken: string; user: User; returnTo?: string }>(
    '/api/auth/discord/callback',
    { method: 'POST', body: { code, state }, timeoutMs: 20_000 },
  );
  if (typeof data?.sessionToken !== 'string' || !data.sessionToken || !validUser(data.user)) {
    throw new ApiError('invalid_response', 'Сервер вернул некорректную сессию');
  }
  saveSession({ sessionToken: data.sessionToken, user: data.user });
  return { user: data.user, returnTo: validateReturnTo(data.returnTo) };
}

/** Алиас под имя из контракта этапа. */
export const handleCallback = handleDiscordCallback;

export async function logout(): Promise<void> {
  // Запрос захватывает старый Bearer синхронно, но локальный выход не ждёт сеть.
  const revoke = getSession()
    ? apiRequest('/api/auth/logout', { method: 'POST', auth: true, timeoutMs: 15_000 }).catch(() => {})
    : Promise.resolve();
  clearSession();
  // Поздняя очистка не должна затронуть уже вошедшего другого участника.
  const clean = import('./personal-data')
    .then(({ clearPersonalCaches }) => clearPersonalCaches(() => !getSession()))
    .catch(() => {});
  await Promise.all([revoke, clean]);
}

// Оболочка, админка и профиль спрашивают me() при каждом монтировании:
// без дедупа вход в админку давал два запроса, а обход разделов — по
// запросу на раздел. Один inflight и короткий кэш на токен; смена
// сессии кэш сбрасывает, ошибка не кэшируется.
const ME_CACHE_MS = 20_000;
let meCache: { token: string; at: number; user: User } | null = null;
let meInflight: { token: string; promise: Promise<User | null> } | null = null;

export function resetMeCache(): void {
  meCache = null;
  meInflight = null;
}

/** Текущий пользователь; null — сессии нет или она истекла (401). */
export async function me(): Promise<User | null> {
  const session = getSession();
  if (!session) return null;
  const token = session.sessionToken;
  if (meCache && meCache.token === token && Date.now() - meCache.at < ME_CACHE_MS) {
    return meCache.user;
  }
  if (meInflight && meInflight.token === token) return meInflight.promise;
  const promise = (async (): Promise<User | null> => {
    try {
      const data = await apiRequest<{ user: User }>('/api/me', { auth: true });
      if (!validUser(data?.user) || data.user.id !== session.user.id) {
        throw new ApiError('invalid_response', 'Сервер вернул некорректного пользователя');
      }
      if (getSession()?.sessionToken !== token) {
        return getSession()?.user ?? null;
      }
      updateSessionUser(data.user);
      meCache = { token, at: Date.now(), user: data.user };
      return data.user;
    } catch (error) {
      if (getSession()?.sessionToken !== token) return getSession()?.user ?? null;
      if (error instanceof ApiError && error.status === 401) return null;
      throw error;
    } finally {
      if (meInflight?.token === token) meInflight = null;
    }
  })();
  meInflight = { token, promise };
  return promise;
}

// --- Shikimori ---

export async function startShikimori(returnTo = '/profile'): Promise<string> {
  const safe = validateReturnTo(returnTo);
  const data = await apiRequest<{ authorizeUrl: string }>('/api/auth/shikimori/start', {
    method: 'POST',
    auth: true,
    body: { returnTo: safe },
    timeoutMs: 15_000,
  });
  // Callback Shikimori не возвращает returnTo — помним его сами до редиректа.
  storage()?.setItem(SHIKIMORI_RETURN_KEY, safe);
  return data.authorizeUrl;
}

export async function handleShikimoriCallback(
  code: string,
  state: string,
): Promise<{ shikimori: ShikimoriAccount; returnTo: string }> {
  const data = await apiRequest<{ shikimori: ShikimoriAccount }>('/api/auth/shikimori/callback', {
    method: 'POST',
    auth: true,
    body: { code, state },
    timeoutMs: 20_000,
  });
  const returnTo = validateReturnTo(storage()?.getItem(SHIKIMORI_RETURN_KEY) ?? '/profile');
  storage()?.removeItem(SHIKIMORI_RETURN_KEY);
  const session = getSession();
  if (session) updateSessionUser({ ...session.user, shikimori: data.shikimori });
  return { shikimori: data.shikimori, returnTo: returnTo === '/' ? '/profile' : returnTo };
}

export async function unlinkShikimori(): Promise<void> {
  await apiRequest('/api/auth/shikimori', { method: 'DELETE', auth: true });
  const session = getSession();
  if (session) updateSessionUser({ ...session.user, shikimori: null });
}
