// Локальный поисковый индекс снимка каталога: названия нормализуются один
// раз на версию снимка, а не на каждый запрос. Точный поиск идёт по
// готовому haystack, fuzzy — по уникальным токенам инвертированного
// индекса вместо перетокенизации всех карточек. Транслит и ромадзи-
// варианты названий (search-translit.ts) кладутся в тот же индекс при
// построении: запрос не расширяется, опечатки поверх вариантов ловит
// тот же fuzzy-проход.
import type { CanonicalTitle } from './catalog';
import { foldSearchText, nameSearchVariants, tokenSearchVariants } from './search-translit';

export interface CatalogIndexEntry {
  title: CanonicalTitle;
  /** Все варианты названий одной строкой через \n: один includes на карточку. */
  haystack: string;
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
  return foldSearchText(text).split(/[^a-zа-я0-9]+/).filter(Boolean);
}

function entryOf(
  title: CanonicalTitle,
  variantCache: Map<string, string[]>,
  nameCache: Map<string, string[]>,
): CatalogIndexEntry {
  const names = [title.titles.ru, title.titles.en, title.titles.original]
    .filter((name): name is string => Boolean(name));
  const tokens = new Set<string>();
  for (const token of names.flatMap(searchTokens)) {
    tokens.add(token);
    // Варианты считаются на уникальный токен, а не на каждое вхождение:
    // словарь названий на порядки меньше числа карточек.
    let variants = variantCache.get(token);
    if (!variants) {
      variants = tokenSearchVariants(token);
      variantCache.set(token, variants);
    }
    for (const variant of variants) tokens.add(variant);
  }
  const haystacks = new Set<string>();
  for (const name of names) {
    let variants = nameCache.get(name);
    if (!variants) {
      variants = nameSearchVariants(name);
      nameCache.set(name, variants);
    }
    for (const variant of variants) haystacks.add(variant);
  }
  return {
    title,
    haystack: [...haystacks].join('\n'),
    tokens: [...tokens],
    genres: new Set(title.genres.map((genre) => genre.toLowerCase())),
    type: title.type?.toLowerCase() ?? null,
    status: title.status?.toLowerCase() ?? null,
  };
}

function addTokenPositions(
  tokenPositions: Map<string, number[]>,
  entry: CatalogIndexEntry,
  position: number,
): void {
  for (const token of entry.tokens) {
    const positions = tokenPositions.get(token);
    if (positions) positions.push(position);
    else tokenPositions.set(token, [position]);
  }
}

export function buildCatalogIndex(items: CanonicalTitle[]): CatalogIndex {
  const variantCache = new Map<string, string[]>();
  const nameCache = new Map<string, string[]>();
  const entries: CatalogIndexEntry[] = [];
  const tokenPositions = new Map<string, number[]>();
  items.forEach((title, position) => {
    const entry = entryOf(title, variantCache, nameCache);
    entries.push(entry);
    addTokenPositions(tokenPositions, entry, position);
  });
  return { entries, tokenPositions };
}

export interface ChunkedCatalogIndexOptions {
  /** Бюджет одного синхронного среза построения, мс. */
  budgetMs?: number;
  /** Отдать управление браузеру между срезами (тесты подставляют свою). */
  yieldControl?: () => Promise<void>;
  /** true — построение устарело (снимок сменился), результат не нужен. */
  isCancelled?: () => boolean;
  now?: () => number;
}

function defaultYieldControl(): Promise<void> {
  const scheduler = (globalThis as {
    scheduler?: { yield?: () => Promise<void> };
  }).scheduler;
  if (typeof scheduler?.yield === 'function') return scheduler.yield();
  return new Promise((resolve) => { setTimeout(resolve, 0); });
}

/**
 * Тот же индекс, но порциями вне критического рендера: срез не дольше
 * budgetMs, между срезами управление отдаётся браузеру, поэтому первый
 * экран и ввод не блокируются построением на всём снимке. Отмена по
 * isCancelled возвращает null и не публикует полуготовый индекс.
 */
export async function buildCatalogIndexChunked(
  items: CanonicalTitle[],
  options: ChunkedCatalogIndexOptions = {},
): Promise<CatalogIndex | null> {
  const budgetMs = options.budgetMs ?? 8;
  const yieldControl = options.yieldControl ?? defaultYieldControl;
  const now = options.now ?? (() => performance.now());
  const variantCache = new Map<string, string[]>();
  const nameCache = new Map<string, string[]>();
  const entries: CatalogIndexEntry[] = [];
  const tokenPositions = new Map<string, number[]>();
  let sliceStartedAt = now();
  for (let position = 0; position < items.length; position++) {
    const entry = entryOf(items[position], variantCache, nameCache);
    entries.push(entry);
    addTokenPositions(tokenPositions, entry, position);
    // Часы проверяем не на каждой карточке: performance.now() на 24 тысячах
    // сам становится заметной работой, а срез в 128 карточек короче бюджета.
    if ((position & 127) === 127 && now() - sliceStartedAt >= budgetMs) {
      if (options.isCancelled?.()) return null;
      await yieldControl();
      if (options.isCancelled?.()) return null;
      sliceStartedAt = now();
    }
  }
  return options.isCancelled?.() ? null : { entries, tokenPositions };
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

/** Готовый индекс снимка или undefined: ничего не строит. */
export function readyCatalogIndex(
  items: CanonicalTitle[],
): CatalogIndex | undefined {
  return indexCache.get(items);
}

/** Опубликовать индекс, построенный порциями, для этого массива снимка. */
export function rememberCatalogIndex(
  items: CanonicalTitle[],
  index: CatalogIndex,
): void {
  indexCache.set(items, index);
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
