// Запись списка аниме участника — лёгкий модуль для страницы тайтла
// (ListControl в главном чанке): статус, прогресс, оценка, запросы одной
// записи и тексты ошибок соцслоя. Тяжёлый клиент профилей/дружбы/витрин —
// social.ts: импорт оттуда поднимал его целиком в главный чанк как общий
// с ленивыми профилем и участниками (бюджет главного чанка 150 KiB gzip).
import { ApiError, apiRequest, friendlyError } from './api';

export type ListStatus = 'watching' | 'planned' | 'completed' | 'on_hold' | 'dropped';

export interface ListEntry {
  shikimoriId: number;
  status: ListStatus;
  episodes: number;
  score: number | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ListEntryPatch {
  status?: ListStatus;
  episodes?: number;
  score?: number | null;
}

export const LIST_PROGRESS_EVENT = 'anhub:list-progress';

export const LIST_STATUSES: readonly ListStatus[] = [
  'watching', 'planned', 'completed', 'on_hold', 'dropped',
];

export const LIST_STATUS_LABELS: Record<ListStatus, string> = {
  watching: 'Смотрю',
  planned: 'Планирую',
  completed: 'Просмотрено',
  on_hold: 'Отложено',
  dropped: 'Брошено',
};

export function listStatusLabel(status: unknown): string {
  return isListStatus(status) ? LIST_STATUS_LABELS[status] : 'В списке';
}

/** Прогресс серий из ввода: целое >= 0, мусор — 0. */
export function clampEpisodes(value: unknown): number {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** Оценка 1–10; всё вне диапазона (включая 0) — нет оценки. */
export function normalizeScore(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) && n >= 1 && n <= 10
    ? Math.round(n)
    : null;
}

type Raw = Record<string, unknown>;

function asRecord(value: unknown): Raw {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Raw)
    : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function asNumber(value: unknown, fallback = 0): number {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n : fallback;
}

function asCount(value: unknown): number {
  return Math.max(0, Math.floor(asNumber(value)));
}

function asShikimoriId(value: unknown): number | null {
  const n = typeof value === 'string' && /^\d+$/.test(value.trim())
    ? Number(value.trim())
    : value;
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Патч поверх записи: оптимистичная правка до ответа сервера. */
export function applyListPatch(
  entry: ListEntry | null, patch: ListEntryPatch, shikimoriId: number,
): ListEntry {
  return {
    shikimoriId,
    status: patch.status ?? entry?.status ?? 'planned',
    episodes: patch.episodes ?? entry?.episodes ?? 0,
    score: patch.score !== undefined ? patch.score : entry?.score ?? null,
    createdAt: entry?.createdAt ?? null,
    updatedAt: entry?.updatedAt ?? null,
  };
}

/** Быстрые правки во время сохранения сливаются в один следующий запрос. */
export function mergeListPatch(
  a: ListEntryPatch, b: ListEntryPatch,
): ListEntryPatch {
  return { ...a, ...b };
}

export function isListStatus(value: unknown): value is ListStatus {
  return value === 'watching' || value === 'planned' || value === 'completed'
    || value === 'on_hold' || value === 'dropped';
}

export function normalizeListEntry(raw: unknown): ListEntry | null {
  const r = asRecord(raw);
  const shikimoriId = asShikimoriId(r.shikimoriId);
  if (shikimoriId === null || !isListStatus(r.status)) return null;
  return {
    shikimoriId,
    status: r.status,
    episodes: asCount(r.episodes),
    score: normalizeScore(r.score),
    createdAt: asString(r.createdAt),
    updatedAt: asString(r.updatedAt),
  };
}

export function normalizeListEntries(raw: unknown): ListEntry[] {
  const byId = new Map<number, ListEntry>();
  for (const item of asArray(raw)) {
    const entry = normalizeListEntry(item);
    if (entry) byId.set(entry.shikimoriId, entry);
  }
  return [...byId.values()];
}

// --- ошибки соцслоя (общие для списков и профилей) ---

const SOCIAL_ERROR_MESSAGES: Record<string, string> = {
  user_not_found: 'Такого участника в AnHub нет.',
  already_friends: 'Вы уже друзья.',
  friend_request_exists: 'Заявка уже отправлена.',
  friend_request_not_found: 'Заявка не найдена — возможно, её уже обработали.',
  not_friends: 'Вы не состоите в друзьях.',
  cannot_friend_self: 'Нельзя добавить в друзья самого себя.',
  shikimori_not_linked: 'Сначала привяжите Shikimori.',
  shikimori_relink_required: 'Привязка Shikimori устарела — перепривяжите аккаунт.',
  showcase_slot_locked: 'Этот слот витрины ещё не открыт на вашем уровне.',
  showcase_slots_exceeded:
    'Слотов витрин не хватает на вашем уровне: следующий откроется на ближайшем десятке уровня.',
  invalid_showcase: 'Сервер не принял такую витрину. Проверьте слоты и тайтлы.',
  invalid_showcases: 'Сервер не принял такие витрины. Проверьте слоты и тайтлы.',
  invalid_showcase_type: 'Сервер не принял тип витрины.',
  invalid_showcase_config: 'Сервер не принял настройки витрины. Проверьте выбранные тайтлы.',
  bad_showcases: 'Сервер не принял такие витрины. Проверьте слоты и тайтлы.',
  bad_showcase: 'Сервер не принял такую витрину. Проверьте слоты и тайтлы.',
  bad_slot_index: 'Сервер не принял номер слота витрины.',
  duplicate_slot_index: 'Один слот витрины выбран дважды.',
  bad_showcase_type: 'Сервер не принял тип витрины.',
  bad_showcase_config: 'Сервер не принял настройки витрины.',
  bad_favorite_titles:
    'Любимые тайтлы: до шести разных тайтлов из каталога.',
};

export function socialErrorMessage(error: unknown): string {
  if (error instanceof ApiError && SOCIAL_ERROR_MESSAGES[error.code]) {
    return SOCIAL_ERROR_MESSAGES[error.code];
  }
  // 422 по витринам с незнакомым кодом — всё равно про тип/config.
  if (error instanceof ApiError && error.status === 422
    && (error.code.includes('showcase') || error.code.includes('favorite'))) {
    return SOCIAL_ERROR_MESSAGES.invalid_showcase_config;
  }
  return friendlyError(error);
}

// --- запросы одной записи списка ---

export async function fetchMyListEntry(shikimoriId: number): Promise<ListEntry | null> {
  const data = await apiRequest<unknown>(`/api/me/lists/${shikimoriId}`, { auth: true });
  const root = asRecord(data);
  return normalizeListEntry(root.entry ?? data);
}

export async function putMyListEntry(
  shikimoriId: number,
  patch: ListEntryPatch,
): Promise<ListEntry | null> {
  const data = await apiRequest<unknown>(`/api/me/lists/${shikimoriId}`, {
    method: 'PUT', auth: true, body: patch,
  });
  const root = asRecord(data);
  return normalizeListEntry(root.entry ?? data);
}

export async function deleteMyListEntry(shikimoriId: number): Promise<void> {
  await apiRequest(`/api/me/lists/${shikimoriId}`, { method: 'DELETE', auth: true });
}


/** Сигнал плеера: серия реально просмотрена не меньше чем на 85%. */
export async function reportPlayerProgress(
  shikimoriId: number,
  episode: number,
  totalEpisodes: number | null,
  watchedRatio: number,
): Promise<ListEntry | null> {
  const data = await apiRequest<unknown>(`/api/me/lists/${shikimoriId}/progress`, {
    method: 'POST', auth: true, body: { episode, totalEpisodes, watchedRatio },
  });
  const root = asRecord(data);
  const entry = normalizeListEntry(root.entry ?? data);
  if (entry) {
    window.dispatchEvent(new CustomEvent<ListEntry>(LIST_PROGRESS_EVENT, { detail: entry }));
  }
  return entry;
}
