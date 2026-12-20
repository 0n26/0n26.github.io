// AnHub service worker (этап 4): оболочка PWA + офлайн-каталог + постеры.
//
// SYNC: константы и регулярки ниже продублированы из src/app/sw-rules.ts
// (статический SW не может импортировать TS-модуль). Меняешь там — меняй
// здесь; расхождение ловит tests/sw-rules.test.ts.
//
// Решения Никиты:
// - офлайн-каталог без ограничений по сроку: нет TTL, нет очистки при
//   выходе, версионирование оболочки кэш каталога не сносит;
// - видео офлайн нет: stream/плейлисты/медиа не кэшируются никогда;
// - каталог закрытый: кэш отдаётся только запросу с Authorization (сессия
//   в localStorage), ключ записи — URL без токена;
// - постеры — отдельный ограниченный кэш (allowlist хостов, SWR, лимиты и
//   отдельный кап opaque-записей), чтобы офлайн-карточки были с картинками
//   и кэш картинок не вытеснял каталог по квоте.
const SHELL_CACHE = 'anhub-shell-v2';
const SHELL_CACHE_PREFIX = 'anhub-shell-';
const CATALOG_CACHE = 'anhub-catalog-v1';
const GATEWAY_ORIGIN = 'https://anhub-gateway.0n26.workers.dev';
const CATALOG_PATH_RE = /^\/api\/catalog\/(?:index|search|schedule|title\/\d+)\/?$/;
const FORBIDDEN_PATH_RE = /^\/(?:api\/(?:auth|admin|me|invites|members|friends)|auth)(?:\/|$)/;
const FORBIDDEN_SEGMENT_RE = /\/(?:stream|episodes)(?:\/|$)/;
const VIDEO_PATH_RE = /\.(?:m3u8|ts|mp4|webm|mkv|mov)$/i;
const CATALOG_NETWORK_TIMEOUT_MS = 3500;
const SENSITIVE_PARAMS = new Set(['token', 'access_token', 'session', 'authorization', 'auth']);
const POSTER_CACHE = 'anhub-posters-v1';
const POSTER_CACHE_PREFIX = 'anhub-posters-';
const POSTER_HOST_SUFFIXES = [
  'shikimori.io',
  'shikimori.one',
  'shikimori.me',
  'aniliberty.top',
  'animevost.org',
  'cover.imglib.info',
  'static.yani.tv',
];
const POSTER_IMAGE_PATH_RE = /\.(?:jpe?g|png|webp|avif|gif)$/i;
const POSTER_EXCLUDED_PATH_RE = /\/(?:stream|episodes|screenshots)(?:\/|$)/i;
const POSTER_MAX_ENTRIES = 240;
const POSTER_MAX_BYTES = 50331648; // 48 МиБ
const POSTER_MAX_SINGLE_BYTES = 2097152; // 2 МиБ
const POSTER_MAX_OPAQUE_ENTRIES = 60;
const POSTER_OPAQUE_ESTIMATED_BYTES = 524288; // 512 КиБ
// SYNC: src/app/sw-rules.ts POSTER_REVALIDATE_MS / POSTER_TRIM_EVERY_WRITES.
const POSTER_REVALIDATE_MS = 604800000; // 7 дней
const POSTER_TRIM_EVERY_WRITES = 20;
function shouldRevalidatePoster(dateHeader, now = Date.now()) {
  if (!dateHeader) return true;
  const cachedAt = Date.parse(dateHeader);
  return !Number.isFinite(cachedAt) || now - cachedAt >= POSTER_REVALIDATE_MS;
}
function shouldTrimPosterCache(entryCount, writesSinceTrim) {
  return entryCount > POSTER_MAX_ENTRIES || writesSinceTrim >= POSTER_TRIM_EVERY_WRITES;
}

const SHELL = [
  '/',
  '/manifest.webmanifest',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
];
const STATIC_RE = /\.(?:js|css|woff2?|png|svg|ico|webmanifest)$/;

function isCatalogPath(pathname) {
  return CATALOG_PATH_RE.test(pathname)
    && !FORBIDDEN_PATH_RE.test(pathname)
    && !FORBIDDEN_SEGMENT_RE.test(pathname)
    && !VIDEO_PATH_RE.test(pathname);
}

function isCatalogRequest(request, url) {
  if (request.method !== 'GET') return false;
  // Без сессии кэш не отдаём и не пополняем: анонимный запрос идёт в сеть
  // и честно получает 401 от gateway.
  if (!request.headers.has('authorization')) return false;
  if (url.origin !== GATEWAY_ORIGIN && url.origin !== self.location.origin) return false;
  return isCatalogPath(url.pathname);
}

function catalogCacheKey(url) {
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

function isStaleShellCache(name) {
  return name.startsWith(SHELL_CACHE_PREFIX) && name !== SHELL_CACHE;
}

function isStalePosterCache(name) {
  return name.startsWith(POSTER_CACHE_PREFIX) && name !== POSTER_CACHE;
}

function isPosterHost(hostname) {
  const host = hostname.toLowerCase();
  return POSTER_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

// Только GET картинок постеров с allowlist-хостов. Видео/stream сюда не
// попадают: destination у них не image, расширения не картинок, а сегменты
// stream/episodes/screenshots запрещены явно.
function isPosterRequest(request, url) {
  if (request.method !== 'GET') return false;
  if (request.destination !== 'image') return false;
  if (request.headers.has('authorization') || request.headers.has('range')) return false;
  if (url.protocol !== 'https:') return false;
  if (!isPosterHost(url.hostname)) return false;
  if (!POSTER_IMAGE_PATH_RE.test(url.pathname)) return false;
  if (POSTER_EXCLUDED_PATH_RE.test(url.pathname)) return false;
  if (FORBIDDEN_SEGMENT_RE.test(url.pathname) || VIDEO_PATH_RE.test(url.pathname)) return false;
  for (const name of url.searchParams.keys()) {
    if (SENSITIVE_PARAMS.has(name.toLowerCase())) return false;
  }
  return true;
}

function posterCacheKey(url) {
  const key = new URL(url.href);
  key.hash = '';
  return key.href;
}

// Читаемый ответ кэшируем только как 200-картинку в лимите размера;
// HTTP-ошибки не кэшируем никогда. Opaque (status 0) — запасной путь для
// хостов без CORS, его число отдельно капает вытеснение.
function shouldCachePosterResponse(res) {
  if (res.type === 'opaque') return res.status === 0;
  if (res.status !== 200) return false;
  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  if (!contentType.startsWith('image/') && contentType !== 'application/octet-stream') return false;
  const length = Number(res.headers.get('content-length'));
  if (res.headers.has('content-length')
    && (!Number.isFinite(length) || length <= 0 || length > POSTER_MAX_SINGLE_BYTES)) return false;
  return true;
}

// План вытеснения из sw-rules.ts: записи от старых к новым, сносим самые
// старые, пока не влезем в лимиты числа, суммарного размера и opaque.
function planPosterEviction(entries) {
  let count = entries.length;
  let bytes = entries.reduce((sum, entry) => sum + Math.max(0, entry.bytes), 0);
  let opaque = entries.filter((entry) => entry.opaque).length;
  const evict = [];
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

async function trimPosterCache(cache) {
  const requests = await cache.keys();
  const entries = [];
  for (const request of requests) {
    const res = await cache.match(request, { ignoreVary: true });
    if (!res) continue;
    const opaque = res.type === 'opaque';
    let bytes = POSTER_OPAQUE_ESTIMATED_BYTES;
    if (!opaque) {
      const length = Number(res.headers.get('content-length'));
      if (Number.isFinite(length) && length > 0) {
        bytes = length;
      } else {
        try { bytes = (await res.clone().blob()).size || bytes; } catch { /* оценка выше */ }
      }
    }
    entries.push({ key: request.url, bytes, opaque });
  }
  for (const key of planPosterEviction(entries)) {
    await cache.delete(key, { ignoreVary: true });
  }
}

// Записи и вытеснение сериализуем: страница каталога грузит десятки
// постеров разом, параллельные trim-ы гонялись бы за одними ключами.
let posterWriteChain = Promise.resolve();
let posterWritesSinceTrim = 0;
function queuePosterWrite(task) {
  posterWriteChain = posterWriteChain.then(task, task).catch(() => {});
  return posterWriteChain;
}

async function storePoster(cache, key, res) {
  // res — отдельный клон под кэш; размер читаемого ответа без
  // content-length проверяем по факту и oversized в кэш не кладём.
  if (res.type !== 'opaque' && !res.headers.has('content-length')) {
    try {
      const size = (await res.clone().blob()).size;
      if (size <= 0 || size > POSTER_MAX_SINGLE_BYTES) return;
    } catch {
      return;
    }
  }
  await cache.put(key, res);
  posterWritesSinceTrim += 1;
  // Полный скан кэша пачками, а не после каждого постера страницы.
  if (shouldTrimPosterCache((await cache.keys()).length, posterWritesSinceTrim)) {
    posterWritesSinceTrim = 0;
    await trimPosterCache(cache);
  }
}

// Хосты, где CORS-проба уже падала, а no-cors сработал: не дёргаем их
// двойным запросом на каждый постер до перезапуска SW.
const posterCorsUnsupportedHosts = new Set();

/**
 * Сетевой запрос постера. Сначала пробуем читаемый CORS-вариант (без
 * кук): у него видны статус/тип/размер и нет раздувания квоты opaque.
 * CORS не отдали или сервер ответил ошибкой — идём исходным no-cors
 * запросом, как это сделал бы сам <img>: постер должен показаться, даже
 * если кэшировать его можно только как opaque или нельзя вовсе.
 * Возвращает { res, store } — store это клон для кэша или null.
 */
async function fetchPosterFromNetwork(request, url) {
  let corsThrew = false;
  if (!posterCorsUnsupportedHosts.has(url.hostname)) {
    let corsRes = null;
    try {
      corsRes = await fetch(new Request(request, { mode: 'cors', credentials: 'omit' }));
    } catch {
      corsRes = null; // нет CORS или нет сети — решает исходный запрос ниже
      corsThrew = true;
    }
    if (corsRes && shouldCachePosterResponse(corsRes)) {
      return { res: corsRes, store: corsRes.clone() };
    }
    if (corsRes && corsRes.status === 200) {
      // Сервер честно отдал 200, но не картинку/oversized: показываем как
      // есть, в кэш не кладём и второй запрос не делаем.
      return { res: corsRes, store: null };
    }
  }
  const res = await fetch(request);
  // Хост помечаем без-CORS, только если проба именно упала, а исходный
  // запрос сработал; честная HTTP-ошибка читаемого ответа — не повод.
  if (corsThrew && res.type === 'opaque' && res.status === 0) {
    posterCorsUnsupportedHosts.add(url.hostname);
  }
  return { res, store: shouldCachePosterResponse(res) ? res.clone() : null };
}

/**
 * Постеры: stale-while-revalidate. Есть кэш — отдаём сразу (офлайн и
 * мгновенно), обновление идёт в фоне и заменяет запись только хорошим
 * ответом. Нет кэша — сеть; HTTP-ошибку и сетевой сбой не подменяем
 * заглушкой, <img> честно покажет alt/fallback карточки.
 */
async function posterFetch(request, url, registerBackground) {
  let cache;
  let key;
  let cached;
  try {
    cache = await caches.open(POSTER_CACHE);
    key = posterCacheKey(url);
    cached = await cache.match(key, { ignoreVary: true });
  } catch {
    // Cache Storage недоступен: постер просто идёт из сети ниже.
    cache = null;
    cached = undefined;
  }

  if (cached) {
    // Свежий кэшированный постер сеть не дёргает вовсе.
    if (!shouldRevalidatePoster(cached.headers.get('date'))) return cached;
    // Сеть ревалидации не сериализуем (десятки постеров страницы), в
    // очередь ставим только саму запись в кэш с вытеснением.
    registerBackground((async () => {
      try {
        const { store } = await fetchPosterFromNetwork(request, url);
        if (store) await queuePosterWrite(() => storePoster(cache, key, store));
      } catch {
        /* офлайн/ошибка ревалидации: кэшированный постер остаётся */
      }
    })());
    return cached;
  }

  try {
    const { res, store } = await fetchPosterFromNetwork(request, url);
    if (store && cache && key) {
      registerBackground(queuePosterWrite(() => storePoster(cache, key, store)));
    }
    return res;
  } catch {
    // Сети нет и кэша нет: честный 504 вместо отклонённого respondWith
    // (Load failed), карточка покажет свой fallback постера.
    return new Response(null, { status: 504, headers: { 'x-anhub-cache': 'miss-offline' } });
  }
}

// Хешированные ассеты сборки (/assets/index-*.js|css и шрифты из CSS) при
// первой загрузке идут мимо SW (он ещё не контроллер), поэтому install сам
// достаёт их из HTML/CSS и кладёт в precache — иначе офлайн после первого
// визита даёт пустую страницу (поймано проверкой этапа 4).
async function precacheBuildAssets(cache) {
  const html = await (await fetch('/', { cache: 'reload' })).text();
  const assets = new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]));
  for (const asset of [...assets]) {
    if (asset.endsWith('.css')) {
      const css = await (await fetch(asset, { cache: 'reload' })).text();
      for (const m of css.matchAll(/url\((\/assets\/[^)]+)\)/g)) assets.add(m[1]);
    }
  }
  await cache.addAll([...assets].map((path) => new Request(path, { cache: 'reload' })));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      // cache: 'reload' — оболочку берём из сети, а не из HTTP-кэша, иначе
      // новая версия SW может закешировать старую оболочку.
      .then(async (cache) => {
        // По одному и без падения install целиком: одна недоступная иконка
        // не должна оставлять людей на старом SW.
        await Promise.allSettled(SHELL.map((path) =>
          cache.add(new Request(path, { cache: 'reload' }))));
        await precacheBuildAssets(cache).catch(() => { /* ассеты доберёт runtime-кэш */ });
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      // Сносим только старые версии оболочки и постеров. Кэш каталога (без
      // срока и без очистки при выходе — решение Никиты) и чужие кэши
      // origin-а живут. Постеры заодно подрезаем под текущие лимиты.
      .then((keys) => Promise.allSettled(
        keys.filter((k) => isStaleShellCache(k) || isStalePosterCache(k))
          .map((k) => caches.delete(k)),
      ))
      .then(() => caches.open(POSTER_CACHE))
      .then((cache) => queuePosterWrite(() => trimPosterCache(cache)))
      .then(() => self.clients.claim()),
  );
});

/**
 * Синтетический ответ вместо упавшего fetch. respondWith никогда не должен
 * отклоняться: отклонённый промис браузер показывает как TypeError
 * «Load failed» без статуса и тела, клиент не может отличить офлайн от
 * бага. Честный 503 с JSON-ошибкой и CORS-заголовком клиент разбирает как
 * обычную ошибку API и показывает локальную копию/повтор.
 */
function offlineJsonResponse() {
  return new Response(JSON.stringify({
    error: { code: 'offline', message: 'Сеть недоступна, сохранённой копии этого ответа ещё нет.' },
  }), {
    status: 503,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': self.location.origin,
      'cache-control': 'no-store',
      'x-anhub-cache': 'miss-offline',
    },
  });
}

/** Копия из кэша с честной пометкой, что сеть не дала свежий ответ. */
function staleCatalogResponse(cached) {
  const headers = new Headers(cached.headers);
  headers.set('access-control-allow-origin', self.location.origin);
  headers.set('x-anhub-cache', 'stale');
  return new Response(cached.clone().body, { status: 200, headers });
}

/**
 * Каталог: network-first с таймаутом, а не stale-while-revalidate — при
 * живой сети список и расписание всегда свежие, SWR показывал бы вчерашние
 * данные до следующего визита. Сеть медленнее таймаута и кэш есть — отдаём
 * кэш, а запрос продолжает идти в фоне и обновляет запись.
 *
 * Устойчивость (живой лог: 500 без CORS и Load failed из respondWith):
 * - сетевой сбой, включая ответ 500 без CORS-заголовков (для fetch это
 *   TypeError, а не Response): есть копия — отдаём её, нет копии —
 *   синтетический 503 JSON, но не отклонённый respondWith;
 * - читаемый HTTP 5xx: копия подменяет ошибку сервера (каталог на экране
 *   честнее пустой ошибки), без копии ошибка отдаётся как есть;
 * - 401/403/404 кэшем НЕ подменяем никогда: истёкшая сессия должна честно
 *   разлогинить, а не показывать закрытый каталог из кэша.
 * Проверка версии и снимок целиком (/api/catalog/version|snapshot) сюда не
 * попадают по allowlist: их хранит и контролирует IndexedDB клиента.
 */
async function catalogFetch(request, url) {
  let cache = null;
  let key = null;
  let cached;
  try {
    cache = await caches.open(CATALOG_CACHE);
    key = catalogCacheKey(url);
    cached = await cache.match(key, { ignoreVary: true });
  } catch {
    cached = undefined; // Cache Storage недоступен — идём только в сеть
  }

  const network = fetch(request).then(async (res) => {
    if (res.status === 200 && cache && key) {
      try {
        // Ключ — строка URL без заголовков: токен в запись не попадает, а
        // Vary: Authorization ответа не мешает матчу по ключу.
        await cache.put(key, res.clone());
      } catch {
        /* запись не влезла (квота/Vary: *) — ответ всё равно отдаём */
      }
    }
    if (cached && res.status >= 500) return staleCatalogResponse(cached);
    return res;
  });

  if (!cached) {
    try {
      return await network;
    } catch {
      return offlineJsonResponse();
    }
  }

  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(staleCatalogResponse(cached)), CATALOG_NETWORK_TIMEOUT_MS);
  });
  try {
    return await Promise.race([network, timeout]);
  } catch {
    // Сеть упала раньше таймаута — сохранённый каталог.
    return staleCatalogResponse(cached);
  } finally {
    clearTimeout(timer);
    // Если победил таймаут, network ещё жив: его результат обновит кэш,
    // а его ошибка не должна всплывать необработанной.
    network.catch(() => {});
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Офлайн-каталог: cross-origin gateway (или same-origin, если gateway
  // когда-нибудь проксируют через свой домен), только allowlist путей.
  if (isCatalogRequest(request, url)) {
    // Последний рубеж: respondWith не отклоняется никогда (Load failed).
    event.respondWith(catalogFetch(request, url).catch(() => offlineJsonResponse()));
    return;
  }

  // Постеры каталога: cross-origin картинки с allowlist-хостов, SWR.
  // Фоновую ревалидацию/запись держим через waitUntil, чтобы SW не убили
  // до обновления кэша.
  if (isPosterRequest(request, url)) {
    let background = Promise.resolve();
    const response = posterFetch(request, url, (promise) => { background = promise; })
      .catch(() => new Response(null, { status: 504, headers: { 'x-anhub-cache': 'miss-offline' } }));
    event.waitUntil(response.then(() => background).catch(() => {}));
    event.respondWith(response);
    return;
  }

  if (url.origin !== self.location.origin) return;
  // Никогда не трогаем API/авторизацию/видео на своём origin.
  if (/^\/(api|auth)(\/|$)/.test(url.pathname) || VIDEO_PATH_RE.test(url.pathname)) return;

  if (request.mode === 'navigate') {
    // Навигация: HTML network-first, чтобы новая оболочка не залипала;
    // офлайн — кэшированная оболочка (SPA сама разберёт маршрут).
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put('/', copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const shell = await caches.match('/', { ignoreVary: true }).catch(() => undefined);
          if (shell) return shell;
          // Оболочки в кэше нет и сети нет: честная офлайн-страница, а не
          // отклонённый respondWith (Load failed в консоли и пустой экран).
          return new Response(
            '<!doctype html><html lang="ru"><meta charset="utf-8">'
            + '<title>AnHub офлайн</title><body style="font-family:system-ui;padding:24px">'
            + '<h1>Нет сети</h1><p>AnHub ещё не сохранён в этом браузере. '
            + 'Подключитесь к сети и откройте каталог один раз — дальше он будет доступен офлайн.</p>',
            { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } },
          );
        }),
    );
    return;
  }

  if (STATIC_RE.test(url.pathname)) {
    if (url.pathname.startsWith('/assets/')) {
      // Хешированные ассеты сборки неизменяемы: cache-first.
      event.respondWith(
        caches.match(request, { ignoreVary: true })
          .catch(() => undefined)
          .then((cached) => cached ?? fetch(request).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
            }
            return res;
          }))
          .catch(() => new Response(null, { status: 504, headers: { 'x-anhub-cache': 'miss-offline' } })),
      );
      return;
    }
    // Нехешированная статика (иконки, манифест): stale-while-revalidate,
    // чтобы обновление иконки/манифеста не ждало смены версии оболочки.
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        const cached = await cache.match(request, { ignoreVary: true });
        const network = fetch(request).then(async (res) => {
          if (res.ok) {
            try { await cache.put(request, res.clone()); } catch { /* квота */ }
          }
          return res;
        });
        if (cached) {
          network.catch(() => {});
          return cached;
        }
        return network;
      }).catch(() => new Response(null, { status: 504, headers: { 'x-anhub-cache': 'miss-offline' } })),
    );
  }
});
