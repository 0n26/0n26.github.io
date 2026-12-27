// Вход, регистрация по приглашению и OAuth callback-и. Мобильный порядок:
// сначала карточка с действием, 3D-сцена ниже; returnTo переживает переходы
// login <-> register и invite_required из callback.
import { useEffect, useRef, useState } from 'preact/hooks';
import { LazyScene } from '../ui/LazyScene';
import {
  ApiError, friendlyError, getSession, handleDiscordCallback,
  handleShikimoriCallback, normalizeInviteCode, startDiscord, validateReturnTo,
} from '../app/api';
import { navigate } from '../app/router';
import {
  fetchTelegramConfig, loginWithTelegram, telegramErrorMessage,
  type TelegramConfig, type TelegramWidgetUser,
} from '../app/telegram';
import { TelegramLoginWidget } from '../ui/TelegramLoginWidget';

function queryReturnTo(): string {
  return validateReturnTo(new URLSearchParams(window.location.search).get('returnTo'));
}

function authHref(path: '/login' | '/register', returnTo: string): string {
  return returnTo === '/' ? path : `${path}?returnTo=${encodeURIComponent(returnTo)}`;
}

function ErrorAlert({ message }: { message: string }) {
  if (!message) return null;
  return <p className="alert" role="alert" data-testid="auth-error">{message}</p>;
}

function AlreadySignedIn({ username, returnTo }: { username: string; returnTo: string }) {
  return (
    <>
      <p className="muted" role="status">
        Вы уже вошли как <strong>{username}</strong>. Повторный вход и регистрация не нужны.
      </p>
      {returnTo !== '/' ? (
        <a className="btn btn-primary btn-wide" href={returnTo}>Продолжить</a>
      ) : null}
      <a className={returnTo !== '/' ? 'btn btn-ghost btn-wide' : 'btn btn-primary btn-wide'}
        href="/profile">
        Открыть профиль
      </a>
      <a className="btn btn-ghost btn-wide" href="/">В каталог</a>
    </>
  );
}

export function LoginPage() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [telegram, setTelegram] = useState<TelegramConfig | null>(null);
  const session = getSession();
  const returnTo = queryReturnTo();

  useEffect(() => {
    if (session) return;
    let cancelled = false;
    fetchTelegramConfig()
      .then((config) => { if (!cancelled) setTelegram(config); })
      .catch(() => { if (!cancelled) setTelegram({ configured: false, botUsername: null }); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loginTelegram = async (user: TelegramWidgetUser) => {
    setBusy(true);
    setError('');
    try {
      const { returnTo: target } = await loginWithTelegram(user, returnTo);
      navigate(target, { replace: true });
    } catch (e) {
      setError(telegramErrorMessage(e));
      setBusy(false);
    }
  };

  const login = async () => {
    setBusy(true);
    setError('');
    try {
      window.location.assign(await startDiscord(returnTo));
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
          Закрытый каталог аниме для своих. Вход — через Discord или привязанный
          Telegram, регистрация — только по одноразовому приглашению от участника.
        </p>
        {session ? (
          <AlreadySignedIn username={session.user.username} returnTo={returnTo} />
        ) : (
          <>
            <button type="button" className="btn btn-primary btn-wide" data-testid="discord-login"
              disabled={busy} onClick={login}>
              {busy ? 'Проверяем вход…' : 'Войти через Discord'}
            </button>
            {telegram?.configured && telegram.botUsername ? (
              <div className="telegram-login">
                <p className="muted small">
                  Telegram работает только для уже привязанного аккаунта:
                  привязать его можно в профиле после входа через Discord.
                </p>
                <TelegramLoginWidget
                  botUsername={telegram.botUsername}
                  disabled={busy}
                  onAuth={(user) => void loginTelegram(user)}
                />
              </div>
            ) : null}
            <ErrorAlert message={error} />
            <p className="muted small auth-switch">
              Нет аккаунта?{' '}
              <a className="auth-switch-link" href={authHref('/register', returnTo)}>
                Регистрация по приглашению
              </a>
            </p>
          </>
        )}
      </div>
    </main>
  );
}

export function RegisterPage() {
  const [code, setCode] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const session = getSession();
  const returnTo = queryReturnTo();

  const submit = async (e: Event) => {
    e.preventDefault();
    const normalized = normalizeInviteCode(code);
    setCode(normalized);
    if (!normalized) {
      setFieldError('Введите код приглашения.');
      document.getElementById('invite-code')?.focus();
      return;
    }
    setFieldError('');
    setError('');
    setBusy(true);
    try {
      window.location.assign(await startDiscord(returnTo, normalized));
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
        {session ? (
          <AlreadySignedIn username={session.user.username} returnTo={returnTo} />
        ) : (
          <>
            <p className="muted">
              AnHub закрыт: зарегистрироваться можно только по одноразовому
              приглашению. Введите код и продолжите через Discord — аккаунт
              создастся после подтверждения в Discord.
            </p>
            <form onSubmit={submit} noValidate>
              <div className="field">
                <label className="field-label" htmlFor="invite-code">Код приглашения</label>
                <input id="invite-code" className="input" type="text"
                  autoComplete="one-time-code" autoCapitalize="none" spellcheck={false}
                  placeholder="Вставьте код из приглашения" value={code}
                  aria-invalid={fieldError ? 'true' : undefined}
                  aria-describedby={fieldError ? 'invite-hint invite-error' : 'invite-hint'}
                  onInput={(e) => {
                    setCode((e.target as HTMLInputElement).value);
                    if (fieldError) setFieldError('');
                  }} />
                <span id="invite-hint" className="hint">
                  Код выдаёт участник AnHub. Пробелы и переносы при вставке уберём сами.
                </span>
                {fieldError
                  ? <span id="invite-error" className="error" role="alert">{fieldError}</span>
                  : null}
              </div>
              <button type="submit" className="btn btn-primary btn-wide"
                data-testid="discord-register" disabled={busy}>
                {busy ? 'Переходим в Discord…' : 'Продолжить через Discord'}
              </button>
            </form>
            <ErrorAlert message={error} />
            <p className="muted small auth-switch">
              Уже есть аккаунт?{' '}
              <a className="auth-switch-link" href={authHref('/login', returnTo)}>Войти</a>
            </p>
          </>
        )}
      </div>
    </main>
  );
}

interface CallbackAction { href: string; label: string; primary?: boolean }

function CallbackShell({ title, error, actions }: {
  title: string; error: string; actions: CallbackAction[];
}) {
  return (
    <main className="container page">
      <h1 className="page-title">{title}</h1>
      {error ? (
        <div className="empty-state tall" role="alert">
          <strong>Не получилось.</strong>
          <span>{error}</span>
          {actions.map((action) => (
            <a key={action.href + action.label}
              className={action.primary ? 'btn btn-primary' : 'btn btn-ghost'}
              href={action.href}>
              {action.label}
            </a>
          ))}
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

/** code/state/error не должны оставаться в URL и истории после чтения. */
function takeCallbackParams(): URLSearchParams {
  const params = new URLSearchParams(window.location.search);
  window.history.replaceState(null, '', window.location.pathname);
  return params;
}

export function DiscordCallbackPage() {
  const [error, setError] = useState('');
  const [actions, setActions] = useState<CallbackAction[]>([
    { href: '/login', label: 'Ко входу', primary: true },
  ]);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = takeCallbackParams();
    const code = params.get('code');
    const state = params.get('state');
    if (params.get('error')) {
      setError('Discord не подтвердил вход. Попробуйте ещё раз.');
      return;
    }
    if (!code || !state) {
      setError('В ссылке входа нет кода подтверждения. Начните вход заново.');
      return;
    }
    handleDiscordCallback(code, state)
      .then(({ returnTo }) => navigate(returnTo, { replace: true }))
      .catch((e) => {
        if (e instanceof ApiError && e.code === 'invite_required') {
          const returnTo = e.returnTo ?? '/';
          setError('Аккаунта AnHub ещё нет. Зарегистрируйтесь по одноразовому '
            + 'приглашению — после входа вернём вас на исходный экран.');
          setActions([
            { href: authHref('/register', returnTo), label: 'Регистрация по приглашению', primary: true },
            { href: authHref('/login', returnTo), label: 'Ко входу' },
          ]);
          return;
        }
        setError(friendlyError(e, 'discord'));
      });
  }, []);
  return <CallbackShell title="Вход через Discord" error={error} actions={actions} />;
}

export function ShikimoriCallbackPage() {
  const [error, setError] = useState('');
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = takeCallbackParams();
    const code = params.get('code');
    const state = params.get('state');
    if (params.get('error')) {
      setError('Shikimori не подтвердил привязку. Попробуйте ещё раз из профиля.');
      return;
    }
    if (!code || !state) {
      setError('В ссылке привязки нет кода подтверждения. Начните привязку заново из профиля.');
      return;
    }
    handleShikimoriCallback(code, state)
      .then(({ returnTo }) => navigate(returnTo, { replace: true }))
      .catch((e) => setError(friendlyError(e, 'shikimori')));
  }, []);
  return (
    <CallbackShell title="Привязка Shikimori" error={error}
      actions={[{ href: '/profile', label: 'В профиль', primary: true }]} />
  );
}
