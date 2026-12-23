// Лента /feed: свои события и события друзей (списки, оценки, достижения,
// уровень, покупки, карточки) с лайками и курсорной пагинацией.
// Своё событие не лайкается: статичный счётчик, если лайки есть.
// Ленивый чанк (lazy-pages), в главный бандл не входит.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { getSession } from '../app/api';
import { animePath } from '../app/router';
import {
  FEED_FILTER_ITEMS, communityErrorMessage, feedEventIsOwn,
  feedEventMatchesFilter, feedEventTypeLabel, feedFilterEmptyText,
  feedTitleIdsKey, fetchFeed, formatFeedEvent, formatFullDate, mergeFeedRefresh,
  formatRelativeTime, parseFeedFilter, toggleFeedLike,
  type FeedEvent, type FeedFilter,
} from '../app/community';
import { catalogSnapshotStore } from '../app/catalog-cache';
import { onDataWake, subscribeDataChange } from '../app/data-events';
import { catalogTitleMap, type CatalogTitleRef } from '../app/social';
import { LoginRequired, isUnauthorized } from '../ui/States';
import { Poster } from '../ui/TitleCard';
import { ActorLink, CommunityError, HeartIcon } from '../ui/Community';

interface ActionError {
  message: string;
  unauthorized: boolean;
}

function actionError(error: unknown, fallback: string): ActionError {
  if (isUnauthorized(error)) {
    return {
      message: 'Сессия истекла или вход не выполнен.',
      unauthorized: true,
    };
  }
  return { message: `${fallback}: ${communityErrorMessage(error)}`, unauthorized: false };
}

function LoginAgainLink() {
  return <a href="/login?returnTo=%2Ffeed">Войти снова</a>;
}

function FeedCard({ event, titles, now, own, busy, error, onLike }: {
  event: FeedEvent;
  /** Названия/постеры из локального кэша каталога: backend их не отдаёт. */
  titles: Map<number, CatalogTitleRef>;
  now: Date;
  own: boolean;
  busy: boolean;
  error: ActionError | undefined;
  onLike: (event: FeedEvent) => void;
}) {
  const text = formatFeedEvent(event);
  const ref = event.titleId !== null ? titles.get(event.titleId) : undefined;
  const titleName = event.titleName ?? ref?.name
    ?? (event.titleId !== null ? `Аниме #${event.titleId}` : null);
  const posterUrl = event.posterUrl ?? ref?.posterUrl ?? null;
  const relative = formatRelativeTime(event.createdAt, now);
  const liked = event.likes.likedByMe;
  const errorId = `feed-like-error-${event.id}`;
  return (
    <li className="feed-card" data-testid="feed-card">
      <div className="feed-card-main">
        <div className="feed-card-head">
          <ActorLink actor={event.actor} size={44} />
          {relative ? (
            <time
              className="muted small feed-card-time"
              dateTime={event.createdAt ?? undefined}
              title={formatFullDate(event.createdAt)}
            >
              {relative}
            </time>
          ) : null}
          <span className="feed-type-marker" data-testid="feed-type-marker">
            <span className="feed-type-dot" aria-hidden="true" />
            {feedEventTypeLabel(event.type)}
          </span>
        </div>
        <p className="feed-card-text">
          <span>{text}</span>
          {titleName ? (
            <>
              {' · '}
              {event.titleId !== null ? (
                <a className="feed-title-link" href={animePath(event.titleId)}>
                  {titleName}
                </a>
              ) : (
                <strong>{titleName}</strong>
              )}
            </>
          ) : null}
        </p>
        <div className="feed-card-meta">
          {own ? (
            event.likes.count > 0 ? (
              <span
                className="feed-like-static"
                role="img"
                aria-label={`Ваше событие, лайков: ${event.likes.count}`}
                data-testid="feed-like-static"
              >
                <HeartIcon filled />
                <span className="feed-like-count">{event.likes.count}</span>
              </span>
            ) : null
          ) : (
            <button
              type="button"
              className={liked ? 'btn btn-ghost btn-small feed-like is-liked' : 'btn btn-ghost btn-small feed-like'}
              aria-pressed={liked}
              aria-busy={busy || undefined}
              aria-disabled={busy || undefined}
              aria-describedby={error ? errorId : undefined}
              aria-label={liked
                ? `Убрать лайк с события участника ${event.actor.displayName}`
                : `Поставить лайк событию участника ${event.actor.displayName}`}
              data-testid="feed-like"
              onClick={() => onLike(event)}
            >
              <HeartIcon filled={liked} />
              {event.likes.count > 0 ? (
                <span className="feed-like-count">{event.likes.count}</span>
              ) : null}
            </button>
          )}
        </div>
        {error ? (
          <p className="error feed-like-error" role="alert" id={errorId}>
            {error.message}{' '}
            {error.unauthorized ? <LoginAgainLink /> : null}
          </p>
        ) : null}
      </div>
      {posterUrl || event.titleId !== null ? (
        <span className="feed-poster" aria-hidden="true">
          <Poster url={posterUrl} name={titleName ?? ''} decorative />
        </span>
      ) : null}
    </li>
  );
}

/** Скелетон той же геометрии, что карточка: аватар, имя, текст, лайк, постер. */
function FeedSkeleton() {
  return (
    <div aria-busy="true" data-testid="feed-skeleton">
      <p className="muted" role="status">Загружаем ленту…</p>
      <div className="feed-list" aria-hidden="true">
        {Array.from({ length: 4 }, (_, i) => (
          <div className="feed-card feed-skeleton-card" key={i}>
            <div className="feed-card-main">
              <div className="feed-card-head">
                <span className="feed-skeleton-avatar" />
                <span className="feed-skeleton-name" />
                <span className="feed-skeleton-marker" />
              </div>
              <span className="feed-skeleton-text" />
              <span className="feed-skeleton-text short" />
              <span className="feed-skeleton-like" />
            </div>
            <span className="feed-skeleton-poster" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function FeedPage() {
  const [filter, setFilter] = useState<FeedFilter>(() => parseFeedFilter(
    new URLSearchParams(window.location.search).get('filter'),
  ));
  const [items, setItems] = useState<FeedEvent[] | null>(null);
  /** Фильтр, которому принадлежат видимые items: при смене список не сносится. */
  const [itemsFilter, setItemsFilter] = useState<FeedFilter | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const [moreError, setMoreError] = useState<ActionError | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [likeErrors, setLikeErrors] = useState<Record<string, ActionError>>({});
  const [likeBusyIds, setLikeBusyIds] = useState<ReadonlySet<string>>(new Set());
  const [titles, setTitles] = useState<Map<number, CatalogTitleRef>>(new Map());
  const [titlesAttempt, setTitlesAttempt] = useState(0);
  const [now, setNow] = useState(() => new Date());
  /** 401 подгрузки или лайка: сессия истекла, экран честно ведёт на вход. */
  const [authExpired, setAuthExpired] = useState(false);
  const session = getSession();
  const hasSession = Boolean(session);
  const viewerId = session?.user.id ?? null;
  const likeBusy = useRef<Set<string>>(new Set());
  const titlesLoadedFor = useRef<string>('');
  const requestSeq = useRef(0);
  const filterRef = useRef(filter);
  filterRef.current = filter;

  const load = async (nextFilter: FeedFilter) => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    setMoreError(null);
    setLoadingMore(false);
    try {
      const page = await fetchFeed(null, 20, nextFilter);
      if (seq !== requestSeq.current) return;
      setItems(page.items.filter((item) => feedEventMatchesFilter(item, nextFilter)));
      setItemsFilter(nextFilter);
      setNextCursor(page.nextCursor);
    } catch (e) {
      if (seq === requestSeq.current) setError(e);
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (hasSession) void load(filter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSession, filter]);

  // AJAX-обновление без перезагрузки: возврат на вкладку, возврат сети и
  // действия в соседней вкладке тихо подмешивают свежие события сверху,
  // подгруженные страницы, прокрутка и фокус сохраняются. Ошибка фона
  // видимый список не сносит.
  useEffect(() => {
    if (!hasSession) return;
    let alive = true;
    const refresh = () => {
      const currentFilter = filterRef.current;
      fetchFeed(null, 20, currentFilter)
        .then((page) => {
          if (!alive || filterRef.current !== currentFilter) return;
          const fresh = page.items.filter(
            (item) => feedEventMatchesFilter(item, currentFilter),
          );
          setItems((prev) => (prev ? mergeFeedRefresh(prev, fresh) : fresh));
          setItemsFilter(currentFilter);
        })
        .catch(() => { /* фоновая ошибка не трогает видимую ленту */ });
    };
    const offWake = onDataWake(refresh, 60_000);
    const offData = subscribeDataChange(['feed'], refresh);
    return () => { alive = false; offWake(); offData(); };
  }, [hasSession]);

  // Относительное время не залипает: минутный тик перерисовывает подписи.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const changeFilter = (nextFilter: FeedFilter) => {
    if (nextFilter === filter) return;
    const query = nextFilter === 'all' ? '' : `?filter=${nextFilter}`;
    window.history.replaceState(null, '', `/feed${query}`);
    setFilter(nextFilter);
  };

  // Название и постер тайтла — из локальной копии каталога (IndexedDB):
  // backend ленты отдаёт только titleId. Копии нет — fallback «Аниме #id».
  // Зависимость: набор id, а не массив событий: лайк во время чтения
  // снимка чтение не отменяет. Ключ помечается загруженным только после
  // успешного чтения; снимка нет или чтение упало: повтор по таймеру,
  // фокусу и возврату сети, а не залипшее «Аниме #id» навсегда.
  const titleIdsKey = useMemo(() => feedTitleIdsKey(items), [items]);
  useEffect(() => {
    if (!hasSession || !titleIdsKey) return;
    if (titleIdsKey === titlesLoadedFor.current) return;
    const wanted = new Set(titleIdsKey.split(',').map(Number));
    let cancelled = false;
    let retryTimer: number | undefined;
    const scheduleRetry = () => {
      retryTimer = window.setTimeout(
        () => setTitlesAttempt((attempt) => attempt + 1), 15_000,
      );
    };
    catalogSnapshotStore().read()
      .then((snapshot) => {
        if (cancelled) return;
        if (!snapshot) {
          scheduleRetry();
          return;
        }
        titlesLoadedFor.current = titleIdsKey;
        const found = catalogTitleMap(snapshot.items, wanted);
        setTitles((prev) => new Map([...prev, ...found]));
      })
      .catch(() => { if (!cancelled) scheduleRetry(); });
    return () => {
      cancelled = true;
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
    };
  }, [hasSession, titleIdsKey, titlesAttempt]);

  useEffect(() => {
    const retry = () => setTitlesAttempt((attempt) => attempt + 1);
    window.addEventListener('focus', retry);
    window.addEventListener('online', retry);
    return () => {
      window.removeEventListener('focus', retry);
      window.removeEventListener('online', retry);
    };
  }, []);

  const loadMore = async () => {
    if (!nextCursor || loadingMore || loading || itemsFilter !== filter) return;
    const currentFilter = filterRef.current;
    const seq = ++requestSeq.current;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await fetchFeed(nextCursor, 20, currentFilter);
      if (seq !== requestSeq.current || filterRef.current !== currentFilter) return;
      setItems((prev) => {
        const seen = new Set((prev ?? []).map((item) => item.id));
        return [...(prev ?? []), ...page.items.filter(
          (item) => !seen.has(item.id)
            && feedEventMatchesFilter(item, currentFilter),
        )];
      });
      setNextCursor(page.nextCursor);
    } catch (e) {
      if (seq === requestSeq.current) {
        if (isUnauthorized(e)) setAuthExpired(true);
        setMoreError(actionError(e, 'Не удалось загрузить ещё'));
      }
    } finally {
      // Устаревшая подгрузка не гасит индикатор новой: смена фильтра и
      // повторный «Показать ещё» могли стартовать, пока эта летела.
      if (seq === requestSeq.current) setLoadingMore(false);
    }
  };

  // Лайк оптимистично: счётчик и состояние меняются сразу, при ошибке
  // откатываются к прежним; ответ сервера (если прислал счётчик) — истина.
  // Ошибка показывается у самой карточки, а не над списком.
  const onLike = (event: FeedEvent) => {
    if (feedEventIsOwn(event, viewerId)) return;
    if (likeBusy.current.has(event.id)) return;
    likeBusy.current.add(event.id);
    setLikeBusyIds(new Set(likeBusy.current));
    setLikeErrors((prev) => {
      const next = { ...prev };
      delete next[event.id];
      return next;
    });
    const apply = (likedByMe: boolean, count: number) => {
      setItems((prev) => (prev ?? []).map((item) => (
        item.id === event.id ? { ...item, likes: { count, likedByMe } } : item
      )));
    };
    const wasLiked = event.likes.likedByMe;
    const wasCount = event.likes.count;
    apply(!wasLiked, Math.max(0, wasCount + (wasLiked ? -1 : 1)));
    toggleFeedLike(event.id)
      .then((result) => {
        if (result) apply(result.active, result.count);
      })
      .catch((e) => {
        apply(wasLiked, wasCount);
        if (isUnauthorized(e)) setAuthExpired(true);
        setLikeErrors((prev) => ({
          ...prev,
          [event.id]: actionError(e, 'Лайк не сохранился'),
        }));
      })
      .finally(() => {
        likeBusy.current.delete(event.id);
        setLikeBusyIds(new Set(likeBusy.current));
      });
  };

  if (!hasSession || authExpired || isUnauthorized(error)) {
    return (
      <main className="container page">
        <h1 className="page-title">Лента</h1>
        <LoginRequired returnTo="/feed" what="Раздел ленты" />
      </main>
    );
  }

  const refreshing = loading && Boolean(items?.length);
  const moreButton = nextCursor && itemsFilter === filter && !loading ? (
    <div className="feed-more">
      <button
        type="button" className="btn btn-ghost"
        aria-disabled={loadingMore || undefined}
        aria-busy={loadingMore || undefined}
        data-testid="feed-more" onClick={() => void loadMore()}
      >
        {loadingMore ? 'Загружаем…' : 'Показать ещё'}
      </button>
    </div>
  ) : null;
  const moreErrorBlock = moreError ? (
    <p className="error" role="alert">
      {moreError.message}{' '}
      {moreError.unauthorized ? <LoginAgainLink /> : null}
    </p>
  ) : null;

  return (
    <main className="container page feed-page">
      <h1 className="page-title">Лента</h1>
      <p className="muted feed-lead">
        Ваши события и события друзей: списки, оценки, отзывы, достижения и карточки.
      </p>
      <div className="feed-filter-row">
        <div className="feed-filter" role="group" aria-label="Фильтр ленты">
          {FEED_FILTER_ITEMS.map((item) => (
            <button
              key={item.value}
              type="button"
              className={filter === item.value
                ? 'economy-filter-btn active' : 'economy-filter-btn'}
              aria-pressed={filter === item.value}
              aria-label={item.fullLabel}
              data-testid={`feed-filter-${item.value}`}
              onClick={() => changeFilter(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <p className="muted small feed-filter-status" role="status">
          {refreshing ? 'Обновляем ленту…' : ''}
        </p>
      </div>
      <div aria-busy={loading || undefined} data-testid="feed-region">
        {loading && (!items || items.length === 0) ? (
          <FeedSkeleton />
        ) : error && (!items || items.length === 0) ? (
          <CommunityError error={error} onRetry={() => void load(filter)} />
        ) : !items ? (
          <FeedSkeleton />
        ) : (
          <>
            {error ? (
              <div className="feed-refresh-error" role="alert">
                <span>
                  Не удалось обновить ленту: {communityErrorMessage(error)}{' '}
                  Показаны прежние события.
                </span>
                <button
                  type="button" className="btn btn-ghost btn-small"
                  onClick={() => void load(filter)}
                >
                  Повторить
                </button>
              </div>
            ) : null}
            {items.length === 0 ? (
              nextCursor && itemsFilter === filter ? (
                <div className="empty-state tall" role="status" data-testid="feed-empty-cursor">
                  <strong>В этой части ленты событий по фильтру нет.</strong>
                  <span>Дальше по ленте могут быть ещё события.</span>
                  {moreErrorBlock}
                  {moreButton}
                </div>
              ) : (
                <div className="empty-state tall" role="status" data-testid="feed-empty">
                  <strong>{feedFilterEmptyText(filter).title}</strong>
                  <span>{feedFilterEmptyText(filter).text}</span>
                  {filter === 'all' ? (
                    <a className="btn btn-primary" href="/members">Найти участников</a>
                  ) : (
                    <button type="button" className="btn btn-primary"
                      data-testid="feed-filter-reset"
                      onClick={() => changeFilter('all')}>
                      Показать все события
                    </button>
                  )}
                </div>
              )
            ) : (
              <>
                <ul className={refreshing ? 'feed-list is-refreshing' : 'feed-list'}>
                  {items.map((event) => (
                    <FeedCard
                      key={event.id}
                      event={event}
                      titles={titles}
                      now={now}
                      own={feedEventIsOwn(event, viewerId)}
                      busy={likeBusyIds.has(event.id)}
                      error={likeErrors[event.id]}
                      onLike={onLike}
                    />
                  ))}
                </ul>
                {moreErrorBlock}
                {moreButton}
                {!nextCursor && itemsFilter === filter && !loading ? (
                  <p className="muted small feed-end" role="status">
                    {filter === 'all'
                      ? 'Это все события ленты.'
                      : 'Это все события в выбранном фильтре.'}
                  </p>
                ) : null}
              </>
            )}
          </>
        )}
      </div>
    </main>
  );
}
