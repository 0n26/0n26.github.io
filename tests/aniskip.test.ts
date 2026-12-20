import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  activeSkipSegment, fetchSkipSegments, parseSkipTimes, skipTimesUrl,
} from '../src/ui/player/aniskip';

// Живой ответ AniSkip для Фрирен (52991) серии 1, снят 2026-12-20.
const FRIEREN_EP1 = {
  found: true,
  results: [
    {
      interval: { startTime: 3.221, endTime: 93.221 },
      skipType: 'op',
      skipId: 'c2cacbe5-4247-4ed7-bb64-28e780daf975',
      episodeLength: 1559.949,
    },
    {
      interval: { startTime: 1378.647, endTime: 1470 },
      skipType: 'ed',
      skipId: 'e9803662-a5c8-4d65-ae68-34358621cc3e',
      episodeLength: 1470.1013,
    },
  ],
  message: 'Successfully found skip times',
  statusCode: 200,
};

describe('parseSkipTimes', () => {
  it('разбирает живой ответ Фрирен в сегменты op и ed', () => {
    expect(parseSkipTimes(FRIEREN_EP1)).toEqual([
      { kind: 'op', start: 3.221, end: 93.221 },
      { kind: 'ed', start: 1378.647, end: 1470 },
    ]);
  });

  it('found=false, мусор и битые интервалы дают пустой список', () => {
    expect(parseSkipTimes({ found: false, results: [] })).toEqual([]);
    expect(parseSkipTimes(null)).toEqual([]);
    expect(parseSkipTimes('nope')).toEqual([]);
    expect(parseSkipTimes({
      found: true,
      results: [
        { skipType: 'op', interval: { startTime: 90, endTime: 10 } },
        { skipType: 'unknown', interval: { startTime: 0, endTime: 90 } },
        { skipType: 'ed', interval: { startTime: -5, endTime: 90 } },
        { skipType: 'recap', interval: { startTime: 0, endTime: 900 } },
      ],
    })).toEqual([]);
  });
});

describe('activeSkipSegment', () => {
  const segments = parseSkipTimes(FRIEREN_EP1);

  it('кнопка только внутри сегмента', () => {
    expect(activeSkipSegment(segments, 2, 1423)).toBeNull();
    expect(activeSkipSegment(segments, 10, 1423)?.kind).toBe('op');
    expect(activeSkipSegment(segments, 93.221, 1423)).toBeNull();
    expect(activeSkipSegment(segments, 1400, 1423)?.kind).toBe('ed');
  });

  it('сегмент чужого разреза глубже середины опенингом не считается', () => {
    const late = [{ kind: 'op' as const, start: 900, end: 990 }];
    expect(activeSkipSegment(late, 950, 1423)).toBeNull();
    expect(activeSkipSegment(late, 950, null)?.kind).toBe('op');
  });
});

describe('fetchSkipSegments', () => {
  beforeEach(() => {
    const map = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => { map.set(k, String(v)); },
      removeItem: (k: string) => { map.delete(k); },
      clear: () => map.clear(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('URL запрашивает все типы сегментов без фильтра по длине', () => {
    const url = skipTimesUrl(52991, 1);
    expect(url).toContain('/v2/skip-times/52991/1?');
    expect(url).toContain('types[]=op');
    expect(url).toContain('types[]=ed');
    expect(url).toContain('episodeLength=0');
  });

  it('кэширует ответ и пустой ответ, второй раз в сеть не ходит', async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify(FRIEREN_EP1)));
    const first = await fetchSkipSegments(52991, 1, fetchFn as never, 1000);
    const second = await fetchSkipSegments(52991, 1, fetchFn as never, 2000);
    expect(first).toHaveLength(2);
    expect(second).toEqual(first);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    const emptyFetch = vi.fn(async () => new Response(
      JSON.stringify({ found: false, results: [] }), { status: 404 },
    ));
    expect(await fetchSkipSegments(1, 1, emptyFetch as never, 1000)).toEqual([]);
    expect(await fetchSkipSegments(1, 1, emptyFetch as never, 2000)).toEqual([]);
    expect(emptyFetch).toHaveBeenCalledTimes(1);
  });

  it('ошибка сети — честный откат пустым списком без исключения', async () => {
    const fetchFn = vi.fn(async () => { throw new Error('offline'); });
    await expect(fetchSkipSegments(52991, 2, fetchFn as never, 1000))
      .resolves.toEqual([]);
  });
});
