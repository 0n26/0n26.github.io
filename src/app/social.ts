// Социальный слой AnHub (0N2-94): участники, дружба, профили, списки
// аниме и синхронизация с Shikimori. Контракт backend:
//   GET    /api/members?q=                       -> { members: MemberCard[] }
//   GET    /api/members/:id/profile              -> { profile: { card, sections, friendship } }
//   GET    /api/me/profile                       -> { profile: MyProfile }
//   PATCH  /api/me/profile { displayName?, statusLine?, privacy? }
//   POST   /api/friends/requests { userId }
//   POST   /api/friends/requests/:userId/accept|decline
//   DELETE /api/friends/requests/:userId         (отмена исходящей)
//   DELETE /api/friends/:userId                  (удаление из друзей)
//   GET    /api/me/lists; GET /api/me/lists/:shikimoriId -> { entry | null }
//   PUT    /api/me/lists/:shikimoriId { status?, episodes?, score? } -> { entry }
//   DELETE /api/me/lists/:shikimoriId
//   POST   /api/me/lists/sync                    -> { sync, result }
// Steam-профиль (anhub-progress): level { level, xp, xp_into_level,
// xp_for_next_level (полная цена перехода), xp_to_next_level (остаток),
// progress_percent }, badges[] и achievements[] — одни и те же полученные
// достижения (читаем badges, achievements — запасной ключ), в своём
// профиле ещё achievement_definitions[] с progress. showcases[]
// { slot_index (с нуля), type, config, source }, showcase_slots_total =
// floor(level / 10): первый слот на 10 уровне, до него честный 0.
// config favorite_titles — сам массив shikimori id (до 6), у остальных
// типов config — объект {}. cosmetics { background, frame } (пока null).
// PUT /api/profile/showcases { showcases: [{ slot_index, type, config }] }
// заменяет набор целиком: превышение слотов — 403
// showcase_slots_exceeded, битый тип/config — 422. Приватность витрин:
// favorite_titles → lists, stats и friends → stats, activity → activity,
// achievements/badge_collection/screenshots/items — всем участникам;
// закрытая витрина backend не отдаёт вовсе.
// Как и admin.ts, клиент устойчив к мусору: битые записи отбрасываются,
// неизвестные enum-значения нормализуются в безопасные, закрытые разделы
// профиля не несут данных даже если backend их прислал.
import {
  ApiError, apiRequest, friendlyError,
  type Role, type ShikimoriAccount, type User,
} from './api';
import { normalizeRole } from './admin';
import { fetchCatalog, titleName, type CanonicalTitle } from './catalog';

// --- типы контракта ---

export type Friendship = 'self' | 'friends' | 'outgoing' | 'incoming' | 'none';
export type Visibility = 'everyone' | 'friends' | 'private';
export type ListStatus = 'watching' | 'planned' | 'completed' | 'on_hold' | 'dropped';
export type SyncState = 'not_linked' | 'needs_relink' | 'ready' | 'error';
export type PrivacySectionKey = 'lists' | 'activity' | 'shikimori' | 'stats';

export interface MemberCard {
  id: string;
  username: string;
  displayName: string | null;
  statusLine: string | null;
  avatarUrl: string | null;
  role: Role;
  friendship: Friendship;
  createdAt: string | null;
}

/** Уровень Steam-профиля. xpForNextLevel — полная цена перехода на
 * следующий уровень (знаменатель прогресса), xpToNextLevel — остаток.
 * null — backend порог не отдал. */
export interface ProfileLevel {
  level: number;
  xp: number;
  xpIntoLevel: number;
  xpForNextLevel: number | null;
  xpToNextLevel: number | null;
  progressPercent: number;
}

export interface Achievement {
  code: string;
  title: string;
  description: string | null;
  xp: number;
  awardedAt: string | null;
}

/** Определение достижения из своего профиля, с прогрессом к получению. */
export interface AchievementDefinition extends Achievement {
  progress: number | null;
  target: number | null;
  earned: boolean;
}

export type ShowcaseType =
  | 'favorite_titles' | 'achievements' | 'stats' | 'activity'
  | 'friends' | 'badge_collection' | 'screenshots' | 'items';

/** Config витрины по контракту: favorite_titles — массив shikimori id,
 * остальные типы — объект (пока {}). */
export type ShowcaseConfig = number[] | Record<string, unknown>;

export interface Showcase {
  slotIndex: number;
  type: ShowcaseType;
  config: ShowcaseConfig;
  /** Откуда слот: по уровню или покупка (задел экономики), не данные. */
  source: 'level' | 'purchase' | null;
}

export interface Cosmetic {
  id: string | null;
  name: string | null;
  imageUrl: string | null;
}

export interface ProfileCosmetics {
  background: Cosmetic | null;
  frame: Cosmetic | null;
}

/** Steam-поля профиля, общие для своего и чужого ответа. */
export interface SteamProfileFields {
  level: ProfileLevel;
  achievements: Achievement[];
  showcases: Showcase[];
  showcaseSlotsTotal: number;
  cosmetics: ProfileCosmetics;
}

export interface ListEntry {
  shikimoriId: number;
  status: ListStatus;
  episodes: number;
  score: number | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ActivityItem {
  shikimoriId: number;
  kind: string;
  status: ListStatus | null;
  episodes: number | null;
  score: number | null;
  at: string | null;
}

export interface ProfileStats {
  total: number;
  byStatus: Record<ListStatus, number>;
  episodesWatched: number;
  meanScore: number | null;
  friendsCount: number;
}

export type PrivacySettings = Record<PrivacySectionKey, Visibility>;

export interface SyncInfo {
  state: SyncState;
  lastSyncAt: string | null;
  lastError: string | null;
}

/** Раздел чужого профиля: allowed=false — данных нет и не показываем. */
export interface ProfileSection<T> {
  visibility: Visibility;
  allowed: boolean;
  data: T | null;
}

export interface MemberProfile extends SteamProfileFields {
  card: MemberCard;
  friendship: Friendship;
  /** Друзья участника, если backend прислал их рядом с профилем/витриной. */
  friends: MemberCard[];
  sections: {
    lists: ProfileSection<ListEntry[]>;
    activity: ProfileSection<ActivityItem[]>;
    shikimori: ProfileSection<ShikimoriAccount>;
    stats: ProfileSection<ProfileStats>;
  };
}

export interface MyProfile extends SteamProfileFields {
  /** Все определения достижений с прогрессом (только свой профиль). */
  achievementDefinitions: AchievementDefinition[];
  user: User | null;
  displayName: string | null;
  statusLine: string | null;
  privacy: PrivacySettings;
  shikimori: ShikimoriAccount | null;
  sync: SyncInfo;
  friends: MemberCard[];
  incoming: MemberCard[];
  outgoing: MemberCard[];
  lists: ListEntry[];
  activity: ActivityItem[];
  stats: ProfileStats | null;
}

export interface ProfilePatch {
  displayName?: string | null;
  statusLine?: string | null;
  privacy?: Partial<PrivacySettings>;
}

export interface ListEntryPatch {
  status?: ListStatus;
  episodes?: number;
  score?: number | null;
}

export type FriendAction = 'send' | 'cancel' | 'accept' | 'decline' | 'remove';

// --- подписи и чистые хелперы ---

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

export const VISIBILITIES: readonly Visibility[] = ['everyone', 'friends', 'private'];

export const VISIBILITY_LABELS: Record<Visibility, string> = {
  everyone: 'Все участники',
  friends: 'Только друзья',
  private: 'Только я',
};

export function visibilityLabel(visibility: unknown): string {
  return isVisibility(visibility) ? VISIBILITY_LABELS[visibility] : VISIBILITY_LABELS.private;
}

export const PRIVACY_SECTIONS: readonly { key: PrivacySectionKey; label: string }[] = [
  { key: 'lists', label: 'Списки аниме' },
  { key: 'activity', label: 'Активность' },
  { key: 'shikimori', label: 'Аккаунт Shikimori' },
  { key: 'stats', label: 'Статистика' },
];

export const FRIENDSHIP_LABELS: Record<Friendship, string> = {
  self: 'Это вы',
  friends: 'Друзья',
  outgoing: 'Заявка отправлена',
  incoming: 'Входящая заявка',
  none: 'Не в друзьях',
};

export const SHOWCASE_TYPES: readonly ShowcaseType[] = [
  'favorite_titles', 'achievements', 'stats', 'activity',
  'friends', 'badge_collection', 'screenshots', 'items',
];

export const SHOWCASE_LABELS: Record<ShowcaseType, string> = {
  favorite_titles: 'Любимые тайтлы',
  achievements: 'Достижения',
  stats: 'Статистика',
  activity: 'Активность',
  friends: 'Друзья',
  badge_collection: 'Коллекция значков',
  screenshots: 'Скриншоты',
  items: 'Предметы',
};

export function isShowcaseType(value: unknown): value is ShowcaseType {
  return typeof value === 'string'
    && (SHOWCASE_TYPES as readonly string[]).includes(value);
}

export function showcaseLabel(type: unknown): string {
  return isShowcaseType(type) ? SHOWCASE_LABELS[type] : 'Витрина';
}

/**
 * Цвет значка уровня по десяткам, как в Steam: 0–9 серый, дальше красный,
 * оранжевый, жёлтый, зелёный, бирюзовый, синий, фиолетовый, розовый,
 * фуксия, 100+ — золотой. Возвращает номер десятка для CSS-класса.
 */
export function levelDecade(level: number): number {
  const safe = Number.isFinite(level) ? Math.max(1, Math.floor(level)) : 1;
  return Math.min(10, Math.floor(safe / 10));
}

/**
 * Уровень следующего слота витрины: слотов floor(level / 10), первый
 * открывается на 10 уровне, дальше на каждом десятке (20, 30…).
 * Считаем от числа открытых слотов, уровень — запасной вариант.
 */
export function nextShowcaseSlotLevel(
  level: number,
  slotsTotal: number,
): number {
  if (Number.isFinite(slotsTotal) && slotsTotal >= 0) {
    return (Math.floor(slotsTotal) + 1) * 10;
  }
  const safe = Number.isFinite(level) ? Math.max(1, Math.floor(level)) : 1;
  return (Math.floor(safe / 10) + 1) * 10;
}

/** Дата регистрации без времени; мусор — пустая строка. */
export function formatMemberSince(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric',
  }).format(date);
}

/** Стаж в AnHub: «меньше месяца», «3 мес.», «1 г. 2 мес.». */
export function formatTenure(
  value: string | null | undefined,
  now: Date = new Date(),
): string {
  if (!value) return '';
  const start = new Date(value);
  if (Number.isNaN(start.getTime()) || start.getTime() > now.getTime()) return '';
  let months = (now.getFullYear() - start.getFullYear()) * 12
    + (now.getMonth() - start.getMonth());
  if (now.getDate() < start.getDate()) months -= 1;
  if (months < 1) return 'меньше месяца';
  const years = Math.floor(months / 12);
  const rest = months % 12;
  if (years === 0) return `${months} мес.`;
  return rest === 0 ? `${years} г.` : `${years} г. ${rest} мес.`;
}

/** Имя в UI: отображаемое имя, иначе username. */
export function displayNameOf(person: {
  displayName?: string | null; username?: string | null;
} | null | undefined): string {
  const display = typeof person?.displayName === 'string' ? person.displayName.trim() : '';
  if (display) return display;
  const username = typeof person?.username === 'string' ? person.username.trim() : '';
  return username || 'Участник';
}

/** Состояние дружбы после успешного действия (оптимистичное обновление UI). */
export function friendshipAfter(action: FriendAction): Friendship {
  switch (action) {
    case 'send': return 'outgoing';
    case 'accept': return 'friends';
    default: return 'none'; // cancel | decline | remove
  }
}

/** Текст подтверждения удаления из друзей: имя названо явно. */
export function removeFriendConfirmText(name: string): string {
  return `Удалить ${name} из друзей?`;
}

/** Честная заглушка закрытого раздела чужого профиля. */
export function closedSectionText(visibility: unknown): string {
  if (visibility === 'friends') return 'Этот раздел виден только друзьям.';
  if (visibility === 'private') return 'Этот раздел виден только владельцу.';
  return 'Этот раздел закрыт настройками приватности.';
}

export const SYNC_STATE_LABELS: Record<SyncState, string> = {
  not_linked: 'Shikimori не привязан',
  needs_relink: 'Нужна перепривязка Shikimori',
  ready: 'Готово к синхронизации',
  error: 'Ошибка синхронизации',
};

export function syncStateLabel(state: unknown): string {
  return isSyncState(state) ? SYNC_STATE_LABELS[state] : SYNC_STATE_LABELS.error;
}

/** «1 серия», «3 серии», «12 серий». */
export function episodesLabel(count: number): string {
  const n = Math.max(0, Math.floor(count) || 0);
  const mod10 = n % 10;
  const mod100 = n % 100;
  const word = mod10 === 1 && mod100 !== 11
    ? 'серия'
    : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
      ? 'серии'
      : 'серий';
  return `${n} ${word}`;
}

export interface ListGroup {
  status: ListStatus;
  label: string;
  items: ListEntry[];
}

/**
 * Группировка списков по статусам в стабильном порядке
 * (смотрю → планирую → просмотрено → отложено → брошено),
 * внутри группы — свежие сверху. Пустые группы не возвращаются.
 */
export function groupListsByStatus(entries: readonly ListEntry[]): ListGroup[] {
  const groups: ListGroup[] = [];
  for (const status of LIST_STATUSES) {
    const items = entries
      .filter((entry) => entry.status === status)
      .slice()
      .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
    if (items.length > 0) {
      groups.push({ status, label: LIST_STATUS_LABELS[status], items });
    }
  }
  return groups;
}

const ACTIVITY_KIND_LABELS: Record<string, string> = {
  added: 'Добавлено в список',
  created: 'Добавлено в список',
  status: 'Статус изменён',
  status_changed: 'Статус изменён',
  episodes: 'Прогресс просмотра',
  progress: 'Прогресс просмотра',
  score: 'Оценка',
  rated: 'Оценка',
  removed: 'Удалено из списка',
  deleted: 'Удалено из списка',
  sync: 'Синхронизация с Shikimori',
  synced: 'Синхронизация с Shikimori',
};

/** Текст события активности без названия тайтла (его добавляет экран). */
export function formatActivity(item: ActivityItem): string {
  const parts: string[] = [ACTIVITY_KIND_LABELS[item.kind] ?? 'Обновление списка'];
  if (item.status) parts.push(LIST_STATUS_LABELS[item.status]);
  if (item.episodes !== null && item.episodes > 0) parts.push(episodesLabel(item.episodes));
  if (item.score !== null) parts.push(`оценка ${item.score}/10`);
  return parts.join(' · ');
}

/** Дата события/синхронизации по-русски; мусор — пустая строка. */
export function formatSocialDate(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  }).format(date);
}

/** Средняя оценка для статистики: один знак, нет данных — «—». */
export function formatMeanScore(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value.toFixed(1).replace('.', ',')
    : '—';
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

// --- нормализация ответов (защита от мусора, как в admin.ts) ---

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

export function isListStatus(value: unknown): value is ListStatus {
  return value === 'watching' || value === 'planned' || value === 'completed'
    || value === 'on_hold' || value === 'dropped';
}

export function isVisibility(value: unknown): value is Visibility {
  return value === 'everyone' || value === 'friends' || value === 'private';
}

export function isFriendship(value: unknown): value is Friendship {
  return value === 'self' || value === 'friends' || value === 'outgoing'
    || value === 'incoming' || value === 'none';
}

function isSyncState(value: unknown): value is SyncState {
  return value === 'not_linked' || value === 'needs_relink'
    || value === 'ready' || value === 'error';
}

export function normalizeFriendship(value: unknown): Friendship {
  return isFriendship(value) ? value : 'none';
}

/** Неизвестная видимость — самая закрытая: приватность не расширяем сами. */
export function normalizeVisibility(value: unknown): Visibility {
  return isVisibility(value) ? value : 'private';
}

export function normalizeMemberCard(raw: unknown): MemberCard | null {
  const r = asRecord(raw);
  const id = asString(r.id);
  const username = asString(r.username) ?? asString(r.displayName);
  if (!id || !username) return null;
  return {
    id,
    username,
    displayName: asString(r.displayName),
    statusLine: asString(r.statusLine),
    avatarUrl: asString(r.avatarUrl),
    role: normalizeRole(r.role),
    friendship: normalizeFriendship(r.friendship),
    createdAt: asString(r.createdAt ?? r.created_at),
  };
}

const DEFAULT_LEVEL: ProfileLevel = {
  level: 1, xp: 0, xpIntoLevel: 0,
  xpForNextLevel: null, xpToNextLevel: null, progressPercent: 0,
};

/** Уровень из snake_case контракта или camelCase; нет поля — уровень 1. */
export function normalizeProfileLevel(raw: unknown): ProfileLevel {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return { ...DEFAULT_LEVEL, level: Math.max(1, Math.floor(raw)) };
  }
  const r = asRecord(raw);
  if (Object.keys(r).length === 0) return { ...DEFAULT_LEVEL };
  const level = Math.max(1, Math.floor(asNumber(r.level, 1)) || 1);
  const xp = asCount(r.xp);
  const xpIntoLevel = asCount(r.xp_into_level ?? r.xpIntoLevel);
  const forNextRaw = r.xp_for_next_level ?? r.xpForNextLevel;
  const xpForNextLevel = forNextRaw === null || forNextRaw === undefined
    ? null
    : Math.max(0, Math.floor(asNumber(forNextRaw)));
  const percentRaw = r.progress_percent ?? r.progressPercent;
  const computed = xpForNextLevel && xpForNextLevel > 0
    ? (xpIntoLevel / xpForNextLevel) * 100
    : 0;
  const progressPercent = Math.min(100, Math.max(0,
    percentRaw === null || percentRaw === undefined
      ? computed
      : asNumber(percentRaw, computed)));
  const toNextRaw = r.xp_to_next_level ?? r.xpToNextLevel;
  const xpToNextLevel = toNextRaw === null || toNextRaw === undefined
    ? (xpForNextLevel === null
      ? null
      : Math.max(0, xpForNextLevel - xpIntoLevel))
    : Math.max(0, Math.floor(asNumber(toNextRaw)));
  return { level, xp, xpIntoLevel, xpForNextLevel, xpToNextLevel, progressPercent };
}

export function normalizeAchievements(raw: unknown): Achievement[] {
  const seen = new Set<string>();
  const result: Achievement[] = [];
  for (const item of asArray(raw)) {
    const r = asRecord(item);
    const code = asString(r.code) ?? asString(r.id);
    const title = asString(r.title) ?? asString(r.name);
    if (!code || !title || seen.has(code)) continue;
    seen.add(code);
    result.push({
      code,
      title,
      description: asString(r.description),
      xp: asCount(r.xp),
      awardedAt: asString(r.awarded_at ?? r.awardedAt),
    });
  }
  return result;
}

function asOptionalCount(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n)
    ? Math.max(0, Math.floor(n))
    : null;
}

/**
 * achievement_definitions своего профиля: progress может быть числом или
 * объектом { current, target }; цель — target/threshold/goal рядом.
 */
export function normalizeAchievementDefinitions(
  raw: unknown,
): AchievementDefinition[] {
  const seen = new Set<string>();
  const result: AchievementDefinition[] = [];
  for (const item of asArray(raw)) {
    const r = asRecord(item);
    const code = asString(r.code) ?? asString(r.id);
    const title = asString(r.title) ?? asString(r.name);
    if (!code || !title || seen.has(code)) continue;
    seen.add(code);
    const progressRecord = asRecord(r.progress);
    const progress = asOptionalCount(
      typeof r.progress === 'object' && r.progress !== null
        ? progressRecord.current ?? progressRecord.value
        : r.progress ?? r.progress_current ?? r.current,
    );
    const target = asOptionalCount(
      progressRecord.target ?? progressRecord.goal
      ?? r.target ?? r.threshold ?? r.goal
      ?? r.progress_target ?? r.required,
    );
    const awardedAt = asString(r.awarded_at ?? r.awardedAt);
    result.push({
      code,
      title,
      description: asString(r.description),
      xp: asCount(r.xp),
      awardedAt,
      progress,
      target,
      earned: r.earned === true || r.unlocked === true
        || r.completed === true || awardedAt !== null
        || (progress !== null && target !== null && target > 0
          && progress >= target),
    });
  }
  return result;
}

/**
 * Любимые тайтлы из config витрины: контракт — сам массив shikimori id.
 * Старую объектную форму { shikimori_ids: [...] } читаем как запасную,
 * чтобы уже сохранённые витрины не теряли постеры. До 6, без дублей.
 */
export function favoriteTitleIds(showcase: Showcase): number[] {
  const config = showcase.config;
  const raw = Array.isArray(config)
    ? config
    : config.shikimori_ids ?? config.shikimoriIds
      ?? config.title_ids ?? config.titleIds ?? config.ids
      ?? config.favorites ?? config.titles;
  const ids: number[] = [];
  for (const item of asArray(raw)) {
    const id = asShikimoriId(
      item && typeof item === 'object'
        ? asRecord(item).shikimoriId ?? asRecord(item).shikimori_id ?? asRecord(item).id
        : item,
    );
    if (id !== null && !ids.includes(id)) ids.push(id);
    if (ids.length >= 6) break;
  }
  return ids;
}

/** Config любимых тайтлов для PUT: сам массив shikimori id, до 6. */
export function favoriteTitlesConfig(ids: readonly number[]): number[] {
  const clean: number[] = [];
  for (const id of ids) {
    const parsed = asShikimoriId(id);
    if (parsed !== null && !clean.includes(parsed)) clean.push(parsed);
    if (clean.length >= 6) break;
  }
  return clean;
}

/** Нормализация config по типу: любимые — чистый массив id, остальные {}. */
export function normalizeShowcaseConfig(
  type: ShowcaseType,
  raw: unknown,
): ShowcaseConfig {
  if (type === 'favorite_titles') {
    return favoriteTitleIds({
      slotIndex: 0, type, config: raw as ShowcaseConfig, source: null,
    });
  }
  return asRecord(raw);
}

export function normalizeShowcases(raw: unknown): Showcase[] {
  const bySlot = new Map<number, Showcase>();
  for (const item of asArray(raw)) {
    const r = asRecord(item);
    const slotRaw = r.slot_index ?? r.slotIndex;
    const slotIndex = typeof slotRaw === 'string' ? Number(slotRaw) : slotRaw;
    if (typeof slotIndex !== 'number' || !Number.isSafeInteger(slotIndex)
      || slotIndex < 0 || !isShowcaseType(r.type)) continue;
    bySlot.set(slotIndex, {
      slotIndex,
      type: r.type,
      config: normalizeShowcaseConfig(r.type, r.config),
      source: r.source === 'level' || r.source === 'purchase'
        ? r.source
        : null,
    });
  }
  return [...bySlot.values()].sort((a, b) => a.slotIndex - b.slotIndex);
}

function normalizeCosmetic(raw: unknown): Cosmetic | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    return /^https?:\/\//i.test(raw.trim())
      ? { id: null, name: null, imageUrl: raw.trim() }
      : { id: raw.trim() || null, name: null, imageUrl: null };
  }
  const r = asRecord(raw);
  if (Object.keys(r).length === 0) return null;
  const imageUrl = asString(r.imageUrl ?? r.image_url ?? r.url);
  return {
    id: asString(r.id ?? r.item_id ?? r.code),
    name: asString(r.name ?? r.title),
    imageUrl: imageUrl && /^https?:\/\//i.test(imageUrl) ? imageUrl : null,
  };
}

export function normalizeCosmetics(raw: unknown): ProfileCosmetics {
  const r = asRecord(raw);
  return {
    background: normalizeCosmetic(r.background),
    frame: normalizeCosmetic(r.frame),
  };
}

/**
 * Steam-поля из ответа профиля: ищем на уровне profile, карточки/пользователя
 * и корня ответа. Достижения берём из badges (achievements — тот же набор,
 * запасной ключ). showcase_slots_total честный: 0 до 10 уровня не
 * раздуваем; если поле не пришло, выводим floor(level / 10), но не меньше
 * уже занятых слотов.
 */
export function normalizeSteamFields(
  profile: Raw,
  root: Raw,
  person: Raw,
): SteamProfileFields {
  const pick = (snake: string, camel: string): unknown => (
    profile[snake] ?? profile[camel] ?? person[snake] ?? person[camel]
    ?? root[snake] ?? root[camel]
  );
  const showcases = normalizeShowcases(pick('showcases', 'showcases'));
  const level = normalizeProfileLevel(pick('level', 'level'));
  const slotsRaw = pick('showcase_slots_total', 'showcaseSlotsTotal');
  const occupied = showcases.length > 0
    ? showcases[showcases.length - 1].slotIndex + 1
    : 0;
  const showcaseSlotsTotal = slotsRaw === null || slotsRaw === undefined
    ? Math.max(Math.floor(level.level / 10), occupied)
    : Math.max(0, Math.floor(asNumber(slotsRaw)));
  const badges = pick('badges', 'badges');
  return {
    level,
    achievements: normalizeAchievements(
      badges === null || badges === undefined
        ? pick('achievements', 'achievements')
        : badges,
    ),
    showcases,
    showcaseSlotsTotal,
    cosmetics: normalizeCosmetics(pick('cosmetics', 'cosmetics')),
  };
}

export function normalizeMemberCards(raw: unknown): MemberCard[] {
  const seen = new Set<string>();
  const result: MemberCard[] = [];
  for (const item of asArray(raw)) {
    const card = normalizeMemberCard(item);
    if (!card || seen.has(card.id)) continue;
    seen.add(card.id);
    result.push(card);
  }
  return result;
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

export function normalizeActivityItem(raw: unknown): ActivityItem | null {
  const r = asRecord(raw);
  const shikimoriId = asShikimoriId(r.shikimoriId);
  if (shikimoriId === null) return null;
  return {
    shikimoriId,
    kind: asString(r.kind) ?? 'updated',
    status: isListStatus(r.status) ? r.status : null,
    episodes: r.episodes === null || r.episodes === undefined
      ? null
      : asCount(r.episodes),
    score: normalizeScore(r.score),
    at: asString(r.at ?? r.createdAt),
  };
}

export function normalizeActivity(raw: unknown): ActivityItem[] {
  return asArray(raw)
    .map(normalizeActivityItem)
    .filter((item): item is ActivityItem => item !== null);
}

export function normalizeStats(raw: unknown): ProfileStats | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = asRecord(raw);
  const byStatusRaw = asRecord(r.byStatus);
  const byStatus = Object.fromEntries(
    LIST_STATUSES.map((status) => [status, asCount(byStatusRaw[status])]),
  ) as Record<ListStatus, number>;
  const summed = LIST_STATUSES.reduce((sum, status) => sum + byStatus[status], 0);
  const mean = asNumber(r.meanScore, NaN);
  return {
    total: r.total === undefined ? summed : asCount(r.total),
    byStatus,
    episodesWatched: asCount(r.episodesWatched),
    meanScore: Number.isFinite(mean) && mean > 0 && mean <= 10 ? mean : null,
    friendsCount: asCount(r.friendsCount),
  };
}

export function normalizePrivacy(raw: unknown): PrivacySettings {
  const r = asRecord(raw);
  return {
    lists: normalizeVisibility(r.lists),
    activity: normalizeVisibility(r.activity),
    shikimori: normalizeVisibility(r.shikimori),
    stats: normalizeVisibility(r.stats),
  };
}

function normalizeShikimoriAccount(raw: unknown): ShikimoriAccount | null {
  if (typeof raw === 'string' && raw.trim()) return { id: '', username: raw.trim() };
  const r = asRecord(raw);
  const username = asString(r.username);
  if (!username) return null;
  return { id: asString(r.id) ?? '', username };
}

export function normalizeSync(raw: unknown): SyncInfo {
  const r = asRecord(raw);
  const lastErrorRaw = r.lastError;
  const lastError = typeof lastErrorRaw === 'string'
    ? asString(lastErrorRaw)
    : asString(asRecord(lastErrorRaw).message);
  return {
    state: isSyncState(r.state) ? r.state : 'not_linked',
    lastSyncAt: asString(r.lastSyncAt),
    lastError,
  };
}

function normalizeSection<T>(
  raw: unknown,
  dataKey: 'items' | 'account' | 'data',
  normalizeData: (value: unknown) => T | null,
): ProfileSection<T> {
  const r = asRecord(raw);
  const visibility = normalizeVisibility(r.visibility);
  const rawData = r[dataKey];
  // allowed может отсутствовать в старом ответе — тогда судим по данным.
  const allowed = typeof r.allowed === 'boolean'
    ? r.allowed
    : rawData !== null && rawData !== undefined;
  if (!allowed) return { visibility, allowed: false, data: null };
  return { visibility, allowed: true, data: normalizeData(rawData) };
}

export function normalizeMemberProfile(raw: unknown): MemberProfile | null {
  const root = asRecord(raw);
  const profile = asRecord(root.profile ?? root);
  const card = normalizeMemberCard(profile.card ?? profile);
  if (!card) return null;
  const sections = asRecord(profile.sections);
  const friendship = normalizeFriendship(profile.friendship ?? card.friendship);
  const cardRaw = asRecord(profile.card ?? profile);
  // Дата регистрации может лежать рядом с карточкой, а не в ней.
  const createdAt = card.createdAt
    ?? asString(profile.createdAt ?? profile.created_at ?? root.createdAt ?? root.created_at);
  return {
    ...normalizeSteamFields(profile, root, cardRaw),
    card: { ...card, friendship, createdAt },
    friendship,
    friends: normalizeMemberCards(profile.friends ?? root.friends),
    sections: {
      lists: normalizeSection(sections.lists, 'items',
        (v) => normalizeListEntries(v)),
      activity: normalizeSection(sections.activity, 'items',
        (v) => normalizeActivity(v)),
      shikimori: normalizeSection(sections.shikimori, 'account',
        (v) => normalizeShikimoriAccount(v)),
      stats: normalizeSection(sections.stats, 'data',
        (v) => normalizeStats(v)),
    },
  };
}

function normalizeUser(raw: unknown): User | null {
  const r = asRecord(raw);
  const id = asString(r.id);
  const username = asString(r.username);
  if (!id || !username) return null;
  return {
    id,
    username,
    displayName: asString(r.displayName),
    statusLine: asString(r.statusLine),
    avatarUrl: asString(r.avatarUrl),
    role: normalizeRole(r.role),
    createdAt: asString(r.createdAt ?? r.created_at),
    shikimori: normalizeShikimoriAccount(r.shikimori),
  };
}

export function normalizeMyProfile(raw: unknown): MyProfile {
  const root = asRecord(raw);
  const profile = asRecord(root.profile ?? root);
  const user = normalizeUser(profile.user);
  return {
    ...normalizeSteamFields(profile, root, asRecord(profile.user)),
    achievementDefinitions: normalizeAchievementDefinitions(
      profile.achievement_definitions ?? profile.achievementDefinitions
      ?? root.achievement_definitions ?? root.achievementDefinitions,
    ),
    user,
    displayName: asString(profile.displayName) ?? user?.displayName ?? null,
    statusLine: asString(profile.statusLine) ?? user?.statusLine ?? null,
    privacy: normalizePrivacy(profile.privacy),
    shikimori: normalizeShikimoriAccount(profile.shikimori) ?? user?.shikimori ?? null,
    sync: normalizeSync(profile.sync),
    friends: normalizeMemberCards(profile.friends),
    incoming: normalizeMemberCards(profile.incoming),
    outgoing: normalizeMemberCards(profile.outgoing),
    lists: normalizeListEntries(profile.lists),
    activity: normalizeActivity(profile.activity),
    stats: normalizeStats(profile.stats),
  };
}

// --- ошибки ---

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

// --- запросы ---

export async function fetchMembers(query = ''): Promise<MemberCard[]> {
  const q = query.trim();
  const path = q ? `/api/members?q=${encodeURIComponent(q)}` : '/api/members';
  const data = await apiRequest<unknown>(path, { auth: true });
  const root = asRecord(data);
  return normalizeMemberCards(Array.isArray(data) ? data : root.members);
}

export async function fetchMemberProfile(id: string): Promise<MemberProfile | null> {
  const data = await apiRequest<unknown>(
    `/api/members/${encodeURIComponent(id)}/profile`,
    { auth: true },
  );
  return normalizeMemberProfile(data);
}

export async function fetchMyProfile(): Promise<MyProfile> {
  return normalizeMyProfile(await apiRequest<unknown>('/api/me/profile', { auth: true }));
}

export async function patchMyProfile(patch: ProfilePatch): Promise<{
  displayName: string | null;
  statusLine: string | null;
  privacy: PrivacySettings;
}> {
  const data = await apiRequest<unknown>('/api/me/profile', {
    method: 'PATCH', auth: true, body: patch,
  });
  const root = asRecord(data);
  const profile = asRecord(root.profile ?? root);
  return {
    displayName: asString(profile.displayName),
    statusLine: asString(profile.statusLine),
    privacy: normalizePrivacy(profile.privacy),
  };
}

export interface ShowcaseDraft {
  slotIndex: number;
  type: ShowcaseType;
  config: ShowcaseConfig;
}

/**
 * Сохранение витрин: PUT /api/profile/showcases, тело — snake_case контракта.
 * Ответ может вернуть обновлённые витрины/слоты, а может только ok — тогда
 * возвращаем отправленный набор, экран не теряет состояние.
 */
export async function saveShowcases(
  drafts: readonly ShowcaseDraft[],
): Promise<{ showcases: Showcase[]; showcaseSlotsTotal: number | null }> {
  const sorted = [...drafts].sort((a, b) => a.slotIndex - b.slotIndex);
  const data = await apiRequest<unknown>('/api/profile/showcases', {
    method: 'PUT',
    auth: true,
    body: {
      showcases: sorted.map((draft) => ({
        slot_index: draft.slotIndex,
        type: draft.type,
        // Нормализуем на отправке: любимые — массив id, остальные — {}.
        config: normalizeShowcaseConfig(draft.type, draft.config),
      })),
    },
  });
  const root = asRecord(data);
  const profile = asRecord(root.profile ?? root);
  const returned = normalizeShowcases(profile.showcases ?? root.showcases);
  const slotsRaw = profile.showcase_slots_total ?? profile.showcaseSlotsTotal
    ?? root.showcase_slots_total ?? root.showcaseSlotsTotal;
  return {
    showcases: returned.length > 0 || sorted.length === 0
      ? returned
      : sorted.map((draft) => ({ ...draft, source: null })),
    showcaseSlotsTotal: slotsRaw === null || slotsRaw === undefined
      ? null
      : Math.max(0, Math.floor(asNumber(slotsRaw))),
  };
}

export async function sendFriendRequest(userId: string): Promise<void> {
  await apiRequest('/api/friends/requests', {
    method: 'POST', auth: true, body: { userId },
  });
}

export async function acceptFriendRequest(userId: string): Promise<void> {
  await apiRequest(`/api/friends/requests/${encodeURIComponent(userId)}/accept`, {
    method: 'POST', auth: true,
  });
}

export async function declineFriendRequest(userId: string): Promise<void> {
  await apiRequest(`/api/friends/requests/${encodeURIComponent(userId)}/decline`, {
    method: 'POST', auth: true,
  });
}

export async function cancelFriendRequest(userId: string): Promise<void> {
  await apiRequest(`/api/friends/requests/${encodeURIComponent(userId)}`, {
    method: 'DELETE', auth: true,
  });
}

export async function removeFriend(userId: string): Promise<void> {
  await apiRequest(`/api/friends/${encodeURIComponent(userId)}`, {
    method: 'DELETE', auth: true,
  });
}

/** Единая точка действий дружбы для кнопок на всех экранах. */
export function performFriendAction(action: FriendAction, userId: string): Promise<void> {
  switch (action) {
    case 'send': return sendFriendRequest(userId);
    case 'cancel': return cancelFriendRequest(userId);
    case 'accept': return acceptFriendRequest(userId);
    case 'decline': return declineFriendRequest(userId);
    case 'remove': return removeFriend(userId);
  }
}

export async function fetchMyLists(): Promise<ListEntry[]> {
  const data = await apiRequest<unknown>('/api/me/lists', { auth: true });
  const root = asRecord(data);
  return normalizeListEntries(Array.isArray(data) ? data : (root.lists ?? root.items));
}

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

export async function syncMyLists(): Promise<{ sync: SyncInfo; result: Raw }> {
  const data = await apiRequest<unknown>('/api/me/lists/sync', {
    method: 'POST', auth: true,
  });
  const root = asRecord(data);
  return { sync: normalizeSync(root.sync), result: asRecord(root.result) };
}

// --- названия тайтлов из каталога для списков/активности ---

export interface CatalogTitleRef {
  name: string;
  posterUrl: string | null;
}

export function catalogTitleMap(
  items: readonly CanonicalTitle[],
  wanted?: ReadonlySet<number>,
): Map<number, CatalogTitleRef> {
  const map = new Map<number, CatalogTitleRef>();
  for (const item of items) {
    if (!item || typeof item.shikimoriId !== 'number') continue;
    if (wanted && !wanted.has(item.shikimoriId)) continue;
    map.set(item.shikimoriId, {
      name: titleName(item.titles),
      posterUrl: typeof item.posterUrl === 'string' ? item.posterUrl : null,
    });
  }
  return map;
}

/**
 * Постеры и названия для списков: индекс каталога постранично, пока не
 * найдутся все нужные ID или каталог не кончится. Тайтла в каталоге нет —
 * экран покажет «Аниме #<id>» со ссылкой; ошибка каталога списки не роняет.
 */
export async function fetchCatalogTitleMap(
  ids: readonly number[],
): Promise<Map<number, CatalogTitleRef>> {
  const wanted = new Set(ids.filter((id) => Number.isSafeInteger(id) && id > 0));
  const found = new Map<number, CatalogTitleRef>();
  if (wanted.size === 0) return found;
  let offset = 0;
  // Первая страница — большой лимит; если backend его режет, размер страницы
  // подскажет ответ, дальше идём его шагом. Потолок страниц — от зацикливания.
  for (let page = 0; page < 40 && found.size < wanted.size; page += 1) {
    let data;
    try {
      data = await fetchCatalog({ limit: page === 0 ? 2000 : 500, offset });
    } catch {
      if (page > 0) break;
      try {
        data = await fetchCatalog({ limit: 60, offset: 0 });
      } catch {
        return found;
      }
    }
    const items = Array.isArray(data.items) ? data.items : [];
    for (const [id, ref] of catalogTitleMap(items, wanted)) found.set(id, ref);
    offset += items.length;
    if (items.length === 0 || offset >= (data.total ?? 0)) break;
  }
  return found;
}
