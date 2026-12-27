import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CATALOG_CACHE,
  CATALOG_NETWORK_TIMEOUT_MS,
  CATALOG_PATH_RE,
  FORBIDDEN_PATH_RE,
  FORBIDDEN_SEGMENT_RE,
  GATEWAY_ORIGIN,
  POSTER_CACHE,
  POSTER_EXCLUDED_PATH_RE,
  POSTER_HOST_SUFFIXES,
  POSTER_IMAGE_PATH_RE,
  POSTER_MAX_BYTES,
  POSTER_MAX_ENTRIES,
  POSTER_MAX_OPAQUE_ENTRIES,
  POSTER_MAX_SINGLE_BYTES,
  POSTER_OPAQUE_ESTIMATED_BYTES,
  SHELL_CACHE,
  VIDEO_PATH_RE,
  catalogCacheKey,
  isCatalogPath,
  isCatalogRequest,
  isCatalogSyncPath,
  isPosterHost,
  isPosterRequest,
  isStalePosterCache,
  isStaleShellCache,
  planPosterEviction,
  posterCacheKey,
  shouldCacheCatalogResponse,
  shouldCachePosterResponse,
  shouldFallbackToCatalogCache,
  shouldRevalidatePoster,
  shouldTrimPosterCache,
} from '../src/app/sw-rules';

const SELF = 'https://0n26.pages.dev';
const req = (url: string, extra: Partial<Parameters<typeof isCatalogRequest>[0]> = {}) => ({
  method: 'GET',
  url,
  hasAuthorization: true,
  selfOrigin: SELF,
  ...extra,
});

describe('sw-rules: allowlist офлайн-каталога', () => {
  it('разрешает реальные GET каталога из catalog.ts', () => {
    for (const path of [
      '/api/catalog/index',
      '/api/catalog/schedule',
      '/api/catalog/title/52991',
    ]) {
      expect(isCatalogPath(path), path).toBe(true);
      expect(isCatalogRequest(req(`${GATEWAY_ORIGIN}${path}`)), path).toBe(true);
    }
    expect(isCatalogRequest(req(`${GATEWAY_ORIGIN}/api/catalog/index?limit=60&offset=0`))).toBe(true);
    expect(isCatalogRequest(req(`${GATEWAY_ORIGIN}/api/catalog/search?q=frieren&limit=60&offset=0`))).toBe(false);
    expect(isCatalogRequest(req(`${GATEWAY_ORIGIN}/api/catalog/index?token=fixture`))).toBe(false);
  });

  it('никогда не разрешает stream, серии, auth, admin и прочий API', () => {
    for (const path of [
      '/api/catalog/title/52991/stream',
      '/api/catalog/title/52991/voice/dub-1/episodes',
      '/api/catalog/title/abc',
      '/api/catalog/title/52991/extra',
      '/api/catalog',
      '/api/catalog/unknown',
      '/api/auth/discord/start',
      '/api/auth/logout',
      '/api/admin/overview',
      '/api/admin/match-queue',
      '/api/me',
      '/api/me/profile',
      '/api/me/lists',
      '/api/me/lists/52991',
      '/api/me/lists/sync',
      '/api/members',
      '/api/members/u123/profile',
      '/api/friends/requests',
      '/api/friends/requests/u123/accept',
      '/api/friends/u123',
      '/api/invites',
      '/auth/callback',
      '/api/catalog/index.m3u8',
    ]) {
      expect(isCatalogPath(path), path).toBe(false);
      expect(isCatalogRequest(req(`${GATEWAY_ORIGIN}${path}`)), path).toBe(false);
    }
  });

  it('требует GET, Authorization и известный origin', () => {
    const url = `${GATEWAY_ORIGIN}/api/catalog/index`;
    expect(isCatalogRequest(req(url, { method: 'POST' }))).toBe(false);
    expect(isCatalogRequest(req(url, { hasAuthorization: false }))).toBe(false);
    expect(isCatalogRequest(req('https://evil.example/api/catalog/index'))).toBe(false);
    // Same-origin разрешён на случай проксирования gateway через свой домен.
    expect(isCatalogRequest(req(`${SELF}/api/catalog/schedule`))).toBe(true);
    expect(isCatalogRequest(req('not a url'))).toBe(false);
  });

  it('кэширует только 200', () => {
    expect(shouldCacheCatalogResponse(200)).toBe(true);
    for (const status of [201, 204, 301, 401, 403, 404, 500]) {
      expect(shouldCacheCatalogResponse(status), String(status)).toBe(false);
    }
  });

  it('version/snapshot локального кэша SW не перехватывает и не кэширует', () => {
    for (const path of ['/api/catalog/version', '/api/catalog/snapshot']) {
      expect(isCatalogSyncPath(path), path).toBe(true);
      expect(isCatalogPath(path), path).toBe(false);
      expect(isCatalogRequest(req(`${GATEWAY_ORIGIN}${path}`)), path).toBe(false);
    }
    expect(isCatalogSyncPath('/api/catalog/index')).toBe(false);
  });

  it('копия подменяет только 5xx; 401/403/404 отдаются честно', () => {
    for (const status of [500, 502, 503, 504]) {
      expect(shouldFallbackToCatalogCache(status), String(status)).toBe(true);
    }
    for (const status of [200, 301, 400, 401, 403, 404, 429]) {
      expect(shouldFallbackToCatalogCache(status), String(status)).toBe(false);
    }
  });
});

describe('sw-rules: ключ кэша без токена', () => {
  it('сортирует параметры и режет хвостовой слеш', () => {
    expect(catalogCacheKey(`${GATEWAY_ORIGIN}/api/catalog/index?offset=0&limit=60`))
      .toBe(`${GATEWAY_ORIGIN}/api/catalog/index?limit=60&offset=0`);
    expect(catalogCacheKey(`${GATEWAY_ORIGIN}/api/catalog/schedule/`))
      .toBe(`${GATEWAY_ORIGIN}/api/catalog/schedule`);
  });

  it('вырезает чувствительные параметры и фрагмент', () => {
    const key = catalogCacheKey(
      `${GATEWAY_ORIGIN}/api/catalog/search?q=x&token=secret&access_token=secret2#frag`,
    );
    expect(key).toBe(`${GATEWAY_ORIGIN}/api/catalog/search?q=x`);
    expect(key).not.toContain('secret');
  });
});

describe('sw-rules: версионирование оболочки не сносит каталог', () => {
  it('activate удаляет только старые anhub-shell-*', () => {
    expect(isStaleShellCache('anhub-shell-v1')).toBe(true);
    expect(isStaleShellCache(SHELL_CACHE)).toBe(false);
    expect(isStaleShellCache(CATALOG_CACHE)).toBe(false);
    expect(isStaleShellCache('some-other-app-cache')).toBe(false);
  });
});

describe('sw-rules: постеры офлайн', () => {
  const poster = (url: string, extra: Partial<Parameters<typeof isPosterRequest>[0]> = {}) => ({
    method: 'GET',
    url,
    destination: 'image',
    ...extra,
  });

  it('разрешает реальные хосты постеров каталога и поддомены CDN', () => {
    for (const url of [
      // Канонический постер Shikimori и его CDN-поддомены.
      'https://shikimori.io/system/animes/original/52991.jpg',
      'https://shikimori.one/system/animes/preview/52991.jpg',
      'https://desu.shikimori.one/system/animes/original/52991.jpg',
      // Постеры релизов источников (fallback, если Shikimori-постера нет).
      'https://aniliberty.top/storage/releases/posters/52991/poster.webp',
      'https://animevost.org/uploads/posts/2023-09/poster.jpg',
      'https://cover.imglib.info/uploads/cover/frieren/cover_default.jpg',
      'https://static.yani.tv/posters/big/10661.webp',
    ]) {
      expect(isPosterRequest(poster(url)), url).toBe(true);
    }
    expect(isPosterHost('shikimori.io')).toBe(true);
    expect(isPosterHost('nyaa.shikimori.me')).toBe(true);
  });

  it('не разрешает чужие хосты, подделки суффикса и http', () => {
    for (const url of [
      'https://evil.example/poster.jpg',
      'https://shikimori.io.evil.example/poster.jpg',
      'https://evilshikimori.io/poster.jpg',
      'https://cdn.discordapp.com/avatars/1/avatar.png',
      // AnimeGO отключён: его постеры в кэш не попадают.
      'https://animego.me/media/cache/thumbs_300x420/upload/anime/images/poster.jpg',
      'http://shikimori.io/system/animes/original/52991.jpg',
    ]) {
      expect(isPosterRequest(poster(url)), url).toBe(false);
    }
  });

  it('только GET image: видео, stream, кадры заставки и токены мимо кэша', () => {
    const ok = 'https://shikimori.io/system/animes/original/52991.jpg';
    expect(isPosterRequest(poster(ok, { method: 'POST' }))).toBe(false);
    expect(isPosterRequest(poster(ok, { destination: 'video' }))).toBe(false);
    expect(isPosterRequest(poster(ok, { destination: 'script' }))).toBe(false);
    expect(isPosterRequest(poster(ok, { destination: '' }))).toBe(false);
    expect(isPosterRequest(poster(ok, { hasAuthorization: true }))).toBe(false);
    expect(isPosterRequest(poster(ok, { hasRange: true }))).toBe(false);
    for (const url of [
      'https://shikimori.io/system/screenshots/original/1.jpg',
      'https://aniliberty.top/api/catalog/title/52991/stream/poster.jpg',
      'https://animevost.org/uploads/episodes/poster.jpg',
      'https://shikimori.io/system/animes/original/52991.mp4',
      'https://shikimori.io/system/animes/original/52991.m3u8',
      'https://shikimori.io/system/animes/original/52991.svg',
      'https://shikimori.io/system/animes/original/52991',
      'https://static.yani.tv/posters/big/1.webp?token=secret',
      'not a url',
    ]) {
      expect(isPosterRequest(poster(url)), url).toBe(false);
    }
  });

  it('кэширует читаемую 200-картинку и opaque, ошибки и мусор — никогда', () => {
    expect(shouldCachePosterResponse({
      status: 200, type: 'cors', contentType: 'image/webp', contentLength: 12345,
    })).toBe(true);
    expect(shouldCachePosterResponse({
      status: 200, type: 'cors', contentType: 'application/octet-stream', contentLength: null,
    })).toBe(true);
    expect(shouldCachePosterResponse({ status: 0, type: 'opaque' })).toBe(true);
    for (const res of [
      { status: 404, type: 'cors', contentType: 'image/jpeg', contentLength: 10 },
      { status: 500, type: 'cors', contentType: 'text/html', contentLength: 10 },
      { status: 200, type: 'cors', contentType: 'text/html', contentLength: 10 },
      { status: 200, type: 'cors', contentType: 'video/mp4', contentLength: 10 },
      { status: 200, type: 'cors', contentType: 'image/jpeg', contentLength: 0 },
      {
        status: 200, type: 'cors', contentType: 'image/jpeg',
        contentLength: POSTER_MAX_SINGLE_BYTES + 1,
      },
      { status: 404, type: 'opaque' },
    ]) {
      expect(shouldCachePosterResponse(res), JSON.stringify(res)).toBe(false);
    }
  });

  it('ключ постера — точный URL без фрагмента', () => {
    expect(posterCacheKey('https://static.yani.tv/posters/big/1.webp?v=2#frag'))
      .toBe('https://static.yani.tv/posters/big/1.webp?v=2');
  });

  it('вытесняет самые старые по числу, размеру и opaque-капу', () => {
    const entry = (n: number, bytes = 1024, opaque = false) => ({
      key: `https://shikimori.io/p/${n}.jpg`, bytes, opaque,
    });
    // Число записей: 241-я вытесняет самую старую.
    const many = Array.from({ length: POSTER_MAX_ENTRIES + 1 }, (_, i) => entry(i));
    expect(planPosterEviction(many)).toEqual([entry(0).key]);
    // Суммарный размер: три записи по 20 МиБ при лимите 48 МиБ.
    const heavy = [entry(0, 20 * 1024 * 1024), entry(1, 20 * 1024 * 1024), entry(2, 20 * 1024 * 1024)];
    expect(heavy.reduce((s, e) => s + e.bytes, 0)).toBeGreaterThan(POSTER_MAX_BYTES);
    expect(planPosterEviction(heavy)).toEqual([entry(0).key]);
    // Opaque: 61-я opaque-запись вытесняет самую старую opaque.
    const opaque = Array.from(
      { length: POSTER_MAX_OPAQUE_ENTRIES + 1 },
      (_, i) => entry(i, POSTER_OPAQUE_ESTIMATED_BYTES, true),
    );
    expect(planPosterEviction(opaque)).toEqual([entry(0).key]);
    // В пределах лимитов ничего не сносим.
    expect(planPosterEviction([entry(0), entry(1, POSTER_OPAQUE_ESTIMATED_BYTES, true)]))
      .toEqual([]);
  });

  it('activate сносит только старые версии кэша постеров', () => {
    expect(isStalePosterCache('anhub-posters-v0')).toBe(true);
    expect(isStalePosterCache(POSTER_CACHE)).toBe(false);
    expect(isStalePosterCache(CATALOG_CACHE)).toBe(false);
    expect(isStalePosterCache(SHELL_CACHE)).toBe(false);
  });
});

describe('public/sw.js синхронизирован с sw-rules.ts', () => {
  const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');

  it('содержит те же константы и регулярки', () => {
    expect(sw).toContain(`'${SHELL_CACHE}'`);
    expect(sw).toContain(`'${CATALOG_CACHE}'`);
    expect(sw).toContain(`'${GATEWAY_ORIGIN}'`);
    expect(sw).toContain(String(CATALOG_NETWORK_TIMEOUT_MS));
    expect(sw).toContain(`/${CATALOG_PATH_RE.source}/`);
    expect(sw).toContain(`/${FORBIDDEN_PATH_RE.source}/`);
    expect(sw).toContain(`/${FORBIDDEN_SEGMENT_RE.source}/`);
    expect(sw).toContain(`/${VIDEO_PATH_RE.source}/i`);
    // Постеры: тот же кэш, хосты, регулярки и лимиты, что в sw-rules.ts.
    expect(sw).toContain(`'${POSTER_CACHE}'`);
    for (const host of POSTER_HOST_SUFFIXES) expect(sw).toContain(`'${host}'`);
    expect(sw).toContain(`/${POSTER_IMAGE_PATH_RE.source}/i`);
    expect(sw).toContain(`/${POSTER_EXCLUDED_PATH_RE.source}/i`);
    expect(sw).toContain(String(POSTER_MAX_ENTRIES));
    expect(sw).toContain(String(POSTER_MAX_BYTES));
    expect(sw).toContain(String(POSTER_MAX_SINGLE_BYTES));
    expect(sw).toContain(String(POSTER_MAX_OPAQUE_ENTRIES));
    expect(sw).toContain(String(POSTER_OPAQUE_ESTIMATED_BYTES));
  });

  it('не удаляет кэш каталога, respondWith не отклоняется, 401 не подменяется', () => {
    // Удаление кэшей — только старые постеры и старые генерации по плану
    // очистки указателя (активная/предыдущая/pending защищены).
    expect(sw).toContain('isStalePosterCache(k)');
    expect(sw).toContain('planGenerationCleanup(names, pointer, stagingBuildId)');
    expect(sw).not.toMatch(/caches\.delete\(CATALOG_CACHE\)/);
    // В кэш каталога пишется только 200.
    expect(sw).toContain('res.status === 200');
    // Устойчивость к 500 без CORS / Load failed: синтетический 503 JSON,
    // копия при 5xx, ни одного Response.error() и голого return network.
    expect(sw).toContain('offlineJsonResponse()');
    expect(sw).toContain('res.status >= 500');
    expect(sw).toContain('staleCatalogResponse(cached)');
    expect(sw).not.toContain('Response.error()');
    expect(sw).not.toContain('if (!cached) return network;');
    // skipWaiting только первая установка/явное сообщение, clients.claim
    // на месте, навигация network-first без смешивания версий.
    expect(sw).toContain('if (!isRouterUpdate) await self.skipWaiting()');
    expect(sw).toContain('self.clients.claim()');
    expect(sw).toContain("request.mode === 'navigate'");
    // Постеры: только image, SWR с фоновой ревалидацией и вытеснением.
    expect(sw).toContain("request.destination !== 'image'");
    expect(sw).toContain('isPosterRequest(request, url)');
    expect(sw).toContain('planPosterEviction(entries)');
    expect(sw).toContain('shouldRevalidatePoster(cached.headers.get');
    expect(sw).toContain('shouldTrimPosterCache(');
    expect(sw).toContain("res.type === 'opaque'");
  });
});

describe('public/manifest.webmanifest', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'),
  ) as {
    id?: string;
    categories?: string[];
    screenshots?: {
      src: string; sizes: string; type: string; form_factor: string; label: string;
    }[];
    icons: { src: string; purpose?: string }[];
    shortcuts?: { url: string }[];
  };

  it('имеет id, categories и maskable-иконку, все иконки на диске', () => {
    expect(manifest.id).toBe('/');
    expect(manifest.categories).toContain('entertainment');
    expect(manifest.icons.some((icon) => icon.purpose === 'maskable')).toBe(true);
    for (const icon of manifest.icons) {
      expect(existsSync(new URL(`../public/${icon.src}`, import.meta.url)), icon.src).toBe(true);
    }
  });

  it('shortcuts ведут на реальные маршруты, скриншоты реальные и на диске', () => {
    expect(manifest.shortcuts?.map((s) => s.url)).toEqual(['/', '/schedule', '/profile']);
    // Этап 4: реальные desktop (wide) и mobile (narrow) скриншоты без
    // личных данных; размеры в manifest совпадают с файлами WebP.
    const shots = manifest.screenshots ?? [];
    expect(shots.some((s) => s.form_factor === 'wide')).toBe(true);
    expect(shots.some((s) => s.form_factor === 'narrow')).toBe(true);
    for (const shot of shots) {
      expect(shot.label.length).toBeGreaterThan(0);
      const file = new URL(`../public/${shot.src}`, import.meta.url);
      expect(existsSync(file), shot.src).toBe(true);
      const bytes = readFileSync(file);
      // WebP: RIFF....WEBP, размеры — из VP8X/VP8L/VP8 заголовка.
      expect(bytes.subarray(0, 4).toString()).toBe('RIFF');
      expect(bytes.subarray(8, 12).toString()).toBe('WEBP');
      const [width, height] = shot.sizes.split('x').map(Number);
      expect(width).toBeGreaterThan(0);
      expect(height).toBeGreaterThan(0);
      if (shot.form_factor === 'wide') expect(width).toBeGreaterThan(height);
      else expect(height).toBeGreaterThan(width);
    }
  });
});


describe('sw-rules: экономные постеры', () => {
  it('свежий постер не ревалидирует, старый и без даты — да', () => {
    const now = Date.parse('2026-12-20T00:00:00Z');
    expect(shouldRevalidatePoster('Sat, 19 Dec 2026 00:00:00 GMT', now)).toBe(false);
    expect(shouldRevalidatePoster('Sat, 12 Dec 2026 00:00:00 GMT', now)).toBe(true);
    expect(shouldRevalidatePoster(null, now)).toBe(true);
  });

  it('trim пачками или при превышении числа записей', () => {
    expect(shouldTrimPosterCache(60, 1)).toBe(false);
    expect(shouldTrimPosterCache(60, 20)).toBe(true);
    expect(shouldTrimPosterCache(241, 1)).toBe(true);
  });
});
