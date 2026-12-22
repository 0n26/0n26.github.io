// Локальная проверка модели озвучек: карточки, расписание, профиль и
// тайтл на desktop/mobile. В CI не запускается.
// Запуск: npm run build && VOICES_SHOTS=~/workspace/0n26-rewrite/voice-test-shots node tests/voices.e2e.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4177';
const SHOTS = process.env.VOICES_SHOTS || '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` ${detail}` : ''}`);
};

function chromiumExe() {
  if (process.env.CHROMIUM_EXE) return process.env.CHROMIUM_EXE;
  const root = join(process.env.HOME, '.cache/ms-playwright');
  for (const dir of readdirSync(root).filter((d) => d.startsWith('chromium-')).sort().reverse()) {
    const exe = join(root, dir, 'chrome-linux64/chrome');
    if (existsSync(exe)) return exe;
  }
  throw new Error('Chromium не найден, задайте CHROMIUM_EXE');
}

const voices = [
  { id: 'aniliberty', name: 'AniLibria', studio: 'AniLibria', trackType: 'dub', episodeCount: 28 },
  { id: 'animevost', name: 'AnimeVost', studio: 'AnimeVost', trackType: 'dub', episodeCount: 28 },
  { id: 'anidub', name: 'AniDUB', studio: 'AniDUB', trackType: 'dub', episodeCount: 12 },
];
const title = {
  shikimoriId: 52991,
  titles: { ru: 'Фрирен', en: 'Frieren', original: null },
  posterUrl: null, year: 2023, type: 'tv', genres: ['Драма'], rating: 9.31,
  status: 'released', episodes: 28, episodesAired: 28,
  nextEpisodeAt: new Date(Date.now() + 3600_000).toISOString(),
  description: 'Описание.',
  releases: [
    { source: 'aniliberty', sourceId: 'a', dubLabel: 'AniLiberty', episodesTotal: 28, posterUrl: null, year: 2023, type: 'tv', updatedAt: null, scheduleDay: null },
    { source: 'animevost', sourceId: 'b', dubLabel: 'AnimeVost', episodesTotal: 28, posterUrl: null, year: 2023, type: 'tv', updatedAt: null, scheduleDay: null },
    { source: 'animelib', sourceId: 'c', dubLabel: 'AnimeLIB', episodesTotal: 28, posterUrl: null, year: 2023, type: 'tv', updatedAt: null, scheduleDay: null },
    { source: 'yummy', sourceId: 'd', dubLabel: 'AniDUB (Kodik)', episodesTotal: 12, posterUrl: null, year: 2023, type: 'tv', updatedAt: null, scheduleDay: null },
  ],
  voices,
};

async function mock(page) {
  const user = { id: 'u1', username: 'member', avatarUrl: null, role: 'member' };
  await page.addInitScript((u) => {
    localStorage.setItem('anhub.session', JSON.stringify({ sessionToken: 't', user: u }));
    localStorage.setItem('anhub-theme', 'dark');
  }, user);
  await page.route('https://anhub-gateway.0n26.workers.dev/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const json = (body, status = 200) => route.fulfill({
      status, contentType: 'application/json',
      headers: { 'access-control-allow-origin': BASE },
      body: JSON.stringify(body),
    });
    if (path === '/api/client/policy/check') {
      return json({
        generatedAt: '2026-12-22T12:00:00Z', mirror: 'unknown', identity: null,
        policy: { channel: 'stable', minimumVersion: null, minimumApiContract: 1, forbiddenBuildIds: [], forceUpdate: false, message: null, updatedAt: null, updatedBy: null },
        decision: { compatible: true, forceUpdate: false, reason: 'compatible', criticality: null, message: null },
      });
    }
    if (path === '/api/me') return json({ user });
    if (path === '/api/me/profile') {
      return json({ profile: {
        user: { ...user, displayName: 'Участник', statusLine: null, createdAt: '2025-12-19T00:00:00Z' },
        displayName: 'Участник', statusLine: null,
        privacy: { lists: 'everyone', activity: 'friends', shikimori: 'private', stats: 'everyone' },
        shikimori: null, sync: { state: 'not_linked', lastSyncAt: null, lastError: null },
        friends: [], incoming: [], outgoing: [], lists: [], activity: [],
        stats: { total: 0, byStatus: {}, episodesWatched: 0, meanScore: null, friendsCount: 0 },
        level: { level: 1, xp: 0, xp_into_level: 0, xp_for_next_level: 100, xp_to_next_level: 100, progress_percent: 0 },
        badges: [], achievements: [], achievement_definitions: [],
        showcases: [], showcase_slots_total: 0,
        cosmetics: { background: null, frame: null },
      } });
    }
    if (path === '/api/economy/me') return json({ balance: 10, earnedTotal: 10, spentTotal: 0, inventoryCount: 0, cardsCount: 0, listingsCount: 0 });
    if (path === '/api/catalog/version') return json({ version: 2, builtAt: null, total: 1, degraded: [] });
    if (path === '/api/catalog/snapshot' || path === '/api/catalog/index' || path === '/api/catalog/search') {
      return json({ version: 2, builtAt: null, total: 1, degraded: [], part: 0, parts: 1, limit: 60, offset: 0, items: [title] });
    }
    if (path === '/api/catalog/schedule') {
      return json({ version: 2, builtAt: null, days: [{ day: 1, items: [{
        shikimoriId: 52991, titles: title.titles, posterUrl: null,
        nextEpisodeAt: title.nextEpisodeAt, episodes: 28, episodesAired: 27,
        dubLabels: voices.map((v) => v.name), voices,
      }] }] });
    }
    if (path === '/api/catalog/title/52991') return json({ title, voices });
    if (path.includes('/episodes')) {
      return json({ episodes: Array.from({ length: 28 }, (_, i) => ({ number: i + 1, title: null })) });
    }
    if (path.includes('/stream')) return json({ streams: [] });
    if (path.includes('/characters')) return json({ status: 'empty', retryable: false, characters: [] });
    return json({ ok: true });
  });
}

const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4177', '--strictPort'], { stdio: 'pipe' });
let browser;
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* ждём preview */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  browser = await chromium.launch({ executablePath: chromiumExe(), args: ['--mute-audio'] });

  async function open(path, width) {
    const context = await browser.newContext({
      viewport: { width, height: width < 600 ? 844 : 900 },
      serviceWorkers: 'block', colorScheme: 'dark',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await mock(page);
    await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    return { context, page, errors };
  }
  const text = (page) => page.evaluate(() => document.body.innerText);
  const noInternal = (t) => !/AniLiberty|AnimeLIB|YummyAnime|Kodik|Sibnet|CDNVideoHub/.test(t);
  async function shot(page, name) {
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
  }

  for (const width of [390, 1280]) {
    const { context, page, errors } = await open('/', width);
    const t = await text(page);
    check(`catalog ${width} studio badge and +N`, /AniLibria/.test(t) && /\+2/.test(t), t.slice(0, 200).replaceAll('\n', ' | '));
    check(`catalog ${width} no internal names`, noInternal(t) && errors.length === 0, errors[0] ?? '');
    await shot(page, `catalog-${width}-dark`);
    await context.close();
  }
  for (const width of [390, 1280]) {
    const { context, page, errors } = await open('/schedule', width);
    const t = await text(page);
    check(`schedule ${width} studio and +N`, /AniLibria \+2/.test(t), t.slice(0, 300).replaceAll('\n', ' | '));
    check(`schedule ${width} no internal names`, noInternal(t) && errors.length === 0, errors[0] ?? '');
    await shot(page, `schedule-${width}-dark`);
    await context.close();
  }
  for (const width of [390, 1280]) {
    const { context, page, errors } = await open('/profile', width);
    const tab = page.getByRole('tab', { name: 'Настройки' });
    if (await tab.count()) { await tab.first().click(); await page.waitForTimeout(500); }
    const t = await text(page);
    check(`profile ${width} preferred voice setting`, /Предпочтительная озвучка/.test(t) && /Автоматически/.test(t));
    const select = page.locator('select').filter({ hasText: 'Автоматически' }).first();
    await select.selectOption('animevost');
    await page.waitForTimeout(300);
    const saved = await page.evaluate(() => localStorage.getItem('anhub.settings'));
    check(`profile ${width} preferred voice saved`, /animevost/.test(saved ?? ''), saved ?? '');
    check(`profile ${width} no errors`, errors.length === 0, errors[0] ?? '');
    await shot(page, `profile-${width}-dark`);
    await context.close();
  }
  for (const width of [390, 1280]) {
    const { context, page, errors } = await open('/anime/52991', width);
    const t = await text(page);
    check(`title ${width} voices by studio`, /AniLibria/.test(t), t.slice(0, 300).replaceAll('\n', ' | '));
    check(`title ${width} no internal names`, noInternal(t), '');
    await shot(page, `title-${width}-dark`);
    await context.close();
  }
} finally {
  await browser?.close();
  preview.kill();
}
const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
