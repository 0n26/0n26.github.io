// Рекомендации /recommendations (0N2-114): витрины «Тебе понравится»,
// «Друзья смотрят», «Популярное», «Новинки». Алгоритм локальный
// (src/app/recommendations.ts) по снимку каталога из IndexedDB — как
// каталог: локальная копия сразу на экран, версия проверяется и снимок
// обновляется фоном через syncCatalogSnapshot. Сигналы (списки, feedback,
// друзья) — одним запросом к backend, приватность друзей уже на сервере.
// Ленивый чанк (lazy-pages), в главный бандл не входит.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { friendlyError, getSession } from '../app/api';
import {
  catalogCacheStatusLabel, catalogSnapshotStore, syncCatalogSnapshot,
  type CatalogCacheStatus, type CatalogSnapshotData,
} from '../app/catalog-cache';
import {
  buildRecommendations, deleteRecommendationFeedback, fetchRecommendationSignals,
  friendsShelfEmptyState,
  putRecommendationFeedback, recommendationTitleName,
  type FeedbackKind, type RecommendationItem, type RecommendationShelf,
  type RecommendationSignals,
} from '../app/recommendations';
import { ErrorState, LoginRequired, SkeletonGrid, isUnauthorized } from '../ui/States';
import { TitleCard } from '../ui/TitleCard';

const SHELF_SUBTITLES: Record<RecommendationShelf['id'], string> = {
  personal: 'По жанрам и оценкам из ваших списков.',
  friends: 'Что смотрят и высоко оценивают ваши друзья.',
  popular: 'Тайтлы с самым высоким рейтингом в каталоге.',
  new: 'Самые свежие тайтлы каталога.',
};

interface Notice {
  id: number;
  shikimoriId: number;
  kind: FeedbackKind;
  titleName: string;
  /** pending — PUT ещё летит, undo подождёт; done — можно отменить. */
  state: 'pending' | 'done';
}

function RecommendationCard({ item, busy, onFeedback }: {
  item: RecommendationItem;
  busy: boolean;
  onFeedback: (item: RecommendationItem, kind: FeedbackKind) => void;
}) {
  const name = recommendationTitleName(item.title);
  return (
    <article
      className="recommendation-card"
      data-testid="recommendation-card"
      data-shikimori-id={item.title.shikimoriId}
    >
      <TitleCard title={item.title} />
      <p className="recommendation-reason" data-testid="recommendation-reason">
        {item.reason}
      </p>
      <div className="recommendation-actions">
        <button
          type="button"
          className="btn btn-ghost btn-small"
          disabled={busy}
          aria-label={`Скрыть «${name}» из рекомендаций`}
          data-testid="recommendation-hide"
          onClick={() => onFeedback(item, 'hidden')}
        >
          Скрыть
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-small"
          disabled={busy}
          aria-label={`«${name}» не интересно, показывать меньше похожего`}
          data-testid="recommendation-not-interested"
          onClick={() => onFeedback(item, 'not_interested')}
        >
          Не интересно
        </button>
      </div>
    </article>
  );
}

export function RecommendationsPage() {
  const [snapshot, setSnapshot] = useState<CatalogSnapshotData | null>(null);
  const [cacheStatus, setCacheStatus] = useState<CatalogCacheStatus>(
    { state: 'loading', version: null, builtAt: null },
  );
  const [signals, setSignals] = useState<RecommendationSignals | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [actionError, setActionError] = useState('');
  const [busyIds, setBusyIds] = useState<ReadonlySet<number>>(new Set());
  const hasSession = Boolean(getSession());
  const noticeRef = useRef<HTMLDivElement>(null);
  const noticeTimer = useRef(0);
  const noticeSeq = useRef(0);
  const signalsRef = useRef<RecommendationSignals | null>(null);
  signalsRef.current = signals;

  useEffect(() => {
    if (!hasSession) return;
    let cancelled = false;
    setError(null);
    void (async () => {
      // Сигналы и локальная копия каталога — параллельно; проверка версии
      // снимка фоном, как на странице каталога.
      const signalsPromise = fetchRecommendationSignals();
      // Promise.all ниже всё равно увидит отказ; это только от
      // unhandledrejection, пока читается локальная копия.
      void signalsPromise.catch(() => undefined);
      const local = await catalogSnapshotStore().read();
      if (cancelled) return;
      if (local) {
        setSnapshot(local);
        setCacheStatus({ state: 'checking', version: local.version, builtAt: local.builtAt });
      }
      const syncPromise = syncCatalogSnapshot(local, {
        store: catalogSnapshotStore(),
        onStatus: (status) => { if (!cancelled) setCacheStatus(status); },
      });
      try {
        const [freshSignals, syncResult] = await Promise.all([signalsPromise, syncPromise]);
        if (cancelled) return;
        setSignals(freshSignals);
        setCacheStatus(syncResult.status);
        if (syncResult.snapshot) {
          setSnapshot(syncResult.snapshot);
        } else if (!local) {
          // Копии нет и скачать не вышло: рекомендовать не из чего.
          setError(syncResult.error ?? new Error('Каталог недоступен'));
        }
      } catch (e) {
        if (!cancelled) setError(e);
      }
    })();
    return () => { cancelled = true; };
  }, [hasSession, attempt]);

  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);

  // Карточка, с которой действовали, исчезает из DOM: фокус — в уведомление,
  // иначе клавиатурный пользователь теряет место на странице.
  useEffect(() => {
    if (notice) noticeRef.current?.focus({ preventScroll: true });
  }, [notice?.id]);

  const result = useMemo(
    () => (snapshot && signals
      ? buildRecommendations(snapshot.items, signals)
      : null),
    [snapshot, signals],
  );

  if (!hasSession || isUnauthorized(error)) {
    return (
      <main className="container page" data-testid="recommendations-page">
        <h1 className="page-title">Рекомендации</h1>
        <LoginRequired returnTo="/recommendations" what="Раздел рекомендаций" />
      </main>
    );
  }

  const showNotice = (next: Notice | null) => {
    window.clearTimeout(noticeTimer.current);
    setNotice(next);
    if (next?.state === 'done') {
      noticeTimer.current = window.setTimeout(() => setNotice(null), 12_000);
    }
  };

  const setBusy = (shikimoriId: number, busy: boolean) => {
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(shikimoriId);
      else next.delete(shikimoriId);
      return next;
    });
  };

  // Оптимистично: карточка уходит сразу (пересчёт витрин по новому
  // feedback, «не интересно» заодно штрафует жанры), PUT догоняет фоном;
  // ошибка откатывает feedback и честно сообщается.
  const onFeedback = (item: RecommendationItem, kind: FeedbackKind) => {
    const current = signalsRef.current;
    if (!current || busyIds.has(item.title.shikimoriId)) return;
    const shikimoriId = item.title.shikimoriId;
    const previousFeedback = current.feedback;
    setActionError('');
    setSignals({
      ...current,
      feedback: [
        ...previousFeedback.filter((f) => f.shikimoriId !== shikimoriId),
        { shikimoriId, kind },
      ],
    });
    setBusy(shikimoriId, true);
    const noticeId = ++noticeSeq.current;
    showNotice({
      id: noticeId,
      shikimoriId,
      kind,
      titleName: recommendationTitleName(item.title),
      state: 'pending',
    });
    putRecommendationFeedback(shikimoriId, kind)
      .then(() => {
        setNotice((prev) => (prev?.id === noticeId ? { ...prev, state: 'done' } : prev));
        window.clearTimeout(noticeTimer.current);
        noticeTimer.current = window.setTimeout(() => {
          setNotice((prev) => (prev?.id === noticeId ? null : prev));
        }, 12_000);
      })
      .catch((e) => {
        const latest = signalsRef.current;
        if (latest) setSignals({ ...latest, feedback: previousFeedback });
        setNotice((prev) => (prev?.id === noticeId ? null : prev));
        setActionError(
          `Не удалось ${kind === 'hidden' ? 'скрыть' : 'отметить'} `
          + `«${recommendationTitleName(item.title)}»: ${friendlyError(e)}`,
        );
      })
      .finally(() => setBusy(shikimoriId, false));
  };

  const onUndo = () => {
    const current = signalsRef.current;
    if (!notice || notice.state !== 'done' || !current) return;
    const { shikimoriId, kind, titleName } = notice;
    const previousFeedback = current.feedback;
    setActionError('');
    setSignals({
      ...current,
      feedback: previousFeedback.filter((f) => f.shikimoriId !== shikimoriId),
    });
    showNotice(null);
    setBusy(shikimoriId, true);
    deleteRecommendationFeedback(shikimoriId)
      .catch((e) => {
        const latest = signalsRef.current;
        if (latest) {
          setSignals({
            ...latest,
            feedback: [
              ...latest.feedback.filter((f) => f.shikimoriId !== shikimoriId),
              { shikimoriId, kind },
            ],
          });
        }
        setActionError(`Не удалось вернуть «${titleName}»: ${friendlyError(e)}`);
      })
      .finally(() => setBusy(shikimoriId, false));
  };

  const cacheLabel = catalogCacheStatusLabel(cacheStatus);
  const personalSubtitle = result?.coldStart === 'no-lists'
    ? 'У вас пока нет списков, поэтому здесь популярное и новинки. '
      + 'Добавляйте аниме в списки и ставьте оценки — подборка станет персональной.'
    : result?.coldStart === 'no-profile'
      ? 'Тайтлов из ваших списков пока нет в каталоге, поэтому здесь '
        + 'популярное и новинки. Как только списки совпадут с каталогом, '
        + 'подборка станет персональной.'
      : result && result.topGenres.length > 0
        ? `По жанрам и оценкам из ваших списков: ${result.topGenres.join(', ').toLowerCase()}.`
        : SHELF_SUBTITLES.personal;
  const hasAnyItems = result?.shelves.some((shelf) => shelf.items.length > 0) ?? false;

  return (
    <main className="container page" data-testid="recommendations-page">
      <h1 className="page-title">Рекомендации</h1>
      <p className="muted recommendations-lead">
        Подборки по вашим спискам и оценкам, друзьям и каталогу.
        Тайтлы из ваших списков сюда не попадают.
      </p>
      {cacheLabel && cacheStatus.state !== 'current' ? (
        <p className="catalog-cache-status" role="status" aria-live="polite"
          data-testid="recommendations-cache-status" data-state={cacheStatus.state}>
          <span className="catalog-cache-dot" aria-hidden="true" />
          {cacheLabel}
        </p>
      ) : null}

      {actionError ? (
        <p className="alert" role="alert" data-testid="recommendations-action-error">
          {actionError}
        </p>
      ) : null}

      {error && !result ? (
        <ErrorState error={error} onRetry={() => setAttempt((n) => n + 1)} />
      ) : !result ? (
        <div aria-busy="true" data-testid="recommendations-loading">
          <p className="muted" role="status">Собираем рекомендации…</p>
          <SkeletonGrid />
        </div>
      ) : !hasAnyItems ? (
        <div className="empty-state tall" role="status" data-testid="recommendations-empty">
          <strong>Пока нечего порекомендовать.</strong>
          <span>
            Каталог ещё наполняется, а тайтлы из ваших списков и скрытые
            в рекомендации не попадают. Загляните в каталог — там всё есть.
          </span>
          <a className="btn btn-primary" href="/">Открыть каталог</a>
        </div>
      ) : (
        result.shelves.map((shelf) => {
          if (shelf.items.length === 0 && shelf.id !== 'friends') return null;
          return (
            <section
              key={shelf.id}
              className="recommendations-shelf"
              aria-labelledby={`recommendations-${shelf.id}-title`}
              data-testid={`recommendations-shelf-${shelf.id}`}
              data-cold-start={shelf.id === 'personal' && result.coldStart ? 'true' : undefined}
            >
              <h2 id={`recommendations-${shelf.id}-title`} className="section-title">
                {shelf.title}
              </h2>
              <p className="muted small recommendations-shelf-subtitle">
                {shelf.id === 'personal' ? personalSubtitle : SHELF_SUBTITLES[shelf.id]}
              </p>
              {shelf.items.length === 0 ? (() => {
                const empty = friendsShelfEmptyState(signals?.friends.length ?? 0);
                return (
                  <div className="empty-state" role="status"
                    data-testid="recommendations-friends-empty">
                    <strong>{empty.title}</strong>
                    <span>{empty.text}</span>
                    <a className="btn btn-primary" href={empty.actionHref}
                      data-testid="recommendations-find-friends">
                      {empty.actionLabel}
                    </a>
                  </div>
                );
              })() : (
                <div className="poster-grid">
                  {shelf.items.map((item) => (
                    <RecommendationCard
                      key={item.title.shikimoriId}
                      item={item}
                      busy={busyIds.has(item.title.shikimoriId)}
                      onFeedback={onFeedback}
                    />
                  ))}
                </div>
              )}
            </section>
          );
        })
      )}

      {notice ? (
        <div
          ref={noticeRef}
          className="recommendations-notice"
          role="status"
          tabIndex={-1}
          data-testid="recommendations-notice"
        >
          <span className="recommendations-notice-text">
            {notice.kind === 'hidden'
              ? `«${notice.titleName}» скрыто из рекомендаций.`
              : `«${notice.titleName}» не интересно — похожего станет меньше.`}
          </span>
          <button
            type="button"
            className="btn btn-primary btn-small"
            disabled={notice.state !== 'done'}
            data-testid="recommendations-undo"
            onClick={onUndo}
          >
            {notice.state === 'done' ? 'Отменить' : 'Сохраняем…'}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-small recommendations-notice-close"
            aria-label="Закрыть уведомление"
            data-testid="recommendations-notice-close"
            onClick={() => showNotice(null)}
          >
            ✕
          </button>
        </div>
      ) : null}
    </main>
  );
}
