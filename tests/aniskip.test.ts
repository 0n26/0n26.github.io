import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  activeSkipSegment, fetchSkipSegments, loadSkipSegments, parseSkipTimes,
  skipTimesUrl,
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
      { kind: 'op', start: 3.221, end: 93.221, episodeLength: 1559.949 },
      { kind: 'ed', start: 1378.647, end: 1470, episodeLength: 1470.1013 },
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

describe('loadSkipSegments: приоритет родных таймингов озвучки', () => {
  it('родные сегменты выигрывают без внешнего запроса', async () => {
    const external = vi.fn(async () => [
      { kind: 'op' as const, start: 3, end: 93 },
    ]);
    const native = [
      { kind: 'op' as const, start: 12, end: 102, origin: 'episode' as const },
      { kind: 'ed' as const, start: 1320, end: 1410, origin: 'episode' as const },
    ];
    await expect(loadSkipSegments(native, external)).resolves.toEqual(native);
    expect(external).not.toHaveBeenCalled();
  });

  it('без родных сегментов — прежний внешний путь', async () => {
    const external = vi.fn(async () => [
      { kind: 'op' as const, start: 3, end: 93 },
    ]);
    await expect(loadSkipSegments(undefined, external)).resolves.toEqual([
      { kind: 'op', start: 3, end: 93 },
    ]);
    await expect(loadSkipSegments([], external)).resolves.toEqual([
      { kind: 'op', start: 3, end: 93 },
    ]);
    expect(external).toHaveBeenCalledTimes(2);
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

  it('реальные перекрытия AniSkip: эндинг в начале серии кнопкой не становится', () => {
    // Живые ответы 2026-12-20: Атака титанов ep.1 и Jujutsu Kaisen ep.1 —
    // mixed-ed в первой половине серии, рядом настоящий опенинг.
    const aot = [
      { kind: 'mixed-ed' as const, start: 24.4, end: 114.4, episodeLength: 1464 },
      { kind: 'op' as const, start: 47.4, end: 137.4, episodeLength: 1540 },
      { kind: 'mixed-op' as const, start: 75, end: 135, episodeLength: 1420 },
      { kind: 'ed' as const, start: 1342.8, end: 1430.6, episodeLength: 1447 },
    ];
    expect(activeSkipSegment(aot, 30, 1440)).toBeNull();
    expect(activeSkipSegment(aot, 60, 1440)?.kind).toBe('op');
    expect(activeSkipSegment(aot, 90, 1440)?.kind).toBe('op');
    expect(activeSkipSegment(aot, 1400, 1440)?.kind).toBe('ed');
    const jjk = [
      { kind: 'op' as const, start: 54.7, end: 145.1, episodeLength: 1435 },
      { kind: 'mixed-ed' as const, start: 224, end: 314, episodeLength: 1492 },
      { kind: 'ed' as const, start: 1338.3, end: 1428.3, episodeLength: 1435 },
    ];
    expect(activeSkipSegment(jjk, 260, 1435)).toBeNull();
  });

  it('перекрывающиеся варианты опенинга: чистый тип важнее смешанного', () => {
    // Фрирен ep.1 живой ответ: op 3–93 и mixed-op 59–149.
    const frieren = [
      { kind: 'op' as const, start: 3.2, end: 93.2, episodeLength: 1560 },
      { kind: 'mixed-op' as const, start: 58.7, end: 148.7, episodeLength: 1470 },
    ];
    expect(activeSkipSegment(frieren, 70, 1423)?.kind).toBe('op');
    expect(activeSkipSegment(frieren, 120, 1423)?.kind).toBe('mixed-op');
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

  it('сбой сети и 5xx не кэшируются пустотой на сутки', async () => {
    const flaky = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(new Response(JSON.stringify(FRIEREN_EP1)));
    expect(await fetchSkipSegments(52991, 3, flaky as never, 1000)).toEqual([]);
    expect(await fetchSkipSegments(52991, 3, flaky as never, 2000)).toHaveLength(2);
    expect(flaky).toHaveBeenCalledTimes(2);

    const fiveHundred = vi.fn()
      .mockResolvedValueOnce(new Response('err', { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(FRIEREN_EP1)));
    expect(await fetchSkipSegments(52991, 4, fiveHundred as never, 1000)).toEqual([]);
    expect(await fetchSkipSegments(52991, 4, fiveHundred as never, 2000)).toHaveLength(2);
    expect(fiveHundred).toHaveBeenCalledTimes(2);
  });
});
