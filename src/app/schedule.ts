// Расписание: ближайшие 7 местных дней от начала сегодня. Backend
// группирует по UTC, поэтому окно и дни недели считает клиент. Ответ
// нормализуется здесь: битые записи не попадают на экран, дубли по
// shikimoriId схлопываются, порядок внутри дня детерминирован.
import { dedupeVoices, normalizeVoiceLabels, type ScheduleItem, type Voice } from './catalog';

/** Порог длинного сериала: год еженедельных серий и больше. */
export const LONG_RUNNING_EPISODES = 52;

// Форматтеры создаются один раз на модуль: расписание рендерит десятки
// карточек, и Intl-конструктор на каждую был бы лишней работой.
const timeFormatter = new Intl.DateTimeFormat('ru-RU', {
  hour: '2-digit', minute: '2-digit',
});
const dayDateFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'long',
});
const weekdayFormatter = new Intl.DateTimeFormat('ru-RU', { weekday: 'long' });
const nameCollator = new Intl.Collator('ru-RU', { sensitivity: 'base' });

export function formatScheduleTime(date: Date): string {
  return timeFormatter.format(date);
}

export function formatScheduleDayDate(date: Date): string {
  return dayDateFormatter.format(date);
}

export function formatScheduleWeekday(date: Date): string {
  const weekday = weekdayFormatter.format(date);
  return weekday.charAt(0).toUpperCase() + weekday.slice(1);
}

/** «1 серия», «3 серии», «12 серий»: счётчик в заголовке дня. */
export function scheduleCountLabel(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} серия`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${count} серии`;
  }
  return `${count} серий`;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function cleanText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text === '' ? null : text;
}

function cleanCount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.floor(value);
}

function normalizeItem(raw: unknown): ScheduleItem | null {
  const record = asRecord(raw);
  if (!record) return null;
  const shikimoriId = record.shikimoriId;
  if (typeof shikimoriId !== 'number' || !Number.isInteger(shikimoriId)
    || shikimoriId <= 0) {
    return null;
  }
  const nextEpisodeAt = cleanText(record.nextEpisodeAt);
  if (!nextEpisodeAt || Number.isNaN(Date.parse(nextEpisodeAt))) return null;
  const titles = asRecord(record.titles);
  const posterUrl = cleanText(record.posterUrl);
  return {
    shikimoriId,
    titles: {
      ru: cleanText(titles?.ru),
      en: cleanText(titles?.en),
      original: cleanText(titles?.original),
    },
    posterUrl: posterUrl && /^https?:\/\//i.test(posterUrl) ? posterUrl : null,
    nextEpisodeAt,
    episodes: cleanCount(record.episodes),
    episodesAired: cleanCount(record.episodesAired),
    // Агрегат озвучек, как у плеера: студии названием и счётчик +N на
    // карточке; источники участнику не видны, релизы не тащим вовсе.
    voices: normalizeScheduleVoices(record),
    dubLabels: Array.isArray(record.dubLabels)
      ? record.dubLabels.filter((v): v is string => typeof v === 'string')
      : [],
    releases: [],
  };
}

function normalizeScheduleVoices(record: Record<string, unknown>): Voice[] {
  if (Array.isArray(record.voices)) {
    return dedupeVoices(record.voices as Voice[]);
  }
  // Прежний backend окна: только подписи студий — собираем агрегат из них.
  if (Array.isArray(record.dubLabels)) {
    const voices: Voice[] = [];
    for (const label of record.dubLabels) {
      if (typeof label !== 'string') continue;
      for (const normalized of normalizeVoiceLabels(label)) {
        voices.push({ ...normalized, episodeCount: 0 });
      }
    }
    return dedupeVoices(voices);
  }
  return [];
}

function itemName(item: ScheduleItem): string {
  return item.titles.ru ?? item.titles.en ?? item.titles.original ?? '';
}

/** Время, затем название, затем id: равное время не прыгает между рендерами. */
export function compareScheduleItems(a: ScheduleItem, b: ScheduleItem): number {
  const byTime = Date.parse(a.nextEpisodeAt) - Date.parse(b.nextEpisodeAt);
  if (byTime !== 0) return byTime;
  const byName = nameCollator.compare(itemName(a), itemName(b));
  if (byName !== 0) return byName;
  return a.shikimoriId - b.shikimoriId;
}

/**
 * Нормализация ответа расписания: дни и записи любого мусора контракта
 * отбрасываются, дубль тайтла остаётся один (ближайшая серия), итог
 * отсортирован compareScheduleItems.
 */
export function normalizeScheduleResponse(raw: unknown): ScheduleItem[] {
  const record = asRecord(raw);
  const days = Array.isArray(record?.days) ? record.days : [];
  const byId = new Map<number, ScheduleItem>();
  for (const day of days) {
    const items = asRecord(day)?.items;
    if (!Array.isArray(items)) continue;
    for (const rawItem of items) {
      const item = normalizeItem(rawItem);
      if (!item) continue;
      const existing = byId.get(item.shikimoriId);
      if (!existing || compareScheduleItems(item, existing) < 0) {
        byId.set(item.shikimoriId, item);
      }
    }
  }
  return [...byId.values()].sort(compareScheduleItems);
}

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
    list.sort(compareScheduleItems);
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

/** Длинный сериал: уже вышло или заявлено не меньше 52 серий. */
export function isLongRunning(
  item: Pick<ScheduleItem, 'episodes' | 'episodesAired'>,
): boolean {
  return Math.max(item.episodesAired ?? 0, item.episodes ?? 0)
    >= LONG_RUNNING_EPISODES;
}

/** Длинные сериалы отделяются внутри дня, порядок внутри групп сохраняется. */
export function splitLongRunning(
  items: readonly ScheduleItem[],
): { regular: ScheduleItem[]; longRunning: ScheduleItem[] } {
  const regular: ScheduleItem[] = [];
  const longRunning: ScheduleItem[] = [];
  for (const item of items) {
    (isLongRunning(item) ? longRunning : regular).push(item);
  }
  return { regular, longRunning };
}

/** Ближайшая ещё не вышедшая серия окна: единственный акцент расписания. */
export function nextUpcomingId(
  items: readonly ScheduleItem[],
  now: Date = new Date(),
): number | null {
  let best: ScheduleItem | null = null;
  for (const item of items) {
    const at = Date.parse(item.nextEpisodeAt);
    if (Number.isNaN(at) || at <= now.getTime()) continue;
    if (!best || compareScheduleItems(item, best) < 0) best = item;
  }
  return best?.shikimoriId ?? null;
}

/**
 * Подпись состояния серии: прошедшая «вышла», ближайшая «через N мин»,
 * остальные без подписи. N округляется вверх и не бывает меньше минуты.
 */
export function episodeTimingLabel(
  item: Pick<ScheduleItem, 'shikimoriId' | 'nextEpisodeAt'>,
  now: Date,
  upcomingId: number | null,
): string | null {
  const at = Date.parse(item.nextEpisodeAt);
  if (Number.isNaN(at)) return null;
  if (at <= now.getTime()) return 'вышла';
  if (item.shikimoriId !== upcomingId) return null;
  const minutes = Math.max(1, Math.ceil((at - now.getTime()) / 60000));
  return `через ${minutes} мин`;
}

/** Сегодня и завтра открыты сразу, остальные дни свёрнуты. */
export function isScheduleDayOpenByDefault(dayOffset: number): boolean {
  return dayOffset === 0 || dayOffset === 1;
}
