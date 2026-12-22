import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSession } from '../src/app/api';
import {
  adjustReviewSummary, canModerateCommunity, createComment, createReport,
  createReview, createReviewReply, deleteComment, deleteReview,
  deleteReviewReply, feedEventIsOwn, feedEventMatchesFilter,
  feedEventTypeLabel, feedFilterEmptyText, feedTitleIdsKey,
  communityErrorMessage, fetchComments, fetchFeed, fetchReports, fetchReportsPage,
  fetchReviewReplies,
  fetchReviews, formatFeedEvent, formatRelativeTime, markReplyParentDeleted,
  parseFeedFilter,
  mergeMessagePage, mergeReportsPage, mergeReviewPage, normalizeComments,
  orderCommentThreads,
  normalizeCommentsPage, normalizeFeedPage, normalizeReports, normalizeReportsPage,
  normalizeReviewReply, reportIsOwn, reportResolutionLabel, reportTargetLabel,
  normalizeReviewRepliesPage, normalizeReviews, normalizeToggle,
  resolveReport, reviewEmptyState, reviewMatchesFilter, reviewSummaryLabel,
  toggleFeedLike, toggleReviewHelpful, updateComment, updateReview,
  updateReviewReply,
  type Review,
} from '../src/app/community';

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
  saveSession({
    sessionToken: 'token-1',
    user: { id: 'u1', username: 'nikita', avatarUrl: null, role: 'member' },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function lastCall(): { url: string; init: RequestInit } {
  const call = fetchMock.mock.calls.at(-1) as [string, RequestInit];
  return { url: call[0], init: call[1] };
}

describe('нормализация ленты', () => {
  it('контрактная форма: items, actor, likes, nextCursor', () => {
    const page = normalizeFeedPage({
      items: [{
        id: 'e1', type: 'list_updated',
        actor: { id: 'u2', displayName: 'Аня', avatarUrl: null, role: 'member' },
        titleId: 52991, titleName: 'Фрирен', posterUrl: 'https://x/p.jpg',
        payload: { status: 'watching', episodes: 12 },
        createdAt: '2026-12-19T10:00:00Z',
        likes: { count: 3, likedByMe: true },
      }],
      nextCursor: 'cursor-2',
    });
    expect(page.nextCursor).toBe('cursor-2');
    expect(page.items).toHaveLength(1);
    expect(page.items[0].actor.displayName).toBe('Аня');
    expect(page.items[0].titleId).toBe(52991);
    expect(page.items[0].likes).toEqual({ count: 3, likedByMe: true });
  });

  it('data-обёртка, snake_case и битые записи', () => {
    const page = normalizeFeedPage({
      data: {
        items: [
          {
            id: 'e2', type: 'level_up',
            author: { id: 'u3', username: 'boris', avatar_url: null, role: 'moderator' },
            payload: { level: 10 }, created_at: '2026-12-19T10:00:00Z',
            likeCount: 1, liked_by_me: false,
          },
          { type: 'без id' },
          null,
          'мусор',
        ],
        next_cursor: null,
      },
    });
    expect(page.items).toHaveLength(1);
    expect(page.items[0].actor.displayName).toBe('boris');
    expect(page.items[0].actor.role).toBe('moderator');
    expect(page.items[0].likes).toEqual({ count: 1, likedByMe: false });
    expect(page.nextCursor).toBeNull();
  });

  it('пустой и мусорный ответ — пустая страница, не падение', () => {
    expect(normalizeFeedPage(null)).toEqual({ items: [], nextCursor: null });
    expect(normalizeFeedPage({ items: 'нет' }).items).toEqual([]);
  });
});

describe('текст событий ленты', () => {
  it('списки, оценки, достижения, уровень, покупки, карточки', () => {
    // Точные типы и payload backend anhub-social.
    expect(formatFeedEvent({ type: 'list_status', payload: { status: 'planned' } }))
      .toBe('В списке: Планирую');
    expect(formatFeedEvent({ type: 'list_status', payload: { status: 'watching' } }))
      .toContain('Смотрю');
    expect(formatFeedEvent({ type: 'episodes', payload: { status: 'watching', episodes: 18 } }))
      .toBe('Просмотрено серий: 18');
    expect(formatFeedEvent({ type: 'score', payload: { status: 'completed', score: 9 } }))
      .toBe('Оценка 9/10');
    expect(formatFeedEvent({ type: 'achievement', payload: { code: 'first', title: 'Первый шаг', xp: 100 } }))
      .toContain('Достижение «Первый шаг»');
    expect(formatFeedEvent({ type: 'achievement', payload: { code: 'first', title: 'Первый шаг', xp: 100 } }))
      .toContain('+100 XP');
    expect(formatFeedEvent({ type: 'level', payload: { level: 10, xp: 5000 } }))
      .toBe('Уровень 10');
    expect(formatFeedEvent({ type: 'purchase', payload: { reason: 'shop_buy', price: 500 } }))
      .toBe('Покупка в магазине · 500 очк.');
    expect(formatFeedEvent({ type: 'card', payload: { cardNo: 3, source: 'watch', episode: 12, name: 'Ферн' } }))
      .toContain('Карточка «Ферн»');
    expect(formatFeedEvent({ type: 'card', payload: { cardNo: 3, source: 'watch' } }))
      .toContain('Карточка №3');
    expect(formatFeedEvent({ type: 'card', payload: { cardNo: 3, source: 'секретный-источник' } }))
      .not.toContain('секретный');
    expect(formatFeedEvent({ type: 'craft', payload: { itemId: 'badge-1', name: 'Значок Фрирен', rarity: 'rare' } }))
      .toContain('Крафт: «Значок Фрирен»');
    expect(formatFeedEvent({ type: 'review_created', payload: { recommended: true } }))
      .toContain('рекомендует');
    expect(formatFeedEvent({ type: 'comment_created', payload: {} }))
      .toBe('Новый комментарий');
    expect(formatFeedEvent({ type: 'неведомое', payload: {} }))
      .toBe('Новая активность');
  });

  it('старые покупки: код товара заменяется подписью, код в текст не попадает', () => {
    // Старое событие ленты: в payload только причина журнала shop:<itemId>.
    const page = normalizeFeedPage({
      items: [{
        id: 'purchase:1', type: 'purchase',
        actor: { id: 'u2', displayName: 'Аня', role: 'member' },
        payload: { reason: 'shop:card-pack', price: 200 },
        createdAt: '2026-12-19T10:00:00Z',
        likes: { count: 0, likedByMe: false },
      }],
    });
    const text = formatFeedEvent(page.items[0]);
    expect(text).toBe('Покупка в магазине: «Набор карточек» · 200 очк.');
    expect(text).not.toContain('shop:');
    expect(text).not.toContain('card-pack');
    // Остальные товары магазина и площадки подписываются так же.
    expect(formatFeedEvent({ type: 'purchase', payload: { reason: 'shop:bg-frieren', price: 500 } }))
      .toBe('Покупка в магазине: «Фон: Фрирен» · 500 очк.');
    expect(formatFeedEvent({ type: 'purchase', payload: { reason: 'shop:showcase-slot', price: 1000 } }))
      .toContain('«Слот витрины»');
    expect(formatFeedEvent({ type: 'purchase', payload: { reason: 'market:buy:frame-neon', price: 250 } }))
      .toBe('Покупка на площадке: «Рамка: неон» · 250 очк.');
    // Неизвестный код: общая фраза, кода в тексте нет и рендер не падает.
    const unknown = formatFeedEvent({
      type: 'purchase', payload: { reason: 'shop:future-thing', price: 10 },
    });
    expect(unknown).toBe('Покупка в магазине · 10 очк.');
    expect(unknown).not.toContain('future-thing');
    const unknownMarket = formatFeedEvent({
      type: 'purchase', payload: { reason: 'market:buy:card:52991:5', price: 10 },
    });
    expect(unknownMarket).toBe('Покупка на площадке · 10 очк.');
    expect(unknownMarket).not.toContain('52991');
    // Человеческое имя товара в payload по-прежнему показывается.
    expect(formatFeedEvent({
      type: 'purchase', payload: { reason: 'shop_buy', name: 'Набор карточек', price: 200 },
    })).toContain('«Набор карточек»');
    // Код вместо имени карточки/предмета не утекает в подпись.
    expect(formatFeedEvent({
      type: 'card', payload: { cardNo: 2, source: 'card_pack', name: 'shop:card-pack' },
    })).toBe('Карточка №2');
    expect(formatFeedEvent({
      type: 'craft', payload: { itemId: 'badge-1', name: 'craft:set:52991' },
    })).toBe('Крафт предмета');
  });

  it('относительное время по-русски', () => {
    const now = new Date('2026-12-20T12:00:00Z');
    expect(formatRelativeTime('2026-12-20T11:59:30Z', now)).toBe('только что');
    expect(formatRelativeTime('2026-12-20T11:45:00Z', now)).toBe('15 мин назад');
    expect(formatRelativeTime('2026-12-20T09:00:00Z', now)).toBe('3 ч назад');
    expect(formatRelativeTime('2026-12-19T12:00:00Z', now)).toBe('вчера');
    expect(formatRelativeTime('мусор', now)).toBe('');
    expect(formatRelativeTime(null, now)).toBe('');
  });
});

describe('отзывы: нормализация и сводка', () => {
  it('summary и myReview из контракта', () => {
    const data = normalizeReviews({
      items: [
        {
          id: 'r1', author: { id: 'u2', displayName: 'Аня', role: 'member' },
          recommended: true, body: 'Отлично', spoiler: false,
          createdAt: '2026-12-19T10:00:00Z',
          helpful: { count: 4, markedByMe: true }, repliesCount: 2,
        },
        {
          id: 'r2', author: { id: 'u3', displayName: 'Борис', role: 'member' },
          recommended: false, body: 'Скучно', spoiler: true,
          helpfulCount: 1, helpfulByMe: false, replies_count: 0,
        },
      ],
      summary: { total: 9, recommended: 7, notRecommended: 2 },
      nextCursor: 'reviews-cursor-2',
      myReview: {
        id: 'r9', author: { id: 'u1', displayName: 'Никита', role: 'member' },
        recommended: true, body: 'Мой', spoiler: false,
      },
    });
    expect(data.summary).toEqual({ total: 9, recommended: 7, notRecommended: 2 });
    expect(data.nextCursor).toBe('reviews-cursor-2');
    expect(data.myReview?.id).toBe('r9');
    expect(data.items[0].helpful).toEqual({ count: 4, markedByMe: true });
    expect(data.items[1].helpful).toEqual({ count: 1, markedByMe: false });
    expect(data.items[1].spoiler).toBe(true);
    expect(data.items[0].repliesCount).toBe(2);
    expect(data.items[1].repliesCount).toBe(0);
    expect(data.myReview?.repliesCount).toBe(0);
  });

  it('пустой тайтл: честные нули сводки и пустой список', () => {
    const data = normalizeReviews({
      items: [],
      summary: { total: 0, recommended: 0, notRecommended: 0 },
      myReview: null,
      nextCursor: null,
    });
    expect(data).toEqual({
      items: [],
      summary: { total: 0, recommended: 0, notRecommended: 0 },
      myReview: null,
      nextCursor: null,
    });
    expect(reviewEmptyState(data.summary, 'all', 0)).toBe('all');
  });

  it('фильтр не меняет сводку: total и части приходят по всем отзывам', () => {
    const data = normalizeReviews({
      items: [{
        id: 'r2', recommended: false, body: 'Не зашло', repliesCount: 3,
      }],
      summary: { total: 3, recommended: 2, notRecommended: 1 },
      myReview: { id: 'r9', recommended: true, body: 'Мой' },
      nextCursor: null,
    });
    expect(data.summary).toEqual({ total: 3, recommended: 2, notRecommended: 1 });
    expect(data.myReview?.id).toBe('r9');
    expect(reviewMatchesFilter(data.items[0], 'not_recommended')).toBe(true);
    expect(reviewMatchesFilter(data.items[0], 'recommended')).toBe(false);
    expect(reviewMatchesFilter(data.items[0], 'all')).toBe(true);
  });

  it('пустой фильтр отличается от пустого списка', () => {
    const summary = { total: 2, recommended: 2, notRecommended: 0 };
    expect(reviewEmptyState(summary, 'not_recommended', 0)).toBe('filter');
    expect(reviewEmptyState(summary, 'recommended', 2)).toBe('none');
    expect(reviewEmptyState(summary, 'all', 0)).toBe('none');
  });

  it('страницы склеиваются без дублей и перестановки видимых карточек', () => {
    const review = (id: string): Review => ({
      id, titleId: 52991,
      author: {
        id: `u-${id}`, displayName: id, username: null, avatarUrl: null,
        role: 'member',
      },
      recommended: true, body: id, spoiler: false,
      createdAt: null, updatedAt: null,
      helpful: { count: 0, markedByMe: false }, repliesCount: 0, mine: false,
    });
    const merged = mergeReviewPage(
      [review('r1'), review('r2')],
      [review('r2'), review('r3'), review('r3'), review('r4')],
    );
    expect(merged.map((item) => item.id)).toEqual(['r1', 'r2', 'r3', 'r4']);
  });

  it('дельта сводки: создание, смена вердикта и удаление', () => {
    const empty = { total: 0, recommended: 0, notRecommended: 0 };
    const created = adjustReviewSummary(empty, null, true);
    expect(created).toEqual({ total: 1, recommended: 1, notRecommended: 0 });
    const flipped = adjustReviewSummary(created, true, false);
    expect(flipped).toEqual({ total: 1, recommended: 0, notRecommended: 1 });
    expect(adjustReviewSummary(flipped, false, null)).toEqual(empty);
    // Повторное удаление не уводит счётчики в минус.
    expect(adjustReviewSummary(empty, false, null)).toEqual(empty);
  });

  it('без сводки считает по списку', () => {
    const data = normalizeReviews({
      data: {
        reviews: [
          { id: 'r1', recommended: true, body: 'да' },
          { id: 'r2', recommended: false, body: 'нет' },
          { id: 'r3', recommended: true, body: 'да' },
        ],
      },
    });
    expect(data.summary).toEqual({ total: 3, recommended: 2, notRecommended: 1 });
    expect(data.myReview).toBeNull();
  });

  it('словесная сводка в стиле Steam', () => {
    expect(reviewSummaryLabel(0, 0)).toBe('Отзывов пока нет');
    expect(reviewSummaryLabel(9, 1)).toContain('В основном положительные');
    expect(reviewSummaryLabel(9, 1)).toContain('90%');
    expect(reviewSummaryLabel(5, 5)).toContain('Смешанные');
    expect(reviewSummaryLabel(1, 9)).toContain('В основном отрицательные');
  });
});

describe('комментарии и жалобы: нормализация', () => {
  it('комментарии с автором и спойлером', () => {
    const items = normalizeComments({
      items: [{
        id: 'c1', author: { id: 'u2', displayName: 'Аня', role: 'member' },
        body: 'Финал сильный', spoiler: true, createdAt: '2026-12-19T10:00:00Z',
      }, { body: 'без id' }],
    });
    expect(items).toHaveLength(1);
    expect(items[0].spoiler).toBe(true);
    const page = normalizeCommentsPage({
      items: [{ id: 'c1', body: 'x', spoiler: false }],
      nextCursor: 'comments-cursor-2',
    });
    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).toBe('comments-cursor-2');
    expect(normalizeCommentsPage(null)).toEqual({ items: [], nextCursor: null });
  });

  it('жалобы со снапшотом цели', () => {
    const items = normalizeReports({
      items: [{
        id: 'rep1', targetType: 'comment', targetId: 'c1',
        reason: 'Спойлер без пометки', status: 'open', openCount: 3,
        createdAt: '2026-12-19T10:00:00Z',
        reporter: { id: 'u2', displayName: 'Аня', role: 'member' },
        target: {
          body: 'Текст комментария',
          author: { id: 'u3', displayName: 'Борис', role: 'member' },
          titleId: 52991, titleName: 'Фрирен',
        },
      }],
    });
    expect(items).toHaveLength(1);
    expect(items[0].targetBody).toBe('Текст комментария');
    expect(items[0].targetAuthor?.displayName).toBe('Борис');
    expect(items[0].reporter?.displayName).toBe('Аня');
    expect(items[0].titleId).toBe(52991);
    expect(items[0].openCount).toBe(3);
  });

  it('toggle-ответы в разных формах', () => {
    expect(normalizeToggle({ likes: { count: 5, likedByMe: true } }, 'likes'))
      .toEqual({ count: 5, active: true, pointsAwarded: 0 });
    // Контракт helpful backend: { helpful: boolean, count, pointsAwarded }.
    expect(normalizeToggle({ helpful: true, count: 3, pointsAwarded: 5 }, 'helpful'))
      .toEqual({ count: 3, active: true, pointsAwarded: 5 });
    expect(normalizeToggle({ helpful: false, count: 2, pointsAwarded: 0 }, 'helpful'))
      .toEqual({ count: 2, active: false, pointsAwarded: 0 });
    expect(normalizeToggle({ liked: true, count: 4 }, 'likes'))
      .toEqual({ count: 4, active: true, pointsAwarded: 0 });
    expect(normalizeToggle({ ok: true }, 'likes')).toBeNull();
    expect(normalizeToggle(null, 'helpful')).toBeNull();
  });

  it('модерация доступна moderator+', () => {
    expect(canModerateCommunity('moderator')).toBe(true);
    expect(canModerateCommunity('admin')).toBe(true);
    expect(canModerateCommunity('developer')).toBe(true);
    expect(canModerateCommunity('member')).toBe(false);
    expect(canModerateCommunity('мусор')).toBe(false);
  });
});

describe('ответы: адресат, tombstone, страницы без дублей', () => {
  it('комментарий-ответ несёт replyTo со снимком адресата', () => {
    const items = normalizeComments({
      items: [{
        id: 'c2', titleId: 52991,
        author: { id: 'u3', displayName: 'Борис', role: 'member' },
        body: 'Ответ', spoiler: false, replyToId: 'c1',
        replyTo: {
          id: 'c1',
          author: { id: 'u2', displayName: 'Аня', avatarUrl: null },
          deleted: false,
        },
        mine: true, createdAt: '2026-12-20T10:00:00Z',
      }],
    });
    expect(items[0].replyToId).toBe('c1');
    expect(items[0].replyTo).toEqual({
      id: 'c1',
      author: { id: 'u2', displayName: 'Аня', avatarUrl: null },
      deleted: false,
    });
    expect(items[0].mine).toBe(true);
  });

  it('удалённый родитель: ответ сохраняется, адресат deleted', () => {
    const reply = normalizeReviewReply({
      id: 'rr2', reviewId: 'r1', titleId: 52991, body: 'Ответ на ответ',
      spoiler: true, replyToId: 'rr1',
      replyTo: {
        id: 'rr1',
        author: { id: 'u2', displayName: 'Аня', avatarUrl: 'https://x/a.jpg' },
        deleted: true,
      },
    });
    expect(reply?.reviewId).toBe('r1');
    expect(reply?.replyTo?.deleted).toBe(true);
    expect(reply?.replyTo?.author.displayName).toBe('Аня');
    const page = normalizeReviewRepliesPage({
      items: [{ id: 'rr1', reviewId: 'r1', body: 'Первый' }],
      nextCursor: 'replies-cursor-2',
    });
    expect(page.items[0].replyTo).toBeNull();
    expect(page.nextCursor).toBe('replies-cursor-2');
    expect(normalizeReviewRepliesPage(null)).toEqual({ items: [], nextCursor: null });
  });

  it('orderCommentThreads: ответ под родителем, корни новые сверху', () => {
    const row = (id: string, at: string, replyToId: string | null = null) => ({
      id, replyToId, createdAt: at,
    });
    const ordered = orderCommentThreads([
      row('new-root', '2026-12-22T11:00:00Z'),
      row('reply', '2026-12-22T10:05:00Z', 'parent'),
      row('nested', '2026-12-22T10:06:00Z', 'reply'),
      row('parent', '2026-12-22T10:00:00Z'),
      row('orphan', '2026-12-22T09:00:00Z', 'deleted-parent'),
      row('reply', '2026-12-22T10:05:00Z', 'parent'),
    ]);
    expect(ordered.map((r) => r.id)).toEqual([
      'new-root', 'parent', 'reply', 'nested', 'orphan',
    ]);
    // Цикл в битых данных не вешает и не теряет строки.
    expect(orderCommentThreads([
      row('a', '2026-12-22T10:00:00Z', 'b'),
      row('b', '2026-12-22T11:00:00Z', 'a'),
    ]).map((r) => r.id).sort()).toEqual(['a', 'b']);
  });

  it('mergeMessagePage без дублей и перестановки, tombstone локально', () => {
    const row = (id: string, replyToId: string | null = null) => ({
      id, replyToId,
      replyTo: replyToId
        ? { id: replyToId, author: { id: 'u2', displayName: 'Аня', avatarUrl: null }, deleted: false }
        : null,
    });
    expect(mergeMessagePage([row('a'), row('b')], [row('b'), row('c'), row('c')])
      .map((item) => item.id)).toEqual(['a', 'b', 'c']);
    const marked = markReplyParentDeleted([row('a'), row('b', 'a'), row('c', 'x')], 'a');
    expect(marked[1].replyTo?.deleted).toBe(true);
    expect(marked[2].replyTo?.deleted).toBe(false);
  });

  it('жалоба на ответ к отзыву: targetType review_reply со снапшотом', () => {
    const items = normalizeReports({
      items: [{
        id: 'rep9', targetType: 'review_reply', targetId: 'rr1',
        reason: 'Спойлер', status: 'open',
        target: {
          body: 'Текст ответа',
          author: { id: 'u3', displayName: 'Борис', role: 'member' },
          titleId: 52991,
        },
      }],
    });
    expect(items[0].targetType).toBe('review_reply');
    expect(items[0].targetBody).toBe('Текст ответа');
  });

  it('жалобы: review_reply, resolution/resolvedAt, spoiler/recommended/reviewId', () => {
    const page = normalizeReportsPage({
      items: [
        {
          id: 'rep-reply', targetType: 'review_reply', targetId: 'rr1',
          reason: 'Спойлер', status: 'resolved', resolution: 'deleted_by_moderator',
          createdAt: '2026-12-20T10:00:00Z', resolvedAt: '2026-12-20T11:00:00Z',
          openCount: 0,
          reporter: { id: 'u2', displayName: 'Аня', role: 'member' },
          target: {
            titleId: 52991, body: 'Ответ со спойлером', spoiler: true,
            reviewId: 'rev1', createdAt: '2026-12-20T09:00:00Z',
            author: { id: 'u3', displayName: 'Борис', role: 'member' },
          },
        },
        {
          id: 'rep-review', targetType: 'review', targetId: 'rev2',
          reason: 'Оскорбления', status: 'open',
          target: {
            titleId: 52991, body: 'Отзыв', spoiler: false, recommended: false,
            author: { id: 'u1', displayName: 'Я', role: 'moderator' },
          },
        },
      ],
      nextCursor: 'cursor-2',
    });
    expect(page.nextCursor).toBe('cursor-2');
    expect(reportTargetLabel('review_reply')).toBe('Ответ к отзыву');
    expect(page.items[0]).toMatchObject({
      resolution: 'deleted_by_moderator',
      resolvedAt: '2026-12-20T11:00:00Z',
      openCount: 0,
      targetSpoiler: true,
      targetRecommended: null,
      targetReviewId: 'rev1',
    });
    expect(reportResolutionLabel('deleted_by_moderator')).toContain('удалён модератором');
    expect(page.items[1].targetRecommended).toBe(false);
    expect(page.items[1].targetSpoiler).toBe(false);
    // Нет openCount в ответе — null «нет данных», а не выдуманная единица.
    expect(page.items[1].openCount).toBeNull();
    expect(reportIsOwn(page.items[1], 'u1')).toBe(true);
    expect(reportIsOwn(page.items[1], 'u9')).toBe(false);
    expect(communityErrorMessage({ code: 'self_moderation' })).toContain('другой модератор');
    expect(mergeReportsPage(page.items, [page.items[0], { ...page.items[1], id: 'rep3' }])
      .map((item) => item.id)).toEqual(['rep-reply', 'rep-review', 'rep3']);
    expect(normalizeReportsPage(null)).toEqual({ items: [], nextCursor: null });
  });
});

describe('API-маршруты контракта', () => {
  it('лента с курсором и лимитом, лайк toggle', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ items: [], nextCursor: null }));
    await fetchFeed('cur-1', 20);
    expect(lastCall().url).toContain('/api/social/feed?');
    expect(lastCall().url).toContain('cursor=cur-1');
    expect(lastCall().url).toContain('limit=20');
    expect(lastCall().url).toContain('filter=all');

    fetchMock.mockResolvedValue(jsonResponse({ items: [], nextCursor: null }));
    await fetchFeed(null, 20, 'reviews');
    expect(lastCall().url).toContain('filter=reviews');

    fetchMock.mockResolvedValue(jsonResponse({ liked: true, count: 4 }));
    // ID событий backend содержат двоеточия и точки — обязателен encodeURIComponent.
    await expect(toggleFeedLike('list:u2.52991:2026'))
      .resolves.toEqual({ count: 4, active: true, pointsAwarded: 0 });
    expect(lastCall().url).toContain('/api/social/feed/list%3Au2.52991%3A2026/like');
    expect(lastCall().init.method).toBe('POST');
  });

  it('отзывы: список, создать, изменить, удалить, полезность', async () => {
    const emptyPage = {
      items: [],
      summary: { total: 0, recommended: 0, notRecommended: 0 },
      myReview: null, nextCursor: null,
    };
    fetchMock.mockResolvedValue(jsonResponse(emptyPage));
    await fetchReviews(52991);
    expect(lastCall().url).toContain(
      '/api/social/titles/52991/reviews?filter=all&sort=helpful&limit=10',
    );
    fetchMock.mockResolvedValue(jsonResponse(emptyPage));
    await fetchReviews(52991, { sort: 'new', filter: 'recommended' });
    expect(lastCall().url).toContain('filter=recommended&sort=new&limit=10');
    fetchMock.mockResolvedValue(jsonResponse(emptyPage));
    await fetchReviews(52991, {
      sort: 'helpful', filter: 'not_recommended', cursor: 'cur:2', limit: 10,
    });
    expect(lastCall().url).toContain('filter=not_recommended');
    expect(lastCall().url).toContain('cursor=cur%3A2');

    fetchMock.mockResolvedValue(jsonResponse({
      review: { id: 'r1', recommended: true, body: 'Хорошо', spoiler: false },
    }));
    const created = await createReview(52991, { recommended: true, body: 'Хорошо', spoiler: false });
    expect(created?.id).toBe('r1');
    expect(lastCall().init.method).toBe('POST');
    expect(JSON.parse(lastCall().init.body as string))
      .toEqual({ recommended: true, body: 'Хорошо', spoiler: false });

    fetchMock.mockResolvedValue(jsonResponse({ id: 'r1', recommended: false, body: 'Передумал', spoiler: true }));
    await updateReview('r1', { recommended: false, body: 'Передумал', spoiler: true });
    expect(lastCall().url).toContain('/api/social/reviews/r1');
    expect(lastCall().init.method).toBe('PATCH');

    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    await deleteReview('r1');
    expect(lastCall().init.method).toBe('DELETE');

    fetchMock.mockResolvedValue(jsonResponse({ helpful: true, count: 3, pointsAwarded: 5 }));
    await expect(toggleReviewHelpful('r1'))
      .resolves.toEqual({ count: 3, active: true, pointsAwarded: 5 });
    expect(lastCall().url).toContain('/api/social/reviews/r1/helpful');
  });

  it('комментарии: список, создать, изменить, удалить', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ items: [], nextCursor: 'c2' }));
    const commentsPage = await fetchComments(52991);
    expect(commentsPage.nextCursor).toBe('c2');
    expect(lastCall().url).toContain('/api/social/titles/52991/comments');
    fetchMock.mockResolvedValue(jsonResponse({ items: [], nextCursor: null }));
    await fetchComments(52991, 'cur:2');
    expect(lastCall().url).toContain('cursor=cur%3A2');

    fetchMock.mockResolvedValue(jsonResponse({
      comment: { id: 'c1', body: 'Привет', spoiler: false },
    }));
    const created = await createComment(52991, { body: 'Привет', spoiler: false });
    expect(created?.id).toBe('c1');
    expect(lastCall().init.method).toBe('POST');

    fetchMock.mockResolvedValue(jsonResponse({ id: 'c1', body: 'Правка', spoiler: true }));
    await updateComment('c1', { body: 'Правка', spoiler: true });
    expect(lastCall().url).toContain('/api/social/comments/c1');
    expect(lastCall().init.method).toBe('PATCH');

    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    await deleteComment('c1');
    expect(lastCall().init.method).toBe('DELETE');
  });

  it('ответы к отзыву: список, создать с адресатом, изменить, удалить', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ items: [], nextCursor: 'rc2' }));
    const page = await fetchReviewReplies(52991, 'r1');
    expect(page.nextCursor).toBe('rc2');
    expect(lastCall().url).toContain(
      '/api/social/titles/52991/reviews/r1/replies?sort=old&limit=20',
    );
    fetchMock.mockResolvedValue(jsonResponse({ items: [], nextCursor: null }));
    await fetchReviewReplies(52991, 'r1', { sort: 'new', cursor: 'cur:2', limit: 5 });
    expect(lastCall().url).toContain('sort=new');
    expect(lastCall().url).toContain('cursor=cur%3A2');
    expect(lastCall().url).toContain('limit=5');

    fetchMock.mockResolvedValue(jsonResponse({
      reply: {
        id: 'rr2', reviewId: 'r1', titleId: 52991, body: 'Ответ', spoiler: true,
        replyToId: 'rr1',
        replyTo: {
          id: 'rr1',
          author: { id: 'u2', displayName: 'Аня', avatarUrl: null },
          deleted: false,
        },
      },
    }));
    const created = await createReviewReply(52991, 'r1', {
      body: 'Ответ', spoiler: true, replyToId: 'rr1',
    });
    expect(created?.replyTo?.author.displayName).toBe('Аня');
    expect(lastCall().init.method).toBe('POST');
    expect(JSON.parse(lastCall().init.body as string))
      .toEqual({ body: 'Ответ', spoiler: true, replyToId: 'rr1' });

    fetchMock.mockResolvedValue(jsonResponse({
      reply: { id: 'rr2', reviewId: 'r1', body: 'Правка', spoiler: false },
    }));
    await updateReviewReply('rr2', { body: 'Правка', spoiler: false });
    expect(lastCall().url).toContain('/api/social/review-replies/rr2');
    expect(lastCall().init.method).toBe('PATCH');
    expect(JSON.parse(lastCall().init.body as string))
      .toEqual({ body: 'Правка', spoiler: false });

    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    await deleteReviewReply('rr2');
    expect(lastCall().url).toContain('/api/social/review-replies/rr2');
    expect(lastCall().init.method).toBe('DELETE');
  });

  it('комментарий-ответ отправляет replyToId, обычный — без него', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      comment: { id: 'c2', body: 'Ответ', spoiler: false, replyToId: 'c1' },
    }));
    await createComment(52991, { body: 'Ответ', spoiler: false, replyToId: 'c1' });
    expect(JSON.parse(lastCall().init.body as string))
      .toEqual({ body: 'Ответ', spoiler: false, replyToId: 'c1' });
    fetchMock.mockResolvedValue(jsonResponse({
      comment: { id: 'c3', body: 'Обычный', spoiler: false },
    }));
    await createComment(52991, { body: 'Обычный', spoiler: false });
    expect(JSON.parse(lastCall().init.body as string))
      .toEqual({ body: 'Обычный', spoiler: false });
  });

  it('жалобы: создать, очередь, resolve dismiss/delete', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    await createReport('review', 'r1', 'Оскорбления');
    expect(lastCall().url).toContain('/api/social/reports');
    expect(JSON.parse(lastCall().init.body as string))
      .toEqual({ targetType: 'review', targetId: 'r1', reason: 'Оскорбления' });

    fetchMock.mockResolvedValue(jsonResponse({ items: [], nextCursor: 'c2' }));
    await expect(fetchReportsPage('open', null, 20))
      .resolves.toEqual({ items: [], nextCursor: 'c2' });
    expect(lastCall().url).toContain('/api/social/admin/reports?status=open&limit=20');
    fetchMock.mockResolvedValue(jsonResponse({ items: [], nextCursor: null }));
    await fetchReportsPage('all', 'cur+/=', 20);
    expect(lastCall().url).toContain('status=all');
    expect(lastCall().url).toContain('cursor=cur%2B%2F%3D');
    fetchMock.mockResolvedValue(jsonResponse({ items: [], nextCursor: null }));
    await fetchReports();
    expect(lastCall().url).toContain('/api/social/admin/reports?status=open');

    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    await resolveReport('rep1', 'dismiss');
    expect(lastCall().url).toContain('/api/social/admin/reports/rep1/resolve');
    expect(JSON.parse(lastCall().init.body as string)).toEqual({ action: 'dismiss' });

    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    await resolveReport('rep2', 'delete');
    expect(JSON.parse(lastCall().init.body as string)).toEqual({ action: 'delete' });
  });

  it('все запросы с авторизацией', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ items: [], nextCursor: null }));
    await fetchFeed();
    const headers = lastCall().init.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer token-1');
  });
});


describe('фильтр ленты', () => {
  it('группы типов: просмотр, отзывы, достижения и покупки', () => {
    const matches = (type: string, filter: Parameters<typeof feedEventMatchesFilter>[1]) =>
      feedEventMatchesFilter({ type }, filter);
    for (const type of ['list_status', 'episodes', 'score']) {
      expect(matches(type, 'watch')).toBe(true);
      expect(matches(type, 'reviews')).toBe(false);
    }
    expect(matches('review', 'reviews')).toBe(true);
    expect(matches('review', 'watch')).toBe(false);
    for (const type of ['achievement', 'level', 'purchase', 'card', 'craft']) {
      expect(matches(type, 'achievements_purchases')).toBe(true);
      expect(matches(type, 'watch')).toBe(false);
    }
    expect(matches('purchase', 'all')).toBe(true);
    expect(matches('unknown_type', 'all')).toBe(true);
    expect(matches('unknown_type', 'watch')).toBe(false);
  });

  it('мусорный фильтр из ссылки — все события, пустые тексты честные', () => {
    expect(parseFeedFilter('reviews')).toBe('reviews');
    expect(parseFeedFilter('bogus')).toBe('all');
    expect(parseFeedFilter(null)).toBe('all');
    expect(feedFilterEmptyText('reviews').title).toContain('Отзывов');
    expect(feedFilterEmptyText('watch').title).toContain('просмотра');
    expect(feedFilterEmptyText('achievements_purchases').title)
      .toContain('Достижений и покупок');
  });

  it('событие отзыва подписывается по вердикту', () => {
    expect(formatFeedEvent({ type: 'review', payload: { recommended: true } }))
      .toBe('Отзыв: рекомендует');
    expect(formatFeedEvent({ type: 'review', payload: { recommended: false } }))
      .toBe('Отзыв: не рекомендует');
  });
});

describe('своё событие, названия и маркеры ленты', () => {
  it('isOwn нормализуется из контракта и вариаций, легаси-лайк не теряется', () => {
    const page = normalizeFeedPage({
      items: [
        { id: 'own-1', type: 'score', isOwn: true,
          actor: { id: 'u1', displayName: 'Я' }, payload: { score: 8 },
          likes: { count: 2, likedByMe: true } },
        { id: 'own-2', type: 'level', is_mine: true,
          actor: { id: 'u1', displayName: 'Я' }, payload: { level: 3 },
          likes: { count: 0, likedByMe: false } },
        { id: 'friend-1', type: 'level',
          actor: { id: 'u2', displayName: 'Аня' }, payload: { level: 3 },
          likes: { count: 0, likedByMe: false } },
      ],
    });
    expect(page.items.map((item) => item.isOwn)).toEqual([true, true, false]);
    expect(page.items[0].likes).toEqual({ count: 2, likedByMe: true });
  });

  it('своё определяется по isOwn или совпадению актора с участником', () => {
    const actor = { id: 'u2', displayName: 'Аня', username: null, avatarUrl: null, role: 'member' as const };
    expect(feedEventIsOwn({ isOwn: true, actor }, 'u1')).toBe(true);
    expect(feedEventIsOwn({ isOwn: false, actor }, 'u2')).toBe(true);
    expect(feedEventIsOwn({ isOwn: false, actor }, 'u1')).toBe(false);
    expect(feedEventIsOwn({ isOwn: false, actor: { ...actor, id: '' } }, '')).toBe(false);
    expect(feedEventIsOwn({ isOwn: false, actor }, null)).toBe(false);
  });

  it('ключ названий зависит от набора id, а не от лайков и порядка', () => {
    const before = [
      { titleId: 52991 }, { titleId: null }, { titleId: 20 }, { titleId: 52991 },
    ];
    // Лайк меняет событие, но не titleId: ключ тот же, чтение снимка живёт.
    const afterLike = [...before].reverse();
    expect(feedTitleIdsKey(before)).toBe('20,52991');
    expect(feedTitleIdsKey(afterLike)).toBe(feedTitleIdsKey(before));
    expect(feedTitleIdsKey([{ titleId: 20 }])).not.toBe(feedTitleIdsKey(before));
    expect(feedTitleIdsKey([])).toBe('');
    expect(feedTitleIdsKey(null)).toBe('');
  });

  it('тип-маркер короткий и честный для известных и неизвестных типов', () => {
    expect(feedEventTypeLabel('list_status')).toBe('Список');
    expect(feedEventTypeLabel('episodes')).toBe('Просмотр');
    expect(feedEventTypeLabel('score')).toBe('Оценка');
    expect(feedEventTypeLabel('achievement')).toBe('Достижение');
    expect(feedEventTypeLabel('purchase')).toBe('Покупка');
    expect(feedEventTypeLabel('card')).toBe('Карточка');
    expect(feedEventTypeLabel('craft')).toBe('Крафт');
    expect(feedEventTypeLabel('review')).toBe('Отзыв');
    expect(feedEventTypeLabel('неведомое')).toBe('Событие');
  });

  it('пустые состояния честно называют свои события и события друзей', () => {
    for (const filter of ['all', 'watch', 'reviews', 'achievements_purchases'] as const) {
      const text = feedFilterEmptyText(filter);
      expect(`${text.title} ${text.text}`).toContain('ваш');
      expect(`${text.title} ${text.text}`).toContain('друз');
    }
  });

  it('формулировки событий без гендерных глаголов', () => {
    const texts = [
      formatFeedEvent({ type: 'list_status', payload: { status: 'watching' } }),
      formatFeedEvent({ type: 'episodes', payload: {} }),
      formatFeedEvent({ type: 'score', payload: {} }),
      formatFeedEvent({ type: 'achievement', payload: {} }),
      formatFeedEvent({ type: 'level', payload: {} }),
      formatFeedEvent({ type: 'craft', payload: {} }),
      formatFeedEvent({ type: 'card', payload: {} }),
      formatFeedEvent({ type: 'purchase', payload: {} }),
      formatFeedEvent({ type: 'review', payload: {} }),
      formatFeedEvent({ type: 'comment', payload: {} }),
      formatFeedEvent({ type: 'friend', payload: {} }),
    ];
    for (const text of texts) {
      expect(text).not.toMatch(/\(а\)|\(ла\)|\(ась\)/);
    }
  });
});
