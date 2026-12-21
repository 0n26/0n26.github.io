// Приёмочный прогон полной PWA этапа 5 в headless Chromium (локально,
// не CI): онбординг установки на mock UA (iOS Safari/Chrome, Telegram,
// in-app) → миграция со старого service worker кнопкой → онлайн-каталог
// с mock-сессией → офлайн-каталог и маршруты → настройки приложения и
// storage → обновление → force policy mock и возврат permissive →
// banned build и rollback → сбой reset-shell сохраняет оболочку →
// logout чистит личные данные, каталог и пакеты остаются.
// Production/beta policy не трогается: gateway полностью mock.
// Запуск: npm run build && node tests/pwa-acceptance.e2e.mjs
import { chromium } from 'playwright-core';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';

const BASE = 'http://localhost:4176';
const SHOTS = process.env.PWA_SHOTS_DIR || '/tmp/pwa-stage5-acceptance-shots';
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
const manifestDist = JSON.parse(readFileSync(join(distDir, 'release-manifest.json'), 'utf8'));
const changedAsset = manifestDist.assets
  .filter((a) => a.package === 'routes' && a.path.endsWith('.js'))
  .sort((a, b) => a.size - b.size)[0];
const changedBody = Buffer.concat([
  readFileSync(join(distDir, changedAsset.path)),
  Buffer.from('\n/* pwa-acceptance v2 */\n'),
]);
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const manifestFor = (buildId, version, changed) => ({
  ...manifestDist,
  buildId,
  version,
  channel: 'stable',
  builtAt: new Date().toISOString(),
  assets: manifestDist.assets.map((a) => (changed && a.path === changedAsset.path
    ? { ...changedAsset, sha256: sha256(changedBody), size: changedBody.length }
    : a)),
});
const manifestV1 = manifestFor('accept-v1', manifestDist.version, false);
const manifestV2 = manifestFor('accept-v2', '99.0.0', true);

// Старый SW предыдущей оболочки: кэш anhub-shell-v2, на сообщения
// менеджера версий не отвечает вовсе.
const LEGACY_SW = `
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open('anhub-shell-v2')
    .then((cache) => cache.add('/'))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener('fetch', (event) => {
  event.respondWith(fetch(event.request).catch(() => caches.match('/')));
});
`;

const serverState = {
  manifest: manifestV1,
  manifestStatus: 200,
  changed: false,
  swMode: 'legacy',
};
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
};
const server = createServer((req, res) => {
  const url = new URL(req.url, BASE);
  const send = (status, body, type) => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(body);
  };
  if (url.pathname === '/release-manifest.json') {
    if (serverState.manifestStatus !== 200) {
      return send(serverState.manifestStatus, '{"error":"mock"}', MIME['.json']);
    }
    return send(200, JSON.stringify(serverState.manifest), MIME['.json']);
  }
  if (url.pathname === '/sw.js' && serverState.swMode === 'legacy') {
    return send(200, LEGACY_SW, MIME['.js']);
  }
  if (serverState.changed && url.pathname === changedAsset.path) {
    return send(200, changedBody, MIME['.js']);
  }
  const filePath = join(distDir, url.pathname);
  if (url.pathname !== '/' && existsSync(filePath) && statSync(filePath).isFile()) {
    return send(200, readFileSync(filePath), MIME[extname(filePath)] || 'application/octet-stream');
  }
  return send(200, readFileSync(join(distDir, 'index.html')), MIME['.html']);
});
await new Promise((resolve) => server.listen(4176, resolve));

// --- Mock gateway: policy permissive/force/banned, сессия, каталог. ---
const policyState = { mode: 'permissive' };
const title = {
  shikimoriId: 52991,
  titles: { ru: 'Приёмочный тайтл', en: 'Acceptance Title', original: 'Acceptance' },
  posterUrl: null,
  year: 2026,
  type: 'tv',
  genres: ['Фэнтези'],
  rating: 8.5,
  status: 'released',
  episodes: 12,
  episodesAired: 12,
  nextEpisodeAt: null,
  releases: [],
  voices: [],
  screenshots: [],
};
function policyCheckBody() {
  const base = {
    channel: 'stable',
    latestVersion: manifestDist.version,
    latestBuildId: 'accept-v1',
    minimumVersion: null,
    minimumApiContract: 1,
    criticality: null,
    message: null,
    bannedBuilds: [],
    revision: 0,
    updatedAt: null,
    updatedBy: null,
  };
  if (policyState.mode === 'force') {
    return {
      generatedAt: new Date().toISOString(), mirror: 'unknown', identity: null,
      policy: { ...base, minimumVersion: '99.0.0', criticality: 'security', revision: 1 },
      decision: {
        compatible: false, forceUpdate: true, reason: 'below_minimum_version',
        criticality: 'security', message: 'Mock force', updateAvailable: true,
      },
      schemas: manifestDist.schemas,
    };
  }
  if (policyState.mode === 'banned') {
    return {
      generatedAt: new Date().toISOString(), mirror: 'unknown', identity: null,
      policy: {
        ...base, revision: 2,
        bannedBuilds: [{
          buildId: 'accept-v2', version: '99.0.0', criticality: 'security',
          message: 'Mock banned', createdAt: null, createdBy: null,
        }],
      },
      decision: {
        compatible: false, forceUpdate: true, reason: 'banned_build',
        criticality: 'security', message: 'Mock banned', updateAvailable: true,
      },
      schemas: manifestDist.schemas,
    };
  }
  return {
    generatedAt: new Date().toISOString(), mirror: 'unknown', identity: null,
    policy: base,
    decision: {
      compatible: true, forceUpdate: false, reason: 'compatible',
      criticality: null, message: null, updateAvailable: false,
    },
    schemas: manifestDist.schemas,
  };
}
async function mockGateway(context) {
  await context.route('https://anhub-gateway.0n26.workers.dev/**', (route) => {
    const url = new URL(route.request().url());
    const json = (body, status = 200) => route.fulfill({
      status,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': BASE },
      body: JSON.stringify(body),
    });
    if (route.request().method() === 'OPTIONS') {
      return route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': BASE,
          'access-control-allow-headers': '*',
          'access-control-allow-methods': '*',
        },
      });
    }
    if (url.pathname === '/api/client/policy/check') return json(policyCheckBody());
    if (url.pathname === '/api/client/policy/event') return json({ ok: true });
    if (url.pathname === '/api/me') {
      return json({
        user: { id: 'u1', username: 'member', avatarUrl: null, role: 'member' },
      });
    }
    if (url.pathname === '/api/auth/logout') return json({ ok: true });
    if (url.pathname === '/api/catalog/version') {
      return json({ version: 1, builtAt: new Date().toISOString(), total: 1 });
    }
    if (url.pathname === '/api/catalog/snapshot') {
      return json({
        version: 1, builtAt: new Date().toISOString(), total: 1, items: [title],
      });
    }
    if (url.pathname === '/api/catalog/index' || url.pathname === '/api/catalog/search') {
      return json({ version: 1, total: 1, items: [title] });
    }
    if (url.pathname === '/api/catalog/schedule') return json({ days: [] });
    if (url.pathname.startsWith('/api/catalog/title/')) return json({ title });
    if (url.pathname === '/api/me/lists') return json({ entries: [] });
    if (url.pathname === '/api/me/profile') return json({ profile: null });
    return json({});
  });
}
const seedSession = (context) => context.addInitScript(() => {
  if (!localStorage.getItem('anhub.session')) {
    localStorage.setItem('anhub.session', JSON.stringify({
      sessionToken: 'mock-token',
      user: { id: 'u1', username: 'member', avatarUrl: null, role: 'member' },
    }));
  }
});

const pointerOf = (page) => page.evaluate(async () => {
  const cache = await caches.open('anhub-pwa-meta-v1');
  const res = await cache.match('/__anhub/pwa-pointer.json');
  return res ? res.json() : null;
});
async function waitPointer(page, predicate, label, timeout = 30_000) {
  const started = Date.now();
  for (;;) {
    const pointer = await pointerOf(page).catch(() => null);
    if (pointer && predicate(pointer)) return pointer;
    if (Date.now() - started > timeout) {
      throw new Error(`timeout: ${label}; pointer=${JSON.stringify(pointer)}`);
    }
    await page.waitForTimeout(250);
  }
}


async function openProfileSettings(page) {
  await page.goto(`${BASE}/profile`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: 'Настройки' }).click()
    .catch(async () => {
      await page.getByRole('button', { name: 'Настройки' }).first().click();
    });
  await page.waitForSelector('[data-testid="pwa-settings"]', { timeout: 20_000 });
}

const browser = await chromium.launch({ executablePath: chromiumExe() });
try {
  // --- Онбординг установки: mock UA. ---
  const uaCases = [
    ['ios-safari',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 '
      + '(KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'],
    ['ios-browser',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 '
      + '(KHTML, like Gecko) CriOS/120.0.0.0 Mobile/15E148 Safari/604.1'],
    ['telegram',
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) '
      + 'Chrome/120.0.0.0 Mobile Safari/537.36 Telegram-Android/10.0'],
    ['in-app',
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) '
      + 'Chrome/120.0.0.0 Mobile Safari/537.36 Instagram 300.0.0.0'],
  ];
  for (const [env, userAgent] of uaCases) {
    const context = await browser.newContext({
      userAgent, viewport: { width: 390, height: 844 },
    });
    await mockGateway(context);
    await seedSession(context);
    const page = await context.newPage();
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    const prompt = page.locator('[data-testid="install-prompt"]');
    await prompt.waitFor({ timeout: 20_000 });
    const actual = await prompt.getAttribute('data-env');
    check(`онбординг mock UA: ${env}`, actual === env, `actual=${actual}`);
    await page.screenshot({ path: join(SHOTS, `install-${env}.png`) });
    await context.close();
  }

  // --- Основной сценарий: старый SW → роутер → каталог → force/ban. ---
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await mockGateway(context);
  await seedSession(context);
  const page = await context.newPage();
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => Boolean(navigator.serviceWorker?.controller), null, { timeout: 30_000 },
  );
  const legacyCaches = await page.evaluate(() => caches.keys());
  check('старый SW установлен (anhub-shell-v2)',
    legacyCaches.includes('anhub-shell-v2'), legacyCaches.join(','));

  serverState.swMode = 'router';
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector(
    '[data-testid="pwa-update-prompt"][data-state="ready"]', { timeout: 30_000 },
  );
  check('новый роутер ждёт, prompt применения виден', true);
  await page.click('[data-testid="pwa-update-apply"]');
  await waitPointer(page, (p) => p.active === 'accept-v1', 'accept-v1 активна');
  await page.waitForSelector('.header .logo', { timeout: 15_000 });
  check('миграция со старого SW кнопкой: accept-v1 активна', true);
  await page.screenshot({ path: join(SHOTS, 'legacy-migrated.png') });

  // Онлайн-каталог с mock-сессией, затем офлайн.
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.getByText('Приёмочный тайтл').first().waitFor({ timeout: 30_000 });
  check('онлайн-каталог: mock-тайтл виден', true);
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText('Приёмочный тайтл').first().waitFor({ timeout: 20_000 });
  check('офлайн-каталог из локального снимка', true);
  for (const route of ['/schedule', '/about', '/profile']) {
    await page.goto(BASE + route, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.header .logo', { timeout: 15_000 });
    check(`офлайн-маршрут ${route} рендерится`, true);
  }
  await page.screenshot({ path: join(SHOTS, 'offline-catalog.png') });
  await context.setOffline(false);

  // Настройки приложения и storage в профиле.
  await openProfileSettings(page);
  const profileText = await page.textContent('body');
  check('настройки приложения: версия/storage/пакеты на месте',
    profileText.includes('Приложение') && profileText.includes('Хранилище'),
    '');
  await page.screenshot({ path: join(SHOTS, 'app-settings.png') });

  // Обновление accept-v2 и применение кнопкой.
  serverState.manifest = manifestV2;
  serverState.changed = true;
  await page.evaluate(() => localStorage.removeItem('anhub.pwa.lastCheckAt'));
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  // Pending может примениться уже на этой навигации (следующий запуск);
  // иначе применяем кнопкой prompt.
  await waitPointer(
    page, (p) => p.pending === 'accept-v2' || p.active === 'accept-v2',
    'accept-v2 готова или активна',
  );
  const applyButton = page.locator('[data-testid="pwa-update-apply"]');
  if (await applyButton.isVisible().catch(() => false)) {
    await applyButton.click();
  }
  await waitPointer(
    page, (p) => p.active === 'accept-v2' && p.previous === 'accept-v1',
    'accept-v2 активна, previous accept-v1',
  );
  await page.waitForSelector('.header .logo', { timeout: 15_000 });
  check('обновление применено, previous сохранена для rollback', true);

  // Force mock и возврат permissive через «Проверить снова».
  policyState.mode = 'force';
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="pwa-force-screen"]', { timeout: 20_000 });
  check('force policy mock: экран обязательного обновления', true);
  await page.screenshot({ path: join(SHOTS, 'force-screen.png') });
  policyState.mode = 'permissive';
  await page.getByRole('button', { name: 'Проверить снова' }).first().click();
  await page.waitForSelector('[data-testid="pwa-force-screen"]',
    { state: 'detached', timeout: 20_000 });
  check('policy вернулась permissive: force-экран ушёл', true);

  // Banned build: rollback на предыдущую генерацию.
  policyState.mode = 'banned';
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="pwa-force-screen"]', { timeout: 20_000 });
  await page.getByRole('button', { name: 'Вернуть предыдущую' }).first().click();
  await waitPointer(page, (p) => p.active === 'accept-v1', 'rollback на accept-v1');
  await page.waitForSelector('.header .logo', { timeout: 15_000 });
  policyState.mode = 'permissive';
  check('banned build: rollback вернул accept-v1', true);

  // Сбой reset-shell при manifest 500: оболочка сохраняется.
  serverState.manifest = manifestV1;
  serverState.changed = false;
  serverState.manifestStatus = 500;
  await openProfileSettings(page);
  await page.getByRole('button', { name: 'Сбросить оболочку' }).click();
  await page.getByRole('button', { name: 'Да, сбросить оболочку' }).click();
  await page.waitForTimeout(3000);
  const pointerAfterResetFail = await pointerOf(page);
  const cachesAfterResetFail = await page.evaluate(() => caches.keys());
  check('reset-shell при manifest 500: активная генерация сохранена',
    pointerAfterResetFail?.active === 'accept-v1'
    && cachesAfterResetFail.includes('anhub-gen-accept-v1'),
    JSON.stringify(pointerAfterResetFail));
  await page.screenshot({ path: join(SHOTS, 'reset-shell-failed.png') });
  serverState.manifestStatus = 200;
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.header .logo', { timeout: 15_000 });
  check('после сбоя reset-shell офлайн-оболочка работает', true);
  await context.setOffline(false);

  // Logout: личные данные очищены, каталог и пакеты остаются.
  await openProfileSettings(page);
  await page.evaluate(() => {
    localStorage.setItem('anhub.settings', '{"defaultRate":1.5}');
    localStorage.setItem('anhub.watch.52991', '{"episode":3}');
    localStorage.setItem('anhub-theme', 'dark');
    localStorage.setItem('anhub.installDismissed', '123');
  });
  await page.getByRole('button', { name: 'Выйти' }).first().click();
  await page.waitForTimeout(2000);
  const afterLogout = await page.evaluate(async () => ({
    session: localStorage.getItem('anhub.session'),
    settings: localStorage.getItem('anhub.settings'),
    watch: localStorage.getItem('anhub.watch.52991'),
    theme: localStorage.getItem('anhub-theme'),
    installDismissed: localStorage.getItem('anhub.installDismissed'),
    caches: await caches.keys(),
  }));
  check('logout: личные данные очищены',
    !afterLogout.session && !afterLogout.settings
    && !afterLogout.watch && !afterLogout.theme,
    JSON.stringify(afterLogout));
  check('logout: каталог, пакеты и отказ от установки сохранены',
    afterLogout.installDismissed === '123'
    && afterLogout.caches.includes('anhub-gen-accept-v1'),
    afterLogout.caches.join(','));
  await context.close();
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} PASS, скриншоты: ${SHOTS}`);
process.exit(failed.length ? 1 : 0);
