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
const item = (shikimoriId, name, nextEpisodeAt, episodes, episodesAired, releases) => ({
  shikimoriId,
  titles: { ru: name, en: null, original: null },
  posterUrl: null,
  nextEpisodeAt,
  episodes,
  episodesAired,
  releases,
});
const scheduleItems = [
  item(1, 'Видимый сегодня', at(0), 12, 11, [
    { source: 'aniliberty', sourceId: 'a1', dubLabel: 'AniLibria.TV' },
    { source: 'animevost', sourceId: 'a2', dubLabel: 'Kodik' },
    { source: 'animelib', sourceId: 'a3', dubLabel: 'Студийная' },
    { source: 'yummy', sourceId: 'a4', dubLabel: 'Любительская' },
    { source: 'yummy', sourceId: 'a5', dubLabel: 'Третья озвучка' },
  ]),
  item(2, 'Видимый через шесть дней', at(6), 12, 12, [
    { source: 'animevost', sourceId: 'b1', dubLabel: 'AnimeVost.TV' },
    { source: 'animelib', sourceId: 'b2', dubLabel: 'CDNVideoHub' },
    { source: 'yummy', sourceId: 'b3', dubLabel: 'AniDUB' },
    { source: 'yummy', sourceId: 'b4', dubLabel: 'LostFilm.TV' },
  ]),
  item(3, 'Скрытый вчера', at(-1), 12, 3, []),
  item(4, 'Скрытый ровно через семь дней', at(7, 0), 12, 3, []),
  item(5, 'Скрытый через две недели', at(14), 12, 3, []),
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

  async function openSchedule(items, viewport) {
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
      const body = url.endsWith('/api/catalog/schedule')
        ? { version: 1, builtAt: null, days: [{ day: 1, items }] }
        : url.endsWith('/api/me')
          ? { user: { id: 'e2e-member', username: 'e2e', avatarUrl: null, role: 'member' } }
          : {};
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    });
    await page.goto(`${BASE}/schedule`, { waitUntil: 'networkidle' });
    return { context, page, errors };
  }

  const { context, page, errors } = await openSchedule(
    scheduleItems, { width: 1280, height: 900 },
  );
  await page.locator('.schedule-row').first().waitFor({ timeout: 10000 });
  const text = await page.locator('body').innerText();
  check('visible: today and +6 days', text.includes('Видимый сегодня')
    && text.includes('Видимый через шесть дней'));
  check('hidden: yesterday, +7 boundary, +14', !text.includes('Скрытый'));
  check('no internal names or variants',
    !/AniLiberty|AniLibria|AnimeVost|AnimeLIB|AnimeGO|YummyAnime|Kodik|CDNVideoHub/.test(text));
  check('dubs instead of sources, max two like catalog',
    text.includes('Студийная') && text.includes('Любительская')
    && !text.includes('Третья озвучка'));
  check('ordinary studios stay visible, including .TV',
    text.includes('AniDUB') && text.includes('LostFilm.TV'));
  check('next episode within total', text.includes('Серия 12 из 12'));
  check('next episode never above total', !text.includes('Серия 13')
    && text.includes('Следующая серия'));
  check('no page errors', errors.length === 0, errors.join('; '));
  await page.screenshot({ path: '/tmp/anhub-schedule-e2e.png', fullPage: true });
  await context.close();

  const mobile = await openSchedule(scheduleItems, { width: 390, height: 844 });
  await mobile.page.locator('.schedule-row').first().waitFor({ timeout: 10000 });
  const overflow = await mobile.page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  check('mobile: no horizontal overflow', !overflow);
  await mobile.context.close();

  const empty = await openSchedule(
    scheduleItems.filter((i) => i.shikimoriId >= 3), { width: 1280, height: 900 },
  );
  await empty.page.locator('.empty-state').first().waitFor({ timeout: 10000 });
  const emptyText = await empty.page.locator('body').innerText();
  check('empty state when everything is outside the window',
    emptyText.includes('Расписание пока пустое.') && !emptyText.includes('Скрытый'));
  await empty.context.close();
} finally {
  await browser?.close();
  preview.kill();
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} PASS, screenshot: /tmp/anhub-schedule-e2e.png`);
if (passed !== results.length) process.exit(1);
