// Позиции просмотра (пересборка плеера): localStorage, одна запись на тайтл
// по shikimoriId — текущие voiceId, episode и seconds плюс секунды по
// сериям, чтобы смена серии продолжала с её сохранённой позиции, а смена
// озвучки сохраняла серию и секунду. Синхронизации нет (локальные данные),
// «продолжить» в каталоге строится из этих же записей. Старые записи этапа 3
// (shikimoriId+source+sourceId+episode) мигрируют при первом чтении:
// озвучка у них неизвестна, плеер возьмёт первую, серия и секунда сохранятся.

import {
  LEGACY_POSITION_PREFIX, POSITION_PREFIX, STORAGE_KEYS,
  unknownRecordFields,
} from './schemas';

export interface WatchPosition {
  shikimoriId: number;
  /** Выбранная озвучка; null у мигрированных записей этапа 3. */
  voiceId: string | null;
  episode: number;
  /** Секунды от начала текущей серии. */
  seconds: number;
  duration: number | null;
  title: string;
  posterUrl: string | null;
  updatedAt: number;
  /** Сохранённые секунды по номерам серий (ключ — номер строкой). */
  episodeSeconds: Record<string, number>;
}

const PREFIX = POSITION_PREFIX;
const LEGACY_PREFIX = LEGACY_POSITION_PREFIX;
/** Не копим мусор бесконечно: держим последние тайтлы. */
const MAX_ENTRIES = 200;
/** Ближе к концу серии позиция не нужна — серия считается досмотренной. */
const END_MARGIN_SECONDS = 20;
const MIN_SAVE_SECONDS = 5;

export const WATCH_POSITION_EVENT = 'anhub:watch-position';

export function positionKey(shikimoriId: number): string {
  return `${PREFIX}${shikimoriId}`;
}

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function cleanEpisodeSeconds(value: unknown): Record<string, number> {
  const result: Record<string, number> = {};
  if (!value || typeof value !== 'object') return result;
  for (const [key, seconds] of Object.entries(value as Record<string, unknown>)) {
    const episode = Number(key);
    if (
      Number.isSafeInteger(episode) && episode > 0
      && typeof seconds === 'number' && seconds >= MIN_SAVE_SECONDS
    ) {
      result[String(episode)] = Math.floor(seconds);
    }
  }
  return result;
}

function parse(raw: string | null): WatchPosition | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<WatchPosition>;
    if (
      typeof value.shikimoriId === 'number'
      && typeof value.episode === 'number'
      && value.episode > 0
    ) {
      const episodeSeconds = cleanEpisodeSeconds(value.episodeSeconds);
      const seconds = typeof value.seconds === 'number' && value.seconds > 0
        ? Math.floor(value.seconds)
        : episodeSeconds[String(value.episode)] ?? 0;
      return {
        shikimoriId: value.shikimoriId,
        voiceId: typeof value.voiceId === 'string' && value.voiceId ? value.voiceId : null,
        episode: value.episode,
        seconds,
        duration: typeof value.duration === 'number' && value.duration > 0 ? value.duration : null,
        title: typeof value.title === 'string' ? value.title : 'Без названия',
        posterUrl: typeof value.posterUrl === 'string' ? value.posterUrl : null,
        updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : 0,
        episodeSeconds,
      };
    }
  } catch {
    /* битая запись игнорируется */
  }
  return null;
}

interface LegacyPosition {
  shikimoriId: number;
  episode: number;
  time: number;
  duration: number | null;
  title: string;
  posterUrl: string | null;
  updatedAt: number;
}

function parseLegacy(raw: string | null): LegacyPosition | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<LegacyPosition>;
    if (
      typeof value.shikimoriId === 'number'
      && typeof value.episode === 'number'
      && typeof value.time === 'number'
      && value.time > 0
    ) {
      return {
        shikimoriId: value.shikimoriId,
        episode: value.episode,
        time: value.time,
        duration: typeof value.duration === 'number' && value.duration > 0 ? value.duration : null,
        title: typeof value.title === 'string' ? value.title : 'Без названия',
        posterUrl: typeof value.posterUrl === 'string' ? value.posterUrl : null,
        updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : 0,
      };
    }
  } catch {
    /* битая запись игнорируется */
  }
  return null;
}

/** Перенос записей этапа 3 в новый формат; существующие новые не трогаем. */
function migrateLegacy(store: Storage): void {
  const legacyKeys: string[] = [];
  const byTitle = new Map<number, LegacyPosition[]>();
  for (let i = 0; i < store.length; i += 1) {
    const key = store.key(i);
    if (!key?.startsWith(LEGACY_PREFIX)) continue;
    legacyKeys.push(key);
    const parsed = parseLegacy(store.getItem(key));
    if (!parsed) continue;
    const list = byTitle.get(parsed.shikimoriId) ?? [];
    list.push(parsed);
    byTitle.set(parsed.shikimoriId, list);
  }
  if (legacyKeys.length === 0) return;
  try {
    for (const [shikimoriId, entries] of byTitle) {
      if (store.getItem(positionKey(shikimoriId))) continue;
      const sorted = [...entries].sort((a, b) => b.updatedAt - a.updatedAt);
      const latest = sorted[0];
      const episodeSeconds: Record<string, number> = {};
      for (const entry of sorted) {
        const key = String(entry.episode);
        if (episodeSeconds[key] === undefined && entry.time >= MIN_SAVE_SECONDS) {
          episodeSeconds[key] = Math.floor(entry.time);
        }
      }
      const migrated: WatchPosition = {
        shikimoriId,
        voiceId: null,
        episode: latest.episode,
        seconds: Math.floor(latest.time),
        duration: latest.duration,
        title: latest.title,
        posterUrl: latest.posterUrl,
        updatedAt: latest.updatedAt,
        episodeSeconds,
      };
      store.setItem(positionKey(shikimoriId), JSON.stringify(migrated));
    }
    for (const key of legacyKeys) store.removeItem(key);
  } catch {
    /* просмотр не зависит от storage */
  }
}

function allPositions(store: Storage): WatchPosition[] {
  migrateLegacy(store);
  const result: WatchPosition[] = [];
  for (let i = 0; i < store.length; i += 1) {
    const key = store.key(i);
    if (!key?.startsWith(PREFIX)) continue;
    const parsed = parse(store.getItem(key));
    if (parsed) result.push(parsed);
  }
  return result.sort((a, b) => b.updatedAt - a.updatedAt);
}

function write(store: Storage, position: WatchPosition): void {
  // Downgrade: неизвестные поля записи новой версии сохраняются как есть.
  const preserved = unknownRecordFields(
    store.getItem(positionKey(position.shikimoriId)),
    ['shikimoriId', 'voiceId', 'episode', 'seconds', 'duration', 'title',
      'posterUrl', 'updatedAt', 'episodeSeconds'],
  );
  store.setItem(
    positionKey(position.shikimoriId),
    JSON.stringify({ ...preserved, ...position }),
  );
  const positions = allPositions(store);
  for (const stale of positions.slice(MAX_ENTRIES)) {
    store.removeItem(positionKey(stale.shikimoriId));
  }
}

/** Позиция тайтла для восстановления плеера при открытии. */
export function readWatchPosition(shikimoriId: number): WatchPosition | null {
  const store = storage();
  if (!store) return null;
  migrateLegacy(store);
  return parse(store.getItem(positionKey(shikimoriId)));
}

/** Сохранённые секунды конкретной серии, если есть. */
export function episodeSecondsFor(
  position: WatchPosition | null,
  episode: number,
): number {
  if (!position) return 0;
  if (position.episode === episode && position.seconds > 0) return position.seconds;
  return position.episodeSeconds[String(episode)] ?? 0;
}

export interface SavePositionInput {
  shikimoriId: number;
  voiceId: string | null;
  episode: number;
  seconds: number;
  duration: number | null;
  title: string;
  posterUrl: string | null;
}

/**
 * Сохранить текущую позицию. Указатель (озвучка+серия) сохраняется всегда,
 * чтобы открытие вернуло туда же; секунды серии — только от 5 c и не у
 * самого конца: почти досмотренная серия начинается сначала.
 */
export function saveWatchPosition(input: SavePositionInput): void {
  const store = storage();
  if (!store) return;
  // Без сессии личные данные не записываем: соседняя вкладка после
  // выхода в другой не воскрешает позиции следующего участника.
  if (!store.getItem(STORAGE_KEYS.session)) return;
  try {
    const previous = parse(store.getItem(positionKey(input.shikimoriId)));
    const episodeSeconds = { ...(previous?.episodeSeconds ?? {}) };
    const seconds = Math.max(0, Math.floor(input.seconds));
    const nearEnd = input.duration !== null
      && input.duration > END_MARGIN_SECONDS * 6
      && seconds >= input.duration - END_MARGIN_SECONDS;
    if (seconds < MIN_SAVE_SECONDS || nearEnd) {
      delete episodeSeconds[String(input.episode)];
    } else {
      episodeSeconds[String(input.episode)] = seconds;
    }
    const episodeChanged = previous?.episode !== input.episode;
    write(store, {
      shikimoriId: input.shikimoriId,
      voiceId: input.voiceId,
      episode: input.episode,
      seconds: nearEnd ? 0 : seconds,
      duration: input.duration,
      title: input.title,
      posterUrl: input.posterUrl,
      updatedAt: Date.now(),
      episodeSeconds,
    });
    // Шапка тайтла («Продолжить серию N») обновляется при смене серии
    // без перезагрузки; секунды той же серии событие не плодят.
    if (episodeChanged && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(WATCH_POSITION_EVENT, {
        detail: { shikimoriId: input.shikimoriId, episode: input.episode },
      }));
    }
  } catch {
    /* квота/запрет storage не ломают просмотр */
  }
}

/** Серия досмотрена: её секунды сбрасываются, указатель остаётся на ней. */
export function clearEpisodeSeconds(shikimoriId: number, episode: number): void {
  const store = storage();
  if (!store || !store.getItem(STORAGE_KEYS.session)) return;
  try {
    const previous = parse(store.getItem(positionKey(shikimoriId)));
    if (!previous) return;
    const episodeSeconds = { ...previous.episodeSeconds };
    delete episodeSeconds[String(episode)];
    write(store, {
      ...previous,
      seconds: previous.episode === episode ? 0 : previous.seconds,
      episodeSeconds,
      updatedAt: Date.now(),
    });
  } catch {
    /* просмотр не зависит от storage */
  }
}

/** Последние просмотры для «Продолжить» в каталоге: один тайтл — одна запись. */
export function listContinue(limit = 12): WatchPosition[] {
  const store = storage();
  if (!store) return [];
  return allPositions(store)
    .filter((p) => p.seconds >= MIN_SAVE_SECONDS)
    .slice(0, limit);
}

/** Где в профиле живёт «Продолжить просмотр». */
export type ContinuePlacement = 'above-showcases' | 'overview-empty';

/**
 * Есть незавершённый просмотр — блок выше витрин профиля, это основное
 * действие возврата. Продолжать нечего — пустой блок витрины не сдвигает
 * и остаётся компактной карточкой во вкладке обзора.
 */
export function continuePlacement(count: number): ContinuePlacement {
  return count > 0 ? 'above-showcases' : 'overview-empty';
}

/** Позиция тайтла (для страницы тайтла и плеера). */
export function latestForTitle(shikimoriId: number): WatchPosition | null {
  return readWatchPosition(shikimoriId);
}

export function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`;
}
