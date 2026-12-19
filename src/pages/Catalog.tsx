// Каталог и поиск (0N2-16) + фильтры (0N2-17): карточки канонических
// тайтлов, поиск с дебаунсом, фильтры через обёртки Select, подгрузка.
import { useEffect, useRef, useState } from 'preact/hooks';
import { getSession } from '../app/api';
import {
  fetchCatalog, type CanonicalTitle, type CatalogFilters,
} from '../app/catalog';
import { formatTime, listContinue, type WatchPosition } from '../app/positions';
import { animePath } from '../app/router';
import { AppSelect } from '../ui/overlays/Select';
import { ErrorState, LoginRequired, SkeletonGrid, isUnauthorized } from '../ui/States';
import { Poster, TitleCard } from '../ui/TitleCard';

const PAGE_SIZE = 60;
const ALL = 'all';

const sourceItems = [
  { value: ALL, label: 'Все источники' },
  { value: 'aniliberty', label: 'AniLiberty' },
  { value: 'animevost', label: 'AnimeVost' },
  { value: 'animelib', label: 'AnimeLIB' },
];
const typeItems = [
  { value: ALL, label: 'Любой тип' },
  { value: 'tv', label: 'TV' },
  { value: 'movie', label: 'Фильм' },
  { value: 'ova', label: 'OVA' },
  { value: 'ona', label: 'ONA' },
  { value: 'special', label: 'Спешл' },
];
const statusItems = [
  { value: ALL, label: 'Любой статус' },
  { value: 'ongoing', label: 'Онгоинг' },
  { value: 'released', label: 'Вышло' },
  { value: 'anons', label: 'Анонс' },
];
const GENRES = [
  'Экшен', 'Приключения', 'Комедия', 'Драма', 'Фэнтези', 'Романтика',
  'Фантастика', 'Повседневность', 'Мистика', 'Триллер', 'Ужасы', 'Детектив',
  'Психология', 'Спорт', 'Музыка', 'Школа', 'Военное', 'История', 'Меха',
  'Вампиры', 'Демоны', 'Магия', 'Боевые искусства', 'Самураи', 'Космос',
  'Игры', 'Пародия', 'Сёнен', 'Сёдзё', 'Сэйнэн', 'Дзёсэй',
];
const genreItems = [
  { value: ALL, label: 'Любой жанр' },
  ...GENRES.map((g) => ({ value: g, label: g })),
];
const currentYear = new Date().getFullYear();
const yearItems = [
  { value: ALL, label: 'Любой год' },
  ...Array.from({ length: currentYear - 1979 }, (_, i) => {
    const year = String(currentYear - i);
    return { value: year, label: year };
  }),
];

interface FilterState {
  q: string;
  source: string;
  type: string;
  status: string;
  genre: string;
  year: string;
}

function initialFilters(): FilterState {
  const params = new URLSearchParams(window.location.search);
  const pick = (key: string, items: { value: string }[]) => {
    const value = params.get(key) ?? ALL;
    return items.some((i) => i.value === value) ? value : ALL;
  };
  return {
    q: params.get('q') ?? '',
    source: pick('source', sourceItems),
    type: pick('type', typeItems),
    status: pick('status', statusItems),
    // Жанр из ссылки с тайтла принимаем как есть, даже если его нет в списке.
    genre: params.get('genre') || ALL,
    year: pick('year', yearItems),
  };
}

function toApiFilters(filters: FilterState, offset: number): CatalogFilters {
  const value = (v: string) => (v === ALL ? undefined : v);
  return {
    q: filters.q.trim() || undefined,
    source: value(filters.source),
    type: value(filters.type),
    status: value(filters.status),
    genre: value(filters.genre),
    year: value(filters.year),
    limit: PAGE_SIZE,
    offset,
  };
}

function syncUrl(filters: FilterState): void {
  const params = new URLSearchParams();
  if (filters.q.trim()) params.set('q', filters.q.trim());
  for (const key of ['source', 'type', 'status', 'genre', 'year'] as const) {
    if (filters[key] !== ALL) params.set(key, filters[key]);
  }
  const query = params.toString();
  window.history.replaceState(null, '', query ? `/?${query}` : '/');
}

function ContinueRow({ items }: { items: WatchPosition[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="continue-title" className="continue-block">
      <h2 id="continue-title" className="section-title">Продолжить просмотр</h2>
      <div className="continue-row">
        {items.map((item) => {
          const progress = item.duration ? Math.min(100, (item.time / item.duration) * 100) : 0;
          const href = `${animePath(item.shikimoriId)}?source=${encodeURIComponent(item.source)}`
            + `&sourceId=${encodeURIComponent(item.sourceId)}&ep=${item.episode}`;
          return (
            <a key={`${item.shikimoriId}-${item.source}-${item.episode}`} className="continue-card" href={href}>
              <span className="continue-poster">
                <Poster url={item.posterUrl} name={item.title} />
              </span>
              <span className="continue-main">
                <span className="continue-name">{item.title}</span>
                <span className="muted small">
                  Серия {item.episode} · с {formatTime(item.time)}
                </span>
                {item.duration ? (
                  <span className="progress" aria-hidden="true">
                    <span className="progress-bar" style={{ width: `${progress}%` }} />
                  </span>
                ) : null}
              </span>
            </a>
          );
        })}
      </div>
    </section>
  );
}

export function CatalogPage() {
  const [filters, setFilters] = useState<FilterState>(initialFilters);
  const [searchInput, setSearchInput] = useState(filters.q);
  const [items, setItems] = useState<CanonicalTitle[] | null>(null);
  const [total, setTotal] = useState(0);
  const [degraded, setDegraded] = useState<string[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [continueItems] = useState<WatchPosition[]>(() => listContinue());
  const requestSeq = useRef(0);
  const hasSession = Boolean(getSession());

  // Поиск с дебаунсом: запрос уходит после паузы в наборе.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilters((prev) => (prev.q === searchInput ? prev : { ...prev, q: searchInput }));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const load = async (offset: number, append: boolean) => {
    const seq = ++requestSeq.current;
    try {
      const page = await fetchCatalog(toApiFilters(filters, offset));
      if (seq !== requestSeq.current) return;
      setTotal(page.total);
      setDegraded(page.degraded ?? []);
      setError(null);
      setItems((prev) => (append && prev ? [...prev, ...page.items] : page.items));
    } catch (e) {
      if (seq !== requestSeq.current) return;
      if (!append) setItems(null);
      setError(e);
    } finally {
      if (seq === requestSeq.current) setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (!hasSession) return;
    syncUrl(filters);
    setItems(null);
    setError(null);
    void load(0, false);
    // load зависит только от filters; пересоздание на каждый рендер не нужно.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, hasSession]);

  if (!hasSession || isUnauthorized(error)) {
    return (
      <main className="container page">
        <h1 className="page-title">Каталог</h1>
        <p className="muted">Аниме из AniLiberty, AnimeVost и AnimeLIB в одном месте.</p>
        <LoginRequired returnTo="/" />
      </main>
    );
  }

  const setFilter = (key: keyof FilterState) => (value: string) =>
    setFilters((prev) => ({ ...prev, [key]: value }));
  const hasActiveFilters = filters.q.trim() !== ''
    || [filters.source, filters.type, filters.status, filters.genre, filters.year]
      .some((v) => v !== ALL);
  const resetFilters = () => {
    setSearchInput('');
    setFilters({ q: '', source: ALL, type: ALL, status: ALL, genre: ALL, year: ALL });
  };

  return (
    <main className="container page">
      <h1 className="page-title">Каталог</h1>
      <p className="muted">Аниме из AniLiberty, AnimeVost и AnimeLIB в одном месте.</p>

      {!hasActiveFilters ? <ContinueRow items={continueItems} /> : null}

      <div className="toolbar catalog-toolbar">
        <div className="field grow">
          <label className="field-label" htmlFor="catalog-search">Поиск</label>
          <input
            id="catalog-search"
            className="input"
            type="search"
            placeholder="Название на русском, английском или в оригинале"
            value={searchInput}
            data-testid="catalog-search"
            onInput={(e) => setSearchInput((e.target as HTMLInputElement).value)}
          />
        </div>
        <AppSelect label="Источник" items={sourceItems} value={filters.source}
          onValueChange={setFilter('source')} testId="source-select" />
        <AppSelect label="Тип" items={typeItems} value={filters.type}
          onValueChange={setFilter('type')} testId="type-select" />
        <AppSelect label="Статус" items={statusItems} value={filters.status}
          onValueChange={setFilter('status')} testId="status-select" />
        <AppSelect label="Жанр"
          items={genreItems.some((i) => i.value === filters.genre)
            ? genreItems
            : [...genreItems, { value: filters.genre, label: filters.genre }]}
          value={filters.genre}
          onValueChange={setFilter('genre')} testId="genre-select" />
        <AppSelect label="Год" items={yearItems} value={filters.year}
          onValueChange={setFilter('year')} testId="year-select" />
      </div>

      {degraded.length > 0 ? (
        <p className="alert" role="status">
          Часть источников временно недоступна, каталог может быть неполным.
        </p>
      ) : null}

      {error && !items ? (
        <ErrorState error={error} onRetry={() => void load(0, false)} />
      ) : items === null ? (
        <>
          <p className="muted" role="status">Загружаем каталог…</p>
          <SkeletonGrid />
        </>
      ) : items.length === 0 ? (
        <div className="empty-state tall" role="status" data-testid="catalog-empty">
          <strong>Ничего не нашлось.</strong>
          <span>
            {filters.q.trim()
              ? `По запросу «${filters.q.trim()}» с выбранными фильтрами тайтлов нет.`
              : 'С выбранными фильтрами тайтлов нет. Каталог ещё наполняется — загляните позже.'}
          </span>
          {hasActiveFilters ? (
            <button type="button" className="btn btn-primary" onClick={resetFilters}>
              Сбросить поиск и фильтры
            </button>
          ) : null}
        </div>
      ) : (
        <>
          <p className="muted small" role="status">
            {filters.q.trim() ? 'Найдено' : 'Тайтлов в каталоге'}: {total}
          </p>
          <div className="poster-grid" data-testid="catalog-grid">
            {items.map((title) => <TitleCard key={title.shikimoriId} title={title} />)}
          </div>
          {error ? (
            <p className="alert" role="alert">Не удалось подгрузить ещё. Попробуйте ещё раз.</p>
          ) : null}
          {items.length < total ? (
            <div className="load-more">
              <button
                type="button"
                className="btn btn-ghost"
                disabled={loadingMore}
                data-testid="catalog-more"
                onClick={() => {
                  setLoadingMore(true);
                  void load(items.length, true);
                }}
              >
                {loadingMore ? 'Загружаем…' : `Показать ещё (${total - items.length})`}
              </button>
            </div>
          ) : null}
        </>
      )}
    </main>
  );
}
