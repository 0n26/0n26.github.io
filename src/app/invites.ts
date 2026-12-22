// Клиент приглашений (developer/admin; admin выпускает только member).
// Отдельный модуль ленивых разделов профиля и админки: оболочке список и
// выпуск приглашений не нужны, а главный чанк в бюджете 150 KiB gzip —
// в api.ts эти функции попадали в него как общий с ленивыми разделами код.
import { apiRequest, type Invite, type Role } from './api';

export interface InvitesPage {
  invites: Invite[];
  /** Всего в видимой роли выборке; null — backend не отдал (не выдумываем). */
  total: number | null;
  /** Список обрезан backend; null — полнота неизвестна. */
  truncated: boolean | null;
}

export async function listInvitesPage(): Promise<InvitesPage> {
  const data = await apiRequest<
    { invites: Invite[]; total?: unknown; truncated?: unknown } | Invite[]
  >('/api/invites', { auth: true });
  if (Array.isArray(data)) return { invites: data, total: null, truncated: null };
  return {
    invites: data.invites ?? [],
    total: typeof data.total === 'number' && Number.isFinite(data.total) ? data.total : null,
    truncated: typeof data.truncated === 'boolean' ? data.truncated : null,
  };
}

export async function listInvites(): Promise<Invite[]> {
  return (await listInvitesPage()).invites;
}

export async function createInvite(role: Role = 'member'): Promise<Invite> {
  const data = await apiRequest<{ invite: Invite } | Invite>('/api/invites', {
    method: 'POST', auth: true, body: { role },
  });
  return 'invite' in data ? data.invite : data;
}

export async function deleteInvite(id: string): Promise<void> {
  await apiRequest(`/api/invites/${encodeURIComponent(id)}`, { method: 'DELETE', auth: true });
}
