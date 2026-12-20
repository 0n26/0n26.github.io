// Лёгкий клиент счётчиков сообщества тайтла для быстрых переходов
// «Отзывы / Комментарии» под шапкой страницы тайтла. Отдельный модуль,
// а не community.ts: тот тянет соцслой в ленивый чанк, а счётчики нужны
// сразу и не должны ни раздувать главный бандл, ни блокировать плеер.
// Контракт backend (gateway проксирует в anhub-social, сессия обязательна):
//   GET /api/social/titles/:id/community-summary
//     -> { titleId, reviews: { total, recommended, notRecommended },
//          comments: { total } }
// comments считает только комментарии тайтла (context title), ответы к
// отзывам в него не входят — это гарантирует backend.
import { apiRequest } from './api';

export interface TitleCommunitySummary {
  titleId: number;
  reviews: { total: number; recommended: number; notRecommended: number };
  comments: { total: number };
}

type Raw = Record<string, unknown>;

function asRecord(value: unknown): Raw {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Raw)
    : {};
}

/** Счётчик: конечное неотрицательное число; строка-число тоже годится. */
function count(...values: unknown[]): number | null {
  for (const value of values) {
    const n = typeof value === 'string' && value.trim() ? Number(value) : value;
    if (typeof n === 'number' && Number.isFinite(n) && n >= 0) {
      return Math.floor(n);
    }
  }
  return null;
}

/**
 * Нормализация сводки. Битый ответ — null, а не выдуманные нули: UI в этом
 * случае показывает прочерк и повтор, ложный «0» участнику не рисуем.
 * total отзывов при отсутствии восстанавливается из recommended +
 * notRecommended; если total меньше суммы частей, верим частям.
 * expectedTitleId: ответ чужого тайтла (гонка смены страницы) — null.
 */
export function normalizeCommunitySummary(
  raw: unknown,
  expectedTitleId?: number,
): TitleCommunitySummary | null {
  const record = asRecord(raw);
  const data = asRecord('data' in record && record.data !== undefined ? record.data : raw);
  const titleId = count(data.titleId, data.title_id, data.shikimoriId, data.shikimori_id);
  if (titleId === null || titleId <= 0) return null;
  if (expectedTitleId !== undefined && titleId !== expectedTitleId) return null;

  const reviewsRaw = asRecord(data.reviews);
  const recommended = count(
    reviewsRaw.recommended, reviewsRaw.recommendedCount, reviewsRaw.positive,
  );
  const notRecommended = count(
    reviewsRaw.notRecommended, reviewsRaw.not_recommended,
    reviewsRaw.notRecommendedCount, reviewsRaw.negative,
  );
  const reviewsTotal = count(reviewsRaw.total, reviewsRaw.count);
  if (recommended === null || notRecommended === null) return null;
  // total прислали, но битый (отрицательный/не число) — ответу не верим,
  // а не молча чиним его из частей.
  if (reviewsTotal === null
    && (reviewsRaw.total !== undefined || reviewsRaw.count !== undefined)) return null;
  const parts = recommended + notRecommended;

  const commentsRaw = asRecord(data.comments);
  const commentsTotal = count(commentsRaw.total, commentsRaw.count);
  if (commentsTotal === null) return null;

  return {
    titleId,
    reviews: {
      total: reviewsTotal === null ? parts : Math.max(reviewsTotal, parts),
      recommended,
      notRecommended,
    },
    comments: { total: commentsTotal },
  };
}

export async function fetchCommunitySummary(
  titleId: number,
): Promise<TitleCommunitySummary> {
  const data = await apiRequest<unknown>(
    `/api/social/titles/${titleId}/community-summary`,
    { auth: true },
  );
  const summary = normalizeCommunitySummary(data, titleId);
  if (!summary) throw new Error('Счётчики сообщества пришли в неожиданном формате.');
  return summary;
}

/**
 * Локальное обновление счётчиков после создания/правки/удаления: секции
 * отзывов и комментариев публикуют авторитетную сводку своего счётчика,
 * быстрые переходы под шапкой применяют её сразу, а не показывают
 * устаревшее число до перезагрузки страницы. Обновление отзывов не
 * трогает комментарии и наоборот; ответы к отзывам счётчик комментариев
 * не публикуют вовсе — он считает только комментарии тайтла.
 */
export const COMMUNITY_SUMMARY_EVENT = 'anhub:community-summary';

export interface ReviewSummaryUpdate {
  titleId: number;
  reviews: TitleCommunitySummary['reviews'];
}

export function publishReviewSummary(
  titleId: number,
  reviews: TitleCommunitySummary['reviews'],
  target: Pick<EventTarget, 'dispatchEvent'> | undefined =
    typeof window !== 'undefined' ? window : undefined,
): void {
  target?.dispatchEvent(new CustomEvent<ReviewSummaryUpdate>(
    COMMUNITY_SUMMARY_EVENT,
    { detail: { titleId, reviews } },
  ));
}

/** Применить обновление к уже загруженной сводке того же тайтла. */
export function applyReviewSummaryUpdate(
  current: TitleCommunitySummary,
  update: ReviewSummaryUpdate,
): TitleCommunitySummary {
  if (current.titleId !== update.titleId) return current;
  return { ...current, reviews: update.reviews };
}

/** Проверка detail события: чужой/битый payload счётчики не меняет. */
export function parseReviewSummaryUpdate(value: unknown): ReviewSummaryUpdate | null {
  const record = asRecord(value);
  const titleId = count(record.titleId);
  const reviewsRaw = asRecord(record.reviews);
  const total = count(reviewsRaw.total);
  const recommended = count(reviewsRaw.recommended);
  const notRecommended = count(reviewsRaw.notRecommended);
  if (!titleId || total === null || recommended === null || notRecommended === null) {
    return null;
  }
  return {
    titleId,
    reviews: {
      total: Math.max(total, recommended + notRecommended),
      recommended,
      notRecommended,
    },
  };
}

export interface CommentsSummaryUpdate {
  titleId: number;
  comments: { total: number };
}

/** Объединённое обновление: может нести отзывы, комментарии или оба. */
export interface CommunitySummaryUpdate {
  titleId: number;
  reviews?: TitleCommunitySummary['reviews'];
  comments?: { total: number };
}

export function publishCommentsSummary(
  titleId: number,
  total: number,
  target: Pick<EventTarget, 'dispatchEvent'> | undefined =
    typeof window !== 'undefined' ? window : undefined,
): void {
  target?.dispatchEvent(new CustomEvent<CommentsSummaryUpdate>(
    COMMUNITY_SUMMARY_EVENT,
    { detail: { titleId, comments: { total: Math.max(0, Math.floor(total)) } } },
  ));
}

/** Применить обновление комментариев только к своему тайтлу. */
export function applyCommentsSummaryUpdate(
  current: TitleCommunitySummary,
  update: CommentsSummaryUpdate,
): TitleCommunitySummary {
  if (current.titleId !== update.titleId) return current;
  return { ...current, comments: update.comments };
}

export function applyCommunitySummaryUpdate(
  current: TitleCommunitySummary,
  update: CommunitySummaryUpdate,
): TitleCommunitySummary {
  if (current.titleId !== update.titleId) return current;
  return {
    ...current,
    ...(update.reviews ? { reviews: update.reviews } : {}),
    ...(update.comments ? { comments: update.comments } : {}),
  };
}

/** Проверка detail события целиком: битая часть отбрасывается, не вся сводка. */
export function parseCommunitySummaryUpdate(
  value: unknown,
): CommunitySummaryUpdate | null {
  const record = asRecord(value);
  const titleId = count(record.titleId);
  if (!titleId) return null;
  const reviews = parseReviewSummaryUpdate(value)?.reviews;
  const commentsTotal = count(asRecord(record.comments).total);
  if (!reviews && commentsTotal === null) return null;
  return {
    titleId,
    ...(reviews ? { reviews } : {}),
    ...(commentsTotal !== null ? { comments: { total: commentsTotal } } : {}),
  };
}
