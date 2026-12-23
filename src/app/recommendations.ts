// Рекомендации AnHub (0N2-114): локальный алгоритм без внешнего ML.
// Сигналы (свои списки, feedback, списки друзей) отдаёт backend одним
// запросом, каталог берётся из локального снимка IndexedDB
// (catalog-cache.ts), скоринг считается в браузере.
//
// Контракт backend:
//   GET    /api/me/recommendations/signals
//          -> { lists: ListEntry[],
//               feedback: [{ shikimoriId, kind: 'hidden' | 'not_interested',
//                            createdAt, updatedAt }],
//               friends: [{ id, username, displayName, avatarUrl,
//                           entries: ListEntry[] }] }
//   PUT    /api/me/recommendations/feedback/:shikimoriId { kind }
//          -> { feedback: { shikimoriId, kind, createdAt, updatedAt } }
//   DELETE /api/me/recommendations/feedback/:shikimoriId (идемпотентен)
// Весь feedback приходит одним запросом signals: вид «Скрытые»
// (?view=hidden) строится из тех же сигналов и снимка каталога,
// отдельного обращения за скрытыми нет.
// Приватность друзей уже применена на сервере: клиент видит только
// присланные entries и не пытается восстановить закрытое.
//
// Производительность на каталоге 10k+: один проход по снимку собирает
// профильные тайтлы (свои списки + «не интересно», нужны жанры) и ссылки
// на кандидатов; дальше скоринг кандидатов с bounded top-N пулами на
// витрину (пул = limit * число витрин, чтобы хватило на дедуп между
// витринами и разнообразие) — полной сортировки каталога нет, память
// O(N) ссылок + O(limit) на витрину. Отбор из пула — жадный, со штрафом
// за повтор жанров и типа (разнообразие), пул маленький (десятки).
import { apiRequest } from './api';
import { titleName, visibleRating, type CanonicalTitle } from './catalog';
import {
  displayNameOf, normalizeListEntries, type ListEntry, type ListStatus,
} from './social';

// --- типы контракта ---

export type FeedbackKind = 'hidden' | 'not_interested';

export interface RecommendationFeedback {
  shikimoriId: number;
  kind: FeedbackKind;
  /** Момент первой реакции (backend сохраняет при смене вида). */
  createdAt?: string | null;
  /** Момент последней реакции: по нему сортируется вид «Скрытые». */
  updatedAt?: string | null;
}

export interface FriendSignal {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  entries: ListEntry[];
}

export interface RecommendationSignals {
  lists: ListEntry[];
  feedback: RecommendationFeedback[];
  friends: FriendSignal[];
}

export type RecommendationShelfId =
  | 'personal' | 'friends' | 'popular' | 'new' | 'upcoming';

export interface RecommendationItem {
  title: CanonicalTitle;
  score: number;
  /** Человеческое объяснение, почему тайтл в витрине. */
  reason: string;
  /** Друзья из присланных entries (только витрина друзей). */
  friendNames: string[];
  friendCount: number;
}

export interface RecommendationShelf {
  id: RecommendationShelfId;
  title: string;
  items: RecommendationItem[];
}

export interface RecommendationsResult {
  shelves: RecommendationShelf[];
  /**
   * Холодный старт: персональная витрина честно заполнена популярным и
   * новым. 'no-lists' — списков нет, 'no-profile' — списки есть, но их
   * тайтлов нет в снимке каталога и жанровый профиль не построить.
   */
  coldStart: 'no-lists' | 'no-profile' | null;
  /** Жанры с наибольшим положительным весом профиля (для подписи). */
  topGenres: string[];
}

export interface RecommendationOptions {
  /** Карточек на витрину. */
  limit?: number;
  /** Текущий год для «новинок»; тесты подставляют свой. */
  currentYear?: number;
}

// --- нормализация ответа (защита от мусора, как в social.ts) ---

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

function asShikimoriId(value: unknown): number | null {
  const n = typeof value === 'string' && /^\d+$/.test(value.trim())
    ? Number(value.trim())
    : value;
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function isFeedbackKind(value: unknown): value is FeedbackKind {
  return value === 'hidden' || value === 'not_interested';
}

/** Валидная дата-время строкой или null: мусорная дата не показывается. */
function asTimestamp(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text && Number.isFinite(Date.parse(text)) ? text : null;
}

export function normalizeFeedback(raw: unknown): RecommendationFeedback[] {
  const byId = new Map<number, RecommendationFeedback>();
  for (const item of asArray(raw)) {
    const r = asRecord(item);
    const shikimoriId = asShikimoriId(r.shikimoriId);
    if (shikimoriId === null || !isFeedbackKind(r.kind)) continue;
    // Последняя запись побеждает: «не интересно» после «скрыть» сильнее.
    // Timestamps сохраняются: вид «Скрытые» сортирует по updatedAt и
    // показывает дату реакции.
    byId.set(shikimoriId, {
      shikimoriId,
      kind: r.kind,
      createdAt: asTimestamp(r.createdAt),
      updatedAt: asTimestamp(r.updatedAt),
    });
  }
  return [...byId.values()];
}

export function normalizeFriendSignals(raw: unknown): FriendSignal[] {
  const byId = new Map<string, FriendSignal>();
  for (const item of asArray(raw)) {
    const r = asRecord(item);
    const id = asString(r.id);
    const username = asString(r.username) ?? asString(r.displayName);
    if (!id || !username) continue;
    const avatarUrl = asString(r.avatarUrl);
    byId.set(id, {
      id,
      username,
      displayName: asString(r.displayName),
      avatarUrl: avatarUrl && /^https?:\/\//i.test(avatarUrl) ? avatarUrl : null,
      entries: normalizeListEntries(r.entries),
    });
  }
  return [...byId.values()];
}

export function normalizeRecommendationSignals(raw: unknown): RecommendationSignals {
  const root = asRecord(raw);
  return {
    lists: normalizeListEntries(root.lists),
    feedback: normalizeFeedback(root.feedback),
    friends: normalizeFriendSignals(root.friends),
  };
}

// --- запросы ---

export async function fetchRecommendationSignals(): Promise<RecommendationSignals> {
  const data = await apiRequest<unknown>('/api/me/recommendations/signals', { auth: true });
  return normalizeRecommendationSignals(data);
}

export async function putRecommendationFeedback(
  shikimoriId: number,
  kind: FeedbackKind,
): Promise<RecommendationFeedback | null> {
  const data = await apiRequest<unknown>(
    `/api/me/recommendations/feedback/${shikimoriId}`,
    { method: 'PUT', auth: true, body: { kind } },
  );
  // Серверная запись с честными timestamps; старый ответ без неё — null,
  // страница оставит оптимистичную дату.
  const saved = normalizeFeedback([asRecord(data).feedback]);
  return saved[0]?.shikimoriId === shikimoriId ? saved[0] : null;
}

export async function deleteRecommendationFeedback(shikimoriId: number): Promise<void> {
  await apiRequest(`/api/me/recommendations/feedback/${shikimoriId}`, {
    method: 'DELETE', auth: true,
  });
}

// --- вид «Скрытые» (?view=hidden) ---

export type RecommendationsView = 'shelves' | 'hidden';

/** Только view=hidden открывает скрытые, остальной мусор — подборки. */
export function parseRecommendationsView(value: unknown): RecommendationsView {
  return value === 'hidden' ? 'hidden' : 'shelves';
}

export type HiddenFeedbackFilter = 'all' | FeedbackKind;

export interface HiddenFeedbackItem {
  feedback: RecommendationFeedback;
  /** null — тайтла нет в снимке каталога: карточка-заглушка с «Вернуть». */
  title: CanonicalTitle | null;
  /** Статус в своём списке, если тайтл там есть: возврат в подборки его не вернёт. */
  listStatus: ListStatus | null;
}

export interface HiddenFeedbackCounts {
  all: number;
  hidden: number;
  notInterested: number;
}

export function hiddenFeedbackCounts(
  feedback: readonly RecommendationFeedback[],
): HiddenFeedbackCounts {
  let hidden = 0;
  let notInterested = 0;
  for (const item of feedback) {
    if (item.kind === 'hidden') hidden += 1;
    else notInterested += 1;
  }
  return { all: feedback.length, hidden, notInterested };
}

/**
 * Скрытые для вида ?view=hidden: весь feedback из сигналов, тайтлы и
 * статусы своих списков подтягиваются из уже загруженного снимка и тех
 * же сигналов. Порядок — сначала недавние реакции (updatedAt по
 * убыванию), записи без даты в конце, тай-брейк по id.
 */
export function buildHiddenFeedbackItems(
  items: readonly CanonicalTitle[],
  signals: RecommendationSignals,
): HiddenFeedbackItem[] {
  const titlesById = new Map<number, CanonicalTitle>();
  for (const title of items) {
    if (title && typeof title.shikimoriId === 'number'
      && !titlesById.has(title.shikimoriId)) {
      titlesById.set(title.shikimoriId, title);
    }
  }
  const statusById = new Map<number, ListStatus>();
  for (const entry of signals.lists) statusById.set(entry.shikimoriId, entry.status);
  const stamp = (feedback: RecommendationFeedback): number => {
    const parsed = feedback.updatedAt ? Date.parse(feedback.updatedAt) : NaN;
    return Number.isFinite(parsed) ? parsed : -Infinity;
  };
  return signals.feedback
    .map((feedback) => ({
      feedback,
      title: titlesById.get(feedback.shikimoriId) ?? null,
      listStatus: statusById.get(feedback.shikimoriId) ?? null,
    }))
    .sort((a, b) => {
      const byDate = stamp(b.feedback) - stamp(a.feedback);
      return byDate !== 0 && Number.isFinite(byDate)
        ? byDate
        : a.feedback.shikimoriId - b.feedback.shikimoriId;
    });
}

export function filterHiddenFeedbackItems(
  items: readonly HiddenFeedbackItem[],
  filter: HiddenFeedbackFilter,
): HiddenFeedbackItem[] {
  return filter === 'all'
    ? [...items]
    : items.filter((item) => item.feedback.kind === filter);
}

/** Подпись бейджа реакции на карточке скрытого. */
export function feedbackKindLabel(kind: FeedbackKind): string {
  return kind === 'hidden' ? 'Скрыто' : 'Не интересно';
}

const feedbackDateFormat = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'long', year: 'numeric',
});

/** Дата реакции для карточки скрытого; без валидной даты — null. */
export function feedbackDateLabel(feedback: RecommendationFeedback): string | null {
  if (!feedback.updatedAt) return null;
  const date = new Date(feedback.updatedAt);
  return Number.isFinite(date.getTime()) ? feedbackDateFormat.format(date) : null;
}

// --- оптимистичный feedback: правки и откаты только по своему id ---

/** Вставить или заменить запись одного тайтла, чужие записи не трогаются. */
export function upsertFeedbackEntry(
  feedback: readonly RecommendationFeedback[],
  entry: RecommendationFeedback,
): RecommendationFeedback[] {
  return [
    ...feedback.filter((item) => item.shikimoriId !== entry.shikimoriId),
    entry,
  ];
}

export function removeFeedbackEntry(
  feedback: readonly RecommendationFeedback[],
  shikimoriId: number,
): RecommendationFeedback[] {
  return feedback.filter((item) => item.shikimoriId !== shikimoriId);
}

/**
 * Откат неудавшегося PUT одного тайтла: прежняя запись возвращается,
 * только если текущая всё ещё та самая оптимистичная (тот же вид).
 * Параллельные правки других тайтлов и более поздняя смена вида этого
 * тайтла откатом не затираются.
 */
export function rollbackFeedbackPut(
  feedback: readonly RecommendationFeedback[],
  shikimoriId: number,
  optimisticKind: FeedbackKind,
  previous: RecommendationFeedback | null,
): RecommendationFeedback[] {
  const current = feedback.find((item) => item.shikimoriId === shikimoriId);
  if (!current || current.kind !== optimisticKind) return [...feedback];
  return previous
    ? upsertFeedbackEntry(feedback, previous)
    : removeFeedbackEntry(feedback, shikimoriId);
}

/**
 * Откат неудавшегося DELETE («Вернуть»/отмена): запись возвращается,
 * только если тайтл всё ещё без реакции; параллельная новая реакция
 * того же тайтла не затирается.
 */
export function rollbackFeedbackDelete(
  feedback: readonly RecommendationFeedback[],
  previous: RecommendationFeedback,
): RecommendationFeedback[] {
  return feedback.some((item) => item.shikimoriId === previous.shikimoriId)
    ? [...feedback]
    : [...feedback, previous];
}

// --- вкусовой профиль ---

/**
 * Вес записи списка для жанрового профиля: просмотренное/смотрю с высокой
 * оценкой — сильный позитив, брошенное и низкая оценка — негатив,
 * запланированное — слабый сигнал интереса (сам тайтл при этом из
 * рекомендаций исключён: он уже в списке).
 */
export function entryTasteWeight(entry: Pick<ListEntry, 'status' | 'score'>): number {
  const { status, score } = entry;
  if (status === 'dropped') {
    // Бросил — негатив даже при высокой оценке: не зашло.
    if (score === null) return -1;
    return Math.max(-1.3, -0.55 - Math.max(0, 6 - score) * 0.12);
  }
  if (score === null) {
    const base: Record<ListStatus, number> = {
      completed: 0.75, watching: 0.55, planned: 0.25, on_hold: 0.05, dropped: -1,
    };
    return base[status];
  }
  // Оценка вокруг нейтральных 6: 10 -> +1.6, 8 -> +0.8, 4 -> -0.8.
  const centered = Math.max(-1.6, Math.min(1.6, (score - 6) / 2.5));
  const multiplier: Record<ListStatus, number> = {
    completed: 1, watching: 0.85, on_hold: 0.45, planned: 0.3, dropped: 1,
  };
  return centered * multiplier[status];
}

/** Вес «не интересно» для жанров: сильный негатив, сильнее одного брошенного. */
const NOT_INTERESTED_WEIGHT = -0.9;

interface TasteProfile {
  /** Нормализованные (L2) веса жанров по ключу в нижнем регистре. */
  genreWeights: Map<string, number>;
  /** Отображаемое имя жанра по ключу. */
  genreNames: Map<string, string>;
  /** Нормализованные веса типов (tv/movie/...). */
  typeWeights: Map<string, number>;
  topGenres: string[];
  usable: boolean;
}

/**
 * Ключ жанра с кэшем: различных жанров в каталоге десятки, а genreKey
 * зовётся для каждого жанра каждого кандидата (десятки тысяч раз на
 * полном каталоге) — trim/toLowerCase с аллокацией там лишние.
 */
const genreKeyCache = new Map<string, string>();

function genreKey(genre: string): string {
  let key = genreKeyCache.get(genre);
  if (key === undefined) {
    key = genre.trim().toLowerCase();
    // Страховка от мусора в снимке: кэш не растёт бесконечно.
    if (genreKeyCache.size < 512) genreKeyCache.set(genre, key);
  }
  return key;
}

function normalizeVector(weights: Map<string, number>): Map<string, number> {
  let sumSquares = 0;
  for (const value of weights.values()) sumSquares += value * value;
  if (sumSquares === 0) return new Map();
  const norm = Math.sqrt(sumSquares);
  const result = new Map<string, number>();
  for (const [key, value] of weights) result.set(key, value / norm);
  return result;
}

function buildTasteProfile(
  signals: RecommendationSignals,
  profileTitles: Map<number, CanonicalTitle>,
): TasteProfile {
  const genreRaw = new Map<string, number>();
  const genreNames = new Map<string, string>();
  const typeRaw = new Map<string, number>();
  let usable = false;

  const addTitle = (title: CanonicalTitle, weight: number) => {
    if (weight === 0) return;
    const genres = (title.genres ?? []).filter((g) => typeof g === 'string' && g.trim());
    // Делим на sqrt(числа жанров): тайтл с пятью жанрами не должен весить
    // в пять раз больше тайтла с одним, но каждый жанр всё же слышен.
    const perGenre = weight / Math.sqrt(Math.max(1, genres.length));
    for (const genre of genres) {
      const key = genreKey(genre);
      genreRaw.set(key, (genreRaw.get(key) ?? 0) + perGenre);
      if (!genreNames.has(key)) genreNames.set(key, genre.trim());
    }
    if (title.type) {
      const type = title.type.toLowerCase();
      typeRaw.set(type, (typeRaw.get(type) ?? 0) + weight);
    }
    if (genres.length > 0 && Math.abs(weight) >= 0.2) usable = true;
  };

  const ownIds = new Set<number>();
  for (const entry of signals.lists) {
    ownIds.add(entry.shikimoriId);
    const title = profileTitles.get(entry.shikimoriId);
    if (title) addTitle(title, entryTasteWeight(entry));
  }
  for (const feedback of signals.feedback) {
    // «Скрыть» жанры не штрафует — только убирает тайтл. «Не интересно»
    // штрафует жанры в текущем пересчёте; тайтл из своих списков не
    // штрафуем второй раз поверх его записи.
    if (feedback.kind !== 'not_interested' || ownIds.has(feedback.shikimoriId)) continue;
    const title = profileTitles.get(feedback.shikimoriId);
    if (title) addTitle(title, NOT_INTERESTED_WEIGHT);
  }

  const genreWeights = normalizeVector(genreRaw);
  const topGenres = [...genreWeights.entries()]
    // Порог выше слабого planned-сигнала: подпись профиля не должна
    // называть любимым жанр, который только запланирован.
    .filter(([, weight]) => weight > 0.2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([key]) => genreNames.get(key) ?? key);
  return {
    genreWeights,
    genreNames,
    typeWeights: normalizeVector(typeRaw),
    topGenres,
    usable: usable && genreWeights.size > 0,
  };
}

/** Косинус-подобное совпадение жанров кандидата с профилем: [-1, 1]. */
function genreAffinity(profile: TasteProfile, title: CanonicalTitle): number {
  const genres = title.genres ?? [];
  if (genres.length === 0 || profile.genreWeights.size === 0) return 0;
  let sum = 0;
  for (const genre of genres) {
    if (typeof genre === 'string') sum += profile.genreWeights.get(genreKey(genre)) ?? 0;
  }
  return sum / Math.sqrt(genres.length);
}

function typeAffinity(profile: TasteProfile, title: CanonicalTitle): number {
  if (!title.type) return 0;
  // Типы каталога уже в нижнем регистре: прямой get без аллокации,
  // toLowerCase только как запасной путь.
  return profile.typeWeights.get(title.type)
    ?? profile.typeWeights.get(title.type.toLowerCase())
    ?? 0;
}

/** Жанры кандидата, которые профиль любит, сильнейшие первыми. */
function matchedGenres(profile: TasteProfile, title: CanonicalTitle): string[] {
  return (title.genres ?? [])
    .filter((genre) => typeof genre === 'string' && genre.trim())
    .map((genre) => ({
      name: profile.genreNames.get(genreKey(genre)) ?? genre.trim(),
      weight: profile.genreWeights.get(genreKey(genre)) ?? 0,
    }))
    .filter((item) => item.weight > 0.05)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 2)
    .map((item) => item.name);
}

// --- сигнал друзей ---

interface FriendAggregate {
  score: number;
  names: string[];
  count: number;
  watching: boolean;
}

/** Вклад записи друга: смотрит/просмотрел — позитив, бросил/низкая оценка — негатив. */
export function friendEntryWeight(entry: Pick<ListEntry, 'status' | 'score'>): number {
  const { status, score } = entry;
  if (status === 'dropped') return -0.8;
  if (score !== null && score <= 4) return -0.3;
  const base: Record<ListStatus, number> = {
    watching: 0.9, completed: 0.75, planned: 0.45, on_hold: 0.25, dropped: -0.8,
  };
  let weight = base[status];
  if (score !== null) {
    if (score >= 8) weight += 0.35;
    else if (score >= 7) weight += 0.15;
    else if (score === 5) weight *= 0.3;
  }
  return weight;
}

function aggregateFriends(signals: RecommendationSignals): Map<number, FriendAggregate> {
  interface Contribution { weight: number; name: string; watching: boolean }
  const byTitle = new Map<number, Contribution[]>();
  for (const friend of signals.friends) {
    const name = displayNameOf(friend);
    for (const entry of friend.entries) {
      const list = byTitle.get(entry.shikimoriId) ?? [];
      list.push({
        weight: friendEntryWeight(entry),
        name,
        watching: entry.status === 'watching',
      });
      byTitle.set(entry.shikimoriId, list);
    }
  }
  const result = new Map<number, FriendAggregate>();
  for (const [shikimoriId, contributions] of byTitle) {
    const positive = contributions
      .filter((c) => c.weight > 0)
      .sort((a, b) => b.weight - a.weight);
    if (positive.length === 0) continue;
    // Убывающая отдача: второй и третий друг добавляют меньше первого.
    let score = 0;
    positive.forEach((contribution, index) => {
      score += contribution.weight / (1 + index * 0.7);
    });
    for (const contribution of contributions) {
      if (contribution.weight < 0) score += contribution.weight * 0.6;
    }
    if (score <= 0.15) continue;
    result.set(shikimoriId, {
      score,
      names: positive.map((c) => c.name),
      count: positive.length,
      watching: positive.some((c) => c.watching),
    });
  }
  return result;
}

function friendWord(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return 'друг';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'друга';
  return 'друзей';
}

function friendReason(aggregate: FriendAggregate): string {
  const shown = aggregate.names.slice(0, 2);
  const rest = aggregate.count - shown.length;
  const who = rest > 0 ? `${shown.join(', ')} и ещё ${rest}` : shown.join(', ');
  if (aggregate.count === 1) {
    return aggregate.watching ? `Смотрит ${who}` : `В списке у друга: ${who}`;
  }
  return aggregate.watching
    ? `Смотрят ${aggregate.count} ${friendWord(aggregate.count)}: ${who}`
    : `В списках у ${aggregate.count} ${friendWord(aggregate.count)}: ${who}`;
}

// --- bounded top-N пул ---

/**
 * Код причины вместо готовой строки: matchedGenres и текст причины
 * считаются только для отобранных в витрины карточек (десятки), а не
 * для всех кандидатов каталога (десятки тысяч). Раньше причина строилась
 * до TopPool для каждого тайтла и съедала большую часть времени
 * buildRecommendations на полном каталоге.
 */
const REASON_PERSONAL = 0;
const REASON_COLD_NEW = 1;
const REASON_RATING = 2;
const REASON_FRIENDS = 3;
const REASON_NEW = 4;
const REASON_UPCOMING = 5;
type ReasonCode =
  | typeof REASON_PERSONAL | typeof REASON_COLD_NEW | typeof REASON_RATING
  | typeof REASON_FRIENDS | typeof REASON_NEW | typeof REASON_UPCOMING;

interface ScoredCandidate {
  title: CanonicalTitle;
  score: number;
  reasonCode: ReasonCode;
  friend: FriendAggregate | null;
}

/** Детерминированный порядок: счёт, рейтинг, год, id. */
function isBetter(
  titleA: CanonicalTitle, scoreA: number,
  titleB: CanonicalTitle, scoreB: number,
): boolean {
  if (scoreA !== scoreB) return scoreA > scoreB;
  const ratingA = visibleRating(titleA.rating) ?? -1;
  const ratingB = visibleRating(titleB.rating) ?? -1;
  if (ratingA !== ratingB) return ratingA > ratingB;
  const yearA = titleA.year ?? -1;
  const yearB = titleB.year ?? -1;
  if (yearA !== yearB) return yearA > yearB;
  return titleA.shikimoriId < titleB.shikimoriId;
}

function candidateIsBetter(a: ScoredCandidate, b: ScoredCandidate): boolean {
  return isBetter(a.title, a.score, b.title, b.score);
}

/**
 * Пул лучших кандидатов фиксированной ёмкости: худший элемент известен,
 * большинство кандидатов отсекается одним сравнением с порогом, полной
 * сортировки каталога нет. Ёмкость мала (десятки), пересчёт худшего при
 * замене — линейный по пулу. Отсечённый кандидат объект не аллоцирует:
 * offer принимает примитивы и сравнивает с порогом до создания записи.
 */
class TopPool {
  private items: ScoredCandidate[] = [];
  private worstIndex = -1;

  constructor(private readonly capacity: number) {}

  offer(
    title: CanonicalTitle,
    score: number,
    reasonCode: ReasonCode,
    friend: FriendAggregate | null = null,
  ): void {
    if (this.capacity <= 0) return;
    if (this.items.length < this.capacity) {
      this.items.push({ title, score, reasonCode, friend });
      if (this.items.length === this.capacity) this.recomputeWorst();
      return;
    }
    if (this.worstIndex < 0) this.recomputeWorst();
    const worst = this.items[this.worstIndex];
    if (isBetter(title, score, worst.title, worst.score)) {
      worst.title = title;
      worst.score = score;
      worst.reasonCode = reasonCode;
      worst.friend = friend;
      this.recomputeWorst();
    }
  }

  private recomputeWorst(): void {
    this.worstIndex = 0;
    for (let i = 1; i < this.items.length; i += 1) {
      if (candidateIsBetter(this.items[this.worstIndex], this.items[i])) {
        this.worstIndex = i;
      }
    }
  }

  /** Пул по убыванию счёта (сортируются только десятки элементов пула). */
  sorted(): ScoredCandidate[] {
    return this.items.slice().sort((a, b) => (
      candidateIsBetter(a, b) ? -1 : candidateIsBetter(b, a) ? 1 : 0
    ));
  }
}

/** Текст причины отобранной карточки: единственный вызов matchedGenres. */
function buildReason(candidate: ScoredCandidate, profile: TasteProfile): string {
  switch (candidate.reasonCode) {
    case REASON_PERSONAL: {
      const matched = matchedGenres(profile, candidate.title);
      return matched.length > 0
        ? `Совпадает с вашими вкусами: ${matched.join(', ')}`
        : ratingReason(candidate.title);
    }
    case REASON_COLD_NEW:
      // Год и число рейтинга уже в мете и бейдже карточки.
      return 'Недавний выход в каталоге';
    case REASON_FRIENDS:
      return candidate.friend ? friendReason(candidate.friend) : ratingReason(candidate.title);
    case REASON_NEW:
      // Год и статус уже в мете карточки, причина говорит, чем свеж.
      return candidate.title.status === 'ongoing'
        ? 'Новые серии ещё выходят'
        : 'Один из самых свежих тайтлов подборки';
    case REASON_UPCOMING: {
      // Год и «Анонс» уже в мете карточки; без года причина честно
      // говорит, что дата ещё не объявлена.
      const noYear = candidate.title.year === null
        ? ', год пока не объявлен' : '';
      if (candidate.friend) {
        return `${friendReason(candidate.friend)}. Выход ещё впереди${noYear}`;
      }
      const matched = matchedGenres(profile, candidate.title);
      return matched.length > 0
        ? `Выход ещё впереди${noYear}. Совпадает с вашими вкусами: ${matched.join(', ')}`
        : `Выход ещё впереди${noYear}`;
    }
    default:
      return ratingReason(candidate.title);
  }
}

/**
 * Жадный отбор из пула с разнообразием и дедупом между витринами:
 * повтор жанров и типа уже отобранных штрафует кандидата, тайтлы из
 * предыдущих витрин пропускаются (пул с запасом даёт замену). Причина
 * и имена друзей материализуются только для отобранных карточек.
 */
function selectDiverse(
  pool: ScoredCandidate[],
  limit: number,
  alreadyShown: Set<number>,
  profile: TasteProfile,
): RecommendationItem[] {
  const remaining = pool
    .filter((c) => !alreadyShown.has(c.title.shikimoriId))
    .map((candidate) => ({
      candidate,
      genreKeys: (candidate.title.genres ?? [])
        .filter((g) => typeof g === 'string' && g.trim())
        .map(genreKey),
      typeKey: candidate.title.type ? candidate.title.type.toLowerCase() : null,
    }));
  const selected: RecommendationItem[] = [];
  const genreCounts = new Map<string, number>();
  const typeCounts = new Map<string, number>();
  while (selected.length < limit && remaining.length > 0) {
    let bestIndex = 0;
    let bestAdjusted = -Infinity;
    for (let i = 0; i < remaining.length; i += 1) {
      const { candidate, genreKeys, typeKey } = remaining[i];
      let genrePenalty = 0;
      for (const key of genreKeys) genrePenalty += genreCounts.get(key) ?? 0;
      genrePenalty = (genrePenalty / Math.sqrt(Math.max(1, genreKeys.length))) * 0.45;
      const typePenalty = typeKey ? (typeCounts.get(typeKey) ?? 0) * 0.2 : 0;
      const adjusted = candidate.score - genrePenalty - typePenalty;
      if (adjusted > bestAdjusted
        || (adjusted === bestAdjusted
          && candidateIsBetter(candidate, remaining[bestIndex].candidate))) {
        bestAdjusted = adjusted;
        bestIndex = i;
      }
    }
    const [{ candidate: picked, genreKeys: pickedGenreKeys, typeKey: pickedTypeKey }] =
      remaining.splice(bestIndex, 1);
    selected.push({
      title: picked.title,
      score: picked.score,
      reason: buildReason(picked, profile),
      friendNames: picked.friend ? picked.friend.names.slice(0, 2) : [],
      friendCount: picked.friend ? picked.friend.count : 0,
    });
    alreadyShown.add(picked.title.shikimoriId);
    for (const key of pickedGenreKeys) {
      genreCounts.set(key, (genreCounts.get(key) ?? 0) + 1);
    }
    if (pickedTypeKey) {
      typeCounts.set(pickedTypeKey, (typeCounts.get(pickedTypeKey) ?? 0) + 1);
    }
  }
  return selected;
}

// --- скоринг витрин ---

function ratingComponent(title: CanonicalTitle): number {
  const rating = visibleRating(title.rating);
  if (rating === null) return -0.3;
  return Math.max(-1.2, Math.min(1.2, (rating - 7) / 2));
}

/** min(0.3, log1p(n) * 0.12) для n=0..64: log1p на каждого кандидата лишний. */
const RELEASE_AVAILABILITY = Array.from(
  { length: 65 },
  (_, n) => Math.min(0.3, Math.log1p(n) * 0.12),
);

function availabilityComponent(title: CanonicalTitle): number {
  // Релизы — только внутренний сигнал «есть что смотреть»; источник и
  // число релизов в UI не показываются.
  const releases = title.releaseCount ?? title.releases?.length ?? 0;
  let score = releases > 0 ? RELEASE_AVAILABILITY[Math.min(releases, 64)] : -1.2;
  if (title.status === 'ongoing') score += 0.15;
  if (title.status === 'anons') score -= 1.2;
  return score;
}

function ratingReason(title: CanonicalTitle): string {
  // Число рейтинга уже на бейдже постера, причина его не дублирует.
  return visibleRating(title.rating) !== null
    ? 'Высокие оценки зрителей'
    : 'Доступно для просмотра в каталоге';
}

/**
 * Сильный сигнал анонса без близкого года: жанровый вкус, друг в
 * списках или высокий рейтинг зрителей. Без него анонс без года,
 * далёкого или прошлого года в «Скоро выйдет» не попадает: одного
 * факта анонса мало, таких в каталоге сотни.
 */
function hasStrongUpcomingSignal(
  title: CanonicalTitle,
  genre: number,
  friend: FriendAggregate | null,
): boolean {
  if (genre >= 0.3) return true;
  if (friend && friend.score >= 0.4) return true;
  const rating = visibleRating(title.rating);
  return rating !== null && rating >= 8.5;
}

/**
 * Счёт анонса для «Скоро выйдет» или null, если тайтл в витрину не
 * проходит. Ближайший год (текущий и следующий) проходит всегда и
 * идёт первым; без года только сильные сигналы; далёкий и прошлый
 * год только сильные и с таким понижением яруса, что наверху витрины
 * они не окажутся, пока есть ближайшие анонсы. Штрафа за отсутствие
 * релизов нет: у анонса их и не должно быть.
 */
function upcomingScore(
  title: CanonicalTitle,
  genre: number,
  type: number,
  rating: number,
  friend: FriendAggregate | null,
  currentYear: number,
): number | null {
  const personal = genre * 3 + type * 0.4 + rating * 0.7
    + (friend ? friend.score * 2 : 0);
  const year = title.year !== null && Number.isFinite(title.year)
    ? title.year : null;
  if (year === currentYear) return personal + 1.2;
  if (year === currentYear + 1) return personal + 0.8;
  if (!hasStrongUpcomingSignal(title, genre, friend)) return null;
  if (year === null) return personal - 1;
  // Далёкий будущий и просроченный анонс: заполняют хвост витрины,
  // но не обходят ближайший год даже с максимальными сигналами.
  return personal - 10;
}

/**
 * Кэш результата по идентичности входов: тот же массив items и тот же
 * объект signals (страница пересобирает signals новым объектом при
 * каждой реакции, снимок каталога между разделами держится в памяти)
 * не пересчитывают витрины повторно. Входы считаются неизменяемыми:
 * мутация массива или сигналов на месте кэш не увидит.
 */
const recommendationsCache = new WeakMap<
  readonly CanonicalTitle[],
  WeakMap<RecommendationSignals, Map<string, RecommendationsResult>>
>();

/**
 * Построить витрины рекомендаций по снимку каталога и сигналам.
 * Анонсы только в «Скоро выйдет» после основных витрин.
 * Исключаются из всех витрин: все свои list entries (watching, planned,
 * completed, on_hold, dropped) и весь feedback (hidden, not_interested).
 */
export function buildRecommendations(
  items: readonly CanonicalTitle[],
  signals: RecommendationSignals,
  options: RecommendationOptions = {},
): RecommendationsResult {
  const limit = Math.max(1, Math.floor(options.limit ?? 12));
  const currentYear = options.currentYear ?? new Date().getFullYear();
  const cacheKey = `${limit}:${currentYear}`;
  let bySignals = recommendationsCache.get(items);
  const cached = bySignals?.get(signals)?.get(cacheKey);
  if (cached) return cached;
  const result = computeRecommendations(items, signals, limit, currentYear);
  if (!bySignals) {
    bySignals = new WeakMap();
    recommendationsCache.set(items, bySignals);
  }
  let byOptions = bySignals.get(signals);
  if (!byOptions) {
    byOptions = new Map();
    bySignals.set(signals, byOptions);
  }
  byOptions.set(cacheKey, result);
  return result;
}

function computeRecommendations(
  items: readonly CanonicalTitle[],
  signals: RecommendationSignals,
  limit: number,
  currentYear: number,
): RecommendationsResult {
  const shelfCount = 5;
  // Запас пула на дедуп между витринами: предыдущие витрины могут забрать
  // до limit тайтлов каждая, последней всё равно хватит кандидатов.
  const poolCapacity = limit * shelfCount;

  const excluded = new Set<number>();
  for (const entry of signals.lists) excluded.add(entry.shikimoriId);
  for (const feedback of signals.feedback) excluded.add(feedback.shikimoriId);

  const profileWanted = new Set<number>();
  for (const entry of signals.lists) profileWanted.add(entry.shikimoriId);
  for (const feedback of signals.feedback) {
    if (feedback.kind === 'not_interested') profileWanted.add(feedback.shikimoriId);
  }

  // Один проход по снимку: профильные тайтлы для жанров + ссылки на
  // кандидатов (исключённые и дубли id в снимке отбрасываются сразу).
  const profileTitles = new Map<number, CanonicalTitle>();
  const candidates: CanonicalTitle[] = [];
  const seen = new Set<number>();
  for (const title of items) {
    if (!title || typeof title.shikimoriId !== 'number' || seen.has(title.shikimoriId)) continue;
    seen.add(title.shikimoriId);
    if (profileWanted.has(title.shikimoriId)) profileTitles.set(title.shikimoriId, title);
    if (!excluded.has(title.shikimoriId)) candidates.push(title);
  }

  const profile = buildTasteProfile(signals, profileTitles);
  const coldStart: RecommendationsResult['coldStart'] = profile.usable
    ? null
    : signals.lists.length === 0 ? 'no-lists' : 'no-profile';
  const friendsByTitle = aggregateFriends(signals);

  const personalPool = new TopPool(poolCapacity);
  const friendsPool = new TopPool(poolCapacity);
  const popularPool = new TopPool(poolCapacity);
  const newPool = new TopPool(poolCapacity);
  const upcomingPool = new TopPool(poolCapacity);

  for (const title of candidates) {
    const rating = ratingComponent(title);
    const genre = genreAffinity(profile, title);
    const type = typeAffinity(profile, title);
    const friend = friendsByTitle.get(title.shikimoriId) ?? null;
    // Анонс ещё нельзя посмотреть: в основные витрины он не попадает
    // вообще, а не штрафом. Штраф -1.2 год выхода в «Новинках»
    // перекрывал, и анонсы занимали почти всю витрину. Его место
    // только в «Скоро выйдет» после основных витрин.
    if (title.status === 'anons') {
      const score = upcomingScore(title, genre, type, rating, friend, currentYear);
      if (score !== null) {
        upcomingPool.offer(title, score, REASON_UPCOMING, friend);
      }
      continue;
    }
    const availability = availabilityComponent(title);

    // «Тебе понравится»: жанровый вкус главный, рейтинг и доступность —
    // поправки. Холодный старт: популярное + свежесть, честно в причине.
    if (coldStart) {
      const recency = title.year !== null
        ? Math.max(0, 3 - (currentYear - title.year)) * 0.35
        : 0;
      const isNew = title.year !== null && title.year >= currentYear - 1;
      personalPool.offer(
        title,
        rating * 1.6 + recency + availability,
        isNew ? REASON_COLD_NEW : REASON_RATING,
      );
    } else {
      // matchedGenres здесь не считается: причина отложена до отбора.
      personalPool.offer(
        title,
        genre * 3 + type * 0.4 + rating * 0.7 + availability,
        REASON_PERSONAL,
      );
    }

    // «Друзья смотрят»: только присланные entries, вкус — лёгкая поправка.
    if (friend) {
      friendsPool.offer(
        title,
        friend.score * 2 + genre * 0.8 + rating * 0.4 + availability * 0.5,
        REASON_FRIENDS,
        friend,
      );
    }

    // «Популярное»: рейтинг зрителей и доступность; своих данных о
    // просмотрах у клиента нет, поэтому причина честно про рейтинг.
    popularPool.offer(
      title,
      (title.rating ?? 0) * 1.5 + availability + rating * 0.5,
      REASON_RATING,
    );

    // «Новинки»: год главный, рейтинг — тай-брейк внутри года. Только
    // доступное к просмотру: без релизов смотреть нечего, каким бы
    // свежим ни был год.
    if (title.year !== null && Number.isFinite(title.year)
      && (title.releaseCount ?? title.releases?.length ?? 0) > 0) {
      newPool.offer(
        title,
        title.year + rating * 0.4 + availability * 0.5,
        REASON_NEW,
      );
    }
  }

  const shown = new Set<number>();
  const shelves: RecommendationShelf[] = [
    {
      id: 'personal',
      title: 'Тебе понравится',
      items: selectDiverse(personalPool.sorted(), limit, shown, profile),
    },
    {
      id: 'friends',
      title: 'Друзья смотрят',
      items: selectDiverse(friendsPool.sorted(), limit, shown, profile),
    },
    {
      id: 'popular',
      title: 'Популярное',
      items: selectDiverse(popularPool.sorted(), limit, shown, profile),
    },
    {
      id: 'new',
      title: 'Новинки',
      items: selectDiverse(newPool.sorted(), limit, shown, profile),
    },
    {
      id: 'upcoming',
      title: 'Скоро выйдет',
      items: selectDiverse(upcomingPool.sorted(), limit, shown, profile),
    },
  ];

  return { shelves, coldStart, topGenres: profile.topGenres };
}

/** Пустое состояние витрины «Друзья смотрят»: случаи различаются. */
export interface FriendsShelfEmptyState {
  title: string;
  text: string;
  actionLabel: string;
  actionHref: string;
}

/**
 * Нет друзей и друзья ничего не смотрят — разные тексты, переход один:
 * «Найти друзей» на страницу «Участники». Число друзей — из сигналов
 * backend (приватность уже применена на сервере).
 */
export function friendsShelfEmptyState(friendCount: number): FriendsShelfEmptyState {
  if (friendCount <= 0) {
    return {
      title: 'У вас пока нет друзей.',
      text: 'Добавьте участников в друзья — здесь появятся тайтлы, '
        + 'которые они смотрят и высоко оценивают.',
      actionLabel: 'Найти друзей',
      actionHref: '/members',
    };
  }
  return {
    title: 'Друзья пока ничего не смотрят.',
    text: 'Здесь появятся тайтлы из списков друзей, когда они начнут '
      + 'смотреть и оценивать аниме. Можно найти ещё друзей в участниках.',
    actionLabel: 'Найти друзей',
    actionHref: '/members',
  };
}

/** Название тайтла для уведомлений страницы. */
export function recommendationTitleName(title: CanonicalTitle): string {
  return titleName(title.titles);
}
