// AniSkip: тайминги опенинга/эндинга серии из открытого AniSkip API
// (api.aniskip.com/v2). API ключуются MyAnimeList ID; каталог AnHub —
// Shikimori ID, и матчер backend уже опирается на то, что для аниме эти
// ID совпадают (externalIds.mal ищется в Shikimori как есть), поэтому
// сюда уходит shikimoriId. Это запасной путь: родные тайминги серии
// озвучки из ответа серий backend в приоритете (loadSkipSegments),
// AniSkip запрашивается только когда их нет.
//
// episodeLength в запрос не передаём (0 — любая длина): у озвучек длина
// серии плавает на минуты против разреза, по которому размечали тайминги,
// а начало опенинга от этого не сдвигается. Вместо фильтра по длине —
// санити-проверки при показе: сегмент внутри длительности, опенинг не
// глубже середины, длина сегмента разумная. Нет таймингов или API лёг —
// честный откат: кнопки просто нет, плеер работает как раньше.

import { STORAGE_KEYS } from '../../app/schemas';

export type SkipKind = 'op' | 'ed' | 'mixed-op' | 'mixed-ed' | 'recap';

export interface SkipSegment {
  kind: SkipKind;
  start: number;
  end: number;
  /** Длина разреза, по которому размечали сегмент, если API её дал. */
  episodeLength?: number;
  /**
   * Откуда сегмент: родные тайминги серии озвучки из ответа серий
   * backend ('episode', 0N2-403) или внешний AniSkip. Отсутствие —
   * AniSkip (старый кэш localStorage поля не несёт). Уведомление
   * автопропуска родной сегмент AniSkip не приписывает.
   */
  origin?: 'episode' | 'aniskip';
}

/**
 * Приоритет сегментов серии: родные тайминги озвучки выигрывают без
 * внешнего запроса; нет родных (старый backend, озвучка без
 * таймингов, битые интервалы отброшены нормализацией клиента серий) —
 * прежний запасной путь AniSkip как есть.
 */
export async function loadSkipSegments(
  native: readonly SkipSegment[] | undefined,
  loadExternal: () => Promise<SkipSegment[]>,
): Promise<SkipSegment[]> {
  if (native && native.length > 0) return [...native];
  return loadExternal();
}

export const SKIP_LABELS: Record<SkipKind, string> = {
  op: 'Пропустить опенинг',
  ed: 'Пропустить эндинг',
  'mixed-op': 'Пропустить опенинг',
  'mixed-ed': 'Пропустить эндинг',
  recap: 'Пропустить рекап',
};

const SKIP_KINDS: readonly string[] = ['op', 'ed', 'mixed-op', 'mixed-ed', 'recap'];
const CACHE_KEY = STORAGE_KEYS.aniskip;
/** Тайминги серии почти не меняются; пустой ответ может устареть быстрее. */
export const SKIP_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const SKIP_EMPTY_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 300;

interface CacheEntry {
  at: number;
  segments: SkipSegment[];
}

type CacheShape = Record<string, CacheEntry>;

const memoryCache = new Map<string, CacheEntry>();

function cacheId(malId: number, episode: number): string {
  return `${malId}:${episode}`;
}

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function readStoredCache(): CacheShape {
  try {
    const raw = storage()?.getItem(CACHE_KEY);
    if (!raw) return {};
    const value = JSON.parse(raw) as unknown;
    return value && typeof value === 'object' ? value as CacheShape : {};
  } catch {
    return {};
  }
}

function writeStoredCache(cache: CacheShape): void {
  try {
    const entries = Object.entries(cache)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, MAX_CACHE_ENTRIES);
    storage()?.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Приватный режим/квота: останется только кэш в памяти страницы.
  }
}

function fresh(entry: CacheEntry | undefined, now: number): entry is CacheEntry {
  if (!entry || typeof entry.at !== 'number' || !Array.isArray(entry.segments)) {
    return false;
  }
  const ttl = entry.segments.length > 0 ? SKIP_CACHE_TTL_MS : SKIP_EMPTY_TTL_MS;
  return now - entry.at < ttl;
}

/** Нормализация ответа AniSkip: только известные типы и разумные интервалы. */
export function parseSkipTimes(raw: unknown): SkipSegment[] {
  if (!raw || typeof raw !== 'object') return [];
  const data = raw as { found?: unknown; results?: unknown };
  if (data.found !== true || !Array.isArray(data.results)) return [];
  const segments: SkipSegment[] = [];
  for (const item of data.results) {
    if (!item || typeof item !== 'object') continue;
    const row = item as {
      skipType?: unknown;
      interval?: { startTime?: unknown; endTime?: unknown };
      episodeLength?: unknown;
    };
    if (typeof row.skipType !== 'string' || !SKIP_KINDS.includes(row.skipType)) {
      continue;
    }
    const start = row.interval?.startTime;
    const end = row.interval?.endTime;
    if (typeof start !== 'number' || typeof end !== 'number') continue;
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (start < 0 || end <= start || end - start > 600) continue;
    const episodeLength = typeof row.episodeLength === 'number'
      && Number.isFinite(row.episodeLength) && row.episodeLength > 0
      ? row.episodeLength
      : undefined;
    segments.push({
      kind: row.skipType as SkipKind, start, end,
      ...(episodeLength ? { episodeLength } : {}),
    });
  }
  return segments.sort((a, b) => a.start - b.start);
}

/**
 * Сегмент, в котором сейчас находится секунда просмотра. Проверка на
 * реальных сериях 2026-12-20 показала, что AniSkip отдаёт несколько
 * вариантов разметки одной серии под разные разрезы, и они перекрываются:
 * у Фрирен ep.1 op 3–93 и mixed-op 59–149, у Атаки титанов ep.1
 * mixed-ed 24–114 в самом начале, у Jujutsu Kaisen ep.1 mixed-ed
 * 224–314. Поэтому санити симметричная: опенинг/рекап не начинаются
 * глубже середины, эндинг не начинается раньше середины. Из оставшихся
 * перекрывающихся кандидатов предпочитаем чистый тип смешанному, затем
 * разрез, ближайший по длине к фактической длительности серии.
 */
export function activeSkipSegment(
  segments: readonly SkipSegment[],
  seconds: number,
  duration: number | null,
): SkipSegment | null {
  const knownDuration = duration && Number.isFinite(duration) && duration > 0
    ? duration
    : null;
  const candidates = segments.filter((segment) => {
    if (seconds < segment.start || seconds >= segment.end) return false;
    if (!knownDuration) return true;
    if (segment.start >= knownDuration) return false;
    const opening = segment.kind === 'op' || segment.kind === 'mixed-op'
      || segment.kind === 'recap';
    return opening
      ? segment.start <= knownDuration / 2
      : segment.start >= knownDuration / 2;
  });
  candidates.sort((a, b) => {
    const mixed = Number(a.kind.startsWith('mixed-'))
      - Number(b.kind.startsWith('mixed-'));
    if (mixed !== 0) return mixed;
    if (knownDuration && a.episodeLength && b.episodeLength) {
      const closeness = Math.abs(a.episodeLength - knownDuration)
        - Math.abs(b.episodeLength - knownDuration);
      if (closeness !== 0) return closeness;
    }
    return a.start - b.start;
  });
  return candidates[0] ?? null;
}

export function skipTimesUrl(malId: number, episode: number): string {
  const types = SKIP_KINDS.map((kind) => `types[]=${kind}`).join('&');
  return `https://api.aniskip.com/v2/skip-times/${malId}/${episode}?${types}&episodeLength=0`;
}

/**
 * Тайминги серии: память страницы → localStorage (TTL выше) → AniSkip API.
 * Любая ошибка сети/API — пустой список без исключения: кнопка пропуска
 * просто не появится. Пустой ответ тоже кэшируется, чтобы не дёргать API
 * на каждой серии без разметки.
 */
export async function fetchSkipSegments(
  malId: number,
  episode: number,
  fetchFn: typeof fetch = fetch,
  now: number = Date.now(),
): Promise<SkipSegment[]> {
  if (!Number.isInteger(malId) || malId <= 0
    || !Number.isInteger(episode) || episode <= 0) {
    return [];
  }
  const id = cacheId(malId, episode);
  const fromMemory = memoryCache.get(id);
  if (fresh(fromMemory, now)) return fromMemory.segments;
  const stored = readStoredCache();
  if (fresh(stored[id], now)) {
    memoryCache.set(id, stored[id]);
    return stored[id].segments;
  }
  let segments: SkipSegment[] = [];
  try {
    const response = await fetchFn(skipTimesUrl(malId, episode), {
      credentials: 'omit',
      headers: { accept: 'application/json' },
      // Замер 2026-12-20: живой AniSkip отвечает за 0,65–1,1 с. Висящий
      // запрос не должен держать кнопку в неопределённости дольше 5 с.
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) {
      segments = parseSkipTimes(await response.json());
    } else if (response.status !== 404) {
      // 5xx и прочие сбои API — не «таймингов нет»: не кэшируем пустоту
      // на сутки, следующая серия попробует снова. 404 — честный пустой
      // ответ, он кэшируется ниже.
      return [];
    }
  } catch {
    // Сеть/таймаут — тоже не кэшируем: раньше один сбой прятал кнопку
    // пропуска на 24 часа из-за кэша пустого ответа.
    return [];
  }
  const entry: CacheEntry = { at: now, segments };
  memoryCache.set(id, entry);
  stored[id] = entry;
  writeStoredCache(stored);
  return segments;
}
