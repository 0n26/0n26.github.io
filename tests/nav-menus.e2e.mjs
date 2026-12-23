// Nav bar: одно меню за раз. Локальный e2e, в GitHub Actions UI-тесты
// не запускаются. Запуск: npm run build && node tests/nav-menus.e2e.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { readdirSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4178';
const shots = join(process.env.HOME, 'workspace/nav-menus-shots');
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
const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4178', '--strictPort'], {
  cwd: join(process.env.HOME, 'workspace/0n26.github.io'), stdio: 'pipe',
});
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* ждём preview */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  const browser = await chromium.launch({ executablePath: exe(), args: ['--mute-audio'] });
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, colorScheme: 'dark' });
  await ctx.route('https://anhub-gateway.0n26.workers.dev/**', async (route) => {
    const cors = {
      'access-control-allow-origin': BASE,
      'access-control-allow-headers': 'authorization, content-type, if-none-match',
      'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'access-control-expose-headers': 'etag',
    };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const p = new URL(route.request().url()).pathname;
    const body = p === '/api/me' ? { user }
      : p === '/api/economy/me' ? { balance: 271, earnedTotal: 271, spentTotal: 0, inventoryCount: 0, cardsCount: 0, listingsCount: 0 }
        : { ok: true, user, items: [], total: 0, version: 1, format: null };
    return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript((u) => {
    localStorage.setItem('anhub.session', JSON.stringify({ sessionToken: 't', user: u }));
    localStorage.setItem('anhub-theme', 'dark');
  }, user);
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(800);

  const triggers = ['nav-community-trigger', 'nav-economy-trigger', 'theme-menu-trigger', 'user-menu-trigger'];
  const openMenus = () => page.evaluate(() => [...document.querySelectorAll('[role="menu"][data-state="open"]')].length);
  const expanded = (id) => page.evaluate(
    (tid) => document.querySelector(`[data-testid="${tid}"]`)?.getAttribute('aria-expanded'), id,
  );
  for (const id of triggers) {
    await page.getByTestId(id).click();
    await page.waitForTimeout(350);
    const open = await openMenus();
    if (open !== 1) throw new Error(`${id}: открыто меню ${open}, ожидалось 1`);
    if (await expanded(id) !== 'true') throw new Error(`${id}: aria-expanded не true`);
    for (const other of triggers.filter((t) => t !== id)) {
      if (await expanded(other) === 'true') throw new Error(`${id}: предыдущее ${other} всё ещё открыто`);
    }
    console.log(id, 'open=1 ok');
  }
  await page.screenshot({ path: join(shots, 'nav-one-menu-open.png') });
  // Клик вне закрывает.
  await page.mouse.click(700, 600);
  await page.waitForTimeout(300);
  if (await openMenus() !== 0) throw new Error('клик вне не закрыл меню');
  console.log('click outside ok');
  // Escape закрывает.
  await page.getByTestId('nav-community-trigger').click();
  await page.waitForTimeout(350);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  if (await openMenus() !== 0) throw new Error('Escape не закрыл меню');
  console.log('escape ok');
  // Выбор пункта: маршрут меняется, меню закрыто.
  await page.getByTestId('nav-economy-trigger').click();
  await page.waitForTimeout(350);
  await page.getByRole('menuitem', { name: 'Инвентарь' }).click();
  await page.waitForTimeout(600);
  if (!page.url().includes('/inventory')) throw new Error(`маршрут не сменился: ${page.url()}`);
  if (await openMenus() !== 0) throw new Error('меню осталось открыто после выбора пункта');
  console.log('select+route ok');
  await page.screenshot({ path: join(shots, 'nav-menus-closed.png') });
  if (errors.length) throw new Error(`pageerrors: ${errors.join('; ')}`);
  await browser.close();
  console.log('OK nav-menus');
} finally {
  preview.kill();
}
