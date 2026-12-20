// Локальный поисковый индекс снимка каталога: названия нормализуются один
// раз на версию снимка, а не на каждый запрос. Точный поиск идёт по
// готовому haystack, fuzzy — по уникальным токенам инвертированного
// индекса вместо перетокенизации всех карточек.
import type { CanonicalTitle } from './catalog';

export interface CatalogIndexEntry {
  title: CanonicalTitle;
  haystacks: string[];
  tokens: string[];
  genres: Set<string>;
  type: string | null;
  status: string | null;
}

export interface CatalogIndex {
  entries: CatalogIndexEntry[];
  /** Токен названия -> позиции карточек в порядке снимка. */
  tokenPositions: Map<string, number[]>;
}

export function searchTokens(text: string): string[] {
  return text.toLowerCase().replace(/ё/g, 'е').split(/[^a-zа-я0-9]+/i).filter(Boolean);
}

function entryOf(title: CanonicalTitle): CatalogIndexEntry {
  const names = [title.titles.ru, title.titles.en, title.titles.original]
    .filter((name): name is string => Boolean(name));
  return {
    title,
    haystacks: names.map((name) => name.toLowerCase()),
    tokens: [...new Set(names.flatMap(searchTokens))],
    genres: new Set(title.genres.map((genre) => genre.toLowerCase())),
    type: title.type?.toLowerCase() ?? null,
    status: title.status?.toLowerCase() ?? null,
  };
}

export function buildCatalogIndex(items: CanonicalTitle[]): CatalogIndex {
  const entries = items.map(entryOf);
  const tokenPositions = new Map<string, number[]>();
  entries.forEach((entry, position) => {
    for (const token of entry.tokens) {
      const positions = tokenPositions.get(token);
      if (positions) positions.push(position);
      else tokenPositions.set(token, [position]);
    }
  });
  return { entries, tokenPositions };
}

// Индекс живёт ровно столько, сколько массив снимка: новая версия или
// дельта дают новый массив и новый индекс, старая копия собирается GC.
const indexCache = new WeakMap<CanonicalTitle[], CatalogIndex>();

export function catalogIndexFor(items: CanonicalTitle[]): CatalogIndex {
  let index = indexCache.get(items);
  if (!index) {
    index = buildCatalogIndex(items);
    indexCache.set(items, index);
  }
  return index;
}

/** Расстояние Левенштейна с ранним выходом за пределом опечаток. */
export function editDistanceWithin(a: string, b: string, limit: number): boolean {
  if (Math.abs(a.length - b.length) > limit) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, row[j]);
    }
    if (rowMin > limit) return false;
    prev = row;
  }
  return prev[b.length] <= limit;
}

/**
 * Позиции карточек, где каждое слово запроса совпадает со словом названия
 * точно, префиксом или с 1 опечаткой (2 — для слов от 8 букв). Короткие
 * слова (<4 букв) опечаток не терпят. Словарь уникальных токенов на
 * порядки меньше числа карточек, поэтому fuzzy не сканирует каталог.
 */
export function fuzzyPositions(index: CatalogIndex, queryTokens: string[]): Set<number> {
  let result: Set<number> | null = null;
  for (const queryToken of queryTokens) {
    const matched = new Set<number>();
    const limit = queryToken.length >= 8 ? 2 : 1;
    for (const [token, positions] of index.tokenPositions) {
      if (token.startsWith(queryToken)
        || (queryToken.length >= 4 && editDistanceWithin(queryToken, token, limit))) {
        for (const position of positions) matched.add(position);
      }
    }
    result = result === null
      ? matched
      : new Set<number>([...result].filter((position: number) => matched.has(position)));
    if (result.size === 0) break;
  }
  return result ?? new Set();
}
