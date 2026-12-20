import { useEffect, useRef, useState } from 'preact/hooks';
import { LazyScene } from '../ui/LazyScene';
import {
  friendlyError, getSession, handleDiscordCallback, handleShikimoriCallback,
  startDiscord, validateReturnTo,
} from '../app/api';
import { navigate } from '../app/router';

function queryReturnTo(): string {
  return validateReturnTo(new URLSearchParams(window.location.search).get('returnTo'));
}

function ErrorAlert({ message }: { message: string }) {
  if (!message) return null;
  return <p className="alert" role="alert" data-testid="auth-error">{message}</p>;
}

export function LoginPage() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const session = getSession();

  const login = async () => {
    setBusy(true);
    setError('');
    try {
      window.location.assign(await startDiscord(queryReturnTo()));
    } catch (e) {
      setError(friendlyError(e, 'discord'));
      setBusy(false);
    }
  };

  return (
    <main className="container page auth-page">
      <LazyScene />
      <div className="auth-card">
        <h1 className="display-title">AnHub</h1>
        <p className="muted">
          Закрытый каталог аниме для своих. Вход — через Discord, регистрация —
          только по одноразовому приглашению от участника.
        </p>
        {session ? (
          <>
            <p className="muted">Вы уже вошли как <strong>{session.user.username}</strong>.</p>
            <a className="btn btn-primary btn-wide" href="/profile">Открыть профиль</a>
          </>
        ) : (
          <button type="button" className="btn btn-primary btn-wide" data-testid="discord-login"
            disabled={busy} onClick={login}>
            {busy ? 'Переходим в Discord…' : 'Войти через Discord'}
          </button>
        )}
        <ErrorAlert message={error} />
        <p className="muted small">Нет аккаунта? <a href="/register">Регистрация по приглашению</a></p>
      </div>
    </main>
  );
}

export function RegisterPage() {
  const [code, setCode] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: Event) => {
    e.preventDefault();
    if (!code.trim()) {
      setFieldError('Введите код приглашения.');
      document.getElementById('invite-code')?.focus();
      return;
    }
    setFieldError('');
    setError('');
    setBusy(true);
    try {
      window.location.assign(await startDiscord(queryReturnTo(), code));
    } catch (err) {
      setError(friendlyError(err, 'discord'));
      setBusy(false);
    }
  };

  return (
    <main className="container page auth-page">
      <LazyScene />
      <div className="auth-card">
        <h1 className="display-title">Регистрация</h1>
        <p className="muted">
          AnHub закрыт: зарегистрироваться можно только по одноразовому
          приглашению. Введите код и продолжите через Discord — аккаунт
          создастся после подтверждения в Discord.
        </p>
        <form onSubmit={submit} noValidate>
          <div className="field">
            <label className="field-label" htmlFor="invite-code">Код приглашения</label>
            <input id="invite-code" className="input" type="text" autoComplete="off"
              placeholder="Например, ANHUB-XXXX-XXXX" value={code}
              aria-invalid={fieldError ? 'true' : undefined}
              aria-describedby={fieldError ? 'invite-error' : undefined}
              onInput={(e) => setCode((e.target as HTMLInputElement).value)} />
            {fieldError ? <span id="invite-error" className="error" role="alert">{fieldError}</span> : null}
          </div>
          <button type="submit" className="btn btn-primary btn-wide" data-testid="discord-register" disabled={busy}>
            {busy ? 'Переходим в Discord…' : 'Продолжить через Discord'}
          </button>
        </form>
        <ErrorAlert message={error} />
        <p className="muted small">Уже есть аккаунт? <a href="/login">Войти</a></p>
      </div>
    </main>
  );
}

function CallbackShell({ title, error, retryHref, retryLabel }: {
  title: string; error: string; retryHref: string; retryLabel: string;
}) {
  return (
    <main className="container page">
      <h1 className="page-title">{title}</h1>
      {error ? (
        <div className="empty-state tall" role="alert">
          <strong>Не получилось.</strong>
          <span>{error}</span>
          <a className="btn btn-primary" href={retryHref}>{retryLabel}</a>
        </div>
      ) : (
        <div className="empty-state tall" role="status" aria-live="polite">
          <strong>Завершаем вход…</strong>
          <span>Проверяем ответ и открываем AnHub.</span>
        </div>
      )}
    </main>
  );
}

export function DiscordCallbackPage() {
  const [error, setError] = useState('');
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const state = params.get('state');
    if (params.get('error')) { setError('Discord не подтвердил вход. Попробуйте ещё раз.'); return; }
    if (!code || !state) { setError('В ссылке входа нет кода подтверждения. Начните вход заново.'); return; }
    handleDiscordCallback(code, state)
      .then(({ returnTo }) => navigate(returnTo, { replace: true }))
      .catch((e) => setError(friendlyError(e, 'discord')));
  }, []);
  return <CallbackShell title="Вход через Discord" error={error} retryHref="/login" retryLabel="Ко входу" />;
}

export function ShikimoriCallbackPage() {
  const [error, setError] = useState('');
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const state = params.get('state');
    if (params.get('error')) { setError('Shikimori не подтвердил привязку. Попробуйте ещё раз.'); return; }
    if (!code || !state) {
      setError('В ссылке привязки нет кода подтверждения. Начните привязку заново из профиля.');
      return;
    }
    handleShikimoriCallback(code, state)
      .then(({ returnTo }) => navigate(returnTo, { replace: true }))
      .catch((e) => setError(friendlyError(e, 'shikimori')));
  }, []);
  return <CallbackShell title="Привязка Shikimori" error={error} retryHref="/profile" retryLabel="В профиль" />;
}
