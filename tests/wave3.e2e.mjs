// Локальная матрица волны 3: профиль, экономика, мой список, комментарии,
// мобильная навигация. В CI не запускается (правило проекта).
// Запуск: npm run build && node tests/wave3.e2e.mjs
// Скриншоты: WAVE3_SHOTS=/path node tests/wave3.e2e.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4175';
const SHOTS = process.env.WAVE3_SHOTS || '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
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
  throw new Error('Chromium не найден, задайте CHROMIUM_EXE');
}

const LONG = 'ОченьДлинноеИмяБезПробеловКотороеНеДолжноРаспириратьЭкранНиНаОднойШирине';
const user = { id: 'u1', username: 'maro', avatarUrl: null, role: 'member' };
const title = {
  shikimoriId: 52991,
  titles: { ru: 'Фрирен', en: 'Frieren', original: null },
  posterUrl: null, year: 2023, type: 'tv', genres: ['Драма'], rating: 9.31,
  status: 'released', episodes: 28, episodesAired: 28, nextEpisodeAt: null,
  description: 'Описание.', releases: [], voices: [],
};
const shopItems = Array.from({ length: 12 }, (_, i) => ({
  id: `item-${i}`, kind: ['background', 'frame', 'badge', 'card_pack'][i % 4],
  name: i === 0 ? LONG : `Предмет ${i + 1} с достаточно длинным названием`,
  description: 'Описание предмета для проверки геометрии карточки.',
  price: 100 + i * 50, rarity: ['common', 'rare', 'epic', 'legendary'][i % 4],
  owned: i === 1, data: {},
}));

let listEntry = { shikimoriId: 52991, status: 'completed', episodes: 13, score: 10 };
let listPuts = [];
let listDelay = 0;

async function mock(page) {
  await page.addInitScript((u) => {
    localStorage.setItem('anhub.session', JSON.stringify({ sessionToken: 't', user: u }));
  }, user);
  await page.route('**/api/**', async (route) => {
    const url = route.request().url();
    const method = route.request().method();
    const json = (body, status = 200) => route.fulfill({
      status, contentType: 'application/json', body: JSON.stringify(body),
    });
    if (url.endsWith('/api/me')) return json({ user });
    if (url.endsWith('/api/me/profile')) return json({ profile: {
      user: { ...user, displayName: LONG, statusLine: LONG, createdAt: '2025-12-19T00:00:00Z' },
      displayName: LONG, statusLine: LONG,
      privacy: { lists: 'everyone', activity: 'friends', shikimori: 'private', stats: 'everyone' },
      shikimori: null, sync: { state: 'not_linked', lastSyncAt: null, lastError: null },
      friends: [{ id: 'u2', username: 'friend', displayName: 'Друг', avatarUrl: null, role: 'member', friendship: 'friends' }],
      incoming: [], outgoing: [],
      lists: [{ shikimoriId: 52991, status: 'watching', episodes: 5, score: 9 }],
      activity: [],
      stats: { total: 1, byStatus: { watching: 1 }, episodesWatched: 5, meanScore: 9, friendsCount: 1 },
      level: { level: 5, xp: 424, xp_into_level: 24, xp_for_next_level: 100, xp_to_next_level: 76, progress_percent: 24 },
      badges: [], achievements: [],
      achievement_definitions: [
        { code: 'first', title: 'Первый шаг', description: 'Первый вход', xp: 100, awarded_at: '2026-01-01T00:00:00Z', progress: { current: 1, target: 1 } },
      ],
      showcases: [], showcase_slots_total: 0,
      cosmetics: { background: null, frame: null },
    } });
    if (url.endsWith('/api/economy/me')) {
      return json({ balance: 390, earnedTotal: 890, spentTotal: 500, inventoryCount: 1, cardsCount: 0, listingsCount: 0 });
    }
    if (url.includes('/api/economy/profile/')) return json({ background: null, frame: null, badges: [], items: [] });
    if (url.endsWith('/api/economy/shop')) return json({ balance: 390, items: shopItems });
    if (url.endsWith('/api/economy/inventory')) return json({ balance: 390,
      items: [{ instanceId: 'i1', itemId: 'item-1', kind: 'frame', name: LONG, rarity: 'rare', equipped: true, acquiredAt: '2026-12-19T10:00:00Z', data: {}, tradable: true }],
      cards: [{ animeId: 52991, cardNo: 1, name: 'Фрирен', rarity: 'rare', count: 2 }],
      sets: [{ animeId: 52991, owned: 1, total: 3, complete: false }],
    });
    if (url.includes('/api/economy/ledger')) return json({ entries: [
      { id: 'e1', delta: 50, reason: 'watch', createdAt: '2026-12-19T10:00:00Z', balanceAfter: 390 },
    ] });
    if (url.endsWith('/api/economy/market')) return json({ balance: 390, listings: [
      { id: 'm1', sellerId: 'u2', sellerName: 'Друг', itemKey: 'item-0', kind: 'background', name: LONG, rarity: 'epic', price: 700, createdAt: '2026-12-19T10:00:00Z', mine: false, data: {} },
    ] });
    if (url.endsWith('/api/catalog/title/52991')) return json({ version: 2, title });
    if (url.endsWith('/api/catalog/title/52991/characters')) return json({ characters: [] });
    if (url.includes('/community-summary')) {
      return json({ titleId: 52991, reviews: { total: 0, recommended: 0, notRecommended: 0 }, comments: { total: 3 } });
    }
    if (url.includes('/api/social/titles/52991/reviews')) {
      return json({ items: [], summary: { total: 0, recommended: 0, notRecommended: 0 }, myReview: null, nextCursor: null });
    }
    if (url.includes('/api/social/titles/52991/comments')) {
      if (method === 'POST') {
        const body = JSON.parse(route.request().postData() ?? '{}');
        return json({ comment: {
          id: 'c-new', author: { id: 'u1', displayName: 'Maro', avatarUrl: null, role: 'member' },
          body: body.body, spoiler: body.spoiler, replyToId: body.replyToId ?? null,
          replyTo: body.replyToId ? { id: body.replyToId, author: { id: 'u1', displayName: 'Maro', avatarUrl: null }, deleted: false } : null,
          mine: true, createdAt: '2026-12-22T12:00:00Z',
        } });
      }
      // Backend по умолчанию: новые сверху — ответ раньше родителя.
      const mk = (id, body, at, replyToId = null) => ({
        id, author: { id: 'u1', displayName: 'Maro', avatarUrl: null, role: 'member' },
        body, spoiler: false, replyToId,
        replyTo: replyToId ? { id: replyToId, author: { id: 'u1', displayName: 'Maro', avatarUrl: null }, deleted: false } : null,
        mine: true, createdAt: at,
      });
      return json({ items: [
        mk('c3', 'новый корень', '2026-12-22T11:00:00Z'),
        mk('c2', 'самоответ', '2026-12-22T10:05:00Z', 'c1'),
        mk('c1', 'классно', '2026-12-22T10:00:00Z'),
      ], nextCursor: null });
    }
    if (url.endsWith('/api/me/lists/52991')) {
      if (method === 'PUT') {
        const patch = JSON.parse(route.request().postData() ?? '{}');
        listPuts.push(patch);
        if (listDelay) await new Promise((r) => setTimeout(r, listDelay));
        listEntry = { ...listEntry, ...patch };
        return json({ entry: listEntry });
      }
      if (method === 'DELETE') { listEntry = null; return json({ ok: true }); }
      return json({ entry: listEntry });
    }
    if (url.includes('/api/catalog/')) return json({ version: 2, builtAt: null, total: 1, items: [title], part: 0, parts: 1 });
    return json({ ok: true });
  });
}

const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4175', '--strictPort'], { stdio: 'pipe' });
let browser;
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* ждём */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  browser = await chromium.launch({ executablePath: chromiumExe(), args: ['--mute-audio'] });

  async function open(path, { width = 390, height = 844, theme = 'dark', reduced = false } = {}) {
    const context = await browser.newContext({
      viewport: { width, height }, serviceWorkers: 'block',
      reducedMotion: reduced ? 'reduce' : 'no-preference',
      colorScheme: theme,
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript((t) => localStorage.setItem('anhub-theme', t), theme);
    await mock(page);
    await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(700);
    return { context, page, errors };
  }

  const overflow = (page) => page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
    smallTargets: [...document.querySelectorAll('a,button,input,select,[role="tab"]')]
      .filter((el) => el.offsetParent !== null || el.getClientRects().length)
      .map((el) => ({ t: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30),
        h: Math.round(el.getBoundingClientRect().height), w: Math.round(el.getBoundingClientRect().width) }))
      .filter((x) => x.h > 0 && x.h < 44),
  }));

  // Матрица: маршруты x ширины x темы — нет горизонтального скролла.
  for (const path of ['/profile', '/shop', '/inventory', '/market']) {
    for (const width of [320, 390, 768, 1280, 1920]) {
      for (const theme of ['dark', 'light']) {
        const { context, page, errors } = await open(path, { width, theme });
        const o = await overflow(page);
        check(`${path} ${width} ${theme} no h-overflow`, o.scrollW <= o.innerW + 1,
          `${o.scrollW}/${o.innerW} small=${JSON.stringify(o.smallTargets.slice(0, 4))} err=${errors[0] ?? ''}`);
        if (SHOTS && [320, 390, 1280].includes(width)) {
          await page.screenshot({ path: join(SHOTS, `${path.slice(1)}-${width}-${theme}.png`) });
        }
        await context.close();
      }
    }
  }

  // Мобильная навигация: drawer не дублирует нижнюю панель.
  {
    const { context, page } = await open('/profile', { width: 390 });
    await page.getByTestId('nav-drawer-trigger').click();
    await page.waitForTimeout(400);
    const drawerLinks = await page.evaluate(() => [...document.querySelectorAll('.drawer-nav a')]
      .map((a) => a.getAttribute('href')));
    const bottomLinks = await page.evaluate(() => [...document.querySelectorAll('.mobile-nav a')]
      .map((a) => a.getAttribute('href')));
    const dup = drawerLinks.filter((h) => bottomLinks.includes(h));
    check('drawer does not duplicate bottom nav', dup.length === 0,
      `drawer=${drawerLinks.join(',')} dup=${dup.join(',')}`);
    check('drawer keeps secondary sections',
      ['/members', '/shop', '/inventory', '/market', '/about', '/changelog']
        .every((h) => drawerLinks.includes(h)), drawerLinks.join(','));
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'drawer-390-dark.png') });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    check('drawer Esc returns focus', await page.evaluate(
      () => document.activeElement?.getAttribute('data-testid') === 'nav-drawer-trigger'));
    await context.close();
  }

  // Мой список: сохранение не блокирует контролы, нет дубля оценки.
  {
    listEntry = { shikimoriId: 52991, status: 'completed', episodes: 13, score: 10 };
    listPuts = []; listDelay = 900;
    const { context, page } = await open('/anime/52991', { width: 1280, height: 900 });
    await page.getByTestId('list-control').waitFor({ timeout: 10000 });
    await page.waitForTimeout(500);
    const plus = page.getByLabel('Увеличить прогресс на одну серию');
    // 13 из 28: три быстрых нажатия во время медленного сохранения.
    await plus.click(); await plus.click(); await plus.click();
    const during = await page.evaluate(() => ({
      input: document.querySelector('#list-episodes')?.value,
      inputDisabled: document.querySelector('#list-episodes')?.disabled,
      removeText: document.querySelector('.list-control-remove')?.textContent?.trim(),
      notice: document.querySelector('.list-control-notice')?.textContent ?? '',
    }));
    check('list stepper optimistic during save', during.input === '16', JSON.stringify(during));
    check('list controls not blocked during save', during.inputDisabled === false, JSON.stringify(during));
    check('remove button label stable during save', during.removeText === 'Удалить из списка', during.removeText);
    await page.waitForFunction(() => document.querySelector('.list-control-notice')?.textContent?.includes('Сохранено'), null, { timeout: 10000 });
    check('list saves coalesced', listPuts.length <= 2 && listEntry.episodes === 16,
      `puts=${JSON.stringify(listPuts)} entry=${JSON.stringify(listEntry)}`);
    const bodyText = await page.getByTestId('list-control').innerText();
    check('no duplicate score line', !bodyText.includes('Оценка: 10/10'), bodyText.replace(/\n/g, ' | '));
    if (SHOTS) await page.getByTestId('list-control').screenshot({ path: join(SHOTS, 'list-1280-dark.png') });
    await context.close();
    listDelay = 0;
  }

  // Комментарии: родитель выше ответа, новый корень сверху.
  {
    const { context, page } = await open('/anime/52991', { width: 390 });
    await page.getByTestId('title-comments').waitFor({ timeout: 10000 });
    await page.waitForTimeout(500);
    const order = await page.evaluate(() => [...document.querySelectorAll('[data-testid="comment-row"]')]
      .map((el) => el.getAttribute('data-message-id')));
    check('comment parent above reply, roots new first',
      JSON.stringify(order) === JSON.stringify(['c3', 'c1', 'c2']), order.join(','));
    if (SHOTS) await page.getByTestId('title-comments').screenshot({ path: join(SHOTS, 'comments-390-dark.png') });
    await context.close();
  }

  // Reduced motion: переходы почти нулевые на контуре.
  {
    const { context, page } = await open('/shop', { width: 390, reduced: true });
    const dur = await page.evaluate(() => {
      const el = document.querySelector('.economy-filter-btn');
      return el ? getComputedStyle(el).transitionDuration : 'none';
    });
    check('reduced motion kills transitions', dur.split(',').every((d) => parseFloat(d) < 0.001), dur);
    await context.close();
  }

  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  if (failed) process.exitCode = 1;
} finally {
  await browser?.close();
  preview.kill();
}
