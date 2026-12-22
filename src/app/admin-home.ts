// Нормализация роли и домашний раздел админки — лёгкий модуль для
// оболочки; подписи ролей — role-labels.ts (оболочке не нужны). Матрица разделов и тяжёлый клиент
// нормализации ответов — admin.ts: если оболочка импортирует его ради
// adminHomePath, весь клиент поднимается в главный чанк как общий с
// ленивой админкой и пробивает бюджет 150 KiB gzip.
// adminHomePath дублирует первый видимый раздел из ADMIN_SECTIONS (admin.ts)
// намеренно, без самой матрицы; согласованность сторожит тест в tests/admin.test.ts.
import type { Role } from './api';

export type { Role };

/** Неизвестная/легаси роль ('user' и мусор) безопасно считается member. */
export function normalizeRole(value: unknown): Role {
  return value === 'developer' || value === 'admin' || value === 'moderator'
    ? value
    : 'member';
}

/** Домашний раздел админки для роли; null — админки для роли нет (member). */
export function adminHomePath(role: unknown): string | null {
  const normalized = normalizeRole(role);
  if (normalized === 'developer' || normalized === 'admin') return '/admin/overview';
  if (normalized === 'moderator') return '/admin/matching';
  return null;
}
