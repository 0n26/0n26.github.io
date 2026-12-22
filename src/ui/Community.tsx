// Общие компоненты социальной ленты/отзывов/комментариев: аватар актора,
// скрытый спойлер, жалоба с причиной. Экраны сюда не импортируются.
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { ApiError } from '../app/api';
import { memberPath } from '../app/router';
import {
  communityErrorMessage, createReport,
  type CommunityActor, type ReportTargetType,
} from '../app/community';
import { MemberAvatar } from './MemberAvatar';

export function ActorLink({ actor, size = 40 }: { actor: CommunityActor; size?: number }) {
  const avatar = (
    <MemberAvatar
      person={{
        avatarUrl: actor.avatarUrl,
        displayName: actor.displayName,
        username: actor.username ?? actor.displayName,
      }}
      size={size}
    />
  );
  if (!actor.id) {
    return (
      <span className="community-actor">
        {avatar}
        <span className="community-actor-name">{actor.displayName}</span>
      </span>
    );
  }
  return (
    <a className="community-actor" href={memberPath(actor.id)}>
      {avatar}
      <span className="community-actor-name">{actor.displayName}</span>
    </a>
  );
}

export function ThumbIcon({ down = false }: { down?: boolean }) {
  return (
    <svg
      className={down ? 'community-thumb is-down' : 'community-thumb'}
      width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
    >
      <path d="M7 10v12" />
      <path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z" />
    </svg>
  );
}

export function HeartIcon({ filled = false }: { filled?: boolean }) {
  return (
    <svg
      width={18} height={18} viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'} stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
    >
      <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
    </svg>
  );
}

/**
 * Текст со спойлером: до клика содержимое не рендерится вовсе (не блюр —
 * скринридер и поиск по странице спойлер не получат), кнопка честно
 * предупреждает. Обычный текст рендерится как есть с переносами строк.
 */
export function SpoilerBody({ body, spoiler, label }: {
  body: string;
  spoiler: boolean;
  /** Контекст для aria-label кнопки: «отзыв участника X». */
  label: string;
}) {
  const [revealed, setRevealed] = useState(false);
  const interacted = useRef(false);
  const showRef = useRef<HTMLButtonElement>(null);
  const hideRef = useRef<HTMLButtonElement>(null);

  // Кнопка показа/скрытия заменяет друг друга: фокус следует за ней,
  // а не улетает в body.
  useEffect(() => {
    if (!interacted.current) return;
    if (revealed) hideRef.current?.focus();
    else showRef.current?.focus();
  }, [revealed]);

  if (!spoiler) return <p className="community-body">{body}</p>;
  if (!revealed) {
    return (
      <div className="community-spoiler">
        <strong>Спойлер скрыт</strong>
        <button
          ref={showRef}
          type="button"
          className="community-text-toggle"
          aria-label={`Показать спойлер: ${label}`}
          aria-expanded={false}
          onClick={() => { interacted.current = true; setRevealed(true); }}
        >
          Показать спойлер
        </button>
      </div>
    );
  }
  return (
    <div className="community-spoiler-open">
      <p className="community-body">{body}</p>
      <button
        ref={hideRef}
        type="button"
        className="community-text-toggle"
        aria-label={`Скрыть спойлер: ${label}`}
        aria-expanded={true}
        onClick={() => { interacted.current = true; setRevealed(false); }}
      >
        Скрыть спойлер
      </button>
    </div>
  );
}

/**
 * Жалоба на отзыв/комментарий: кнопка открывает форму причины прямо в
 * карточке (без оверлея — фокус не теряется), после отправки — честное
 * подтверждение вместо кнопки.
 */
export function ReportButton({ targetType, targetId, label, loginHref }: {
  targetType: ReportTargetType;
  targetId: string;
  label: string;
  loginHref?: string;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [unauthorized, setUnauthorized] = useState(false);
  const [sent, setSent] = useState(false);
  const fieldId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (open) fieldRef.current?.focus();
  }, [open]);

  const close = () => {
    setOpen(false);
    setError('');
    setUnauthorized(false);
    window.setTimeout(() => buttonRef.current?.focus(), 0);
  };

  if (sent) {
    return <span className="muted small" role="status">Жалоба отправлена модераторам.</span>;
  }
  if (!open) {
    return (
      <button
        ref={buttonRef}
        type="button"
        className="btn btn-ghost btn-small community-action-btn"
        aria-label={`Пожаловаться: ${label}`}
        aria-expanded={false}
        onClick={() => setOpen(true)}
      >
        Пожаловаться
      </button>
    );
  }

  const submit = async () => {
    const trimmed = reason.trim();
    if (!trimmed) {
      setError('Укажите причину жалобы.');
      return;
    }
    setBusy(true);
    setError('');
    setUnauthorized(false);
    try {
      await createReport(targetType, targetId, trimmed);
      setSent(true);
    } catch (e) {
      // Причина сохраняется для повторной отправки; 401 — честно про вход.
      setUnauthorized(e instanceof ApiError && e.status === 401);
      setError(e instanceof ApiError && e.status === 401
        ? 'Сессия истекла или вход не выполнен. Войдите снова, чтобы отправить жалобу.'
        : communityErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="community-report-form"
      onSubmit={(event) => { event.preventDefault(); void submit(); }}
    >
      <div className="field">
        <label className="field-label" htmlFor={fieldId}>Причина жалобы</label>
        <textarea
          ref={fieldRef}
          id={fieldId}
          className="input community-textarea"
          rows={2}
          disabled={busy}
          value={reason}
          maxLength={500}
          placeholder="Что не так с этим текстом?"
          aria-invalid={error ? true : undefined}
          onInput={(event) => setReason((event.target as HTMLTextAreaElement).value)}
        />
      </div>
      {error ? (
        <p className="error" role="alert">
          {error}{' '}
          {unauthorized && loginHref ? <a href={loginHref}>Войти снова</a> : null}
        </p>
      ) : null}
      <div className="community-form-actions">
        <button type="submit" className="btn btn-primary btn-small" disabled={busy}>
          {busy ? 'Отправляем…' : 'Отправить жалобу'}
        </button>
        <button
          type="button" className="btn btn-ghost btn-small" disabled={busy}
          onClick={close}
        >
          Отмена
        </button>
      </div>
    </form>
  );
}

/** Подтверждение удаления в две ступени без оверлея: кнопка → «Точно удалить?». */
export function ConfirmDeleteButton({ label, busyLabel = 'Удаляем…', onConfirm }: {
  label: string;
  busyLabel?: string;
  onConfirm: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const buttonRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);

  if (!confirming) {
    return (
      <button
        ref={buttonRef}
        type="button"
        className="btn btn-ghost btn-small community-action-btn btn-danger"
        aria-label={label}
        aria-expanded={false}
        onClick={() => setConfirming(true)}
      >
        Удалить
      </button>
    );
  }
  return (
    <span className="community-confirm">
      <span className="small">Точно удалить?</span>
      <button
        ref={confirmRef}
        type="button"
        className="btn btn-ghost btn-small btn-danger"
        disabled={busy}
        aria-label={`${label} — подтвердить`}
        onClick={() => {
          setBusy(true);
          setError('');
          onConfirm().catch((e) => {
            setError(e instanceof ApiError && e.status === 401
              ? 'Сессия истекла или вход не выполнен. Войдите снова.'
              : communityErrorMessage(e));
            setBusy(false);
          });
        }}
      >
        {busy ? busyLabel : 'Да, удалить'}
      </button>
      <button
        type="button" className="btn btn-ghost btn-small" disabled={busy}
        onClick={() => {
          setConfirming(false);
          window.setTimeout(() => buttonRef.current?.focus(), 0);
        }}
      >
        Отмена
      </button>
      {error ? <span className="error" role="alert">{error}</span> : null}
    </span>
  );
}

export function CommunitySkeleton({ rows = 3, label }: { rows?: number; label: string }) {
  return (
    <div aria-busy="true" data-testid="community-skeleton">
      <p className="muted" role="status">{label}</p>
      <div aria-hidden="true">
        {Array.from({ length: rows }, (_, i) => (
          <div className="community-skeleton-row" key={i}>
            <span className="community-skeleton-avatar" />
            <span className="community-skeleton-lines">
              <span className="skeleton-line" />
              <span className="skeleton-line short" />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function CommunityError({ error, message, onRetry, children }: {
  error: unknown;
  message?: string;
  onRetry: () => void;
  children?: ComponentChildren;
}) {
  const status = error instanceof ApiError ? error.status : 0;
  if (status === 401 || status === 403) {
    return (
      <div className="empty-state" role="alert"
        data-testid={status === 401 ? 'community-error-unauthorized' : 'community-error-forbidden'}>
        <strong>{status === 401 ? 'Сессия закончилась.' : 'Раздел недоступен вашей роли.'}</strong>
        <span>{status === 401
          ? 'Войдите снова, чтобы продолжить.'
          : 'Повтор не поможет: доступ определяет роль участника.'}</span>
        {children}
        <a className="btn btn-primary btn-small"
          href={status === 401 ? '/login?returnTo=%2Fadmin%2Freports' : '/'}>
          {status === 401 ? 'Войти' : 'В каталог'}
        </a>
      </div>
    );
  }
  return (
    <div className="empty-state" role="alert" data-testid="community-error">
      <strong>Не удалось загрузить.</strong>
      <span>{message ?? communityErrorMessage(error)}</span>
      {children}
      <button type="button" className="btn btn-primary btn-small" onClick={onRetry}>
        Повторить
      </button>
    </div>
  );
}
