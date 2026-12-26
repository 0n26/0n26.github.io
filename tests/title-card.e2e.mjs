// Локальный e2e единой карточки аниме (в CI не запускается):
// desktop hover и клавиатурный фокус показывают overlay с названием,
// рейтингом и сериями, Enter открывает тайтл; на телефоне первый тап
// показывает информацию без перехода, второй открывает тайтл.
// Запуск: npm run build && node tests/title-card.e2e.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4176';
const SHOTS = join(process.env.HOME, 'workspace/title-card-shots');
mkdirSync(SHOTS, { recursive: true });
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

const titles = Array.from({ length: 24 }, (_, i) => ({
  shikimoriId: i + 1,
  titles: { ru: `Тайтл ${i + 1}`, en: `Title ${i + 1}`, original: null },
  posterUrl: null, year: 2023, type: 'tv', genres: ['Драма'], rating: 8.42,
  status: 'released', episodes: 12, episodesAired: 12, nextEpisodeAt: null,
  description: 'Описание.', releases: [], voices: [],
}));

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

  async function openCatalog(contextOptions) {
    const context = await browser.newContext({
      serviceWorkers: 'block', ...contextOptions,
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem('anhub.session', JSON.stringify({
        sessionToken: 'e2e-token',
        user: { id: 'e2e-member', username: 'e2e', avatarUrl: null, role: 'member' },
      }));
    });
    await page.route('https://anhub-gateway.0n26.workers.dev/**', async (route) => {
      const url = new URL(route.request().url());
      const json = (body, status = 200) => route.fulfill({
        status, contentType: 'application/json', body: JSON.stringify(body),
      });
      if (url.pathname === '/api/catalog/version') {
        return json({ version: 1, builtAt: null, total: titles.length, degraded: [] });
      }
      if (url.pathname === '/api/catalog/snapshot') {
        return json({
          version: 1, builtAt: null, total: titles.length, degraded: [],
          part: 0, parts: 1, items: titles,
        });
      }
      if (url.pathname === '/api/catalog/index' || url.pathname === '/api/catalog/search') {
        const offset = Number(url.searchParams.get('offset') ?? 0);
        const limit = Number(url.searchParams.get('limit') ?? 60);
        return json({
          version: 1, builtAt: null, total: titles.length, limit, offset,
          items: titles.slice(offset, offset + limit),
        });
      }
      const titleMatch = /^\/api\/catalog\/title\/(\d+)$/.exec(url.pathname);
      if (titleMatch) return json({ version: 1, title: titles[Number(titleMatch[1]) - 1] });
      if (url.pathname.endsWith('/characters')) {
        return json({ status: 'empty', retryable: false, characters: [] });
      }
      if (/^\/api\/social\/titles\/\d+\/community-summary$/.test(url.pathname)) {
        return json({
          titleId: 1, reviews: { total: 0, recommended: 0, notRecommended: 0 },
          comments: { total: 0 },
        });
      }
      if (url.pathname === '/api/me') {
        return json({ user: { id: 'e2e-member', username: 'e2e', avatarUrl: null, role: 'member' } });
      }
      return json({ error: { code: 'not_found', message: 'Нет в моке' } }, 404);
    });
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.getByTestId('catalog-grid').waitFor({ timeout: 10000 });
    return { context, page, errors };
  }

  const overlayOpacity = (page, href) => page.evaluate((h) => {
    const el = document.querySelector(`.title-card[href="${h}"] .title-card-overlay`);
    return el ? getComputedStyle(el).opacity : null;
  }, href);

  // Desktop: покой, hover, фокус, Enter.
  const desktop = await openCatalog({ viewport: { width: 1280, height: 900 } });
  const first = desktop.page.locator('.title-card[href="/anime/1"]');
  check('desktop resting overlay hidden', await overlayOpacity(desktop.page, '/anime/1') === '0');
  check('aria-label carries title rating episodes',
    (await first.getAttribute('aria-label')) === 'Тайтл 1, рейтинг 8.42, 12 серий',
    await first.getAttribute('aria-label'));
  await desktop.page.screenshot({ path: join(SHOTS, 'catalog-desktop-resting.png') });
  await first.hover();
  await desktop.page.waitForTimeout(300);
  check('desktop hover reveals overlay', await overlayOpacity(desktop.page, '/anime/1') === '1');
  const overlayText = await first.locator('.title-card-overlay').textContent();
  check('overlay minimum only', overlayText.includes('Тайтл 1')
    && overlayText.includes('★ 8.42') && overlayText.includes('12 серий')
    && !overlayText.includes('Драма'), overlayText);
  await desktop.page.screenshot({ path: join(SHOTS, 'catalog-desktop-hover.png') });
  await desktop.page.mouse.move(0, 0);
  await desktop.page.waitForTimeout(300);
  check('desktop hover out hides overlay', await overlayOpacity(desktop.page, '/anime/1') === '0');
  await first.focus();
  await desktop.page.waitForTimeout(300);
  check('keyboard focus reveals overlay', await overlayOpacity(desktop.page, '/anime/1') === '1');
  await desktop.page.keyboard.press('Enter');
  await desktop.page.waitForURL('**/anime/1');
  check('Enter opens title', desktop.page.url().endsWith('/anime/1'));
  check('desktop no page errors', desktop.errors.length === 0, desktop.errors.join('; '));
  await desktop.context.close();

  // Mobile: первый тап информация, второй переход.
  const mobile = await openCatalog({
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
  });
  const card = mobile.page.locator('.title-card[href="/anime/2"]');
  await card.scrollIntoViewIfNeeded();
  await card.tap();
  await mobile.page.waitForTimeout(300);
  check('first tap stays in catalog', new URL(mobile.page.url()).pathname === '/');
  check('first tap reveals overlay', await overlayOpacity(mobile.page, '/anime/2') === '1');
  await mobile.page.screenshot({ path: join(SHOTS, 'catalog-mobile-first-tap.png') });
  const other = mobile.page.locator('.title-card[href="/anime/3"]');
  await other.tap();
  await mobile.page.waitForTimeout(300);
  check('tap on other card reveals it and hides previous',
    await overlayOpacity(mobile.page, '/anime/3') === '1'
    && await overlayOpacity(mobile.page, '/anime/2') === '0'
    && new URL(mobile.page.url()).pathname === '/');
  await other.tap();
  await mobile.page.waitForURL('**/anime/3');
  check('second tap opens title', mobile.page.url().endsWith('/anime/3'));
  check('mobile no page errors', mobile.errors.length === 0, mobile.errors.join('; '));
  await mobile.context.close();
} finally {
  await browser?.close();
  preview.kill();
}
const failed = results.filter((ok) => !ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
