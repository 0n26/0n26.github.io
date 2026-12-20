// Лента друзей /feed: события участников (списки, оценки, достижения,
// уровень, покупки, карточки) с лайками и курсорной пагинацией.
// Ленивый чанк (lazy-pages), в главный бандл не входит.
import { useEffect, useRef, useState } from 'preact/hooks';
import { getSession } from '../app/api';
import { animePath } from '../app/router';
import {
  FEED_FILTER_ITEMS, communityErrorMessage, feedEventMatchesFilter,
  feedFilterEmptyText, fetchFeed, formatFeedEvent, formatFullDate,
  formatRelativeTime, parseFeedFilter, toggleFeedLike,
  type FeedEvent, type FeedFilter,
} from '../app/community';
import { catalogSnapshotStore } from '../app/catalog-cache';
import { catalogTitleMap, type CatalogTitleRef } from '../app/social';
import { LoginRequired, isUnauthorized } from '../ui/States';
import { Poster } from '../ui/TitleCard';
import { ActorLink, CommunityError, CommunitySkeleton, HeartIcon } from '../ui/Community';

function FeedCard({ event, titles, onLike }: {
  event: FeedEvent;
  /** Названия/постеры из локального кэша каталога: backend их не отдаёт. */
  titles: Map<number, CatalogTitleRef>;
  onLike: (event: FeedEvent) => void;
}) {
  const text = formatFeedEvent(event);
  const ref = event.titleId !== null ? titles.get(event.titleId) : undefined;
  const titleName = event.titleName ?? ref?.name
    ?? (event.titleId !== null ? `Аниме #${event.titleId}` : null);
  const posterUrl = event.posterUrl ?? ref?.posterUrl ?? null;
  const relative = formatRelativeTime(event.createdAt);
  const liked = event.likes.likedByMe;
  return (
    <li className="feed-card" data-testid="feed-card">
      <div className="feed-card-main">
        <ActorLink actor={event.actor} size={44} />
        <p className="feed-card-text">
          <span>{text}</span>
          {titleName ? (
            <>
              {' — '}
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
          {relative ? (
            <time
              className="muted small"
              dateTime={event.createdAt ?? undefined}
              title={formatFullDate(event.createdAt)}
            >
              {relative}
            </time>
          ) : null}
          <button
            type="button"
            className={liked ? 'btn btn-ghost btn-small feed-like is-liked' : 'btn btn-ghost btn-small feed-like'}
            aria-pressed={liked}
            aria-label={liked
              ? `Убрать лайк с события участника ${event.actor.displayName}`
              : `Поставить лайк событию участника ${event.actor.displayName}`}
            data-testid="feed-like"
            onClick={() => onLike(event)}
          >
            <HeartIcon filled={liked} />
            <span className="feed-like-count">{event.likes.count}</span>
          </button>
        </div>
      </div>
      {posterUrl || event.titleId !== null ? (
        event.titleId !== null ? (
          <a
            className="feed-poster"
            href={animePath(event.titleId)}
            aria-label={titleName ?? 'Открыть тайтл'}
          >
            <Poster url={posterUrl} name={titleName ?? ''} />
          </a>
        ) : (
          <span className="feed-poster" aria-hidden="true">
            <Poster url={posterUrl} name={titleName ?? ''} />
          </span>
        )
      ) : null}
    </li>
  );
}

export function FeedPage() {
  const [filter, setFilter] = useState<FeedFilter>(() => parseFeedFilter(
    new URLSearchParams(window.location.search).get('filter'),
  ));
  const [items, setItems] = useState<FeedEvent[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [moreError, setMoreError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [likeError, setLikeError] = useState('');
  const [titles, setTitles] = useState<Map<number, CatalogTitleRef>>(new Map());
  const hasSession = Boolean(getSession());
  const likeBusy = useRef<Set<string>>(new Set());
  const titlesLoadedFor = useRef<string>('');
  const requestSeq = useRef(0);
  const filterRef = useRef(filter);
  filterRef.current = filter;

  const load = async (nextFilter: FeedFilter) => {
    const seq = ++requestSeq.current;
    setError(null);
    setMoreError('');
    setItems(null);
    setNextCursor(null);
    try {
      const page = await fetchFeed(null, 20, nextFilter);
      if (seq !== requestSeq.current) return;
      setItems(page.items.filter((item) => feedEventMatchesFilter(item, nextFilter)));
      setNextCursor(page.nextCursor);
    } catch (e) {
      if (seq === requestSeq.current) setError(e);
    }
  };

  useEffect(() => {
    if (hasSession) void load(filter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSession, filter]);

  const changeFilter = (nextFilter: FeedFilter) => {
    if (nextFilter === filter) return;
    const query = nextFilter === 'all' ? '' : `?filter=${nextFilter}`;
    window.history.replaceState(null, '', `/feed${query}`);
    setFilter(nextFilter);
  };

  // Название и постер тайтла — из локальной копии каталога (IndexedDB):
  // backend ленты отдаёт только titleId. Копии нет — fallback «Аниме #id».
  useEffect(() => {
    if (!hasSession || !items) return;
    const wanted = new Set(
      items.map((item) => item.titleId).filter((id): id is number => id !== null),
    );
    if (wanted.size === 0) return;
    // Лайки меняют items, но не набор тайтлов: кэш перечитываем только
    // когда появились новые titleId (подгрузка страницы ленты).
    const key = [...wanted].sort((a, b) => a - b).join(',');
    if (key === titlesLoadedFor.current) return;
    titlesLoadedFor.current = key;
    let cancelled = false;
    catalogSnapshotStore().read()
      .then((snapshot) => {
        if (cancelled || !snapshot) return;
        setTitles(catalogTitleMap(snapshot.items, wanted));
      })
      .catch(() => { /* без кэша покажем «Аниме #id» */ });
    return () => { cancelled = true; };
  }, [hasSession, items]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    const currentFilter = filterRef.current;
    const seq = ++requestSeq.current;
    setLoadingMore(true);
    setMoreError('');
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
      if (seq === requestSeq.current) setMoreError(communityErrorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  };

  // Лайк оптимистично: счётчик и состояние меняются сразу, при ошибке
  // откатываются к прежним; ответ сервера (если прислал счётчик) — истина.
  const onLike = (event: FeedEvent) => {
    if (likeBusy.current.has(event.id)) return;
    likeBusy.current.add(event.id);
    setLikeError('');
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
        setLikeError(`Лайк не сохранился: ${communityErrorMessage(e)}`);
      })
      .finally(() => likeBusy.current.delete(event.id));
  };

  if (!hasSession || isUnauthorized(error)) {
    return (
      <main className="container page">
        <h1 className="page-title">Лента друзей</h1>
        <LoginRequired returnTo="/feed" what="Лента друзей" />
      </main>
    );
  }

  return (
    <main className="container page feed-page">
      <h1 className="page-title">Лента друзей</h1>
      <p className="muted feed-lead">
        Что смотрят, оценивают и получают ваши друзья в AnHub.
      </p>
      <div className="feed-filter" role="group" aria-label="Фильтр ленты">
        {FEED_FILTER_ITEMS.map((item) => (
          <button
            key={item.value}
            type="button"
            className={filter === item.value
              ? 'economy-filter-btn active' : 'economy-filter-btn'}
            aria-pressed={filter === item.value}
            data-testid={`feed-filter-${item.value}`}
            onClick={() => changeFilter(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {likeError ? <p className="error" role="alert">{likeError}</p> : null}
      {error && !items ? (
        <CommunityError error={error} onRetry={() => void load(filter)} />
      ) : !items ? (
        <CommunitySkeleton label="Загружаем ленту…" rows={4} />
      ) : items.length === 0 ? (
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
      ) : (
        <>
          <ul className="feed-list">
            {items.map((event) => (
              <FeedCard key={event.id} event={event} titles={titles} onLike={onLike} />
            ))}
          </ul>
          {moreError ? <p className="error" role="alert">{moreError}</p> : null}
          {nextCursor ? (
            <div className="feed-more">
              <button
                type="button" className="btn btn-ghost" disabled={loadingMore}
                data-testid="feed-more" onClick={() => void loadMore()}
              >
                {loadingMore ? 'Загружаем…' : 'Показать ещё'}
              </button>
            </div>
          ) : (
            <p className="muted small feed-end" role="status">
              {filter === 'all'
                ? 'Это все события ленты.'
                : 'Это все события в выбранном фильтре.'}
            </p>
          )}
        </>
      )}
    </main>
  );
}
