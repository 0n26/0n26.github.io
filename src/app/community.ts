// Социальная лента, отзывы, комментарии и жалобы AnHub (anhub-social).
// Контракт backend (gateway проксирует в anhub-social):
//   GET    /api/social/feed?cursor=&limit=&filter=all|watch|reviews|
//          achievements_purchases (курсор внутри фильтра)
//          -> { items: [{ id, type, actor, isOwn, titleId?, titleName?,
//                         posterUrl?, payload, createdAt,
//                         likes: { count, likedByMe } }], nextCursor }
//          Лента несёт свои события и события друзей; своё не лайкается.
//   POST   /api/social/feed/:eventId/like            toggle
//   GET    /api/social/titles/:id/reviews?filter=all|recommended|not_recommended
//          &sort=helpful|new&cursor=&limit=
//          -> { items, summary: { total, recommended, notRecommended },
//               myReview, nextCursor }; summary/myReview не зависят от
//               фильтра, у каждого отзыва есть repliesCount
//   POST   /api/social/titles/:id/reviews { recommended, body, spoiler }
//   PATCH/DELETE /api/social/reviews/:id
//   POST   /api/social/reviews/:id/helpful           toggle
//   GET/POST /api/social/titles/:id/comments (POST {body, spoiler?,
//          replyToId?}); PATCH/DELETE /api/social/comments/:id
//   GET/POST /api/social/titles/:id/reviews/:reviewId/replies
//          ?sort=old|new&cursor=&limit= (POST {body, spoiler?, replyToId?});
//          PATCH/DELETE /api/social/review-replies/:id
// Ответ ссылается на исходное сообщение (один визуальный уровень),
// replyTo хранит снимок адресата: удалённый родитель — deleted=true,
// сам ответ сохраняется. Ответы к отзыву — отдельный контекст: в
// комментарии тайтла и их счётчик не входят.
//   POST   /api/social/reports { targetType, targetId, reason }
//   GET    /api/social/admin/reports?status=open|resolved|dismissed|all
//          &cursor=&limit= -> { items, nextCursor } (moderator+); цель:
//          review|comment|review_reply, снимок target { titleId, author,
//          body, spoiler, recommended? (review), reviewId? (review_reply),
//          createdAt } | null; resolution/resolvedAt у закрытых
//   POST   /api/social/admin/reports/:id/resolve { action }
// titleName/posterUrl в ленте всегда null: название и постер экран берёт из
// локального кэша каталога по titleId (fallback «Аниме #id»). ID событий
// содержат двоеточия и точки — в URL только через encodeURIComponent.
// Как и social.ts/admin.ts, клиент устойчив к вариациям формы: data-обёртка,
// snake_case, author/user вместо actor, helpfulCount вместо helpful.count.
// Битые записи отбрасываются, а не роняют страницу.
import { apiRequest, friendlyError, type Role } from './api';
import { normalizeRole } from './admin-home';
import { listStatusLabel } from './list-entry';
import { shopItemLabel } from './shop-labels';
import { emitDataChange } from './data-events';

const communityChanged = () => emitDataChange(['feed', 'community', 'profile']);

export interface CommunityActor {
  id: string;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
  role: Role;
}

export interface FeedEvent {
  id: string;
  type: string;
  actor: CommunityActor;
  /** Своё событие: backend помечает isOwn, экран показывает статичный счётчик. */
  isOwn: boolean;
  titleId: number | null;
  titleName: string | null;
  posterUrl: string | null;
  payload: Record<string, unknown>;
  createdAt: string | null;
  likes: { count: number; likedByMe: boolean };
}

export interface FeedPage {
  items: FeedEvent[];
  nextCursor: string | null;
}

/** Фильтр ленты друзей по группам событий. */
export type FeedFilter = 'all' | 'watch' | 'reviews' | 'achievements_purchases';

/** label: короткая подпись чипа, fullLabel: полное имя для скринридера. */
export const FEED_FILTER_ITEMS: { value: FeedFilter; label: string; fullLabel?: string }[] = [
  { value: 'all', label: 'Все' },
  { value: 'watch', label: 'Просмотр' },
  { value: 'reviews', label: 'Отзывы' },
  { value: 'achievements_purchases', label: 'Достижения', fullLabel: 'Достижения и покупки' },
];

/** Типы событий каждой группы фильтра (тот же контракт, что на backend). */
export const FEED_FILTER_TYPES: Record<Exclude<FeedFilter, 'all'>, string[]> = {
  watch: ['list_status', 'episodes', 'score'],
  reviews: ['review'],
  achievements_purchases: ['achievement', 'level', 'purchase', 'card', 'craft'],
};

export function parseFeedFilter(value: string | null | undefined): FeedFilter {
  return FEED_FILTER_ITEMS.some((item) => item.value === value)
    ? (value as FeedFilter) : 'all';
}

/** Попадает ли событие в фильтр (клиентская страховка от чужих типов). */
export function feedEventMatchesFilter(
  event: Pick<FeedEvent, 'type'>,
  filter: FeedFilter,
): boolean {
  return filter === 'all' || FEED_FILTER_TYPES[filter].includes(event.type);
}

/** Честное пустое состояние фильтра ленты. */
export function feedFilterEmptyText(filter: FeedFilter): { title: string; text: string } {
  switch (filter) {
    case 'watch':
      return {
        title: 'Событий просмотра пока нет.',
        text: 'Здесь появятся ваши списки, серии и оценки и такие же события друзей.',
      };
    case 'reviews':
      return {
        title: 'Отзывов пока нет.',
        text: 'Здесь появятся ваши отзывы и отзывы друзей на тайтлы: рекомендуют они их или нет.',
      };
    case 'achievements_purchases':
      return {
        title: 'Достижений и покупок пока нет.',
        text: 'Здесь появятся ваши достижения, уровни, покупки и карточки и такие же события друзей.',
      };
    default:
      return {
        title: 'Пока тихо.',
        text: 'Здесь появятся ваши события и события друзей: списки, оценки, отзывы, '
          + 'достижения и карточки. Добавьте участников в друзья, чтобы лента ожила.',
      };
  }
}

/** Своё событие: явный isOwn backend или актор совпал с текущим участником. */
export function feedEventIsOwn(
  event: Pick<FeedEvent, 'isOwn' | 'actor'>,
  viewerId: string | null | undefined,
): boolean {
  return event.isOwn || (Boolean(viewerId) && event.actor.id === viewerId);
}

/**
 * Ключ набора тайтлов ленты: названия и постеры зависят только от него,
 * а не от массива событий. Лайк меняет события, но не набор, поэтому
 * чтение снимка каталога лайком не отменяется и не перезапускается.
 */
/** Тихий merge фонового обновления ленты: новые события сверху в порядке
 * сервера, уже видимые обновляются на месте (лайки), подгруженные страницы
 * и прокрутка не теряются. */
export function mergeFeedRefresh(
  existing: readonly FeedEvent[], fresh: readonly FeedEvent[],
): FeedEvent[] {
  const freshById = new Map(fresh.map((item) => [item.id, item]));
  const known = new Set(existing.map((item) => item.id));
  const added = fresh.filter((item) => !known.has(item.id));
  return [...added, ...existing.map((item) => freshById.get(item.id) ?? item)];
}

export function feedTitleIdsKey(
  items: readonly Pick<FeedEvent, 'titleId'>[] | null | undefined,
): string {
  const ids = new Set<number>();
  for (const item of items ?? []) {
    if (item.titleId !== null) ids.add(item.titleId);
  }
  return [...ids].sort((a, b) => a - b).join(',');
}

/** Короткий тип-маркер карточки: сканирование ленты без чтения текста. */
export function feedEventTypeLabel(type: string): string {
  const kind = type.toLowerCase();
  if (kind === 'list_status' || kind.includes('list') || kind === 'status') return 'Список';
  if (kind === 'episodes' || kind.includes('episode') || kind.includes('watch')
    || kind.includes('progress')) return 'Просмотр';
  if (kind === 'score' || kind.includes('score') || kind.includes('rating')
    || kind.includes('rated')) return 'Оценка';
  if (kind === 'achievement' || kind.includes('achievement') || kind.includes('badge')) {
    return 'Достижение';
  }
  if (kind === 'level' || kind.includes('level')) return 'Уровень';
  if (kind === 'craft' || kind.includes('craft')) return 'Крафт';
  if (kind === 'card' || kind.includes('card')) return 'Карточка';
  if (kind === 'purchase' || kind.includes('purchase') || kind.includes('shop')
    || kind.includes('buy') || kind.includes('market')) return 'Покупка';
  if (kind.includes('review')) return 'Отзыв';
  if (kind.includes('comment')) return 'Комментарий';
  if (kind.includes('friend')) return 'Друзья';
  return 'Событие';
}

export interface Review {
  id: string;
  titleId: number | null;
  author: CommunityActor;
  recommended: boolean;
  body: string;
  spoiler: boolean;
  createdAt: string | null;
  updatedAt: string | null;
  helpful: { count: number; markedByMe: boolean };
  /** Ответы именно к этому отзыву; ветка ответов — отдельный экран. */
  repliesCount: number;
  /** true, если backend явно пометил запись как свою (isMine/mine). */
  mine: boolean;
}

export interface ReviewSummary {
  total: number;
  recommended: number;
  notRecommended: number;
}

export interface ReviewsData {
  items: Review[];
  summary: ReviewSummary;
  myReview: Review | null;
  nextCursor: string | null;
}

export interface CommentsPage {
  items: TitleComment[];
  nextCursor: string | null;
}

export interface ReplyTo {
  id: string;
  author: { id: string; displayName: string; avatarUrl: string | null };
  /** Родительское сообщение удалено: адресат виден, текста родителя нет. */
  deleted: boolean;
}

export interface TitleComment {
  id: string;
  titleId: number | null;
  author: CommunityActor;
  body: string;
  spoiler: boolean;
  replyToId: string | null;
  replyTo: ReplyTo | null;
  createdAt: string | null;
  updatedAt: string | null;
  mine: boolean;
}

export interface ReviewReply {
  id: string;
  reviewId: string | null;
  titleId: number | null;
  author: CommunityActor;
  body: string;
  spoiler: boolean;
  replyToId: string | null;
  replyTo: ReplyTo | null;
  createdAt: string | null;
  updatedAt: string | null;
  mine: boolean;
}

export interface ReviewRepliesPage {
  items: ReviewReply[];
  nextCursor: string | null;
}

export type ReportTargetType = 'review' | 'comment' | 'review_reply';
export type ReportAction = 'dismiss' | 'delete';

export type ReportStatus = 'open' | 'resolved' | 'dismissed';

export interface Report {
  id: string;
  targetType: ReportTargetType | string;
  targetId: string;
  reason: string;
  status: ReportStatus | string;
  /** Код исхода backend: dismissed/deleted_by_moderator/target_deleted. */
  resolution: string | null;
  resolvedAt: string | null;
  /** Сколько открытых жалоб на эту цель; null — backend не отдал. */
  openCount: number | null;
  createdAt: string | null;
  reporter: CommunityActor | null;
  /** Снапшот цели, если backend его прислал (текст/автор/тайтл). */
  targetBody: string | null;
  targetAuthor: CommunityActor | null;
  /** Цель помечена спойлером; null — снимка цели нет. */
  targetSpoiler: boolean | null;
  /** Только отзыв: рекомендует ли автор; null — не отзыв или нет снимка. */
  targetRecommended: boolean | null;
  /** Только ответ к отзыву: отзыв, к которому он относится. */
  targetReviewId: string | null;
  targetCreatedAt: string | null;
  titleId: number | null;
  titleName: string | null;
}

export interface ReportsPage {
  items: Report[];
  nextCursor: string | null;
}

export const REPORT_TARGET_LABELS: Record<string, string> = {
  review: 'Отзыв',
  comment: 'Комментарий',
  review_reply: 'Ответ к отзыву',
};

export function reportTargetLabel(targetType: string): string {
  return REPORT_TARGET_LABELS[targetType] ?? 'Контент';
}

export const REPORT_STATUS_LABELS: Record<string, string> = {
  open: 'Открыта',
  resolved: 'Закрыта',
  dismissed: 'Отклонена',
};

export function reportStatusLabel(status: string): string {
  return REPORT_STATUS_LABELS[status] ?? status;
}

export const REPORT_RESOLUTION_LABELS: Record<string, string> = {
  dismissed: 'Отклонена модератором',
  deleted_by_moderator: 'Контент удалён модератором',
  target_deleted: 'Контент уже удалён',
};

export function reportResolutionLabel(resolution: string | null): string | null {
  if (!resolution) return null;
  return REPORT_RESOLUTION_LABELS[resolution] ?? resolution;
}

/** Самомодерация запрещена backend (403 self_moderation): UI прячет действия. */
export function reportIsOwn(report: Pick<Report, 'targetAuthor'>, viewerId: string): boolean {
  return report.targetAuthor !== null && report.targetAuthor.id === viewerId;
}

const COMMUNITY_ERROR_MESSAGES: Record<string, string> = {
  self_moderation: 'Жалобу на собственный контент закрывает другой модератор.',
  already_resolved: 'Жалоба уже закрыта. Обновите список.',
  already_decided: 'Запись уже решена. Обновите список.',
  rate_limited: 'Слишком много запросов, подождите минуту.',
};

export function communityErrorMessage(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && COMMUNITY_ERROR_MESSAGES[code]) {
    return COMMUNITY_ERROR_MESSAGES[code];
  }
  return friendlyError(error);
}

// --- нормализация ---

type Raw = Record<string, unknown>;

function asRecord(value: unknown): Raw {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Raw)
    : {};
}

/** Снимает { data: ... }-обёртку, если она есть. */
function unwrap(value: unknown): unknown {
  const record = asRecord(value);
  return 'data' in record && record.data !== undefined ? record.data : value;
}

function str(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return null;
}

function num(...values: unknown[]): number | null {
  for (const value of values) {
    const n = typeof value === 'string' ? Number(value) : value;
    if (typeof n === 'number' && Number.isFinite(n)) return n;
  }
  return null;
}

function bool(...values: unknown[]): boolean {
  for (const value of values) {
    if (typeof value === 'boolean') return value;
    if (value === 1 || value === 'true') return true;
    if (value === 0 || value === 'false') return false;
  }
  return false;
}

function boolOrNull(...values: unknown[]): boolean | null {
  for (const value of values) {
    if (typeof value === 'boolean') return value;
    if (value === 1 || value === 'true') return true;
    if (value === 0 || value === 'false') return false;
  }
  return null;
}

function itemsOf(value: unknown, ...keys: string[]): unknown[] {
  const data = unwrap(value);
  if (Array.isArray(data)) return data;
  const record = asRecord(data);
  for (const key of [...keys, 'items', 'results']) {
    if (Array.isArray(record[key])) return record[key] as unknown[];
  }
  return [];
}

export function normalizeActor(raw: unknown): CommunityActor | null {
  const record = asRecord(unwrap(raw));
  const id = str(record.id, record.userId, record.user_id);
  const displayName = str(record.displayName, record.display_name, record.username, record.name);
  if (!id && !displayName) return null;
  return {
    id: id ?? '',
    displayName: displayName ?? 'Участник',
    username: str(record.username),
    avatarUrl: str(record.avatarUrl, record.avatar_url, record.avatar),
    role: normalizeRole(record.role),
  };
}

const FALLBACK_ACTOR: CommunityActor = {
  id: '', displayName: 'Участник', username: null, avatarUrl: null, role: 'member',
};

function actorOf(record: Raw): CommunityActor {
  return normalizeActor(record.actor ?? record.author ?? record.user ?? record.member)
    ?? FALLBACK_ACTOR;
}

function titleIdOf(record: Raw): number | null {
  const payload = asRecord(record.payload);
  const id = num(
    record.titleId, record.title_id, record.shikimoriId, record.shikimori_id,
    payload.titleId, payload.title_id, payload.shikimoriId, payload.shikimori_id,
  );
  return id !== null && id > 0 ? Math.floor(id) : null;
}

export function normalizeFeedEvent(raw: unknown): FeedEvent | null {
  const record = asRecord(unwrap(raw));
  const id = str(record.id, record.eventId, record.event_id);
  if (!id) return null;
  const likes = asRecord(record.likes);
  const payload = asRecord(record.payload ?? record.data ?? record.meta);
  return {
    id,
    type: str(record.type, record.kind, record.eventType, record.event_type) ?? 'activity',
    actor: actorOf(record),
    isOwn: bool(record.isOwn, record.is_own, record.isMine, record.is_mine, record.mine),
    titleId: titleIdOf(record),
    titleName: str(
      record.titleName, record.title_name, payload.titleName, payload.title_name,
      asRecord(record.title).name, asRecord(record.title).ru,
    ),
    posterUrl: str(record.posterUrl, record.poster_url, payload.posterUrl, payload.poster_url),
    payload,
    createdAt: str(record.createdAt, record.created_at, record.at),
    likes: {
      count: Math.max(0, Math.floor(num(likes.count, record.likeCount, record.likesCount, record.likes_count) ?? 0)),
      likedByMe: bool(likes.likedByMe, likes.liked_by_me, record.likedByMe, record.liked_by_me, record.liked),
    },
  };
}

export function normalizeFeedPage(raw: unknown): FeedPage {
  const data = asRecord(unwrap(raw));
  const items = itemsOf(raw, 'events', 'feed')
    .map(normalizeFeedEvent)
    .filter((item): item is FeedEvent => item !== null);
  return {
    items,
    nextCursor: str(data.nextCursor, data.next_cursor, data.cursor),
  };
}

export function normalizeReview(raw: unknown): Review | null {
  const record = asRecord(unwrap(raw));
  const id = str(record.id, record.reviewId, record.review_id);
  if (!id) return null;
  const helpful = asRecord(record.helpful);
  const replies = asRecord(record.replies);
  return {
    id,
    titleId: titleIdOf(record),
    author: actorOf(record),
    recommended: bool(record.recommended, record.isRecommended, record.is_recommended),
    body: typeof record.body === 'string' ? record.body
      : typeof record.text === 'string' ? record.text : '',
    spoiler: bool(record.spoiler, record.hasSpoiler, record.has_spoiler, record.isSpoiler),
    createdAt: str(record.createdAt, record.created_at),
    updatedAt: str(record.updatedAt, record.updated_at),
    helpful: {
      count: Math.max(0, Math.floor(num(
        helpful.count, record.helpfulCount, record.helpful_count,
      ) ?? 0)),
      markedByMe: bool(
        helpful.markedByMe, helpful.marked_by_me, helpful.helpfulByMe,
        record.helpfulByMe, record.helpful_by_me, record.markedHelpfulByMe,
      ),
    },
    repliesCount: Math.max(0, Math.floor(num(
      record.repliesCount, record.replies_count,
      record.replyCount, record.reply_count, replies.count,
    ) ?? 0)),
    mine: bool(record.mine, record.isMine, record.is_mine, record.isOwn),
  };
}

export function normalizeReviews(raw: unknown): ReviewsData {
  const data = asRecord(unwrap(raw));
  const items = itemsOf(raw, 'reviews')
    .map(normalizeReview)
    .filter((item): item is Review => item !== null);
  const summaryRaw = asRecord(data.summary);
  const recommended = num(
    summaryRaw.recommended, summaryRaw.recommendedCount, summaryRaw.positive,
  );
  const notRecommended = num(
    summaryRaw.notRecommended, summaryRaw.not_recommended,
    summaryRaw.notRecommendedCount, summaryRaw.negative,
  );
  const myReview = normalizeReview(data.myReview ?? data.my_review ?? data.mine);
  // Без сводки от backend считаем по присланному списку, а не выдумываем.
  // При фильтре backend присылает summary по всем отзывам, поэтому total
  // нельзя восстанавливать из отфильтрованной страницы, когда он есть.
  const recommendedCount = recommended !== null
    ? Math.max(0, Math.floor(recommended))
    : items.filter((r) => r.recommended).length;
  const notRecommendedCount = notRecommended !== null
    ? Math.max(0, Math.floor(notRecommended))
    : items.filter((r) => !r.recommended).length;
  const totalRaw = num(summaryRaw.total, summaryRaw.count);
  return {
    items,
    summary: {
      total: totalRaw !== null
        ? Math.max(Math.floor(totalRaw), recommendedCount + notRecommendedCount)
        : recommendedCount + notRecommendedCount,
      recommended: recommendedCount,
      notRecommended: notRecommendedCount,
    },
    myReview,
    nextCursor: str(data.nextCursor, data.next_cursor, data.cursor),
  };
}

export function normalizeReplyTo(raw: unknown): ReplyTo | null {
  const record = asRecord(unwrap(raw));
  const id = str(record.id, record.replyToId, record.reply_to_id);
  if (!id) return null;
  const authorRaw = asRecord(record.author ?? record.actor ?? record.user);
  return {
    id,
    author: {
      id: str(authorRaw.id, authorRaw.userId, authorRaw.user_id) ?? '',
      displayName: str(
        authorRaw.displayName, authorRaw.display_name,
        authorRaw.username, authorRaw.name,
      ) ?? 'Участник',
      avatarUrl: str(authorRaw.avatarUrl, authorRaw.avatar_url, authorRaw.avatar),
    },
    deleted: bool(record.deleted, record.isDeleted, record.is_deleted),
  };
}

function messageFields(record: Raw) {
  const replyTo = normalizeReplyTo(record.replyTo ?? record.reply_to);
  return {
    author: actorOf(record),
    body: typeof record.body === 'string' ? record.body
      : typeof record.text === 'string' ? record.text : '',
    spoiler: bool(record.spoiler, record.hasSpoiler, record.has_spoiler, record.isSpoiler),
    replyToId: str(record.replyToId, record.reply_to_id) ?? replyTo?.id ?? null,
    replyTo,
    createdAt: str(record.createdAt, record.created_at),
    updatedAt: str(record.updatedAt, record.updated_at),
    mine: bool(record.mine, record.isMine, record.is_mine, record.isOwn),
  };
}

export function normalizeComment(raw: unknown): TitleComment | null {
  const record = asRecord(unwrap(raw));
  const id = str(record.id, record.commentId, record.comment_id);
  if (!id) return null;
  return { id, titleId: titleIdOf(record), ...messageFields(record) };
}

export function normalizeReviewReply(raw: unknown): ReviewReply | null {
  const record = asRecord(unwrap(raw));
  const id = str(record.id, record.replyId, record.reply_id);
  if (!id) return null;
  return {
    id,
    reviewId: str(record.reviewId, record.review_id),
    titleId: titleIdOf(record),
    ...messageFields(record),
  };
}

export function normalizeReviewRepliesPage(raw: unknown): ReviewRepliesPage {
  const data = asRecord(unwrap(raw));
  return {
    items: itemsOf(raw, 'replies')
      .map(normalizeReviewReply)
      .filter((item): item is ReviewReply => item !== null),
    nextCursor: str(data.nextCursor, data.next_cursor, data.cursor),
  };
}

export function normalizeComments(raw: unknown): TitleComment[] {
  return itemsOf(raw, 'comments')
    .map(normalizeComment)
    .filter((item): item is TitleComment => item !== null);
}

export function normalizeCommentsPage(raw: unknown): CommentsPage {
  const data = asRecord(unwrap(raw));
  return {
    items: normalizeComments(raw),
    nextCursor: str(data.nextCursor, data.next_cursor, data.cursor),
  };
}

export function normalizeReport(raw: unknown): Report | null {
  const record = asRecord(unwrap(raw));
  const id = str(record.id, record.reportId, record.report_id);
  if (!id) return null;
  const targetRaw = asRecord(record.target);
  // Цель может лежать вложенно: target: { review: {...} } / { comment: {...} }.
  const target = { ...asRecord(targetRaw.review ?? targetRaw.comment ?? targetRaw.reply ?? targetRaw.reviewReply), ...targetRaw };
  const targetType = str(record.targetType, record.target_type, target.type) ?? 'review';
  const openCountRaw = num(record.openCount, record.open_count);
  return {
    id,
    targetType,
    targetId: str(record.targetId, record.target_id, target.id) ?? '',
    reason: str(record.reason, record.body, record.text) ?? '',
    status: str(record.status) ?? 'open',
    resolution: str(record.resolution),
    resolvedAt: str(record.resolvedAt, record.resolved_at),
    openCount: openCountRaw === null ? null : Math.max(0, Math.floor(openCountRaw)),
    createdAt: str(record.createdAt, record.created_at),
    reporter: normalizeActor(record.reporter ?? record.actor ?? record.user),
    targetBody: str(target.body, target.text, record.targetBody, record.target_body),
    targetAuthor: normalizeActor(target.author ?? target.actor ?? target.user),
    targetSpoiler: boolOrNull(target.spoiler, record.targetSpoiler),
    targetRecommended: targetType === 'review'
      ? boolOrNull(target.recommended, record.targetRecommended) : null,
    targetReviewId: targetType === 'review_reply'
      ? str(target.reviewId, target.review_id, record.reviewId) : null,
    targetCreatedAt: str(target.createdAt, target.created_at),
    titleId: titleIdOf(record) ?? titleIdOf(target),
    titleName: str(record.titleName, record.title_name, target.titleName, target.title_name),
  };
}

export function normalizeReports(raw: unknown): Report[] {
  return itemsOf(raw, 'reports')
    .map(normalizeReport)
    .filter((item): item is Report => item !== null);
}

export function normalizeReportsPage(raw: unknown): ReportsPage {
  const record = asRecord(unwrap(raw));
  return {
    items: normalizeReports(raw),
    nextCursor: str(record.nextCursor, record.next_cursor),
  };
}

/** Дописывает следующую курсорную страницу без дублей по id. */
export function mergeReportsPage(prev: readonly Report[], next: readonly Report[]): Report[] {
  const seen = new Set(prev.map((item) => item.id));
  return [...prev, ...next.filter((item) => !seen.has(item.id))];
}

/** Ответ toggle-ручек: { likes/helpful: {count, likedByMe} } в любых вариациях. */
export interface ToggleResult {
  count: number;
  active: boolean;
  /** Очки автору за отметку «полезно» (helpful-ответ backend), иначе 0. */
  pointsAwarded: number;
}

export function normalizeToggle(
  raw: unknown,
  kind: 'likes' | 'helpful',
): ToggleResult | null {
  const data = asRecord(unwrap(raw));
  const nested = asRecord(data[kind]);
  const count = num(
    nested.count, data.count,
    kind === 'likes' ? data.likeCount : data.helpfulCount,
  );
  if (count === null) return null;
  return {
    count: Math.max(0, Math.floor(count)),
    active: bool(
      nested.likedByMe, nested.markedByMe, nested.active,
      data.likedByMe, data.markedByMe, data.active, data.liked, data.helpfulByMe,
      // Контракт helpful: { helpful: boolean, count, pointsAwarded }.
      typeof data.helpful === 'boolean' ? data.helpful : undefined,
      typeof data.likes === 'boolean' ? data.likes : undefined,
    ),
    pointsAwarded: Math.max(0, Math.floor(num(data.pointsAwarded, data.points_awarded) ?? 0)),
  };
}

// --- человекочитаемые события ленты ---

function payloadStr(payload: Record<string, unknown>, ...keys: string[]): string | null {
  return str(...keys.map((key) => payload[key]));
}

function payloadNum(payload: Record<string, unknown>, ...keys: string[]): number | null {
  return num(...keys.map((key) => payload[key]));
}

/**
 * Текст события без имени актора и названия тайтла (их показывает карточка).
 * Формулировки нейтральные, именные: «В списке: Смотрю», «Оценка 9/10»,
 * без гендерных глаголов вида «обновил(а)». Тип события сопоставляется
 * по подстрокам: backend может называть типы list_added, score_set,
 * achievement_unlocked, level_up, shop_purchase, card_drop…
 */
const RARITY_LABELS: Record<string, string> = {
  common: 'обычная', uncommon: 'необычная', rare: 'редкая',
  epic: 'эпическая', legendary: 'легендарная',
};

/**
 * Текст события без имени актора и названия тайтла (их показывает карточка).
 * Типы backend: list_status {status}, episodes {status,episodes},
 * score {status,score}, achievement {code,title,xp}, level {level,xp},
 * purchase {reason,price}, card {cardNo,source,episode?,name?} (source
 * участнику не показываем), craft {itemId,name,rarity}. Неизвестные типы
 * сопоставляются по подстрокам как запасной путь.
 */
export function formatFeedEvent(event: Pick<FeedEvent, 'type' | 'payload'>): string {
  const type = event.type.toLowerCase();
  const payload = event.payload;
  const status = payloadStr(payload, 'status', 'listStatus', 'list_status');
  const score = payloadNum(payload, 'score', 'rating');
  const episodes = payloadNum(payload, 'episodes', 'episodesWatched');
  const level = payloadNum(payload, 'level', 'newLevel', 'new_level');
  const xp = payloadNum(payload, 'xp');
  const rawName = payloadStr(
    payload, 'name', 'title', 'achievementTitle', 'achievement_title',
    'itemName', 'item_name', 'cardName', 'card_name', 'badgeName',
  );
  // Внутренние коды вида shop:card-pack / card_pack участнику не показываем:
  // такое «имя» считаем отсутствующим, ветка события даст общую подпись.
  const name = rawName && !/^[a-z0-9]+(?:[:_-][a-z0-9]+)+$/i.test(rawName.trim())
    ? rawName : null;

  if (type === 'list_status' || type.includes('list') || type === 'status') {
    return status ? `В списке: ${listStatusLabel(status)}` : 'Обновление списка';
  }
  if (type === 'episodes' || type.includes('episode') || type.includes('watch')
    || type.includes('progress')) {
    return episodes !== null && episodes > 0
      ? `Просмотрено серий: ${Math.floor(episodes)}`
      : 'Продолжение просмотра';
  }
  if (type === 'score' || type.includes('score') || type.includes('rating')
    || type.includes('rated')) {
    return score !== null ? `Оценка ${Math.floor(score)}/10` : 'Новая оценка';
  }
  if (type === 'achievement' || type.includes('achievement') || type.includes('badge')) {
    const parts = [name ? `Достижение «${name}»` : 'Новое достижение'];
    if (xp !== null && xp > 0) parts.push(`+${Math.floor(xp)} XP`);
    return parts.join(' · ');
  }
  if (type === 'level' || type.includes('level')) {
    return level !== null ? `Уровень ${Math.floor(level)}` : 'Новый уровень';
  }
  if (type === 'craft' || type.includes('craft')) {
    const rarity = payloadStr(payload, 'rarity');
    const parts = [name ? `Крафт: «${name}»` : 'Крафт предмета'];
    if (rarity && RARITY_LABELS[rarity]) parts.push(`${RARITY_LABELS[rarity]} редкость`);
    return parts.join(' · ');
  }
  if (type === 'card' || type.includes('card')) {
    const cardNo = payloadNum(payload, 'cardNo', 'card_no');
    const episode = payloadNum(payload, 'episode');
    const parts = [name
      ? `Карточка «${name}»`
      : cardNo !== null
        ? `Карточка №${Math.floor(cardNo)}`
        : 'Карточка тайтла'];
    if (episode !== null && episode > 0) parts.push(`серия ${Math.floor(episode)}`);
    return parts.join(' · ');
  }
  if (type === 'purchase' || type.includes('purchase') || type.includes('shop')
    || type.includes('buy') || type.includes('market')) {
    // Старые и новые события несут только код причины журнала:
    // shop:<itemId> (магазин) или market:buy:<itemKey> (площадка).
    // Подпись товара восстанавливаем по коду при чтении, сам код в UI
    // не попадает; неизвестный товар — общая фраза без кода.
    const reason = payloadStr(payload, 'reason', 'itemId', 'item_id', 'itemKey', 'item_key');
    const price = payloadNum(payload, 'price');
    let place = 'в магазине';
    let itemId: string | null = null;
    if (reason?.startsWith('market:buy:')) {
      place = 'на площадке';
      itemId = reason.slice('market:buy:'.length);
    } else if (reason?.startsWith('shop:')) {
      itemId = reason.slice('shop:'.length);
    } else if (reason && shopItemLabel(reason)) {
      itemId = reason;
    }
    // Человеческий reason (если backend когда-нибудь пришлёт текст) тоже
    // годится в подпись, код вида shop_buy — нет.
    const humanReason = reason && !itemId
      && !/^[a-z0-9]+(?:[:_-][a-z0-9]+)*$/i.test(reason.trim()) ? reason : null;
    const label = shopItemLabel(itemId) ?? name ?? humanReason;
    const parts = [label
      ? `Покупка ${place}: «${label}»`
      : `Покупка ${place}`];
    if (price !== null && price > 0) parts.push(`${Math.floor(price)} очк.`);
    return parts.join(' · ');
  }
  if (type.includes('review')) {
    const recommended = payload.recommended;
    if (recommended === true) return 'Отзыв: рекомендует';
    if (recommended === false) return 'Отзыв: не рекомендует';
    return 'Новый отзыв';
  }
  if (type.includes('comment')) return 'Новый комментарий';
  if (type.includes('friend')) return 'Новый друг в AnHub';
  if (status) return `В списке: ${listStatusLabel(status)}`;
  if (name) return `«${name}»`;
  return 'Новая активность';
}

/** Относительное время по-русски: «только что», «5 мин назад», дата для старых. */
export function formatRelativeTime(
  value: string | null | undefined,
  now: Date = new Date(),
): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = now.getTime() - date.getTime();
  if (diffMs < 60_000) return 'только что';
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) return `${minutes} мин назад`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ч назад`;
  const days = Math.floor(hours / 24);
  if (days < 7) return days === 1 ? 'вчера' : `${days} дн. назад`;
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric',
  }).format(date);
}

/** Полная дата для title-атрибута времени. */
export function formatFullDate(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  }).format(date);
}

/** Сводка отзывов в стиле Steam: доля рекомендующих и словесная оценка. */
export function reviewSummaryLabel(recommended: number, notRecommended: number): string {
  const total = recommended + notRecommended;
  if (total === 0) return 'Отзывов пока нет';
  const percent = Math.round((recommended / total) * 100);
  const word = percent >= 80 ? 'В основном положительные'
    : percent >= 60 ? 'Положительные'
      : percent >= 40 ? 'Смешанные'
        : percent >= 20 ? 'Отрицательные'
          : 'В основном отрицательные';
  return `${word} · ${percent}% рекомендуют`;
}

export type ReviewFilter = 'all' | 'recommended' | 'not_recommended';

/** Попадает ли отзыв в выбранный фильтр по вердикту. */
export function reviewMatchesFilter(
  review: Pick<Review, 'recommended'>,
  filter: ReviewFilter,
): boolean {
  return filter === 'all'
    || (filter === 'recommended') === review.recommended;
}

/**
 * Следующая страница отзывов без дублей и без перестановки уже видимых
 * карточек: порядок первой загрузки сохраняется, новые id добавляются
 * в конец в порядке backend.
 */
export function mergeReviewPage(existing: Review[], incoming: Review[]): Review[] {
  const seen = new Set(existing.map((review) => review.id));
  const merged = [...existing];
  for (const review of incoming) {
    if (seen.has(review.id)) continue;
    seen.add(review.id);
    merged.push(review);
  }
  return merged;
}

/** Следующая страница сообщений без дублей и перестановки видимых строк. */
export function mergeMessagePage<T extends { id: string }>(
  existing: T[], incoming: T[],
): T[] {
  const seen = new Set(existing.map((item) => item.id));
  const merged = [...existing];
  for (const item of incoming) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged;
}

/**
 * Ветка комментариев для чтения: новые корни сверху, а каждый ответ —
 * сразу под своим родителем и по времени внутри ветки. Backend отдаёт
 * страницу «новые сверху», поэтому без перестановки ответ оказывался
 * выше родителя. Ответ, чей родитель ещё не подгружен или удалён,
 * остаётся корнем со своей плашкой адресата; после подгрузки страницы
 * с родителем ветка собирается заново. Циклы в данных не вешают обход.
 */
export function orderCommentThreads<T extends {
  id: string; replyToId: string | null; createdAt: string | null;
}>(items: T[]): T[] {
  const byId = new Map<string, T>();
  for (const item of items) if (!byId.has(item.id)) byId.set(item.id, item);
  const children = new Map<string, T[]>();
  const roots: T[] = [];
  for (const item of byId.values()) {
    if (item.replyToId && item.replyToId !== item.id && byId.has(item.replyToId)) {
      const list = children.get(item.replyToId) ?? [];
      list.push(item);
      children.set(item.replyToId, list);
    } else {
      roots.push(item);
    }
  }
  const time = (item: T) => item.createdAt ?? '';
  const byTimeAsc = (a: T, b: T) => time(a).localeCompare(time(b))
    || a.id.localeCompare(b.id);
  const byTimeDesc = (a: T, b: T) => byTimeAsc(b, a);
  const ordered: T[] = [];
  const visited = new Set<string>();
  const walk = (item: T) => {
    if (visited.has(item.id)) return;
    visited.add(item.id);
    ordered.push(item);
    for (const child of (children.get(item.id) ?? []).sort(byTimeAsc)) walk(child);
  };
  for (const root of roots.sort(byTimeDesc)) walk(root);
  // Остаток возможен только при цикле replyToId в битых данных.
  for (const item of [...byId.values()].sort(byTimeDesc)) walk(item);
  return ordered;
}

/**
 * Родитель удалён: ответы на него остаются, адресат помечается deleted
 * (tombstone-плашка), а не исчезает вместе с родителем.
 */
export function markReplyParentDeleted<T extends {
  replyToId: string | null; replyTo: ReplyTo | null;
}>(items: T[], parentId: string): T[] {
  return items.map((item) => (
    item.replyToId === parentId && item.replyTo && !item.replyTo.deleted
      ? { ...item, replyTo: { ...item.replyTo, deleted: true } }
      : item
  ));
}

/**
 * Дельта сводки после создания (was=null), правки вердикта или удаления
 * (now=null). total никогда не уходит ниже суммы частей.
 */
export function adjustReviewSummary(
  summary: ReviewSummary,
  was: boolean | null,
  now: boolean | null,
): ReviewSummary {
  const recommended = Math.max(0, summary.recommended
    + (now === true ? 1 : 0) - (was === true ? 1 : 0));
  const notRecommended = Math.max(0, summary.notRecommended
    + (now === false ? 1 : 0) - (was === false ? 1 : 0));
  const total = Math.max(
    recommended + notRecommended,
    summary.total + (now !== null && was === null ? 1 : 0)
      - (now === null && was !== null ? 1 : 0),
  );
  return { total, recommended, notRecommended };
}

export type ReviewEmptyState = 'none' | 'all' | 'filter';

/**
 * Какое пустое состояние показывать: отзывов нет вовсе — одно сообщение
 * без сводки и фильтров; отзывы есть, но фильтр пуст — отдельное
 * сообщение со сбросом фильтра.
 */
export function reviewEmptyState(
  summary: ReviewSummary,
  filter: ReviewFilter,
  visibleCount: number,
): ReviewEmptyState {
  if (visibleCount > 0) return 'none';
  if (summary.total === 0) return 'all';
  return filter === 'all' ? 'none' : 'filter';
}

export function canModerateCommunity(role: unknown): boolean {
  const normalized = normalizeRole(role);
  return normalized === 'moderator' || normalized === 'admin' || normalized === 'developer';
}

// --- API ---

export async function fetchFeed(
  cursor?: string | null,
  limit = 20,
  filter: FeedFilter = 'all',
): Promise<FeedPage> {
  const params = new URLSearchParams({ limit: String(limit), filter });
  if (cursor) params.set('cursor', cursor);
  return normalizeFeedPage(
    await apiRequest<unknown>(`/api/social/feed?${params.toString()}`, { auth: true }),
  );
}

export async function toggleFeedLike(
  eventId: string,
): Promise<ToggleResult | null> {
  const data = await apiRequest<unknown>(
    `/api/social/feed/${encodeURIComponent(eventId)}/like`,
    { method: 'POST', auth: true },
  );
  return normalizeToggle(data, 'likes');
}

export type ReviewSort = 'helpful' | 'new';

export interface FetchReviewsOptions {
  sort?: ReviewSort;
  filter?: ReviewFilter;
  cursor?: string | null;
  limit?: number;
}

export async function fetchReviews(
  titleId: number,
  options: FetchReviewsOptions = {},
): Promise<ReviewsData> {
  const params = new URLSearchParams({
    filter: options.filter ?? 'all',
    sort: options.sort ?? 'helpful',
    limit: String(options.limit ?? 10),
  });
  if (options.cursor) params.set('cursor', options.cursor);
  return normalizeReviews(
    await apiRequest<unknown>(
      `/api/social/titles/${titleId}/reviews?${params.toString()}`,
      { auth: true },
    ),
  );
}

export interface ReviewInput {
  recommended: boolean;
  body: string;
  spoiler: boolean;
}

export async function createReview(titleId: number, input: ReviewInput): Promise<Review | null> {
  const data = await apiRequest<unknown>(`/api/social/titles/${titleId}/reviews`, {
    method: 'POST', auth: true, body: input,
  });
  const record = asRecord(unwrap(data));
  communityChanged();
  return normalizeReview(record.review ?? data);
}

export async function updateReview(id: string, input: ReviewInput): Promise<Review | null> {
  const data = await apiRequest<unknown>(`/api/social/reviews/${encodeURIComponent(id)}`, {
    method: 'PATCH', auth: true, body: input,
  });
  const record = asRecord(unwrap(data));
  communityChanged();
  return normalizeReview(record.review ?? data);
}

export async function deleteReview(id: string): Promise<void> {
  await apiRequest(`/api/social/reviews/${encodeURIComponent(id)}`, {
    method: 'DELETE', auth: true,
  });
}

export async function toggleReviewHelpful(
  id: string,
): Promise<ToggleResult | null> {
  const data = await apiRequest<unknown>(
    `/api/social/reviews/${encodeURIComponent(id)}/helpful`,
    { method: 'POST', auth: true },
  );
  return normalizeToggle(data, 'helpful');
}

export type CommentSort = 'new' | 'old';

export async function fetchComments(
  titleId: number,
  cursor?: string | null,
  limit = 20,
): Promise<CommentsPage> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) params.set('cursor', cursor);
  return normalizeCommentsPage(
    await apiRequest<unknown>(
      `/api/social/titles/${titleId}/comments?${params.toString()}`,
      { auth: true },
    ),
  );
}

export interface CommentInput {
  body: string;
  spoiler: boolean;
  /** Ответ на сообщение того же обсуждения; нет — обычный комментарий. */
  replyToId?: string | null;
}

function messageBody(input: CommentInput): Record<string, unknown> {
  const body: Record<string, unknown> = { body: input.body, spoiler: input.spoiler };
  if (input.replyToId) body.replyToId = input.replyToId;
  return body;
}

export async function createComment(
  titleId: number,
  input: CommentInput,
): Promise<TitleComment | null> {
  const data = await apiRequest<unknown>(`/api/social/titles/${titleId}/comments`, {
    method: 'POST', auth: true, body: messageBody(input),
  });
  const record = asRecord(unwrap(data));
  communityChanged();
  return normalizeComment(record.comment ?? data);
}

export async function updateComment(
  id: string,
  input: CommentInput,
): Promise<TitleComment | null> {
  const data = await apiRequest<unknown>(`/api/social/comments/${encodeURIComponent(id)}`, {
    method: 'PATCH', auth: true, body: { body: input.body, spoiler: input.spoiler },
  });
  const record = asRecord(unwrap(data));
  communityChanged();
  return normalizeComment(record.comment ?? data);
}

export async function deleteComment(id: string): Promise<void> {
  await apiRequest(`/api/social/comments/${encodeURIComponent(id)}`, {
    method: 'DELETE', auth: true,
  });
}

export type ReviewReplySort = 'old' | 'new';

export async function fetchReviewReplies(
  titleId: number,
  reviewId: string,
  options: { sort?: ReviewReplySort; cursor?: string | null; limit?: number } = {},
): Promise<ReviewRepliesPage> {
  const params = new URLSearchParams({
    sort: options.sort ?? 'old',
    limit: String(options.limit ?? 20),
  });
  if (options.cursor) params.set('cursor', options.cursor);
  return normalizeReviewRepliesPage(
    await apiRequest<unknown>(
      `/api/social/titles/${titleId}/reviews/${encodeURIComponent(reviewId)}/replies?${params.toString()}`,
      { auth: true },
    ),
  );
}

export async function createReviewReply(
  titleId: number,
  reviewId: string,
  input: CommentInput,
): Promise<ReviewReply | null> {
  const data = await apiRequest<unknown>(
    `/api/social/titles/${titleId}/reviews/${encodeURIComponent(reviewId)}/replies`,
    { method: 'POST', auth: true, body: messageBody(input) },
  );
  const record = asRecord(unwrap(data));
  communityChanged();
  return normalizeReviewReply(record.reply ?? data);
}

export async function updateReviewReply(
  id: string,
  input: CommentInput,
): Promise<ReviewReply | null> {
  const data = await apiRequest<unknown>(
    `/api/social/review-replies/${encodeURIComponent(id)}`,
    { method: 'PATCH', auth: true, body: { body: input.body, spoiler: input.spoiler } },
  );
  const record = asRecord(unwrap(data));
  communityChanged();
  return normalizeReviewReply(record.reply ?? data);
}

export async function deleteReviewReply(id: string): Promise<void> {
  await apiRequest(`/api/social/review-replies/${encodeURIComponent(id)}`, {
    method: 'DELETE', auth: true,
  });
}

export async function createReport(
  targetType: ReportTargetType,
  targetId: string,
  reason: string,
): Promise<void> {
  await apiRequest('/api/social/reports', {
    method: 'POST', auth: true, body: { targetType, targetId, reason },
  });
}

export async function fetchReportsPage(
  status = 'open',
  cursor: string | null = null,
  limit = 20,
): Promise<ReportsPage> {
  const params = new URLSearchParams({ status, limit: String(limit) });
  if (cursor) params.set('cursor', cursor);
  return normalizeReportsPage(
    await apiRequest<unknown>(
      `/api/social/admin/reports?${params.toString()}`,
      { auth: true },
    ),
  );
}

export async function fetchReports(status = 'open'): Promise<Report[]> {
  return (await fetchReportsPage(status)).items;
}

export async function resolveReport(
  id: string, action: ReportAction,
): Promise<Report | null> {
  const data = await apiRequest<unknown>(
    `/api/social/admin/reports/${encodeURIComponent(id)}/resolve`,
    { method: 'POST', auth: true, body: { action } },
  );
  const record = asRecord(unwrap(data));
  return normalizeReport(record.report ?? data);
}
