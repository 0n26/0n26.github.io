// Локальный e2e AJAX-обновления (в CI не запускается): действие в
// соседней вкладке инвалидирует ленту через BroadcastChannel, новое
// событие появляется без перезагрузки страницы.
// Запуск: npm run build && node tests/ajax-refresh.e2e.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4176';
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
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

const ev = (id, score) => ({
  id, type: 'score', isOwn: false, titleId: 1,
  actor: { id: 'friend-1', username: 'friend', displayName: 'Друг' },
  payload: { score }, createdAt: new Date().toISOString(),
  likes: { count: 0, likedByMe: false },
});
let feedItems = [ev('e1', 8)];

const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4176', '--strictPort'], {
  stdio: 'pipe',
});
let browser;
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* ждём */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  browser = await chromium.launch({ executablePath: chromiumExe(), args: ['--mute-audio'] });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 }, serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await context.addInitScript(() => {
    localStorage.setItem('anhub.session', JSON.stringify({
      sessionToken: 'e2e-token',
      user: { id: 'e2e-member', username: 'e2e', avatarUrl: null, role: 'member' },
    }));
  });
  await context.route('https://anhub-gateway.0n26.workers.dev/**', async (route) => {
    const url = new URL(route.request().url());
    const json = (body, status = 200) => route.fulfill({
      status, contentType: 'application/json', body: JSON.stringify(body),
    });
    if (url.pathname === '/api/social/feed') return json({ items: feedItems, nextCursor: null });
    if (url.pathname === '/api/economy/me') return json({ balance: 10 });
    if (url.pathname === '/api/me') {
      return json({ user: { id: 'e2e-member', username: 'e2e', avatarUrl: null, role: 'member' } });
    }
    return json({ error: { code: 'not_found', message: 'Нет в моке' } }, 404);
  });

  await page.goto(`${BASE}/feed`, { waitUntil: 'networkidle' });
  await page.waitForFunction(
    () => document.body.textContent?.includes('Оценка 8/10'),
    null, { timeout: 10000 },
  );
  check('feed initial event visible', true);
  await page.evaluate(() => { window.__ajaxMarker = 'alive'; });

  // Соседняя вкладка: новое событие на сервере + инвалидация темы feed.
  feedItems = [ev('e2', 10), ev('e1', 8)];
  const other = await context.newPage();
  await other.goto(`${BASE}/feed`, { waitUntil: 'domcontentloaded' });
  await other.evaluate(() => {
    const bc = new BroadcastChannel('anhub-data');
    bc.postMessage(['feed']);
    bc.close();
  });
  await page.waitForFunction(
    () => document.body.textContent?.includes('Оценка 10/10'),
    null, { timeout: 10000 },
  );
  check('cross-tab invalidation refreshes feed', true);
  const marker = await page.evaluate(() => window.__ajaxMarker);
  check('no page reload happened', marker === 'alive');
  const text = await page.locator('body').innerText();
  check('old event kept after merge', text.includes('Оценка 8/10'));
  check('no page errors', errors.length === 0, errors.join('; '));
} finally {
  await browser?.close();
  preview.kill();
}
const failed = results.filter((ok) => !ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
