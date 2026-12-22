// Бейджи проблем в навигации админки.
//
// Оболочка делает один лёгкий запрос счётчиков при входе в админку
// (дедуп и кэш на минуту ниже), страницы разделов дополнительно публикуют
// свежие числа после своих загрузок и действий. Запись живёт в
// sessionStorage с меткой времени и протухает через 15 минут: устаревшее
// число хуже отсутствующего бейджа.
import {
  badgesFromCounts, fetchAdminBadges,
  type AdminProblemBadges, type AdminSectionId,
} from './admin';
import { STORAGE_KEYS } from './schemas';

const STORAGE_KEY = STORAGE_KEYS.adminBadges;
export const ADMIN_BADGES_TTL_MS = 15 * 60 * 1000;

interface StoredBadges {
  at: number;
  badges: AdminProblemBadges;
}

type Listener = (badges: AdminProblemBadges) => void;
const listeners = new Set<Listener>();
let current: AdminProblemBadges | null = null;

function isBadge(value: unknown): value is { count: number; label: string } {
  if (!value || typeof value !== 'object') return false;
  const badge = value as Record<string, unknown>;
  return typeof badge.count === 'number' && Number.isFinite(badge.count)
    && badge.count > 0 && typeof badge.label === 'string' && badge.label.length > 0;
}

function sanitize(raw: unknown): AdminProblemBadges {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: AdminProblemBadges = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (isBadge(value)) out[key as AdminSectionId] = { count: value.count, label: value.label };
  }
  return out;
}

function readStored(now: number): AdminProblemBadges {
  try {
    const text = sessionStorage.getItem(STORAGE_KEY);
    if (!text) return {};
    const stored = JSON.parse(text) as Partial<StoredBadges>;
    if (typeof stored.at !== 'number' || now - stored.at > ADMIN_BADGES_TTL_MS) return {};
    return sanitize(stored.badges);
  } catch {
    return {};
  }
}

/** Текущие бейджи: память вкладки, иначе свежий sessionStorage. */
export function adminBadges(now = Date.now()): AdminProblemBadges {
  if (current === null) current = readStored(now);
  return current;
}

/**
 * Опубликовать бейджи из только что загруженных данных раздела.
 * sections — разделы, за которые отвечает источник: их бейджи заменяются
 * целиком (проблема исчезла — бейдж убран), остальные не трогаются.
 */
export function publishAdminBadges(
  badges: AdminProblemBadges,
  sections: readonly AdminSectionId[],
  now = Date.now(),
): void {
  const next: AdminProblemBadges = { ...adminBadges(now) };
  for (const section of sections) {
    const badge = badges[section];
    if (badge && badge.count > 0) next[section] = badge;
    else delete next[section];
  }
  current = next;
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ at: now, badges: next }));
  } catch {
    // Приватный режим/квота: бейджи останутся только в памяти вкладки.
  }
  for (const listener of listeners) listener(next);
}

export function subscribeAdminBadges(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const REFRESH_TTL_MS = 60_000;
let refreshInflight: Promise<void> | null = null;
let refreshedAt = 0;

/**
 * Один лёгкий запрос бейджей на вход в админку: оболочка монтируется на
 * каждом разделе, поэтому inflight-дедуп и минутный кэш обязательны.
 * Сбой не трогает прежние бейджи: устаревший бейдж честнее выдуманного нуля,
 * а sessionStorage всё равно протухает через 15 минут.
 */
export function refreshAdminBadges(now = Date.now()): Promise<void> {
  if (refreshInflight) return refreshInflight;
  if (now - refreshedAt < REFRESH_TTL_MS) return Promise.resolve();
  refreshInflight = (async () => {
    try {
      const counts = await fetchAdminBadges();
      const { badges, known } = badgesFromCounts(counts);
      if (known.length > 0) publishAdminBadges(badges, known);
      refreshedAt = Date.now();
    } catch {
      // Бейджи не критичны: раздел откроется и без них.
    } finally {
      refreshInflight = null;
    }
  })();
  return refreshInflight;
}
