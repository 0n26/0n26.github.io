// Каталог и поиск (0N2-16) + фильтры (0N2-17): карточки канонических
// тайтлов, поиск с дебаунсом, фильтры через обёртки Select, подгрузка.
// Источники в каталоге не показываются: ни бейджей, ни фильтра «Источник»
// (старый ?source= в ссылке игнорируется и срезается syncUrl).
//
// Данные — локальная копия снимка каталога в IndexedDB (catalog-cache.ts):
// страница открывается на сохранённой копии мгновенно и офлайн, версия
// проверяется лёгким запросом при открытии, по фокусу/online и каждые
// 5 минут; новая версия скачивается фоном и подменяет копию без потери
// фильтров, числа показанных карточек и позиции прокрутки. Если локальной
// копии нет и снимок скачать не вышло (старый backend, 500, офлайн первого
// визита), работает запасной постраничный путь /index|/search через SW-кэш:
// ошибка страницы не теряет уже загруженное, повтор — кнопкой.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { getSession } from '../app/api';
import {
  fetchCatalog, type CanonicalTitle, type CatalogFilters,
} from '../app/catalog';
import {
  catalogCacheStatusLabel, catalogSnapshotStore,
  catalogVersionCheckDelayMs, shouldRunTriggeredVersionCheck,
  filterCatalogItemsByFacets, syncCatalogSnapshot,
  type CatalogCacheStatus, type CatalogSnapshotData, type LocalCatalogFilters,
} from '../app/catalog-cache';
import {
  CATALOG_SORT_ITEMS, parseCatalogSort, sortCatalogItems, type CatalogSort,
} from '../app/catalog-sort';
import {
  CATALOG_PAGE_SIZE, catalogCountLabel, catalogFirstRowCount, catalogLoadMoreAriaLabel,
  catalogLoadMoreLabel, catalogShownLabel, formatCatalogCount,
} from '../app/catalog-pagination';
import {
  FALLBACK_GENRES, SEASON_ONGOING_EXCLUDED_TYPES, currentCatalogSeason,
  fallbackYearItems, isSeasonOngoingTitle, parseCatalogYearParam,
  type CatalogFacets,
} from '../app/catalog-filter-options';
import {
  parseCatalogReturnState, withCatalogReturnState, type CatalogReturnState,
} from '../app/catalog-return';
import { formatTime, listContinue, type WatchPosition } from '../app/positions';
import { animePath } from '../app/router';
import { AppSelect } from '../ui/overlays/Select';
import { ErrorState, LoginRequired, SkeletonGrid, isUnauthorized } from '../ui/States';
import { Poster, TitleCard } from '../ui/TitleCard';

const PAGE_SIZE = CATALOG_PAGE_SIZE;
const ALL = 'all';

const typeItems = [
  { value: ALL, label: 'Любой тип' },
  { value: 'tv', label: 'TV' },
  { value: 'movie', label: 'Фильм' },
  { value: 'ova', label: 'OVA' },
  { value: 'ona', label: 'ONA' },
  { value: 'special', label: 'Спешл' },
  { value: 'tv_special', label: 'TV-спешл' },
  { value: 'pv', label: 'PV' },
  { value: 'cm', label: 'CM' },
  { value: 'music', label: 'Музыка' },
];
const statusItems = [
  { value: ALL, label: 'Любой статус' },
  { value: 'ongoing', label: 'Онгоинг' },
  { value: 'released', label: 'Вышло' },
  { value: 'anons', label: 'Анонс' },
];
// До загрузки снимка панель показывает запасной список без счётчиков;
// со снимком жанры и годы берутся из фактического каталога (catalog-facets.ts).
const allItem = (label: string, total?: number) => ({
  value: ALL,
  label: total === undefined ? label : `${label} (${formatCatalogCount(total)})`,
});
const withSelected = (items: { value: string; label: string }[], value: string) =>
  (items.some((i) => i.value === value) ? items : [...items, { value, label: value }]);
const fallbackGenreItems = [
  allItem('Любой жанр'),
  ...FALLBACK_GENRES.map((g) => ({ value: g, label: g })),
];
const fallbackYears = [allItem('Любой год'), ...fallbackYearItems()];

interface FilterState {
  q: string;
  type: string;
  status: string;
  genre: string;
  year: string;
  sort: CatalogSort;
  /** Пресет «Онгоинги сезона»: ongoing текущего года без pv/cm/music. */
  preset: boolean;
}

/** Тип внутри пресета: исключённый пресетом сбрасывается в «любой». */
const typeForPreset = (type: string) =>
  ((SEASON_ONGOING_EXCLUDED_TYPES as readonly string[]).includes(type)
    ? ALL
    : type);

function initialFilters(): FilterState {
  const params = new URLSearchParams(window.location.search);
  const pick = (key: string, items: { value: string }[]) => {
    const value = params.get(key) ?? ALL;
    return items.some((i) => i.value === value) ? value : ALL;
  };
  // Пресет из ссылки сильнее status/year в ней: сезон мог смениться с
  // момента сохранения ссылки, пресет всегда про текущий сезон. Тип,
  // который пресет исключает (pv/cm/music), тоже сбрасывается: вместе с
  // пресетом он даёт гарантированно пустую выдачу.
  const preset = params.get('preset') === 'season-ongoing';
  const type = pick('type', typeItems);
  return {
    q: params.get('q') ?? '',
    type: preset ? typeForPreset(type) : type,
    status: preset ? 'ongoing' : pick('status', statusItems),
    // Жанр из ссылки с тайтла принимаем как есть, даже если его нет в списке.
    genre: params.get('genre') || ALL,
    // Год раньше 1980 из ссылки принимается, если он в разумном диапазоне:
    // классика достижима фильтром и до загрузки снимка.
    year: preset
      ? String(currentCatalogSeason().year)
      : parseCatalogYearParam(params.get('year')) ?? ALL,
    sort: parseCatalogSort(params.get('sort')),
    preset,
  };
}

function toApiFilters(filters: FilterState, offset: number): CatalogFilters {
  const value = (v: string) => (v === ALL ? undefined : v);
  return {
    q: filters.q.trim() || undefined,
    type: value(filters.type),
    status: value(filters.status),
    genre: value(filters.genre),
    year: value(filters.year),
    limit: PAGE_SIZE,
    offset,
  };
}

function toLocalFilters(filters: FilterState): LocalCatalogFilters {
  const value = (v: string) => (v === ALL ? undefined : v);
  return {
    q: filters.q.trim() || undefined,
    type: value(filters.type),
    status: value(filters.status),
    genre: value(filters.genre),
    year: value(filters.year),
    excludeTypes: filters.preset ? SEASON_ONGOING_EXCLUDED_TYPES : undefined,
  };
}

function syncUrl(filters: FilterState): void {
  const params = new URLSearchParams();
  if (filters.q.trim()) params.set('q', filters.q.trim());
  for (const key of ['type', 'status', 'genre', 'year'] as const) {
    if (filters[key] !== ALL) params.set(key, filters[key]);
  }
  if (filters.preset) params.set('preset', 'season-ongoing');
  if (filters.sort !== 'default') params.set('sort', filters.sort);
  const query = params.toString();
  // Состояние возврата в history.state не затираем сменой фильтра.
  window.history.replaceState(
    window.history.state, '', query ? `/?${query}` : '/',
  );
}

function ContinueRow({ items }: { items: WatchPosition[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="continue-title" className="continue-block">
      <h2 id="continue-title" className="section-title">Продолжить просмотр</h2>
      <div className="continue-row">
        {items.map((item) => {
          const progress = item.duration ? Math.min(100, (item.seconds / item.duration) * 100) : 0;
          return (
            <a key={item.shikimoriId} className="continue-card" href={animePath(item.shikimoriId)}>
              <span className="continue-poster">
                <Poster url={item.posterUrl} name={item.title} />
              </span>
              <span className="continue-main">
                <span className="continue-name">{item.title}</span>
                <span className="muted small">
                  Серия {item.episode} · с {formatTime(item.seconds)}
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

/** Ненавязчивый индикатор версии локальной копии каталога. */
function CatalogCacheIndicator({ status, fallback }: {
  status: CatalogCacheStatus;
  fallback: boolean;
}) {
  const label = catalogCacheStatusLabel(status)
    ?? (fallback ? 'Локальная копия пока недоступна · каталог загружается постранично' : null);
  if (!label) return null;
  return (
    <p
      className="catalog-cache-status"
      role="status"
      aria-live="polite"
      data-testid="catalog-cache-status"
      data-state={fallback && status.state === 'unavailable' ? 'fallback' : status.state}
    >
      <span className="catalog-cache-dot" aria-hidden="true" />
      {label}
    </p>
  );
}

type Phase = 'init' | 'snapshot' | 'fallback';

type CatalogSearchModule = typeof import('../app/catalog-search');

export function CatalogPage({ restorePlace }: { restorePlace: boolean }) {
  // Возврат по Back/Forward: запись каталога несёт shown/scroll/фокус в
  // history.state (catalog-return.ts). Прямая навигация создаёт запись
  // без состояния: первая порция и верх страницы.
  const [returnState] = useState<CatalogReturnState | null>(
    () => parseCatalogReturnState(window.history.state, PAGE_SIZE),
  );
  const [filters, setFilters] = useState<FilterState>(initialFilters);
  const [searchInput, setSearchInput] = useState(filters.q);
  const [phase, setPhase] = useState<Phase>('init');
  const [snapshot, setSnapshot] = useState<CatalogSnapshotData | null>(null);
  const [facets, setFacets] = useState<CatalogFacets | null>(null);
  // Поисковый индекс строится ленивым чанком порциями и только по запросу:
  // searchReadyFor — массив снимка, для которого индекс уже готов.
  const [searchReadyFor, setSearchReadyFor] = useState<CanonicalTitle[] | null>(null);
  const [searchError, setSearchError] = useState(false);
  const [searchAttempt, setSearchAttempt] = useState(0);
  const searchModuleRef = useRef<CatalogSearchModule | null>(null);
  // Последний готовый результат поиска: при смене версии снимка он остаётся
  // на экране с пометкой, пока индекс новой версии строится, прокрутка
  // и подгрузка не сбрасываются скелетоном. Результат привязан к объекту
  // фильтров: чужая выдача под новым запросом не показывается.
  const lastSearchResultRef = useRef<{
    filters: FilterState; items: CanonicalTitle[];
  } | null>(null);
  const [cacheStatus, setCacheStatus] = useState<CatalogCacheStatus>(
    { state: 'loading', version: null, builtAt: null },
  );
  const savedPlace = restorePlace ? returnState : null;
  const [shown, setShown] = useState(savedPlace?.shown ?? PAGE_SIZE);
  // Запасной постраничный путь: свои items/total, чтобы ошибка страницы
  // не теряла уже загруженное и не смешивалась с локальным снимком.
  const [fallbackItems, setFallbackItems] = useState<CanonicalTitle[] | null>(null);
  const [fallbackTotal, setFallbackTotal] = useState(0);
  const [fallbackDegraded, setFallbackDegraded] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const [appendError, setAppendError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [continueItems] = useState<WatchPosition[]>(() => listContinue());
  // Мобильный тулбар: фасеты живут в нижнем шите, на десктопе тот же блок
  // разворачивается в строку тулбара (display: contents), DOM не дублируется.
  const [mobileToolbar, setMobileToolbar] = useState(
    () => window.matchMedia('(max-width: 640px)').matches,
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersButtonRef = useRef<HTMLButtonElement>(null);
  const filterPanelRef = useRef<HTMLDivElement>(null);
  // Приоритет постеров только первого ряда сетки, остальные lazy.
  const [firstRowCount, setFirstRowCount] = useState(
    () => catalogFirstRowCount(window.innerWidth),
  );
  const requestSeq = useRef(0);
  const snapshotRef = useRef<CatalogSnapshotData | null>(null);
  const phaseRef = useRef<Phase>('init');
  const syncingRef = useRef(false);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const prevFiltersRef = useRef<FilterState | null>(null);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const fallbackCountRef = useRef(0);
  const focusHrefRef = useRef(savedPlace?.focusHref ?? null);
  // Восстановление места после Back ждёт карточек; пока оно не применено,
  // сохранение состояния выключено, иначе промежуточный верх страницы
  // затрёт сохранённую позицию.
  const restoreRef = useRef(
    savedPlace && (savedPlace.scrollY > 0 || savedPlace.focusHref)
      ? savedPlace
      : null,
  );
  const hasSession = Boolean(getSession());

  useEffect(() => {
    const query = window.matchMedia('(max-width: 640px)');
    const onChange = () => {
      setMobileToolbar(query.matches);
      if (!query.matches) setFiltersOpen(false);
    };
    const onResize = () => setFirstRowCount(catalogFirstRowCount(window.innerWidth));
    query.addEventListener('change', onChange);
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      query.removeEventListener('change', onChange);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const closeFilters = (returnFocus = true) => {
    setFiltersOpen(false);
    if (returnFocus) {
      window.requestAnimationFrame(() => filtersButtonRef.current?.focus());
    }
  };

  // Открытый шит: прокрутка страницы заморожена, фокус уходит на первый
  // фильтр; закрытие любым путём возвращает фокус на кнопку «Фильтры».
  useEffect(() => {
    if (!filtersOpen || !mobileToolbar) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const raf = window.requestAnimationFrame(() => {
      filterPanelRef.current
        ?.querySelector<HTMLElement>('[data-testid="type-select"]')
        ?.focus();
    });
    return () => {
      document.body.style.overflow = previousOverflow;
      window.cancelAnimationFrame(raf);
    };
  }, [filtersOpen, mobileToolbar]);

  const onFilterPanelKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      // Открытый список селекта закрывается своим Escape, шит не трогаем.
      if (document.querySelector('[role="listbox"][data-state="open"]')) return;
      event.preventDefault();
      closeFilters();
      return;
    }
    if (event.key !== 'Tab') return;
    const panel = filterPanelRef.current;
    if (!panel) return;
    const focusable = [...panel.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )].filter((el) => el.getClientRects().length > 0);
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const saveReturnState = () => {
    if (restoreRef.current || window.location.pathname !== '/') return;
    window.history.replaceState(
      withCatalogReturnState(window.history.state, {
        shown: Math.max(shownRef.current, fallbackCountRef.current),
        scrollY: window.scrollY | 0,
        focusHref: focusHrefRef.current,
      }),
      '',
      window.location.pathname + window.location.search,
    );
  };
  const saveReturnStateRef = useRef(saveReturnState);
  saveReturnStateRef.current = saveReturnState;

  const applySnapshot = (next: CatalogSnapshotData) => {
    const previous = snapshotRef.current;
    // Фоновое обновление не должно дёргать позицию: фильтры и число
    // показанных карточек и так сохраняются состоянием, прокрутку
    // возвращаем на место после перерендера новой версии.
    const scrollY = previous && previous.version !== next.version ? window.scrollY : null;
    snapshotRef.current = next;
    setSnapshot(next);
    if (fallbackCountRef.current > shownRef.current) {
      setShown(fallbackCountRef.current);
    }
    phaseRef.current = 'snapshot';
    setPhase('snapshot');
    setError(null);
    setAppendError(false);
    if (scrollY !== null && scrollY > 0) {
      window.requestAnimationFrame(() => {
        if (Math.abs(window.scrollY - scrollY) > 2) window.scrollTo(0, scrollY);
      });
    }
  };

  const loadFallback = async (
    offset: number, append: boolean,
  ): Promise<{ count: number; total: number } | null> => {
    const seq = ++requestSeq.current;
    try {
      const page = await fetchCatalog(toApiFilters(filtersRef.current, offset));
      if (seq !== requestSeq.current) return null;
      setFallbackTotal(page.total);
      setFallbackDegraded(page.degradedCount ?? page.degraded?.length ?? 0);
      setError(null);
      setAppendError(false);
      setFallbackItems((prev) => (append && prev ? [...prev, ...page.items] : page.items));
      return { count: page.items.length, total: page.total };
    } catch (e) {
      if (seq !== requestSeq.current) return null;
      if (append) {
        // Уже загруженные карточки остаются, повтор — кнопкой у алерта.
        setAppendError(true);
      } else {
        setFallbackItems((prev) => prev ?? null);
        setError(e);
      }
      return null;
    } finally {
      if (seq === requestSeq.current) setLoadingMore(false);
    }
  };

  // Первый вход и возврат по Back в запасном пути: догружаем страницы,
  // пока не наберётся сохранённое число карточек (или весь результат).
  const loadFallbackInitial = async (target: number = shownRef.current) => {
    let loaded = 0;
    for (;;) {
      const page = await loadFallback(loaded, loaded > 0);
      if (!page || page.count === 0) return;
      loaded += page.count;
      if (loaded >= target || loaded >= page.total) return;
    }
  };

  const sync = async () => {
    if (syncingRef.current || !getSession()) return;
    syncingRef.current = true;
    try {
      const result = await syncCatalogSnapshot(snapshotRef.current, {
        store: catalogSnapshotStore(),
        onStatus: setCacheStatus,
      });
      setCacheStatus(result.status);
      if (result.snapshot) {
        applySnapshot(result.snapshot);
      } else if (isUnauthorized(result.error)) {
        setError(result.error);
      } else if (phaseRef.current !== 'fallback') {
        // Копии нет и скачать не вышло (500/офлайн/старый backend):
        // постраничный путь через SW-кэш, контроль версии продолжит
        // попытки по расписанию и при появлении снимка переключит экран.
        phaseRef.current = 'fallback';
        setPhase('fallback');
        void loadFallbackInitial();
      }
    } finally {
      syncingRef.current = false;
    }
  };
  const syncRef = useRef(sync);
  syncRef.current = sync;

  // Первый вход: локальная копия сразу на экран, проверка версии фоном.
  useEffect(() => {
    if (!hasSession) return;
    let cancelled = false;
    void (async () => {
      const local = await catalogSnapshotStore().read();
      if (cancelled) return;
      if (local && !snapshotRef.current) {
        snapshotRef.current = local;
        setSnapshot(local);
        phaseRef.current = 'snapshot';
        setPhase('snapshot');
        setCacheStatus({ state: 'checking', version: local.version, builtAt: local.builtAt });
      } else if (!local) {
        // Первый визит: первая страница постраничного пути показывается
        // сразу, пока полный снимок качается фоном для офлайна и поиска.
        phaseRef.current = 'fallback';
        setPhase('fallback');
        void loadFallbackInitial();
      }
      void syncRef.current();
    })();
    return () => { cancelled = true; };
    // Только при монтировании: дальше версию проверяют триггеры ниже.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSession]);

  // Контроль актуальности: каждые 15 минут с jitter, при возврате
  // фокуса/видимости и сети. В hidden таймер не дёргает version:
  // вкладка, открытая часами, не должна жечь Workers requests.
  // Ошибка проверки (500/офлайн) копию не ломает — sync честно ставит
  // stale/offline и следующая проверка повторяет.
  useEffect(() => {
    if (!hasSession) return;
    let timer = 0;
    let lastTriggeredAt: number | null = null;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(tick, catalogVersionCheckDelayMs());
    };
    const tick = () => {
      if (document.visibilityState === 'visible') void syncRef.current();
      schedule();
    };
    const triggered = (force = false) => {
      const now = Date.now();
      // Online не штормит и означает возврат сети после офлайна:
      // проверка сразу, без минутной защиты от пачки focus/visible.
      if (!force && !shouldRunTriggeredVersionCheck(lastTriggeredAt, now)) return;
      lastTriggeredAt = now;
      void syncRef.current();
      schedule();
    };
    const onOnline = () => triggered(true);
    const onVisible = () => {
      if (document.visibilityState === 'visible') triggered();
    };
    schedule();
    window.addEventListener('online', onOnline);
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [hasSession]);

  // Позиция и число карточек пишутся в запись каталога по мере прокрутки
  // и подгрузки, чтобы Back из тайтла вернул ровно сюда. Вмешательство
  // пользователя до завершения восстановления отменяет его.
  useEffect(() => {
    if (!hasSession) return;
    let timer = 0;
    const onScroll = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => saveReturnStateRef.current(), 150);
    };
    const cancelRestore = () => { restoreRef.current = null; };
    const events = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const;
    window.addEventListener('scroll', onScroll, { passive: true });
    events.forEach((event) => window.addEventListener(event, cancelRestore, { passive: true }));
    return () => {
      window.removeEventListener('scroll', onScroll);
      events.forEach((event) => window.removeEventListener(event, cancelRestore));
      window.clearTimeout(timer);
    };
  }, [hasSession]);

  // Поиск с дебаунсом: запрос уходит после паузы в наборе.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilters((prev) => (prev.q === searchInput ? prev : { ...prev, q: searchInput }));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (!hasSession) return;
    syncUrl(filters);
    // Монтирование (в т.ч. возврат по Back с подгруженными карточками)
    // shown не сбрасывает; сброс — только на реальную смену фильтра.
    if (prevFiltersRef.current !== null) {
      restoreRef.current = null;
      focusHrefRef.current = null;
      setShown(PAGE_SIZE);
    }
    // Смена только сортировки сеть не дёргает: она локальная и в запасном
    // пути применяется к уже загруженным карточкам.
    const prev = prevFiltersRef.current;
    prevFiltersRef.current = filters;
    const onlySortChanged = prev !== null
      && prev.q === filters.q && prev.type === filters.type
      && prev.status === filters.status && prev.genre === filters.genre
      && prev.year === filters.year;
    // Локальный снимок фильтруется мгновенно без сети; сеть нужна только
    // запасному постраничному пути.
    if (phaseRef.current === 'fallback' && !onlySortChanged) {
      setFallbackItems(null);
      setError(null);
      setAppendError(false);
      void loadFallbackInitial(PAGE_SIZE);
    }
    // loadFallback читает фильтры из ref; пересоздание не нужно.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, hasSession]);

  // Индекс нужен только поиску: без запроса первый экран его не строит.
  // Запрос из ссылки или набор в поле (до дебаунса) запускает ленивый чанк
  // и построение порциями вне рендера; смена снимка отменяет устаревшее
  // построение, новая версия без запроса индекс не пересобирает.
  const searchWanted = Boolean(searchInput.trim() || filters.q.trim());
  useEffect(() => {
    if (!snapshot || !searchWanted || searchReadyFor === snapshot.items) return;
    const items = snapshot.items;
    let cancelled = false;
    setSearchError(false);
    void import('../app/catalog-search')
      .then(async (m) => {
        const ready = await m.prepareCatalogSearch(items, {
          isCancelled: () => cancelled,
        });
        if (cancelled || !ready) return;
        searchModuleRef.current = m;
        setSearchReadyFor(items);
      })
      .catch(() => { if (!cancelled) setSearchError(true); });
    return () => { cancelled = true; };
  }, [snapshot, searchWanted, searchReadyFor, searchAttempt]);
  const searchPending = Boolean(
    snapshot && filters.q.trim() && searchReadyFor !== snapshot.items,
  );
  const filtered = useMemo(() => {
    if (!snapshot) return [];
    const local = toLocalFilters(filters);
    // С запросом результат даёт только готовый индекс; до готовности
    // экран показывает подготовку поиска, а не пустой/частичный список.
    const matched = local.q
      ? (searchReadyFor === snapshot.items && searchModuleRef.current
        ? searchModuleRef.current.filterCatalogItems(snapshot.items, local)
        : [])
      : filterCatalogItemsByFacets(snapshot.items, local);
    return sortCatalogItems(matched, filters.sort);
  }, [snapshot, filters, searchReadyFor]);
  useEffect(() => {
    if (!searchPending && filters.q.trim()) {
      lastSearchResultRef.current = { filters, items: filtered };
    }
  }, [filtered, searchPending, filters]);
  // Тот же объект фильтров: смена снимка его не трогает, смена запроса
  // или фасета создаёт новый, и чужая выдача на экране не остаётся.
  const lastSearchResult = lastSearchResultRef.current?.filters === filters
    ? lastSearchResultRef.current.items
    : null;
  const displayedFiltered = searchPending && lastSearchResult
    ? lastSearchResult
    : filtered;
  const searchPreparingWithoutResult = searchPending && !lastSearchResult;
  // Запасной путь без снимка: сортировка честно применяется только к уже
  // загруженным карточкам (подпись под тулбаром), подгрузка добавляет
  // следующую страницу в общий порядок загруженного.
  // Запасной путь: backend отдаёт ongoing текущего года, промо-типы
  // пресета срезаются здесь; сырые fallbackItems остаются для offset
  // подгрузки, а total честно уменьшается на уже увиденные скрытые.
  const sortedFallbackItems = useMemo(
    () => (fallbackItems
      ? sortCatalogItems(
        filters.preset
          ? fallbackItems.filter((title) => isSeasonOngoingTitle(title))
          : fallbackItems,
        filters.sort,
      )
      : null),
    [fallbackItems, filters.sort, filters.preset],
  );
  // Фасеты считаются один раз на снимок (WeakMap по массиву в ленивом
  // модуле), рендеры и смена фильтров каталог заново не сканируют. Пока
  // снимка или модуля нет — запасной список без счётчиков; сбой загрузки
  // чанка панель не ломает, фильтрация по ссылке продолжает работать.
  // Выбранный жанр/год из ссылки остаётся в списке, даже если в снимке
  // его нет: фильтр честно покажет пустой результат, а не сбросится молча.
  useEffect(() => {
    if (!snapshot) return;
    let cancelled = false;
    void import('../app/catalog-facets')
      .then((m) => { if (!cancelled) setFacets(m.catalogFacetsFor(snapshot.items)); })
      .catch(() => { /* запасной список остаётся на экране */ });
    return () => { cancelled = true; };
  }, [snapshot]);
  const genreItems = useMemo(() => (facets
    ? [allItem('Любой жанр', facets.total), ...facets.genres]
    : fallbackGenreItems), [facets]);
  const yearItems = useMemo(() => (facets
    ? [allItem('Любой год', facets.total), ...facets.years]
    : fallbackYears), [facets]);
  // Жанр из ссылки может отличаться регистром от формы в снимке: для
  // селекта выравниваем значение по фасету, фильтрация и так без регистра.
  const genreSelectValue = genreItems.find(
    (i) => i.value.toLowerCase() === filters.genre.toLowerCase(),
  )?.value ?? filters.genre;
  const genreSelectItems = useMemo(
    () => withSelected(genreItems, genreSelectValue),
    [genreItems, genreSelectValue],
  );
  const yearSelectItems = useMemo(
    () => withSelected(yearItems, filters.year),
    [yearItems, filters.year],
  );
  const items: CanonicalTitle[] | null = useMemo(() => (phase === 'snapshot'
    ? displayedFiltered.slice(0, shown)
    : phase === 'fallback'
      ? sortedFallbackItems
      : snapshot
        ? displayedFiltered.slice(0, shown)
        : null), [phase, displayedFiltered, shown, sortedFallbackItems, snapshot]);
  const fallbackHidden = phase === 'fallback' && filters.preset && fallbackItems
    ? fallbackItems.length - (sortedFallbackItems?.length ?? 0)
    : 0;
  const total = phase === 'fallback'
    ? Math.max(0, fallbackTotal - fallbackHidden)
    : displayedFiltered.length;
  const fallbackRawLoaded = fallbackItems?.length ?? 0;
  const fallbackHasMore = phase === 'fallback' && fallbackRawLoaded < fallbackTotal;
  // Пока в постраничном пути есть незагруженные страницы, итог пресета
  // только верхняя граница: скрытые промо-типы в них ещё не видны.
  const totalIsUpperBound = phase === 'fallback' && filters.preset
    && fallbackHasMore;
  const degraded = phase === 'fallback'
    ? fallbackDegraded
    : (snapshot?.degradedCount ?? snapshot?.degraded.length ?? 0);
  fallbackCountRef.current = fallbackItems?.length ?? 0;

  // Число подгруженных карточек — часть состояния возврата.
  useEffect(() => {
    saveReturnStateRef.current();
  }, [shown, fallbackItems]);

  // Восстановление места после Back: ждём, пока карточки реально на
  // экране в сохранённом числе, затем прокрутка и фокус на карточку
  // без сдвига страницы (preventScroll), чтобы фокус не уводил от места.
  const itemsLength = items?.length ?? null;
  useEffect(() => {
    const restore = restoreRef.current;
    // Пока поиск готовится, карточек ещё нет: место не восстанавливаем
    // по пустому списку, ждём готовый результат.
    if (!restore || itemsLength === null || searchPreparingWithoutResult) return;
    if (itemsLength < Math.min(restore.shown, total)) return;
    let attempts = 0;
    let timer = 0;
    let cancelled = false;
    const apply = () => {
      if (cancelled || restoreRef.current !== restore) return;
      window.scrollTo(0, restore.scrollY);
      attempts += 1;
      const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
      if (Math.abs(window.scrollY - restore.scrollY) > 2
        && restore.scrollY <= maxScroll + 2 && attempts < 20) {
        timer = window.setTimeout(apply, 100);
        return;
      }
      const card = restore.focusHref
        ? document.querySelector(`a[href="${restore.focusHref}"]`)
        : null;
      const target = (card as HTMLElement | null)
        ?? document.getElementById('content');
      target?.focus({ preventScroll: true });
      restoreRef.current = null;
      saveReturnStateRef.current();
    };
    const raf = window.requestAnimationFrame(apply);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [itemsLength, total, searchPreparingWithoutResult]);

  if (!hasSession || isUnauthorized(error)) {
    return (
      <main className="container page">
        <h1 className="page-title">Каталог</h1>
        <p className="muted">Весь каталог аниме в одном месте.</p>
        <LoginRequired returnTo="/" />
      </main>
    );
  }

  // Ручная смена типа/статуса/года выключает пресет: он больше не
  // описывает выдачу. Поиск, жанр и сортировка внутри пресета живут.
  const setFilter = (key: 'type' | 'status' | 'genre' | 'year') => (value: string) =>
    setFilters((prev) => ({
      ...prev, [key]: value, preset: key === 'genre' ? prev.preset : false,
    }));
  const season = currentCatalogSeason();
  const togglePreset = () => setFilters((prev) => (prev.preset
    ? { ...prev, preset: false, status: ALL, year: ALL }
    : {
      ...prev,
      preset: true,
      status: 'ongoing',
      year: String(season.year),
      // Исключённый пресетом тип (pv/cm/music) сбрасывается, иначе
      // включение пресета поверх него даёт пустую выдачу без объяснения.
      type: typeForPreset(prev.type),
    }));
  const hasSearchFilters = filters.q.trim() !== '' || filters.preset
    || [filters.type, filters.status, filters.genre, filters.year]
      .some((v) => v !== ALL);
  const hasActiveFilters = hasSearchFilters || filters.sort !== 'default';
  const activeFacetCount = [filters.type, filters.status, filters.genre, filters.year]
    .filter((v) => v !== ALL).length;
  const resetFacets = () => setFilters((prev) => ({
    ...prev, type: ALL, status: ALL, genre: ALL, year: ALL, preset: false,
  }));
  const resetFilters = () => {
    setSearchInput('');
    setFilters({
      q: '', type: ALL, status: ALL, genre: ALL, year: ALL,
      sort: 'default', preset: false,
    });
  };
  // Чипы активных фильтров видны и при непустой выдаче, а не только в
  // пустом состоянии: каждый чип снимает свой фильтр, рядом сброс всего.
  const activeChips: { key: string; label: string; clear: () => void }[] = [];
  if (filters.q.trim()) {
    activeChips.push({
      key: 'q',
      label: `Поиск: ${filters.q.trim()}`,
      clear: () => {
        setSearchInput('');
        setFilters((prev) => ({ ...prev, q: '' }));
      },
    });
  }
  const facetChip = (
    key: 'type' | 'status' | 'genre' | 'year',
    title: string,
    valueLabel: string,
  ) => {
    if (filters[key] !== ALL) {
      activeChips.push({
        key,
        label: `${title}: ${valueLabel}`,
        clear: () => setFilters((prev) => ({ ...prev, [key]: ALL })),
      });
    }
  };
  facetChip('type', 'Тип', typeItems.find((i) => i.value === filters.type)?.label ?? filters.type);
  if (filters.preset) {
    // Один чип пресета вместо пары статус+год, которые он выставил.
    activeChips.push({
      key: 'preset',
      label: `Онгоинги сезона: ${season.label}`,
      clear: () => setFilters((prev) => ({
        ...prev, preset: false, status: ALL, year: ALL,
      })),
    });
  } else {
    facetChip('status', 'Статус', statusItems.find((i) => i.value === filters.status)?.label ?? filters.status);
    facetChip('year', 'Год', filters.year);
  }
  facetChip('genre', 'Жанр', genreSelectValue);
  if (filters.sort !== 'default') {
    activeChips.push({
      key: 'sort',
      label: `Сортировка: ${CATALOG_SORT_ITEMS.find((i) => i.value === filters.sort)?.label ?? filters.sort}`,
      clear: () => setFilters((prev) => ({ ...prev, sort: 'default' })),
    });
  }
  // Общий размер каталога известен только по локальному снимку; в
  // постраничном пути счётчик не притворяется, что знает его.
  const catalogTotal = phase !== 'fallback' && snapshot ? snapshot.items.length : null;
  const loadMoreLabel = catalogLoadMoreLabel(
    phase === 'fallback' ? fallbackRawLoaded : items?.length ?? 0,
    phase === 'fallback' ? fallbackTotal : total,
    PAGE_SIZE,
  );
  const loadMore = () => {
    if (phase === 'fallback') {
      if (!items) return;
      setLoadingMore(true);
      // Offset — по сырым загруженным: скрытые пресетом карточки уже
      // заняли свои места в постраничной выдаче backend.
      void loadFallback(fallbackRawLoaded, true);
    } else {
      setShown((prev) => prev + PAGE_SIZE);
    }
  };
  // Клик по карточке фиксирует фокус и позицию до push в тайтл: Back
  // вернёт фокус на эту карточку, а не на верх страницы.
  const onCatalogClickCapture = (event: MouseEvent) => {
    const anchor = (event.target as HTMLElement).closest?.('a');
    const href = anchor?.getAttribute('href');
    if (href?.startsWith('/anime/')) {
      focusHrefRef.current = href;
      saveReturnStateRef.current();
    }
  };
  const retry = () => {
    setError(null);
    setAppendError(false);
    void syncRef.current().then(() => {
      if (phaseRef.current === 'fallback' && !fallbackItems) void loadFallbackInitial();
    });
  };

  return (
    <main className="container page catalog-page" onClickCapture={onCatalogClickCapture}>
      <h1 className="page-title">Каталог</h1>
      <p className="muted catalog-lead">Весь каталог аниме в одном месте.</p>
      <CatalogCacheIndicator status={cacheStatus} fallback={phase === 'fallback'} />

      {!hasSearchFilters ? <ContinueRow items={continueItems} /> : null}

      <div className="catalog-presets" aria-label="Быстрые подборки каталога">
        <button
          type="button"
          className={`chip catalog-preset${filters.preset ? ' active' : ''}`}
          data-testid="catalog-preset-season-ongoing"
          aria-pressed={filters.preset}
          onClick={togglePreset}
        >
          Онгоинги сезона · {season.label}
        </button>
        {filters.preset ? (
          <span className="muted small" role="status">
            Выходящие сейчас тайтлы этого года, без промо-роликов и клипов.
          </span>
        ) : null}
      </div>

      <div className="toolbar catalog-toolbar">
        <div className="field grow catalog-search-field">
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
        {mobileToolbar ? (
          <button
            ref={filtersButtonRef}
            type="button"
            className={`btn btn-ghost catalog-filters-button${activeFacetCount > 0 ? ' is-active' : ''}`}
            data-testid="catalog-filters-button"
            aria-haspopup="dialog"
            aria-expanded={filtersOpen}
            aria-controls="catalog-filter-panel"
            aria-label={activeFacetCount > 0
              ? `Фильтры, активных: ${activeFacetCount}`
              : 'Фильтры'}
            onClick={() => setFiltersOpen(true)}
          >
            Фильтры
            {activeFacetCount > 0 ? (
              <span className="catalog-filters-count" aria-hidden="true">
                {activeFacetCount}
              </span>
            ) : null}
          </button>
        ) : null}
        {mobileToolbar && filtersOpen ? (
          <div
            className="catalog-filter-backdrop"
            aria-hidden="true"
            onClick={() => closeFilters()}
          />
        ) : null}
        <div
          ref={filterPanelRef}
          id="catalog-filter-panel"
          className={`catalog-filter-panel${filtersOpen ? ' is-open' : ''}`}
          data-testid="catalog-filter-panel"
          role={mobileToolbar ? 'dialog' : undefined}
          aria-modal={mobileToolbar && filtersOpen ? true : undefined}
          aria-label={mobileToolbar ? 'Фильтры каталога' : undefined}
          aria-hidden={mobileToolbar && !filtersOpen ? true : undefined}
          inert={mobileToolbar && !filtersOpen ? true : undefined}
          onKeyDown={mobileToolbar ? onFilterPanelKeyDown : undefined}
        >
          <div className="catalog-sheet-head">
            <span className="catalog-sheet-title">Фильтры</span>
            <button
              type="button"
              className="btn btn-ghost catalog-sheet-close"
              aria-label="Закрыть фильтры"
              data-testid="catalog-filters-close"
              onClick={() => closeFilters()}
            >
              ✕
            </button>
          </div>
          <AppSelect label="Тип" className="catalog-type-field" items={typeItems} value={filters.type}
            onValueChange={setFilter('type')} testId="type-select" />
          <AppSelect label="Статус" className="catalog-status-field" items={statusItems} value={filters.status}
            onValueChange={setFilter('status')} testId="status-select" />
          <AppSelect label="Жанр" className="catalog-genre-field" items={genreSelectItems} value={genreSelectValue}
            onValueChange={setFilter('genre')} testId="genre-select" />
          <AppSelect label="Год" className="catalog-year-field" items={yearSelectItems} value={filters.year}
            onValueChange={setFilter('year')} testId="year-select" />
          <div className="catalog-sheet-foot">
            <button
              type="button"
              className="btn btn-ghost"
              disabled={activeFacetCount === 0}
              data-testid="catalog-filters-reset"
              onClick={resetFacets}
            >
              Сбросить фильтры
            </button>
            <button
              type="button"
              className="btn btn-primary"
              data-testid="catalog-filters-apply"
              onClick={() => closeFilters()}
            >
              Показать
            </button>
          </div>
        </div>
        <AppSelect label="Сортировка" items={CATALOG_SORT_ITEMS} value={filters.sort}
          className="catalog-sort-field"
          onValueChange={(value) => setFilters((prev) => ({
            ...prev, sort: parseCatalogSort(value),
          }))}
          testId="catalog-sort-select" />
      </div>

      {activeChips.length > 0 ? (
        <div className="catalog-active-filters" data-testid="catalog-active-filters"
          aria-label="Активные фильтры">
          {activeChips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              className="chip catalog-filter-chip"
              aria-label={`Убрать фильтр: ${chip.label}`}
              onClick={chip.clear}
            >
              <span>{chip.label}</span>
              <span aria-hidden="true">×</span>
            </button>
          ))}
          <button
            type="button"
            className="chip catalog-filter-reset"
            data-testid="catalog-reset-filters"
            onClick={resetFilters}
          >
            Сбросить всё
          </button>
        </div>
      ) : null}

      {phase === 'fallback' && filters.sort !== 'default' ? (
        <p className="muted small catalog-sort-note" role="status"
          data-testid="catalog-sort-fallback-note">
          Локальная копия каталога пока недоступна, поэтому сортировка
          применяется только к уже загруженным тайтлам.
        </p>
      ) : null}

      {degraded > 0 ? (
        <p className="alert" role="status">
          Каталог временно может быть неполным.
        </p>
      ) : null}

      {error && !items ? (
        <ErrorState error={error} onRetry={retry} />
      ) : phase === 'snapshot' && searchPending && searchError ? (
        <div className="empty-state tall" role="alert" data-testid="catalog-search-error">
          <strong>Не удалось подготовить поиск.</strong>
          <span>Каталог на месте, поиск по названиям пока недоступен.</span>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setSearchAttempt((prev) => prev + 1)}
          >
            Повторить
          </button>
        </div>
      ) : phase === 'snapshot' && searchPreparingWithoutResult ? (
        <>
          <p className="muted" role="status" data-testid="catalog-search-pending">
            Готовим поиск по каталогу…
          </p>
          <SkeletonGrid />
        </>
      ) : items === null ? (
        <>
          <p className="muted" role="status">Загружаем каталог…</p>
          <SkeletonGrid />
        </>
      ) : items.length === 0 && !fallbackHasMore ? (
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
          ) : (
            <a className="btn btn-primary" href="/schedule">Посмотреть расписание</a>
          )}
        </div>
      ) : (
        <>
          <p className="muted small catalog-count" role="status" data-testid="catalog-count">
            {catalogCountLabel(total, catalogTotal, hasSearchFilters, totalIsUpperBound)}
          </p>
          {phase === 'snapshot' && searchPending ? (
            <p className="muted small" role="status" data-testid="catalog-search-pending">
              Обновляем поиск по новой версии каталога…
            </p>
          ) : null}
          <div className="poster-grid" data-testid="catalog-grid">
            {items.map((title, index) => (
              <TitleCard key={title.shikimoriId} title={title} priority={index < firstRowCount} />
            ))}
          </div>
          {appendError ? (
            <p className="alert" role="alert">
              Не удалось подгрузить ещё, уже показанные тайтлы на месте.{' '}
              <button
                type="button"
                className="btn btn-ghost"
                disabled={loadingMore}
                data-testid="catalog-more-retry"
                onClick={loadMore}
              >
                {loadingMore ? 'Загружаем…' : 'Повторить подгрузку'}
              </button>
            </p>
          ) : null}
          <div className="load-more">
            {loadMoreLabel ? (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={loadingMore}
                aria-label={catalogLoadMoreAriaLabel(
                  phase === 'fallback' ? fallbackRawLoaded : items.length,
                  phase === 'fallback' ? fallbackTotal : total,
                  PAGE_SIZE,
                ) ?? undefined}
                data-testid="catalog-more"
                onClick={loadMore}
              >
                {loadingMore ? 'Загружаем…' : loadMoreLabel}
              </button>
            ) : null}
            <p className="muted small load-more-shown" role="status"
              data-testid="catalog-shown">
              {catalogShownLabel(items.length, total, totalIsUpperBound)}
            </p>
          </div>
        </>
      )}
    </main>
  );
}
