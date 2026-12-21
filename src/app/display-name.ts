// Отображаемое имя участника — лёгкий модуль для оболочки (шапка).
// Тяжёлый соцклиент — social.ts: импорт оттуда ради одного имени поднимал
// весь клиент в главный чанк как общий с ленивыми профилем/участниками.

/** Имя в UI: отображаемое имя, иначе username. */
export function displayNameOf(person: {
  displayName?: string | null; username?: string | null;
} | null | undefined): string {
  const display = typeof person?.displayName === 'string' ? person.displayName.trim() : '';
  if (display) return display;
  const username = typeof person?.username === 'string' ? person.username.trim() : '';
  return username || 'Участник';
}

