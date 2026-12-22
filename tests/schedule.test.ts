import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  displayVoiceNames, visibleDubLabel, visibleDubLabels, type ScheduleItem,
} from '../src/app/catalog';
import { isNeutralVoiceName } from '../src/ui/player/voice-label';
import {
  groupByLocalDay, nextEpisodeLabel,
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
    expect(visibleDubLabels(releases)).toEqual(['Студийная', 'Любительская']);
  });

  it('drops suffix, alternate-spelling and provider variants', () => {
    const internal = [
      // Прежнее и альтернативные написания, разделители и регистр.
      'AniLibria', 'ANI-LIBRIA', 'Ani Libria', 'Анилибрия', 'Анилиберти',
      'АнимеВост', 'АнимеЛиб', 'АнимеГо', 'ЯммиАниме', 'Кодик', 'Сибнет',
      // Доменные суффиксы и адреса целиком.
      'AniLibria.TV', 'AniLiberty.TV', 'anilibria.top', 'www.animevost.org',
      'AnimeLIB.me', 'AnimeGO.me', 'YummyAnime.TV', 'yani.tv',
      'Kodik.info', 'kodikplayer.com', 'CDNVideoHub.com', 'sibnet.ru',
      // Служебные добавки вокруг внутреннего названия.
      'AniLibria Team', 'Team AniLibria', 'Studio Kodik', 'Kodik Player',
      'AniLiberty Dub', 'AnimeVost Online', 'Анилибрия ТВ', 'Sibnet2',
      // Провайдеры потока без суффиксов.
      'Kodik', 'CDNVideoHub', 'CDN Video Hub', 'VideoHub', 'Sibnet',
    ];
    expect(visibleDubLabels(internal.map((dubLabel) => ({ dubLabel }))))
      .toEqual([]);
  });

  it('visibleDubLabel is the shared single-label filter', () => {
    expect(visibleDubLabel('  Студийная  ')).toBe('Студийная');
    expect(visibleDubLabel('AniLibria.TV')).toBeNull();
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
      .toEqual(studios);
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
      .toEqual(['LostFilm.TV', 'AniDUB', 'SHIZA Project']);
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

  it('cards and schedule still hide studio source names', () => {
    // Ослабление только для плеера: visibleDubLabel прежний.
    expect(visibleDubLabel('AniLibria')).toBeNull();
    expect(visibleDubLabel('AnimeVost')).toBeNull();
    expect(visibleDubLabels([{ dubLabel: 'AniLiberty' }, { dubLabel: 'AniDUB' }]))
      .toEqual(['AniDUB']);
  });

  it('unnamed fallback is recognised for labels without tautology', () => {
    expect(isNeutralVoiceName('Озвучка без названия')).toBe(true);
    expect(isNeutralVoiceName('Озвучка')).toBe(true);
    expect(isNeutralVoiceName('AniLibria')).toBe(false);
    expect(isNeutralVoiceName('Студийная')).toBe(false);
    expect(isNeutralVoiceName('Озвучка Band')).toBe(false);
  });
});

describe('internal names guard', () => {
  const internal = /AniLiberty|AnimeVost|AnimeLIB|AnimeGO|YummyAnime/;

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
