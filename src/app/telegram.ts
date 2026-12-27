// Привязка Telegram и вход через Telegram Login Widget.
// Виджет отдаёт подписанный payload, подпись проверяет только backend:
// клиент никогда не решает, что Telegram подтверждён.
import {
  ApiError, apiRequest, friendlyError, saveSession, validateReturnTo, type User,
} from './api';

export interface TelegramWidgetUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  auth_date: number;
  hash: string;
}

export interface TelegramAccount {
  id: string;
  username: string | null;
  firstName: string | null;
  photoUrl: string | null;
  linkedAt: string | null;
}

export interface TelegramConfig {
  configured: boolean;
  botUsername: string | null;
}

export interface TelegramStatus extends TelegramConfig {
  linked: boolean;
  telegram: TelegramAccount | null;
}

export const TELEGRAM_WIDGET_ORIGIN = 'https://oauth.telegram.org';

export interface TelegramWidgetMessage {
  event: string;
  width?: number;
  height?: number;
  init?: boolean;
  authData?: TelegramWidgetUser;
  callbackId?: number;
  x?: number;
  y?: number;
}

/**
 * URL iframe виджета в том же виде, в каком его собирал официальный
 * loader-скрипт. Loader не используем: он разбирает data-onauth через
 * eval и требует unsafe-eval в CSP всего сайта.
 */
export function buildTelegramWidgetUrl(
  botUsername: string,
  origin: string,
  returnTo: string,
): string {
  const bot = botUsername.replace(/^@/, '');
  const url = new URL(`${TELEGRAM_WIDGET_ORIGIN}/embed/${encodeURIComponent(bot)}`);
  url.searchParams.set('origin', origin);
  url.searchParams.set('return_to', returnTo);
  url.searchParams.set('size', 'large');
  url.searchParams.set('radius', '12');
  return url.toString();
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function normalizeWidgetUser(raw: unknown): TelegramWidgetUser | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const data = raw as Record<string, unknown>;
  if (!finiteNumber(data.id) || !finiteNumber(data.auth_date)
    || typeof data.hash !== 'string' || !data.hash) return undefined;
  const user: TelegramWidgetUser = {
    id: data.id as number,
    auth_date: data.auth_date as number,
    hash: data.hash,
  };
  for (const key of ['first_name', 'last_name', 'username', 'photo_url'] as const) {
    if (typeof data[key] === 'string') user[key] = data[key];
  }
  return user;
}

/** postMessage iframe: JSON-строка с event; мусор и чужие формы — null. */
export function parseTelegramWidgetMessage(raw: unknown): TelegramWidgetMessage | null {
  let data: unknown = raw;
  if (typeof raw === 'string') {
    try { data = JSON.parse(raw); } catch { return null; }
  }
  if (!data || typeof data !== 'object') return null;
  const record = data as Record<string, unknown>;
  if (typeof record.event !== 'string' || !record.event) return null;
  return {
    event: record.event,
    width: finiteNumber(record.width),
    height: finiteNumber(record.height),
    init: record.init === true,
    authData: normalizeWidgetUser(record.auth_data),
    callbackId: finiteNumber(record._cb),
    x: finiteNumber(record.x),
    y: finiteNumber(record.y),
  };
}

function normalizeConfig(raw: unknown): TelegramConfig {
  const data = (raw ?? {}) as Partial<TelegramConfig>;
  return {
    configured: data.configured === true,
    botUsername: typeof data.botUsername === 'string' && data.botUsername
      ? data.botUsername.replace(/^@/, '')
      : null,
  };
}

function normalizeAccount(raw: unknown): TelegramAccount | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Record<string, unknown>;
  if (typeof data.id !== 'string' && typeof data.id !== 'number') return null;
  return {
    id: String(data.id),
    username: typeof data.username === 'string' ? data.username : null,
    firstName: typeof data.firstName === 'string' ? data.firstName : null,
    photoUrl: typeof data.photoUrl === 'string' ? data.photoUrl : null,
    linkedAt: typeof data.linkedAt === 'string' ? data.linkedAt : null,
  };
}

export async function fetchTelegramConfig(): Promise<TelegramConfig> {
  return normalizeConfig(await apiRequest('/api/auth/telegram/config', { timeoutMs: 15_000 }));
}

export async function fetchTelegramStatus(): Promise<TelegramStatus> {
  const data = await apiRequest<Record<string, unknown>>('/api/auth/telegram/status', {
    auth: true,
    timeoutMs: 15_000,
  });
  const telegram = normalizeAccount(data?.telegram);
  return {
    ...normalizeConfig(data),
    linked: data?.linked === true && telegram !== null,
    telegram,
  };
}

export async function linkTelegram(telegram: TelegramWidgetUser): Promise<TelegramStatus> {
  const data = await apiRequest<Record<string, unknown>>('/api/auth/telegram/link', {
    method: 'POST',
    auth: true,
    body: { telegram },
    timeoutMs: 20_000,
  });
  const account = normalizeAccount(data?.telegram);
  return {
    ...normalizeConfig(data),
    linked: account !== null,
    telegram: account,
  };
}

export async function unlinkTelegram(): Promise<void> {
  await apiRequest('/api/auth/telegram/link', { method: 'DELETE', auth: true });
}

/**
 * Вход только для уже привязанного Telegram. Backend не создаёт аккаунт:
 * непривязанный получает telegram_not_linked, регистрация остаётся
 * по приглашению через Discord.
 */
export async function loginWithTelegram(
  telegram: TelegramWidgetUser,
  returnTo: string,
): Promise<{ user: User; returnTo: string }> {
  const data = await apiRequest<{ sessionToken: string; user: User; returnTo?: string }>(
    '/api/auth/telegram/login',
    {
      method: 'POST',
      body: { telegram, returnTo: validateReturnTo(returnTo) },
      timeoutMs: 20_000,
    },
  );
  if (typeof data?.sessionToken !== 'string' || !data.sessionToken || !data.user?.id) {
    throw new ApiError('invalid_response', 'Сервер вернул некорректную сессию');
  }
  saveSession({ sessionToken: data.sessionToken, user: data.user });
  return { user: data.user, returnTo: validateReturnTo(data.returnTo) };
}

export function telegramErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'telegram_not_configured':
      case 'oauth_not_configured':
        return 'Вход через Telegram ещё не подключён на сервере.';
      case 'telegram_not_linked':
        return 'Этот Telegram ещё не привязан к AnHub. Войдите через Discord '
          + 'и привяжите Telegram в профиле. Регистрация — только по приглашению.';
      case 'telegram_already_linked':
        return 'Этот Telegram уже привязан к другому профилю AnHub.';
      case 'telegram_link_conflict':
      case 'telegram_link_exists':
        return 'К профилю уже привязан другой Telegram. Сначала отвяжите его.';
      case 'telegram_auth_invalid':
      case 'telegram_auth_expired':
      case 'telegram_auth_replayed':
        return 'Telegram не подтвердил вход или подтверждение устарело. Попробуйте ещё раз.';
      default:
        break;
    }
  }
  return friendlyError(error);
}
