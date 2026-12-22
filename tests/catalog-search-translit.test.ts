// Транслит и ромадзи в локальном поиске каталога: латинский запрос
// находит русское название и наоборот, ромадзи-варианты (долгие гласные,
// Хэпбёрн/кунрэй, Поливанов/ходовая запись) находят оригинал, опечатки
// поверх вариантов работают тем же fuzzy-проходом.
import { describe, expect, it } from 'vitest';
import type { CanonicalTitle } from '../src/app/catalog';
import { filterCatalogItems } from '../src/app/catalog-search';
import { foldSearchText, tokenSearchVariants } from '../src/app/search-translit';

function title(partial: Partial<CanonicalTitle>): CanonicalTitle {
  return {
    shikimoriId: 1,
    titles: { ru: 'Фрирен', en: 'Frieren', original: 'Sousou no Frieren' },
    posterUrl: null, year: 2023, type: 'tv', genres: ['Драма'],
    rating: 9.3, status: 'released', episodes: 28, episodesAired: 28,
    nextEpisodeAt: null, releases: [], ...partial,
  };
}

const items = [
  title({}),
  title({
    shikimoriId: 2, year: 2013,
    titles: { ru: 'Атака титанов', en: 'Attack on Titan', original: 'Shingeki no Kyojin' },
  }),
  title({
    shikimoriId: 3, year: 2002,
    titles: { ru: 'Наруто', en: null, original: null },
  }),
  title({
    shikimoriId: 4, year: 2020,
    titles: { ru: null, en: 'Jujutsu Kaisen', original: 'Jujutsu Kaisen' },
  }),
  title({
    shikimoriId: 5, year: 2022,
    titles: { ru: null, en: 'Spy x Family', original: 'Spy x Family' },
  }),
  title({
    shikimoriId: 6, year: 2016,
    titles: { ru: 'Твоё имя', en: 'Your Name', original: 'Kimi no Na wa' },
  }),
];
const ids = (q: string) => filterCatalogItems(items, { q }).map((t) => t.shikimoriId);

describe('search-translit: варианты токенов', () => {
  it('кириллица даёт латинские схемы написания', () => {
    expect(tokenSearchVariants('атака')).toContain('ataka');
    expect(tokenSearchVariants('хвост')).toEqual(expect.arrayContaining(['khvost', 'hvost', 'xvost']));
    expect(tokenSearchVariants('царь')).toEqual(expect.arrayContaining(['tsar', 'car']));
    expect(tokenSearchVariants('юрий')).toEqual(expect.arrayContaining(['yuriy', 'iurii', 'jurij']));
  });

  it('ромадзи даёт обе кириллические записи и свёрнутые формы', () => {
    expect(tokenSearchVariants('shingeki')).toEqual(
      expect.arrayContaining(['шингеки', 'сингэки', 'singeki']),
    );
    expect(tokenSearchVariants('kyojin')).toEqual(
      expect.arrayContaining(['кедзин', 'кеджин', 'кьеджин', 'kyozin']),
    );
    expect(tokenSearchVariants('sousou')).toEqual(expect.arrayContaining(['сосо', 'soso']));
    expect(tokenSearchVariants('tsuki')).toEqual(expect.arrayContaining(['цуки', 'tuki']));
    expect(tokenSearchVariants('sensei')).toEqual(
      expect.arrayContaining(['сэнсэй', 'сенсей', 'sense']),
    );
  });

  it('сворачивание снимает долготу и ё', () => {
    expect(foldSearchText('Sōsō Ёлка')).toBe('soso елка');
  });
});

describe('локальный поиск: транслит и ромадзи', () => {
  it('латинский запрос находит русское название, фраза целиком', () => {
    expect(ids('ataka titanov')).toEqual([2]);
    expect(ids('naruto')).toEqual([3]); // английского названия у карточки нет
    expect(ids('tvoe imya')).toEqual([6]);
  });

  it('кириллический запрос находит английское и ромадзи название', () => {
    expect(ids('джудзюцу кайсэн')).toEqual([4]);
    expect(ids('спай')).toEqual([5]);
    expect(ids('кими но на ва')).toEqual([6]);
  });

  it('ромадзи-варианты: долгота, макроны, кунрэй, обе русские записи', () => {
    expect(ids('soso no frieren')).toEqual([1]);
    expect(ids('sōsō')).toEqual([1]);
    expect(ids('singeki no kyozin')).toEqual([2]);
    expect(ids('шингеки но кьёджин')).toEqual([2]);
    expect(ids('сингэки но кёдзин')).toEqual([2]);
  });

  it('опечатка поверх транслита и неверная раскладка', () => {
    expect(ids('atka titanov')).toEqual([2]); // опечатка в транслите
    expect(ids('yfhenj')).toEqual([3]); // «наруто» в английской раскладке
    expect(ids('тфкгещ')).toEqual([3]); // naruto в русской раскладке
  });

  it('точный результат не разбавляется вариантами и опечатками', () => {
    expect(ids('naruto')).toEqual([3]);
    expect(ids('фрирен')).toEqual([1]);
    expect(ids('нет такого тайтла')).toEqual([]);
  });

  it('фильтры действуют и на транслит-поиске', () => {
    expect(filterCatalogItems(items, { q: 'ataka', year: '2002' })).toEqual([]);
    expect(
      filterCatalogItems(items, { q: 'ataka', year: '2013' }).map((t) => t.shikimoriId),
    ).toEqual([2]);
  });
});
