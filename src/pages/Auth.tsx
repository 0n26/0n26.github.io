import { useState } from 'preact/hooks';
import { AppDialog } from '../ui/overlays/Dialog';
import { LazyScene } from '../ui/LazyScene';

function StageDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <AppDialog open={open} onOpenChange={onOpenChange} title="Вход через Discord" testId="stage-dialog">
      Вход подключим на этапе 2 вместе с новым backend. Сейчас это оболочка AnHub без OAuth.
    </AppDialog>
  );
}

export function LoginPage() {
  const [dialog, setDialog] = useState(false);
  return (
    <main className="container page auth-page">
      <LazyScene />
      <div className="auth-card">
        <h1 className="display-title">AnHub</h1>
        <p className="muted">
          Закрытый каталог аниме для своих. Вход — через Discord, регистрация —
          только по одноразовому приглашению от участника.
        </p>
        <button
          type="button"
          className="btn btn-primary btn-wide"
          data-testid="discord-login"
          onClick={() => setDialog(true)}
        >
          Войти через Discord
        </button>
        <p className="muted small">
          Нет аккаунта? <a href="/register">Регистрация по приглашению</a>
        </p>
      </div>
      <StageDialog open={dialog} onOpenChange={setDialog} />
    </main>
  );
}

export function RegisterPage() {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState(false);

  const submit = (e: Event) => {
    e.preventDefault();
    if (!code.trim()) {
      setError('Введите код приглашения.');
      document.getElementById('invite-code')?.focus();
      return;
    }
    setError('');
    setDialog(true);
  };

  return (
    <main className="container page auth-page">
      <LazyScene />
      <div className="auth-card">
        <h1 className="display-title">Регистрация</h1>
        <p className="muted">
          AnHub закрыт: зарегистрироваться можно только по одноразовому
          приглашению. Регистрация подключится на этапе 2 вместе с новым backend.
        </p>
        <form onSubmit={submit} noValidate>
          <div className="field">
            <label className="field-label" htmlFor="invite-code">Код приглашения</label>
            <input
              id="invite-code"
              className="input"
              type="text"
              autoComplete="off"
              placeholder="Например, ANHUB-XXXX-XXXX"
              value={code}
              aria-invalid={error ? 'true' : undefined}
              aria-describedby={error ? 'invite-error' : undefined}
              onInput={(e) => setCode((e.target as HTMLInputElement).value)}
            />
            {error ? <span id="invite-error" className="error" role="alert">{error}</span> : null}
          </div>
          <button type="submit" className="btn btn-primary btn-wide" data-testid="discord-register">
            Продолжить через Discord
          </button>
        </form>
        <p className="muted small">Уже есть аккаунт? <a href="/login">Войти</a></p>
      </div>
      <StageDialog open={dialog} onOpenChange={setDialog} />
    </main>
  );
}
