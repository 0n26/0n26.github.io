import { useEffect, useState } from 'preact/hooks';
import {
  createInvite, deleteInvite, friendlyError, getSession, listInvites, logout,
  me, startShikimori, unlinkShikimori,
  type Invite, type User,
} from '../app/api';
import { navigate } from '../app/router';
import { AppDialog } from '../ui/overlays/Dialog';

function roleLabel(role: string): string {
  if (role === 'admin') return 'Администратор';
  if (role === 'member' || role === 'user') return 'Участник';
  return role;
}

function formatExpiry(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function Avatar({ user, size = 64 }: { user: User; size?: number }) {
  if (user.avatarUrl) {
    return (
      <img className="avatar" src={user.avatarUrl} alt="" width={size} height={size}
        style={{ width: size, height: size }} referrerPolicy="no-referrer" />
    );
  }
  return (
    <span className="avatar avatar-fallback" aria-hidden="true" style={{ width: size, height: size }}>
      {user.username.slice(0, 1).toUpperCase()}
    </span>
  );
}

function InvitesBlock() {
  const [invites, setInvites] = useState<Invite[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState('');
  const [pendingRevoke, setPendingRevoke] = useState<Invite | null>(null);

  const load = async () => {
    try {
      setInvites(await listInvites());
      setError('');
    } catch (e) {
      setError(friendlyError(e));
      setInvites([]);
    }
  };

  useEffect(() => { void load(); }, []);

  const create = async () => {
    setBusy(true);
    setError('');
    try {
      const invite = await createInvite();
      setInvites((prev) => [invite, ...(prev ?? [])]);
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    setBusy(true);
    setError('');
    try {
      await deleteInvite(id);
      setInvites((prev) => (prev ?? []).filter((i) => i.id !== id));
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  const copy = async (invite: Invite) => {
    try {
      await navigator.clipboard.writeText(invite.code);
      setCopied(invite.id);
    } catch {
      setCopied('');
    }
  };

  return (
    <section className="card" aria-labelledby="invites-title">
      <h2 id="invites-title" className="card-title">Приглашения</h2>
      <p className="muted">
        Одноразовые коды для новых участников. Выпустите код и передайте его
        тому, кого приглашаете: регистрация — на странице регистрации.
      </p>
      <button type="button" className="btn btn-primary" data-testid="invite-create"
        disabled={busy} onClick={create}>
        {busy ? 'Работаем…' : 'Выпустить приглашение'}
      </button>
      {error ? <p className="alert" role="alert">{error}</p> : null}
      {invites === null ? (
        <p className="muted" role="status">Загружаем приглашения…</p>
      ) : invites.length === 0 ? (
        <p className="muted">Активных приглашений пока нет.</p>
      ) : (
        <ul className="invite-list">
          {invites.map((invite) => (
            <li key={invite.id} className="invite-row">
              <span className="invite-main">
                <code className="invite-code">{invite.code}</code>
                <span className="muted small">Действует до {formatExpiry(invite.expiresAt)}</span>
              </span>
              <span className="invite-actions">
                <button type="button" className="btn btn-ghost" onClick={() => copy(invite)}>
                  {copied === invite.id ? 'Скопировано' : 'Копировать'}
                </button>
                <button type="button" className="btn btn-ghost btn-danger" disabled={busy}
                  data-testid="invite-revoke" onClick={() => setPendingRevoke(invite)}>
                  Отозвать
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <AppDialog
        open={pendingRevoke !== null}
        onOpenChange={(open) => { if (!open) setPendingRevoke(null); }}
        title="Отозвать приглашение?"
        testId="revoke-dialog"
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setPendingRevoke(null)}>
              Отмена
            </button>
            <button type="button" className="btn btn-primary" data-testid="revoke-confirm"
              disabled={busy}
              onClick={async () => {
                if (pendingRevoke) await revoke(pendingRevoke.id);
                setPendingRevoke(null);
              }}>
              Отозвать
            </button>
          </>
        )}
      >
        Код {pendingRevoke?.code} перестанет работать, зарегистрироваться по нему будет нельзя.
      </AppDialog>
    </section>
  );
}

export function ProfilePage() {
  const [user, setUser] = useState<User | null>(() => getSession()?.user ?? null);
  const [loading, setLoading] = useState(() => Boolean(getSession()));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    me()
      .then((fresh) => { if (!cancelled) { setUser(fresh); setError(''); } })
      .catch((e) => { if (!cancelled) setError(friendlyError(e)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const linkShikimori = async () => {
    setBusy(true);
    setError('');
    try {
      window.location.assign(await startShikimori('/profile'));
    } catch (e) {
      setError(friendlyError(e, 'shikimori'));
      setBusy(false);
    }
  };

  const unlink = async () => {
    setBusy(true);
    setError('');
    try {
      await unlinkShikimori();
      setUser((prev) => (prev ? { ...prev, shikimori: null } : prev));
    } catch (e) {
      setError(friendlyError(e, 'shikimori'));
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    setBusy(true);
    await logout();
    navigate('/');
  };

  if (loading && !user) {
    return (
      <main className="container page">
        <h1 className="page-title">Профиль</h1>
        <div className="empty-state tall" role="status"><strong>Загружаем профиль…</strong></div>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="container page">
        <h1 className="page-title">Профиль</h1>
        <div className="empty-state tall" role="status">
          <strong>Вы не вошли в AnHub.</strong>
          <span>Войдите через Discord, чтобы увидеть профиль, привязку Shikimori и приглашения.</span>
          <a className="btn btn-primary" href="/login?returnTo=%2Fprofile">Войти через Discord</a>
          <span className="muted small">Нет аккаунта? <a href="/register">Регистрация по приглашению</a></span>
        </div>
        {error ? <p className="alert" role="alert">{error}</p> : null}
      </main>
    );
  }

  return (
    <main className="container page">
      <h1 className="page-title">Профиль</h1>
      {error ? <p className="alert" role="alert">{error}</p> : null}
      <div className="profile-grid">
        <section className="card" aria-labelledby="profile-title">
          <div className="profile-head">
            <Avatar user={user} />
            <div>
              <h2 id="profile-title" className="card-title">{user.username}</h2>
              <p className="muted">{roleLabel(user.role)}</p>
            </div>
          </div>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={signOut}>
            Выйти
          </button>
        </section>

        <section className="card" aria-labelledby="shikimori-title">
          <h2 id="shikimori-title" className="card-title">Shikimori</h2>
          {user.shikimori ? (
            <>
              <p className="muted">
                Привязан аккаунт <strong>{user.shikimori.username}</strong>.
              </p>
              <button type="button" className="btn btn-ghost btn-danger" data-testid="shikimori-unlink"
                disabled={busy} onClick={unlink}>
                Отвязать Shikimori
              </button>
            </>
          ) : (
            <>
              <p className="muted">
                Привяжите Shikimori, чтобы AnHub знал ваш аккаунт и мог
                синхронизировать списки.
              </p>
              <button type="button" className="btn btn-primary" data-testid="shikimori-link"
                disabled={busy} onClick={linkShikimori}>
                {busy ? 'Переходим в Shikimori…' : 'Привязать Shikimori'}
              </button>
            </>
          )}
        </section>

        {user.role === 'admin' ? <InvitesBlock /> : null}
      </div>
    </main>
  );
}
