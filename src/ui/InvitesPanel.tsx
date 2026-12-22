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
import { ApiError, type Invite, type Role } from '../app/api';
import { createInvite, deleteInvite, listInvitesPage } from '../app/invites';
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
  /** Всего в видимой выборке из /api/admin/people; null — нет данных. */
  total?: number | null;
  /** Список обрезан backend; null — полнота неизвестна. */
  truncated?: boolean | null;
  /** Блок приглашений не ответил: это не пустой список. */
  unavailable?: boolean;
  /** Повтор загрузки родителем (обновляет и людей, и приглашения). */
  onRetry?: () => void;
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

export function InvitesPanel({
  userRole, initialInvites, className = 'card', people,
  total: totalProp, truncated: truncatedProp, unavailable = false, onRetry,
}: Props) {
  const allowedRoles = inviteRolesFor(userRole);
  const [invites, setInvites] = useState<Invite[] | null>(initialInvites ?? null);
  const [role, setRole] = useState<Role>('member');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState('');
  const [pendingRevoke, setPendingRevoke] = useState<Invite | null>(null);
  const [total, setTotal] = useState<number | null>(totalProp ?? null);
  const [truncated, setTruncated] = useState<boolean | null>(truncatedProp ?? null);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  useEffect(() => { setTotal(totalProp ?? null); }, [totalProp]);
  useEffect(() => { setTruncated(truncatedProp ?? null); }, [truncatedProp]);

  useEffect(() => {
    if (initialInvites !== undefined) {
      setInvites((prev) => mergeKnownCodes(initialInvites, prev));
      return;
    }
    let cancelled = false;
    listInvitesPage()
      .then((page) => {
        if (cancelled) return;
        setInvites(normalizeList(page.invites));
        setTotal(page.total);
        setTruncated(page.truncated);
        setError('');
      })
      .catch((e) => { if (!cancelled) { setError(adminErrorMessage(e)); setInvites([]); } });
    return () => { cancelled = true; };
  }, [initialInvites]);

  const refresh = async () => {
    try {
      const page = await listInvitesPage();
      setInvites((prev) => mergeKnownCodes(normalizeList(page.invites), prev));
      setTotal(page.total);
      setTruncated(page.truncated);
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
      setTotal((prev) => (prev === null ? null : prev + 1));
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
      // Запись остаётся в списке со статусом «отозвано», total не меняется.
      setInvites((prev) => (prev ?? []).map((i) => (i.id === invite.id
        ? { ...i, revokedAt: new Date().toISOString() } : i)));
      setNotice('Приглашение отозвано.');
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        // Уже удалено (например, в другой вкладке): убираем из списка.
        setInvites((prev) => (prev ?? []).filter((i) => i.id !== invite.id));
        setTotal((prev) => (prev === null ? null : Math.max(0, prev - 1)));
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

  const creatorName = (invite: Invite): string | null => (
    typeof invite.createdBy === 'object' && invite.createdBy?.username
      ? invite.createdBy.username
      : people?.find((person) => person.id === invite.createdBy)?.username ?? null
  );
  const filtered = (invites ?? []).filter((invite) => {
    if (statusFilter !== 'all' && inviteStatus(invite) !== statusFilter) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [
      roleLabel(invite.role ?? 'member'),
      INVITE_STATUS_LABELS[inviteStatus(invite)],
      creatorName(invite) ?? '',
      invite.code ?? '',
    ].some((value) => value.toLowerCase().includes(q));
  });
  const filtersActive = query.trim() !== '' || statusFilter !== 'all';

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
      {unavailable ? (
        <div className="admin-unavailable" role="alert" data-testid="invites-unavailable">
          <p>
            Блок приглашений не ответил: список недоступен, это не значит,
            что приглашений нет. Участники выше актуальны.
          </p>
          <button type="button" className="btn btn-ghost" data-testid="invites-retry"
            onClick={() => { if (onRetry) onRetry(); else void refresh(); }}>
            Повторить
          </button>
        </div>
      ) : null}
      {!unavailable && invites !== null ? (
        <>
          <p className="muted small admin-shown" role="status" data-testid="invites-shown">
            {filtersActive
              ? `Показано ${filtered.length} из ${invites.length} загруженных`
              : `Показано ${invites.length}`}
            {total !== null ? ` · всего в видимой выборке: ${total}` : ' · всего: нет данных'}
            {truncated === true
              ? '. Список обрезан: показаны не все приглашения.'
              : truncated === null && total !== null && total > invites.length
                ? '. Загружены не все приглашения.'
                : ''}
          </p>
          {invites.length > 0 ? (
            <div className="toolbar admin-invites-toolbar">
              <label className="field grow">
                <span className="field-label">Поиск приглашений</span>
                <input className="input" type="search" value={query}
                  placeholder="Роль, статус или создатель"
                  data-testid="invites-search"
                  onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
              </label>
              <AppSelect
                label="Статус"
                items={[
                  { value: 'all', label: 'Все статусы' },
                  ...(['active', 'used', 'revoked', 'expired'] as const)
                    .map((status) => ({ value: status, label: INVITE_STATUS_LABELS[status] })),
                ]}
                value={statusFilter}
                onValueChange={setStatusFilter}
                testId="invites-status-filter"
              />
            </div>
          ) : null}
        </>
      ) : null}
      {unavailable ? null : invites === null ? (
        <p className="muted" role="status">Загружаем приглашения…</p>
      ) : invites.length === 0 ? (
        <p className="muted" role="status">
          {total === 0 ? 'Приглашений пока нет: всего 0.' : 'Загруженных приглашений нет.'}
        </p>
      ) : filtered.length === 0 ? (
        <p className="muted" role="status">По фильтрам приглашений не нашлось.</p>
      ) : (
        <ul className="invite-list">
          {filtered.map((invite) => {
            const status = inviteStatus(invite);
            const createdBy = creatorName(invite);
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
