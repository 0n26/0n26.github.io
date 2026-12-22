// Отзывы (в стиле Steam: рекомендую/не рекомендую, полезность), отдельная
// ветка ответов к каждому отзыву и комментарии тайтла с ответами на
// странице тайтла. Грузится ленивым чанком, в главный бандл не входит.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ApiError, SESSION_EVENT, SESSION_KEY, getSession } from '../app/api';
import { adjustReviewSummary, canModerateCommunity, communityErrorMessage, createComment, createReview, createReviewReply, deleteComment, deleteReview, deleteReviewReply, fetchComments, fetchReviewReplies, fetchReviews, formatFullDate, formatRelativeTime, markReplyParentDeleted, mergeMessagePage, mergeReviewPage, orderCommentThreads, reviewEmptyState, reviewMatchesFilter, reviewSummaryLabel, toggleReviewHelpful, updateComment, updateReview, updateReviewReply, type CommentInput, type ReplyTo, type Review, type ReviewFilter, type ReviewInput, type ReviewReply, type ReviewSort, type ReviewSummary, type ReviewsData, type TitleComment } from '../app/community';
import {
  applyCommunitySummaryUpdate, COMMUNITY_SUMMARY_EVENT, fetchCommunitySummary,
  parseCommunitySummaryUpdate, publishCommentsSummary, publishReviewSummary,
  type CommunitySummaryUpdate, type TitleCommunitySummary,
} from '../app/community-summary';
import {
  clearCommunityDraft, communityDraftKey, readCommunityDraft, saveCommunityDraft,
} from '../app/community-drafts';
import {
  ActorLink, CommunityError, CommunitySkeleton, ConfirmDeleteButton,
  ReportButton, SpoilerBody, ThumbIcon,
} from './Community';

function currentUser() {
  return getSession()?.user ?? null;
}

/**
 * Открытая форма создания не переживает выход или смену аккаунта в
 * соседней вкладке (storage) и в своей (SESSION_EVENT): текст владельца
 * сбрасывается до того, как гость или другой участник его увидит или
 * допишет под своим именем. Обновление профиля того же участника форму
 * не трогает. Формы правки ключа черновика не имеют и сюда не попадают.
 */
function useDraftOwnerGuard(draftKey: string | undefined, reset: () => void): void {
  const ownerRef = useRef(currentUser()?.id ?? null);
  const resetRef = useRef(reset);
  resetRef.current = reset;
  useEffect(() => {
    if (!draftKey) return undefined;
    const check = () => {
      const owner = currentUser()?.id ?? null;
      if (owner === ownerRef.current) return;
      ownerRef.current = owner;
      resetRef.current();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === SESSION_KEY || event.key === null) check();
    };
    window.addEventListener(SESSION_EVENT, check);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(SESSION_EVENT, check);
      window.removeEventListener('storage', onStorage);
    };
  }, [draftKey]);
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

// --- сообщения обсуждения: комментарии тайтла и ответы к отзыву ---
// Один визуальный уровень вложенности: ответ сдвигается один раз и несёт
// плашку адресата, ответ на ответ ссылается на исходное сообщение и
// глубже не уезжает ни на desktop, ни на mobile.

interface MessageLike {
  id: string;
  author: Review['author'];
  body: string;
  spoiler: boolean;
  replyToId: string | null;
  replyTo: ReplyTo | null;
  createdAt: string | null;
  updatedAt: string | null;
  mine: boolean;
}

/** Подтверждение отмены непустой формы в две ступени без оверлея, как удаление. */
function CancelConfirm({ question, confirmLabel, backLabel, onConfirm, onBack }: {
  question: string;
  confirmLabel: string;
  backLabel: string;
  onConfirm: () => void;
  onBack: () => void;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { confirmRef.current?.focus(); }, []);
  return (
    <span className="community-confirm" role="group" aria-label={question}>
      <span className="small">{question}</span>
      <button
        ref={confirmRef}
        type="button"
        className="btn btn-ghost btn-small btn-danger"
        onClick={onConfirm}
      >
        {confirmLabel}
      </button>
      <button type="button" className="btn btn-ghost btn-small" onClick={onBack}>
        {backLabel}
      </button>
    </span>
  );
}

function MessageForm({ title, label, placeholder, spoilerLabel, submitLabel, initialBody, initialSpoiler, draftKey, loginHref, onSubmit, onCancel }: {
  title: string;
  label: string;
  placeholder: string;
  spoilerLabel: string;
  submitLabel: string;
  initialBody: string;
  initialSpoiler: boolean;
  /**
   * Ключ черновика формы создания: текст и спойлер переживают уход со
   * страницы. У редактирования ключа нет, черновик правку не перекрывает.
   */
  draftKey?: string;
  loginHref: string;
  onSubmit: (input: CommentInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [restored] = useState(() => (draftKey ? readCommunityDraft(draftKey) : null));
  const [body, setBody] = useState(restored?.body ?? initialBody);
  const [spoiler, setSpoiler] = useState(restored?.spoiler ?? initialSpoiler);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [unauthorized, setUnauthorized] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const bodyId = useId();
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  // Черновик пишется по мере ввода; скрытие формы и уход со страницы
  // его не трогают, успешная отправка и подтвержденная отмена чистят.
  useEffect(() => {
    if (draftKey) saveCommunityDraft(draftKey, { body, spoiler });
  }, [draftKey, body, spoiler]);

  useDraftOwnerGuard(draftKey, () => {
    setBody(''); setSpoiler(false); setError(''); setUnauthorized(false);
    setConfirmingCancel(false);
    if (draftKey) clearCommunityDraft(draftKey);
  });

  const dirty = draftKey
    ? body.trim() !== '' || spoiler
    : body !== initialBody || spoiler !== initialSpoiler;
  const doCancel = () => {
    if (draftKey) clearCommunityDraft(draftKey);
    onCancel();
  };
  const requestCancel = () => {
    if (dirty) setConfirmingCancel(true);
    else doCancel();
  };

  // Форма появляется только по кнопке: фокус сразу в текст.
  useLayoutEffect(() => {
    bodyRef.current?.focus();
  }, []);

  const submit = async () => {
    if (!body.trim()) {
      setError('Напишите текст сообщения.');
      setUnauthorized(false);
      bodyRef.current?.focus();
      return;
    }
    setBusy(true);
    setError('');
    setUnauthorized(false);
    try {
      await onSubmit({ body: body.trim(), spoiler });
      if (draftKey) clearCommunityDraft(draftKey);
    } catch (e) {
      // Ошибка отправки форму не сбрасывает: текст и спойлер на месте.
      setError(reviewErrorMessage(e));
      setUnauthorized(e instanceof ApiError && e.status === 401);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="community-form message-form"
      onSubmit={(event) => { event.preventDefault(); void submit(); }}
    >
      <h3 className="community-form-title">{title}</h3>
      <div className="field">
        <label className="field-label" htmlFor={bodyId}>{label}</label>
        <textarea
          ref={bodyRef}
          id={bodyId}
          className="input community-textarea"
          rows={3}
          value={body}
          maxLength={2000}
          disabled={busy}
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
          onInput={(event) => setBody((event.target as HTMLTextAreaElement).value)}
        />
      </div>
      <label className="settings-check community-spoiler-check">
        <input
          type="checkbox" checked={spoiler} disabled={busy}
          onChange={(event) => setSpoiler((event.target as HTMLInputElement).checked)}
        />
        <span>{spoilerLabel}</span>
      </label>
      {error ? (
        <p className="error" role="alert">
          {error}{' '}
          {unauthorized ? <a href={loginHref}>Войти снова</a> : null}
        </p>
      ) : null}
      <div className="community-form-actions">
        {confirmingCancel ? (
          <CancelConfirm
            question={draftKey ? 'Удалить черновик?' : 'Закрыть без сохранения изменений?'}
            confirmLabel={draftKey ? 'Да, удалить' : 'Да, закрыть'}
            backLabel={draftKey ? 'Оставить текст' : 'Продолжить редактирование'}
            onConfirm={doCancel}
            onBack={() => {
              setConfirmingCancel(false);
              window.setTimeout(() => cancelRef.current?.focus(), 0);
            }}
          />
        ) : (
          <>
            <button type="submit" className="btn btn-primary btn-small" disabled={busy}>
              {busy ? 'Отправляем…' : submitLabel}
            </button>
            <button
              ref={cancelRef}
              type="button" className="btn btn-ghost btn-small" disabled={busy}
              onClick={requestCancel}
            >
              Отмена
            </button>
          </>
        )}
      </div>
    </form>
  );
}

function ReplyChip({ replyTo }: { replyTo: ReplyTo }) {
  return (
    <span
      className={`message-reply-to${replyTo.deleted ? ' is-deleted' : ''}`}
      data-testid="message-reply-to"
    >
      в ответ @{replyTo.author.displayName}
      {replyTo.deleted ? ' · сообщение удалено' : ''}
    </span>
  );
}

function MessageRow<T extends MessageLike>({ message, kind, loginHref, replyDraftKey, onReply, onChanged, onDeleted }: {
  message: T;
  /** Контекст: комментарий тайтла или ответ к отзыву (жалобы/подписи). */
  kind: 'comment' | 'review_reply';
  loginHref: string;
  /** Черновик ответа именно на это сообщение. */
  replyDraftKey: string;
  /** Создание ответа на это сообщение; форма — inline под строкой. */
  onReply: (parent: T, input: CommentInput) => Promise<void>;
  onChanged: (message: T) => void;
  onDeleted: (id: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);
  const replyButtonRef = useRef<HTMLButtonElement>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const mine = isMine(message.author.id, message.mine);
  const moderator = canModerateCommunity(currentUser()?.role);
  const noun = kind === 'comment' ? 'комментарий' : 'ответ к отзыву';
  const edited = Boolean(
    message.createdAt && message.updatedAt
    && new Date(message.updatedAt).getTime() - new Date(message.createdAt).getTime() > 60_000,
  );

  const closeReply = () => {
    setReplyOpen(false);
    window.setTimeout(() => replyButtonRef.current?.focus(), 0);
  };
  const closeEditor = () => {
    setEditing(false);
    window.setTimeout(() => editButtonRef.current?.focus(), 0);
  };
  const remove = async () => {
    if (kind === 'comment') await deleteComment(message.id);
    else await deleteReviewReply(message.id);
    onDeleted(message.id);
  };

  return (
    <li
      className={`message-row${message.replyToId ? ' is-reply' : ''}${mine ? ' is-mine' : ''}`}
      data-testid={kind === 'comment' ? 'comment-row' : 'review-reply-row'}
      data-message-id={message.id}
      tabIndex={-1}
    >
      <div className="message-head">
        <ActorLink actor={message.author} size={36} />
        {message.replyTo ? <ReplyChip replyTo={message.replyTo} /> : null}
        <TimeLabel value={message.createdAt} />
        {edited ? <span className="muted small">изменено</span> : null}
      </div>
      {editing ? (
        <MessageForm
          title={`Редактировать ${noun}`}
          label={kind === 'comment' ? 'Ваш комментарий' : 'Ваш ответ'}
          placeholder="Текст сообщения…"
          spoilerLabel={kind === 'comment'
            ? 'В комментарии есть спойлеры'
            : 'В ответе есть спойлеры'}
          submitLabel="Сохранить"
          initialBody={message.body}
          initialSpoiler={message.spoiler}
          loginHref={loginHref}
          onCancel={closeEditor}
          onSubmit={async (input) => {
            const updated = kind === 'comment'
              ? await updateComment(message.id, input)
              : await updateReviewReply(message.id, input);
            onChanged((updated ?? { ...message, ...input }) as T);
            closeEditor();
          }}
        />
      ) : (
        <>
          <SpoilerBody
            body={message.body}
            spoiler={message.spoiler}
            label={`${noun} участника ${message.author.displayName}`}
          />
          <div className="message-actions">
            <button
              ref={replyButtonRef}
              type="button"
              className="message-action"
              aria-expanded={replyOpen}
              aria-label={`Ответить участнику ${message.author.displayName}`}
              onClick={() => (replyOpen ? closeReply() : setReplyOpen(true))}
            >
              Ответить
            </button>
            {mine ? (
              <>
                <button
                  ref={editButtonRef}
                  type="button" className="message-action"
                  aria-label={`Редактировать свой ${noun}`}
                  onClick={() => setEditing(true)}
                >
                  Редактировать
                </button>
                <ConfirmDeleteButton
                  label={`Удалить свой ${noun}`}
                  onConfirm={remove}
                />
              </>
            ) : (
              <>
                <ReportButton
                  targetType={kind} targetId={message.id}
                  label={`${noun} участника ${message.author.displayName}`}
                  loginHref={loginHref}
                />
                {moderator ? (
                  <ConfirmDeleteButton
                    label={`Удалить ${noun} участника ${message.author.displayName} как модератор`}
                    onConfirm={remove}
                  />
                ) : null}
              </>
            )}
          </div>
          {replyOpen ? (
            <MessageForm
              title={`Ответ участнику ${message.author.displayName}`}
              label="Ваш ответ"
              placeholder="Написать ответ…"
              spoilerLabel="В ответе есть спойлеры"
              submitLabel="Отправить ответ"
              initialBody=""
              initialSpoiler={false}
              draftKey={replyDraftKey}
              loginHref={loginHref}
              onCancel={closeReply}
              onSubmit={async (input) => {
                await onReply(message, { ...input, replyToId: message.id });
                closeReply();
              }}
            />
          ) : null}
        </>
      )}
    </li>
  );
}

/**
 * Отдельная ветка ответов к отзыву внутри его карточки: заголовок с
 * контекстом, цитата отзыва, список по хронологии, компактная форма.
 * В комментарии тайтла и их счётчик ветка не попадает.
 */
function ReviewThread({ shikimoriId, review, loginHref, onCountDelta, onClose }: {
  shikimoriId: number;
  review: Review;
  loginHref: string;
  onCountDelta: (delta: number) => void;
  onClose: () => void;
}) {
  const [items, setItems] = useState<ReviewReply[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [status, setStatus] = useState('');
  const requestSeq = useRef(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const composerRef = useRef<HTMLButtonElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);

  const load = async () => {
    const seq = ++requestSeq.current;
    setLoadError(null);
    try {
      const page = await fetchReviewReplies(shikimoriId, review.id, {
        sort: 'old', limit: 20,
      });
      if (seq !== requestSeq.current) return;
      setItems(page.items);
      setNextCursor(page.nextCursor);
    } catch (e) {
      if (seq === requestSeq.current) setLoadError(e);
    }
  };

  useEffect(() => {
    void load();
    // Ветка монтируется по открытию и пересоздаётся с карточкой отзыва.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shikimoriId, review.id]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    const seq = ++requestSeq.current;
    const scrollY = window.scrollY;
    setLoadingMore(true);
    setMoreError('');
    try {
      const page = await fetchReviewReplies(shikimoriId, review.id, {
        sort: 'old', cursor: nextCursor, limit: 20,
      });
      if (seq !== requestSeq.current) return;
      const existing = items ?? [];
      const known = new Set(existing.map((item) => item.id));
      const firstNew = page.items.find((item) => !known.has(item.id));
      const merged = orderCommentThreads(mergeMessagePage(existing, page.items));
      setItems(merged);
      setNextCursor(page.nextCursor);
      const added = merged.length - existing.length;
      setStatus(added > 0
        ? `Загружено ещё ответов: ${added}.`
        : 'Новых ответов на следующей странице не оказалось.');
      window.setTimeout(() => {
        window.scrollTo(0, scrollY);
        if (firstNew) {
          threadRef.current?.querySelector<HTMLElement>(
            `[data-message-id="${CSS.escape(firstNew.id)}"]`,
          )?.focus({ preventScroll: true });
        } else if (page.nextCursor) {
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

  const addCreated = (created: ReviewReply | null) => {
    onCountDelta(1);
    if (created && !nextCursor) {
      setItems((prev) => mergeMessagePage(prev ?? [], [created]));
      setStatus('Ответ опубликован.');
      window.setTimeout(() => {
        threadRef.current?.querySelector<HTMLElement>(
          `[data-message-id="${CSS.escape(created.id)}"]`,
        )?.focus({ preventScroll: true });
      }, 0);
    } else if (created) {
      // Хронология: новый ответ — в конце ветки, а хвост ещё не загружен.
      // Не вставляем его посреди списка и не дублируем при подгрузке.
      setStatus('Ответ опубликован в конце ветки — он появится после загрузки остальных ответов.');
    } else {
      setStatus('Ответ опубликован. Обновляем ветку…');
      void load();
    }
  };

  const closeForm = () => {
    setFormOpen(false);
    window.setTimeout(() => composerRef.current?.focus(), 0);
  };

  const quote = review.spoiler
    ? 'Отзыв со спойлером — его текст скрыт в карточке выше.'
    : review.body.length > 240
      ? `${review.body.slice(0, 240).trimEnd()}…`
      : review.body;

  return (
    <div
      ref={threadRef}
      className="review-thread"
      data-testid="review-thread"
      data-review-id={review.id}
    >
      <div className="review-thread-head">
        <h3 ref={headingRef} tabIndex={-1} className="review-thread-title">
          Ответы к отзыву участника {review.author.displayName}
        </h3>
        <button
          type="button" className="btn btn-ghost btn-small"
          onClick={onClose}
        >
          Закрыть
        </button>
      </div>
      <blockquote className="review-thread-quote">
        <span className="review-thread-quote-author">
          {review.author.displayName} · {review.recommended ? 'рекомендует' : 'не рекомендует'}
        </span>
        <span>{quote}</span>
      </blockquote>
      <p className="sr-only" role="status">{status}</p>
      {loadError && !items ? (
        <div className="review-inline-error" role="alert">
          <span>Ответы к отзыву не загрузились: {reviewErrorMessage(loadError)}</span>
          <button
            type="button" className="btn btn-ghost btn-small"
            onClick={() => void load()}
          >
            Повторить
          </button>
          {loadError instanceof ApiError && loadError.status === 401 ? (
            <a className="btn btn-ghost btn-small" href={loginHref}>Войти снова</a>
          ) : null}
        </div>
      ) : !items ? (
        <p className="muted small" role="status">Загружаем ответы…</p>
      ) : (
        <>
          {items.length === 0 ? (
            <p className="message-empty" role="status">
              <strong>Ответов пока нет</strong>
              <span>Ваш может стать первым в этой ветке.</span>
            </p>
          ) : (
            <ul className="message-list">
              {items.map((reply) => (
                <MessageRow
                  key={reply.id}
                  message={reply}
                  kind="review_reply"
                  loginHref={loginHref}
                  replyDraftKey={communityDraftKey(
                    shikimoriId, 'review-reply', review.id, reply.id,
                  )}
                  onReply={async (_parent, input) => {
                    addCreated(await createReviewReply(shikimoriId, review.id, input));
                  }}
                  onChanged={(updated) => setItems((prev) => (
                    (prev ?? []).map((item) => (item.id === updated.id ? updated : item))
                  ))}
                  onDeleted={(id) => {
                    onCountDelta(-1);
                    setItems((prev) => markReplyParentDeleted(
                      (prev ?? []).filter((item) => item.id !== id), id,
                    ));
                    setStatus('Ответ удалён.');
                    window.setTimeout(() => headingRef.current?.focus(), 0);
                  }}
                />
              ))}
            </ul>
          )}
          {moreError ? (
            <p className="error" role="alert">
              {moreError}{' '}
              <button
                type="button" className="message-action"
                onClick={() => void loadMore()}
              >
                Повторить
              </button>
            </p>
          ) : null}
          {nextCursor ? (
            <div className="message-more">
              <button
                ref={moreButtonRef}
                type="button" className="btn btn-ghost btn-small"
                disabled={loadingMore}
                data-testid="review-replies-more"
                onClick={() => void loadMore()}
              >
                {loadingMore ? 'Загружаем…' : 'Показать ещё ответы'}
              </button>
            </div>
          ) : null}
          {formOpen ? (
            <MessageForm
              title="Ответ в этой ветке"
              label="Ваш ответ к отзыву"
              placeholder="Ответить на отзыв…"
              spoilerLabel="В ответе есть спойлеры"
              submitLabel="Отправить ответ"
              initialBody=""
              initialSpoiler={false}
              draftKey={communityDraftKey(shikimoriId, 'review-reply', review.id)}
              loginHref={loginHref}
              onCancel={closeForm}
              onSubmit={async (input) => {
                addCreated(await createReviewReply(shikimoriId, review.id, input));
                setFormOpen(false);
              }}
            />
          ) : (
            <button
              ref={composerRef}
              type="button"
              className="message-composer"
              aria-expanded={false}
              onClick={() => setFormOpen(true)}
            >
              Ответить в этой ветке…
            </button>
          )}
        </>
      )}
    </div>
  );
}

// --- отзывы ---

function reviewErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 401) {
    return 'Сессия истекла или вход не выполнен. Войдите снова, чтобы продолжить.';
  }
  return communityErrorMessage(error);
}

function ReviewForm({ initial, submitLabel, autoFocusTarget, draftKey, loginHref, onSubmit, onCancel }: {
  initial: { recommended: boolean | null; body: string; spoiler: boolean };
  submitLabel: string;
  autoFocusTarget: 'choice' | 'body';
  /** Черновик нового отзыва; у редактирования ключа нет. */
  draftKey?: string;
  loginHref: string;
  onSubmit: (input: ReviewInput) => Promise<void>;
  onCancel?: () => void;
}) {
  const [restored] = useState(() => (draftKey ? readCommunityDraft(draftKey) : null));
  const [recommended, setRecommended] = useState<boolean | null>(
    restored?.recommended ?? initial.recommended,
  );
  const [body, setBody] = useState(restored?.body ?? initial.body);
  const [spoiler, setSpoiler] = useState(restored?.spoiler ?? initial.spoiler);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [unauthorized, setUnauthorized] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const bodyId = useId();
  const groupName = useId();
  const firstChoiceRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (draftKey) saveCommunityDraft(draftKey, { body, spoiler, recommended });
  }, [draftKey, body, spoiler, recommended]);

  useDraftOwnerGuard(draftKey, () => {
    setBody(''); setSpoiler(false); setRecommended(null); setError('');
    setUnauthorized(false); setConfirmingCancel(false);
    if (draftKey) clearCommunityDraft(draftKey);
  });

  const dirty = draftKey
    ? body.trim() !== '' || spoiler || recommended !== null
    : body !== initial.body || spoiler !== initial.spoiler
      || recommended !== initial.recommended;
  const doCancel = () => {
    if (draftKey) clearCommunityDraft(draftKey);
    onCancel?.();
  };
  const requestCancel = () => {
    if (dirty) setConfirmingCancel(true);
    else doCancel();
  };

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
      if (draftKey) clearCommunityDraft(draftKey);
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
        {confirmingCancel && onCancel ? (
          <CancelConfirm
            question={draftKey ? 'Удалить черновик отзыва?' : 'Закрыть без сохранения изменений?'}
            confirmLabel={draftKey ? 'Да, удалить' : 'Да, закрыть'}
            backLabel={draftKey ? 'Оставить текст' : 'Продолжить редактирование'}
            onConfirm={doCancel}
            onBack={() => {
              setConfirmingCancel(false);
              window.setTimeout(() => cancelRef.current?.focus(), 0);
            }}
          />
        ) : (
          <>
            <button type="submit" className="btn btn-primary btn-small" disabled={busy}>
              {busy ? 'Сохраняем…' : submitLabel}
            </button>
            {onCancel ? (
              <button
                ref={cancelRef}
                type="button" className="btn btn-ghost btn-small" disabled={busy}
                onClick={requestCancel}
              >
                Отмена
              </button>
            ) : null}
          </>
        )}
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

function ReviewCard({ shikimoriId, review, pinned, loginHref, onHelpful, onChanged, onDeleted, onRepliesCountDelta }: {
  shikimoriId: number;
  review: Review;
  pinned: boolean;
  loginHref: string;
  onHelpful: (review: Review) => void;
  onChanged: (review: Review) => void;
  onDeleted: (id: string) => void;
  onRepliesCountDelta: (reviewId: string, delta: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [repliesOpen, setRepliesOpen] = useState(false);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const repliesButtonRef = useRef<HTMLButtonElement>(null);
  const threadId = useId();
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
        <button
          ref={repliesButtonRef}
          type="button"
          className="btn btn-ghost btn-small community-action-btn review-replies-toggle"
          aria-expanded={repliesOpen}
          aria-controls={threadId}
          aria-label={`Ответы к отзыву участника ${review.author.displayName}: ${review.repliesCount}`}
          data-testid="review-replies-toggle"
          data-review-id={review.id}
          onClick={() => setRepliesOpen((open) => !open)}
        >
          Ответы к отзыву · {review.repliesCount}
        </button>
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
                loginHref={loginHref}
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
      {repliesOpen ? (
        <div id={threadId}>
          <ReviewThread
            shikimoriId={shikimoriId}
            review={review}
            loginHref={loginHref}
            onCountDelta={(delta) => onRepliesCountDelta(review.id, delta)}
            onClose={() => {
              setRepliesOpen(false);
              window.setTimeout(() => repliesButtonRef.current?.focus(), 0);
            }}
          />
        </div>
      ) : null}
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

  const onRepliesCountDelta = (reviewId: string, delta: number) => {
    const patch = (item: Review) => (item.id === reviewId
      ? { ...item, repliesCount: Math.max(0, item.repliesCount + delta) }
      : item);
    setItems((prev) => (prev ?? []).map(patch));
    setMyReview((prev) => (prev ? patch(prev) : prev));
  };

  const renderCard = (review: Review, isPinned: boolean) => (
    <ReviewCard
      key={review.id}
      shikimoriId={shikimoriId}
      review={review}
      pinned={isPinned}
      loginHref={loginHref}
      onHelpful={onHelpful}
      onChanged={onChanged}
      onDeleted={onDeleted}
      onRepliesCountDelta={onRepliesCountDelta}
    />
  );

  return (
    <section
      ref={sectionRef}
      id="reviews"
      tabIndex={-1}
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
            draftKey={communityDraftKey(shikimoriId, 'review')}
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

// --- комментарии тайтла ---
// Строки легче карточек отзывов: разделители вместо рамок, форма скрыта
// до кнопки, список — ветками: новые корни сверху, ответы под
// родителем по времени; подгрузка курсором без дублей.

export function TitleComments({ shikimoriId }: { shikimoriId: number }) {
  const [items, setItems] = useState<TitleComment[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [status, setStatus] = useState('');
  const requestSeq = useRef(0);
  const sectionRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const headerActionRef = useRef<HTMLButtonElement>(null);
  const emptyActionRef = useRef<HTMLButtonElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const loginHref = `/login?returnTo=${encodeURIComponent(`/anime/${shikimoriId}`)}`;

  const load = async () => {
    const seq = ++requestSeq.current;
    setError(null);
    try {
      const page = await fetchComments(shikimoriId, null, 20);
      if (seq !== requestSeq.current) return;
      setItems(orderCommentThreads(page.items));
      setNextCursor(page.nextCursor);
    } catch (e) {
      if (seq === requestSeq.current) setError(e);
    }
  };

  useEffect(() => {
    void load();
    // Счётчик заголовка — авторитетный из community-summary (только
    // комментарии тайтла); ошибка счётчика список не блокирует.
    let cancelled = false;
    fetchCommunitySummary(shikimoriId)
      .then((summary) => {
        if (!cancelled && summary.titleId === shikimoriId) {
          setTotal(summary.comments.total);
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
    // Компонент пересоздаётся по ключу тайтла в TitleCommunity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shikimoriId]);

  // Быстрый счётчик под шапкой обновляется сразу после создания/удаления.
  // Если авторитетный total ещё не известен — перечитываем summary.
  const bumpTotal = (delta: number) => {
    if (total !== null) {
      const next = Math.max(0, total + delta);
      setTotal(next);
      publishCommentsSummary(shikimoriId, next);
      return;
    }
    fetchCommunitySummary(shikimoriId)
      .then((summary) => {
        if (summary.titleId !== shikimoriId) return;
        setTotal(summary.comments.total);
        publishCommentsSummary(shikimoriId, summary.comments.total);
      })
      .catch(() => {});
  };

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    const seq = ++requestSeq.current;
    const scrollY = window.scrollY;
    setLoadingMore(true);
    setMoreError('');
    try {
      const page = await fetchComments(shikimoriId, nextCursor, 20);
      if (seq !== requestSeq.current) return;
      const existing = items ?? [];
      const known = new Set(existing.map((item) => item.id));
      const firstNew = page.items.find((item) => !known.has(item.id));
      const merged = orderCommentThreads(mergeMessagePage(existing, page.items));
      setItems(merged);
      setNextCursor(page.nextCursor);
      const added = merged.length - existing.length;
      setStatus(added > 0
        ? `Загружено ещё комментариев: ${added}.`
        : 'Новых комментариев на следующей странице не оказалось.');
      window.setTimeout(() => {
        window.scrollTo(0, scrollY);
        if (firstNew) {
          sectionRef.current?.querySelector<HTMLElement>(
            `[data-message-id="${CSS.escape(firstNew.id)}"]`,
          )?.focus({ preventScroll: true });
        } else if (page.nextCursor) {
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

  const addCreated = (created: TitleComment | null) => {
    bumpTotal(1);
    if (created) {
      // Новые корни сверху, ответ вставляется в свою ветку под
      // родителя, а не наверх списка.
      setItems((prev) => orderCommentThreads(
        mergeMessagePage([created], prev ?? []),
      ));
      setStatus(created.replyToId ? 'Ответ опубликован.' : 'Комментарий опубликован.');
      window.setTimeout(() => {
        sectionRef.current?.querySelector<HTMLElement>(
          `[data-message-id="${CSS.escape(created.id)}"]`,
        )?.focus({ preventScroll: true });
      }, 0);
    } else {
      setStatus('Комментарий опубликован. Обновляем список…');
      void load();
    }
  };

  const closeForm = () => {
    setFormOpen(false);
    window.setTimeout(() => {
      if (total === 0 || (items !== null && items.length === 0 && !nextCursor)) {
        emptyActionRef.current?.focus();
      } else {
        headerActionRef.current?.focus();
      }
    }, 0);
  };

  const empty = items !== null && items.length === 0 && !nextCursor;
  const headingCount = total !== null
    ? reviewCountFormat.format(total)
    : items !== null
      ? `${reviewCountFormat.format(items.length)}${nextCursor ? '+' : ''}`
      : null;

  return (
    <section
      ref={sectionRef}
      id="comments"
      tabIndex={-1}
      aria-labelledby="comments-title"
      aria-busy={items === null && !error}
      className="title-section title-anchor"
      data-testid="title-comments"
    >
      <div className="review-section-head">
        <h2
          id="comments-title" ref={headingRef} tabIndex={-1}
          className="section-title review-section-title"
        >
          Комментарии{headingCount !== null ? ` · ${headingCount}` : ''}
        </h2>
        {empty && !formOpen ? null : (
          <button
            ref={headerActionRef}
            type="button"
            className="btn btn-primary btn-small review-header-action"
            aria-expanded={formOpen}
            aria-controls="comment-create-form"
            disabled={items === null && !formOpen}
            onClick={() => (formOpen ? closeForm() : setFormOpen(true))}
          >
            {formOpen ? 'Скрыть форму' : 'Написать комментарий'}
          </button>
        )}
      </div>
      <p className="sr-only" role="status">{status}</p>

      {formOpen ? (
        <div id="comment-create-form" className="message-create-card">
          <MessageForm
            title="Комментарий к тайтлу"
            label="Ваш комментарий"
            placeholder="Обсудить серии, озвучку, финал…"
            spoilerLabel="В комментарии есть спойлеры"
            submitLabel="Отправить комментарий"
            initialBody=""
            initialSpoiler={false}
            draftKey={communityDraftKey(shikimoriId, 'comment')}
            loginHref={loginHref}
            onCancel={closeForm}
            onSubmit={async (input) => {
              addCreated(await createComment(shikimoriId, input));
              setFormOpen(false);
            }}
          />
        </div>
      ) : null}

      {error && !items ? (
        <CommunityError
          error={error}
          message={reviewErrorMessage(error)}
          onRetry={() => void load()}
        >
          {error instanceof ApiError && error.status === 401 ? (
            <a className="btn btn-ghost btn-small" href={loginHref}>Войти снова</a>
          ) : null}
        </CommunityError>
      ) : !items ? (
        <CommunitySkeleton label="Загружаем комментарии…" rows={2} />
      ) : (
        <>
          {error ? (
            <div className="review-inline-error" role="alert">
              <span>Список комментариев не обновился: {reviewErrorMessage(error)}</span>
              <button
                type="button" className="btn btn-ghost btn-small"
                onClick={() => void load()}
              >
                Повторить
              </button>
              {error instanceof ApiError && error.status === 401 ? (
                <a className="btn btn-ghost btn-small" href={loginHref}>Войти снова</a>
              ) : null}
            </div>
          ) : null}
          {empty ? (
            formOpen ? null : (
              <div className="review-empty" role="status" data-testid="comments-empty">
                <strong>Комментариев пока нет</strong>
                <span>Начните обсуждение кнопкой ниже.</span>
                <button
                  ref={emptyActionRef}
                  type="button"
                  className="btn btn-primary btn-small"
                  aria-expanded={formOpen}
                  aria-controls="comment-create-form"
                  onClick={() => setFormOpen(true)}
                >
                  Написать комментарий
                </button>
              </div>
            )
          ) : (
            <>
              <ul className="message-list comment-list">
                {items.map((comment) => (
                  <MessageRow
                    key={comment.id}
                    message={comment}
                    kind="comment"
                    loginHref={loginHref}
                    replyDraftKey={communityDraftKey(shikimoriId, 'comment', comment.id)}
                    onReply={async (_parent, input) => {
                      addCreated(await createComment(shikimoriId, input));
                    }}
                    onChanged={(updated) => setItems((prev) => (
                      (prev ?? []).map((item) => (item.id === updated.id ? updated : item))
                    ))}
                    onDeleted={(id) => {
                      bumpTotal(-1);
                      setItems((prev) => markReplyParentDeleted(
                        (prev ?? []).filter((item) => item.id !== id), id,
                      ));
                      setStatus('Комментарий удалён.');
                      window.setTimeout(() => headingRef.current?.focus(), 0);
                    }}
                  />
                ))}
              </ul>
              {moreError ? (
                <p className="error" role="alert">
                  {moreError}{' '}
                  <button
                    type="button" className="message-action"
                    onClick={() => void loadMore()}
                  >
                    Повторить
                  </button>
                </p>
              ) : null}
              {nextCursor ? (
                <div className="message-more">
                  <button
                    ref={moreButtonRef}
                    type="button" className="btn btn-ghost"
                    disabled={loadingMore}
                    data-testid="comments-more"
                    onClick={() => void loadMore()}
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
      <TitleReviews key={`reviews-${shikimoriId}`} shikimoriId={shikimoriId} />
      <TitleComments key={`comments-${shikimoriId}`} shikimoriId={shikimoriId} />
    </>
  );
}

// Быстрые переходы к отзывам/комментариям со счётчиками: живут в этом
// ленивом чанке, чтобы клиент сводки не входил в главный бандл (бюджет
// 150 KiB). Запрос счётчиков стартует после загрузки чанка и плеер не
// блокирует; пока грузятся или если запрос упал, вместо числа
// скелетон/прочерк — ложный «0» не показываем.
type SummaryState =
  | { status: 'loading' }
  | { status: 'ready'; summary: TitleCommunitySummary }
  | { status: 'error' };

const countFormat = new Intl.NumberFormat('ru-RU');

function QuickLink({
  href, label, hint, count, state,
}: {
  href: string;
  label: string;
  hint: string;
  count: number | null;
  state: SummaryState['status'];
}) {
  const ariaLabel = state === 'ready' && count !== null
    ? `${label}, всего: ${countFormat.format(count)}`
    : state === 'loading'
      ? `${label}, счётчик загружается`
      : `${label}, счётчик недоступен`;
  return (
    <a className="title-quick-link" href={href} aria-label={ariaLabel}>
      <span className="title-quick-text">
        <span className="title-quick-label">{label}</span>
        <span className="title-quick-hint">{hint}</span>
      </span>
      {state === 'loading' ? (
        <span className="title-quick-count is-skeleton" aria-hidden="true" />
      ) : (
        <span className="title-quick-count" aria-hidden="true">
          {state === 'ready' && count !== null ? countFormat.format(count) : '—'}
        </span>
      )}
    </a>
  );
}

export function TitleQuickLinks({ shikimoriId }: { shikimoriId: number }) {
  const [state, setState] = useState<SummaryState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  // Сводка, опубликованная секциями отзывов/комментариев после создания
  // или удаления: применяется сразу и не затирается ответом запроса,
  // стартовавшего раньше этого обновления. Части (отзывы/комментарии)
  // копятся раздельно: обновление одного счётчика не теряет другой.
  const latestUpdate = useRef<{ update: CommunitySummaryUpdate; at: number } | null>(null);

  useEffect(() => {
    const onUpdate = (event: Event) => {
      const update = parseCommunitySummaryUpdate(
        (event as CustomEvent<unknown>).detail,
      );
      if (!update || update.titleId !== shikimoriId) return;
      const prevLatest = latestUpdate.current;
      latestUpdate.current = {
        update: { ...prevLatest?.update, ...update },
        at: Date.now(),
      };
      setState((prev) => (prev.status === 'ready'
        ? { status: 'ready', summary: applyCommunitySummaryUpdate(prev.summary, update) }
        : prev));
    };
    window.addEventListener(COMMUNITY_SUMMARY_EVENT, onUpdate);
    return () => window.removeEventListener(COMMUNITY_SUMMARY_EVENT, onUpdate);
  }, [shikimoriId]);

  useEffect(() => {
    let cancelled = false;
    const startedAt = Date.now();
    setState((prev) => (attempt > 0 && prev.status === 'ready' ? prev : { status: 'loading' }));
    fetchCommunitySummary(shikimoriId)
      .then((summary) => {
        // Ответ прежнего тайтла после смены страницы не применяем.
        if (cancelled || summary.titleId !== shikimoriId) return;
        const latest = latestUpdate.current;
        setState({
          status: 'ready',
          summary: latest && latest.at >= startedAt
            ? applyCommunitySummaryUpdate(summary, latest.update)
            : summary,
        });
      })
      .catch(() => {
        if (!cancelled) {
          setState((prev) => (prev.status === 'ready' ? prev : { status: 'error' }));
        }
      });
    return () => { cancelled = true; };
  }, [shikimoriId, attempt]);

  const summary = state.status === 'ready' && state.summary.titleId === shikimoriId
    ? state.summary
    : null;
  const status = summary ? 'ready' : state.status === 'ready' ? 'loading' : state.status;

  return (
    <div className="title-quick-wrap">
      <nav className="title-quick" aria-label="Быстрые переходы по странице">
        <QuickLink
          href="#reviews"
          label="Отзывы"
          hint={summary && summary.reviews.total === 0 ? 'пока без отзывов' : 'оценки участников'}
          count={summary ? summary.reviews.total : null}
          state={status}
        />
        <QuickLink
          href="#comments"
          label="Комментарии"
          hint={summary && summary.comments.total === 0 ? 'пока без комментариев' : 'обсуждение тайтла'}
          count={summary ? summary.comments.total : null}
          state={status}
        />
      </nav>
      {status === 'error' ? (
        <p className="title-quick-error" role="status">
          <span>Счётчики не загрузились.</span>
          <button
            type="button"
            className="title-quick-retry"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Повторить
          </button>
        </p>
      ) : null}
      {status === 'loading' ? (
        <span className="sr-only" role="status">Загружаем счётчики отзывов и комментариев…</span>
      ) : null}
    </div>
  );
}
