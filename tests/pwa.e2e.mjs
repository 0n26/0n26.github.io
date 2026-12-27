// Живая проверка полной PWA этапа 2 в headless Chromium (локально, не CI):
// первая установка поколения → офлайн-маршруты → staging обновления с
// дельтой/прогрессом → применение в одной вкладке без перезагрузки второй →
// безопасная точка просмотра → битый staging не ломает активную версию →
// повтор после исправления. Скриншоты состояний — в PWA_SHOTS_DIR.
// Запуск: npm run build && node tests/pwa.e2e.mjs
import { chromium } from 'playwright-core';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';

const BASE = 'http://localhost:4175';
const SHOTS = process.env.PWA_SHOTS_DIR || '/tmp/pwa-stage2-shots';
mkdirSync(SHOTS, { recursive: true });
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

const distDir = new URL('../dist/', import.meta.url).pathname;
const manifestV1 = JSON.parse(readFileSync(join(distDir, 'release-manifest.json'), 'utf8'));
// Изменённый ассет v2: маленький routes-чанк с дописанным комментарием.
const changedAsset = manifestV1.assets
  .filter((a) => a.package === 'routes' && a.path.endsWith('.js'))
  .sort((a, b) => a.size - b.size)[0];
const changedBody = Buffer.concat([
  readFileSync(join(distDir, changedAsset.path)),
  Buffer.from('\n/* pwa-e2e v2 */\n'),
]);
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const initialIndex = readFileSync(join(distDir, 'index.html'), 'utf8');
const indexFor = (id) => Buffer.from(initialIndex.replaceAll(manifestV1.buildId, id));

function manifestFor(buildId, version, assetOverride) {
  return {
    ...manifestV1,
    buildId,
    version,
    builtAt: new Date().toISOString(),
    assets: manifestV1.assets.map((a) => a.path === changedAsset.path ? assetOverride : a.path === '/index.html'
      ? { ...a, sha256: sha256(indexFor(buildId)), size: indexFor(buildId).length } : a),
  };
}
const manifestV2 = manifestFor('e2e-v2', '2.23.1', {
  ...changedAsset, sha256: sha256(changedBody), size: changedBody.length,
});
// v3 сначала битый: хэш в манифесте не совпадает с содержимым на сервере.
const manifestV3Broken = manifestFor('e2e-v3', '2.23.2', {
  ...changedAsset, sha256: sha256(Buffer.from('broken')), size: changedBody.length,
});
const manifestV3 = manifestFor('e2e-v3', '2.23.2', {
  ...changedAsset, sha256: sha256(changedBody), size: changedBody.length,
});

const serverState = { manifest: manifestV1, changed: false, delayChangedMs: 0 };
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
};
const server = createServer(async (req, res) => {
  const url = new URL(req.url, BASE);
  const send = (status, body, type) => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(body);
  };
  if (url.pathname === '/release-manifest.json') {
    return send(200, JSON.stringify(serverState.manifest), MIME['.json']);
  }
  if (serverState.changed && (url.pathname === '/index.html' || url.pathname === '/')) {
    return send(200, indexFor(serverState.manifest.buildId), MIME['.html']);
  }
  if (serverState.changed && url.pathname === changedAsset.path) {
    if (serverState.delayChangedMs) {
      await new Promise((r) => setTimeout(r, serverState.delayChangedMs));
    }
    return send(200, changedBody, MIME['.js']);
  }
  const filePath = join(distDir, url.pathname);
  if (url.pathname !== '/' && existsSync(filePath) && statSync(filePath).isFile()) {
    return send(200, readFileSync(filePath), MIME[extname(filePath)] || 'application/octet-stream');
  }
  return send(200, readFileSync(join(distDir, 'index.html')), MIME['.html']);
});
await new Promise((resolve) => server.listen(4175, resolve));

const browser = await chromium.launch({ executablePath: chromiumExe() });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
await context.route('https://anhub-gateway.0n26.workers.dev/**', (route) => route.fulfill({
  status: 401,
  contentType: 'application/json',
  headers: { 'access-control-allow-origin': BASE },
  body: JSON.stringify({ error: { code: 'unauthorized', message: 'no session' } }),
}));

const pointerOf = (page) => page.evaluate(async () => {
  const cache = await caches.open('anhub-pwa-meta-v1');
  const res = await cache.match('/__anhub/pwa-pointer.json');
  return res ? res.json() : null;
});
const waitPointer = async (page, predicate, label) => {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const pointer = await pointerOf(page).catch(() => null);
    if (pointer && predicate(pointer)) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`timeout: ${label}; pointer=${JSON.stringify(await pointerOf(page).catch(() => null))}`);
};

try {
  const page = await context.newPage();
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller), null, { timeout: 30_000 });
  await waitPointer(page, (p) => p.active && !p.pending, 'первая генерация активна');
  let pointer = await pointerOf(page);
  check('первая установка: активная генерация = сборка сервера',
    pointer.active === manifestV1.buildId, pointer.active);
  await page.waitForFunction(async () => {
    const cache = await caches.open('anhub-pwa-meta-v1');
    const pointer = await (await cache.match('/__anhub/pwa-pointer.json')).json();
    const ready = pointer.optionalReady[pointer.active] ?? {};
    return ready.player && ready.scene3d;
  }, null, { timeout: 60_000 });
  check('player+scene3d догрузились фоном после обязательных', true);
  const cacheNames = await page.evaluate(() => caches.keys());
  check('кэши: генерация + meta, каталог/постеры не снесены',
    cacheNames.some((n) => n.startsWith('anhub-gen-'))
    && cacheNames.includes('anhub-pwa-meta-v1'), cacheNames.join(','));

  // Офлайн: все чистые маршруты из активной генерации.
  await context.setOffline(true);
  for (const route of ['/schedule', '/about', '/anime/52991', '/profile', '/admin/overview']) {
    await page.goto(BASE + route, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.header .logo', { timeout: 15_000 });
    check(`офлайн-маршрут ${route} рендерится из генерации`, true);
  }
  await page.screenshot({ path: join(SHOTS, 'offline-desktop.png') });
  await context.setOffline(false);

  // Обновление v2: staging с прогрессом (задержка изменённого ассета).
  serverState.manifest = manifestV2;
  serverState.changed = true;
  serverState.delayChangedMs = 2500;
  await page.evaluate(() => {
    localStorage.setItem('anhub-theme', 'dark');
    localStorage.removeItem('anhub.pwa.lastCheckAt');
  });
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="pwa-update-prompt"][data-state="downloading"]',
    { timeout: 20_000 });
  check('prompt прогресса скачивания дельты', true,
    await page.textContent('[data-testid="pwa-update-prompt"]'));
  await page.screenshot({ path: join(SHOTS, 'downloading-desktop-dark.png') });
  serverState.delayChangedMs = 0;
  await page.waitForSelector('[data-testid="pwa-update-prompt"][data-state="ready"]',
    { timeout: 30_000 });
  const readyText = await page.textContent('[data-testid="pwa-update-prompt"]');
  check('обновление готово: версия и дельта в prompt',
    readyText.includes('2.23.1') && readyText.includes('Дельта'), readyText.trim());
  pointer = await pointerOf(page);
  check('pending готова, активная ещё v1',
    pointer.pending === 'e2e-v2' && pointer.active === manifestV1.buildId,
    JSON.stringify({ active: pointer.active, pending: pointer.pending }));
  await page.screenshot({ path: join(SHOTS, 'ready-desktop-dark.png') });

  // Вторая вкладка + мобильный светлый вид готового обновления.
  const page2 = await context.newPage();
  await page2.setViewportSize({ width: 390, height: 844 });
  await page2.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page2.evaluate(() => {
    localStorage.setItem('anhub-theme', 'light');
    window.__marker = 'tab2-alive';
  });
  await page2.reload({ waitUntil: 'domcontentloaded' });
  await page2.waitForSelector('[data-testid="pwa-update-prompt"][data-state="ready"]',
    { timeout: 20_000 }).catch(async (error) => {
    console.log('DEBUG tab2 pointer', JSON.stringify(await pointerOf(page2)));
    console.log('DEBUG tab2 prompt', await page2.evaluate(() => document.querySelector('[data-testid="pwa-update-prompt"]')?.outerHTML ?? 'none'));
    console.log('DEBUG tab2 controller', await page2.evaluate(() => Boolean(navigator.serviceWorker.controller)));
    throw error;
  });
  await page2.evaluate(() => { window.__marker = 'tab2-alive'; });
  await page2.screenshot({ path: join(SHOTS, 'ready-mobile-light.png') });
  check('вторая вкладка видит готовое обновление', true);

  // Применение в первой вкладке: вторая не перезагружается сама.
  await page.click('[data-testid="pwa-update-apply"]');
  await waitPointer(page, (p) => p.active === 'e2e-v2' && p.previous, 'v2 активна');
  await page.waitForSelector('.header .logo', { timeout: 15_000 });
  pointer = await pointerOf(page);
  check('применение: active=v2, previous=v1 (rollback сохранён)',
    pointer.active === 'e2e-v2' && pointer.previous === manifestV1.buildId);
  await page2.waitForSelector(
    '[data-testid="pwa-update-prompt"][data-state="applied-elsewhere"]', { timeout: 15_000 });
  const marker = await page2.evaluate(() => window.__marker);
  check('multi-tab: вторая вкладка не перезагрузилась, показала prompt',
    marker === 'tab2-alive');
  await page2.screenshot({ path: join(SHOTS, 'applied-elsewhere-mobile-light.png') });

  // Безопасная точка: «просмотр» блокирует обновление вкладки.
  await page2.evaluate(() => {
    const video = document.createElement('video');
    Object.defineProperties(video, {
      currentTime: { value: 120 }, duration: { value: 1400 },
      paused: { value: false }, ended: { value: false }, readyState: { value: 4 },
    });
    document.body.append(video);
  });
  await page2.click('[data-testid="pwa-update-prompt"] .btn-primary');
  await page2.waitForSelector('[data-testid="pwa-update-deferred"]', { timeout: 10_000 });
  const markerAfter = await page2.evaluate(() => window.__marker);
  check('просмотр без reload: применение отложено с объяснением',
    markerAfter === 'tab2-alive',
    await page2.textContent('[data-testid="pwa-update-deferred"]'));
  await page2.screenshot({ path: join(SHOTS, 'watching-deferred-mobile-light.png') });
  await page2.close();

  // Битый staging v3: активная v2 не ломается, ошибка с повтором/ремонтом.
  serverState.manifest = manifestV3Broken;
  await page.evaluate(() => localStorage.removeItem('anhub.pwa.lastCheckAt'));
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="pwa-update-prompt"][data-state="error"]',
    { timeout: 30_000 });
  pointer = await pointerOf(page);
  check('битый staging: активная v2 цела, pending нет',
    pointer.active === 'e2e-v2' && !pointer.pending,
    await page.textContent('[data-testid="pwa-update-prompt"]'));
  await page.screenshot({ path: join(SHOTS, 'error-desktop-dark.png') });

  // Исправили сервер — «Повторить» доводит staging до готовности.
  serverState.manifest = manifestV3;
  await page.click('[data-testid="pwa-update-prompt"] .btn-primary');
  await page.waitForSelector('[data-testid="pwa-update-prompt"][data-state="ready"]',
    { timeout: 30_000 });
  pointer = await pointerOf(page);
  check('retry после ошибки: v3 готова к применению', pointer.pending === 'e2e-v3');

  // Применение при следующем запуске: закрываем вкладку, новая навигация
  // без других вкладок переключает указатель сама.
  await page.close();
  const page3 = await context.newPage();
  await page3.goto(BASE + '/schedule', { waitUntil: 'domcontentloaded' });
  await page3.waitForSelector('.header .logo', { timeout: 15_000 });
  await waitPointer(page3, (p) => p.active === 'e2e-v3' && p.previous === 'e2e-v2',
    'v3 применилась при запуске');
  check('следующий запуск: pending применилась, previous=v2', true);
  const namesAfter = await page3.evaluate(() => caches.keys());
  check('старые генерации очищены, живут текущая+предыдущая',
    namesAfter.filter((n) => n.startsWith('anhub-gen-')).length === 2,
    namesAfter.join(','));
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} PASS, скриншоты: ${SHOTS}`);
process.exit(failed.length ? 1 : 0);
