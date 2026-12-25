// Локальный e2e скрытого каталога 18+ в админке каталога (0N2-907):
// счётчики и правило, список скрытых по умолчанию, поиск обычного тайтла
// для ручного скрытия, override-действия с честным applied, ошибка с
// повтором, роли и мобильная ширина без overflow. API замокан по контракту
// GET/POST /api/admin/catalog/hidden. В CI не запускается: UI e2e только
// локально по правилам проекта. Перед запуском нужна production-сборка.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4179';
const SHOTS = process.env.HIDDEN_E2E_SHOTS || '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` ${detail}` : ''}`);
};
function chromiumExe() {
  const root = join(process.env.HOME, '.cache/ms-playwright');
  for (const dir of readdirSync(root).filter((d) => d.startsWith('chromium-')).sort().reverse()) {
    const exe = join(root, dir, 'chrome-linux64/chrome');
    if (existsSync(exe)) return exe;
  }
  throw new Error('Chromium не найден');
}

const catalogCore = {
  snapshot: {
    present: true, version: 227, builtAt: '2026-12-25T02:00:00Z',
    ageSeconds: 60, titles: 24528, releases: 39526, titlesWithoutReleases: 0,
    sources: [], degraded: [], stats: null, byStatus: [], byType: [],
    phase: null, shards: [],
  },
  completeness: null,
  voices: { distinct: 306, releasesWithVoice: 1000, top: [], registry: null },
  matching: {
    queue: { total: 0, pending: 0, resolved: 0, rejected: 0, bySource: [] },
    links: { total: 0, auto: 0, manual: 0, distinctTitles: 0, avgConfidence: null, bySource: [] },
    quality: null,
  },
  sources: [],
};
const storage = {
  generatedAt: '2026-12-25T02:00:00Z',
  kv: { keys: 1, truncated: false, knownBytes: 1, unknownSizeKeys: 0, groups: [], snapshotKeys: [], limits: {} },
  d1: { sizeBytes: 1, rows: {}, limits: {} },
  r2: { enabled: false, note: 'R2 не подключён.', limits: {} },
  workers: { available: false, note: 'нет данных', limits: {} },
  cloudflare: { available: false, reason: 'test', gaps: [] },
  gaps: [],
};

function makeTitles() {
  const titles = [];
  for (let i = 0; i < 25; i += 1) {
    titles.push({
      shikimoriId: 100 + i,
      titles: { ru: `Скрытый по жанру ${i + 1}`, en: null, original: null },
      posterUrl: null, year: 2020, type: 'ova', genres: ['Хентай'],
      rating: 7.1, ageRating: 'rx', hidden: true, reason: 'genre', override: null,
      ruleHidden: true,
    });
  }
  titles.push({
    shikimoriId: 200, titles: { ru: 'Обычный тайтл для скрытия', en: null, original: null },
    posterUrl: null, year: 2024, type: 'tv', genres: ['Драма'],
    rating: 8.4, ageRating: 'pg_13', hidden: false, reason: null, override: null,
    ruleHidden: false,
  });
  titles.push({
    shikimoriId: 201, titles: { ru: 'Показанный вручную', en: null, original: null },
    posterUrl: null, year: 2021, type: 'movie', genres: ['Хентай'],
    rating: null, ageRating: 'rx', hidden: false, reason: 'manual_show', override: 'show',
    ruleHidden: true,
  });
  titles.push({
    shikimoriId: 202, titles: { ru: 'Скрытый вручную обычный', en: null, original: null },
    posterUrl: null, year: 2022, type: 'tv', genres: ['Комедия'],
    rating: 6.9, ageRating: 'r', hidden: true, reason: 'manual_hide', override: 'hide',
    ruleHidden: false,
  });
  return titles;
}

async function mock(page, role, state) {
  const user = { id: 'u1', username: role, avatarUrl: null, role };
  await page.addInitScript((u) => {
    localStorage.setItem('anhub.session', JSON.stringify({ sessionToken: 't', user: u }));
  }, user);
  await page.route('https://anhub-gateway.0n26.workers.dev/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const json = (body, status = 200) => route.fulfill({
      status, contentType: 'application/json',
      headers: { 'access-control-allow-origin': BASE }, body: JSON.stringify(body),
    });
    const forbidden = () => json({ error: { code: 'forbidden', message: 'x' } }, 403);
    if (path === '/api/me') return json({ user });
    if (path === '/api/client/policy/check') return json({ ok: true });
    if (path === '/api/admin/badges') return json({
      matchingPending: 0, reportsOpen: 0, catalogDegraded: 0,
      systemErrors: role === 'developer' ? 0 : null, unavailableBlocks: [],
    });
    if (path === '/api/admin/catalog/hidden') {
      state.hiddenCalls += 1;
      if (!['developer', 'admin'].includes(role)) return forbidden();
      if (state.failHiddenOnce) {
        state.failHiddenOnce = false;
        return json({ error: { code: 'source_error', message: 'down' } }, 502);
      }
      const q = (url.searchParams.get('q') || '').toLowerCase();
      const filter = url.searchParams.get('filter') || 'hidden';
      const pageNum = Number(url.searchParams.get('page') || 1);
      const pageSize = Number(url.searchParams.get('pageSize') || 20);
      state.lastQuery = { q, filter, page: pageNum, pageSize };
      let rows = state.titles.filter((t) => !q
        || (t.titles.ru || '').toLowerCase().includes(q));
      if (filter === 'hidden') rows = rows.filter((t) => t.hidden);
      if (filter === 'shown') rows = rows.filter((t) => !t.hidden);
      if (filter === 'rule') rows = rows.filter((t) => t.reason === 'genre' || t.reason === 'age_rating');
      if (filter === 'manual') rows = rows.filter((t) => t.override !== null);
      const counters = {
        totalTitles: 24528,
        hidden: state.titles.filter((t) => t.hidden).length,
        byGenre: state.titles.filter((t) => t.reason === 'genre').length,
        byAgeRating: 12,
        manualHide: state.titles.filter((t) => t.override === 'hide').length,
        manualShow: state.titles.filter((t) => t.override === 'show').length,
      };
      const items = rows.slice((pageNum - 1) * pageSize, pageNum * pageSize)
        .map(({ ruleHidden, ...rest }) => rest);
      return json({
        items, total: rows.length, page: pageNum, pageSize, counters,
        rule: { genres: ['Хентай', 'Hentai'], ageRatings: ['rx'] },
      });
    }
    const actionMatch = path.match(/^\/api\/admin\/catalog\/hidden\/(\d+)$/);
    if (actionMatch && route.request().method() === 'POST') {
      if (!['developer', 'admin'].includes(role)) return forbidden();
      const id = Number(actionMatch[1]);
      const body = JSON.parse(route.request().postData() || '{}');
      const title = state.titles.find((t) => t.shikimoriId === id);
      if (!title) return json({ error: { code: 'not_found', message: 'x' } }, 404);
      title.override = body.override;
      if (body.override === 'hide') { title.hidden = true; title.reason = 'manual_hide'; }
      if (body.override === 'show') { title.hidden = false; title.reason = 'manual_show'; }
      if (body.override === null) {
        title.hidden = title.ruleHidden;
        title.reason = title.ruleHidden ? 'genre' : null;
      }
      state.actions.push({ id, override: body.override });
      return json({
        ok: true, shikimoriId: id, override: body.override, hidden: title.hidden,
        applied: body.override === 'hide' ? 'next_rebuild' : 'immediate',
      });
    }
    if (path === '/api/admin/catalog/voices') {
      if (!['developer', 'admin'].includes(role)) return forbidden();
      return json({
        generatedAt: '2026-12-25T02:00:00Z', summary: null, items: [], total: 0,
        limit: 50, offset: 0, page: 1, totalPages: 1,
        ambiguousItems: [], ambiguousTotal: 0, ambiguousLimit: 50, ambiguousOffset: 0,
      });
    }
    if (path === '/api/admin/catalog') {
      if (!['developer', 'admin'].includes(role)) return forbidden();
      return json({
        generatedAt: '2026-12-25T02:00:00Z', viewerRole: role,
        catalog: catalogCore, unavailableBlocks: [], gaps: [],
      });
    }
    if (path === '/api/admin/storage') {
      if (!['developer', 'admin'].includes(role)) return forbidden();
      return json(storage);
    }
    return json({ ok: true });
  });
}

const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4179', '--strictPort'], { stdio: 'pipe' });
let browser;
try {
  for (let i = 0; i < 60; i += 1) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* ждём preview */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  browser = await chromium.launch({ executablePath: chromiumExe(), args: ['--mute-audio'] });

  async function open(role, width = 1280, statePatch = {}) {
    const context = await browser.newContext({
      viewport: { width, height: 1000 }, serviceWorkers: 'block',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const state = {
      titles: makeTitles(), hiddenCalls: 0, actions: [], lastQuery: null,
      failHiddenOnce: false, ...statePatch,
    };
    await mock(page, role, state);
    await page.goto(`${BASE}/admin/catalog`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    return { context, page, errors, state };
  }

  // Developer desktop: раздел, счётчики, правило, список скрытых, пагинация.
  {
    const { context, page, errors, state } = await open('developer');
    const block = page.getByTestId('admin-hidden-catalog');
    check('developer видит раздел скрытого каталога', await block.count() === 1);
    const text = (await block.innerText()).replace(/[\u00a0\u202f]/g, ' ');
    check('счётчики и правило текстом',
      text.includes('Всего тайтлов') && text.includes('24 528')
      && text.includes('По жанру') && text.includes('По рейтингу Rx')
      && text.includes('Скрыто вручную') && text.includes('Показано вручную')
      && text.includes('жанр Хентай / Hentai')
      && text.includes('возрастной рейтинг Rx'));
    check('по умолчанию фильтр hidden, страница 1 из 2 (26 скрытых)',
      state.lastQuery?.filter === 'hidden' && text.includes('Показано 1–20 из 26')
      && text.includes('Страница 1 из 2'));
    check('строка: название, год/тип, жанры, рейтинг, причина',
      text.includes('Скрытый по жанру 1') && text.includes('2020')
      && text.includes('Хентай') && text.includes('рейтинг Rx')
      && text.includes('Скрыто по жанру'));
    if (SHOTS) {
      await block.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 76));
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(SHOTS, 'hidden-catalog-desktop.png') });
    }
    await page.getByTestId('admin-hidden-next').click();
    await page.waitForTimeout(700);
    const text2 = await block.innerText();
    check('пагинация: вторая страница 21–26, дальше нельзя',
      text2.includes('Показано 21–26 из 26')
      && await page.getByTestId('admin-hidden-next').isDisabled());
    await page.getByTestId('admin-hidden-prev').click();
    await page.waitForTimeout(700);

    // Поиск находит обычный тайтл и переключает фильтр на все.
    await page.getByTestId('admin-hidden-search').fill('Обычный тайтл');
    await page.waitForTimeout(900);
    const text3 = await block.innerText();
    check('поиск находит обычный тайтл, фильтр стал «все»',
      text3.includes('Обычный тайтл для скрытия')
      && await page.getByTestId('admin-hidden-filter').inputValue() === 'all'
      && state.lastQuery?.filter === 'all');
    // Ручное скрытие: тост честно говорит про следующую пересборку.
    await page.getByTestId('admin-hidden-hide-200').click();
    await page.waitForTimeout(900);
    const notice = await page.getByTestId('admin-hidden-notice').innerText();
    const text4 = await block.innerText();
    check('действие «Скрыть»: POST override=hide и тост про пересборку',
      state.actions.some((a) => a.id === 200 && a.override === 'hide')
      && notice.includes('при следующей пересборке каталога')
      && text4.includes('Скрыто вручную'));
    check('счётчик ручных hide обновился после действия',
      /Скрыто вручную\s*\n?2/.test(text4) || text4.includes('2\nСкрыто вручную')
      || text4.replace(/\s+/g, ' ').includes('2 Скрыто вручную'));

    // Фильтр «вручную»: сброс manual_show к правилу.
    await page.getByTestId('admin-hidden-search').fill('');
    await page.waitForTimeout(500);
    await page.getByTestId('admin-hidden-filter').selectOption('manual');
    await page.waitForTimeout(900);
    const text5 = await block.innerText();
    check('фильтр «вручную» показывает override-строки',
      text5.includes('Показанный вручную')
      && text5.includes('Показано вручную вопреки правилу')
      && text5.includes('Скрытый вручную обычный'));
    await page.getByTestId('admin-hidden-reset-201').click();
    await page.waitForTimeout(900);
    const notice2 = await page.getByTestId('admin-hidden-notice').innerText();
    check('«Сбросить к правилу»: POST override=null, применено сразу',
      state.actions.some((a) => a.id === 201 && a.override === null)
      && notice2.includes('возвращён под правило')
      && notice2.includes('Применено сразу'));
    check('developer без pageerror', errors.length === 0, errors.join('; '));
    await context.close();
  }

  // Admin видит раздел.
  {
    const { context, page } = await open('admin');
    check('admin видит раздел скрытого каталога',
      await page.getByTestId('admin-hidden-catalog').count() === 1);
    await context.close();
  }

  // Moderator/member раздел не видят и за данными не ходят.
  for (const role of ['moderator', 'member']) {
    const { context, page, state } = await open(role, 390);
    const text = await page.locator('body').innerText();
    check(`${role} не видит скрытый каталог и не запрашивает его`,
      !text.includes('Скрытый каталог 18+') && state.hiddenCalls === 0);
    await context.close();
  }

  // Ошибка загрузки: честное состояние с повтором, не пустой список.
  {
    const { context, page } = await open('developer', 1280, { failHiddenOnce: true });
    check('ошибка загрузки показывает состояние с повтором',
      await page.getByTestId('admin-hidden-error').count() === 1);
    await page.getByTestId('admin-hidden-error').getByRole('button', { name: /Повторить|повтор/i })
      .first().click();
    await page.waitForTimeout(900);
    const text = await page.getByTestId('admin-hidden-catalog').innerText();
    check('после повтора список загрузился', text.includes('Скрытый по жанру 1'));
    await context.close();
  }

  // Mobile: без горизонтального overflow, действия доступны.
  {
    const { context, page, errors } = await open('developer', 390);
    const block = page.getByTestId('admin-hidden-catalog');
    await block.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 76));
    await page.waitForTimeout(300);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    check('mobile 390 без горизонтального overflow', overflow <= 0, `overflow=${overflow}`);
    check('mobile: кнопка «Показать» видна и доступна',
      await page.getByTestId('admin-hidden-show-100').isVisible());
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'hidden-catalog-mobile.png') });
    check('mobile без pageerror', errors.length === 0, errors.join('; '));
    await context.close();
  }
} finally {
  await browser?.close();
  preview.kill();
}
console.log(`Итого: ${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
