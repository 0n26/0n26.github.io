// Локальный e2e расписания на моке Gateway (в CI не запускается).
// Запуск: npm run build && node tests/schedule.e2e.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4174';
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

const at = (dayOffset, hour = 12) => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset, hour)
    .toISOString();
};
const item = (shikimoriId, name, nextEpisodeAt, episodes, episodesAired, releases = []) => ({
  shikimoriId,
  titles: { ru: name, en: null, original: null },
  posterUrl: 'https://posters.example/p.jpg',
  nextEpisodeAt,
  episodes,
  episodesAired,
  releases,
});
const LONG_NAME = 'ОченьДлинноеНеразрывноеНазваниеБезЕдиногоПробелаКотороеРаньшеРаспириралоКарточкуЗаКрайЭкрана';
const scheduleItems = [
  // Длинный сериал раньше по времени, но разделителем уходит после обычных.
  item(1, 'Длинный сериал сегодня', at(0, 8), null, 120),
  item(2, LONG_NAME, at(0, 12), 12, 11, [
    { source: 'aniliberty', sourceId: 'a1', dubLabel: 'AniLibria.TV' },
    { source: 'animelib', sourceId: 'a3', dubLabel: 'Студийная' },
  ]),
  item(3, 'Видимый завтра', at(1, 12), 12, 3),
  item(4, 'Завтра второй', at(1, 13), 12, 3),
  item(5, 'Завтра третий', at(1, 14), 12, 3),
  item(6, 'Завтра четвёртый', at(1, 15), 12, 3),
  item(7, 'Видимый через шесть дней', at(6), 12, 12),
  item(8, 'Скрытый вчера', at(-1), 12, 3),
  item(9, 'Скрытый ровно через семь дней', at(7, 0), 12, 3),
  // Дубль того же тайтла позже: на экране одна карточка.
  item(2, LONG_NAME, at(2, 12), 12, 11),
];

const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4174', '--strictPort'], {
  stdio: 'pipe',
});
let browser;
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* ждём */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  browser = await chromium.launch({ executablePath: chromiumExe(), args: ['--mute-audio'] });

  async function openSchedule(items, viewport, { delayMs = 0 } = {}) {
    const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem('anhub.session', JSON.stringify({
        sessionToken: 'e2e-token',
        user: { id: 'e2e-member', username: 'e2e', avatarUrl: null, role: 'member' },
      }));
    });
    await page.route('**/api/**', async (route) => {
      const url = route.request().url();
      if (url.endsWith('/api/catalog/schedule') && delayMs) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
      const body = url.endsWith('/api/catalog/schedule')
        ? { version: 1, builtAt: null, days: [{ day: 1, items }] }
        : url.endsWith('/api/me')
          ? { user: { id: 'e2e-member', username: 'e2e', avatarUrl: null, role: 'member' } }
          : {};
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    });
    await page.route('https://posters.example/**', (route) => route.fulfill({
      contentType: 'image/png',
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
        'base64',
      ),
    }));
    await page.goto(`${BASE}/schedule`, { waitUntil: 'domcontentloaded' });
    return { context, page, errors };
  }

  // Скелетон той же геометрии, пока ответ не пришёл.
  const slow = await openSchedule(scheduleItems, { width: 1280, height: 900 }, { delayMs: 1200 });
  await slow.page.locator('.schedule-skeleton-card').first().waitFor({ timeout: 10000 });
  const skeletonHeights = await slow.page.evaluate(() => [...document
    .querySelectorAll('.schedule-skeleton-card')]
    .map((el) => Math.round(el.getBoundingClientRect().height)));
  check('skeleton cards match card height', skeletonHeights.length > 0
    && skeletonHeights.every((h) => h > 200), skeletonHeights.join(','));
  await slow.page.locator('.schedule-card:not(.schedule-skeleton-card)').first()
    .waitFor({ timeout: 10000 });
  await slow.context.close();

  const { context, page, errors } = await openSchedule(
    scheduleItems, { width: 1280, height: 900 },
  );
  await page.locator('.schedule-card:not(.schedule-skeleton-card)').first().waitFor({ timeout: 10000 });
  const text = await page.locator('body').textContent();
  check('today and tomorrow open, +6 collapsed',
    text.includes('Видимый завтра')
    && await page.locator('#schedule-day-panel-6').evaluate((el) => el.hidden));
  check('outside window hidden', !text.includes('Скрытый'));
  check('duplicate title shown once',
    await page.locator(`.schedule-card .title-card[href="/anime/2"]`).count() === 1);
  check('no dub badges or internal names',
    !/AniLiberty|AniLibria|Студийная/.test(text)
    && await page.locator('.badge-dub').count() === 0);
  check('long-running separator after regular titles',
    text.indexOf('Длинные сериалы') > text.indexOf(LONG_NAME)
    && text.indexOf('Длинный сериал сегодня') > text.indexOf('Длинные сериалы'));
  check('next episode within total', text.includes('Серия 12 из 12'));

  const toggles = page.locator('.schedule-day-toggle');
  check('seven day toggles with date and count', await toggles.count() === 7
    && /Сегодня/.test(await toggles.nth(0).innerText())
    && /сери/.test(await toggles.nth(0).innerText()));
  check('today/tomorrow expanded, rest collapsed',
    await toggles.nth(0).getAttribute('aria-expanded') === 'true'
    && await toggles.nth(1).getAttribute('aria-expanded') === 'true'
    && await toggles.nth(6).getAttribute('aria-expanded') === 'false');
  await toggles.nth(6).click();
  check('+6 opens on click',
    (await page.locator('body').textContent()).includes('Видимый через шесть дней')
    && await toggles.nth(6).getAttribute('aria-expanded') === 'true');
  await toggles.nth(2).click();
  check('empty day is one line',
    (await page.locator('#schedule-day-panel-2').innerText())
      .includes('Новых серий не ожидается.'));

  const heights = await page.evaluate(() => [...document
    .querySelectorAll('.schedule-card')]
    .filter((el) => el.offsetParent !== null)
    .map((el) => Math.round(el.getBoundingClientRect().height)));
  check('all visible cards fixed height', heights.length > 0
    && heights.every((h) => h > 200), heights.join(','));

  const posterAlts = await page.evaluate(() => [...document
    .querySelectorAll('.schedule-card .poster img')]
    .map((img) => ({ alt: img.alt, loading: img.loading })));
  check('posters decorative, first eager then lazy',
    posterAlts.length > 4 && posterAlts.every((p) => p.alt === '')
    && posterAlts.slice(0, 4).every((p) => p.loading === 'eager')
    && posterAlts.slice(4).every((p) => p.loading === 'lazy'),
    JSON.stringify(posterAlts));

  // Полное название подсказкой: hover показывает, Escape прячет, фокус возвращает.
  const longRow = page.locator('.schedule-card .title-card[href="/anime/2"]');
  await longRow.hover();
  await page.waitForTimeout(250);
  const tooltipOpacity = () => page.evaluate(() => {
    const wrap = document.querySelector('.schedule-card .title-card[href="/anime/2"] .title-card-overlay');
    if (!wrap) return null;
    return getComputedStyle(wrap).opacity;
  });
  check('card overlay on hover', await tooltipOpacity() === '1');
  await longRow.focus();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  check('Escape hides overlay', await tooltipOpacity() === '0');
  await page.locator('.schedule-card .title-card[href="/anime/3"]').focus();
  await longRow.focus();
  await page.waitForTimeout(250);
  check('overlay returns on focus', await tooltipOpacity() === '1');

  check('no page errors', errors.length === 0, errors.join('; '));
  await page.screenshot({ path: '/tmp/anhub-schedule-e2e.png', fullPage: true });
  await context.close();

  const mobile = await openSchedule(scheduleItems, { width: 320, height: 700 });
  await mobile.page.locator('.schedule-card:not(.schedule-skeleton-card)').first().waitFor({ timeout: 10000 });
  const overflow = await mobile.page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  check('320px: no horizontal overflow with unbroken title', !overflow);
  await mobile.page.screenshot({ path: '/tmp/anhub-schedule-e2e-320.png', fullPage: true });
  await mobile.context.close();

  const empty = await openSchedule(
    scheduleItems.filter((i) => i.shikimoriId >= 8), { width: 1280, height: 900 },
  );
  await empty.page.getByText('Расписание пока пустое.').waitFor({ timeout: 10000 });
  const emptyText = await empty.page.locator('body').innerText();
  check('empty state when everything is outside the window',
    emptyText.includes('Расписание пока пустое.') && !emptyText.includes('Скрытый'), emptyText.slice(0, 300));
  await empty.context.close();
} finally {
  await browser?.close();
  preview.kill();
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} PASS, screenshots: /tmp/anhub-schedule-e2e.png, /tmp/anhub-schedule-e2e-320.png`);
if (passed !== results.length) process.exit(1);
