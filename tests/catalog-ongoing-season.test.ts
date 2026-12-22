// Онгоинги сезона без старого мусора и различимые дубли: пресет текущего
// сезона, все типы в фильтре, серии на карточке, релевантность поиска
// точное/префикс выше подстроки. Синтетика реального объёма каталога.
import { describe, expect, it } from 'vitest';
import {
  cardEpisodesLabel, type CanonicalTitle,
} from '../src/app/catalog';
import { filterCatalogItemsByFacets } from '../src/app/catalog-cache';
import {
  SEASON_ONGOING_EXCLUDED_TYPES, currentCatalogSeason, isSeasonOngoingTitle,
} from '../src/app/catalog-filter-options';
import { filterCatalogItems } from '../src/app/catalog-search';

function title(partial: Partial<CanonicalTitle>): CanonicalTitle {
  return {
    shikimoriId: 1,
    titles: { ru: 'Тайтл', en: 'Title', original: 'Title' },
    posterUrl: null, year: 2026, type: 'tv', genres: ['Драма'],
    rating: 8, status: 'ongoing', episodes: 12, episodesAired: 5,
    nextEpisodeAt: null, releases: [], ...partial,
  };
}

const ids = (list: CanonicalTitle[]) => list.map((t) => t.shikimoriId);
const DEC = new Date(2026, 11, 22);

describe('пресет онгоингов текущего сезона', () => {
  it('сезон по кварталам: декабрь — осень того же года', () => {
    expect(currentCatalogSeason(DEC)).toEqual(
      { name: 'Осень', year: 2026, label: 'Осень 2026' },
    );
    expect(currentCatalogSeason(new Date(2027, 0, 15)).label).toBe('Зима 2027');
    expect(currentCatalogSeason(new Date(2026, 3, 1)).label).toBe('Весна 2026');
    expect(currentCatalogSeason(new Date(2026, 6, 1)).label).toBe('Лето 2026');
  });

  it('старые PV/ONA с ongoing не попадают, свежие сериалы попадают', () => {
    const items = [
      title({ shikimoriId: 1 }),
      title({ shikimoriId: 2, type: 'pv', year: 2019, rating: 0 }),
      title({ shikimoriId: 3, type: 'ona', year: 2021, rating: 0 }),
      title({ shikimoriId: 4, type: 'pv' }),
      title({ shikimoriId: 5, type: 'cm' }),
      title({ shikimoriId: 6, type: 'music' }),
      title({ shikimoriId: 7, type: 'ona' }),
      title({ shikimoriId: 8, type: 'tv_special' }),
      title({ shikimoriId: 9, status: 'released' }),
      title({ shikimoriId: 10, status: 'anons' }),
      title({ shikimoriId: 11, year: 2025 }),
      title({ shikimoriId: 12, year: null }),
    ];
    expect(ids(items.filter((t) => isSeasonOngoingTitle(t, DEC))))
      .toEqual([1, 7, 8]);
    // Тот же результат через локальные фильтры страницы.
    expect(ids(filterCatalogItemsByFacets(items, {
      status: 'ongoing',
      year: String(currentCatalogSeason(DEC).year),
      excludeTypes: SEASON_ONGOING_EXCLUDED_TYPES,
    }))).toEqual([1, 7, 8]);
    // И через поиск с запросом внутри пресета.
    expect(ids(filterCatalogItems(items, {
      q: 'тайтл',
      status: 'ongoing',
      year: '2026',
      excludeTypes: SEASON_ONGOING_EXCLUDED_TYPES,
    }))).toEqual([1, 7, 8]);
  });

  it('все типы каталога выбираются фильтром по отдельности', () => {
    const types = ['tv', 'movie', 'ova', 'ona', 'special', 'tv_special', 'pv', 'cm', 'music'];
    const items = types.map((type, i) => title({ shikimoriId: i + 1, type }));
    for (const [i, type] of types.entries()) {
      expect(ids(filterCatalogItemsByFacets(items, { type }))).toEqual([i + 1]);
      expect(ids(filterCatalogItems(items, { q: 'тайтл', type }))).toEqual([i + 1]);
    }
  });

  it('синтетика реального объёма: 24 528 карточек, пресет без мусора', () => {
    const types = ['tv', 'movie', 'ova', 'ona', 'special', 'tv_special', 'pv', 'cm', 'music'];
    const items = Array.from({ length: 24_528 }, (_, i) => title({
      shikimoriId: i + 1,
      titles: { ru: `Тайтл ${i}`, en: `Title ${i}`, original: `Title ${i}` },
      year: 1990 + (i % 37),
      type: types[i % types.length],
      status: i % 3 ? 'released' : 'ongoing',
      rating: i % 7 ? 7 : 0,
    }));
    const preset = filterCatalogItemsByFacets(items, {
      status: 'ongoing', year: '2026',
      excludeTypes: SEASON_ONGOING_EXCLUDED_TYPES,
    });
    expect(preset.length).toBeGreaterThan(0);
    expect(preset.every((t) => isSeasonOngoingTitle(t, DEC))).toBe(true);
    expect(preset.some((t) => t.year !== 2026)).toBe(false);
  });
});

describe('релевантность поиска', () => {
  it('точное выше префикса, префикс выше подстроки, внутри уровня порядок снимка', () => {
    const items = [
      // Порядок снимка обратный релевантности: подстрока первой.
      title({
        shikimoriId: 1, rating: 9.9,
        titles: { ru: 'Супернаруто', en: null, original: null },
      }),
      title({
        shikimoriId: 2, rating: 9.8,
        titles: { ru: 'Боруто: Наруто', en: null, original: null },
      }),
      title({
        shikimoriId: 3, rating: 9.7,
        titles: { ru: 'Наруто: Ураганные хроники', en: null, original: null },
      }),
      title({
        shikimoriId: 4, rating: 9.6,
        titles: { ru: 'Наруто', en: null, original: null },
      }),
      title({
        shikimoriId: 5, rating: 9.5,
        titles: { ru: 'Наруто-кун', en: null, original: null },
      }),
    ];
    expect(ids(filterCatalogItems(items, { q: 'наруто' })))
      .toEqual([4, 3, 5, 2, 1]);
  });

  it('начало слова после пунктуации выше подстроки внутри слова', () => {
    const items = [
      title({
        shikimoriId: 1,
        titles: { ru: 'Супернаруто', en: null, original: null },
      }),
      title({
        shikimoriId: 2,
        titles: { ru: 'Боруто:Наруто', en: null, original: null },
      }),
      title({
        shikimoriId: 3,
        titles: { ru: 'Хроники-Наруто', en: null, original: null },
      }),
    ];
    expect(ids(filterCatalogItems(items, { q: 'наруто' }))).toEqual([2, 3, 1]);
  });

  it('точное совпадение в транслите тоже поднимается', () => {
    const items = [
      title({
        shikimoriId: 1,
        titles: { ru: 'Суперфрирен', en: 'Superfrieren', original: null },
      }),
      title({
        shikimoriId: 2,
        titles: { ru: 'Фрирен', en: 'Frieren', original: null },
      }),
    ];
    expect(ids(filterCatalogItems(items, { q: 'frieren' }))).toEqual([2, 1]);
    expect(ids(filterCatalogItems(items, { q: 'фрирен' }))).toEqual([2, 1]);
  });
});

describe('серии на карточке и различимые дубли', () => {
  it('онгоинг: вышедшие из запланированных', () => {
    expect(cardEpisodesLabel(title({}))).toBe('5 из 12 серий');
    expect(cardEpisodesLabel(title({ episodes: null }))).toBe('Вышло серий: 5');
    expect(cardEpisodesLabel(title({ episodesAired: null }))).toBe('12 серий');
    expect(cardEpisodesLabel(title({ episodesAired: 12 }))).toBe('12 серий');
    expect(cardEpisodesLabel(title({ episodes: null, episodesAired: null })))
      .toBeNull();
  });

  it('завершённый и анонс: итог/план, фильм и промо без бейджа', () => {
    expect(cardEpisodesLabel(title({
      status: 'released', episodes: 28, episodesAired: 27,
    }))).toBe('28 серий');
    expect(cardEpisodesLabel(title({
      status: 'anons', episodes: 1, episodesAired: null,
    }))).toBe('1 серия');
    expect(cardEpisodesLabel(title({
      status: 'released', episodes: 3, episodesAired: 3,
    }))).toBe('3 серии');
    for (const type of ['movie', 'pv', 'cm', 'music']) {
      expect(cardEpisodesLabel(title({ type, episodes: 1 }))).toBeNull();
    }
  });

  it('дубли одного названия различимы годом, типом и сериями', () => {
    const dupes = [
      title({ shikimoriId: 1, year: 2026, type: 'tv' }),
      title({
        shikimoriId: 2, year: 2026, type: 'tv_special',
        episodes: 1, episodesAired: 1,
      }),
      title({
        shikimoriId: 3, year: 2024, type: 'tv', status: 'released',
        episodes: 24, episodesAired: 24,
      }),
    ];
    const meta = dupes.map((t) => [t.year, t.type, cardEpisodesLabel(t)].join(' '));
    expect(new Set(meta).size).toBe(3);
    expect(meta).toEqual([
      '2026 tv 5 из 12 серий',
      '2026 tv_special 1 серия',
      '2024 tv 24 серии',
    ]);
  });
});
