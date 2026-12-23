// Локальный e2e lite-клиента каталога (этап снимка без релизов):
// первый визит качает lite-снимок частями в IndexedDB, карточка
// показывает озвучки агрегата, дельта с хвостом словаря обновляет
// копию, офлайн-перезагрузка живёт на локальной копии, расписание,
// рекомендации и страница тайтла с плеером и «Моим списком» работают
// на lite-данных. В CI не запускается.
// Запуск: npm run build && node tests/catalog-lite.e2e.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4178';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` ${detail}` : ''}`);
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

const dict = {
  g: ['Драма', 'Фэнтези'], t: ['tv'], s: ['released', 'ongoing'],
  v: ['anilibria#dub', 'animevost#dub'],
  p: ['https://shikimori.io/uploads/poster/animes/'],
};
const liteCard = (id, ru, extra = {}) => ({
  i: id, r: ru, e: ru, y: 2023, t: 0, g: [0, 1], rt: 933, st: 0,
  ep: 28, ea: 28, vk: [0, 1], vc: [28, 12], rc: 3, ...extra,
});
const voices = [
  { id: 'anilibria', name: 'AniLibria', studio: 'AniLibria', trackType: 'dub', episodeCount: 28 },
  { id: 'animevost', name: 'AnimeVost', studio: 'AnimeVost', trackType: 'dub', episodeCount: 12 },
];

// Состояние мока: версия снимка, офлайн, журнал lite-запросов.
const mock = { version: 10, offline: false, requests: [] };

async function mockGateway(context) {
  await context.route('https://anhub-gateway.0n26.workers.dev/**', async (route) => {
    if (mock.offline) return route.abort('internetdisconnected');
    const url = new URL(route.request().url());
    const path = url.pathname;
    const cors = {
      'access-control-allow-origin': BASE,
      'access-control-allow-headers': 'authorization, content-type, if-none-match, x-anhub-client-version, x-anhub-build-id, x-anhub-channel, x-anhub-api-contract, x-anhub-schemas',
      'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'access-control-expose-headers': 'etag',
    };
    if (route.request().method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: cors });
    }
    const json = (body, status = 200) => route.fulfill({
      status, contentType: 'application/json', headers: cors,
      body: JSON.stringify(body),
    });
    if (path.startsWith('/api/catalog/')) {
      mock.requests.push(`${path}?${url.searchParams.toString()}`);
    }
    if (path === '/api/client/policy/check') {
      return json({
        generatedAt: '2026-12-23T00:00:00Z', mirror: 'unknown', identity: null,
        policy: { channel: 'stable', minimumVersion: null, minimumApiContract: 1, forbiddenBuildIds: [], forceUpdate: false, message: null, updatedAt: null, updatedBy: null },
        decision: { compatible: true, forceUpdate: false, reason: 'compatible', criticality: null, message: null },
      });
    }
    if (path === '/api/me') {
      return json({ user: { id: 'u1', username: 'member', avatarUrl: null, role: 'member' } });
    }
    if (path === '/api/catalog/version') {
      return json({
        format: 'lite1', version: mock.version, builtAt: '2026-12-23T00:00:00.000Z',
        total: mock.version === 10 ? 2 : 3, degradedCount: 0,
        parts: 2, deltaFromVersion: 10,
      });
    }
    if (path === '/api/catalog/snapshot') {
      const part = Number(url.searchParams.get('part') ?? 0);
      const items = part === 0
        ? [liteCard(52991, 'Фрирен')]
        : [liteCard(20, 'Наруто', { rt: 820, ep: 220, ea: 220 })];
      return json({
        format: 'lite1', version: 10, builtAt: '2026-12-23T00:00:00.000Z',
        total: 2, degradedCount: 0, part, parts: 2,
        ...(part === 0 ? { dict } : {}), items,
      });
    }
    if (path === '/api/catalog/delta') {
      return json({
        status: 'ok', format: 'lite1', fromVersion: 10, toVersion: 11,
        version: 11, builtAt: '2026-12-23T01:00:00.000Z', total: 3,
        degradedCount: 0,
        dictTail: { g: ['Экшен'], t: [], s: [], v: [], p: [] },
        steps: [{
          fromVersion: 10, toVersion: 11, upsertCount: 1, deletedCount: 0,
          upserts: [liteCard(30, 'Фрирен: второй сезон', { g: [2], st: 1, ea: 5 })],
          deletedIds: [],
        }],
      });
    }
    if (path === '/api/catalog/index' || path === '/api/catalog/search') {
      return json({
        format: 'lite1', version: mock.version, builtAt: null, total: 2,
        limit: 60, offset: 0, degradedCount: 0, dict,
        items: [liteCard(52991, 'Фрирен'), liteCard(20, 'Наруто')],
      });
    }
    if (path === '/api/catalog/voices') {
      return json({
        generatedAt: '2026-12-23T00:00:00.000Z',
        items: voices.map((v) => ({
          key: `${v.id}#dub`, studio: v.studio, trackType: 'dub', name: v.name,
        })),
      });
    }
    if (path === '/api/catalog/schedule') {
      const next = new Date(Date.now() + 3600_000).toISOString();
      return json({
        version: mock.version, builtAt: null,
        days: [{ day: 1, items: [{
          shikimoriId: 52991,
          titles: { ru: 'Фрирен', en: 'Frieren', original: null },
          posterUrl: null, nextEpisodeAt: next, episodes: 28, episodesAired: 27,
          dubLabels: voices.map((v) => v.name), voices,
        }] }],
      });
    }
    if (path === '/api/catalog/title/52991') {
      return json({
        format: 'lite1', version: mock.version,
        title: {
          shikimoriId: 52991,
          titles: { ru: 'Фрирен', en: 'Frieren', original: null },
          posterUrl: null, year: 2023, type: 'tv', genres: ['Драма'],
          rating: 9.33, status: 'released', episodes: 28, episodesAired: 28,
          nextEpisodeAt: null, description: 'Описание тайтла.',
          voiceKeys: ['anilibria#dub', 'animevost#dub'],
          voiceEpisodeCounts: [28, 12], releaseCount: 3,
          voices, screenshots: [],
        },
        voices, screenshots: [],
      });
    }
    if (path.includes('/episodes')) {
      return json({ episodes: Array.from({ length: 28 }, (_, i) => ({ number: i + 1, title: null })) });
    }
    if (path.includes('/stream')) return json({ streams: [] });
    if (path.includes('/characters')) return json({ status: 'empty', retryable: false, characters: [] });
    if (path.includes('/community-summary')) return json({ comments: 0, reviews: 0 });
    if (path === '/api/me/recommendations/signals') {
      return json({ lists: [], feedback: [], friends: [] });
    }
    if (path === '/api/me/profile') {
      const user = { id: 'u1', username: 'member', avatarUrl: null, role: 'member' };
      return json({ profile: {
        user: { ...user, displayName: 'Участник', statusLine: null, createdAt: '2025-12-19T00:00:00Z' },
        displayName: 'Участник', statusLine: null,
        privacy: { lists: 'everyone', activity: 'friends', shikimori: 'private', stats: 'everyone' },
        shikimori: null, sync: { state: 'not_linked', lastSyncAt: null, lastError: null },
        friends: [], incoming: [], outgoing: [], lists: [], activity: [],
        stats: { total: 0, byStatus: {}, episodesWatched: 0, meanScore: null, friendsCount: 0 },
        level: { level: 1, xp: 0, xp_into_level: 0, xp_for_next_level: 100, xp_to_next_level: 100, progress_percent: 0 },
        badges: [], achievements: [], achievement_definitions: [],
        showcases: [], showcase_slots_total: 0,
        cosmetics: { background: null, frame: null },
      } });
    }
    if (path === '/api/economy/me') {
      return json({ balance: 10, earnedTotal: 10, spentTotal: 0, inventoryCount: 0, cardsCount: 0, listingsCount: 0 });
    }
    return json({ ok: true });
  });
}

const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4178', '--strictPort'], {
  stdio: 'pipe',
});
let browser;
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* ждём preview */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  browser = await chromium.launch({
    executablePath: chromiumExe(), args: ['--mute-audio'],
  });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await mockGateway(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { if (!e.message.includes('popErrorScope')) errors.push(e.message); });
  await page.addInitScript(() => localStorage.setItem('anhub.session',
    JSON.stringify({
      sessionToken: 'test-token',
      user: { id: 'u1', username: 'member', avatarUrl: null, role: 'member' },
    })));

  const indicator = page.getByTestId('catalog-cache-status');
  const waitIndicator = async (text) => {
    await page.waitForFunction(
      (t) => document.querySelector('[data-testid="catalog-cache-status"]')?.textContent?.includes(t),
      text, { timeout: 10000 },
    ).catch(() => {});
    return (await indicator.textContent().catch(() => '')) ?? '';
  };

  // 1. Первый визит: lite-снимок частями, сетка и озвучки агрегата.
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByTestId('catalog-grid').waitFor({ timeout: 10000 }).catch(() => {});
  check('lite grid shows titles',
    await page.locator('[data-testid="catalog-grid"] >> text=Фрирен').first().isVisible());
  check('lite indicator current v10', (await waitIndicator('v10')).includes('актуален'),
    await indicator.textContent());
  await page.waitForFunction(
    () => document.querySelector('[data-testid="catalog-grid"]')?.textContent?.includes('AniLibria'),
    null, { timeout: 10000 },
  ).catch(() => {});
  const gridText = await page.getByTestId('catalog-grid').textContent();
  check('card voices from aggregate with +1', gridText.includes('AniLibria') && gridText.includes('+1'),
    gridText.slice(0, 200));
  check('snapshot requested as lite parts',
    mock.requests.some((r) => r.startsWith('/api/catalog/snapshot?') && r.includes('format=lite1') && r.includes('part=1')),
    mock.requests.join(' | '));

  // IndexedDB: формат и словарь в метаданных, карточки без релизов.
  const idb = await page.evaluate(() => new Promise((resolve) => {
    const open = indexedDB.open('anhub-catalog');
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(['meta', 'titles'], 'readonly');
      const metaReq = tx.objectStore('meta').get('current');
      const titlesReq = tx.objectStore('titles').getAll();
      tx.oncomplete = () => resolve({
        version: metaReq.result?.version ?? null,
        format: metaReq.result?.format ?? null,
        dictGenres: metaReq.result?.liteDict?.g ?? null,
        releases: (titlesReq.result ?? []).map((t) => t.releases?.length ?? null),
        releaseCounts: (titlesReq.result ?? []).map((t) => t.releaseCount ?? null),
      });
      tx.onerror = () => resolve(null);
    };
    open.onerror = () => resolve(null);
  }));
  check('IndexedDB lite meta + dict', idb?.version === 10 && idb?.format === 'lite1'
    && JSON.stringify(idb?.dictGenres) === JSON.stringify(['Драма', 'Фэнтези']),
  JSON.stringify(idb));
  check('IndexedDB cards without releases, releaseCount kept',
    JSON.stringify(idb?.releases) === '[0,0]'
    && JSON.stringify(idb?.releaseCounts) === '[3,3]', JSON.stringify(idb));

  // 2. Дельта v11 с хвостом словаря по событию online.
  mock.version = 11;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  check('delta indicator current v11', (await waitIndicator('v11 · актуален')).includes('актуален'),
    await indicator.textContent());
  await page.waitForFunction(
    () => document.querySelector('[data-testid="catalog-grid"]')?.textContent?.includes('второй сезон'),
    null, { timeout: 10000 },
  ).catch(() => {});
  check('delta card appears without reload',
    await page.locator('[data-testid="catalog-grid"] >> text=второй сезон').isVisible());
  check('delta requested with dict sizes',
    mock.requests.some((r) => r.startsWith('/api/catalog/delta?') && r.includes('format=lite1') && r.includes('dict=2%2C1%2C2%2C2%2C1')),
    mock.requests.filter((r) => r.includes('delta')).join(' | '));

  // 3. Расписание и рекомендации на lite-копии.
  await page.goto(`${BASE}/schedule`, { waitUntil: 'networkidle' });
  await page.waitForFunction(
    () => document.body.textContent?.includes('Фрирен'), null, { timeout: 10000 },
  ).catch(() => {});
  check('schedule shows title', (await page.locator('body').textContent()).includes('Фрирен'));

  await page.goto(`${BASE}/recommendations`, { waitUntil: 'networkidle' });
  await page.getByTestId('recommendations-page').waitFor({ timeout: 10000 }).catch(() => {});
  await page.waitForFunction(
    () => document.querySelector('[data-testid="recommendation-card"]') !== null,
    null, { timeout: 10000 },
  ).catch(() => {});
  check('recommendations show cards from lite snapshot',
    await page.getByTestId('recommendation-card').first().isVisible().catch(() => false));

  // 4. Страница тайтла: lite-title, плеер и мой список.
  await page.goto(`${BASE}/anime/52991`, { waitUntil: 'networkidle' });
  await page.waitForFunction(
    () => document.body.textContent?.includes('Описание тайтла.'),
    null, { timeout: 10000 },
  ).catch(() => {});
  const titleText = await page.locator('body').textContent();
  check('title page from lite response', titleText.includes('Фрирен')
    && titleText.includes('Описание тайтла.'));
  check('title requested as lite',
    mock.requests.some((r) => r.startsWith('/api/catalog/title/52991?') && r.includes('format=lite1')),
    mock.requests.filter((r) => r.includes('title')).join(' | '));
  check('my list control present', titleText.includes('Мой список'));

  // 5. Офлайн-перезагрузка каталога на локальной lite-копии.
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByTestId('catalog-grid').waitFor({ timeout: 10000 }).catch(() => {});
  mock.offline = true;
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.getByTestId('catalog-grid').waitFor({ timeout: 10000 }).catch(() => {});
  check('offline reload shows lite catalog copy',
    await page.locator('[data-testid="catalog-grid"] >> text=Фрирен').first()
      .isVisible().catch(() => false));
  const offlineText = await waitIndicator('Офлайн');
  check('offline indicator with v11', offlineText.includes('v11'), offlineText);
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
