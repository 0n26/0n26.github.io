// Отзывы (в стиле Steam: рекомендую/не рекомендую, полезность) и
// комментарии на странице тайтла. Грузится ленивым чанком со страницы
// тайтла, в главный бандл не входит.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ApiError, getSession } from '../app/api';
import { adjustReviewSummary, canModerateCommunity, communityErrorMessage, createComment, createReview, deleteComment, deleteReview, fetchComments, fetchReviews, formatFullDate, formatRelativeTime, mergeReviewPage, reviewEmptyState, reviewMatchesFilter, reviewSummaryLabel, toggleReviewHelpful, updateComment, updateReview, type Review, type ReviewFilter, type ReviewInput, type ReviewSort, type ReviewSummary, type ReviewsData, type TitleComment } from '../app/community';
import { publishReviewSummary } from '../app/community-summary';
import {
  ActorLink, CommunityError, CommunitySkeleton, ConfirmDeleteButton,
  ReportButton, SpoilerBody, ThumbIcon,
} from './Community';

function currentUser() {
  return getSession()?.user ?? null;
}

function isMine(authorId: string, mine: boolean): boolean {
  const user = currentUser();
  return mine || (Boolean(user) && authorId !== '' && authorId === user?.id);
}

function TimeLabel({ value }: { value: string | null }) {
  const relative = formatRelativeTime(value);
  if (!relative) return null;
  return (
    <time className="muted small" dateTime={value ?? undefined} title={formatFullDate(value)}>
      {relative}
    </time>
  );
}

// --- отзывы ---

function reviewErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 401) {
    return 'Сессия истекла или вход не выполнен. Войдите снова, чтобы продолжить.';
  }
  return communityErrorMessage(error);
}

function ReviewForm({ initial, submitLabel, autoFocusTarget, loginHref, onSubmit, onCancel }: {
  initial: { recommended: boolean | null; body: string; spoiler: boolean };
  submitLabel: string;
  autoFocusTarget: 'choice' | 'body';
  loginHref: string;
  onSubmit: (input: ReviewInput) => Promise<void>;
  onCancel?: () => void;
}) {
  const [recommended, setRecommended] = useState<boolean | null>(initial.recommended);
  const [body, setBody] = useState(initial.body);
  const [spoiler, setSpoiler] = useState(initial.spoiler);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [unauthorized, setUnauthorized] = useState(false);
  const bodyId = useId();
  const groupName = useId();
  const firstChoiceRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  // Форма появляется только по кнопке: фокус сразу уходит в неё, а не
  // остаётся на кнопке над уже открытым редактором.
  useLayoutEffect(() => {
    if (autoFocusTarget === 'choice') firstChoiceRef.current?.focus();
    else bodyRef.current?.focus();
  }, [autoFocusTarget]);

  const submit = async () => {
    if (recommended === null) {
      setError('Выберите: рекомендуете тайтл или нет.');
      setUnauthorized(false);
      firstChoiceRef.current?.focus();
      return;
    }
    if (!body.trim()) {
      setError('Напишите пару слов о тайтле.');
      setUnauthorized(false);
      bodyRef.current?.focus();
      return;
    }
    setBusy(true);
    setError('');
    setUnauthorized(false);
    try {
      await onSubmit({ recommended, body: body.trim(), spoiler });
    } catch (e) {
      // Ошибка отправки не сбрасывает форму: текст, вердикт и спойлер
      // остаются на месте для повторной попытки.
      setError(reviewErrorMessage(e));
      setUnauthorized(e instanceof ApiError && e.status === 401);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="community-form review-form"
      onSubmit={(event) => { event.preventDefault(); void submit(); }}
    >
      <fieldset className="community-recommend" disabled={busy}>
        <legend className="field-label">Рекомендуете этот тайтл?</legend>
        <div className="community-recommend-options">
          <label className={recommended === true ? 'community-recommend-option is-active is-yes' : 'community-recommend-option'}>
            <input
              ref={firstChoiceRef}
              type="radio" name={groupName} value="yes"
              checked={recommended === true}
              onChange={() => setRecommended(true)}
            />
            <ThumbIcon />
            <span>Рекомендую</span>
          </label>
          <label className={recommended === false ? 'community-recommend-option is-active is-no' : 'community-recommend-option'}>
            <input
              type="radio" name={groupName} value="no"
              checked={recommended === false}
              onChange={() => setRecommended(false)}
            />
            <ThumbIcon down />
            <span>Не рекомендую</span>
          </label>
        </div>
      </fieldset>
      <div className="field">
        <label className="field-label" htmlFor={bodyId}>Ваш отзыв</label>
        <textarea
          ref={bodyRef}
          id={bodyId}
          className="input community-textarea"
          rows={4}
          value={body}
          maxLength={4000}
          disabled={busy}
          placeholder="Что понравилось, а что нет? Без спойлеров, если можно."
          aria-invalid={error ? true : undefined}
          onInput={(event) => setBody((event.target as HTMLTextAreaElement).value)}
        />
      </div>
      <label className="settings-check community-spoiler-check">
        <input
          type="checkbox" checked={spoiler} disabled={busy}
          onChange={(event) => setSpoiler((event.target as HTMLInputElement).checked)}
        />
        <span>В отзыве есть спойлеры</span>
      </label>
      {error ? (
        <p className="error" role="alert">
          {error}{' '}
          {unauthorized ? <a href={loginHref}>Войти снова</a> : null}
        </p>
      ) : null}
      <div className="community-form-actions">
        <button type="submit" className="btn btn-primary btn-small" disabled={busy}>
          {busy ? 'Сохраняем…' : submitLabel}
        </button>
        {onCancel ? (
          <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={onCancel}>
            Отмена
          </button>
        ) : null}
      </div>
    </form>
  );
}

/**
 * Длинный отзыв: шесть строк (пять на мобильных) и раскрытие на месте.
 * Кнопка появляется только при реальном переполнении свёрнутого блока,
 * как в карточке описания, а не по длине строки.
 */
function ExpandableReviewText({ body }: { body: string }) {
  const [expanded, setExpanded] = useState(false);
  const [canToggle, setCanToggle] = useState(false);
  const bodyRef = useRef<HTMLParagraphElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const bodyId = useId();

  useLayoutEffect(() => {
    if (expanded) return;
    const el = bodyRef.current;
    if (!el) return;
    const measure = () => {
      setCanToggle(el.scrollHeight > el.clientHeight + 1);
    };
    measure();
    const observer = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(measure)
      : null;
    observer?.observe(el);
    window.addEventListener('resize', measure);
    let fontsCancelled = false;
    document.fonts?.ready.then(() => { if (!fontsCancelled) measure(); }).catch(() => {});
    return () => {
      fontsCancelled = true;
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [expanded, body]);

  const toggle = () => {
    const collapsing = expanded;
    setExpanded(!expanded);
    if (collapsing) {
      // На широкой ширине после сворачивания кнопка может исчезнуть:
      // фокус тогда уходит в сам текст, а не в body.
      window.setTimeout(() => {
        if (!buttonRef.current) bodyRef.current?.focus();
      }, 0);
    }
  };

  return (
    <>
      <p
        ref={bodyRef}
        id={bodyId}
        tabIndex={-1}
        className={`community-body review-body${expanded ? '' : ' is-clamped'}`}
      >
        {body}
      </p>
      {canToggle || expanded ? (
        <button
          ref={buttonRef}
          type="button"
          className="review-text-toggle"
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={toggle}
        >
          {expanded ? 'Свернуть отзыв' : 'Читать отзыв полностью'}
        </button>
      ) : null}
    </>
  );
}

/**
 * Спойлер отзыва: до явного раскрытия текста нет в DOM. После раскрытия
 * длинный текст так же сворачивается по строкам.
 */
function ReviewBody({ review }: { review: Review }) {
  const [revealed, setRevealed] = useState(false);
  const interacted = useRef(false);
  const showRef = useRef<HTMLButtonElement>(null);
  const hideRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!interacted.current) return;
    if (revealed) hideRef.current?.focus();
    else showRef.current?.focus();
  }, [revealed]);

  if (!review.spoiler) return <ExpandableReviewText body={review.body} />;
  if (!revealed) {
    return (
      <div className="review-spoiler">
        <strong>Спойлер скрыт</strong>
        <button
          ref={showRef}
          type="button"
          className="review-text-toggle"
          aria-expanded={false}
          aria-label={`Показать спойлер: отзыв участника ${review.author.displayName}`}
          onClick={() => { interacted.current = true; setRevealed(true); }}
        >
          Показать спойлер
        </button>
      </div>
    );
  }
  return (
    <div className="community-spoiler-open">
      <ExpandableReviewText body={review.body} />
      <button
        ref={hideRef}
        type="button"
        className="review-text-toggle"
        aria-expanded={true}
        aria-label={`Скрыть спойлер: отзыв участника ${review.author.displayName}`}
        onClick={() => { interacted.current = true; setRevealed(false); }}
      >
        Скрыть спойлер
      </button>
    </div>
  );
}

function ReviewCard({ review, pinned, loginHref, onHelpful, onChanged, onDeleted }: {
  review: Review;
  pinned: boolean;
  loginHref: string;
  onHelpful: (review: Review) => void;
  onChanged: (review: Review) => void;
  onDeleted: (id: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const mine = isMine(review.author.id, review.mine);
  const moderator = canModerateCommunity(currentUser()?.role);
  const verdict = review.recommended ? 'Рекомендует' : 'Не рекомендует';
  const edited = Boolean(
    review.createdAt && review.updatedAt
    && new Date(review.updatedAt).getTime() - new Date(review.createdAt).getTime() > 60_000,
  );

  const closeEditor = () => {
    setEditing(false);
    window.setTimeout(() => editButtonRef.current?.focus(), 0);
  };

  if (editing) {
    return (
      <li
        className="community-card review-card is-mine"
        data-testid="review-card"
        data-review-id={review.id}
        tabIndex={-1}
      >
        <ReviewForm
          initial={{ recommended: review.recommended, body: review.body, spoiler: review.spoiler }}
          submitLabel="Сохранить отзыв"
          autoFocusTarget="body"
          loginHref={loginHref}
          onCancel={closeEditor}
          onSubmit={async (input) => {
            const updated = await updateReview(review.id, input);
            onChanged(updated ?? { ...review, ...input });
            closeEditor();
          }}
        />
      </li>
    );
  }

  return (
    <li
      className={`community-card review-card${mine ? ' is-mine' : ''}`}
      data-testid="review-card"
      data-review-id={review.id}
      tabIndex={-1}
    >
      <div className="community-card-head review-card-head">
        <ActorLink actor={review.author} size={40} />
        {pinned ? <span className="review-mine-badge">Ваш отзыв</span> : null}
        <TimeLabel value={review.createdAt} />
        {edited ? <span className="muted small">изменено</span> : null}
        <span
          className={review.recommended ? 'review-verdict is-yes' : 'review-verdict is-no'}
        >
          <ThumbIcon down={!review.recommended} />
          {verdict}
        </span>
      </div>
      <ReviewBody review={review} />
      <div className="community-card-actions review-card-actions">
        <button
          type="button"
          className={review.helpful.markedByMe
            ? 'btn btn-ghost btn-small community-action-btn is-active'
            : 'btn btn-ghost btn-small community-action-btn'}
          aria-pressed={review.helpful.markedByMe}
          aria-label={`Отметить отзыв участника ${review.author.displayName} как полезный`}
          disabled={mine}
          title={mine ? 'Свой отзыв отметить нельзя' : undefined}
          data-testid="review-helpful"
          onClick={() => onHelpful(review)}
        >
          Полезно · {review.helpful.count}
        </button>
        {/* Ветка ответов — следующая задача: счётчик виден честно, но
            мёртвую кнопку без действия не рисуем. */}
        <span
          className="review-replies-count"
          data-testid="review-replies-count"
          data-review-id={review.id}
        >
          Ответы к отзыву · {review.repliesCount}
        </span>
        <span className="review-secondary-actions">
          {mine ? (
            <>
              <button
                ref={editButtonRef}
                type="button" className="btn btn-ghost btn-small community-action-btn"
                aria-label="Редактировать свой отзыв" onClick={() => setEditing(true)}
              >
                Редактировать
              </button>
              <ConfirmDeleteButton
                label="Удалить свой отзыв"
                onConfirm={async () => {
                  await deleteReview(review.id);
                  onDeleted(review.id);
                }}
              />
            </>
          ) : (
            <>
              <ReportButton
                targetType="review" targetId={review.id}
                label={`отзыв участника ${review.author.displayName}`}
              />
              {moderator ? (
                <ConfirmDeleteButton
                  label={`Удалить отзыв участника ${review.author.displayName} как модератор`}
                  onConfirm={async () => {
                    await deleteReview(review.id);
                    onDeleted(review.id);
                  }}
                />
              ) : null}
            </>
          )}
        </span>
      </div>
    </li>
  );
}

interface ReviewQuery {
  sort: ReviewSort;
  filter: ReviewFilter;
}

const reviewCountFormat = new Intl.NumberFormat('ru-RU');

export function TitleReviews({ shikimoriId }: { shikimoriId: number }) {
  const [items, setItems] = useState<Review[] | null>(null);
  const [summary, setSummary] = useState<ReviewSummary | null>(null);
  const [myReview, setMyReview] = useState<Review | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [helpfulError, setHelpfulError] = useState('');
  const [status, setStatus] = useState('');
  const [sort, setSort] = useState<ReviewSort>('helpful');
  const [filter, setFilter] = useState<ReviewFilter>('all');
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const helpfulBusy = useRef<Set<string>>(new Set());
  const requestSeq = useRef(0);
  const sectionRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const headerActionRef = useRef<HTMLButtonElement>(null);
  const allFilterRef = useRef<HTMLButtonElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const emptyActionRef = useRef<HTMLButtonElement>(null);
  const loginHref = `/login?returnTo=${encodeURIComponent(`/anime/${shikimoriId}`)}`;

  const focusReview = (id: string) => {
    window.setTimeout(() => {
      const el = sectionRef.current?.querySelector<HTMLElement>(
        `[data-review-id="${CSS.escape(id)}"]`,
      );
      if (!el) return;
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
      el.focus({ preventScroll: true });
    }, 0);
  };

  const applyData = (data: ReviewsData) => {
    setSummary(data.summary);
    setMyReview(data.myReview
      ?? data.items.find((r) => isMine(r.author.id, r.mine)) ?? null);
    publishReviewSummary(shikimoriId, data.summary);
  };

  const load = async (query: ReviewQuery): Promise<ReviewsData | null> => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchReviews(shikimoriId, {
        sort: query.sort, filter: query.filter, limit: 10,
      });
      if (seq !== requestSeq.current) return null;
      setItems(data.items);
      setNextCursor(data.nextCursor);
      applyData(data);
      return data;
    } catch (e) {
      if (seq === requestSeq.current) setLoadError(e);
      return null;
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  };

  useEffect(() => {
    void load({ sort: 'helpful', filter: 'all' });
    // Компонент пересоздаётся по ключу тайтла: фильтр, форма и курсор
    // прежнего тайтла в новый не переезжают.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shikimoriId]);

  const changeQuery = (next: ReviewQuery) => {
    if (next.sort === sort && next.filter === filter) return;
    setSort(next.sort);
    setFilter(next.filter);
    // Смена сортировки/фильтра всегда сбрасывает курсор и страницу:
    // старая страница под новым фильтром не показывается.
    setNextCursor(null);
    setMoreError('');
    setItems(null);
    void load(next);
  };

  const loadMore = async () => {
    if (!nextCursor || loadingMore || loading) return;
    const seq = ++requestSeq.current;
    const scrollY = window.scrollY;
    setLoadingMore(true);
    setMoreError('');
    try {
      const data = await fetchReviews(shikimoriId, {
        sort, filter, cursor: nextCursor, limit: 10,
      });
      if (seq !== requestSeq.current) return;
      const existing = items ?? [];
      const known = new Set(existing.map((item) => item.id));
      if (myReview) known.add(myReview.id);
      const firstNew = data.items.find((item) => !known.has(item.id));
      const merged = mergeReviewPage(existing, data.items);
      setItems(merged);
      setNextCursor(data.nextCursor);
      applyData(data);
      const added = merged.length - existing.length;
      setStatus(added > 0
        ? `Загружено ещё отзывов: ${added}.`
        : 'Новых отзывов на следующей странице не оказалось.');
      // Подгрузка не дёргает вьюпорт: позиция сохраняется, фокус уходит
      // в первую новую карточку без прокрутки к ней.
      window.setTimeout(() => {
        window.scrollTo(0, scrollY);
        if (firstNew) {
          sectionRef.current?.querySelector<HTMLElement>(
            `[data-review-id="${CSS.escape(firstNew.id)}"]`,
          )?.focus({ preventScroll: true });
        } else if (data.nextCursor) {
          moreButtonRef.current?.focus({ preventScroll: true });
        } else {
          headingRef.current?.focus({ preventScroll: true });
        }
      }, 0);
    } catch (e) {
      if (seq === requestSeq.current) setMoreError(reviewErrorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  };

  const onHelpful = (review: Review) => {
    if (helpfulBusy.current.has(review.id)) return;
    helpfulBusy.current.add(review.id);
    setHelpfulError('');
    const apply = (markedByMe: boolean, count: number) => {
      const patch = (item: Review) => (item.id === review.id
        ? { ...item, helpful: { count, markedByMe } }
        : item);
      setItems((prev) => (prev ?? []).map(patch));
      setMyReview((prev) => (prev ? patch(prev) : prev));
    };
    const was = review.helpful;
    apply(!was.markedByMe, Math.max(0, was.count + (was.markedByMe ? -1 : 1)));
    toggleReviewHelpful(review.id)
      .then((result) => { if (result) apply(result.active, result.count); })
      .catch((e) => {
        apply(was.markedByMe, was.count);
        setHelpfulError(`Отметка не сохранилась: ${reviewErrorMessage(e)}`);
      })
      .finally(() => helpfulBusy.current.delete(review.id));
  };

  const publishAdjusted = (was: boolean | null, now: boolean | null) => {
    if (!summary) return null;
    const next = adjustReviewSummary(summary, was, now);
    setSummary(next);
    publishReviewSummary(shikimoriId, next);
    return next;
  };

  const onChanged = (updated: Review) => {
    const was = items?.find((item) => item.id === updated.id)
      ?? (myReview?.id === updated.id ? myReview : null);
    if (was && was.recommended !== updated.recommended) {
      publishAdjusted(was.recommended, updated.recommended);
    }
    setItems((prev) => (prev ?? []).map(
      (item) => (item.id === updated.id ? updated : item),
    ));
    if (myReview?.id === updated.id) setMyReview(updated);
    setStatus('Отзыв сохранён.');
    // Вердикт ушёл из текущего фильтра: показываем отзыв в общем
    // списке, а не прячем только что отредактированную карточку.
    if (myReview?.id === updated.id && !reviewMatchesFilter(updated, filter)) {
      setFilter('all');
      setNextCursor(null);
      setItems(null);
      void load({ sort, filter: 'all' }).then((data) => {
        if (data) focusReview(updated.id);
      });
    }
  };

  const onDeleted = (id: string) => {
    const was = items?.find((item) => item.id === id)
      ?? (myReview?.id === id ? myReview : null);
    const wasMine = myReview?.id === id;
    const nextSummary = was ? publishAdjusted(was.recommended, null) : null;
    setItems((prev) => (prev ?? []).filter((item) => item.id !== id));
    if (wasMine) setMyReview(null);
    setStatus('Отзыв удалён.');
    // Карточка исчезла из DOM: фокус не должен улететь в body.
    window.setTimeout(() => {
      if (wasMine && nextSummary?.total === 0) emptyActionRef.current?.focus();
      else if (wasMine) headerActionRef.current?.focus();
      else headingRef.current?.focus();
    }, 0);
  };

  const openForm = () => {
    setStatus('');
    setFormOpen(true);
  };

  const closeForm = () => {
    setFormOpen(false);
    // Фокус возвращается к действию, открывающему форму: на пустом
    // тайтле это кнопка пустого состояния, иначе кнопка в заголовке.
    window.setTimeout(() => {
      if (summary?.total === 0) emptyActionRef.current?.focus();
      else headerActionRef.current?.focus();
    }, 0);
  };

  const goToMyReview = async () => {
    if (!myReview) return;
    if (items && reviewMatchesFilter(myReview, filter)) {
      focusReview(myReview.id);
      return;
    }
    setFilter('all');
    setNextCursor(null);
    setItems(null);
    const data = await load({ sort, filter: 'all' });
    if (data) focusReview(myReview.id);
  };

  const createMyReview = async (input: ReviewInput) => {
    // Ошибка создания пробрасывается в форму: текст и выбор сохранятся.
    const created = await createReview(shikimoriId, input);
    setFormOpen(false);
    setStatus('Отзыв опубликован.');
    const query = { sort, filter: 'all' as ReviewFilter };
    if (filter !== 'all') {
      setFilter('all');
      setNextCursor(null);
      setItems(null);
    }
    const data = await load(query);
    if (data) {
      const mine = data.myReview ?? created;
      if (mine) focusReview(mine.id);
      return;
    }
    // Отзыв уже создан, а список не перечитался: не держим форму
    // открытой (повтор создал бы дубль), показываем свой отзыв локально
    // и честно предлагаем повторить загрузку списка.
    if (created) {
      publishAdjusted(null, created.recommended);
      setMyReview(created);
      setItems((prev) => mergeReviewPage([created], prev ?? []));
      focusReview(created.id);
    } else {
      window.setTimeout(() => headingRef.current?.focus(), 0);
    }
  };

  const total = summary?.total ?? null;
  const percent = summary && summary.total > 0
    ? Math.round((summary.recommended / summary.total) * 100)
    : 0;
  const pinned = myReview && reviewMatchesFilter(myReview, filter) ? myReview : null;
  const rest = (items ?? []).filter((item) => item.id !== pinned?.id);
  const visibleCount = rest.length + (pinned ? 1 : 0);
  const emptyState = summary && items
    ? reviewEmptyState(summary, filter, visibleCount)
    : 'none';
  const ready = summary !== null && items !== null;

  const renderCard = (review: Review, isPinned: boolean) => (
    <ReviewCard
      key={review.id}
      review={review}
      pinned={isPinned}
      loginHref={loginHref}
      onHelpful={onHelpful}
      onChanged={onChanged}
      onDeleted={onDeleted}
    />
  );

  return (
    <section
      ref={sectionRef}
      id="reviews"
      aria-labelledby="reviews-title"
      aria-busy={loading}
      className="title-section title-anchor"
      data-testid="title-reviews"
    >
      <div className="review-section-head">
        <h2 id="reviews-title" ref={headingRef} tabIndex={-1} className="section-title review-section-title">
          Отзывы участников{total !== null ? ` · ${reviewCountFormat.format(total)}` : ''}
        </h2>
        {myReview ? (
          <button
            ref={headerActionRef}
            type="button"
            className="btn btn-primary btn-small review-header-action"
            onClick={() => void goToMyReview()}
          >
            Мой отзыв
          </button>
        ) : summary?.total === 0 && !formOpen ? null : (
          // На пустом тайтле действие одно — кнопка в пустом состоянии;
          // в заголовке остаётся только «Скрыть форму» при открытой форме.
          <button
            ref={headerActionRef}
            type="button"
            className="btn btn-primary btn-small review-header-action"
            aria-expanded={formOpen}
            aria-controls="review-create-form"
            disabled={!ready && !formOpen}
            onClick={() => (formOpen ? closeForm() : openForm())}
          >
            {formOpen ? 'Скрыть форму' : 'Написать отзыв'}
          </button>
        )}
      </div>
      <p className="sr-only" role="status">{status}</p>
      {loading && !ready ? (
        <p className="sr-only" role="status">Загружаем отзывы…</p>
      ) : null}

      {formOpen && !myReview ? (
        <div id="review-create-form" className="community-card community-my-review review-create-card">
          <h3 className="community-form-title">Ваш отзыв</h3>
          <ReviewForm
            initial={{ recommended: null, body: '', spoiler: false }}
            submitLabel="Опубликовать отзыв"
            autoFocusTarget="choice"
            loginHref={loginHref}
            onCancel={closeForm}
            onSubmit={createMyReview}
          />
        </div>
      ) : null}

      {loadError && !items ? (
        <CommunityError error={loadError} message={reviewErrorMessage(loadError)} onRetry={() => void load({ sort, filter })}>
          {loadError instanceof ApiError && loadError.status === 401 ? (
            <a className="btn btn-ghost btn-small" href={loginHref}>Войти снова</a>
          ) : null}
        </CommunityError>
      ) : !summary ? (
        <CommunitySkeleton label="Загружаем отзывы…" rows={2} />
      ) : (
        <>
          {summary.total > 0 ? (
            <>
              <div className="review-summary" data-testid="review-summary">
                <p className="review-summary-label">
                  {reviewSummaryLabel(summary.recommended, summary.notRecommended)}
                </p>
                <div
                  className="review-summary-bar"
                  role="img"
                  aria-label={`Рекомендуют ${summary.recommended}, не рекомендуют ${summary.notRecommended}`}
                >
                  <span className="review-summary-yes" style={{ width: `${percent}%` }} />
                </div>
                <p className="muted small">
                  {reviewCountFormat.format(summary.recommended)} рекомендуют
                  {' · '}
                  {reviewCountFormat.format(summary.notRecommended)} не рекомендуют
                </p>
              </div>
              <div className="review-toolbar">
                <div className="review-chip-group" role="group" aria-label="Сортировка отзывов">
                  {([
                    ['helpful', 'Сначала полезные'],
                    ['new', 'Сначала новые'],
                  ] as [ReviewSort, string][]).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      className={`chip review-chip${sort === value ? ' active' : ''}`}
                      aria-pressed={sort === value}
                      onClick={() => changeQuery({ sort: value, filter })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <span className="review-toolbar-separator" aria-hidden="true" />
                <div className="review-chip-group" role="group" aria-label="Фильтр отзывов">
                  {([
                    ['all', `Все · ${reviewCountFormat.format(summary.total)}`],
                    ['recommended', `Рекомендуют · ${reviewCountFormat.format(summary.recommended)}`],
                    ['not_recommended', `Не рекомендуют · ${reviewCountFormat.format(summary.notRecommended)}`],
                  ] as [ReviewFilter, string][]).map(([value, label]) => (
                    <button
                      key={value}
                      ref={value === 'all' ? allFilterRef : undefined}
                      type="button"
                      className={`chip review-chip${filter === value ? ' active' : ''}`}
                      aria-pressed={filter === value}
                      onClick={() => changeQuery({ sort, filter: value })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : null}

          {loadError && items ? (
            <div className="review-inline-error" role="alert">
              <span>Список отзывов не обновился: {reviewErrorMessage(loadError)}</span>
              <button
                type="button" className="btn btn-ghost btn-small"
                onClick={() => void load({ sort, filter })}
              >
                Повторить
              </button>
              {loadError instanceof ApiError && loadError.status === 401 ? (
                <a className="btn btn-ghost btn-small" href={loginHref}>Войти снова</a>
              ) : null}
            </div>
          ) : null}
          {helpfulError ? <p className="error" role="alert">{helpfulError}</p> : null}

          {!items ? (
            <CommunitySkeleton label="Загружаем отзывы…" rows={2} />
          ) : emptyState === 'all' ? (
            formOpen ? null : (
              <div className="review-empty" role="status" data-testid="reviews-empty">
                <strong>Отзывов пока нет</strong>
                <span>Ваш может стать первым.</span>
                <button
                  ref={emptyActionRef}
                  type="button"
                  className="btn btn-primary btn-small"
                  aria-expanded={formOpen}
                  aria-controls="review-create-form"
                  onClick={openForm}
                >
                  Написать отзыв
                </button>
              </div>
            )
          ) : emptyState === 'filter' ? (
            <div className="review-empty" role="status" data-testid="reviews-empty-filter">
              <strong>
                {filter === 'recommended'
                  ? 'Рекомендующих отзывов пока нет'
                  : 'Отзывов «не рекомендуют» пока нет'}
              </strong>
              <span>В общем списке отзывы есть — сбросьте фильтр, чтобы увидеть их.</span>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => {
                  changeQuery({ sort, filter: 'all' });
                  window.setTimeout(() => allFilterRef.current?.focus(), 0);
                }}
              >
                Сбросить фильтр
              </button>
            </div>
          ) : visibleCount === 0 ? (
            <div className="review-empty" role="status">
              <strong>Список отзывов не совпал со сводкой</strong>
              <span>Обновите список — счётчики выше пришли от сервера.</span>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => void load({ sort, filter })}
              >
                Повторить
              </button>
            </div>
          ) : (
            <>
              <ul className="community-list review-list">
                {pinned ? renderCard(pinned, true) : null}
                {rest.map((review) => renderCard(review, false))}
              </ul>
              {moreError ? <p className="error" role="alert">{moreError}</p> : null}
              {nextCursor ? (
                <div className="feed-more">
                  <button
                    ref={moreButtonRef}
                    type="button" className="btn btn-ghost" disabled={loadingMore}
                    data-testid="reviews-more" onClick={() => void loadMore()}
                  >
                    {loadingMore ? 'Загружаем…' : 'Показать ещё отзывы'}
                  </button>
                </div>
              ) : null}
            </>
          )}
        </>
      )}
    </section>
  );
}

// --- комментарии ---

function CommentForm({ initialBody, initialSpoiler, submitLabel, onSubmit, onCancel }: {
  initialBody: string;
  initialSpoiler: boolean;
  submitLabel: string;
  onSubmit: (input: { body: string; spoiler: boolean }) => Promise<void>;
  onCancel?: () => void;
}) {
  const [body, setBody] = useState(initialBody);
  const [spoiler, setSpoiler] = useState(initialSpoiler);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const bodyId = useId();

  const submit = async () => {
    if (!body.trim()) {
      setError('Напишите комментарий.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onSubmit({ body: body.trim(), spoiler });
      if (!onCancel) {
        setBody('');
        setSpoiler(false);
      }
    } catch (e) {
      setError(communityErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="community-form"
      onSubmit={(event) => { event.preventDefault(); void submit(); }}
    >
      <div className="field">
        <label className="field-label" htmlFor={bodyId}>
          {onCancel ? 'Редактировать комментарий' : 'Ваш комментарий'}
        </label>
        <textarea
          id={bodyId}
          className="input community-textarea"
          rows={3}
          value={body}
          maxLength={2000}
          placeholder="Обсудить серии, озвучку, финал…"
          aria-invalid={error ? true : undefined}
          onInput={(event) => setBody((event.target as HTMLTextAreaElement).value)}
        />
      </div>
      <label className="settings-check community-spoiler-check">
        <input
          type="checkbox" checked={spoiler}
          onChange={(event) => setSpoiler((event.target as HTMLInputElement).checked)}
        />
        <span>В комментарии есть спойлеры</span>
      </label>
      {error ? <p className="error" role="alert">{error}</p> : null}
      <div className="community-form-actions">
        <button type="submit" className="btn btn-primary btn-small" disabled={busy}>
          {busy ? 'Сохраняем…' : submitLabel}
        </button>
        {onCancel ? (
          <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={onCancel}>
            Отмена
          </button>
        ) : null}
      </div>
    </form>
  );
}

function CommentCard({ comment, onChanged, onDeleted }: {
  comment: TitleComment;
  onChanged: (comment: TitleComment) => void;
  onDeleted: (id: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const mine = isMine(comment.author.id, comment.mine);
  const moderator = canModerateCommunity(currentUser()?.role);

  if (editing) {
    return (
      <li className="community-card" data-testid="comment-card">
        <CommentForm
          initialBody={comment.body}
          initialSpoiler={comment.spoiler}
          submitLabel="Сохранить комментарий"
          onCancel={() => setEditing(false)}
          onSubmit={async (input) => {
            const updated = await updateComment(comment.id, input);
            onChanged(updated ?? { ...comment, ...input });
            setEditing(false);
          }}
        />
      </li>
    );
  }

  return (
    <li className="community-card" data-testid="comment-card">
      <div className="community-card-head">
        <ActorLink actor={comment.author} size={36} />
        <TimeLabel value={comment.createdAt} />
      </div>
      <SpoilerBody
        body={comment.body}
        spoiler={comment.spoiler}
        label={`комментарий участника ${comment.author.displayName}`}
      />
      <div className="community-card-actions">
        {mine ? (
          <>
            <button
              type="button" className="btn btn-ghost btn-small community-action-btn"
              aria-label="Редактировать свой комментарий" onClick={() => setEditing(true)}
            >
              Редактировать
            </button>
            <ConfirmDeleteButton
              label="Удалить свой комментарий"
              onConfirm={async () => {
                await deleteComment(comment.id);
                onDeleted(comment.id);
              }}
            />
          </>
        ) : (
          <>
            <ReportButton
              targetType="comment" targetId={comment.id}
              label={`комментарий участника ${comment.author.displayName}`}
            />
            {moderator ? (
              <ConfirmDeleteButton
                label={`Удалить комментарий участника ${comment.author.displayName} как модератор`}
                onConfirm={async () => {
                  await deleteComment(comment.id);
                  onDeleted(comment.id);
                }}
              />
            ) : null}
          </>
        )}
      </div>
    </li>
  );
}

export function TitleComments({ shikimoriId }: { shikimoriId: number }) {
  const [items, setItems] = useState<TitleComment[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState('');
  const [error, setError] = useState<unknown>(null);

  const load = async () => {
    setError(null);
    try {
      const page = await fetchComments(shikimoriId);
      setItems(page.items);
      setNextCursor(page.nextCursor);
    } catch (e) {
      setError(e);
    }
  };

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setMoreError('');
    try {
      const page = await fetchComments(shikimoriId, nextCursor);
      setItems((prev) => {
        const seen = new Set((prev ?? []).map((item) => item.id));
        return [...(prev ?? []), ...page.items.filter((item) => !seen.has(item.id))];
      });
      setNextCursor(page.nextCursor);
    } catch (e) {
      setMoreError(communityErrorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shikimoriId]);

  return (
    <section id="comments" aria-labelledby="comments-title" className="title-section title-anchor" data-testid="title-comments">
      <h2 id="comments-title" className="section-title">
        Комментарии{items ? ` · ${items.length}${nextCursor ? '+' : ''}` : ''}
      </h2>
      {error && !items ? (
        <CommunityError error={error} onRetry={() => void load()} />
      ) : !items ? (
        <CommunitySkeleton label="Загружаем комментарии…" rows={2} />
      ) : (
        <>
          <div className="community-card community-my-comment">
            <CommentForm
              initialBody=""
              initialSpoiler={false}
              submitLabel="Отправить комментарий"
              onSubmit={async (input) => {
                const created = await createComment(shikimoriId, input);
                if (created) {
                  // Список — новые сверху: свой комментарий тоже сверху.
                  setItems((prev) => [created, ...(prev ?? [])]);
                } else {
                  await load();
                }
              }}
            />
          </div>
          {items.length === 0 ? (
            <p className="muted" role="status">
              Комментариев пока нет. Начните обсуждение.
            </p>
          ) : (
            <>
              <ul className="community-list">
                {items.map((comment) => (
                  <CommentCard
                    key={comment.id}
                    comment={comment}
                    onChanged={(updated) => setItems((prev) => (
                      (prev ?? []).map((item) => (item.id === updated.id ? updated : item))
                    ))}
                    onDeleted={(id) => setItems((prev) => (
                      (prev ?? []).filter((item) => item.id !== id)
                    ))}
                  />
                ))}
              </ul>
              {moreError ? <p className="error" role="alert">{moreError}</p> : null}
              {nextCursor ? (
                <div className="feed-more">
                  <button
                    type="button" className="btn btn-ghost" disabled={loadingMore}
                    data-testid="comments-more" onClick={() => void loadMore()}
                  >
                    {loadingMore ? 'Загружаем…' : 'Показать ещё комментарии'}
                  </button>
                </div>
              ) : null}
            </>
          )}
        </>
      )}
    </section>
  );
}

/** Отзывы + комментарии одним ленивым блоком страницы тайтла. */
export function TitleCommunity({ shikimoriId }: { shikimoriId: number }) {
  return (
    <>
      <TitleReviews key={shikimoriId} shikimoriId={shikimoriId} />
      <TitleComments shikimoriId={shikimoriId} />
    </>
  );
}
