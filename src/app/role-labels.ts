// Подписи ролей участников. Отдельный лёгкий модуль: подписи нужны
// соцкомпонентам и админке, а оболочке — только normalizeRole и домашний
// раздел из admin-home.ts, поэтому строки подписей в главный чанк не
// попадают, а тяжёлый admin.ts ради одной подписи не тянется.
import { normalizeRole, type Role } from './admin-home';

export const ROLE_LABELS: Record<Role, string> = {
  developer: 'Разработчик',
  admin: 'Администратор',
  moderator: 'Модератор',
  member: 'Участник',
};

export function roleLabel(role: unknown): string {
  return ROLE_LABELS[normalizeRole(role)];
}
