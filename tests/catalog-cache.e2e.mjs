// Живая проверка локального кэша каталога (IndexedDB + контроль версии)
// в headless Chromium с замоканным gateway и подменой версии снимка:
// v1 → поиск → v2 фоном без потери фильтра → 500 на проверке версии →
// офлайн-перезагрузка на локальной копии → SW fallback без Load failed.
// Запуск: npm run build && node tests/catalog-cache.e2e.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4174';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`);
};

function chromiumExe() {
  if (process.env.CHROMIUM_EXE) return process.env.CHROMIUM_EXE;
  const root = join(process.env.HOME, '.cache/ms-playwright');
  for (const dir of readdirSync(root).filter((d) => d.startsWith('chromium-')).sort().reverse()) {
    const exe = join(root, dir, 'chrome-linux64/chrome');
    if (existsSync(exe)) return exe;
  }
  throw new Error('Chromium не найден в ~/.cache/ms-playwright, задайте CHROMIUM_EXE');
}

const admin = { id: 'u1', username: 'admin', avatarUrl: null, role: 'admin' };
const title = (id, ru) => ({
  shikimoriId: id,
  titles: { ru, en: ru, original: null },
  posterUrl: null, year: 2023, type: 'tv', genres: ['Драма'], rating: 8,
  status: 'released', episodes: 12, episodesAired: 12, nextEpisodeAt: null,
  releases: [],
});
const V1 = [title(1, 'Фрирен'), title(2, 'Наруто')];
const V2 = [title(1, 'Фрирен'), title(2, 'Наруто'), title(3, 'Фрирен: второй сезон')];

// Состояние мока gateway: версия снимка и режим отказа проверки версии.
const mock = { version: 1, versionFails: false, offline: false };

async function mockGateway(context) {
  await context.route('https://anhub-gateway.0n26.workers.dev/**', async (route) => {
    // route.fulfill игнорирует context.setOffline, поэтому офлайн для
    // gateway имитируем обрывом: fetch в странице и в SW честно падает.
    if (mock.offline) return route.abort('internetdisconnected');
    const url = new URL(route.request().url());
    const cors = {
      'access-control-allow-origin': BASE,
      'access-control-allow-headers': 'authorization, content-type, if-none-match',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-expose-headers': 'etag',
    };
    if (route.request().method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: cors });
    }
    const json = (body, status = 200, extra = {}) => route.fulfill({
      status, contentType: 'application/json',
      headers: { ...cors, ...extra }, body: JSON.stringify(body),
    });
    if (url.pathname === '/api/catalog/version') {
      if (mock.versionFails) {
        return json({ error: { code: 'http_error', message: 'Сервер ответил 500' } }, 500);
      }
      const items = mock.version === 1 ? V1 : V2;
      return json(
        { version: mock.version, builtAt: '2026-12-19T18:28:00.000Z', total: items.length, degraded: [] },
        200, { etag: `"anhub-catalog-v${mock.version}"` },
      );
    }
    if (url.pathname === '/api/catalog/snapshot') {
      const items = mock.version === 1 ? V1 : V2;
      return json(
        { version: mock.version, builtAt: '2026-12-19T18:28:00.000Z', total: items.length, degraded: [], items },
        200, { etag: `"anhub-catalog-v${mock.version}"` },
      );
    }
    if (url.pathname === '/api/catalog/index' || url.pathname === '/api/catalog/search') {
      const items = mock.version === 1 ? V1 : V2;
      return json({ version: mock.version, builtAt: null, total: items.length, limit: 60, offset: 0, sessionToken: 'fixture-secret', items: items.map((item) => ({ ...item, streamUrl: 'fixture-secret' })) });
    }
    if (url.pathname === '/api/me') return json({ user: admin });
    return json({ ok: true });
  });
}

const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4174', '--strictPort'], {
  stdio: 'pipe',
});
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* ждём */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  const browser = await chromium.launch({
    executablePath: chromiumExe(),
    args: ['--use-gl=angle', '--enable-unsafe-webgpu', '--mute-audio'],
  });
  // SW разрешён: проверяем и IndexedDB, и офлайн-оболочку, и SW fallback.
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await mockGateway(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { if (!e.message.includes('popErrorScope')) errors.push(e.message); });
  await page.addInitScript((u) => localStorage.setItem('anhub.session',
    JSON.stringify({ sessionToken: 'test-token', user: u })), admin);

  const indicator = page.getByTestId('catalog-cache-status');
  const waitIndicator = async (text) => {
    await page.waitForFunction(
      (t) => document.querySelector('[data-testid="catalog-cache-status"]')?.textContent?.includes(t),
      text, { timeout: 10000 },
    ).catch(() => {});
    return (await indicator.textContent().catch(() => '')) ?? '';
  };

  // 1. Первый визит: снимок v1 скачан в IndexedDB, индикатор актуален.
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByTestId('catalog-grid').waitFor({ timeout: 10000 }).catch(() => {});
  check('v1 grid', await page.getByTestId("catalog-grid").getByRole("link", { name: /Фрирен/ }).first().isVisible());
  check('v1 indicator current', (await waitIndicator('v1')).includes('актуален'), await indicator.textContent());
  const idbVersion = () => page.evaluate(() => new Promise((resolve) => {
    const open = indexedDB.open('anhub-catalog');
    open.onsuccess = () => {
      const get = open.result.transaction('meta', 'readonly').objectStore('meta').get('current');
      get.onsuccess = () => resolve(get.result?.version ?? null);
      get.onerror = () => resolve(null);
    };
    open.onerror = () => resolve(null);
  }));
  check('IndexedDB holds v1', (await idbVersion()) === 1, String(await idbVersion()));

  // 2. Поиск по локальной копии, затем сервер публикует v2: фоновая
  // проверка (событие online) обновляет копию, фильтр и поиск сохраняются.
  await page.getByTestId('catalog-search').fill('Фрирен');
  await page.waitForTimeout(600); // дебаунс поиска
  check('local search v1', await page.locator('[data-testid="catalog-grid"] >> text=Наруто').count() === 0);
  mock.version = 2;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  check('v2 indicator current', (await waitIndicator('v2 · актуален')).includes('актуален'), await indicator.textContent());
  await page.waitForFunction(
    () => document.querySelector('[data-testid="catalog-grid"]')?.textContent?.includes('второй сезон'),
    null, { timeout: 10000 },
  ).catch(() => {});
  check('v2 card appears without reload',
    await page.getByTestId("catalog-grid").getByRole("link", { name: /второй сезон/ }).isVisible());
  check('search preserved after update',
    (await page.getByTestId('catalog-search').inputValue()) === 'Фрирен');
  check('IndexedDB holds v2', (await idbVersion()) === 2, String(await idbVersion()));

  // 3. Проверка версии падает с 500: копия v2 остаётся, индикатор честный.
  mock.versionFails = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  const staleText = await waitIndicator('Не удалось проверить обновления');
  check('500 keeps local copy + stale indicator', staleText.includes('v2'), staleText);
  check('grid intact after 500',
    await page.getByTestId("catalog-grid").getByRole("link", { name: /второй сезон/ }).isVisible());
  mock.versionFails = false;

  // 4. SW fallback: index кэшируется онлайн, офлайн отдаётся копия, а
  // незакэшированный запрос даёт синтетический 503 JSON, не Load failed.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByTestId('catalog-grid').waitFor({ timeout: 10000 }).catch(() => {});
  const fetchIndex = (qs) => page.evaluate(async (query) => {
    try {
      const res = await fetch(`https://anhub-gateway.0n26.workers.dev/api/catalog/index${query}`, {
        headers: { authorization: 'Bearer test-token' },
      });
      return { status: res.status, cache: res.headers.get('x-anhub-cache'), body: (await res.text()).slice(0, 120) };
    } catch (e) {
      return { status: 0, cache: null, body: `THREW ${e.message}` };
    }
  }, qs);
  const onlineIndex = await fetchIndex('?limit=60&offset=0');
  check('SW caches index online', onlineIndex.status === 200, JSON.stringify(onlineIndex));
  const cachedBody = await page.evaluate(async () => {
    const cache = await caches.open('anhub-catalog-v2');
    const res = await cache.match('https://anhub-gateway.0n26.workers.dev/api/catalog/index?limit=60&offset=0');
    return res ? res.text() : null;
  });
  check('SW stores only public metadata', !!cachedBody && !cachedBody.includes('fixture-secret'));

  mock.offline = true;
  await context.setOffline(true);
  const offlineCached = await fetchIndex('?limit=60&offset=0');
  check('SW offline serves cached index (no Load failed)',
    offlineCached.status === 200 && offlineCached.cache === 'stale', JSON.stringify(offlineCached));
  const offlineMiss = await fetchIndex('?limit=60&offset=3800');
  check('SW offline miss is synthetic 503 JSON (no Load failed)',
    offlineMiss.status === 503 && offlineMiss.body.includes('offline'), JSON.stringify(offlineMiss));

  // 5. Офлайн-перезагрузка: оболочка из SW, каталог из IndexedDB v2,
  // индикатор офлайн-копии.
  await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.getByTestId('catalog-grid').waitFor({ timeout: 10000 }).catch(() => {});
  check('offline reload shows local catalog',
    await page.getByTestId("catalog-grid").getByRole("link", { name: /Фрирен/ }).first().isVisible().catch(() => false));
  const offlineText = await waitIndicator('Офлайн');
  check('offline indicator with version',
    offlineText.includes('Офлайн') && offlineText.includes('v2'), offlineText);
  mock.offline = false;
  await context.setOffline(false);

  check('no page errors', errors.length === 0, errors.join('; '));
  await browser.close();
} finally {
  preview.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
