// Roadmap: страница из источника правды. Локальный e2e, в GitHub Actions
// UI-тесты не запускаются. Запуск: npm run build && node tests/roadmap.e2e.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { readdirSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const BASE = 'http://localhost:4179';
const shots = join(process.env.HOME, 'workspace/roadmap-shots');
mkdirSync(shots, { recursive: true });
function exe() {
  const root = join(process.env.HOME, '.cache/ms-playwright');
  for (const d of readdirSync(root).filter((x) => x.startsWith('chromium-')).sort().reverse()) {
    const e = join(root, d, 'chrome-linux64/chrome');
    if (existsSync(e)) return e;
  }
  throw new Error('no chromium');
}
const user = { id: 'u1', username: '0n26', displayName: '0n26', avatarUrl: null, role: 'developer' };
const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4179', '--strictPort'], {
  cwd: join(process.env.HOME, 'workspace/0n26.github.io'), stdio: 'pipe',
});
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* ждём preview */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  const browser = await chromium.launch({ executablePath: exe(), args: ['--mute-audio'] });
  for (const [name, viewport] of [['desktop', { width: 1920, height: 1080 }], ['mobile', { width: 390, height: 844 }]]) {
    const ctx = await browser.newContext({ viewport, colorScheme: 'dark' });
    await ctx.route('https://anhub-gateway.0n26.workers.dev/**', async (route) => {
      const cors = { 'access-control-allow-origin': BASE, 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const p = new URL(route.request().url()).pathname;
      const body = p === '/api/me' ? { user } : p === '/api/economy/me' ? { balance: 395 } : p === '/api/roadmap' ? { generatedAt: new Date().toISOString(), source: 'github-mirror', stale: false, versions: { production: { version: '2.41.1', builtAt: null }, beta: { version: '2.41.1', builtAt: null } }, issues: [{ linear: null, github: 1280, state: 'open', updatedAt: null }] } : { ok: true, items: [], total: 0 };
      return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.addInitScript((u) => {
      localStorage.setItem('anhub.session', JSON.stringify({ sessionToken: 't', user: u }));
      localStorage.setItem('anhub-theme', 'dark');
    }, user);
    await page.goto(`${BASE}/roadmap`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Roadmap AnHub' }).waitFor();
    await page.getByRole('heading', { name: 'Достижения' }).waitFor();
    const areas = await page.locator('.roadmap-area').count();
    if (areas !== 10) throw new Error(`${name}: областей ${areas}, ожидалось 10`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (overflow > 0) throw new Error(`${name}: горизонтальный overflow ${overflow}px`);
    await page.screenshot({ path: join(shots, `roadmap-${name}.png`) });
    // Фильтр статуса и поиск реально сужают список.
    await page.getByRole('button', { name: /В beta/ }).click();
    await page.waitForTimeout(200);
    const betaTasks = await page.locator('.roadmap-task').count();
    if (!betaTasks) throw new Error(`${name}: фильтр beta пуст`);
    await page.getByRole('button', { name: 'Все' }).click();
    await page.getByPlaceholder('Например, озвучки').fill('реестр озвучек');
    await page.waitForTimeout(200);
    const found = await page.locator('.roadmap-task').count();
    if (!found) throw new Error(`${name}: поиск пуст`);
    if (errors.length) throw new Error(`${name}: ошибки страницы ${errors.join('; ')}`);
    console.log(name, 'areas=10 betaTasks=' + betaTasks, 'search=' + found, 'overflow=0 ok');
    await ctx.close();
  }
  await browser.close();
} finally {
  preview.kill();
}
