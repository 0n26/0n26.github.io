// Позиции просмотра (0N2-23): localStorage, ключ
// shikimoriId + source + sourceId + episode. Синхронизации нет (решение
// этапа: локальные данные с чистого листа), «продолжить» строится из этих же
// записей. Embed (Kodik) позицию не отдаёт — для него записи не создаются.

export interface WatchPosition {
  shikimoriId: number;
  source: string;
  sourceId: string;
  episode: number;
  /** Секунды от начала серии. */
  time: number;
  duration: number | null;
  title: string;
  posterUrl: string | null;
  updatedAt: number;
}

const PREFIX = 'anhub.position.';
/** Не копим мусор бесконечно: держим последние записи. */
const MAX_ENTRIES = 200;
/** Ближе к концу серии позиция не нужна — серия считается досмотренной. */
const END_MARGIN_SECONDS = 20;
const MIN_SAVE_SECONDS = 5;

export function positionKey(
  shikimoriId: number,
  source: string,
  sourceId: string,
  episode: number,
): string {
  return `${PREFIX}${shikimoriId}:${source}:${encodeURIComponent(sourceId)}:${episode}`;
}

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function parse(raw: string | null): WatchPosition | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<WatchPosition>;
    if (
      typeof value.shikimoriId === 'number'
      && typeof value.source === 'string'
      && typeof value.sourceId === 'string'
      && typeof value.episode === 'number'
      && typeof value.time === 'number'
      && value.time > 0
    ) {
      return {
        shikimoriId: value.shikimoriId,
        source: value.source,
        sourceId: value.sourceId,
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

export function readPosition(
  shikimoriId: number,
  source: string,
  sourceId: string,
  episode: number,
): WatchPosition | null {
  return parse(storage()?.getItem(positionKey(shikimoriId, source, sourceId, episode)) ?? null);
}

export function clearPosition(
  shikimoriId: number,
  source: string,
  sourceId: string,
  episode: number,
): void {
  try {
    storage()?.removeItem(positionKey(shikimoriId, source, sourceId, episode));
  } catch {
    /* просмотр не зависит от storage */
  }
}

/**
 * Сохранить позицию. Слишком ранняя (<5 c) и почти конечная позиции запись
 * удаляют: «продолжить» с нулевой секунды или с титров не нужно.
 */
export function savePosition(position: Omit<WatchPosition, 'updatedAt'>): void {
  const store = storage();
  if (!store) return;
  const key = positionKey(position.shikimoriId, position.source, position.sourceId, position.episode);
  try {
    const nearEnd = position.duration !== null
      && position.duration > END_MARGIN_SECONDS * 6
      && position.time >= position.duration - END_MARGIN_SECONDS;
    if (position.time < MIN_SAVE_SECONDS || nearEnd) {
      store.removeItem(key);
      return;
    }
    store.setItem(key, JSON.stringify({ ...position, time: Math.floor(position.time), updatedAt: Date.now() }));
    prune(store);
  } catch {
    /* квота/запрет storage не ломают просмотр */
  }
}

function allPositions(store: Storage): WatchPosition[] {
  const result: WatchPosition[] = [];
  for (let i = 0; i < store.length; i += 1) {
    const key = store.key(i);
    if (!key?.startsWith(PREFIX)) continue;
    const parsed = parse(store.getItem(key));
    if (parsed) result.push(parsed);
  }
  return result.sort((a, b) => b.updatedAt - a.updatedAt);
}

function prune(store: Storage): void {
  const positions = allPositions(store);
  for (const stale of positions.slice(MAX_ENTRIES)) {
    store.removeItem(positionKey(stale.shikimoriId, stale.source, stale.sourceId, stale.episode));
  }
}

/** Последние просмотры для «Продолжить» в каталоге: один тайтл — одна запись. */
export function listContinue(limit = 12): WatchPosition[] {
  const store = storage();
  if (!store) return [];
  const seen = new Set<number>();
  const result: WatchPosition[] = [];
  for (const position of allPositions(store)) {
    if (seen.has(position.shikimoriId)) continue;
    seen.add(position.shikimoriId);
    result.push(position);
    if (result.length >= limit) break;
  }
  return result;
}

/** Самая свежая позиция тайтла (для кнопки «Продолжить» на его странице). */
export function latestForTitle(shikimoriId: number): WatchPosition | null {
  const store = storage();
  if (!store) return null;
  return allPositions(store).find((p) => p.shikimoriId === shikimoriId) ?? null;
}

export function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`;
}
