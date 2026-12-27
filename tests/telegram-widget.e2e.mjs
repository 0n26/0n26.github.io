// Telegram Login Widget iframe под production CSP. Локальный e2e, в
// GitHub Actions UI-тесты не запускаются.
// Запуск: npm run build && node tests/telegram-widget.e2e.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = 'http://localhost:4187';
const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const shots = join(process.env.HOME, 'workspace/telegram-widget-shots');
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
const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4187', '--strictPort'], {
  cwd: repoRoot, stdio: 'pipe',
});
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* ждём preview */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  const browser = await chromium.launch({ executablePath: exe(), args: ['--mute-audio'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'dark' });
  let loginBody = null;
  await ctx.route('https://anhub-gateway.0n26.workers.dev/**', async (route) => {
    const cors = {
      'access-control-allow-origin': BASE,
      'access-control-allow-headers': 'authorization, content-type, if-none-match, x-anhub-version, x-anhub-build-id, x-anhub-channel, x-anhub-api-contract, x-anhub-schemas',
      'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'access-control-expose-headers': 'etag',
    };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const p = new URL(route.request().url()).pathname;
    let body = { ok: true, user, items: [], total: 0, version: 1, format: null };
    if (p === '/api/auth/telegram/config') body = { configured: true, botUsername: 'miaaaa_bot' };
    if (p === '/api/auth/telegram/login') {
      loginBody = JSON.parse(route.request().postData() || '{}');
      body = { sessionToken: 'telegram-session', user, returnTo: '/' };
    }
    if (p === '/api/economy/me') {
      body = { balance: 1, earnedTotal: 1, spentTotal: 0, inventoryCount: 0, cardsCount: 0, listingsCount: 0 };
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
  });
  await ctx.route('https://oauth.telegram.org/embed/**', async (route) => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: `<!doctype html><button id="login" style="width:238px;height:40px">Log in with Telegram</button>
<script>
  const send = (data) => parent.postMessage(JSON.stringify(data), '*');
  send({ event: 'ready' });
  send({ event: 'resize', width: 238, height: 40 });
  document.getElementById('login').onclick = () => send({
    event: 'auth_user',
    auth_data: { id: 42, first_name: 'Test', username: 'test', auth_date: 1, hash: 'signed' },
  });
</script>`,
  }));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (msg) => {
    if (/EvalError|unsafe-eval|Content Security Policy/i.test(msg.text())) errors.push(msg.text());
  });
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
  const frame = page.frameLocator('[data-testid="telegram-widget"] iframe');
  await frame.getByRole('button', { name: 'Log in with Telegram' }).waitFor();
  const state = await page.evaluate(() => ({
    csp: document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content'),
    loaderScripts: [...document.scripts].map((s) => s.src).filter((src) => src.includes('telegram.org')),
    frameSrc: document.querySelector('[data-testid="telegram-widget"] iframe')?.getAttribute('src'),
  }));
  if (!state.csp?.includes('frame-src https://oauth.telegram.org')) throw new Error(`CSP без oauth frame: ${state.csp}`);
  if (state.csp.includes("'unsafe-eval'") || state.csp.includes('https://telegram.org')) {
    throw new Error(`CSP ослаблена: ${state.csp}`);
  }
  if (state.loaderScripts.length) throw new Error(`loader script загружен: ${state.loaderScripts}`);
  if (!state.frameSrc?.startsWith('https://oauth.telegram.org/embed/miaaaa_bot?')) {
    throw new Error(`неожиданный iframe src: ${state.frameSrc}`);
  }
  await page.screenshot({ path: join(shots, 'telegram-widget-login.png') });
  await frame.getByRole('button', { name: 'Log in with Telegram' }).click();
  await page.waitForFunction(() => localStorage.getItem('anhub.session')?.includes('telegram-session'));
  if (loginBody?.telegram?.hash !== 'signed') throw new Error(`payload не дошёл до backend: ${JSON.stringify(loginBody)}`);
  if (errors.length) throw new Error(`errors: ${errors.join('; ')}`);
  await browser.close();
  console.log('OK telegram-widget iframe CSP');
} finally {
  preview.kill();
}
