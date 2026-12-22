// Рекомендации /recommendations (0N2-114, вид «Скрытые» 0N2-440):
// витрины «Тебе понравится», «Друзья смотрят», «Популярное», «Новинки»
// и «Скоро выйдет» с анонсами и действием «Планирую»
// и ?view=hidden со всем feedback (скрытые и «не интересно») с возвратом
// и сменой вида реакции. Алгоритм локальный (src/app/recommendations.ts)
// по снимку каталога из IndexedDB — как каталог: локальная копия сразу
// на экран, версия проверяется и снимок обновляется фоном через
// syncCatalogSnapshot. Сигналы (списки, весь feedback, друзья) — одним
// запросом к backend, приватность друзей уже на сервере; скрытые
// строятся из тех же сигналов и снимка, отдельного запроса нет.
// Ленивый чанк (lazy-pages), в главный бандл не входит.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { friendlyError, getSession } from '../app/api';
import {
  catalogCacheStatusLabel, catalogSnapshotStore, syncCatalogSnapshot,
  type CatalogCacheStatus, type CatalogSnapshotData,
} from '../app/catalog-cache';
import { catalogFirstRowCount } from '../app/catalog-pagination';
import {
  LIST_STATUS_LABELS, deleteMyListEntry, putMyListEntry,
} from '../app/list-entry';
import {
  buildHiddenFeedbackItems, buildRecommendations, deleteRecommendationFeedback,
  feedbackDateLabel, feedbackKindLabel, fetchRecommendationSignals,
  filterHiddenFeedbackItems, friendsShelfEmptyState, hiddenFeedbackCounts,
  parseRecommendationsView, putRecommendationFeedback, recommendationTitleName,
  removeFeedbackEntry, rollbackFeedbackDelete, rollbackFeedbackPut,
  upsertFeedbackEntry,
  type FeedbackKind, type HiddenFeedbackFilter, type HiddenFeedbackItem,
  type RecommendationFeedback, type RecommendationItem,
  type RecommendationShelf, type RecommendationSignals,
  type RecommendationsView,
} from '../app/recommendations';
import { ErrorState, LoginRequired, isUnauthorized } from '../ui/States';
import { TitleCard } from '../ui/TitleCard';

const SHELF_SUBTITLES: Record<RecommendationShelf['id'], string> = {
  personal: 'По жанрам и оценкам из ваших списков. Уже показанные выше не повторяются.',
  friends: 'Что смотрят и высоко оценивают ваши друзья. Уже показанные выше не повторяются.',
  popular: 'Сначала тайтлы с высокими оценками зрителей. Уже показанные выше не повторяются.',
  new: 'Сначала самые свежие по году выхода и доступные к просмотру. Уже показанные выше не повторяются.',
  upcoming: 'Анонсы ближайшего года по вашим жанрам и спискам друзей. '
    + 'Добавить в план можно кнопкой «Планирую».',
};

/** Скрытые показываются страницами по 24: сетка не растёт бесконечно. */
const HIDDEN_PAGE_SIZE = 24;

/**
 * Оптимистичное действие убирает карточку из-под фокуса: клавиатурное
 * место не должно падать в body. После рендера фокус уходит на то же
 * действие следующей карточки (или предыдущей, если удалили последнюю),
 * а когда карточек не осталось — на переключатель вида. Кнопка, которая
 * осталась на месте (смена вида без фильтра), фокус не трогает.
 */
function focusAfterCardAction(
  button: HTMLElement | null,
  actionTestId: string,
  fallbackTestId: string,
) {
  if (!button || document.activeElement !== button) return;
  const index = [...document.querySelectorAll(`[data-testid="${actionTestId}"]`)]
    .indexOf(button);
  window.requestAnimationFrame(() => {
    if (button.isConnected) return;
    const actions = [...document.querySelectorAll<HTMLElement>(
      `[data-testid="${actionTestId}"]`,
    )];
    const target = actions[Math.min(Math.max(index, 0), actions.length - 1)]
      ?? document.querySelector<HTMLElement>(`[data-testid="${fallbackTestId}"]`);
    target?.focus();
  });
}

/** Фокус из закрывающегося тоста — на переключатель текущего вида. */
function focusSegmentAfterNotice(button: HTMLElement | null, view: RecommendationsView) {
  if (!button || document.activeElement !== button) return;
  window.requestAnimationFrame(() => {
    document.querySelector<HTMLElement>(
      `[data-testid="recommendations-view-${view}"]`,
    )?.focus();
  });
}

interface Notice {
  id: number;
  /** feedback: реакция рекомендаций, planned: добавление в «Планирую». */
  action: 'feedback' | 'planned';
  shikimoriId: number;
  titleName: string;
  message: string;
  /** Вид реакции, который вернёт «Отменить»; null — убрать реакцию совсем. */
  undoKind: FeedbackKind | null;
  /** pending — запрос ещё летит, отмена подождёт; done — можно отменить. */
  state: 'pending' | 'done';
  /** Кнопка «Скрытые» в тосте: только когда действие было в подборках. */
  showHiddenButton: boolean;
}

function EyeOffIcon() {
  return (
    <svg width={20} height={20} viewBox="0 0 24 24" fill="none" aria-hidden="true"
      stroke="currentColor" stroke-width={2} stroke-linecap="round" stroke-linejoin="round">
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
      <path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
      <line x1={2} x2={22} y1={2} y2={22} />
    </svg>
  );
}

function ThumbsDownIcon() {
  return (
    <svg width={20} height={20} viewBox="0 0 24 24" fill="none" aria-hidden="true"
      stroke="currentColor" stroke-width={2} stroke-linecap="round" stroke-linejoin="round">
      <path d="M17 14V2" />
      <path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a2 2 0 0 1-3-2Z" />
    </svg>
  );
}

function RecommendationCard({ item, busy, priority, onFeedback, onPlan }: {
  item: RecommendationItem;
  busy: boolean;
  /** Постер первого видимого ряда: eager + fetchpriority, остальные lazy. */
  priority: boolean;
  onFeedback: (item: RecommendationItem, kind: FeedbackKind, button: HTMLElement) => void;
  /** Только витрина «Скоро выйдет»: добавить анонс в «Планирую». */
  onPlan?: (item: RecommendationItem, button: HTMLElement) => void;
}) {
  const name = recommendationTitleName(item.title);
  return (
    <article
      className="recommendation-card"
      data-testid="recommendation-card"
      data-shikimori-id={item.title.shikimoriId}
    >
      <TitleCard title={item.title} priority={priority} />
      {/* Компактные действия поверх постера: всегда видимы, 44px,
          surface + border-strong читаются на любом постере. */}
      <div className="recommendation-actions">
        <button
          type="button"
          className="recommendation-action"
          aria-disabled={busy || undefined}
          aria-busy={busy || undefined}
          aria-label={`Скрыть «${name}» из рекомендаций`}
          title="Скрыть из рекомендаций"
          data-testid="recommendation-hide"
          onClick={(event) => onFeedback(item, 'hidden', event.currentTarget)}
        >
          <EyeOffIcon />
        </button>
        <button
          type="button"
          className="recommendation-action"
          aria-disabled={busy || undefined}
          aria-busy={busy || undefined}
          aria-label={`«${name}» не интересно, показывать меньше похожего`}
          title="Не интересно: показывать меньше похожего"
          data-testid="recommendation-not-interested"
          onClick={(event) => onFeedback(item, 'not_interested', event.currentTarget)}
        >
          <ThumbsDownIcon />
        </button>
      </div>
      <p className="recommendation-reason" data-testid="recommendation-reason">
        {item.reason}
      </p>
      {onPlan ? (
        <button
          type="button"
          className="btn btn-ghost recommendation-plan"
          aria-disabled={busy || undefined}
          aria-busy={busy || undefined}
          aria-label={`Добавить «${name}» в «Планирую»`}
          data-testid="recommendation-plan"
          onClick={(event) => onPlan(item, event.currentTarget)}
        >
          Планирую
        </button>
      ) : null}
    </article>
  );
}

function HiddenCard({ item, busy, priority, onReturn, onSwitchKind }: {
  item: HiddenFeedbackItem;
  busy: boolean;
  priority: boolean;
  onReturn: (item: HiddenFeedbackItem, button: HTMLElement) => void;
  onSwitchKind: (item: HiddenFeedbackItem, button: HTMLElement) => void;
}) {
  const { feedback, title, listStatus } = item;
  const name = title ? recommendationTitleName(title) : null;
  const dateLabel = feedbackDateLabel(feedback);
  const otherKind: FeedbackKind = feedback.kind === 'hidden' ? 'not_interested' : 'hidden';
  return (
    <article
      className="recommendation-card hidden-feedback-card"
      data-testid="hidden-feedback-card"
      data-shikimori-id={feedback.shikimoriId}
      data-kind={feedback.kind}
    >
      {title ? (
        <TitleCard title={title} priority={priority} />
      ) : (
        <div className="hidden-feedback-unavailable" data-testid="hidden-feedback-unavailable">
          <span className="hidden-feedback-unavailable-poster" aria-hidden="true">?</span>
          <strong>Тайтл недоступен в каталоге</strong>
          <span className="muted small">
            Его нет в текущей копии каталога, но реакцию можно убрать.
          </span>
        </div>
      )}
      <p className="hidden-feedback-meta">
        <span className="badge hidden-feedback-badge" data-testid="hidden-feedback-badge">
          {feedbackKindLabel(feedback.kind)}
        </span>
        {dateLabel ? (
          <time className="muted small" dateTime={feedback.updatedAt ?? undefined}>
            {dateLabel}
          </time>
        ) : null}
      </p>
      {listStatus ? (
        <p className="muted small hidden-feedback-list-status"
          data-testid="hidden-feedback-list-status">
          В вашем списке: {LIST_STATUS_LABELS[listStatus]}. В подборки такие
          тайтлы не попадают и после возврата.
        </p>
      ) : null}
      <div className="hidden-feedback-actions">
        <button
          type="button"
          className="btn btn-ghost btn-small"
          aria-disabled={busy || undefined}
          aria-busy={busy || undefined}
          aria-label={name
            ? `Вернуть «${name}» в рекомендации`
            : 'Вернуть недоступный тайтл в рекомендации'}
          data-testid="hidden-feedback-return"
          onClick={(event) => onReturn(item, event.currentTarget)}
        >
          Вернуть
        </button>
        {title ? (
          <button
            type="button"
            className="btn btn-ghost btn-small"
            aria-disabled={busy || undefined}
            aria-busy={busy || undefined}
            aria-label={otherKind === 'hidden'
              ? `Скрыть «${name}» без штрафа жанрам`
              : `«${name}» не интересно, показывать меньше похожего`}
            title={otherKind === 'hidden'
              ? 'Только скрыть, жанры не штрафовать'
              : 'Не интересно: показывать меньше похожего'}
            data-testid="hidden-feedback-switch"
            onClick={(event) => onSwitchKind(item, event.currentTarget)}
          >
            {otherKind === 'hidden' ? 'Скрыть' : 'Не интересно'}
          </button>
        ) : null}
      </div>
    </article>
  );
}

/**
 * Скелетон той же геометрии, что карточка рекомендации: постер 2:3,
 * название в две строки, альтернативное имя, мета, бейджи и причина.
 * Загрузка не сдвигает сетку, когда карточки появятся.
 */
function RecommendationsSkeleton() {
  return (
    <div className="poster-grid" aria-hidden="true" data-testid="recommendations-skeleton">
      {Array.from({ length: 12 }, (_, i) => (
        <div className="recommendation-card" key={i}>
          <div className="poster skeleton-poster" />
          <div className="skeleton-line recommendations-skeleton-name" />
          <div className="skeleton-line short" />
          <div className="skeleton-line" />
          <div className="skeleton-line short" />
          <div className="skeleton-line recommendations-skeleton-reason" />
        </div>
      ))}
    </div>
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
  const [view, setView] = useState<RecommendationsView>(() => parseRecommendationsView(
    new URLSearchParams(window.location.search).get('view'),
  ));
  const [hiddenFilter, setHiddenFilter] = useState<HiddenFeedbackFilter>('all');
  const [hiddenVisible, setHiddenVisible] = useState(HIDDEN_PAGE_SIZE);
  // Приоритет постеров только первого видимого ряда, остальные lazy.
  const [firstRowCount, setFirstRowCount] = useState(
    () => catalogFirstRowCount(window.innerWidth),
  );
  const hasSession = Boolean(getSession());
  const noticeTimer = useRef(0);
  /** Дедлайн автозакрытия тоста и остаток при паузе hover/focus. */
  const noticeEndsAt = useRef(0);
  const noticeRemaining = useRef(0);
  const noticePaused = useRef(false);
  const noticeSeq = useRef(0);
  const busyRef = useRef<ReadonlySet<number>>(new Set());
  busyRef.current = busyIds;
  const signalsRef = useRef<RecommendationSignals | null>(null);
  signalsRef.current = signals;
  const viewRef = useRef(view);
  viewRef.current = view;

  useEffect(() => {
    if (!hasSession) return;
    let cancelled = false;
    setError(null);
    void (async () => {
      // Сигналы и локальная копия каталога — параллельно; проверка версии
      // снимка фоном, как на странице каталога. Один запрос signals на
      // оба вида: скрытые отдельного обращения не делают.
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

  useEffect(() => {
    const onResize = () => setFirstRowCount(catalogFirstRowCount(window.innerWidth));
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Вид в адресе (?view=hidden): Back/Forward синхронизируют сегмент.
  useEffect(() => {
    const onPop = () => setView(parseRecommendationsView(
      new URLSearchParams(window.location.search).get('view'),
    ));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const result = useMemo(
    () => (snapshot && signals
      ? buildRecommendations(snapshot.items, signals)
      : null),
    [snapshot, signals],
  );
  const hiddenItems = useMemo(
    () => (snapshot && signals
      ? buildHiddenFeedbackItems(snapshot.items, signals)
      : null),
    [snapshot, signals],
  );
  const counts = useMemo(
    () => hiddenFeedbackCounts(signals?.feedback ?? []),
    [signals],
  );

  if (!hasSession || isUnauthorized(error)) {
    return (
      <main className="container page" data-testid="recommendations-page">
        <h1 className="page-title">Рекомендации</h1>
        <LoginRequired returnTo="/recommendations" what="Раздел рекомендаций" />
      </main>
    );
  }

  const changeView = (next: RecommendationsView) => {
    if (next === viewRef.current) return;
    window.history.pushState(
      null, '', next === 'hidden' ? '/recommendations?view=hidden' : '/recommendations',
    );
    setView(next);
    setHiddenVisible(HIDDEN_PAGE_SIZE);
  };

  const scheduleNoticeDismiss = (noticeId: number, delay: number) => {
    window.clearTimeout(noticeTimer.current);
    noticeRemaining.current = delay;
    noticeEndsAt.current = Date.now() + delay;
    noticeTimer.current = window.setTimeout(() => {
      setNotice((prev) => (prev?.id === noticeId ? null : prev));
    }, delay);
  };

  const showNotice = (next: Notice | null) => {
    window.clearTimeout(noticeTimer.current);
    noticePaused.current = false;
    setNotice(next);
    if (next?.state === 'done') scheduleNoticeDismiss(next.id, 12_000);
  };

  const finishNotice = (noticeId: number) => {
    setNotice((prev) => (prev?.id === noticeId ? { ...prev, state: 'done' } : prev));
    if (!noticePaused.current) scheduleNoticeDismiss(noticeId, 12_000);
    else noticeRemaining.current = 12_000;
  };

  // Пауза автозакрытия, пока тост под курсором или в фокусе: прочитать
  // и нажать «Отменить» можно без гонки с таймером. Остаток сохраняется,
  // а не начинается заново.
  const pauseNotice = () => {
    if (noticePaused.current) return;
    noticePaused.current = true;
    noticeRemaining.current = Math.max(0, noticeEndsAt.current - Date.now());
    window.clearTimeout(noticeTimer.current);
  };

  const resumeNotice = () => {
    if (!noticePaused.current) return;
    noticePaused.current = false;
    setNotice((prev) => {
      if (prev?.state === 'done') {
        scheduleNoticeDismiss(prev.id, Math.max(noticeRemaining.current, 1_500));
      }
      return prev;
    });
  };

  const setBusy = (shikimoriId: number, busy: boolean) => {
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(shikimoriId);
      else next.delete(shikimoriId);
      return next;
    });
  };

  const updateFeedback = (
    update: (feedback: RecommendationFeedback[]) => RecommendationFeedback[],
  ) => {
    setSignals((prev) => (prev ? { ...prev, feedback: update(prev.feedback) } : prev));
  };

  const previousEntry = (shikimoriId: number): RecommendationFeedback | null =>
    signalsRef.current?.feedback.find((f) => f.shikimoriId === shikimoriId) ?? null;

  // Оптимистично по одному id: карточка уходит сразу, PUT догоняет фоном.
  // Откат при ошибке трогает только этот id и не затирает параллельные
  // реакции других тайтлов. Тост фокус не крадёт: role=status объявит
  // его скринридеру, клавиатурное место пользователя не двигается.
  const applyPut = (
    shikimoriId: number,
    kind: FeedbackKind,
    titleName: string,
    message: string,
    showHiddenButton: boolean,
    silent = false,
  ) => {
    if (busyRef.current.has(shikimoriId)) return;
    const previous = previousEntry(shikimoriId);
    const now = new Date().toISOString();
    setActionError('');
    updateFeedback((feedback) => upsertFeedbackEntry(feedback, {
      shikimoriId,
      kind,
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
    }));
    setBusy(shikimoriId, true);
    const noticeId = ++noticeSeq.current;
    if (!silent) {
      showNotice({
        id: noticeId,
        action: 'feedback',
        shikimoriId,
        titleName,
        message,
        undoKind: previous?.kind ?? null,
        state: 'pending',
        showHiddenButton,
      });
    }
    putRecommendationFeedback(shikimoriId, kind)
      .then((saved) => {
        if (saved) {
          // Честные timestamps сервера, если вид реакции не сменили следом.
          updateFeedback((feedback) => {
            const current = feedback.find((f) => f.shikimoriId === shikimoriId);
            return current?.kind === kind
              ? upsertFeedbackEntry(feedback, saved)
              : feedback;
          });
        }
        finishNotice(noticeId);
      })
      .catch((e) => {
        updateFeedback((feedback) => rollbackFeedbackPut(
          feedback, shikimoriId, kind, previous,
        ));
        setNotice((prev) => (prev?.id === noticeId ? null : prev));
        setActionError(
          `Не удалось ${kind === 'hidden' ? 'скрыть' : 'отметить'} `
          + `«${titleName}»: ${friendlyError(e)}`,
        );
      })
      .finally(() => setBusy(shikimoriId, false));
  };

  const applyDelete = (
    shikimoriId: number,
    titleName: string,
    message: string,
    silent = false,
  ) => {
    if (busyRef.current.has(shikimoriId)) return;
    const previous = previousEntry(shikimoriId);
    if (!previous) return;
    setActionError('');
    updateFeedback((feedback) => removeFeedbackEntry(feedback, shikimoriId));
    setBusy(shikimoriId, true);
    const noticeId = ++noticeSeq.current;
    if (!silent) {
      showNotice({
        id: noticeId,
        action: 'feedback',
        shikimoriId,
        titleName,
        message,
        undoKind: previous.kind,
        state: 'pending',
        showHiddenButton: false,
      });
    }
    deleteRecommendationFeedback(shikimoriId)
      .then(() => finishNotice(noticeId))
      .catch((e) => {
        updateFeedback((feedback) => rollbackFeedbackDelete(feedback, previous));
        setNotice((prev) => (prev?.id === noticeId ? null : prev));
        setActionError(`Не удалось вернуть «${titleName}»: ${friendlyError(e)}`);
      })
      .finally(() => setBusy(shikimoriId, false));
  };

  // «Планирую» на анонсе: оптимистично в свои списки, карточка уходит
  // из всех витрин как любой свой тайтл. Ошибка откатывает только эту
  // запись, отмена в тосте удаляет её на сервере.
  const applyPlan = (item: RecommendationItem, button: HTMLElement) => {
    const shikimoriId = item.title.shikimoriId;
    if (busyRef.current.has(shikimoriId)) return;
    if (signalsRef.current?.lists.some((e) => e.shikimoriId === shikimoriId)) return;
    focusAfterCardAction(button, 'recommendation-plan', 'recommendations-view-shelves');
    const name = recommendationTitleName(item.title);
    const optimistic = {
      shikimoriId, status: 'planned' as const, episodes: 0, score: null,
      createdAt: null, updatedAt: null,
    };
    setActionError('');
    setSignals((prev) => (prev
      ? { ...prev, lists: [...prev.lists, optimistic] } : prev));
    setBusy(shikimoriId, true);
    const noticeId = ++noticeSeq.current;
    showNotice({
      id: noticeId,
      action: 'planned',
      shikimoriId,
      titleName: name,
      message: `«${name}» добавлено в «Планирую».`,
      undoKind: null,
      state: 'pending',
      showHiddenButton: false,
    });
    putMyListEntry(shikimoriId, { status: 'planned' })
      .then((saved) => {
        if (saved) {
          setSignals((prev) => (prev ? {
            ...prev,
            lists: prev.lists.map((e) => (e.shikimoriId === shikimoriId ? saved : e)),
          } : prev));
        }
        finishNotice(noticeId);
      })
      .catch((e) => {
        setSignals((prev) => (prev ? {
          ...prev,
          lists: prev.lists.filter((entry) => entry !== optimistic
            && !(entry.shikimoriId === shikimoriId && entry.status === 'planned'
              && entry.createdAt === null)),
        } : prev));
        setNotice((prev) => (prev?.id === noticeId ? null : prev));
        setActionError(`Не удалось добавить «${name}» в «Планирую»: ${friendlyError(e)}`);
      })
      .finally(() => setBusy(shikimoriId, false));
  };

  const undoPlan = (shikimoriId: number, titleName: string) => {
    const previous = signalsRef.current?.lists
      .find((e) => e.shikimoriId === shikimoriId) ?? null;
    if (!previous) return;
    setActionError('');
    setSignals((prev) => (prev ? {
      ...prev, lists: prev.lists.filter((e) => e.shikimoriId !== shikimoriId),
    } : prev));
    setBusy(shikimoriId, true);
    deleteMyListEntry(shikimoriId)
      .catch((e) => {
        setSignals((prev) => (prev
          && !prev.lists.some((entry) => entry.shikimoriId === shikimoriId)
          ? { ...prev, lists: [...prev.lists, previous] } : prev));
        setActionError(
          `Не удалось убрать «${titleName}» из «Планирую»: ${friendlyError(e)}`,
        );
      })
      .finally(() => setBusy(shikimoriId, false));
  };

  const onFeedback = (
    item: RecommendationItem, kind: FeedbackKind, button: HTMLElement,
  ) => {
    focusAfterCardAction(
      button,
      kind === 'hidden' ? 'recommendation-hide' : 'recommendation-not-interested',
      'recommendations-view-shelves',
    );
    const name = recommendationTitleName(item.title);
    applyPut(
      item.title.shikimoriId,
      kind,
      name,
      kind === 'hidden'
        ? `«${name}» скрыто из рекомендаций.`
        : `«${name}» не интересно, похожего станет меньше.`,
      true,
    );
  };

  const onReturn = (item: HiddenFeedbackItem, button: HTMLElement) => {
    focusAfterCardAction(button, 'hidden-feedback-return', 'recommendations-view-hidden');
    const name = item.title
      ? recommendationTitleName(item.title)
      : 'Тайтл недоступен в каталоге';
    applyDelete(
      item.feedback.shikimoriId,
      name,
      item.listStatus
        ? `Реакция на «${name}» убрана. Тайтл в вашем списке, в подборки он не попадёт.`
        : `«${name}» снова может попасть в подборки.`,
    );
  };

  const onSwitchKind = (item: HiddenFeedbackItem, button: HTMLElement) => {
    focusAfterCardAction(button, 'hidden-feedback-switch', 'recommendations-view-hidden');
    const name = item.title
      ? recommendationTitleName(item.title)
      : 'Тайтл недоступен в каталоге';
    const kind: FeedbackKind = item.feedback.kind === 'hidden'
      ? 'not_interested'
      : 'hidden';
    applyPut(
      item.feedback.shikimoriId,
      kind,
      name,
      kind === 'hidden'
        ? `«${name}» теперь просто скрыто, жанры не штрафуются.`
        : `«${name}» не интересно, похожего станет меньше.`,
      false,
    );
  };

  const onUndo = (button: HTMLElement) => {
    if (!notice || notice.state !== 'done' || busyRef.current.has(notice.shikimoriId)) return;
    focusSegmentAfterNotice(button, viewRef.current);
    const { shikimoriId, titleName, undoKind } = notice;
    showNotice(null);
    if (notice.action === 'planned') {
      undoPlan(shikimoriId, titleName);
      return;
    }
    // Отмена действует молча: новый тост с обратным «Отменить» только путает,
    // а повторная реакция доступна на карточке и в виде «Скрытые».
    if (undoKind === null) {
      applyDelete(shikimoriId, titleName, '', true);
    } else {
      applyPut(shikimoriId, undoKind, titleName, '', false, true);
    }
  };

  const cacheLabel = catalogCacheStatusLabel(cacheStatus);
  const personalSubtitle = result?.coldStart === 'no-lists'
    ? 'У вас пока нет списков, поэтому здесь популярное и новинки. '
      + 'Добавляйте аниме в списки и ставьте оценки, подборка станет персональной.'
    : result?.coldStart === 'no-profile'
      ? 'Тайтлов из ваших списков пока нет в каталоге, поэтому здесь '
        + 'популярное и новинки. Как только списки совпадут с каталогом, '
        + 'подборка станет персональной.'
      : result && result.topGenres.length > 0
        ? `По жанрам и оценкам из ваших списков: ${result.topGenres.join(', ').toLowerCase()}. `
          + 'Уже показанные выше не повторяются.'
        : SHELF_SUBTITLES.personal;
  const hasAnyItems = result?.shelves.some((shelf) => shelf.items.length > 0) ?? false;
  const loaded = result !== null && hiddenItems !== null;
  const filteredHidden = hiddenItems
    ? filterHiddenFeedbackItems(hiddenItems, hiddenFilter)
    : [];
  const shownHidden = filteredHidden.slice(0, hiddenVisible);

  const hiddenFilterItems: Array<{
    value: HiddenFeedbackFilter; label: string; count: number;
  }> = [
    { value: 'all', label: 'Все', count: counts.all },
    { value: 'hidden', label: 'Скрытые', count: counts.hidden },
    { value: 'not_interested', label: 'Не интересно', count: counts.notInterested },
  ];

  return (
    <main className="container page" data-testid="recommendations-page">
      <h1 className="page-title">Рекомендации</h1>
      <p className="muted recommendations-lead">
        {view === 'hidden'
          ? 'Тайтлы, которые вы скрыли или отметили как неинтересные. '
            + 'Их можно вернуть в подборки или сменить вид реакции.'
          : 'Витрины собираются из каталога, ваших списков и списков друзей. '
            + 'Тайтлы из ваших списков сюда не попадают.'}
      </p>
      {cacheLabel && cacheStatus.state !== 'current' ? (
        <p className="catalog-cache-status" role="status" aria-live="polite"
          data-testid="recommendations-cache-status" data-state={cacheStatus.state}>
          <span className="catalog-cache-dot" aria-hidden="true" />
          {cacheLabel}
        </p>
      ) : null}

      {loaded ? (
        <>
          <div className="recommendations-segment" role="group" aria-label="Вид рекомендаций">
            <button
              type="button"
              className={view === 'shelves'
                ? 'recommendations-segment-btn active' : 'recommendations-segment-btn'}
              aria-pressed={view === 'shelves'}
              data-testid="recommendations-view-shelves"
              onClick={() => changeView('shelves')}
            >
              Подборки
            </button>
            <button
              type="button"
              className={view === 'hidden'
                ? 'recommendations-segment-btn active' : 'recommendations-segment-btn'}
              aria-pressed={view === 'hidden'}
              aria-label={`Скрытые, ${counts.all}`}
              data-testid="recommendations-view-hidden"
              onClick={() => changeView('hidden')}
            >
              Скрытые ({counts.all})
            </button>
          </div>
          <div className="recommendations-legend" data-testid="recommendations-legend">
            <p>
              <EyeOffIcon />
              <span>
                <strong>Скрыть</strong>: тайтл уйдёт из подборок, ваши вкусы
                при этом не меняются.
              </span>
            </p>
            <p>
              <ThumbsDownIcon />
              <span>
                <strong>Не интересно</strong>: тайтл уйдёт, а похожего по
                жанрам в подборках станет меньше.
              </span>
            </p>
          </div>
        </>
      ) : null}

      {actionError ? (
        <p className="alert" role="alert" data-testid="recommendations-action-error">
          {actionError}
        </p>
      ) : null}

      {error && !loaded ? (
        <ErrorState error={error} onRetry={() => setAttempt((n) => n + 1)} />
      ) : !loaded ? (
        <div aria-busy="true" data-testid="recommendations-loading">
          <p className="muted" role="status">Собираем рекомендации…</p>
          <RecommendationsSkeleton />
        </div>
      ) : view === 'hidden' ? (
        <section aria-label="Скрытые тайтлы" data-testid="hidden-feedback">
          <div className="recommendations-hidden-filters" role="group"
            aria-label="Фильтр скрытых по виду реакции">
            {hiddenFilterItems.map((item) => (
              <button
                key={item.value}
                type="button"
                className={hiddenFilter === item.value
                  ? 'economy-filter-btn active' : 'economy-filter-btn'}
                aria-pressed={hiddenFilter === item.value}
                aria-label={`${item.label}, ${item.count}`}
                data-testid={`hidden-feedback-filter-${item.value}`}
                onClick={() => {
                  setHiddenFilter(item.value);
                  setHiddenVisible(HIDDEN_PAGE_SIZE);
                }}
              >
                {item.label} ({item.count})
              </button>
            ))}
          </div>
          {counts.all === 0 ? (
            <div className="empty-state tall" role="status" data-testid="hidden-feedback-empty">
              <strong>Здесь пока пусто.</strong>
              <span>
                Скрытые тайтлы и отметки «Не интересно» появятся здесь.
                Их можно будет вернуть в подборки в любой момент, а не
                только сразу после нажатия.
              </span>
              <button type="button" className="btn btn-primary"
                data-testid="hidden-feedback-to-shelves"
                onClick={() => changeView('shelves')}>
                К подборкам
              </button>
            </div>
          ) : filteredHidden.length === 0 ? (
            <div className="empty-state" role="status" data-testid="hidden-feedback-filter-empty">
              <strong>
                {hiddenFilter === 'hidden'
                  ? 'Скрытых тайтлов нет.'
                  : 'Отметок «Не интересно» нет.'}
              </strong>
              <span>Реакции другого вида есть, посмотрите их все вместе.</span>
              <button type="button" className="btn btn-ghost"
                data-testid="hidden-feedback-show-all"
                onClick={() => {
                  setHiddenFilter('all');
                  setHiddenVisible(HIDDEN_PAGE_SIZE);
                }}>
                Показать все
              </button>
            </div>
          ) : (
            <>
              <div className="poster-grid">
                {shownHidden.map((item, index) => (
                  <HiddenCard
                    key={item.feedback.shikimoriId}
                    item={item}
                    busy={busyIds.has(item.feedback.shikimoriId)}
                    priority={index < firstRowCount}
                    onReturn={onReturn}
                    onSwitchKind={onSwitchKind}
                  />
                ))}
              </div>
              <div className="load-more">
                <p className="load-more-shown muted" role="status"
                  data-testid="hidden-feedback-shown">
                  Показано {shownHidden.length} из {filteredHidden.length}
                </p>
                {shownHidden.length < filteredHidden.length ? (
                  <button type="button" className="btn btn-ghost"
                    data-testid="hidden-feedback-more"
                    onClick={(event) => {
                      focusAfterCardAction(
                        event.currentTarget,
                        'hidden-feedback-more',
                        'recommendations-view-hidden',
                      );
                      setHiddenVisible((n) => n + HIDDEN_PAGE_SIZE);
                    }}>
                    Показать ещё {Math.min(
                      HIDDEN_PAGE_SIZE,
                      filteredHidden.length - shownHidden.length,
                    )}
                  </button>
                ) : null}
              </div>
            </>
          )}
        </section>
      ) : !hasAnyItems ? (
        <div className="empty-state tall" role="status" data-testid="recommendations-empty">
          <strong>Пока нечего порекомендовать.</strong>
          <span>
            Каталог ещё наполняется, а тайтлы из ваших списков и скрытые
            в рекомендации не попадают. Загляните в каталог, там всё есть.
          </span>
          <div className="recommendations-empty-actions">
            <a className="btn btn-primary" href="/">Открыть каталог</a>
            {counts.all > 0 ? (
              <button type="button" className="btn btn-ghost"
                data-testid="recommendations-empty-hidden"
                onClick={() => changeView('hidden')}>
                Посмотреть скрытые ({counts.all})
              </button>
            ) : null}
          </div>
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
                    <div className="recommendations-empty-actions">
                      <a className="btn btn-primary" href={empty.actionHref}
                        data-testid="recommendations-find-friends">
                        {empty.actionLabel}
                      </a>
                      {counts.all > 0 ? (
                        <button type="button" className="btn btn-ghost"
                          data-testid="recommendations-friends-empty-hidden"
                          onClick={() => changeView('hidden')}>
                          Посмотреть скрытые ({counts.all})
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })() : (
                <div className="poster-grid">
                  {shelf.items.map((item, index) => (
                    <RecommendationCard
                      key={item.title.shikimoriId}
                      item={item}
                      busy={busyIds.has(item.title.shikimoriId)}
                      priority={shelf.id === 'personal' && index < firstRowCount}
                      onFeedback={onFeedback}
                      onPlan={shelf.id === 'upcoming' ? applyPlan : undefined}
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
          className="recommendations-notice"
          role="status"
          data-testid="recommendations-notice"
          onMouseEnter={pauseNotice}
          onMouseLeave={resumeNotice}
          onFocus={pauseNotice}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              resumeNotice();
            }
          }}
        >
          <span className="recommendations-notice-text">{notice.message}</span>
          <button
            type="button"
            className="btn btn-primary btn-small"
            disabled={notice.state !== 'done'}
            data-testid="recommendations-undo"
            onClick={(event) => onUndo(event.currentTarget)}
          >
            {notice.state === 'done' ? 'Отменить' : 'Сохраняем…'}
          </button>
          {notice.showHiddenButton ? (
            <button
              type="button"
              className="btn btn-ghost btn-small"
              data-testid="recommendations-notice-hidden"
              onClick={(event) => {
                focusSegmentAfterNotice(event.currentTarget, 'hidden');
                showNotice(null);
                changeView('hidden');
              }}
            >
              Скрытые
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-ghost btn-small recommendations-notice-close"
            aria-label="Закрыть уведомление"
            data-testid="recommendations-notice-close"
            onClick={(event) => {
              focusSegmentAfterNotice(event.currentTarget, viewRef.current);
              showNotice(null);
            }}
          >
            ✕
          </button>
        </div>
      ) : null}
    </main>
  );
}
