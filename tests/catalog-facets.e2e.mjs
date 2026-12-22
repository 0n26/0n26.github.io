// Живая проверка фасетов каталога в headless Chromium с замоканным gateway:
// до снимка запасной список без счётчиков, снимок с классикой 1974 и редким
// жанром вне прежнего списка, ссылка ?year=1974, счётчики в панели,
// фильтрация редким жанром и мобильная ширина без горизонтального скролла.
// Запуск: npm run build && node tests/catalog-facets.e2e.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4175';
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
const title = (id, ru, year, genres) => ({
  shikimoriId: id,
  titles: { ru, en: ru, original: null },
  posterUrl: null, year, type: 'tv', genres, rating: 8,
  status: 'released', episodes: 12, episodesAired: 12, nextEpisodeAt: null,
  releases: [],
});
const ITEMS = [
  title(1, 'Классика семьдесят четвёртого', 1974, ['Космическая опера', 'Драма']),
  title(2, 'Вторая классика', 1974, ['Космическая опера']),
  title(3, 'Современная драма', 2023, ['Драма']),
  title(4, 'Современный экшен', 2023, ['Экшен']),
];

// Снимок отдаётся с задержкой: первый экран обязан показать запасной
// список фильтров, а не пустую панель.
let snapshotDelayMs = 2500;

async function mockGateway(context) {
  await context.route('https://anhub-gateway.0n26.workers.dev/**', async (route) => {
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
      return json(
        { version: 1, builtAt: '2026-12-22T00:00:00.000Z', total: ITEMS.length, degraded: [] },
        200, { etag: '"anhub-catalog-v1"' },
      );
    }
    if (url.pathname === '/api/catalog/snapshot') {
      if (snapshotDelayMs) await new Promise((r) => setTimeout(r, snapshotDelayMs));
      return json(
        {
          version: 1, builtAt: '2026-12-22T00:00:00.000Z',
          total: ITEMS.length, degraded: [], items: ITEMS,
        },
        200, { etag: '"anhub-catalog-v1"' },
      );
    }
    if (url.pathname === '/api/catalog/index' || url.pathname === '/api/catalog/search') {
      return json({
        version: 1, builtAt: null, total: ITEMS.length, limit: 60, offset: 0, items: ITEMS,
      });
    }
    if (url.pathname === '/api/me') return json({ user: admin });
    return json({ ok: true });
  });
}

const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4175', '--strictPort'], {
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
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await mockGateway(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => { if (!e.message.includes('popErrorScope')) errors.push(e.message); });
  await page.addInitScript((u) => localStorage.setItem('anhub.session',
    JSON.stringify({ sessionToken: 'test-token', user: u })), admin);

  const gridText = async () => (await page.getByTestId('catalog-grid').textContent().catch(() => '')) ?? '';
  const openSelect = async (testId) => {
    // На мобильной ширине фасеты живут в шите за кнопкой «Фильтры».
    const filtersButton = page.getByTestId('catalog-filters-button');
    if (await filtersButton.isVisible().catch(() => false)) {
      const panelOpen = await page.getByTestId('catalog-filter-panel')
        .evaluate((el) => el.classList.contains('is-open')).catch(() => false);
      if (!panelOpen) await filtersButton.click();
    }
    await page.getByTestId(testId).scrollIntoViewIfNeeded();
    await page.getByTestId(testId).click();
    await page.locator('[role="listbox"][data-scope="select"][data-state="open"]')
      .waitFor({ timeout: 5000 }).catch(() => {});
  };
  const option = (text) => page.locator('[role="option"]', { hasText: text }).first();

  // 1. Ссылка с годом раньше 1980 до снимка: запасной список без счётчиков,
  // выбранный 1974 в панели есть и не сброшен.
  await page.goto(`${BASE}/?year=1974`, { waitUntil: 'domcontentloaded' });
  // Фасеты на мобильной ширине скрыты в шите до открытия: ждём DOM, не видимость.
  await page.getByTestId('year-select').waitFor({ state: 'attached', timeout: 10000 });
  const fallbackYear = await page.getByTestId('year-select').textContent();
  check('fallback keeps ?year=1974', (fallbackYear ?? '').includes('1974'), fallbackYear ?? '');
  await openSelect('genre-select');
  check('fallback genres without counts',
    await option('Экшен').isVisible().catch(() => false)
      && !(await option('Космическая опера').isVisible().catch(() => false)));
  await page.keyboard.press('Escape');

  // 2. Снимок загрузился: год 1974 фильтрует, счётчик в триггере.
  snapshotDelayMs = 0;
  await page.waitForFunction(
    () => document.querySelector('[data-testid="year-select"]')?.textContent?.includes('1974 (2)'),
    null, { timeout: 15000 },
  ).catch(() => {});
  const snapshotYear = await page.getByTestId('year-select').textContent();
  check('snapshot year facet with count', (snapshotYear ?? '').includes('1974 (2)'), snapshotYear ?? '');
  const filtered1974 = await gridText();
  check('year 1974 filters catalog',
    filtered1974.includes('Классика семьдесят четвёртого')
      && filtered1974.includes('Вторая классика')
      && !filtered1974.includes('Современная драма'));

  // 3. Панель годов: минимальный год снимка и общий счётчик на месте.
  await openSelect('year-select');
  check('year options from snapshot',
    await option('1974 (2)').isVisible().catch(() => false)
      && await option('Любой год (4)').isVisible().catch(() => false)
      && await option('2023 (2)').isVisible().catch(() => false));
  await option('Любой год (4)').click();
  await page.waitForFunction(
    () => document.querySelector('[data-testid="catalog-grid"]')?.textContent?.includes('Современная драма'),
    null, { timeout: 5000 },
  ).catch(() => {});

  // 4. Редкий жанр вне прежнего списка выбирается и фильтрует.
  await openSelect('genre-select');
  check('rare genre option with count',
    await option('Космическая опера (2)').isVisible().catch(() => false));
  await option('Космическая опера (2)').click();
  await page.waitForFunction(
    () => document.querySelector('[data-testid="catalog-grid"]')?.textContent?.includes('Вторая классика')
      && !document.querySelector('[data-testid="catalog-grid"]')?.textContent?.includes('Современный экшен'),
    null, { timeout: 5000 },
  ).catch(() => {});
  const rareFiltered = await gridText();
  check('rare genre filters catalog',
    rareFiltered.includes('Классика семьдесят четвёртого')
      && rareFiltered.includes('Вторая классика')
      && !rareFiltered.includes('Современный экшен'));
  check('genre in url', page.url().includes('genre='), page.url());

  // 5. Мобильная вёрстка: нет горизонтального скролла, триггеры от 44px.
  const layout = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    genreHeight: document.querySelector('[data-testid="genre-select"]')?.getBoundingClientRect().height ?? 0,
    yearHeight: document.querySelector('[data-testid="year-select"]')?.getBoundingClientRect().height ?? 0,
  }));
  check('mobile layout without overflow', layout.overflow <= 0, JSON.stringify(layout));
  check('mobile tap targets', layout.genreHeight >= 44 && layout.yearHeight >= 44, JSON.stringify(layout));

  check('no page errors', errors.length === 0, errors.join('; '));
  await browser.close();
} finally {
  preview.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
