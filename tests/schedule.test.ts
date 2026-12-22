import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  displayVoiceNames, visibleDubLabel, visibleDubLabels, type ScheduleItem,
} from '../src/app/catalog';
import { isNeutralVoiceName } from '../src/ui/player/voice-label';
import {
  episodeTimingLabel, formatScheduleDayDate, formatScheduleTime,
  formatScheduleWeekday, groupByLocalDay, isLongRunning,
  isScheduleDayOpenByDefault, nextEpisodeLabel, nextUpcomingId,
  normalizeScheduleResponse, scheduleCountLabel, splitLongRunning,
} from '../src/app/schedule';

function item(partial: Partial<ScheduleItem>): ScheduleItem {
  return {
    shikimoriId: 1,
    titles: { ru: 'Тайтл', en: null, original: null },
    posterUrl: null,
    nextEpisodeAt: new Date(2026, 11, 22, 12).toISOString(),
    episodes: 12,
    episodesAired: 3,
    releases: [],
    ...partial,
  };
}

describe('schedule window', () => {
  // Локальное время: окно считается от начала сегодняшнего местного дня.
  const now = new Date(2026, 11, 22, 15, 30);
  const at = (dayOffset: number, hour = 12, minute = 0) => {
    const date = new Date(2026, 11, 22 + dayOffset, hour, minute);
    return date.toISOString();
  };

  it('past and farther than 7 days are hidden, boundaries exact', () => {
    const items = [
      item({ shikimoriId: 1, nextEpisodeAt: at(-1, 23, 59) }),
      item({ shikimoriId: 2, nextEpisodeAt: at(0, 0, 0) }),
      item({ shikimoriId: 3, nextEpisodeAt: at(0, 9, 0) }),
      item({ shikimoriId: 4, nextEpisodeAt: at(6, 23, 59) }),
      item({ shikimoriId: 5, nextEpisodeAt: at(7, 0, 0) }),
      item({ shikimoriId: 6, nextEpisodeAt: at(14) }),
      item({ shikimoriId: 7, nextEpisodeAt: 'not-a-date' }),
    ];
    const visible = [...groupByLocalDay(items, now).values()].flat()
      .map((i) => i.shikimoriId).sort((a, b) => a - b);
    expect(visible).toEqual([2, 3, 4]);
  });

  it('groups only visible items by local day, sorted inside the day', () => {
    const later = item({ shikimoriId: 10, nextEpisodeAt: at(1, 20) });
    const earlier = item({ shikimoriId: 11, nextEpisodeAt: at(1, 8) });
    const sameWeekdayNextWeek = item({ shikimoriId: 12, nextEpisodeAt: at(8, 8) });
    const groups = groupByLocalDay([later, earlier, sameWeekdayNextWeek], now);
    // 23 декабря 2026: среда, день 3.
    expect(groups.get(3)?.map((i) => i.shikimoriId)).toEqual([11, 10]);
    expect([...groups.values()].flat()).toHaveLength(2);
  });
});

describe('next episode label', () => {
  it('shows aired+1 while it fits the total', () => {
    expect(nextEpisodeLabel({ episodes: 12, episodesAired: 11 })).toBe('Серия 12 из 12');
    expect(nextEpisodeLabel({ episodes: 12, episodesAired: 0 })).toBe('Серия 1 из 12');
    expect(nextEpisodeLabel({ episodes: null, episodesAired: 4 })).toBe('Серия 5');
  });

  it('never shows a number above the total', () => {
    expect(nextEpisodeLabel({ episodes: 12, episodesAired: 12 })).toBe('Следующая серия');
    expect(nextEpisodeLabel({ episodes: 12, episodesAired: 20 })).toBe('Следующая серия');
    expect(nextEpisodeLabel({ episodes: 12, episodesAired: null })).toBe('Следующая серия');
  });
});

describe('visible dub labels', () => {
  it('keeps real dubs, drops internal names in any spelling, dedupes', () => {
    const releases = [
      { dubLabel: 'AniLiberty' },
      { dubLabel: ' aniliberty ' },
      { dubLabel: 'AnimeVost' },
      { dubLabel: 'AnimeLIB' },
      { dubLabel: 'AnimeGO' },
      { dubLabel: 'YummyAnime' },
      { dubLabel: 'yummy' },
      { dubLabel: null },
      { dubLabel: '   ' },
      { dubLabel: 'Студийная' },
      { dubLabel: 'студийная' },
      { dubLabel: 'Любительская' },
    ];
    expect(visibleDubLabels(releases)).toEqual(['AniLibria', 'AnimeVost', 'Любительская', 'Студийная']);
  });

  it('drops suffix, alternate-spelling and provider variants', () => {
    const internal = [
      // Контейнеры и провайдеры в любых написаниях.
      'АнимеЛиб', 'АнимеГо', 'ЯммиАниме', 'Кодик', 'Сибнет',
      'AnimeLIB.me', 'AnimeGO.me', 'YummyAnime.TV', 'yani.tv',
      'Kodik.info', 'kodikplayer.com', 'CDNVideoHub.com', 'sibnet.ru',
      'Studio Kodik', 'Kodik Player', 'Sibnet2',
      'Kodik', 'CDNVideoHub', 'CDN Video Hub', 'VideoHub', 'Sibnet',
    ];
    expect(visibleDubLabels(internal.map((dubLabel) => ({ dubLabel }))))
      .toEqual([]);
    // AniLibria и AnimeVost — студии: любое написание канонично.
    const studios = [
      'AniLibria', 'ANI-LIBRIA', 'Ani Libria', 'Анилибрия', 'Анилиберти',
      'AniLibria.TV', 'AniLiberty.TV', 'anilibria.top', 'AniLibria Team',
      'Team AniLibria', 'AniLiberty Dub', 'Анилибрия ТВ',
    ];
    expect(visibleDubLabels(studios.map((dubLabel) => ({ dubLabel }))))
      .toEqual(['AniLibria']);
    expect(visibleDubLabels(['АнимеВост', 'www.animevost.org', 'AnimeVost Online']
      .map((dubLabel) => ({ dubLabel })))).toEqual(['AnimeVost']);
  });

  it('visibleDubLabel is the shared single-label filter', () => {
    expect(visibleDubLabel('  Студийная  ')).toBe('Студийная');
    expect(visibleDubLabel('AniLibria.TV')).toBe('AniLibria');
    expect(visibleDubLabel('Kodik Player')).toBeNull();
    expect(visibleDubLabel('')).toBeNull();
    expect(visibleDubLabel(null)).toBeNull();
    expect(visibleDubLabel(undefined)).toBeNull();
  });

  it('keeps ordinary studios, including ones with .TV or similar words', () => {
    const studios = [
      'AniDUB', 'AniStar', 'SHIZA Project', 'SovetRomantica', 'Studio Band',
      'Dream Cast', 'LostFilm.TV', 'TVShows', 'Liberty Voice',
      'Anime Voice', 'Kodikova', 'Студийная', 'Любительская',
    ];
    expect(visibleDubLabels(studios.map((dubLabel) => ({ dubLabel }))))
      .toEqual([
        'AniDUB', 'SHIZA Project', 'Studio Band', 'Dream Cast',
        'Любительская', 'Студийная', 'Anime Voice', 'AniStar', 'Kodikova',
        'Liberty Voice', 'LostFilm', 'SovetRomantica', 'TVShows',
      ]);
  });
});

describe('display voice names for the player', () => {
  const names = (...list: string[]) => displayVoiceNames(list.map((name) => ({ name })));

  it('always shows the voice name: studios canonically, teams as-is', () => {
    expect(names('AniLiberty', 'AnimeVost', 'Студийная'))
      .toEqual(['AniLibria', 'AnimeVost', 'Студийная']);
    expect(names('AniLibria.TV', 'ANI-LIBRIA', 'Анилибрия', 'AniLiberty Team'))
      .toEqual(['AniLibria', 'AniLibria', 'AniLibria', 'AniLibria']);
    expect(names('animevost.org', 'АнимеВост', 'AnimeVost Online'))
      .toEqual(['AnimeVost', 'AnimeVost', 'AnimeVost']);
    expect(names('LostFilm.TV', 'AniDUB', 'SHIZA Project'))
      .toEqual(['LostFilm', 'AniDUB', 'SHIZA Project']);
    // Субтитры той же студии — отдельная подпись с тем же названием.
    expect(names('AniLiberty (субтитры)', 'AnimeVost (субтитры)'))
      .toEqual(['AniLibria (субтитры)', 'AnimeVost (субтитры)']);
  });

  it('containers and providers are never shown, fallback has no number', () => {
    expect(names('AnimeLIB', 'YummyAnime', 'Kodik', 'CDNVideoHub', 'Sibnet', 'AnimeGO'))
      .toEqual(Array(6).fill('Озвучка без названия'));
    expect(names('YummyAnime.TV', 'yani.tv', 'Kodik Player', ''))
      .toEqual(Array(4).fill('Озвучка без названия'));
    expect(names('AniLiberty', 'AnimeLIB'))
      .toEqual(['AniLibria', 'Озвучка без названия']);
  });

  it('cards and schedule show studios by name, containers hidden', () => {
    expect(visibleDubLabel('AniLibria')).toBe('AniLibria');
    expect(visibleDubLabel('AnimeVost')).toBe('AnimeVost');
    expect(visibleDubLabels([{ dubLabel: 'AniLiberty' }, { dubLabel: 'AniDUB' }]))
      .toEqual(['AniLibria', 'AniDUB']);
    // Составные подписи сводятся к студии.
    expect(visibleDubLabel('AniDUB (Kodik)')).toBe('AniDUB');
    expect(visibleDubLabel('Kodik / AniLibria')).toBe('AniLibria');
    expect(visibleDubLabels([{ dubLabel: 'AniLibria / AnimeVost' }]))
      .toEqual(['AniLibria', 'AnimeVost']);
  });

  it('unnamed fallback is recognised for labels without tautology', () => {
    expect(isNeutralVoiceName('Озвучка без названия')).toBe(true);
    expect(isNeutralVoiceName('Озвучка')).toBe(true);
    expect(isNeutralVoiceName('AniLibria')).toBe(false);
    expect(isNeutralVoiceName('Студийная')).toBe(false);
    expect(isNeutralVoiceName('Озвучка Band')).toBe(false);
  });
});

describe('schedule response normalization', () => {
  const raw = (partial: Record<string, unknown>) => ({
    shikimoriId: 1,
    titles: { ru: 'Тайтл', en: null, original: null },
    posterUrl: 'https://example.com/poster.jpg',
    nextEpisodeAt: '2026-12-22T12:00:00.000Z',
    episodes: 12,
    episodesAired: 3,
    releases: [{ source: 'hidden', sourceId: 'x', dubLabel: 'Студийная' }],
    ...partial,
  });

  it('drops broken records and strips releases', () => {
    const items = normalizeScheduleResponse({
      days: [
        { day: 1, items: [
          raw({ shikimoriId: 5 }),
          raw({ shikimoriId: 0 }),
          raw({ shikimoriId: '6' }),
          raw({ shikimoriId: 7, nextEpisodeAt: 'not-a-date' }),
          raw({ shikimoriId: 8, nextEpisodeAt: null }),
          null,
          'garbage',
        ] },
        { day: 2, items: 'not-an-array' },
        null,
      ],
    });
    expect(items.map((i) => i.shikimoriId)).toEqual([5]);
    expect(items[0].releases).toEqual([]);
  });

  it('tolerates a broken envelope', () => {
    expect(normalizeScheduleResponse(null)).toEqual([]);
    expect(normalizeScheduleResponse({})).toEqual([]);
    expect(normalizeScheduleResponse({ days: 'nope' })).toEqual([]);
    expect(normalizeScheduleResponse([])).toEqual([]);
  });

  it('cleans titles, poster and counts', () => {
    const [cleaned] = normalizeScheduleResponse({
      days: [{ day: 1, items: [raw({
        titles: { ru: '  Название  ', en: '   ', original: 42 },
        posterUrl: 'javascript:alert(1)',
        episodes: 12.9,
        episodesAired: -3,
      })] }],
    });
    expect(cleaned.titles).toEqual({ ru: 'Название', en: null, original: null });
    expect(cleaned.posterUrl).toBeNull();
    expect(cleaned.episodes).toBe(12);
    expect(cleaned.episodesAired).toBeNull();
  });

  it('dedupes by id keeping the nearest episode', () => {
    const items = normalizeScheduleResponse({
      days: [
        { day: 1, items: [raw({ shikimoriId: 9, nextEpisodeAt: '2026-12-24T12:00:00.000Z' })] },
        { day: 2, items: [raw({ shikimoriId: 9, nextEpisodeAt: '2026-12-23T12:00:00.000Z' })] },
      ],
    });
    expect(items).toHaveLength(1);
    expect(items[0].nextEpisodeAt).toBe('2026-12-23T12:00:00.000Z');
  });

  it('secondary sort: equal time by name, then id', () => {
    const items = normalizeScheduleResponse({
      days: [{ day: 1, items: [
        raw({ shikimoriId: 3, titles: { ru: 'Яблоко' } }),
        raw({ shikimoriId: 2, titles: { ru: 'Абрис' } }),
        raw({ shikimoriId: 1, titles: { ru: 'Абрис' } }),
        raw({ shikimoriId: 4, titles: { ru: 'Первый по времени' }, nextEpisodeAt: '2026-12-22T11:00:00.000Z' }),
      ] }],
    });
    expect(items.map((i) => i.shikimoriId)).toEqual([4, 1, 2, 3]);
  });
});

describe('long-running split', () => {
  it('threshold is max(aired, total) >= 52', () => {
    expect(isLongRunning({ episodes: 52, episodesAired: 3 })).toBe(true);
    expect(isLongRunning({ episodes: null, episodesAired: 52 })).toBe(true);
    expect(isLongRunning({ episodes: 51, episodesAired: 51 })).toBe(false);
    expect(isLongRunning({ episodes: null, episodesAired: null })).toBe(false);
    expect(isLongRunning({ episodes: 12, episodesAired: 100 })).toBe(true);
  });

  it('split keeps order inside groups', () => {
    const regularA = item({ shikimoriId: 1, episodes: 12 });
    const longA = item({ shikimoriId: 2, episodes: null, episodesAired: 80 });
    const regularB = item({ shikimoriId: 3, episodes: 24 });
    const longB = item({ shikimoriId: 4, episodes: 100, episodesAired: 5 });
    const { regular, longRunning } = splitLongRunning(
      [regularA, longA, regularB, longB],
    );
    expect(regular.map((i) => i.shikimoriId)).toEqual([1, 3]);
    expect(longRunning.map((i) => i.shikimoriId)).toEqual([2, 4]);
  });
});

describe('episode timing', () => {
  const now = new Date(2026, 11, 22, 15, 30);
  const at = (minutes: number) => new Date(now.getTime() + minutes * 60000)
    .toISOString();

  it('nearest upcoming is the earliest future episode', () => {
    const items = [
      item({ shikimoriId: 1, nextEpisodeAt: at(-10) }),
      item({ shikimoriId: 2, nextEpisodeAt: at(120) }),
      item({ shikimoriId: 3, nextEpisodeAt: at(30) }),
    ];
    expect(nextUpcomingId(items, now)).toBe(3);
    expect(nextUpcomingId([items[0]], now)).toBeNull();
    expect(nextUpcomingId([], now)).toBeNull();
  });

  it('past is вышла, nearest counts minutes up, others are silent', () => {
    const past = item({ shikimoriId: 1, nextEpisodeAt: at(0) });
    const nearest = item({ shikimoriId: 2, nextEpisodeAt: at(42) });
    const later = item({ shikimoriId: 3, nextEpisodeAt: at(300) });
    expect(episodeTimingLabel(past, now, 2)).toBe('вышла');
    expect(episodeTimingLabel(nearest, now, 2)).toBe('через 42 мин');
    expect(episodeTimingLabel(later, now, 2)).toBeNull();
    const soon = item({
      shikimoriId: 2,
      nextEpisodeAt: new Date(now.getTime() + 20000).toISOString(),
    });
    expect(episodeTimingLabel(soon, now, 2)).toBe('через 1 мин');
  });
});

describe('day header helpers', () => {
  it('today and tomorrow open by default', () => {
    expect([0, 1, 2, 6].map(isScheduleDayOpenByDefault))
      .toEqual([true, true, false, false]);
  });

  it('count label pluralizes', () => {
    expect(scheduleCountLabel(0)).toBe('0 серий');
    expect(scheduleCountLabel(1)).toBe('1 серия');
    expect(scheduleCountLabel(3)).toBe('3 серии');
    expect(scheduleCountLabel(11)).toBe('11 серий');
    expect(scheduleCountLabel(21)).toBe('21 серия');
    expect(scheduleCountLabel(22)).toBe('22 серии');
  });

  it('module formatters render time, date and weekday', () => {
    const date = new Date(2026, 11, 22, 9, 5);
    expect(formatScheduleTime(date)).toBe('09:05');
    expect(formatScheduleDayDate(date)).toBe('22 декабря');
    expect(formatScheduleWeekday(date)).toBe('Вторник');
  });
});

describe('internal names guard', () => {
  const internal = /AniLiberty|AnimeLIB|AnimeGO|YummyAnime/;

  it('meta description has no internal names', () => {
    const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8');
    const meta = html.match(/<meta name="description" content="([^"]*)"/);
    expect(meta).not.toBeNull();
    expect(meta?.[1]).not.toMatch(internal);
  });

  it('member pages and UI do not render source labels', () => {
    const roots = ['src/pages', 'src/ui'];
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (/\.tsx?$/.test(entry.name) && !entry.name.startsWith('Admin')) {
          const text = readFileSync(path, 'utf8');
          if (internal.test(text) || /\bsourceLabel\b|\bSOURCE_LABELS\b|\btitleSources\b/.test(text)) {
            offenders.push(path);
          }
        }
      }
    };
    for (const root of roots) walk(join(process.cwd(), root));
    expect(offenders).toEqual([]);
  });
});
