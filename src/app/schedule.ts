// Расписание: ближайшие 7 местных дней от начала сегодня. Backend
// группирует по UTC, поэтому окно и дни недели считает клиент.
import type { ScheduleItem } from './catalog';

/** JS getDay: 0=воскресенье; приводим к 1=понедельник..7=воскресенье. */
export function localDay(date: Date): number {
  return ((date.getDay() + 6) % 7) + 1;
}

/** Группы по местному дню внутри окна [сегодня 00:00, +7 дней). */
export function groupByLocalDay(
  items: readonly ScheduleItem[],
  now: Date = new Date(),
): Map<number, ScheduleItem[]> {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  const groups = new Map<number, ScheduleItem[]>();
  for (const item of items) {
    const date = new Date(item.nextEpisodeAt);
    if (!(date >= start && date < end)) continue;
    const day = localDay(date);
    const list = groups.get(day) ?? [];
    list.push(item);
    groups.set(day, list);
  }
  for (const list of groups.values()) {
    list.sort((a, b) => Date.parse(a.nextEpisodeAt) - Date.parse(b.nextEpisodeAt));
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
  const { episodes, episodesAired: aired } = item;
  if (typeof aired !== 'number' || !(aired >= 0)) return 'Следующая серия';
  const next = Math.floor(aired) + 1;
  const total = typeof episodes === 'number' && episodes > 0 ? Math.floor(episodes) : null;
  if (total !== null && next > total) return 'Следующая серия';
  return total !== null ? `Серия ${next} из ${total}` : `Серия ${next}`;
}
