// Отзывы (в стиле Steam: рекомендую/не рекомендую, полезность) и
// комментарии на странице тайтла. Грузится ленивым чанком со страницы
// тайтла, в главный бандл не входит.
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { getSession } from '../app/api';
import { canModerateCommunity, communityErrorMessage, createComment, createReview, deleteComment, deleteReview, fetchComments, fetchReviews, formatFullDate, formatRelativeTime, reviewSummaryLabel, toggleReviewHelpful, updateComment, updateReview, type Review, type ReviewInput, type ReviewSort, type TitleComment } from '../app/community';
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

function ReviewForm({ initial, submitLabel, onSubmit, onCancel }: {
  initial: ReviewInput;
  submitLabel: string;
  onSubmit: (input: ReviewInput) => Promise<void>;
  onCancel?: () => void;
}) {
  const [recommended, setRecommended] = useState<boolean | null>(
    initial.body ? initial.recommended : null,
  );
  const [body, setBody] = useState(initial.body);
  const [spoiler, setSpoiler] = useState(initial.spoiler);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const bodyId = useId();
  const groupName = useId();

  const submit = async () => {
    if (recommended === null) {
      setError('Выберите: рекомендуете тайтл или нет.');
      return;
    }
    if (!body.trim()) {
      setError('Напишите пару слов о тайтле.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onSubmit({ recommended, body: body.trim(), spoiler });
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
      <fieldset className="community-recommend">
        <legend className="field-label">Рекомендуете этот тайтл?</legend>
        <div className="community-recommend-options">
          <label className={recommended === true ? 'community-recommend-option is-active is-yes' : 'community-recommend-option'}>
            <input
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
          id={bodyId}
          className="input community-textarea"
          rows={4}
          value={body}
          maxLength={4000}
          placeholder="Что понравилось, а что нет? Без спойлеров, если можно."
          aria-invalid={error ? true : undefined}
          onInput={(event) => setBody((event.target as HTMLTextAreaElement).value)}
        />
      </div>
      <label className="settings-check community-spoiler-check">
        <input
          type="checkbox" checked={spoiler}
          onChange={(event) => setSpoiler((event.target as HTMLInputElement).checked)}
        />
        <span>В отзыве есть спойлеры</span>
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

function ReviewCard({ review, onHelpful, onChanged, onDeleted }: {
  review: Review;
  onHelpful: (review: Review) => void;
  onChanged: (review: Review) => void;
  onDeleted: (id: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const mine = isMine(review.author.id, review.mine);
  const moderator = canModerateCommunity(currentUser()?.role);
  const verdict = review.recommended ? 'Рекомендует' : 'Не рекомендует';

  if (editing) {
    return (
      <li className="community-card" data-testid="review-card">
        <ReviewForm
          initial={{ recommended: review.recommended, body: review.body, spoiler: review.spoiler }}
          submitLabel="Сохранить отзыв"
          onCancel={() => setEditing(false)}
          onSubmit={async (input) => {
            const updated = await updateReview(review.id, input);
            onChanged(updated ?? { ...review, ...input });
            setEditing(false);
          }}
        />
      </li>
    );
  }

  return (
    <li className="community-card" data-testid="review-card">
      <div className="community-card-head">
        <ActorLink actor={review.author} size={40} />
        <span
          className={review.recommended ? 'review-verdict is-yes' : 'review-verdict is-no'}
        >
          <ThumbIcon down={!review.recommended} />
          {verdict}
        </span>
        <TimeLabel value={review.createdAt} />
      </div>
      <SpoilerBody
        body={review.body}
        spoiler={review.spoiler}
        label={`отзыв участника ${review.author.displayName}`}
      />
      <div className="community-card-actions">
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
        {mine ? (
          <>
            <button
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
      </div>
    </li>
  );
}

export function TitleReviews({ shikimoriId }: { shikimoriId: number }) {
  const [items, setItems] = useState<Review[] | null>(null);
  const [summary, setSummary] = useState({ recommended: 0, notRecommended: 0 });
  const [myReview, setMyReview] = useState<Review | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [helpfulError, setHelpfulError] = useState('');
  const [sort, setSort] = useState<ReviewSort>('helpful');
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState('');
  const sortName = useId();
  const helpfulBusy = useRef<Set<string>>(new Set());

  const load = async () => {
    setError(null);
    try {
      const data = await fetchReviews(shikimoriId, sort);
      setItems(data.items);
      setNextCursor(data.nextCursor);
      setSummary(data.summary);
      setMyReview(data.myReview
        ?? data.items.find((r) => isMine(r.author.id, r.mine)) ?? null);
    } catch (e) {
      setError(e);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shikimoriId, sort]);

  // Сводка — агрегат backend по всем отзывам, а не по загруженной странице:
  // правка и удаление корректируют её дельтой, а не пересчётом страницы.
  const adjustSummary = (was: boolean | null, now: boolean | null) => {
    setSummary((prev) => ({
      recommended: Math.max(0, prev.recommended
        + (now === true ? 1 : 0) - (was === true ? 1 : 0)),
      notRecommended: Math.max(0, prev.notRecommended
        + (now === false ? 1 : 0) - (was === false ? 1 : 0)),
    }));
  };

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setMoreError('');
    try {
      const data = await fetchReviews(shikimoriId, sort, nextCursor);
      setItems((prev) => {
        const seen = new Set((prev ?? []).map((item) => item.id));
        return [...(prev ?? []), ...data.items.filter((item) => !seen.has(item.id))];
      });
      setNextCursor(data.nextCursor);
      setSummary(data.summary);
    } catch (e) {
      setMoreError(communityErrorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  };

  const onHelpful = (review: Review) => {
    if (helpfulBusy.current.has(review.id)) return;
    helpfulBusy.current.add(review.id);
    setHelpfulError('');
    const apply = (markedByMe: boolean, count: number) => {
      setItems((prev) => (prev ?? []).map((item) => (
        item.id === review.id ? { ...item, helpful: { count, markedByMe } } : item
      )));
    };
    const was = review.helpful;
    apply(!was.markedByMe, Math.max(0, was.count + (was.markedByMe ? -1 : 1)));
    toggleReviewHelpful(review.id)
      .then((result) => { if (result) apply(result.active, result.count); })
      .catch((e) => {
        apply(was.markedByMe, was.count);
        setHelpfulError(`Отметка не сохранилась: ${communityErrorMessage(e)}`);
      })
      .finally(() => helpfulBusy.current.delete(review.id));
  };

  const onChanged = (updated: Review) => {
    const was = items?.find((item) => item.id === updated.id)
      ?? (myReview?.id === updated.id ? myReview : null);
    if (was && was.recommended !== updated.recommended) {
      adjustSummary(was.recommended, updated.recommended);
    }
    setItems((prev) => (prev ?? []).map(
      (item) => (item.id === updated.id ? updated : item),
    ));
    if (myReview?.id === updated.id) setMyReview(updated);
  };

  const onDeleted = (id: string) => {
    const was = items?.find((item) => item.id === id)
      ?? (myReview?.id === id ? myReview : null);
    if (was) adjustSummary(was.recommended, null);
    setItems((prev) => (prev ?? []).filter((item) => item.id !== id));
    if (myReview?.id === id) setMyReview(null);
  };

  const total = summary.recommended + summary.notRecommended;
  const percent = total > 0 ? Math.round((summary.recommended / total) * 100) : 0;

  return (
    <section id="reviews" aria-labelledby="reviews-title" className="title-section title-anchor" data-testid="title-reviews">
      <h2 id="reviews-title" className="section-title">Отзывы участников</h2>
      {error && !items ? (
        <CommunityError error={error} onRetry={() => void load()} />
      ) : !items ? (
        <CommunitySkeleton label="Загружаем отзывы…" rows={2} />
      ) : (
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
              Рекомендуют: {summary.recommended} · Не рекомендуют: {summary.notRecommended}
            </p>
          </div>
          <fieldset className="community-recommend review-sort">
            <legend className="field-label">Сортировка отзывов</legend>
            <div className="community-recommend-options">
              <label className={sort === 'helpful' ? 'community-recommend-option is-active' : 'community-recommend-option'}>
                <input type="radio" name={sortName} value="helpful"
                  checked={sort === 'helpful'} onChange={() => setSort('helpful')} />
                <span>Сначала полезные</span>
              </label>
              <label className={sort === 'new' ? 'community-recommend-option is-active' : 'community-recommend-option'}>
                <input type="radio" name={sortName} value="new"
                  checked={sort === 'new'} onChange={() => setSort('new')} />
                <span>Сначала новые</span>
              </label>
            </div>
          </fieldset>
          {helpfulError ? <p className="error" role="alert">{helpfulError}</p> : null}
          {!myReview ? (
            <div className="community-card community-my-review">
              <h3 className="community-form-title">Ваш отзыв</h3>
              <ReviewForm
                initial={{ recommended: true, body: '', spoiler: false }}
                submitLabel="Опубликовать отзыв"
                onSubmit={async (input) => {
                  const created = await createReview(shikimoriId, input);
                  // Перечитываем список: порядок и сводка — от backend.
                  await load();
                  if (created) setMyReview(created);
                }}
              />
            </div>
          ) : null}
          {items.length === 0 ? (
            <p className="muted" role="status">
              Отзывов пока нет. Ваш может стать первым.
            </p>
          ) : (
            <>
              <ul className="community-list">
                {items.map((review) => (
                  <ReviewCard
                    key={review.id}
                    review={review}
                    onHelpful={onHelpful}
                    onChanged={onChanged}
                    onDeleted={onDeleted}
                  />
                ))}
              </ul>
              {moreError ? <p className="error" role="alert">{moreError}</p> : null}
              {nextCursor ? (
                <div className="feed-more">
                  <button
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
      <TitleReviews shikimoriId={shikimoriId} />
      <TitleComments shikimoriId={shikimoriId} />
    </>
  );
}
