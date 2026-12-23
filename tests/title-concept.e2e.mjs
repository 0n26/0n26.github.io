// Страница тайтла и nav bar по концепту владельца: локальный e2e,
// в GitHub Actions UI-тесты не запускаются. Запуск: npm run build &&
// SHOT_SUFFIX=after node tests/title-concept.e2e.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { readdirSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4177';
const suffix = process.env.SHOT_SUFFIX || 'after';
const shots = join(process.env.HOME, 'workspace/title-concept-shots');
mkdirSync(shots, { recursive: true });
function exe() {
  const root = join(process.env.HOME, '.cache/ms-playwright');
  for (const d of readdirSync(root).filter((x) => x.startsWith('chromium-')).sort().reverse()) {
    const e = join(root, d, 'chrome-linux64/chrome');
    if (existsSync(e)) return e;
  }
  throw new Error('no chromium');
}
const user = { id: 'u1', username: 'Demo', displayName: 'Demo', avatarUrl: null, role: 'member' };
const art = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450">'
  + '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">'
  + '<stop offset="0" stop-color="#2b2350"/><stop offset="1" stop-color="#101014"/></linearGradient></defs>'
  + '<rect width="800" height="450" fill="url(#g)"/>'
  + '<circle cx="620" cy="110" r="70" fill="#9a8cff" opacity=".55"/>'
  + '<rect y="330" width="800" height="120" fill="#17171d"/></svg>');
const title = {
  shikimoriId: 1,
  titles: { ru: 'Я встречаюсь с тёмным призывателем', en: 'Dark Summoner to Dekiteiru', original: null },
  posterUrl: art, year: 2026, type: 'ona', genres: ['Комедия', 'Фэнтези'],
  rating: 6.83, status: 'ongoing', episodes: 12, episodesAired: 8, nextEpisodeAt: null,
  description: 'Тёмная призывательница и священник оказываются в одном отряде, хотя кажутся полными противоположностями.',
  releases: [], screenshots: [art],
  voices: [{ id: 'v1', name: 'AniLibria', studio: 'AniLibria', trackType: 'dub', episodeCount: 12 }],
};
async function mock(ctx) {
  await ctx.route('https://cdn.example/**', async (route) => {
    await new Promise((r) => setTimeout(r, 30000));
    await route.abort().catch(() => {});
  });
  await ctx.route('https://anhub-gateway.0n26.workers.dev/**', async (route) => {
    const url = new URL(route.request().url());
    const cors = {
      'access-control-allow-origin': BASE,
      'access-control-allow-headers': 'authorization, content-type, if-none-match',
      'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'access-control-expose-headers': 'etag',
    };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const json = (b, s = 200) => route.fulfill({ status: s, contentType: 'application/json', headers: cors, body: JSON.stringify(b) });
    const p = url.pathname;
    if (p === '/api/me') return json({ user });
    if (p === '/api/economy/me') return json({ balance: 395, earnedTotal: 395, spentTotal: 0, inventoryCount: 0, cardsCount: 0, listingsCount: 0 });
    if (p === '/api/catalog/title/1') return json({ version: 1, title });
    if (p.endsWith('/episodes')) return json({ episodes: Array.from({ length: 12 }, (_, i) => ({ number: i + 1, title: null })) });
    if (p.endsWith('/stream')) return json({ streams: [{ url: 'https://cdn.example/ep-8.mp4', type: 'mp4', quality: 720, label: '720p' }] });
    if (p.endsWith('/characters')) return json({ status: 'empty', characters: [] });
    if (p === '/api/me/lists/1') return json({ entry: { shikimoriId: 1, status: 'watching', episodes: 8, score: 10, createdAt: null, updatedAt: null } });
    if (p.endsWith('/community-summary')) return json({ titleId: 1, reviews: { total: 0, recommended: 0, notRecommended: 0 }, comments: { total: 0 } });
    if (p.endsWith('/reviews') || p.endsWith('/comments')) return json({ items: [], nextCursor: null, total: 0 });
    return json({ ok: true, user, items: [], total: 0 });
  });
}
const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4177', '--strictPort'], {
  cwd: join(process.env.HOME, 'workspace/0n26.github.io'), stdio: 'pipe',
});
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* ждём preview */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  const browser = await chromium.launch({ executablePath: exe(), args: ['--mute-audio'] });
  for (const [name, w, h] of [['1920', 1920, 1080], ['mobile', 390, 844]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: 'dark' });
    await mock(ctx);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.addInitScript((u) => {
      localStorage.setItem('anhub.session', JSON.stringify({ sessionToken: 't', user: u }));
      if (!localStorage.getItem('anhub-theme')) localStorage.setItem('anhub-theme', 'dark');
      localStorage.setItem('anhub.watch.1', JSON.stringify({
        shikimoriId: 1, voiceId: 'v1', episode: 8, seconds: 118, duration: 722,
        title: 'Тайтл', posterUrl: null, updatedAt: Date.now(), episodeSeconds: { 8: 118 },
      }));
    }, user);
    await page.goto(`${BASE}/anime/1`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => document.body.innerText.includes('Отзывы (0)'),
      null, { timeout: 8000 },
    ).catch(() => {});
    await page.waitForTimeout(600);
    const m = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
      nav: [...document.querySelectorAll('.main-nav a, .main-nav button')].map((e) => e.textContent.trim()),
      heading: document.querySelector('h1')?.textContent,
      tabs: [...document.querySelectorAll('[role="tab"]')].map((e) => e.textContent.trim()),
    }));
    console.log(name, JSON.stringify(m), 'errors', errors);
    if (m.overflow) throw new Error(`${name}: horizontal overflow`);
    if (process.env.ASSERT === '1') {
      const text = await page.evaluate(() => document.body.innerText);
      const needles = name === 'mobile'
        ? ['Смотреть онлайн', 'Продолжить серию 8', 'Смотрю · 8/12', 'Об аниме', 'Мой список']
        : ['Сообщество', 'Экономика', '395', 'Тема', 'Demo', 'Смотреть онлайн', 'Продолжить серию 8', 'Смотрю · 8/12', 'Об аниме', 'Мой список'];
      for (const needle of needles) {
        if (!text.includes(needle)) throw new Error(`${name}: нет «${needle}»`);
      }
      if (w > 820 && m.tabs.length < 4) throw new Error(`${name}: вкладок ${m.tabs.length}`);
    }
    await page.screenshot({ path: join(shots, `title-${name}-${suffix}.png`) });
    await page.screenshot({ path: join(shots, `title-${name}-${suffix}-full.png`), fullPage: true });
    if (name === '1920') {
      await page.getByTestId('nav-community-trigger').click();
      await page.waitForTimeout(400);
      const menuText = await page.evaluate(() => document.body.innerText);
      for (const item of ['Участники', 'Лента', 'Профиль']) {
        if (!menuText.includes(item)) throw new Error(`меню Сообщество: нет «${item}»`);
      }
      await page.screenshot({ path: join(shots, 'nav-community-menu.png') });
      await page.keyboard.press('Escape');
      await page.evaluate(() => localStorage.setItem('anhub-theme', 'light'));
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(1500);
      await page.screenshot({ path: join(shots, 'title-1920-light.png') });
    }
    await ctx.close();
  }
  await browser.close();
  console.log('OK', suffix);
} finally {
  preview.kill();
}
