// Админская часть клиента каталога: подписи источников, подпись склейки
// сезонов и поиск внутри страницы очереди матчинга. Модуль импортируют
// только ленивые экраны админки: в главном чанке (бюджет 150 KiB gzip)
// этим подписям делать нечего, участникам источники не показываются.
import { titleName, type MatchQueueItem } from './catalog';

export const SOURCE_LABELS: Record<string, string> = {
  aniliberty: 'AniLiberty',
  animevost: 'AnimeVost',
  animelib: 'AnimeLIB',
  animego: 'AnimeGO',
  yummy: 'YummyAnime',
  kodik: 'Kodik',
  cdnvideohub: 'CDNVideoHub',
};

export function sourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source;
}

/** Подпись склейки в очереди: что это и какое ручное решение принято. */
export function seasonGlueLabel(item: Pick<MatchQueueItem, 'seasonGlue' | 'glueKind'>): string | null {
  if (!item.seasonGlue) return null;
  return item.glueKind === 'collection'
    ? 'Коллекция фильмов: одной карточки нет, релиз отклоняется'
    : 'Склейка сезонов: связывать с первой частью вручную';
}

export type MatchPageSort = 'updated-desc' | 'created-asc' | 'confidence-asc' | 'name';

/**
 * Поиск/фильтр источника/сортировка внутри уже загруженной страницы:
 * backend очереди даёт только status + limit/offset и порядок updatedAt desc,
 * поэтому экран обязан подписывать область «на этой странице».
 */
export function filterMatchPage(
  items: readonly MatchQueueItem[],
  query: string,
  sourceFilter: string,
  sort: MatchPageSort,
): MatchQueueItem[] {
  const q = query.trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (sourceFilter !== 'all' && item.source !== sourceFilter) return false;
    if (!q) return true;
    const haystack = [
      titleName(item.release?.titles),
      item.release?.titles?.en ?? '',
      item.release?.titles?.original ?? '',
      item.source,
      sourceLabel(item.source),
      item.sourceId,
      item.release?.dubLabel ?? '',
      ...item.candidates.flatMap((c) => [
        c.russian ?? '', c.name ?? '', String(c.shikimoriId),
      ]),
    ].join(' ').toLowerCase();
    return haystack.includes(q);
  });
  const time = (value: string | null) => {
    const parsed = value ? Date.parse(value) : NaN;
    return Number.isFinite(parsed) ? parsed : null;
  };
  const bestScore = (item: MatchQueueItem) => item.candidates.length > 0
    ? Math.max(...item.candidates.map((c) => c.score)) : null;
  return [...filtered].sort((a, b) => {
    if (sort === 'name') {
      return titleName(a.release?.titles).localeCompare(titleName(b.release?.titles), 'ru');
    }
    if (sort === 'confidence-asc') {
      const va = bestScore(a); const vb = bestScore(b);
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      return va - vb;
    }
    const va = time(sort === 'created-asc' ? a.createdAt : a.updatedAt);
    const vb = time(sort === 'created-asc' ? b.createdAt : b.updatedAt);
    if (va === null && vb === null) return 0;
    if (va === null) return 1;
    if (vb === null) return -1;
    return sort === 'created-asc' ? va - vb : vb - va;
  });
}
