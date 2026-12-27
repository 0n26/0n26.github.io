// AnHub service worker: стабильный роутер полной PWA (ADR 0024, этап 2) +
// офлайн-каталог + постеры. Список ассетов сборки роутер не несёт: версии
// приложения живут поколениями по release-manifest.json (см. блок роутера).
//
// SYNC: константы и регулярки ниже продублированы из src/app/sw-rules.ts
// (статический SW не может импортировать TS-модуль). Меняешь там — меняй
// здесь; расхождение ловит tests/sw-rules.test.ts.
//
// Решения Никиты:
// - офлайн-каталог без ограничений по сроку: нет TTL, нет очистки при
//   выходе, версионирование оболочки кэш каталога не сносит;
// - видео офлайн нет: stream/плейлисты/медиа не кэшируются никогда;
// - офлайн сохраняем только общие метаданные по allowlist; Authorization
//   остаётся условием интерфейса, а не проверкой прав в офлайне.
//   Поиск, фильтры, личные поля и подписанные URL не кэшируются.
// - постеры — отдельный ограниченный кэш (allowlist хостов, SWR, лимиты и
//   отдельный кап opaque-записей), чтобы офлайн-карточки были с картинками
//   и кэш картинок не вытеснял каталог по квоте.
const SHELL_CACHE = 'anhub-shell-v2';
const SHELL_CACHE_PREFIX = 'anhub-shell-';
const CATALOG_CACHE = 'anhub-catalog-v2';
const CATALOG_CACHE_PREFIX = 'anhub-catalog-';
const PUBLIC_CATALOG_PARAMS = new Set(['format', 'limit', 'offset']);
const GATEWAY_ORIGIN = 'https://anhub-gateway.0n26.workers.dev';
const CATALOG_PATH_RE = /^\/api\/catalog\/(?:index|schedule|title\/\d+)\/?$/;
const FORBIDDEN_PATH_RE = /^\/(?:api\/(?:auth|admin|me|invites|members|friends)|auth)(?:\/|$)/;
const FORBIDDEN_SEGMENT_RE = /\/(?:stream|episodes)(?:\/|$)/;
const VIDEO_PATH_RE = /\.(?:m3u8|ts|mp4|webm|mkv|mov)$/i;
const CATALOG_NETWORK_TIMEOUT_MS = 3500;
const SENSITIVE_PARAMS = new Set(['token', 'access_token', 'session', 'authorization', 'auth']);
const POSTER_CACHE = 'anhub-posters-v2';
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
  return isCatalogPath(url.pathname) && [...url.searchParams].every(([key, value]) => PUBLIC_CATALOG_PARAMS.has(key)
    && (key === 'format' ? value === 'lite1' : /^\d+$/.test(value)));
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
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return false;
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
      corsRes = await fetch(new Request(request, { mode: 'cors', credentials: 'omit', redirect: 'error' }));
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
  let res;
  try {
    res = await fetch(new Request(request, { credentials: 'omit', redirect: 'error' }));
  } catch {
    // Если публичный запрос не удался, картинку можно показать как обычно,
    // но такой ответ (cookie/redirect) никогда не кладём в общий кэш.
    return { res: await fetch(request), store: null };
  }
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

// ---------------------------------------------------------------------------
// Стабильный SW-роутер и поколения приложения (ADR 0024, этап 2).
//
// SYNC: константы, валидация manifest, план staging и переходы указателя
// продублированы из src/app/pwa-core.ts (статический SW не импортирует TS).
// Меняешь там — меняй здесь; расхождение ловят tests/pwa-core.test.ts и
// tests/sw-rules.test.ts.
//
// Модель: каждая сборка — генерация в своём кэше anhub-gen-<buildId> по
// release-manifest.json. Новая версия качается в staging (неизменённые
// ассеты переносятся по SHA-256 без сети, изменённые проверяются по
// размеру и хэшу), битый staging активную генерацию не трогает.
// Переключение — атомарная смена указателя в anhub-pwa-meta-v1; живут
// активная+предыдущая (rollback), старше удаляются. Каталог
// (anhub-catalog-v2 + IndexedDB) и постеры поколениями не трогаются.
// Сам роутер меняется редко: обновление sw.js не переключает версию
// приложения и не перезагружает вкладки (skipWaiting только при первой
// установке или по явному сообщению страницы в безопасной точке).
// ---------------------------------------------------------------------------
const PWA_META_CACHE = 'anhub-pwa-meta-v1';
const PWA_GENERATION_CACHE_PREFIX = 'anhub-gen-';
const PWA_POINTER_PATH = '/__anhub/pwa-pointer.json';
const PWA_MANIFEST_PATH = '/__anhub/release-manifest.json';
const PWA_BOOT_MAX_ATTEMPTS = 2;
const PWA_DOWNLOAD_CONCURRENCY = 4;
const PWA_PACKAGES = ['core', 'routes', 'player', 'scene3d', 'fonts', 'deferred'];
const PWA_REQUIRED_PACKAGES = ['core', 'routes', 'fonts'];
const PWA_OPTIONAL_PACKAGES = ['player', 'scene3d', 'deferred'];
const SHA256_RE = /^[0-9a-f]{64}$/;

function generationCacheName(buildId) {
  return PWA_GENERATION_CACHE_PREFIX + String(buildId).replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 80);
}
function isGenerationCache(name) {
  return name.startsWith(PWA_GENERATION_CACHE_PREFIX);
}

function validateReleaseManifest(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw;
  if (typeof m.version !== 'string' || !m.version) return null;
  if (typeof m.buildId !== 'string' || !m.buildId || m.buildId.length > 128) return null;
  if (m.channel !== 'stable' && m.channel !== 'beta') return null;
  if (typeof m.builtAt !== 'string' || !Number.isFinite(Date.parse(m.builtAt))) return null;
  if (typeof m.apiContract !== 'number' || !Number.isInteger(m.apiContract)) return null;
  if (!m.schemas || typeof m.schemas !== 'object' || Array.isArray(m.schemas)) return null;
  for (const value of Object.values(m.schemas)) {
    if (typeof value !== 'number' || !Number.isInteger(value)) return null;
  }
  if (!Array.isArray(m.assets) || m.assets.length === 0) return null;
  const seen = new Set();
  const assets = [];
  for (const item of m.assets) {
    if (!item || typeof item !== 'object') return null;
    const a = item;
    if (typeof a.path !== 'string' || !a.path.startsWith('/') || a.path.startsWith('//')) return null;
    if (a.path.includes('..') || a.path.includes('?') || a.path.includes('#')
      || a.path.includes('\\')) return null;
    if (seen.has(a.path)) return null;
    seen.add(a.path);
    if (typeof a.sha256 !== 'string' || !SHA256_RE.test(a.sha256)) return null;
    if (typeof a.size !== 'number' || !Number.isInteger(a.size) || a.size < 0) return null;
    if (!PWA_PACKAGES.includes(a.package)) return null;
    const required = PWA_REQUIRED_PACKAGES.includes(a.package);
    if (a.required !== required) return null;
    assets.push({ path: a.path, sha256: a.sha256, size: a.size, package: a.package, required });
  }
  const index = assets.find((a) => a.path === '/index.html');
  if (!index || index.package !== 'core') return null;
  if (!assets.some((a) => a.package === 'core') || !assets.some((a) => a.package === 'routes')) return null;
  return {
    version: m.version, buildId: m.buildId, channel: m.channel, builtAt: m.builtAt,
    apiContract: m.apiContract, schemas: m.schemas, assets,
  };
}

function planStaging(manifest, localHashes, packages) {
  const transfer = [];
  const download = [];
  for (const asset of manifest.assets) {
    if (!packages.includes(asset.package)) continue;
    if (localHashes.has(asset.sha256)) transfer.push(asset);
    else download.push(asset);
  }
  return {
    transfer,
    download,
    deltaBytes: download.reduce((sum, a) => sum + a.size, 0),
    totalBytes: transfer.concat(download).reduce((sum, a) => sum + a.size, 0),
  };
}

function emptyPointer() {
  return {
    channel: null, active: null, previous: null, pending: null,
    failedBuildId: null, boot: null, optionalReady: {}, lastCheckedAt: 0,
    available: null, lastError: null,
  };
}

const POINTER_KNOWN_KEYS = new Set([
  'channel', 'active', 'previous', 'pending', 'failedBuildId', 'boot',
  'optionalReady', 'lastCheckedAt', 'available', 'lastError',
]);

function normalizePointer(raw) {
  const base = emptyPointer();
  if (!raw || typeof raw !== 'object') return base;
  const p = raw;
  const str = (v) => (typeof v === 'string' && v ? v : null);
  // Downgrade: неизвестные поля указателя новой версии сохраняются.
  const preserved = Object.fromEntries(
    Object.entries(raw).filter(([key]) => !POINTER_KNOWN_KEYS.has(key)),
  );
  return {
    ...preserved,
    channel: p.channel === 'stable' || p.channel === 'beta' ? p.channel : null,
    active: str(p.active),
    previous: str(p.previous),
    pending: str(p.pending),
    failedBuildId: str(p.failedBuildId),
    boot: p.boot && typeof p.boot === 'object' && str(p.boot.buildId)
      ? {
        buildId: p.boot.buildId,
        attempts: Math.max(0, Math.floor(Number(p.boot.attempts) || 0)),
        confirmed: p.boot.confirmed === true,
      }
      : null,
    optionalReady: p.optionalReady && typeof p.optionalReady === 'object' ? p.optionalReady : {},
    lastCheckedAt: Math.max(0, Number(p.lastCheckedAt) || 0),
    available: p.available && typeof p.available === 'object' && str(p.available.buildId)
      ? {
        version: String(p.available.version ?? ''),
        buildId: p.available.buildId,
        deltaBytes: Math.max(0, Number(p.available.deltaBytes) || 0),
        optionalDeltaBytes: Math.max(0, Number(p.available.optionalDeltaBytes) || 0),
      }
      : null,
    lastError: str(p.lastError),
  };
}

function markPendingReady(pointer, manifest, deltaBytes, optionalDeltaBytes) {
  return {
    ...pointer,
    channel: manifest.channel,
    pending: manifest.buildId,
    available: {
      version: manifest.version, buildId: manifest.buildId, deltaBytes, optionalDeltaBytes,
    },
    lastError: null,
  };
}

function applyPending(pointer) {
  if (!pointer.pending || pointer.pending === pointer.active) {
    return { ...pointer, pending: null, available: null };
  }
  return {
    ...pointer,
    previous: pointer.active,
    active: pointer.pending,
    pending: null,
    available: null,
    boot: pointer.active ? { buildId: pointer.pending, attempts: 1, confirmed: false } : null,
    lastError: null,
  };
}

function confirmBoot(pointer, buildId) {
  if (!pointer.boot || pointer.boot.buildId !== pointer.active || buildId !== pointer.active) return pointer;
  return { ...pointer, boot: { ...pointer.boot, confirmed: true }, failedBuildId: null };
}

function rollbackPointer(pointer) {
  if (!pointer.previous) return pointer;
  return {
    ...pointer,
    failedBuildId: pointer.active,
    active: pointer.previous,
    previous: null,
    pending: null,
    available: null,
    boot: null,
    lastError: 'Новая версия не запустилась, вернули предыдущую.',
  };
}

function registerBootAttempt(pointer) {
  if (!pointer.boot || pointer.boot.confirmed || pointer.boot.buildId !== pointer.active) {
    return { pointer, rolledBack: false };
  }
  const attempts = pointer.boot.attempts + 1;
  if (attempts <= PWA_BOOT_MAX_ATTEMPTS || !pointer.previous) {
    return { pointer: { ...pointer, boot: { ...pointer.boot, attempts } }, rolledBack: false };
  }
  return { pointer: rollbackPointer(pointer), rolledBack: true };
}

function planGenerationCleanup(cacheNames, pointer, protectBuildId = null) {
  const keep = new Set(
    [pointer.active, pointer.previous, pointer.pending, protectBuildId]
      .filter(Boolean)
      .map(generationCacheName),
  );
  return cacheNames.filter((name) => isGenerationCache(name) && !keep.has(name));
}

// --- Указатель и состояние -------------------------------------------------

let pointerCache = null;
let pointerWriteChain = Promise.resolve();
let opChain = Promise.resolve();
let stagingBuildId = null;
let optionalTask = null;
const runtimeState = {
  status: 'idle', // idle|checking|downloading|ready|error
  downloadedBytes: 0,
  deltaBytes: 0,
  optionalStatus: 'idle', // idle|downloading|ready|error|skipped
  error: null,
};

function serialize(fn) {
  const run = opChain.then(fn, fn);
  opChain = run.catch(() => {});
  return run;
}

async function readPointer() {
  if (pointerCache) return pointerCache;
  try {
    const cache = await caches.open(PWA_META_CACHE);
    const res = await cache.match(PWA_POINTER_PATH);
    pointerCache = res ? normalizePointer(await res.json()) : emptyPointer();
  } catch {
    pointerCache = emptyPointer();
  }
  return pointerCache;
}

function writePointer(next) {
  pointerCache = next;
  pointerWriteChain = pointerWriteChain.then(async () => {
    try {
      const cache = await caches.open(PWA_META_CACHE);
      await cache.put(PWA_POINTER_PATH, new Response(JSON.stringify(next), {
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      }));
    } catch { /* указатель в памяти SW; следующая запись повторит */ }
  });
  return pointerWriteChain;
}

async function updatePointer(fn) {
  const current = await readPointer();
  const next = fn(current);
  if (next !== current) await writePointer(next);
  return next;
}

async function readGenerationManifest(buildId) {
  if (!buildId) return null;
  try {
    const cache = await caches.open(generationCacheName(buildId));
    const res = await cache.match(PWA_MANIFEST_PATH);
    if (!res) return null;
    const manifest = validateReleaseManifest(await res.json());
    return manifest && manifest.buildId === buildId ? manifest : null;
  } catch {
    return null;
  }
}

async function buildState() {
  const pointer = await readPointer();
  const activeManifest = await readGenerationManifest(pointer.active);
  const previousManifest = await readGenerationManifest(pointer.previous);
  const pendingManifest = await readGenerationManifest(pointer.pending);
  const status = runtimeState.status === 'idle' && pointer.pending ? 'ready' : runtimeState.status;
  return {
    status,
    channel: pointer.channel,
    current: activeManifest
      ? { version: activeManifest.version, buildId: activeManifest.buildId }
      : pointer.active ? { version: null, buildId: pointer.active } : null,
    previousBuildId: pointer.previous,
    // Идентичность предыдущей генерации: менеджер версий проверяет её
    // совместимость с policy перед rollback запрещённой сборки.
    previous: previousManifest
      ? {
        version: previousManifest.version,
        buildId: previousManifest.buildId,
        channel: previousManifest.channel,
        apiContract: previousManifest.apiContract,
        schemas: previousManifest.schemas,
      }
      : null,
    available: pointer.available
      ? { ...pointer.available, ready: Boolean(pointer.pending) }
      : pendingManifest
        ? {
          version: pendingManifest.version, buildId: pendingManifest.buildId,
          deltaBytes: 0, optionalDeltaBytes: 0, ready: true,
        }
        : null,
    deltaBytes: runtimeState.deltaBytes || pointer.available?.deltaBytes || 0,
    downloadedBytes: runtimeState.downloadedBytes,
    optionalStatus: runtimeState.optionalStatus,
    optionalReady: pointer.active ? (pointer.optionalReady[pointer.active] ?? {}) : {},
    pendingOptionalReady: pointer.pending ? (pointer.optionalReady[pointer.pending] ?? {}) : {},
    error: runtimeState.error || pointer.lastError,
    failedBuildId: pointer.failedBuildId,
    lastCheckedAt: pointer.lastCheckedAt,
  };
}

async function broadcastState() {
  try {
    const state = await buildState();
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clients) client.postMessage({ type: 'anhub-pwa-state', state });
    return state;
  } catch {
    return null;
  }
}

// --- Staging ----------------------------------------------------------------

async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function verifyResponse(asset, res) {
  const buffer = await res.clone().arrayBuffer();
  if (buffer.byteLength !== asset.size) return null;
  const hash = await sha256Hex(buffer);
  return hash === asset.sha256 ? buffer : null;
}

function generationHeaders(source, contentType, extra = {}) {
  const headers = new Headers({ 'content-type': contentType, 'cache-control': 'no-store', ...extra });
  for (const name of ['Content-Security-Policy', 'Content-Security-Policy-Report-Only', 'X-Frame-Options',
    'X-Content-Type-Options', 'Referrer-Policy', 'Permissions-Policy', 'Cross-Origin-Opener-Policy',
    'Cross-Origin-Embedder-Policy', 'Cross-Origin-Resource-Policy']) {
    const value = source?.get(name);
    if (value) headers.set(name, value);
  }
  if (contentType.includes('text/html')) {
    if (!headers.has('x-frame-options')) headers.set('x-frame-options', 'DENY');
    if (!headers.has('referrer-policy')) headers.set('referrer-policy', 'strict-origin');
  }
  if (!headers.has('x-content-type-options')) headers.set('x-content-type-options', 'nosniff');
  return headers;
}

async function putAsset(cache, asset, buffer, sourceHeaders) {
  await cache.put(asset.path, new Response(buffer, {
    headers: generationHeaders(sourceHeaders, sourceHeaders.get('content-type') || 'application/octet-stream', { 'x-anhub-sha256': asset.sha256 }),
  }));
}

/** Индекс локального содержимого по хэшу из активной+предыдущей генераций. */
async function localHashIndex(pointer) {
  const index = new Map();
  for (const buildId of [pointer.active, pointer.previous]) {
    const manifest = await readGenerationManifest(buildId);
    if (!manifest) continue;
    for (const asset of manifest.assets) {
      if (!index.has(asset.sha256)) index.set(asset.sha256, { buildId, path: asset.path });
    }
  }
  return index;
}

async function generationComplete(buildId, manifest, packages) {
  if (!buildId || !manifest) return false;
  try {
    const cache = await caches.open(generationCacheName(buildId));
    const keys = new Set((await cache.keys()).map((r) => new URL(r.url).pathname));
    if (!keys.has(PWA_MANIFEST_PATH)) return false;
    return manifest.assets
      .filter((a) => packages.includes(a.package))
      .every((a) => keys.has(a.path));
  } catch {
    return false;
  }
}

/**
 * Один ассет в целевую генерацию: уже есть и проверен — пропуск;
 * содержимое есть локально по хэшу — перенос без сети; legacy-оболочка по
 * пути — перенос после проверки; иначе скачивание с проверкой размера и
 * SHA-256. Возвращает 'cached'|'transferred'|'downloaded'.
 */
async function obtainAsset(asset, targetCache, hashIndex, onDownload) {
  const existing = await targetCache.match(asset.path).catch(() => undefined);
  if (existing) {
    const buffer = await verifyResponse(asset, existing).catch(() => null);
    if (buffer) return 'cached';
    await targetCache.delete(asset.path).catch(() => {});
  }
  const source = hashIndex.get(asset.sha256);
  if (source) {
    try {
      const sourceCache = await caches.open(generationCacheName(source.buildId));
      const res = await sourceCache.match(source.path);
      if (res) {
        const buffer = await verifyResponse(asset, res);
        if (buffer) {
          await putAsset(targetCache, asset, buffer, res.headers);
          return 'transferred';
        }
      }
    } catch { /* локальная копия битая/нет — качаем ниже */ }
  }
  // Legacy-оболочка до поколений: тот же путь, содержимое проверяем хэшем.
  try {
    const legacy = (await caches.has(SHELL_CACHE)) ? await caches.open(SHELL_CACHE) : null;
    const res = legacy ? await legacy.match(asset.path, { ignoreVary: true }) : undefined;
    if (res) {
      const buffer = await verifyResponse(asset, res);
      if (buffer) {
        await putAsset(targetCache, asset, buffer, res.headers);
        return 'transferred';
      }
    }
  } catch { /* нет legacy — качаем */ }

  let res;
  try {
    res = await fetch(asset.path, {
      // Хешированные ассеты неизменяемы — HTTP-кэш допустим, целостность
      // всё равно проверяется хэшем. Нехешированные берём свежими.
      cache: asset.path.startsWith('/assets/') ? 'force-cache' : 'no-store',
      credentials: 'same-origin',
    });
  } catch {
    throw new Error('Сеть пропала во время скачивания обновления.');
  }
  if (!res.ok) throw new Error(`Не удалось скачать ${asset.path} (HTTP ${res.status}).`);
  const buffer = await res.arrayBuffer();
  if (buffer.byteLength !== asset.size || (await sha256Hex(buffer)) !== asset.sha256) {
    throw new Error(`Файл ${asset.path} не прошёл проверку целостности.`);
  }
  await putAsset(targetCache, asset, buffer, res.headers);
  if (onDownload) onDownload(asset.size);
  return 'downloaded';
}

async function obtainAssets(assets, targetCache, hashIndex, onProgress) {
  let cursor = 0;
  let lastBroadcast = 0;
  const worker = async () => {
    while (cursor < assets.length) {
      const asset = assets[cursor];
      cursor += 1;
      const how = await obtainAsset(asset, targetCache, hashIndex, (size) => {
        runtimeState.downloadedBytes += size;
      });
      if (how === 'downloaded' && onProgress) {
        const now = Date.now();
        if (now - lastBroadcast >= 150) {
          lastBroadcast = now;
          onProgress();
        }
      }
    }
  };
  const workers = Array.from(
    { length: Math.min(PWA_DOWNLOAD_CONCURRENCY, assets.length) },
    () => worker(),
  );
  await Promise.all(workers);
}

async function storeGenerationManifest(cache, manifest) {
  await cache.put(PWA_MANIFEST_PATH, new Response(JSON.stringify(manifest), {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  }));
}

async function cleanupGenerations() {
  const pointer = await readPointer();
  try {
    const names = await caches.keys();
    await Promise.allSettled(
      planGenerationCleanup(names, pointer, stagingBuildId).map((n) => caches.delete(n)),
    );
    // Legacy-оболочку сносим, только когда есть предыдущая генерация:
    // до этого старые вкладки ещё могут жить на ней.
    if (pointer.previous) await caches.delete(SHELL_CACHE).catch(() => {});
  } catch { /* очистка не должна ломать приложение */ }
}

/**
 * Фоновая догрузка player/scene3d после обязательной готовности. Ошибка
 * необязательных пакетов готовность не отменяет: разделы честно
 * деградируют, догрузка повторится при следующей проверке. Save-Data и
 * медленная сеть фон пропускают — пакеты придут по первому использованию.
 */
function scheduleOptional(manifest, hints = {}) {
  if (optionalTask) return optionalTask;
  if (hints.saveData || hints.effectiveType === 'slow-2g' || hints.effectiveType === '2g') {
    runtimeState.optionalStatus = 'skipped';
    return Promise.resolve();
  }
  optionalTask = (async () => {
    const pointer = await readPointer();
    const hashIndex = await localHashIndex(pointer);
    for (const asset of manifest.assets) {
      if (!hashIndex.has(asset.sha256)) {
        hashIndex.set(asset.sha256, { buildId: manifest.buildId, path: asset.path });
      }
    }
    const plan = planStaging(manifest, new Set(hashIndex.keys()), PWA_OPTIONAL_PACKAGES);
    const cache = await caches.open(generationCacheName(manifest.buildId));
    const already = await generationComplete(manifest.buildId, manifest, PWA_OPTIONAL_PACKAGES);
    if (already) {
      runtimeState.optionalStatus = 'ready';
    } else {
      runtimeState.optionalStatus = 'downloading';
      await obtainAssets(plan.transfer.concat(plan.download), cache, hashIndex, null);
      runtimeState.optionalStatus = 'ready';
    }
    const ready = {};
    for (const pkg of PWA_OPTIONAL_PACKAGES) {
      ready[pkg] = await generationComplete(manifest.buildId, manifest, [pkg]);
    }
    await updatePointer((p) => ({
      ...p,
      optionalReady: { ...p.optionalReady, [manifest.buildId]: ready },
    }));
    await broadcastState();
  })().catch(async () => {
    runtimeState.optionalStatus = 'error';
    await broadcastState().catch(() => {});
  }).finally(() => { optionalTask = null; });
  return optionalTask;
}

async function fetchReleaseManifest() {
  let res;
  try {
    res = await fetch('/release-manifest.json', { cache: 'no-store', credentials: 'same-origin' });
  } catch {
    // Нет сети на проверке — не ошибка обновления: молча ждём online,
    // prompt с «Failed to fetch» офлайн не показываем.
    const silent = new Error('offline');
    silent.silent = true;
    throw silent;
  }
  if (!res.ok) throw new Error(`Не удалось проверить обновление (HTTP ${res.status}).`);
  const manifest = validateReleaseManifest(await res.json().catch(() => null));
  if (!manifest) throw new Error('Сервер отдал некорректный манифест релиза.');
  return manifest;
}

/**
 * Проверка и staging обновления. Активная генерация не трогается до
 * атомарного применения; ошибка staging оставляет её рабочей и даёт
 * retry/repair. repair — перекачать обязательные пакеты (каталог и
 * сессия не трогаются), в том числе сборку, помеченную failed.
 */
async function checkForUpdate({
  repair = false, hints = {}, firstInstall = false, reset = false,
} = {}) {
  runtimeState.status = 'checking';
  runtimeState.error = null;
  runtimeState.downloadedBytes = 0;
  await broadcastState();
  try {
    const manifest = await fetchReleaseManifest();
    let pointer = await readPointer();
    if (pointer.channel && manifest.channel !== pointer.channel) {
      throw new Error('Манифест другого канала обновления, пропускаем.');
    }
    pointer = await updatePointer((p) => ({
      ...p,
      channel: manifest.channel,
      lastCheckedAt: Date.now(),
      failedBuildId: repair && p.failedBuildId === manifest.buildId ? null : p.failedBuildId,
    }));

    if (manifest.buildId === pointer.failedBuildId && !repair) {
      runtimeState.status = 'error';
      runtimeState.error = pointer.lastError || 'Эта версия не запустилась на устройстве.';
      return broadcastState();
    }

    const hashIndex = await localHashIndex(pointer);
    const localHashes = new Set(hashIndex.keys());
    const requiredPlan = planStaging(manifest, localHashes, PWA_REQUIRED_PACKAGES);
    const optionalPlan = planStaging(manifest, localHashes, PWA_OPTIONAL_PACKAGES);
    runtimeState.deltaBytes = requiredPlan.deltaBytes;

    if (manifest.buildId !== pointer.active && manifest.buildId !== pointer.pending) {
      await updatePointer((p) => ({
        ...p,
        available: {
          version: manifest.version, buildId: manifest.buildId,
          deltaBytes: requiredPlan.deltaBytes, optionalDeltaBytes: optionalPlan.deltaBytes,
        },
      }));
    }
    const isActive = manifest.buildId === pointer.active;
    const isPending = manifest.buildId === pointer.pending;
    if ((isActive || isPending) && !repair
      && await generationComplete(manifest.buildId, manifest, PWA_REQUIRED_PACKAGES)) {
      runtimeState.status = isPending ? 'ready' : 'idle';
      runtimeState.error = null;
      await updatePointer((p) => ({ ...p, lastError: null }));
      scheduleOptional(manifest, hints);
      return broadcastState();
    }

    // Staging: отдельная генерация, активная продолжает обслуживать всё.
    stagingBuildId = manifest.buildId;
    runtimeState.status = 'downloading';
    await broadcastState();
    const targetCache = await caches.open(generationCacheName(manifest.buildId));
    const assets = requiredPlan.transfer.concat(requiredPlan.download);
    await obtainAssets(assets, targetCache, hashIndex, () => { broadcastState(); });
    await storeGenerationManifest(targetCache, manifest);
    stagingBuildId = null;

    if (reset) {
      // Сброс оболочки: замена уже поставлена и проверена staging-ом,
      // только теперь удаляем остальные генерации и сбрасываем указатель
      // на единственную активную. Сбой staging сюда не доходит: рабочая
      // оболочка и указатель остаются как были.
      const names = await caches.keys();
      await Promise.all(names
        .filter((name) => name.startsWith(PWA_GENERATION_CACHE_PREFIX)
          && name !== generationCacheName(manifest.buildId))
        .map((name) => caches.delete(name)));
      await updatePointer((p) => ({
        ...p,
        channel: manifest.channel,
        active: manifest.buildId,
        previous: null,
        pending: null,
        available: null,
        boot: null,
        failedBuildId: null,
        lastError: null,
        optionalReady: p.optionalReady[manifest.buildId]
          ? { [manifest.buildId]: p.optionalReady[manifest.buildId] }
          : {},
      }));
      runtimeState.status = 'idle';
    } else if (isActive && !firstInstall) {
      // Ремонт активной оболочки на месте: недостающие/битые ассеты
      // докачаны и проверены, каталог и сессия не тронуты.
      runtimeState.status = 'idle';
      await updatePointer((p) => ({ ...p, lastError: null, available: null }));
    } else if (firstInstall || !pointer.active) {
      await updatePointer((p) => ({
        ...p, channel: manifest.channel, active: manifest.buildId,
        pending: null, available: null, boot: null, lastError: null,
      }));
      runtimeState.status = 'idle';
    } else {
      await updatePointer((p) => markPendingReady(
        p, manifest, requiredPlan.deltaBytes, optionalPlan.deltaBytes,
      ));
      runtimeState.status = 'ready';
    }
    runtimeState.error = null;
    await cleanupGenerations();
    scheduleOptional(manifest, hints);
    return broadcastState();
  } catch (error) {
    stagingBuildId = null;
    if (error && error.silent) {
      const pointer = await readPointer();
      runtimeState.status = pointer.pending ? 'ready' : 'idle';
      runtimeState.error = null;
      return broadcastState();
    }
    runtimeState.status = 'error';
    runtimeState.error = error instanceof Error ? error.message : 'Не удалось скачать обновление.';
    await updatePointer((p) => ({ ...p, lastError: runtimeState.error })).catch(() => {});
    return broadcastState();
  }
}

// SYNC: src/app/pwa-settings-core.ts planShellReset/classifyCache.
// Сброс оболочки атомарный: сначала staging проверенной замены
// (checkForUpdate с reset), удаление остальных генераций — только после
// успеха внутри checkForUpdate. Ошибка манифеста/сети/staging оставляет
// рабочую оболочку и указатель нетронутыми; каталог, постеры и сессия
// не трогаются в любом случае.
async function resetShell(hints = {}) {
  runtimeState.optionalStatus = 'idle';
  return checkForUpdate({ repair: true, reset: true, hints });
}

async function applyUpdate() {
  const pointer = await readPointer();
  if (!pointer.pending) return buildState();
  await updatePointer((p) => applyPending(p));
  runtimeState.status = 'idle';
  runtimeState.downloadedBytes = 0;
  runtimeState.deltaBytes = 0;
  return broadcastState();
}

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'anhub-pwa') return;
  const reply = (state) => {
    if (event.ports && event.ports[0]) event.ports[0].postMessage({ type: 'anhub-pwa-state', state });
  };
  const hints = data.hints && typeof data.hints === 'object' ? data.hints : {};
  if (data.action === 'get-state') {
    event.waitUntil(buildState().then(reply));
  } else if (data.action === 'check') {
    event.waitUntil(serialize(() => checkForUpdate({ hints })).then(reply));
  } else if (data.action === 'repair') {
    event.waitUntil(serialize(() => checkForUpdate({ repair: true, hints })).then(reply));
  } else if (data.action === 'reset-shell') {
    event.waitUntil(serialize(() => resetShell(hints)).then(reply));
  } else if (data.action === 'apply') {
    event.waitUntil(serialize(applyUpdate).then(reply));
  } else if (data.action === 'rollback') {
    event.waitUntil(serialize(async () => {
      await updatePointer((p) => rollbackPointer(p));
      runtimeState.status = 'idle';
      runtimeState.error = null;
      return broadcastState();
    }).then(reply));
  } else if (data.action === 'boot-ok') {
    event.waitUntil((async () => {
      await updatePointer((p) => confirmBoot(p, data.buildId));
      await cleanupGenerations();
      reply(await broadcastState());
    })());
  } else if (data.action === 'skip-waiting') {
    // Страница подтвердила безопасную точку для нового роутера.
    self.skipWaiting();
    reply(null);
  }
});

self.addEventListener('install', (event) => {
  const isRouterUpdate = Boolean(self.registration.active);
  event.waitUntil((async () => {
    // Первая установка: обязательные пакеты текущей сборки становятся
    // активной генерацией. Обновление роутера: staging новой версии
    // фоном, но без skipWaiting — старый роутер продолжает обслуживать
    // открытые вкладки, новый активируется при следующем запуске или по
    // кнопке в безопасной точке. Ошибка staging install не ломает:
    // каталог/постеры работают, менеджер предложит ремонт.
    await serialize(() => checkForUpdate({ firstInstall: !isRouterUpdate })).catch(() => {});
    if (!isRouterUpdate) await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const names = await caches.keys();
      await Promise.allSettled(
        names.filter((k) => isStalePosterCache(k)
          || (k.startsWith(CATALOG_CACHE_PREFIX) && k !== CATALOG_CACHE)).map((k) => caches.delete(k)),
      );
    } catch { /* старые кэши постеров подрежет следующий activate */ }
    await cleanupGenerations();
    try {
      const cache = await caches.open(POSTER_CACHE);
      await queuePosterWrite(() => trimPosterCache(cache));
    } catch { /* постеры не блокируют активацию */ }
    await self.clients.claim();
    await broadcastState();
  })());
});

// --- Маршрутизация запросов --------------------------------------------------

function offlineShellResponse() {
  return new Response(
    '<!doctype html><html lang="ru"><meta charset="utf-8">'
    + '<title>AnHub офлайн</title><body style="font-family:system-ui;padding:24px">'
    + '<h1>Нет сети</h1><p>AnHub ещё не сохранён в этом браузере. '
    + 'Подключитесь к сети и откройте каталог один раз — дальше он будет доступен офлайн.</p>',
    { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } },
  );
}

async function generationIndexResponse(buildId) {
  if (!buildId) return null;
  try {
    const cache = await caches.open(generationCacheName(buildId));
    const res = await cache.match('/index.html');
    if (!res) return null;
    const body = await res.clone().arrayBuffer();
    return new Response(body, {
      status: 200,
      headers: generationHeaders(res.headers, 'text/html; charset=utf-8'),
    });
  } catch {
    return null;
  }
}

/**
 * Навигация: HTML network-first, но без смешивания версий. Сетевой HTML
 * отдаём, только если его хэш совпадает с index активной генерации (или
 * генерации ещё нет); чужой HTML означает новую сборку — отдаём оболочку
 * активной генерации и фоном проверяем обновление. Офлайн — активная
 * генерация для любого чистого маршрута. Pending применяется при
 * следующем запуске: навигация, когда других вкладок нет.
 */
async function navigationFetch(request, event) {
  let pointer = await readPointer();
  if (pointer.pending) {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      .catch(() => []);
    // Следующий запуск — когда других вкладок нет: сама навигирующаяся
    // вкладка (reload) в списке есть под event.clientId, а открытие
    // второй вкладки при живой первой применением не считается.
    const others = clients.filter((client) => client.id !== event.clientId);
    if (others.length === 0) {
      pointer = await updatePointer((p) => applyPending(p));
      runtimeState.status = 'idle';
    }
  }
  if (pointer.boot && !pointer.boot.confirmed) {
    const result = registerBootAttempt(pointer);
    if (result.pointer !== pointer) pointer = await updatePointer(() => result.pointer);
  }
  const activeManifest = await readGenerationManifest(pointer.active);
  const activeIndex = activeManifest?.assets.find((a) => a.path === '/index.html');

  let networkResponse = null;
  try {
    networkResponse = await fetch(request.url, {
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'follow',
    });
  } catch {
    networkResponse = null;
  }
  if (networkResponse && (networkResponse.ok || networkResponse.status === 404)) {
    const contentType = networkResponse.headers.get('content-type') ?? '';
    if (contentType.includes('text/html')) {
      const body = await networkResponse.clone().arrayBuffer().catch(() => null);
      if (body) {
        if (!activeIndex) {
          // Генерации ещё нет (первый визит/ремонт): сетевой HTML как есть,
          // staging догонит фоном.
          if (runtimeState.status === 'idle') {
            event.waitUntil(serialize(() => checkForUpdate({})).catch(() => {}));
          }
          return new Response(body, {
            status: 200,
            headers: generationHeaders(networkResponse.headers, 'text/html; charset=utf-8'),
          });
        }
        const hash = await sha256Hex(body);
        if (hash === activeIndex.sha256 && body.byteLength === activeIndex.size) {
          return new Response(body, {
            status: 200,
            headers: generationHeaders(networkResponse.headers, 'text/html; charset=utf-8'),
          });
        }
        // На сервере новая сборка: не смешиваем её HTML с ассетами
        // активной генерации, проверяем обновление фоном.
        if (runtimeState.status !== 'downloading' && runtimeState.status !== 'checking'
          && Date.now() - pointer.lastCheckedAt > 60_000) {
          event.waitUntil(serialize(() => checkForUpdate({})).catch(() => {}));
        }
        const cached = await generationIndexResponse(pointer.active);
        if (cached) return cached;
        return new Response(body, {
          status: 200,
          headers: generationHeaders(networkResponse.headers, 'text/html; charset=utf-8'),
        });
      }
    }
  }
  if (networkResponse && networkResponse.ok) return networkResponse;
  const cached = await generationIndexResponse(pointer.active);
  if (cached) return cached;
  try {
    const legacy = await caches.match('/', { ignoreVary: true });
    if (legacy) return legacy;
  } catch { /* нет legacy-оболочки */ }
  return offlineShellResponse();
}

/**
 * Ассеты приложения: cache-first из активной, затем предыдущей и pending
 * генераций (старая вкладка после применения в соседней продолжает жить
 * на своих ассетах), затем legacy-оболочка. Промах — сеть; в активную
 * генерацию кладём только ассет из её manifest после проверки хэша.
 */
async function assetFetch(request, url, event) {
  const pointer = await readPointer();
  for (const buildId of [pointer.active, pointer.previous, pointer.pending]) {
    if (!buildId) continue;
    try {
      const cache = await caches.open(generationCacheName(buildId));
      const hit = await cache.match(url.pathname);
      if (hit) return hit;
    } catch { /* следующий источник */ }
  }
  try {
    const legacy = (await caches.has(SHELL_CACHE)) ? await caches.open(SHELL_CACHE) : null;
    const hit = legacy ? await legacy.match(url.pathname, { ignoreVary: true }) : undefined;
    if (hit) return hit;
  } catch { /* нет legacy */ }

  let res;
  try {
    res = await fetch(request);
  } catch {
    return new Response(null, { status: 504, headers: { 'x-anhub-cache': 'miss-offline' } });
  }
  if (res.ok && pointer.active) {
    const manifest = await readGenerationManifest(pointer.active);
    const asset = manifest?.assets.find((a) => a.path === url.pathname);
    if (asset) {
      const buffer = await verifyResponse(asset, res).catch(() => null);
      if (buffer) {
        event.waitUntil((async () => {
          try {
            const cache = await caches.open(generationCacheName(pointer.active));
            await putAsset(cache, asset, buffer, res.headers);
          } catch { /* квота: ответ уже отдан */ }
        })());
        return new Response(buffer, {
          status: 200,
          headers: generationHeaders(res.headers, res.headers.get('content-type') || 'application/octet-stream'),
        });
      }
      // Сервер отдаёт другое содержимое по пути активной генерации:
      // новая сборка, проверяем обновление фоном, ответ не кэшируем.
      if (runtimeState.status === 'idle' && Date.now() - pointer.lastCheckedAt > 60_000) {
        event.waitUntil(serialize(() => checkForUpdate({})).catch(() => {}));
      }
    }
  }
  return res;
}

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
// Offline storage is not an authentication boundary. Cache public metadata
// only; no raw gateway response, arbitrary query, release URL or personal field.
const catalogText = (value) => typeof value === 'string' ? value : null;
const catalogNumber = (value) => typeof value === 'number' && Number.isFinite(value) ? value : null;
const catalogStrings = (value) => Array.isArray(value) ? value.filter((v) => typeof v === 'string') : [];
const catalogInts = (value) => Array.isArray(value) ? value.filter((v) => Number.isSafeInteger(v) && v >= 0) : [];
function publicPosterUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && isPosterHost(url.hostname) && !url.username && !url.password
      && !url.search && !url.hash && !POSTER_EXCLUDED_PATH_RE.test(url.pathname) ? url.href : null;
  } catch { return null; }
}
function publicCard(item) {
  if (!item || !Number.isSafeInteger(item.shikimoriId) || item.shikimoriId <= 0 || !item.titles) return null;
  return {
    shikimoriId: item.shikimoriId,
    titles: { ru: catalogText(item.titles.ru), en: catalogText(item.titles.en), original: catalogText(item.titles.original) },
    posterUrl: publicPosterUrl(item.posterUrl), year: catalogNumber(item.year), type: catalogText(item.type),
    genres: catalogStrings(item.genres), rating: catalogNumber(item.rating), status: catalogText(item.status),
    episodes: catalogNumber(item.episodes), episodesAired: catalogNumber(item.episodesAired),
    nextEpisodeAt: catalogText(item.nextEpisodeAt), description: catalogText(item.description), releases: [],
    releaseCount: catalogNumber(item.releaseCount) ?? (Array.isArray(item.releases) ? item.releases.length : 0),
    voiceKeys: catalogStrings(item.voiceKeys), voiceEpisodeCounts: catalogInts(item.voiceEpisodeCounts),
    scheduleDays: catalogInts(item.scheduleDays).filter((day) => day <= 6),
  };
}
function publicLiteDict(dict) {
  if (!dict || !['g', 't', 's', 'v', 'p'].every((key) => Array.isArray(dict[key]) && dict[key].every((v) => typeof v === 'string' && v))) return null;
  return { g: dict.g, t: dict.t, s: dict.s, v: dict.v,
    p: dict.p.map((p) => publicPosterUrl(p) ?? 'https://invalid.invalid/') };
}
function publicLiteCard(item, dict) {
  if (!item || !Number.isSafeInteger(item.i) || item.i <= 0) return null;
  const clean = { i: item.i };
  for (const key of ['r', 'e', 'o']) if (typeof item[key] === 'string') clean[key] = item[key];
  for (const key of ['y', 't', 'rt', 'st', 'ep', 'ea', 'nx', 'rc']) if (Number.isFinite(item[key])) clean[key] = item[key];
  for (const key of ['g', 'vk', 'vc', 'sd']) if (Array.isArray(item[key])) clean[key] = catalogInts(item[key]);
  if (typeof item.p === 'string') {
    const poster = publicPosterUrl(item.p); if (poster) clean.p = poster;
  } else if (Array.isArray(item.p) && item.p.length === 2) {
    const [index, suffix] = item.p;
    if (Number.isSafeInteger(index) && publicPosterUrl(dict.p[index]) && typeof suffix === 'string'
      && /^(?:#[A-Za-z0-9_-]+|[A-Za-z0-9._/-]+)$/.test(suffix) && !suffix.includes('..')) clean.p = [index, suffix];
  }
  return clean;
}
function publicCatalogPayload(raw, url) {
  if (!raw || typeof raw !== 'object') return null;
  const path = url.pathname.replace(/\/$/, '');
  const version = catalogNumber(raw.version) ?? catalogText(raw.version);
  if (path.endsWith('/schedule')) {
    if (!Array.isArray(raw.days)) return null;
    const days = raw.days.map((d) => ({ day: catalogNumber(d?.day), items: Array.isArray(d?.items) ? d.items.map(publicCard).filter(Boolean) : [] }));
    return { version, builtAt: catalogText(raw.builtAt), days };
  }
  if (/\/title\/\d+$/.test(path)) {
    const title = publicCard(raw.title);
    return title ? { version, title } : null;
  }
  if (!Array.isArray(raw.items)) return null;
  const common = { version, builtAt: catalogText(raw.builtAt), total: catalogNumber(raw.total), limit: catalogNumber(raw.limit), offset: catalogNumber(raw.offset), degradedCount: catalogNumber(raw.degradedCount) };
  if (raw.format === 'lite1') {
    const dict = publicLiteDict(raw.dict);
    if (!dict) return null;
    const items = raw.items.map((item) => publicLiteCard(item, dict));
    return items.includes(null) ? null : { ...common, format: 'lite1', dict, items };
  }
  const items = raw.items.map(publicCard);
  return items.includes(null) ? null : { ...common, items };
}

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
    if (res.status === 200 && !res.redirected && cache && key) {
      try {
        const payload = publicCatalogPayload(await res.clone().json(), url);
        if (payload) await cache.put(key, new Response(JSON.stringify(payload), {
          headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': self.location.origin },
        }));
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
  // Приватное (auth/admin/me/invites/members/friends), stream/эпизоды и
  // видео в allowlist не попадают и идут network-only мимо SW.
  if (isCatalogRequest(request, url)) {
    // Последний рубеж: respondWith не отклоняется никогда (Load failed).
    event.respondWith(catalogFetch(request, url).catch(() => offlineJsonResponse()));
    return;
  }

  // Постеры каталога: cross-origin картинки с allowlist-хостов, SWR с
  // лимитами. Фоновую ревалидацию/запись держим через waitUntil, чтобы
  // SW не убили до обновления кэша.
  if (isPosterRequest(request, url)) {
    let background = Promise.resolve();
    const response = posterFetch(request, url, (promise) => { background = promise; })
      .catch(() => new Response(null, { status: 504, headers: { 'x-anhub-cache': 'miss-offline' } }));
    event.waitUntil(response.then(() => background).catch(() => {}));
    event.respondWith(response);
    return;
  }

  if (url.origin !== self.location.origin) return;
  // Никогда не кэшируем API/авторизацию/видео на своём origin; манифест
  // релиза и сам роутер всегда свежие из сети (их контролирует браузер и
  // менеджер версий, а не кэш поколений).
  if (/^\/(api|auth)(\/|$)/.test(url.pathname) || VIDEO_PATH_RE.test(url.pathname)) return;
  if (url.pathname === '/release-manifest.json' || url.pathname === '/sw.js') return;
  if (FORBIDDEN_SEGMENT_RE.test(url.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith(navigationFetch(request, event).catch(() => offlineShellResponse()));
    return;
  }

  if (STATIC_RE.test(url.pathname) || url.pathname === '/index.html') {
    event.respondWith(assetFetch(request, url, event)
      .catch(() => new Response(null, { status: 504, headers: { 'x-anhub-cache': 'miss-offline' } })));
  }
});
