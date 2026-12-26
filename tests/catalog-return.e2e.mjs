// Локальный e2e возврата в каталог (в CI не запускается): подгрузка
// второй порции, уход в тайтл, Back восстанавливает прокрутку, число
// карточек и фокус; меню открывает каталог сверху; смена фильтра
// сбрасывает shown; якорь отзывов на тайтле работает.
// Запуск: npm run build && node tests/catalog-return.e2e.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4175';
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

const titles = Array.from({ length: 150 }, (_, i) => ({
  shikimoriId: i + 1,
  titles: { ru: `Тайтл ${i + 1}`, en: `Title ${i + 1}`, original: null },
  posterUrl: null, year: 2023, type: 'tv', genres: ['Драма'], rating: 8,
  status: 'released', episodes: 12, episodesAired: 12, nextEpisodeAt: null,
  description: 'Описание тайтла для локальной проверки возврата в каталог.',
  releases: [], voices: [],
}));
// Карточки каталога: варианты внутренних названий скрыты общим фильтром
// озвучек, обычные студии (включая .TV) видны.
const release = (sourceId, dubLabel) => ({
  source: 'yummy', sourceId, dubLabel, episodesTotal: 12,
  posterUrl: null, year: 2023, type: 'tv', updatedAt: null, scheduleDay: null,
});
titles[0].releases = [
  release('r1', 'AniLibria.TV'), release('r2', 'Kodik'),
  release('r3', 'Студийная'), release('r4', 'Любительская'),
];
titles[1].releases = [
  release('r5', 'CDNVideoHub'), release('r6', 'AniDUB'),
  release('r7', 'LostFilm.TV'),
];

const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4175', '--strictPort'], {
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
    if (titleMatch) {
      return json({ version: 1, title: titles[Number(titleMatch[1]) - 1] });
    }
    if (url.pathname.endsWith('/characters')) {
      return json({ status: 'empty', retryable: false, characters: [] });
    }
    const summaryMatch = /^\/api\/social\/titles\/(\d+)\/community-summary$/.exec(url.pathname);
    if (summaryMatch) {
      return json({
        titleId: Number(summaryMatch[1]),
        reviews: { total: 0, recommended: 0, notRecommended: 0 },
        comments: { total: 0 },
      });
    }
    if (url.pathname === '/api/me') {
      return json({ user: { id: 'e2e-member', username: 'e2e', avatarUrl: null, role: 'member' } });
    }
    return json({ error: { code: 'not_found', message: 'Нет в моке' } }, 404);
  });

  const shownText = () => page.getByTestId('catalog-shown').textContent();
  const cardCount = () => page.locator('[data-testid="catalog-grid"] .title-card').count();

  // 1. Каталог: первая порция, подгрузка второй.
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByTestId('catalog-grid').waitFor({ timeout: 10000 });
  await page.waitForFunction(
    () => document.querySelector('[data-testid="catalog-shown"]')?.textContent?.includes('60 из 150'),
    null, { timeout: 10000 },
  );
  check('first page shown', (await cardCount()) === 60, await shownText());
  const catalogText = await page.locator('[data-testid="catalog-grid"]').textContent();
  check('catalog cards show only title rating episodes in overlay',
    catalogText.includes('Тайтл 1') && catalogText.includes('★ 8.00')
    && catalogText.includes('12 серий'));
  check('catalog cards hide dubs and internal names',
    !/AniLibria|Kodik|CDNVideoHub|Студийная|Любительская|AniDUB|LostFilm/.test(catalogText));
  await page.getByTestId('catalog-more').click();
  await page.waitForFunction(
    () => document.querySelector('[data-testid="catalog-shown"]')?.textContent?.includes('120 из 150'),
    null, { timeout: 10000 },
  );
  check('load more shown 120', (await cardCount()) === 120, await shownText());

  // 2. Прокрутка к карточке второй порции и уход в тайтл.
  const target = page.locator('[data-testid="catalog-grid"] a[href="/anime/100"]');
  await target.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const scrollBefore = await page.evaluate(() => window.scrollY);
  check('scrolled deep', scrollBefore > 1000, `scrollY=${scrollBefore}`);
  await target.click();
  await page.waitForURL('**/anime/100');
  await page.locator('h1.page-title').waitFor({ timeout: 10000 });
  check('title opened at top',
    (await page.evaluate(() => window.scrollY)) === 0,
    await page.locator('h1.page-title').textContent());

  // 3. Якорь отзывов на тайтле не сломан.
  await page.locator('a[href="#reviews"]').first().click();
  await page.waitForTimeout(600);
  const anchor = await page.evaluate(() => ({
    hash: window.location.hash,
    reviewsTop: document.getElementById('reviews')?.getBoundingClientRect().top ?? null,
    scrollY: window.scrollY,
  }));
  check('reviews anchor scrolls to section',
    anchor.hash === '#reviews' && anchor.scrollY > 0
      && anchor.reviewsTop !== null && anchor.reviewsTop >= 0 && anchor.reviewsTop < 900,
    JSON.stringify(anchor));

  // 4. Back к тайтлу без якоря, затем Back в каталог: место, shown и
  // фокус на карточке восстановлены.
  await page.goBack();
  await page.waitForTimeout(400);
  check('back from anchor stays on title',
    page.url().endsWith('/anime/100'), page.url());
  await page.goBack();
  await page.getByTestId('catalog-grid').waitFor({ timeout: 10000 });
  await page.waitForFunction(
    () => document.querySelector('[data-testid="catalog-shown"]')?.textContent?.includes('120 из 150'),
    null, { timeout: 10000 },
  );
  await page.waitForFunction(
    (expected) => Math.abs(window.scrollY - expected) <= 4,
    scrollBefore, { timeout: 10000 },
  ).catch(() => {});
  const restored = await page.evaluate(() => ({
    scrollY: window.scrollY,
    focusedHref: document.activeElement?.getAttribute?.('href') ?? null,
  }));
  check('back restores shown 120', (await cardCount()) === 120, await shownText());
  check('back restores scroll', Math.abs(restored.scrollY - scrollBefore) <= 4,
    `before=${scrollBefore} after=${restored.scrollY}`);
  check('back focus on clicked card', restored.focusedHref === '/anime/100',
    JSON.stringify(restored));

  // 5. Меню «Каталог» с той же страницы: сверху и первая порция.
  await page.locator('.main-nav a[href="/"]').click();
  await page.waitForFunction(
    () => window.scrollY === 0
      && document.querySelector('[data-testid="catalog-shown"]')?.textContent?.includes('60 из 150'),
    null, { timeout: 10000 },
  ).catch(() => {});
  check('menu catalog opens at top with first page',
    (await page.evaluate(() => window.scrollY)) === 0 && (await cardCount()) === 60,
    await shownText());

  // 6. Смена фильтра сбрасывает shown: подгружаем, ищем, очищаем.
  await page.getByTestId('catalog-more').click();
  await page.waitForFunction(
    () => document.querySelector('[data-testid="catalog-shown"]')?.textContent?.includes('120 из 150'),
    null, { timeout: 10000 },
  );
  await page.getByTestId('catalog-search').fill('Тайтл 149');
  await page.waitForTimeout(700); // дебаунс поиска
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="catalog-grid"] .title-card').length === 1,
    null, { timeout: 10000 },
  ).catch(() => {});
  check('search narrows to one card', (await cardCount()) === 1, await shownText());
  await page.getByTestId('catalog-search').fill('');
  await page.waitForTimeout(700);
  await page.waitForFunction(
    () => document.querySelector('[data-testid="catalog-shown"]')?.textContent?.includes('60 из 150'),
    null, { timeout: 10000 },
  ).catch(() => {});
  check('filter change resets shown to first page',
    (await cardCount()) === 60, await shownText());

  check('no page errors', errors.length === 0, errors.join('; '));
} finally {
  await browser?.close();
  preview.kill();
}
const failed = results.filter((ok) => !ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
