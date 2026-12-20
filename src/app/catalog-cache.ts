// Локальный кэш каталога в браузере: весь снимок каталога в IndexedDB,
// контроль версии лёгким запросом, фоновое обновление при новой версии.
//
// Почему IndexedDB, а не Cache Storage (как оболочка и постеры в SW):
// снимок — структурированные данные (тысячи карточек), по которым клиент
// сам ищет, фильтрует и листает; Cache Storage хранит HTTP-ответы по URL
// и годится для страниц/картинок, но не для запроса по данным. Одна запись
// IndexedDB заменяется атомарно одним put: читатель никогда не видит
// полуобновлённый каталог. Постеры остаются в SW-кэше anhub-posters-v1,
// страницы тайтла/расписания — в SW-кэше anhub-catalog-v1 (офлайн-запасной
// путь), stream/auth/admin/видео не кэшируются нигде.
//
// Приватность та же, что у офлайн-каталога SW: снимок пишется только после
// сессии (запросы с Authorization), при выходе не очищается, но без сессии
// интерфейс его не показывает и не читает.
import { ApiError } from './api';
import {
  fetchCatalogSnapshot, fetchCatalogVersion,
  type CanonicalTitle, type CatalogSnapshotResponse, type CatalogVersionResponse,
} from './catalog';

/** Локальная копия снимка каталога целиком. */
export interface CatalogSnapshotData {
  version: number;
  builtAt: string | null;
  sources: string[];
  degraded: string[];
  total: number;
  items: CanonicalTitle[];
  /** Когда копия записана в этот браузер (ISO). */
  storedAt: string;
}

/**
 * Состояние локальной копии для индикатора:
 * - loading: локальной копии ещё нет, качаем первый снимок;
 * - checking: копия на экране, проверяем версию на сервере;
 * - current: версия совпала с серверной, каталог актуален;
 * - updating: на сервере новее, качаем снимок фоном, на экране старая копия;
 * - offline: сети нет, на экране локальная копия;
 * - stale: сервер недоступен/ответил ошибкой (500 и т.п.), на экране
 *   локальная копия, проверка повторится позже — каталог не ломается;
 * - unavailable: копии нет и скачать не вышло (экран уйдёт в запасной путь).
 */
export type CatalogCacheState =
  | 'loading' | 'checking' | 'current' | 'updating' | 'offline' | 'stale' | 'unavailable';

export interface CatalogCacheStatus {
  state: CatalogCacheState;
  /** Версия копии на экране; null — копии ещё нет. */
  version: number | null;
  builtAt: string | null;
  /** Версия на сервере, если проверка её узнала и она новее локальной. */
  remoteVersion?: number | null;
}

/** Период фоновой проверки версии, пока открыт каталог. */
export const CATALOG_VERSION_CHECK_MS = 5 * 60_000;

/** Версия из ответа backend: число или цифровая строка; мусор — null. */
export function normalizeCatalogVersion(raw: unknown): number | null {
  const value = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : raw;
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** Ответ snapshot → локальная копия; битая форма — null, копию не трогаем. */
export function snapshotFromResponse(
  raw: CatalogSnapshotResponse | null | undefined,
  storedAt = new Date().toISOString(),
): CatalogSnapshotData | null {
  if (!raw || !Array.isArray(raw.items)) return null;
  const version = normalizeCatalogVersion(raw.version);
  if (version === null) return null;
  const items = raw.items.filter(
    (item) => item && typeof item.shikimoriId === 'number' && item.titles,
  );
  return {
    version,
    builtAt: typeof raw.builtAt === 'string' ? raw.builtAt : null,
    sources: Array.isArray(raw.sources) ? raw.sources.filter((s) => typeof s === 'string') : [],
    degraded: Array.isArray(raw.degraded) ? raw.degraded.filter((s) => typeof s === 'string') : [],
    total: typeof raw.total === 'number' && raw.total >= items.length ? raw.total : items.length,
    items,
    storedAt,
  };
}

/** Локальная копия из IndexedDB: та же проверка формы, что у ответа сети. */
export function normalizeStoredSnapshot(raw: unknown): CatalogSnapshotData | null {
  if (!raw || typeof raw !== 'object') return null;
  const stored = raw as Partial<CatalogSnapshotData>;
  const snapshot = snapshotFromResponse(
    stored as CatalogSnapshotResponse,
    typeof stored.storedAt === 'string' ? stored.storedAt : new Date(0).toISOString(),
  );
  return snapshot;
}

// --- хранилище снимка ---

export interface CatalogSnapshotStore {
  read(): Promise<CatalogSnapshotData | null>;
  write(snapshot: CatalogSnapshotData): Promise<void>;
}

const DB_NAME = 'anhub-catalog';
const DB_VERSION = 1;
const STORE_NAME = 'snapshot';
const RECORD_KEY = 'current';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB недоступна'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
    request.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
}

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

/**
 * IndexedDB-хранилище: одна запись на весь снимок. Сбой IndexedDB (приватный
 * режим, квота, блокировка) не роняет каталог: read отдаёт null, write
 * молча не сохраняет — экран работает на скачанном снимке из памяти, а
 * офлайн в таком браузере честно недоступен.
 */
export function createIndexedDbCatalogStore(): CatalogSnapshotStore {
  return {
    async read() {
      try {
        const db = await openDb();
        try {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const raw = await idbRequest(tx.objectStore(STORE_NAME).get(RECORD_KEY));
          return normalizeStoredSnapshot(raw);
        } finally {
          db.close();
        }
      } catch {
        return null;
      }
    },
    async write(snapshot) {
      try {
        const db = await openDb();
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          await idbRequest(tx.objectStore(STORE_NAME).put(snapshot, RECORD_KEY));
          await new Promise<void>((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error ?? new Error('IndexedDB tx failed'));
            tx.onabort = () => reject(tx.error ?? new Error('IndexedDB tx aborted'));
          });
        } finally {
          db.close();
        }
      } catch {
        /* квота/приватный режим: снимок останется только в памяти вкладки */
      }
    },
  };
}

let defaultStore: CatalogSnapshotStore | null = null;
export function catalogSnapshotStore(): CatalogSnapshotStore {
  defaultStore ??= createIndexedDbCatalogStore();
  return defaultStore;
}

// --- локальный поиск и фильтры: зеркало backend filterTitles + search ---

export interface LocalCatalogFilters {
  q?: string;
  year?: string;
  type?: string;
  genre?: string;
  status?: string;
}

function searchTokens(text: string): string[] {
  return text.toLowerCase().replace(/ё/g, 'е').split(/[^a-zа-я0-9]+/i).filter(Boolean);
}

/** Расстояние Левенштейна с ранним выходом за пределом опечаток. */
function editDistanceWithin(a: string, b: string, limit: number): boolean {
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
 * Запрос с опечатками: каждое слово запроса совпадает со словом названия
 * точно, префиксом или с 1 опечаткой (2 — для слов от 8 букв). Короткие
 * слова (<4 букв) опечаток не терпят: иначе «кот» находил бы половину каталога.
 */
function matchesWithTypos(title: CanonicalTitle, queryTokens: string[]): boolean {
  const titleTokens = [title.titles.ru, title.titles.en, title.titles.original]
    .flatMap((t) => (t ? searchTokens(t) : []));
  return queryTokens.every((queryToken) => titleTokens.some((titleToken) => {
    if (titleToken.startsWith(queryToken)) return true;
    if (queryToken.length < 4) return false;
    return editDistanceWithin(queryToken, titleToken, queryToken.length >= 8 ? 2 : 1);
  }));
}

/**
 * Поиск и фильтры по локальной копии с той же семантикой, что backend
 * /index и /search: q — подстрока без учёта регистра в ru/en/original,
 * год — равенство, тип/статус/жанр — равенство без учёта регистра.
 * Порядок — порядок снимка, как в ответах backend.
 * Если точный поиск пуст, второй проход ищет с опечатками по словам
 * названия («фрирн» находит Фрирен): точные результаты опечатки не
 * разбавляют, а пустой экран при одной опечатке больше не тупик.
 */
export function filterCatalogItems(
  items: CanonicalTitle[],
  filters: LocalCatalogFilters,
): CanonicalTitle[] {
  const q = filters.q?.trim().toLowerCase() ?? '';
  const year = filters.year ? Number(filters.year) : null;
  const type = filters.type?.toLowerCase() ?? null;
  const genre = filters.genre?.toLowerCase() ?? null;
  const status = filters.status?.toLowerCase() ?? null;
  const passesFilters = (title: CanonicalTitle) => {
    if (year !== null && title.year !== year) return false;
    if (type && title.type?.toLowerCase() !== type) return false;
    if (genre && !title.genres.some((g) => g.toLowerCase() === genre)) return false;
    if (status && title.status?.toLowerCase() !== status) return false;
    return true;
  };
  const exact = items.filter((title) => passesFilters(title)
    && (!q || [title.titles.ru, title.titles.en, title.titles.original]
      .some((t) => t?.toLowerCase().includes(q))));
  if (!q || exact.length > 0) return exact;
  const queryTokens = searchTokens(q);
  if (queryTokens.length === 0) return exact;
  return items.filter((title) => passesFilters(title) && matchesWithTypos(title, queryTokens));
}

// --- синхронизация: проверка версии и фоновое обновление ---

export interface CatalogSyncDeps {
  store: CatalogSnapshotStore;
  fetchVersion?: () => Promise<CatalogVersionResponse>;
  fetchSnapshot?: () => Promise<CatalogSnapshotResponse>;
  /** navigator.onLine в момент сбоя: отличает офлайн от ошибки сервера. */
  isOnline?: () => boolean;
  onStatus?: (status: CatalogCacheStatus) => void;
}

export interface CatalogSyncResult {
  /** Копия для экрана после синхронизации; null — копии нет вовсе. */
  snapshot: CatalogSnapshotData | null;
  status: CatalogCacheStatus;
  /** Ошибка, если синхронизация не удалась (401 пробрасывается вызывающему). */
  error: unknown;
}

function statusOf(
  state: CatalogCacheState,
  snapshot: CatalogSnapshotData | null,
  remoteVersion?: number | null,
): CatalogCacheStatus {
  return {
    state,
    version: snapshot?.version ?? null,
    builtAt: snapshot?.builtAt ?? null,
    remoteVersion: remoteVersion ?? null,
  };
}

function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

function failureState(error: unknown, isOnline: () => boolean): 'offline' | 'stale' {
  if (!isOnline()) return 'offline';
  if (error instanceof ApiError && error.code === 'network_error') return 'offline';
  return 'stale';
}

/**
 * Проверка версии и обновление локальной копии.
 *
 * Локальная копия (если есть) остаётся на экране весь процесс: сначала
 * лёгкий запрос версии, при новой версии — скачивание снимка фоном и
 * атомарная замена записи IndexedDB. Ошибка сети/500 на любом шаге копию
 * не теряет и не портит: состояние offline/stale, следующая проверка
 * повторит. Версия сервера ниже локальной (eventual consistency KV,
 * откат) копию не даунгрейдит. 401 — сессия истекла: ошибка возвращается
 * вызывающему, каталог без сессии не показываем.
 */
export async function syncCatalogSnapshot(
  local: CatalogSnapshotData | null,
  deps: CatalogSyncDeps,
): Promise<CatalogSyncResult> {
  const fetchVersion = deps.fetchVersion ?? fetchCatalogVersion;
  const fetchSnapshot = deps.fetchSnapshot ?? fetchCatalogSnapshot;
  const isOnline = deps.isOnline
    ?? (() => typeof navigator === 'undefined' || navigator.onLine);
  const emit = (status: CatalogCacheStatus) => deps.onStatus?.(status);

  emit(statusOf(local ? 'checking' : 'loading', local));
  let remote: CatalogVersionResponse;
  try {
    remote = await fetchVersion();
  } catch (error) {
    if (isUnauthorized(error)) {
      return { snapshot: local, status: statusOf('unavailable', local), error };
    }
    // 500/нет сети на проверке версии: локальная копия продолжает работать,
    // контроль версии не ломается — повторим по расписанию/фокусу/online.
    const state = local ? failureState(error, isOnline) : 'unavailable';
    const status = statusOf(state, local);
    emit(status);
    return { snapshot: local, status, error };
  }

  const remoteVersion = normalizeCatalogVersion(remote?.version);
  if (local && (remoteVersion === null || remoteVersion <= local.version)) {
    // Серверная версия та же (или ниже из-за eventual consistency):
    // локальная копия актуальна, тяжёлый снимок не качаем.
    const status = statusOf('current', local, remoteVersion);
    emit(status);
    return { snapshot: local, status, error: null };
  }

  emit(statusOf(local ? 'updating' : 'loading', local, remoteVersion));
  let downloaded: CatalogSnapshotData | null;
  try {
    downloaded = snapshotFromResponse(await fetchSnapshot());
  } catch (error) {
    if (isUnauthorized(error)) {
      return { snapshot: local, status: statusOf('unavailable', local), error };
    }
    const state = local ? failureState(error, isOnline) : 'unavailable';
    const status = statusOf(state, local, remoteVersion);
    emit(status);
    return { snapshot: local, status, error };
  }
  if (!downloaded || (local && downloaded.version < local.version)) {
    // Битый ответ или снимок старше локального (гонка фаз): копию не трогаем.
    const status = statusOf(local ? 'stale' : 'unavailable', local, remoteVersion);
    emit(status);
    return { snapshot: local, status, error: new Error('snapshot response invalid') };
  }

  await deps.store.write(downloaded);
  const status = statusOf('current', downloaded, downloaded.version);
  emit(status);
  return { snapshot: downloaded, status, error: null };
}

/** Текст индикатора версии каталога; null — показывать нечего. */
export function catalogCacheStatusLabel(status: CatalogCacheStatus): string | null {
  const v = status.version !== null ? `v${status.version}` : null;
  switch (status.state) {
    case 'loading':
      return 'Загружаем каталог…';
    case 'checking':
      return v ? `Каталог ${v} · проверяем обновления…` : 'Проверяем обновления каталога…';
    case 'current':
      return v ? `Каталог ${v} · актуален` : null;
    case 'updating':
      return status.remoteVersion
        ? `Обновляем каталог до v${status.remoteVersion}…`
        : 'Обновляем каталог…';
    case 'offline':
      return v ? `Офлайн · локальная копия каталога ${v}` : 'Офлайн · локальной копии каталога ещё нет';
    case 'stale':
      return v
        ? `Не удалось проверить обновления · локальная копия каталога ${v}`
        : 'Не удалось загрузить каталог';
    case 'unavailable':
      return null;
    default:
      return null;
  }
}
