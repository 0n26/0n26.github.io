// Чистые правила service worker-а AnHub: стабильный роутер полной PWA
// (ADR 0024, этап 2), офлайн-каталог и постеры. Ядро поколений —
// src/app/pwa-core.ts, здесь каталог/постеры и реэкспорт констант роутера.
//
// public/sw.js — статический файл без сборки, импортировать этот модуль он
// не может, поэтому константы и регулярки продублированы там вручную.
// SYNC: при изменении значений здесь обнови public/sw.js; расхождение ловит
// tests/sw-rules.test.ts (сверяет текст sw.js с экспортами отсюда).
//
// Решения Никиты, зашитые в правила:
// - общая офлайн-копия без TTL: сохраняются только публичные метаданные,
//   никогда raw-ответы, поиск, персональные поля и секретные URL;
// - видео офлайн нет: stream/плейлисты/медиа не кэшируются никогда;
// - сессия обязательна в интерфейсе; наличие Authorization не является
//   проверкой прав офлайн, содержимое кэша не должно быть конфиденциальным;
// - постеры каталога кэшируются отдельно и ограниченно (см. правила
//   постеров ниже): офлайн-карточки не должны оставаться без картинок, но
//   кэш картинок не должен вытеснять каталог и оболочку по квоте;
// - respondWith никогда не отклоняется (живой лог: 500 без CORS давал
//   TypeError Load failed): сетевой сбой/5xx при наличии копии отдаёт копию,
//   без копии — синтетический 503 JSON с CORS; 401/403/404 кэшем не
//   подменяются. Весь каталог целиком и контроль его версии — IndexedDB
//   клиента (src/app/catalog-cache.ts), SW хранит страницы и постеры.

/** Legacy-кэш оболочки до поколений: источник переноса ассетов по хэшу,
 * сносится, когда есть предыдущая генерация. Новые версии живут в
 * anhub-gen-<buildId> (pwa-core.ts), указатель — anhub-pwa-meta-v1. */
export const SHELL_CACHE = 'anhub-shell-v2';
export const SHELL_CACHE_PREFIX = 'anhub-shell-';
/**
 * Кэш офлайн-каталога: отдельное имя без префикса оболочки, поэтому
 * версионирование оболочки его не трогает. Менять имя — только если формат
 * записей станет несовместимым (это снесёт весь офлайн-каталог у людей).
 */
export const CATALOG_CACHE = 'anhub-catalog-v2';
const PUBLIC_CATALOG_PARAMS = new Set(['format', 'limit', 'offset']);

/**
 * Единственный cross-origin, чьи ответы каталога кэшируются. Совпадает с
 * DEFAULT_GATEWAY_URL в src/app/api.ts. Если сборка переопределит адрес через
 * VITE_GATEWAY_URL, офлайн-каталог для такого gateway не заработает, пока
 * origin не добавят сюда и в public/sw.js (same-origin запросы разрешены
 * всегда — на случай будущего проксирования gateway через свой домен).
 */
export const GATEWAY_ORIGIN = 'https://anhub-gateway.0n26.workers.dev';

/**
 * Allowlist путей офлайн-каталога — реальные GET из src/app/catalog.ts:
 * список (/api/catalog/index), расписание
 * (/api/catalog/schedule) и карточка тайтла (/api/catalog/title/<id>).
 * Всё остальное под /api/catalog/ (…/title/<id>/stream,
 * …/title/<id>/voice/<voice>/episodes), поиск и фильтры сюда не попадают.
 */
export const CATALOG_PATH_RE = /^\/api\/catalog\/(?:index|schedule|title\/\d+)\/?$/;

/**
 * Явные запреты поверх allowlist-а: защита в глубину и читаемый список.
 * Соц-API (0N2-94) — members/friends и me/profile|lists — не кэшируется:
 * дружба, приватность и списки всегда свежие с сервера.
 */
export const FORBIDDEN_PATH_RE =
  /^\/(?:api\/(?:auth|admin|me|invites|members|friends)|auth)(?:\/|$)/;
export const FORBIDDEN_SEGMENT_RE = /\/(?:stream|episodes)(?:\/|$)/;
export const VIDEO_PATH_RE = /\.(?:m3u8|ts|mp4|webm|mkv|mov)$/i;

/**
 * Таймаут сети для каталога: дольше ждём только если кэша ещё нет.
 * Стратегия — network-first с таймаутом, а не stale-while-revalidate:
 * каталог и расписание должны быть свежими при живой сети (SWR показывал бы
 * вчерашнее расписание до следующего визита), а при медленной сети таймаут
 * отдаёт сохранённое, не дожидаясь зависания; сеть при этом продолжает
 * запрос в фоне и обновляет кэш к следующему открытию.
 */
export const CATALOG_NETWORK_TIMEOUT_MS = 3500;

/** Параметры, которым нельзя попадать в ключ кэша (токен — только в заголовке). */
const SENSITIVE_PARAMS = new Set(['token', 'access_token', 'session', 'authorization', 'auth']);

export interface CatalogRequestLike {
  method: string;
  url: string;
  /** Есть ли заголовок Authorization (значение SW не смотрит и не хранит). */
  hasAuthorization: boolean;
  /** Origin самого SW (self.location.origin), для same-origin gateway. */
  selfOrigin: string;
}

export function isCatalogPath(pathname: string): boolean {
  return CATALOG_PATH_RE.test(pathname)
    && !FORBIDDEN_PATH_RE.test(pathname)
    && !FORBIDDEN_SEGMENT_RE.test(pathname)
    && !VIDEO_PATH_RE.test(pathname);
}

/** Можно ли обслуживать запрос стратегией офлайн-каталога. */
export function isCatalogRequest(request: CatalogRequestLike): boolean {
  if (request.method !== 'GET') return false;
  if (!request.hasAuthorization) return false;
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return false;
  }
  if (url.origin !== GATEWAY_ORIGIN && url.origin !== request.selfOrigin) return false;
  return isCatalogPath(url.pathname) && [...url.searchParams].every(([key, value]) => PUBLIC_CATALOG_PARAMS.has(key)
    && (key === 'format' ? value === 'lite1' : /^\d+$/.test(value)));
}

/** Кэшируем только успешный ответ каталога; ошибки в кэш не кладём. */
export function shouldCacheCatalogResponse(status: number): boolean {
  return status === 200;
}

/**
 * Когда сохранённая копия подменяет ответ сети. Сетевой сбой (в том числе
 * ответ 500 без CORS-заголовков: для fetch это TypeError, а не Response) —
 * всегда, если копия есть. HTTP 5xx с читаемым ответом — тоже копия:
 * сервер лёг, каталог на экране честнее ошибки. 401/403/404 кэшем НЕ
 * подменяем никогда: истёкшая сессия должна честно разлогинить, а не
 * показывать закрытый каталог из кэша.
 */
export function shouldFallbackToCatalogCache(status: number): boolean {
  return status >= 500;
}

/**
 * Пути локального кэша каталога (IndexedDB, src/app/catalog-cache.ts):
 * проверка версии и снимок целиком SW не кэширует и не перехватывает —
 * версия обязана быть свежей с сервера, а снимок хранит IndexedDB, вторая
 * копия в Cache Storage только ела бы квоту. Allowlist выше их и так не
 * пропускает; функция — явный тест этого контракта.
 */
export function isCatalogSyncPath(pathname: string): boolean {
  return pathname === '/api/catalog/version' || pathname === '/api/catalog/snapshot';
}

/**
 * Ключ записи каталога: URL без токена (он в заголовке, в ключ не попадает),
 * без чувствительных параметров на всякий случай, с отсортированными
 * параметрами и без хвостового слеша — один запрос, одна запись.
 */
export function catalogCacheKey(rawUrl: string): string {
  const url = new URL(rawUrl);
  const path = url.pathname.length > 1 && url.pathname.endsWith('/')
    ? url.pathname.slice(0, -1)
    : url.pathname;
  const params = [...url.searchParams.entries()]
    .filter(([name]) => !SENSITIVE_PARAMS.has(name.toLowerCase()))
    .sort(([aName, aValue], [bName, bValue]) => (
      aName === bName ? aValue.localeCompare(bValue) : aName.localeCompare(bName)
    ));
  const query = new URLSearchParams(params).toString();
  return `${url.origin}${path}${query ? `?${query}` : ''}`;
}

/**
 * Что сносит activate: только старые версии кэша оболочки. Кэш каталога и
 * чужие кэши на том же origin (например, других проектов на *.github.io)
 * не трогаем.
 */
export function isStaleShellCache(name: string): boolean {
  return name.startsWith(SHELL_CACHE_PREFIX) && name !== SHELL_CACHE;
}

// ---------------------------------------------------------------------------
// Постеры офлайн.
//
// Откуда берутся URL: TitleCard/Poster (src/ui/TitleCard.tsx) рендерит
// <img src={posterUrl} referrerPolicy="no-referrer">, а posterUrl приходит
// из каталога backend-а. Канонический постер — Shikimori (poster.mainUrl /
// image.original), если его нет — постер релиза источника: AniLiberty
// (aniliberty.top/storage/…), AnimeVost (animevost.org/uploads/…), AnimeLIB
// (cover.imglib.info/…), YummyAnime (static.yani.tv/posters/…). AnimeGO
// отключён из каталога, его хостов в allowlist нет. Поэтому allowlist
// ниже — суффиксы именно
// этих хостов, а не «любая картинка из интернета»: аватарки Discord,
// кадры заставки плеера (…/system/screenshots/…) и прочие внешние картинки
// в кэш постеров не попадают.
//
// Стратегия в sw.js — stale-while-revalidate: есть кэш — отдаём сразу и
// обновляем в фоне не чаще раза в неделю; нет кэша — сеть, HTTP-ошибку и сетевой сбой отдаём как
// есть, заглушкой/чужим постером не подменяем. Видео и stream не попадают
// сюда по построению: только GET с destination=image, только расширения
// картинок, сегменты stream/episodes/screenshots запрещены явно.
// ---------------------------------------------------------------------------

/** Кэш постеров: отдельное имя, activate сносит только его старые версии. */
export const POSTER_CACHE = 'anhub-posters-v2';
export const POSTER_CACHE_PREFIX = 'anhub-posters-';

/** Суффиксы хостов постеров: сам хост и его поддомены (CDN Shikimori и т.п.). */
export const POSTER_HOST_SUFFIXES = [
  'shikimori.io',
  'shikimori.one',
  'shikimori.me',
  'aniliberty.top',
  'animevost.org',
  'cover.imglib.info',
  'static.yani.tv',
] as const;

/** Только растровые расширения постеров; svg и видео сюда не входят. */
export const POSTER_IMAGE_PATH_RE = /\.(?:jpe?g|png|webp|avif|gif)$/i;
/** Кадры заставки и всё просмотровое — не постеры, даже на хосте Shikimori. */
export const POSTER_EXCLUDED_PATH_RE = /\/(?:stream|episodes|screenshots)(?:\/|$)/i;

/**
 * Лимиты кэша постеров. Страница каталога — 60 карточек, поэтому 240 записей
 * это примерно четыре экрана каталога офлайн. 48 МиБ суммарно и 2 МиБ на
 * один постер: реальные постеры — десятки/сотни КБ, всё крупнее почти
 * наверняка не постер карточки.
 */
export const POSTER_MAX_ENTRIES = 240;
export const POSTER_MAX_BYTES = 50331648; // 48 МиБ
export const POSTER_MAX_SINGLE_BYTES = 2097152; // 2 МиБ

/**
 * Opaque-ответы (no-cors <img> без CORS у хоста) обрабатываем осторожно:
 * статус и размер у них не видны, поэтому 404 от битой ссылки неотличим от
 * настоящего постера, а Chrome для учёта квоты сильно «раздувает» размер
 * opaque-записей. Отсюда отдельный жёсткий кап числа opaque-записей (60 —
 * одна страница каталога) и оценочный размер записи для суммарного лимита.
 * Где хост отдаёт CORS, sw.js сначала пробует читаемый CORS-запрос и
 * кэширует обычный ответ с проверяемыми статусом, типом и размером;
 * opaque — только запасной путь.
 */
export const POSTER_MAX_OPAQUE_ENTRIES = 60;
export const POSTER_OPAQUE_ESTIMATED_BYTES = 524288; // 512 КиБ
/** Постеры по сути иммутабельны: фоновая ревалидация не чаще раза в неделю. */
export const POSTER_REVALIDATE_MS = 7 * 24 * 60 * 60 * 1000;
/** Полный скан кэша для вытеснения — не на каждой записи, а пачками. */
export const POSTER_TRIM_EVERY_WRITES = 20;

export function shouldRevalidatePoster(dateHeader: string | null, now = Date.now()): boolean {
  if (!dateHeader) return true;
  const cachedAt = Date.parse(dateHeader);
  return !Number.isFinite(cachedAt) || now - cachedAt >= POSTER_REVALIDATE_MS;
}

export function shouldTrimPosterCache(entryCount: number, writesSinceTrim: number): boolean {
  return entryCount > POSTER_MAX_ENTRIES || writesSinceTrim >= POSTER_TRIM_EVERY_WRITES;
}

export interface PosterRequestLike {
  method: string;
  url: string;
  /** Request.destination: у <img> и постера плеера это 'image'. */
  destination: string;
  /** Постеры публичные: запрос с Authorization в кэш не пускаем. */
  hasAuthorization?: boolean;
  /** Range-запросы (докачка видео и т.п.) не перехватываем. */
  hasRange?: boolean;
}

export function isPosterHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return POSTER_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

/** Можно ли обслуживать запрос стратегией кэша постеров. */
export function isPosterRequest(request: PosterRequestLike): boolean {
  if (request.method !== 'GET') return false;
  if (request.destination !== 'image') return false;
  if (request.hasAuthorization || request.hasRange) return false;
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return false;
  if (!isPosterHost(url.hostname)) return false;
  if (!POSTER_IMAGE_PATH_RE.test(url.pathname)) return false;
  if (POSTER_EXCLUDED_PATH_RE.test(url.pathname)) return false;
  if (FORBIDDEN_SEGMENT_RE.test(url.pathname) || VIDEO_PATH_RE.test(url.pathname)) return false;
  // Подписанные/токенные URL не кэшируем: ключ с токеном в Cache Storage
  // не нужен, а срок жизни такой ссылки всё равно ограничен.
  for (const name of url.searchParams.keys()) {
    if (SENSITIVE_PARAMS.has(name.toLowerCase())) return false;
  }
  return true;
}

export interface PosterResponseLike {
  status: number;
  /** Response.type: 'opaque' у no-cors, 'cors'/'basic' у читаемых. */
  type: string;
  contentType?: string | null;
  contentLength?: number | null;
}

/**
 * Что кладём в кэш постеров. Читаемый ответ — только 200 с типом картинки
 * (или octet-stream: часть CDN так отдаёт webp) и размером в лимите;
 * HTTP-ошибки не кэшируются никогда. Opaque — только status 0 (другого у
 * него не бывает) и только в пределах отдельного opaque-капа при вытеснении.
 */
export function shouldCachePosterResponse(response: PosterResponseLike): boolean {
  if (response.type === 'opaque') return response.status === 0;
  if (response.status !== 200) return false;
  const contentType = (response.contentType ?? '').toLowerCase();
  if (!contentType.startsWith('image/') && contentType !== 'application/octet-stream') {
    return false;
  }
  if (response.contentLength !== null && response.contentLength !== undefined) {
    if (!Number.isFinite(response.contentLength) || response.contentLength <= 0) return false;
    if (response.contentLength > POSTER_MAX_SINGLE_BYTES) return false;
  }
  return true;
}

/** Ключ записи постера: точный URL без фрагмента (query — часть адреса). */
export function posterCacheKey(rawUrl: string): string {
  const url = new URL(rawUrl);
  url.hash = '';
  return url.href;
}

export interface PosterCacheEntry {
  key: string;
  /** Измеренный размер читаемой записи или оценка для opaque. */
  bytes: number;
  opaque: boolean;
}

/**
 * План вытеснения: записи идут от старых к новым (порядок Cache.keys()),
 * возвращаем ключи самых старых, пока кэш не влезет во все три лимита —
 * число записей, суммарный размер и число opaque-записей.
 */
export function planPosterEviction(entries: PosterCacheEntry[]): string[] {
  let count = entries.length;
  let bytes = entries.reduce((sum, entry) => sum + Math.max(0, entry.bytes), 0);
  let opaque = entries.filter((entry) => entry.opaque).length;
  const evict: string[] = [];
  for (const entry of entries) {
    if (count <= POSTER_MAX_ENTRIES && bytes <= POSTER_MAX_BYTES
      && opaque <= POSTER_MAX_OPAQUE_ENTRIES) break;
    evict.push(entry.key);
    count -= 1;
    bytes -= Math.max(0, entry.bytes);
    if (entry.opaque) opaque -= 1;
  }
  return evict;
}

/** Что сносит activate из кэшей постеров: только старые версии anhub-posters-*. */
export function isStalePosterCache(name: string): boolean {
  return name.startsWith(POSTER_CACHE_PREFIX) && name !== POSTER_CACHE;
}

// ---------------------------------------------------------------------------
// Роутер поколений (ADR 0024): константы ядра, продублированные в sw.js.
// ---------------------------------------------------------------------------
export {
  PWA_META_CACHE,
  PWA_GENERATION_CACHE_PREFIX,
  PWA_POINTER_PATH,
  PWA_MANIFEST_PATH,
  PWA_BOOT_MAX_ATTEMPTS,
  PWA_DOWNLOAD_CONCURRENCY,
} from './pwa-core';
