// Приглашения: список, выпуск с выбором роли по правам, копирование, отзыв.
// Используется в профиле и в админ-разделе «Люди». Показывать только
// developer/admin (canManageInvites); admin выпускает только member,
// developer — любую роль. Backend проверяет права повторно
// (invite_role_forbidden).
//
// Код приглашения backend отдаёт только в ответе создания: в списках
// (GET /api/invites и /api/admin/people) кодов нет, поэтому существующие
// приглашения показываются ролью и статусом, а свежий код — один раз
// сразу после выпуска, его нужно скопировать тогда же.
import { useEffect, useState } from 'preact/hooks';
import {
  ApiError, createInvite, deleteInvite, listInvites,
  type Invite, type Role,
} from '../app/api';
import {
  INVITE_STATUS_LABELS, adminErrorMessage, inviteRolesFor, inviteStatus,
  normalizeInvite, roleLabel, type AdminPerson,
} from '../app/admin';
import { formatDateTime } from '../app/analytics';
import { AppDialog } from './overlays/Dialog';
import { AppSelect } from './overlays/Select';

interface Props {
  /** Роль текущего пользователя: определяет доступные роли приглашений. */
  userRole: Role;
  /** Готовый список из /api/admin/people; undefined — загрузить /api/invites. */
  initialInvites?: Invite[];
  /** В профиле блок — карточка сетки, в админке — секция страницы. */
  className?: string;
  /** Участники для резолва createdBy (id) в username; без них id не показываем. */
  people?: AdminPerson[];
}

/** Свежие коды из ответа создания не теряем при обновлении списка без кодов. */
function mergeKnownCodes(next: Invite[], prev: Invite[] | null): Invite[] {
  const codes = new Map((prev ?? []).filter((i) => i.code).map((i) => [i.id, i.code]));
  return next.map((invite) => (invite.code ? invite : { ...invite, code: codes.get(invite.id) ?? null }));
}

function normalizeList(list: Invite[]): Invite[] {
  return list
    .map((invite) => normalizeInvite(invite))
    .filter((invite): invite is Invite => invite !== null);
}

export function InvitesPanel({ userRole, initialInvites, className = 'card', people }: Props) {
  const allowedRoles = inviteRolesFor(userRole);
  const [invites, setInvites] = useState<Invite[] | null>(initialInvites ?? null);
  const [role, setRole] = useState<Role>('member');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState('');
  const [pendingRevoke, setPendingRevoke] = useState<Invite | null>(null);

  useEffect(() => {
    if (initialInvites !== undefined) {
      setInvites((prev) => mergeKnownCodes(initialInvites, prev));
      return;
    }
    let cancelled = false;
    listInvites()
      .then((list) => { if (!cancelled) { setInvites(normalizeList(list)); setError(''); } })
      .catch((e) => { if (!cancelled) { setError(adminErrorMessage(e)); setInvites([]); } });
    return () => { cancelled = true; };
  }, [initialInvites]);

  const refresh = async () => {
    try {
      const list = normalizeList(await listInvites());
      setInvites((prev) => mergeKnownCodes(list, prev));
    } catch {
      /* список уже на экране; ошибка обновления не критична */
    }
  };

  const create = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const created = await createInvite(role);
      const invite = normalizeInvite(created) ?? { ...created, role: created.role ?? role };
      setInvites((prev) => [invite, ...(prev ?? [])]);
      setNotice(invite.code
        ? 'Приглашение выпущено. Код показан только сейчас — скопируйте его и передайте приглашённому: позже список код не покажет.'
        : 'Приглашение выпущено.');
    } catch (e) {
      setError(adminErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (invite: Invite) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await deleteInvite(invite.id);
      setInvites((prev) => (prev ?? []).filter((i) => i.id !== invite.id));
      setNotice('Приглашение отозвано.');
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        // Уже удалено (например, в другой вкладке): убираем из списка.
        setInvites((prev) => (prev ?? []).filter((i) => i.id !== invite.id));
        setNotice('Этого приглашения уже нет — список обновлён.');
      } else if (e instanceof ApiError && e.status === 409) {
        // Использованное приглашение отозвать нельзя: показываем свежий статус.
        setError('Приглашение уже использовано, отозвать его нельзя.');
        await refresh();
      } else {
        setError(adminErrorMessage(e));
      }
    } finally {
      setBusy(false);
    }
  };

  const copy = async (invite: Invite) => {
    if (!invite.code) return;
    try {
      await navigator.clipboard.writeText(invite.code);
      setCopied(invite.id);
    } catch {
      setCopied('');
      setError('Не удалось скопировать код — выделите его вручную.');
    }
  };

  return (
    <section className={className} aria-labelledby="invites-title" data-testid="invites-panel">
      <h2 id="invites-title" className="card-title">Приглашения</h2>
      <p className="muted">
        Одноразовые коды для новых людей. Роль приглашения станет ролью
        зарегистрировавшегося. Код виден только сразу после выпуска —
        в списке приглашений кодов нет.
        {userRole === 'admin' ? ' Администратор выпускает приглашения только для участников.' : ''}
      </p>
      <div className="invite-create-row">
        {allowedRoles.length > 1 ? (
          <AppSelect
            label="Роль приглашения"
            items={allowedRoles.map((r) => ({ value: r, label: roleLabel(r) }))}
            value={role}
            onValueChange={(v) => setRole(v as Role)}
            testId="invite-role-select"
          />
        ) : (
          <p className="muted small invite-role-fixed">
            Роль: <strong>{roleLabel(allowedRoles[0] ?? 'member')}</strong>
          </p>
        )}
        <button type="button" className="btn btn-primary" data-testid="invite-create"
          disabled={busy} onClick={() => void create()}>
          {busy ? 'Работаем…' : 'Выпустить приглашение'}
        </button>
      </div>
      {notice ? <p className="alert admin-notice" role="status">{notice}</p> : null}
      {error ? <p className="alert" role="alert">{error}</p> : null}
      {invites === null ? (
        <p className="muted" role="status">Загружаем приглашения…</p>
      ) : invites.length === 0 ? (
        <p className="muted">Приглашений пока нет.</p>
      ) : (
        <ul className="invite-list">
          {invites.map((invite) => {
            const status = inviteStatus(invite);
            const createdBy = typeof invite.createdBy === 'object' && invite.createdBy?.username
              ? invite.createdBy.username
              : people?.find((person) => person.id === invite.createdBy)?.username ?? null;
            return (
              <li key={invite.id} className="invite-row" data-testid="invite-row">
                <span className="invite-main">
                  {invite.code ? (
                    <code className="invite-code">{invite.code}</code>
                  ) : (
                    <strong>Приглашение · {roleLabel(invite.role ?? 'member')}</strong>
                  )}
                  <span className="muted small">
                    <span className={`badge invite-status invite-status-${status}`}>
                      {INVITE_STATUS_LABELS[status]}
                    </span>
                    {invite.code ? ` ${roleLabel(invite.role ?? 'member')} · ` : ' '}
                    {status === 'used' && invite.usedAt
                      ? `использовано ${formatDateTime(invite.usedAt)}`
                      : status === 'revoked' && invite.revokedAt
                        ? `отозвано ${formatDateTime(invite.revokedAt)}`
                        : invite.expiresAt
                          ? `действует до ${formatDateTime(invite.expiresAt)}`
                          : ''}
                    {invite.createdAt ? ` · выпущено ${formatDateTime(invite.createdAt)}` : ''}
                    {createdBy ? ` · создал ${createdBy}` : ''}
                  </span>
                </span>
                <span className="invite-actions">
                  {invite.code ? (
                    <button type="button" className="btn btn-ghost" onClick={() => void copy(invite)}>
                      {copied === invite.id ? 'Скопировано' : 'Копировать'}
                    </button>
                  ) : null}
                  {status === 'active' ? (
                    <button type="button" className="btn btn-ghost btn-danger" disabled={busy}
                      data-testid="invite-revoke" onClick={() => setPendingRevoke(invite)}>
                      Отозвать
                    </button>
                  ) : null}
                </span>
              </li>
            );
          })}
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
                if (pendingRevoke) await revoke(pendingRevoke);
                setPendingRevoke(null);
              }}>
              Отозвать
            </button>
          </>
        )}
      >
        {pendingRevoke?.code
          ? `Код ${pendingRevoke.code} перестанет работать, зарегистрироваться по нему будет нельзя.`
          : `Приглашение на роль «${roleLabel(pendingRevoke?.role ?? 'member')}» перестанет работать, зарегистрироваться по нему будет нельзя.`}
      </AppDialog>
    </section>
  );
}
