// Рекомендации (0N2-114): локальный скоринг по снимку каталога, исключения,
// друзья, холодный старт, разнообразие, feedback и сортировка каталога.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSession } from '../src/app/api';
import type { CanonicalTitle } from '../src/app/catalog';
import {
  CATALOG_SORT_ITEMS, parseCatalogSort, sortCatalogItems,
} from '../src/app/catalog-sort';
import {
  buildHiddenFeedbackItems, buildRecommendations, deleteRecommendationFeedback,
  entryTasteWeight, feedbackDateLabel, feedbackKindLabel,
  filterHiddenFeedbackItems, friendsShelfEmptyState,
  fetchRecommendationSignals, friendEntryWeight, hiddenFeedbackCounts,
  normalizeRecommendationSignals, parseRecommendationsView,
  putRecommendationFeedback, removeFeedbackEntry, rollbackFeedbackDelete,
  rollbackFeedbackPut, upsertFeedbackEntry,
  type RecommendationSignals,
} from '../src/app/recommendations';
import { matchRoute, titleFor } from '../src/app/router';
import type { ListEntry, ListStatus } from '../src/app/social';

function title(partial: Partial<CanonicalTitle> & { shikimoriId: number }): CanonicalTitle {
  return {
    titles: { ru: `Тайтл ${partial.shikimoriId}`, en: null, original: null },
    posterUrl: null,
    year: 2020,
    type: 'tv',
    genres: ['Драма'],
    rating: 8,
    status: 'released',
    episodes: 12,
    episodesAired: 12,
    nextEpisodeAt: null,
    releases: [{
      source: 'aniliberty', sourceId: String(partial.shikimoriId),
      dubLabel: null, episodesTotal: 12, posterUrl: null,
      year: 2020, type: 'tv', updatedAt: null, scheduleDay: null,
    }],
    ...partial,
  };
}

function entry(
  shikimoriId: number,
  status: ListStatus,
  score: number | null = null,
): ListEntry {
  return {
    shikimoriId, status, episodes: 0, score, createdAt: null, updatedAt: null,
  };
}

function signals(partial: Partial<RecommendationSignals> = {}): RecommendationSignals {
  return { lists: [], feedback: [], friends: [], ...partial };
}

function shelfIds(
  result: ReturnType<typeof buildRecommendations>,
  id: string,
): number[] {
  return result.shelves.find((shelf) => shelf.id === id)!
    .items.map((item) => item.title.shikimoriId);
}

function allIds(result: ReturnType<typeof buildRecommendations>): number[] {
  return result.shelves.flatMap((shelf) => shelf.items.map((i) => i.title.shikimoriId));
}

const YEAR = 2026;

describe('recommendations: маршрут', () => {
  it('/recommendations — чистый маршрут с заголовком', () => {
    expect(matchRoute('/recommendations')).toBe('/recommendations');
    expect(matchRoute('/recommendations/')).toBe('/recommendations');
    expect(titleFor('/recommendations')).toContain('Рекомендации');
  });
});

describe('recommendations: веса вкуса', () => {
  it('completed/watching с высокой оценкой — позитив, dropped/низкая — негатив', () => {
    expect(entryTasteWeight(entry(1, 'completed', 10))).toBeGreaterThan(1);
    expect(entryTasteWeight(entry(1, 'watching', 9))).toBeGreaterThan(0.5);
    expect(entryTasteWeight(entry(1, 'completed'))).toBeGreaterThan(0);
    expect(entryTasteWeight(entry(1, 'completed', 3))).toBeLessThan(0);
    expect(entryTasteWeight(entry(1, 'watching', 4))).toBeLessThan(0);
    expect(entryTasteWeight(entry(1, 'dropped'))).toBeLessThan(-0.9);
    expect(entryTasteWeight(entry(1, 'dropped', 9))).toBeLessThan(0);
    expect(entryTasteWeight(entry(1, 'planned'))).toBeGreaterThan(0);
    expect(entryTasteWeight(entry(1, 'planned')))
      .toBeLessThan(entryTasteWeight(entry(1, 'watching')));
  });

  it('вклад друга: смотрит/высокая оценка — позитив, бросил/низкая — негатив', () => {
    expect(friendEntryWeight(entry(1, 'watching'))).toBeGreaterThan(0.5);
    expect(friendEntryWeight(entry(1, 'completed', 10)))
      .toBeGreaterThan(friendEntryWeight(entry(1, 'completed')));
    expect(friendEntryWeight(entry(1, 'dropped'))).toBeLessThan(0);
    expect(friendEntryWeight(entry(1, 'completed', 2))).toBeLessThan(0);
  });
});

describe('recommendations: исключения из всех витрин', () => {
  it('все свои статусы и feedback не попадают ни в одну витрину', () => {
    const statuses: ListStatus[] = ['watching', 'planned', 'completed', 'on_hold', 'dropped'];
    const catalog = [
      // Свои и feedback — самые рейтинговые и свежие, друзья их смотрят:
      // без исключений они заняли бы все витрины.
      ...statuses.map((_, i) => title({
        shikimoriId: i + 1, rating: 9.9, year: YEAR, status: 'ongoing',
      })),
      title({ shikimoriId: 10, rating: 9.8, year: YEAR, status: 'ongoing' }),
      title({ shikimoriId: 11, rating: 9.7, year: YEAR, status: 'ongoing' }),
      ...Array.from({ length: 30 }, (_, i) => title({
        shikimoriId: 100 + i, rating: 7 + (i % 10) / 10, year: 2010 + (i % 15),
        genres: [['Драма'], ['Комедия'], ['Экшен']][i % 3],
      })),
    ];
    const result = buildRecommendations(catalog, signals({
      lists: statuses.map((status, i) => entry(i + 1, status, 9)),
      feedback: [
        { shikimoriId: 10, kind: 'hidden' },
        { shikimoriId: 11, kind: 'not_interested' },
      ],
      friends: [{
        id: 'f1', username: 'anna', displayName: 'Анна', avatarUrl: null,
        entries: [entry(1, 'watching'), entry(2, 'watching'), entry(10, 'watching')],
      }],
    }), { currentYear: YEAR });
    const ids = allIds(result);
    for (const excluded of [1, 2, 3, 4, 5, 10, 11]) {
      expect(ids, `исключён ${excluded}`).not.toContain(excluded);
    }
    expect(ids.length).toBeGreaterThan(0);
  });

  it('planned не рекомендуется повторно, даже если жанры любимые', () => {
    const catalog = [
      title({ shikimoriId: 1, genres: ['Драма'] }),
      title({ shikimoriId: 2, genres: ['Драма'], rating: 9.9 }),
      title({ shikimoriId: 3, genres: ['Драма'], rating: 7 }),
    ];
    const result = buildRecommendations(catalog, signals({
      lists: [entry(1, 'completed', 10), entry(2, 'planned')],
    }), { currentYear: YEAR });
    expect(allIds(result)).not.toContain(2);
    expect(shelfIds(result, 'personal')).toContain(3);
  });
});

describe('recommendations: персональный скоринг', () => {
  it('любимый жанр обгоняет чужой при меньшем рейтинге, причина называет жанр', () => {
    const catalog = [
      title({ shikimoriId: 1, genres: ['Драма'] }),
      title({ shikimoriId: 2, genres: ['Драма'], rating: 7.5 }),
      title({ shikimoriId: 3, genres: ['Экшен'], rating: 9.2 }),
    ];
    const result = buildRecommendations(catalog, signals({
      lists: [entry(1, 'completed', 10)],
    }), { currentYear: YEAR, limit: 2 });
    expect(result.coldStart).toBeNull();
    expect(shelfIds(result, 'personal')[0]).toBe(2);
    const personal = result.shelves[0];
    expect(personal.items[0].reason).toContain('Драма');
    expect(result.topGenres).toContain('Драма');
  });

  it('брошенное и низкая оценка штрафуют жанр', () => {
    const catalog = [
      title({ shikimoriId: 1, genres: ['Ужасы'] }),
      title({ shikimoriId: 2, genres: ['Комедия'] }),
      title({ shikimoriId: 3, genres: ['Ужасы'], rating: 9.5 }),
      title({ shikimoriId: 4, genres: ['Комедия'], rating: 7.2 }),
      title({ shikimoriId: 5, genres: ['Экшен'], rating: 7.5 }),
    ];
    const result = buildRecommendations(catalog, signals({
      lists: [entry(1, 'dropped'), entry(2, 'completed', 9)],
    }), { currentYear: YEAR, limit: 2 });
    expect(shelfIds(result, 'personal')[0]).toBe(4);
    expect(shelfIds(result, 'personal')).not.toContain(3);
  });

  it('«не интересно» штрафует жанры в пересчёте, «скрыть» — нет', () => {
    const catalog = [
      title({ shikimoriId: 1, genres: ['Драма'] }),
      title({ shikimoriId: 2, genres: ['Драма'], rating: 8.6 }),
      title({ shikimoriId: 3, genres: ['Драма'], rating: 8.5 }),
      title({ shikimoriId: 4, genres: ['Комедия'], rating: 8.4 }),
    ];
    const base = signals({ lists: [entry(1, 'completed', 8)] });
    const before = buildRecommendations(catalog, base, { currentYear: YEAR, limit: 2 });
    expect(shelfIds(before, 'personal')[0]).toBe(2);

    const notInterested = buildRecommendations(catalog, signals({
      ...base,
      feedback: [{ shikimoriId: 2, kind: 'not_interested' }],
    }), { currentYear: YEAR, limit: 2 });
    // Драма просела: комедия обогнала оставшуюся драму.
    expect(shelfIds(notInterested, 'personal')[0]).toBe(4);
    expect(allIds(notInterested)).not.toContain(2);

    const hidden = buildRecommendations(catalog, signals({
      ...base,
      feedback: [{ shikimoriId: 2, kind: 'hidden' }],
    }), { currentYear: YEAR, limit: 2 });
    // Скрытие убирает только сам тайтл, жанр не страдает.
    expect(shelfIds(hidden, 'personal')[0]).toBe(3);
    expect(allIds(hidden)).not.toContain(2);
  });
});

describe('recommendations: друзья', () => {
  it('причина с именем и числом друзей, только присланные entries', () => {
    const catalog = [
      title({ shikimoriId: 1, genres: ['Драма'] }),
      title({ shikimoriId: 2, genres: ['Комедия'], rating: 7 }),
      title({ shikimoriId: 3, genres: ['Комедия'], rating: 7 }),
      title({ shikimoriId: 4, genres: ['Комедия'], rating: 9.9 }),
      // Заполнители любимого жанра: персональная витрина занимает их,
      // а не тайтлы друзей (дедуп между витринами).
      ...Array.from({ length: 10 }, (_, i) => title({
        shikimoriId: 10 + i, genres: ['Драма'], rating: 8.5,
      })),
    ];
    const result = buildRecommendations(catalog, signals({
      lists: [entry(1, 'completed', 9)],
      friends: [
        {
          id: 'f1', username: 'anna', displayName: 'Анна', avatarUrl: null,
          entries: [entry(2, 'watching'), entry(3, 'completed', 10), entry(999, 'watching')],
        },
        {
          id: 'f2', username: 'boris', displayName: null, avatarUrl: null,
          entries: [entry(2, 'watching'), entry(3, 'dropped')],
        },
        {
          id: 'f3', username: 'vera', displayName: 'Вера', avatarUrl: null,
          entries: [entry(2, 'planned')],
        },
      ],
    }), { currentYear: YEAR, limit: 4 });
    const friends = result.shelves.find((shelf) => shelf.id === 'friends')!;
    const two = friends.items.find((item) => item.title.shikimoriId === 2);
    expect(two).toBeDefined();
    expect(two!.friendCount).toBe(3);
    expect(two!.reason).toContain('3 друга');
    expect(two!.reason).toContain('Анна');
    // Тайтл без сигнала друзей в витрину друзей не попадает, тайтл вне
    // каталога (999) не выдумывается.
    expect(shelfIds(result, 'friends')).not.toContain(4);
    expect(allIds(result)).not.toContain(999);
  });

  it('брошенное другом не рекомендуется в витрине друзей', () => {
    const catalog = [
      title({ shikimoriId: 1, rating: 9.9 }),
      title({ shikimoriId: 2, rating: 7 }),
    ];
    const result = buildRecommendations(catalog, signals({
      friends: [{
        id: 'f1', username: 'anna', displayName: 'Анна', avatarUrl: null,
        entries: [entry(1, 'dropped'), entry(2, 'completed', 3)],
      }],
    }), { currentYear: YEAR });
    expect(shelfIds(result, 'friends')).toEqual([]);
  });
});

describe('recommendations: холодный старт, популярное, новинки', () => {
  const catalog = Array.from({ length: 60 }, (_, i) => title({
    shikimoriId: i + 1,
    rating: 6 + (i % 40) / 10,
    year: 2000 + (i % 27),
    genres: [['Драма'], ['Комедия'], ['Экшен'], ['Фэнтези']][i % 4],
    type: i % 5 === 0 ? 'movie' : 'tv',
  }));

  it('без списков персональная витрина — популярное/новинки с честной причиной', () => {
    const result = buildRecommendations(catalog, signals(), {
      currentYear: YEAR, limit: 6,
    });
    expect(result.coldStart).toBe('no-lists');
    const personal = result.shelves[0];
    expect(personal.items).toHaveLength(6);
    for (const item of personal.items) {
      // Причина не дублирует бейдж рейтинга и год из меты карточки.
      expect(item.reason).toMatch(/Высокие оценки|Недавний выход/);
      expect(item.reason).not.toMatch(/\d/);
    }
    // Страница не пустая и витрины не дублируют друг друга.
    const ids = allIds(result);
    expect(new Set(ids).size).toBe(ids.length);
    expect(shelfIds(result, 'popular').length).toBeGreaterThan(0);
    expect(shelfIds(result, 'new').length).toBeGreaterThan(0);
  });

  it('списки вне каталога — тоже честный холодный старт', () => {
    const result = buildRecommendations(catalog, signals({
      lists: [entry(424242, 'completed', 10)],
    }), { currentYear: YEAR, limit: 4 });
    expect(result.coldStart).toBe('no-profile');
    expect(result.shelves[0].items.length).toBeGreaterThan(0);
  });

  it('популярное — по рейтингу, новинки — по году, причины на месте', () => {
    const small = [
      title({ shikimoriId: 1, rating: 9.5, year: 2010 }),
      title({ shikimoriId: 2, rating: 7, year: YEAR, status: 'ongoing' }),
      title({ shikimoriId: 3, rating: 8, year: 2024 }),
      title({ shikimoriId: 4, rating: null, year: 2025 }),
    ];
    const result = buildRecommendations(small, signals({
      lists: [entry(3, 'completed', 9)],
    }), { currentYear: YEAR, limit: 1 });
    // Дедуп: персональная забрала один тайтл, остальные витрины — другие.
    const ids = allIds(result);
    expect(new Set(ids).size).toBe(ids.length);
    const popular = result.shelves.find((shelf) => shelf.id === 'popular')!;
    if (popular.items.length > 0) {
      expect(popular.items[0].reason).toContain('оценки зрителей');
      expect(popular.items[0].reason).not.toMatch(/\d/);
    }
    const fresh = result.shelves.find((shelf) => shelf.id === 'new')!;
    if (fresh.items.length > 0) {
      expect(fresh.items[0].reason)
        .toMatch(/Новые серии|Выход ещё впереди|самых свежих/);
      expect(fresh.items[0].reason).not.toMatch(/\d{4}/);
    }
  });
});

describe('recommendations: анонсы и доступность новинок', () => {
  it('анонс с будущим годом и топ-рейтингом вне всех основных витрин', () => {
    const catalog = [
      title({ shikimoriId: 1, genres: ['Драма'], rating: 9 }),
      // Анонс: любимый жанр, друг планирует, год впереди, рейтинг топ.
      title({
        shikimoriId: 2, genres: ['Драма'], rating: 10, year: YEAR + 1,
        status: 'anons', releases: [],
      }),
      ...Array.from({ length: 20 }, (_, i) => title({
        shikimoriId: 100 + i, rating: 7 + (i % 10) / 10,
        year: 2015 + (i % 10), genres: [['Драма'], ['Комедия']][i % 2],
      })),
    ];
    const result = buildRecommendations(catalog, signals({
      lists: [entry(1, 'completed', 10)],
      friends: [{
        id: 'f1', username: 'anna', displayName: 'Анна', avatarUrl: null,
        entries: [entry(2, 'planned')],
      }],
    }), { currentYear: YEAR, limit: 6 });
    for (const shelf of result.shelves.filter((x) => x.id !== 'upcoming')) {
      expect(shelf.items.map((item) => item.title.shikimoriId), shelf.id)
        .not.toContain(2);
      expect(shelf.items.every((item) => item.title.status !== 'anons'), shelf.id)
        .toBe(true);
    }
    expect(shelfIds(result, 'upcoming')).toContain(2);
  });

  it('холодный старт тоже без анонсов', () => {
    const catalog = [
      title({
        shikimoriId: 1, rating: 10, year: YEAR + 1, status: 'anons', releases: [],
      }),
      ...Array.from({ length: 20 }, (_, i) => title({
        shikimoriId: 100 + i, rating: 7 + (i % 10) / 10, year: YEAR - (i % 3),
      })),
    ];
    const result = buildRecommendations(catalog, signals(), {
      currentYear: YEAR, limit: 6,
    });
    expect(result.coldStart).toBe('no-lists');
    for (const shelf of result.shelves.filter((x) => x.id !== 'upcoming')) {
      expect(shelf.items.map((item) => item.title.shikimoriId), shelf.id)
        .not.toContain(1);
    }
    expect(shelfIds(result, 'upcoming')).toContain(1);
  });

  it('«Новинки» только с релизами: свежий без релизов не попадает', () => {
    const catalog = [
      title({ shikimoriId: 1, rating: 9.9, year: YEAR, status: 'ongoing', releases: [] }),
      title({ shikimoriId: 2, rating: 7, year: YEAR - 1, status: 'released' }),
      title({
        shikimoriId: 3, rating: 7.5, year: YEAR, status: 'ongoing',
        genres: ['Комедия'],
      }),
      // Заполнители занимают персональную и популярную витрины, чтобы
      // дедуп не забрал свежий доступный тайтл раньше «Новинок».
      ...Array.from({ length: 20 }, (_, i) => title({
        shikimoriId: 100 + i, rating: 9, year: 2010,
      })),
    ];
    const result = buildRecommendations(catalog, signals({
      lists: [entry(2, 'completed', 9)],
    }), { currentYear: YEAR, limit: 6 });
    const fresh = shelfIds(result, 'new');
    expect(fresh).not.toContain(1);
    expect(fresh).toContain(3);
  });
});

describe('recommendations: витрина «Скоро выйдет»', () => {
  const anons = (partial: Partial<CanonicalTitle> & { shikimoriId: number }) => title({
    status: 'anons', releases: [], rating: 7, genres: ['Комедия'], ...partial,
  });

  it('последняя витрина, только анонсы, ближайший год раньше далёкого сильного', () => {
    const catalog = [
      title({ shikimoriId: 1, genres: ['Драма'], rating: 9 }),
      anons({ shikimoriId: 2, year: YEAR + 1 }),
      // 2028 с максимальными сигналами: жанр, рейтинг, друг планирует.
      anons({ shikimoriId: 3, year: YEAR + 2, genres: ['Драма'], rating: 10 }),
      anons({ shikimoriId: 4, year: YEAR }),
      ...Array.from({ length: 20 }, (_, i) => title({
        shikimoriId: 100 + i, rating: 8, year: 2015 + (i % 10),
      })),
    ];
    const result = buildRecommendations(catalog, signals({
      lists: [entry(1, 'completed', 10)],
      friends: [{
        id: 'f1', username: 'anna', displayName: 'Анна', avatarUrl: null,
        entries: [entry(3, 'planned')],
      }],
    }), { currentYear: YEAR, limit: 12 });
    expect(result.shelves[result.shelves.length - 1].id).toBe('upcoming');
    const upcoming = shelfIds(result, 'upcoming');
    expect(upcoming).toEqual(expect.arrayContaining([2, 3, 4]));
    expect(upcoming.indexOf(2)).toBeLessThan(upcoming.indexOf(3));
    expect(upcoming.indexOf(4)).toBeLessThan(upcoming.indexOf(3));
    const shelf = result.shelves.find((x) => x.id === 'upcoming')!;
    expect(shelf.title).toBe('Скоро выйдет');
    expect(shelf.items.every((item) => item.title.status === 'anons')).toBe(true);
    for (const item of shelf.items) {
      expect(item.reason).toContain('Выход ещё впереди');
    }
    const ids = allIds(result);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('без года только сильные сигналы: жанр, друг или рейтинг', () => {
    const catalog = [
      title({ shikimoriId: 1, genres: ['Драма'], rating: 9 }),
      anons({ shikimoriId: 2, year: null }),
      anons({ shikimoriId: 3, year: null, genres: ['Драма'] }),
      anons({ shikimoriId: 4, year: null, rating: 9 }),
      anons({ shikimoriId: 5, year: null }),
      anons({ shikimoriId: 6, year: YEAR - 3 }),
      anons({ shikimoriId: 7, year: YEAR + 5 }),
    ];
    const result = buildRecommendations(catalog, signals({
      lists: [entry(1, 'completed', 10)],
      friends: [{
        id: 'f1', username: 'anna', displayName: 'Анна', avatarUrl: null,
        entries: [entry(5, 'planned')],
      }],
    }), { currentYear: YEAR, limit: 12 });
    const upcoming = shelfIds(result, 'upcoming');
    expect(upcoming).toEqual(expect.arrayContaining([3, 4, 5]));
    expect(upcoming).not.toContain(2);
    expect(upcoming).not.toContain(6);
    expect(upcoming).not.toContain(7);
    const shelf = result.shelves.find((x) => x.id === 'upcoming')!;
    const byFriend = shelf.items.find((item) => item.title.shikimoriId === 5)!;
    expect(byFriend.reason).toContain('Анна');
    expect(byFriend.reason).toContain('год пока не объявлен');
    expect(byFriend.friendCount).toBe(1);
  });

  it('скрытые, не интересно и свои списки убирают анонс как везде', () => {
    const catalog = [
      title({ shikimoriId: 1, genres: ['Драма'], rating: 9 }),
      anons({ shikimoriId: 2, year: YEAR + 1, genres: ['Драма'] }),
      anons({ shikimoriId: 3, year: YEAR + 1, genres: ['Драма'] }),
      anons({ shikimoriId: 4, year: YEAR + 1, genres: ['Драма'] }),
      anons({ shikimoriId: 5, year: YEAR + 1, genres: ['Драма'] }),
    ];
    const result = buildRecommendations(catalog, signals({
      lists: [entry(1, 'completed', 10), entry(4, 'planned')],
      feedback: [
        { shikimoriId: 2, kind: 'hidden' },
        { shikimoriId: 3, kind: 'not_interested' },
      ],
    }), { currentYear: YEAR, limit: 12 });
    expect(shelfIds(result, 'upcoming')).toEqual([5]);
  });
});

describe('recommendations: разнообразие и дедуп', () => {
  it('штраф за повтор жанров пропускает другой жанр в топ', () => {
    const catalog = [
      title({ shikimoriId: 1, genres: ['Драма'] }),
      title({ shikimoriId: 2, genres: ['Комедия'] }),
      title({ shikimoriId: 3, genres: ['Драма'], rating: 8.6 }),
      title({ shikimoriId: 4, genres: ['Драма'], rating: 8.55 }),
      title({ shikimoriId: 5, genres: ['Драма'], rating: 8.5 }),
      title({ shikimoriId: 6, genres: ['Комедия'], rating: 8.45 }),
    ];
    const result = buildRecommendations(catalog, signals({
      lists: [entry(1, 'completed', 10), entry(2, 'completed', 9)],
    }), { currentYear: YEAR, limit: 3 });
    const personal = shelfIds(result, 'personal');
    expect(personal).toContain(6);
    expect(personal.filter((id) => [3, 4, 5].includes(id)).length).toBeLessThan(3);
  });

  it('тайтл не повторяется между витринами', () => {
    const catalog = Array.from({ length: 80 }, (_, i) => title({
      shikimoriId: i + 1,
      rating: 9.9 - i / 100,
      year: YEAR - (i % 3),
      status: 'ongoing',
      genres: [['Драма'], ['Комедия']][i % 2],
    }));
    const result = buildRecommendations(catalog, signals({
      lists: [entry(80, 'completed', 10)],
      friends: [{
        id: 'f1', username: 'anna', displayName: 'Анна', avatarUrl: null,
        entries: catalog.slice(0, 20).map((t) => entry(t.shikimoriId, 'watching')),
      }],
    }), { currentYear: YEAR, limit: 8 });
    const ids = allIds(result);
    expect(new Set(ids).size).toBe(ids.length);
    for (const shelf of result.shelves) {
      // Анонсов в каталоге нет: «Скоро выйдет» честно пустая.
      expect(shelf.items.length, shelf.id).toBe(shelf.id === 'upcoming' ? 0 : 8);
    }
  });
});

describe('recommendations: масштаб', () => {
  it('12k тайтлов: витрины полные, исключения соблюдены', () => {
    const genres = ['Драма', 'Комедия', 'Экшен', 'Фэнтези', 'Романтика', 'Триллер'];
    const catalog = Array.from({ length: 12_000 }, (_, i) => title({
      shikimoriId: i + 1,
      rating: 5 + ((i * 37) % 50) / 10,
      year: 1980 + (i % 47),
      genres: [genres[i % genres.length], genres[(i + 2) % genres.length]],
      type: i % 7 === 0 ? 'movie' : 'tv',
      status: i % 11 === 0 ? 'ongoing' : 'released',
    }));
    const lists = Array.from({ length: 200 }, (_, i) => entry(
      i * 50 + 1,
      i % 5 === 0 ? 'dropped' : 'completed',
      5 + (i % 6),
    ));
    const result = buildRecommendations(catalog, signals({
      lists,
      feedback: [{ shikimoriId: 2, kind: 'not_interested' }],
      friends: Array.from({ length: 20 }, (_, f) => ({
        id: `f${f}`, username: `friend${f}`, displayName: null, avatarUrl: null,
        entries: Array.from({ length: 100 }, (_, i) => entry(
          ((f * 100 + i) * 13) % 12_000 + 1, 'watching',
        )),
      })),
    }), { currentYear: YEAR, limit: 12 });
    const excluded = new Set([...lists.map((e) => e.shikimoriId), 2]);
    const ids = allIds(result);
    expect(ids).toHaveLength(48);
    expect(new Set(ids).size).toBe(48);
    for (const id of ids) expect(excluded.has(id)).toBe(false);
    for (const shelf of result.shelves) {
      for (const item of shelf.items) expect(item.reason.length).toBeGreaterThan(0);
    }
  });
});

describe('recommendations: нормализация сигналов', () => {
  it('мусор отбрасывается, дубли схлопываются, последняя feedback побеждает', () => {
    const normalized = normalizeRecommendationSignals({
      lists: [
        { shikimoriId: 1, status: 'completed', episodes: 12, score: 9 },
        { shikimoriId: '2', status: 'watching', episodes: 3, score: null },
        { shikimoriId: 3, status: 'bogus' },
        null,
      ],
      feedback: [
        {
          shikimoriId: 5, kind: 'hidden',
          createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z',
        },
        {
          shikimoriId: 5, kind: 'not_interested',
          createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-20T12:30:00.000Z',
        },
        { shikimoriId: 6, kind: 'whatever' },
        { shikimoriId: -1, kind: 'hidden' },
        { shikimoriId: 7, kind: 'hidden', createdAt: 'мусор', updatedAt: 42 },
      ],
      friends: [
        {
          id: 'f1', username: 'anna', displayName: 'Анна', avatarUrl: 'https://x/y.png',
          entries: [{ shikimoriId: 7, status: 'watching', episodes: 1, score: null }],
        },
        { id: 'f1', username: 'anna2', displayName: null, avatarUrl: 'javascript:alert(1)', entries: [] },
        { username: 'no-id', entries: [] },
        null,
      ],
    });
    expect(normalized.lists.map((e) => e.shikimoriId)).toEqual([1, 2]);
    expect(normalized.feedback).toEqual([
      {
        shikimoriId: 5, kind: 'not_interested',
        createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-20T12:30:00.000Z',
      },
      // Мусорные даты не выдумываются: запись жива, дат нет.
      { shikimoriId: 7, kind: 'hidden', createdAt: null, updatedAt: null },
    ]);
    expect(normalized.friends).toHaveLength(1);
    expect(normalized.friends[0].username).toBe('anna2');
    expect(normalized.friends[0].avatarUrl).toBeNull();
    expect(normalizeRecommendationSignals(null)).toEqual({
      lists: [], feedback: [], friends: [],
    });
  });
});

describe('recommendations: API-клиент', () => {
  const fetchMock = vi.fn();

  function memoryStorage(): Storage {
    const map = new Map<string, string>();
    return {
      get length() { return map.size; },
      clear: () => map.clear(),
      getItem: (k) => map.get(k) ?? null,
      key: (i) => [...map.keys()][i] ?? null,
      removeItem: (k) => { map.delete(k); },
      setItem: (k, v) => { map.set(k, String(v)); },
    };
  }

  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage());
    vi.stubGlobal('sessionStorage', memoryStorage());
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    saveSession({
      sessionToken: 'tok-1',
      user: { id: 'u1', username: 'nikita', avatarUrl: null, role: 'member' },
    });
    fetchMock.mockImplementation(() => Promise.resolve(new Response(
      JSON.stringify({ lists: [], feedback: [], friends: [], ok: true }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('signals GET, feedback PUT/DELETE по контракту с авторизацией', async () => {
    await fetchRecommendationSignals();
    expect(new URL(fetchMock.mock.calls[0][0]).pathname)
      .toBe('/api/me/recommendations/signals');
    expect(fetchMock.mock.calls[0][1].headers.authorization).toContain('Bearer ');

    await putRecommendationFeedback(52991, 'not_interested');
    expect(new URL(fetchMock.mock.calls[1][0]).pathname)
      .toBe('/api/me/recommendations/feedback/52991');
    expect(fetchMock.mock.calls[1][1].method).toBe('PUT');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body))
      .toEqual({ kind: 'not_interested' });

    // Ответ PUT с серверной записью: timestamps не теряются.
    fetchMock.mockImplementationOnce(() => Promise.resolve(new Response(
      JSON.stringify({
        feedback: {
          shikimoriId: 52991, kind: 'hidden',
          createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-20T10:00:00.000Z',
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )));
    await expect(putRecommendationFeedback(52991, 'hidden')).resolves.toEqual({
      shikimoriId: 52991, kind: 'hidden',
      createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-20T10:00:00.000Z',
    });

    await deleteRecommendationFeedback(52991);
    expect(new URL(fetchMock.mock.calls[3][0]).pathname)
      .toBe('/api/me/recommendations/feedback/52991');
    expect(fetchMock.mock.calls[3][1].method).toBe('DELETE');
  });
});

describe('catalog-sort', () => {
  const items = [
    title({
      shikimoriId: 1, rating: 8.5, year: 2020,
      titles: { ru: 'Бета', en: null, original: null },
    }),
    title({
      shikimoriId: 2, rating: null, year: 2024,
      titles: { ru: 'Альфа', en: null, original: null },
    }),
    title({
      shikimoriId: 3, rating: 9.1, year: null,
      titles: { ru: 'Гамма', en: null, original: null },
    }),
    title({
      shikimoriId: 4, rating: 8.5, year: 2022,
      titles: { ru: 'Дельта', en: null, original: null },
    }),
  ];
  const ids = (list: CanonicalTitle[]) => list.map((t) => t.shikimoriId);

  it('default — порядок снимка без копии, мусорный параметр — default', () => {
    expect(sortCatalogItems(items, 'default')).toBe(items);
    expect(parseCatalogSort('rating')).toBe('rating');
    expect(parseCatalogSort('year-desc')).toBe('year-desc');
    expect(parseCatalogSort('bogus')).toBe('default');
    expect(parseCatalogSort(null)).toBe('default');
    expect(parseCatalogSort(undefined)).toBe('default');
  });

  it('название сортировки по умолчанию объясняет порядок без подсказки', () => {
    expect(CATALOG_SORT_ITEMS.find((i) => i.value === 'default')?.label)
      .toBe('Сначала с высоким рейтингом');
  });

  it('рейтинг по убыванию, null в конце, тай-брейк по году', () => {
    expect(ids(sortCatalogItems(items, 'rating'))).toEqual([3, 4, 1, 2]);
  });

  it('рейтинг 0 — отсутствие рейтинга: в конце, как null, а не перед ним', () => {
    const withZero = [
      title({
        shikimoriId: 5, rating: 0, year: 2025,
        titles: { ru: 'Эпсилон', en: null, original: null },
      }),
      title({
        shikimoriId: 6, rating: 0.5, year: 2000,
        titles: { ru: 'Дзета', en: null, original: null },
      }),
      ...items,
    ];
    // 0.5 — настоящий рейтинг и идёт раньше безрейтинговых; 0 и null
    // между собой разрешаются годом (2025 раньше 2024).
    expect(ids(sortCatalogItems(withZero, 'rating'))).toEqual([3, 4, 1, 6, 5, 2]);
  });

  it('год новые/старые, null всегда в конце', () => {
    expect(ids(sortCatalogItems(items, 'year-desc'))).toEqual([2, 4, 1, 3]);
    expect(ids(sortCatalogItems(items, 'year-asc'))).toEqual([1, 4, 2, 3]);
  });

  it('по названию (русская локаль), исходный массив не мутируется', () => {
    expect(ids(sortCatalogItems(items, 'title'))).toEqual([2, 1, 3, 4]);
    expect(ids(items)).toEqual([1, 2, 3, 4]);
  });
});


describe('friendsShelfEmptyState', () => {
  it('нет друзей: текст про отсутствие друзей и переход «Найти друзей»', () => {
    const empty = friendsShelfEmptyState(0);
    expect(empty.title).toContain('нет друзей');
    expect(empty.actionLabel).toBe('Найти друзей');
    expect(empty.actionHref).toBe('/members');
  });

  it('друзья есть, но ничего не смотрят: другой текст, тот же переход', () => {
    const empty = friendsShelfEmptyState(3);
    expect(empty.title).toContain('ничего не смотрят');
    expect(empty.actionLabel).toBe('Найти друзей');
    expect(empty.actionHref).toBe('/members');
  });
});

describe('recommendations: вид «Скрытые»', () => {
  const catalog = [
    title({ shikimoriId: 1 }),
    title({ shikimoriId: 2 }),
    title({ shikimoriId: 3 }),
  ];
  const hiddenSignals = signals({
    lists: [entry(2, 'watching')],
    feedback: [
      {
        shikimoriId: 1, kind: 'hidden',
        createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-10T10:00:00.000Z',
      },
      {
        shikimoriId: 2, kind: 'not_interested',
        createdAt: '2026-12-02T10:00:00.000Z', updatedAt: '2026-12-20T10:00:00.000Z',
      },
      // Тайтла нет в снимке каталога и даты нет: заглушка в конце списка.
      { shikimoriId: 999, kind: 'hidden', createdAt: null, updatedAt: null },
      {
        shikimoriId: 3, kind: 'hidden',
        createdAt: '2026-12-03T10:00:00.000Z', updatedAt: '2026-12-20T10:00:00.000Z',
      },
    ],
  });

  it('view=hidden только из точного параметра, остальное — подборки', () => {
    expect(parseRecommendationsView('hidden')).toBe('hidden');
    expect(parseRecommendationsView(null)).toBe('shelves');
    expect(parseRecommendationsView('bogus')).toBe('shelves');
    expect(parseRecommendationsView(undefined)).toBe('shelves');
  });

  it('сортировка по updatedAt: недавние первыми, без даты в конце, тай-брейк по id', () => {
    const items = buildHiddenFeedbackItems(catalog, hiddenSignals);
    expect(items.map((i) => i.feedback.shikimoriId)).toEqual([2, 3, 1, 999]);
  });

  it('недоступный тайтл — title null, свой список подписан статусом', () => {
    const items = buildHiddenFeedbackItems(catalog, hiddenSignals);
    const unavailable = items.find((i) => i.feedback.shikimoriId === 999)!;
    expect(unavailable.title).toBeNull();
    expect(unavailable.listStatus).toBeNull();
    const own = items.find((i) => i.feedback.shikimoriId === 2)!;
    expect(own.title?.shikimoriId).toBe(2);
    expect(own.listStatus).toBe('watching');
    expect(items.find((i) => i.feedback.shikimoriId === 1)!.listStatus).toBeNull();
  });

  it('счётчики и фильтры по виду реакции', () => {
    expect(hiddenFeedbackCounts(hiddenSignals.feedback))
      .toEqual({ all: 4, hidden: 3, notInterested: 1 });
    const items = buildHiddenFeedbackItems(catalog, hiddenSignals);
    expect(filterHiddenFeedbackItems(items, 'all')).toHaveLength(4);
    expect(filterHiddenFeedbackItems(items, 'hidden')
      .map((i) => i.feedback.shikimoriId)).toEqual([3, 1, 999]);
    expect(filterHiddenFeedbackItems(items, 'not_interested')
      .map((i) => i.feedback.shikimoriId)).toEqual([2]);
  });

  it('бейдж и дата реакции, без даты — null', () => {
    expect(feedbackKindLabel('hidden')).toBe('Скрыто');
    expect(feedbackKindLabel('not_interested')).toBe('Не интересно');
    expect(feedbackDateLabel({
      shikimoriId: 1, kind: 'hidden', updatedAt: '2026-12-20T10:00:00.000Z',
    })).toContain('2026');
    expect(feedbackDateLabel({ shikimoriId: 1, kind: 'hidden', updatedAt: null }))
      .toBeNull();
    expect(feedbackDateLabel({ shikimoriId: 1, kind: 'hidden', updatedAt: 'мусор' }))
      .toBeNull();
  });
});

describe('recommendations: оптимистичный feedback по id', () => {
  const base = [
    { shikimoriId: 1, kind: 'hidden' as const, updatedAt: '2026-12-01T00:00:00.000Z' },
    { shikimoriId: 2, kind: 'hidden' as const, updatedAt: '2026-12-02T00:00:00.000Z' },
  ];

  it('upsert/remove трогают только свой id', () => {
    const upserted = upsertFeedbackEntry(base, { shikimoriId: 3, kind: 'not_interested' });
    expect(upserted.map((f) => f.shikimoriId)).toEqual([1, 2, 3]);
    const switched = upsertFeedbackEntry(base, { shikimoriId: 1, kind: 'not_interested' });
    expect(switched.find((f) => f.shikimoriId === 1)?.kind).toBe('not_interested');
    expect(switched.find((f) => f.shikimoriId === 2)).toEqual(base[1]);
    expect(removeFeedbackEntry(base, 1).map((f) => f.shikimoriId)).toEqual([2]);
  });

  it('откат PUT не затирает параллельную реакцию другого тайтла', () => {
    // Оптимистично скрыли 3, параллельно успели скрыть 4; PUT тройки упал.
    const optimistic = upsertFeedbackEntry(base, { shikimoriId: 3, kind: 'hidden' });
    const parallel = upsertFeedbackEntry(optimistic, { shikimoriId: 4, kind: 'hidden' });
    const rolledBack = rollbackFeedbackPut(parallel, 3, 'hidden', null);
    expect(rolledBack.map((f) => f.shikimoriId)).toEqual([1, 2, 4]);
  });

  it('откат PUT возвращает прежний вид и не трогает более позднюю смену вида', () => {
    const switched = upsertFeedbackEntry(base, { shikimoriId: 1, kind: 'not_interested' });
    const rolledBack = rollbackFeedbackPut(switched, 1, 'not_interested', base[0]);
    expect(rolledBack.find((f) => f.shikimoriId === 1)).toEqual(base[0]);
    // Вид уже сменили ещё раз после оптимистичной правки: откат молчит.
    const changedAgain = upsertFeedbackEntry(switched, { shikimoriId: 1, kind: 'hidden' });
    expect(rollbackFeedbackPut(changedAgain, 1, 'not_interested', base[0]))
      .toEqual(changedAgain);
  });

  it('откат DELETE возвращает запись, но не затирает новую реакцию', () => {
    const removed = removeFeedbackEntry(base, 1);
    expect(rollbackFeedbackDelete(removed, base[0])
      .map((f) => f.shikimoriId)).toEqual([2, 1]);
    const reactedAgain = upsertFeedbackEntry(removed, {
      shikimoriId: 1, kind: 'not_interested',
    });
    expect(rollbackFeedbackDelete(reactedAgain, base[0])).toEqual(reactedAgain);
  });
});

describe('recommendations: кэш по идентичности входов', () => {
  it('тот же items и тот же signals не пересчитываются, новый signals пересчитывает', () => {
    const catalog = Array.from({ length: 40 }, (_, i) => title({
      shikimoriId: i + 1, rating: 9 - i / 10, year: 2026 - (i % 5),
    }));
    const input = signals({ lists: [entry(1, 'completed', 10)] });
    const first = buildRecommendations(catalog, input, { currentYear: YEAR });
    const second = buildRecommendations(catalog, input, { currentYear: YEAR });
    expect(second).toBe(first);
    // Другой limit — другой результат, кэш его не подменяет.
    const limited = buildRecommendations(catalog, input, {
      currentYear: YEAR, limit: 2,
    });
    expect(limited).not.toBe(first);
    expect(limited.shelves[0].items).toHaveLength(2);
    // Новая реакция приходит новым объектом signals: пересчёт честный,
    // скрытый тайтл уходит из витрин.
    const reacted = buildRecommendations(catalog, signals({
      lists: input.lists,
      feedback: [{ shikimoriId: first.shelves[0].items[0].title.shikimoriId, kind: 'hidden' }],
    }), { currentYear: YEAR });
    expect(reacted).not.toBe(first);
    expect(allIds(reacted))
      .not.toContain(first.shelves[0].items[0].title.shikimoriId);
    // Причины отобранных карточек на месте во всех витринах.
    for (const shelf of first.shelves) {
      for (const item of shelf.items) expect(item.reason.length).toBeGreaterThan(0);
    }
  });
});
