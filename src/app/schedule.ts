// Расписание: ближайшие 7 местных дней от начала сегодня. Backend
// группирует по UTC, поэтому окно и дни недели считает клиент.
import type { ScheduleItem } from './catalog';

/** Группы по местному дню (1=понедельник..7=воскресенье) в окне [сегодня, +7 дней). */
export function groupByLocalDay(
  items: readonly ScheduleItem[],
  now: Date = new Date(),
): Map<number, ScheduleItem[]> {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7);
  const groups = new Map<number, ScheduleItem[]>();
  for (const item of items) {
    const date = new Date(item.nextEpisodeAt);
    if (!(date >= start && date < end)) continue;
    const day = ((date.getDay() + 6) % 7) + 1;
    groups.set(day, [...(groups.get(day) ?? []), item]);
  }
  for (const list of groups.values()) {
    list.sort((a, b) => (a.nextEpisodeAt < b.nextEpisodeAt ? -1 : 1));
  }
  return groups;
}

/**
 * Номер следующей серии: aired+1, но не выше общего числа. Противоречивые
 * данные (aired уже равен total или больше) номера не показывают.
 */
export function nextEpisodeLabel(
  item: Pick<ScheduleItem, 'episodes' | 'episodesAired'>,
): string {
  const next = Math.floor(item.episodesAired ?? -1) + 1;
  const total = Math.floor(item.episodes ?? 0);
  if (next < 1 || (total > 0 && next > total)) return 'Следующая серия';
  return total > 0 ? `Серия ${next} из ${total}` : `Серия ${next}`;
}
