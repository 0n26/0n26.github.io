// Локальная матрица волны 4: админка по ролям, PWA/auth, пустые состояния,
// установка/офлайн/AppSettings, клавиатура, темы и reduced motion.
// В CI не запускается (правило проекта: UI e2e только локально).
// Запуск: npm run build && WAVE4_SHOTS=~/workspace/0n26-rewrite/wave4-test-shots node tests/wave4.e2e.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4176';
const SHOTS = process.env.WAVE4_SHOTS || '';
const SKIP_CLOUDFLARE = process.env.WAVE4_SKIP_CLOUDFLARE === '1';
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

const LONG = 'ОченьДлинноеИмяБезПробеловКотороеНеДолжноРаспириратьЭкран';
const title = {
  shikimoriId: 52991,
  titles: { ru: 'Фрирен', en: 'Frieren', original: null },
  posterUrl: null, year: 2023, type: 'tv', genres: ['Драма'], rating: 9.31,
  status: 'released', episodes: 28, episodesAired: 28, nextEpisodeAt: null,
  description: 'Описание.', releases: [], voices: [],
};
const catalogCore = {
  snapshot: {
    present: true, version: 46, builtAt: '2026-12-22T10:00:00.000Z',
    ageSeconds: 3600, titles: 24528, releases: 31000, titlesWithoutReleases: 12,
    sources: ['source-a'], degraded: [], stats: null, byStatus: [], byType: [],
  },
  completeness: {
    verdict: 'complete', sourcesActive: 4, sourcesFullCycleDone: 4,
    enumerating: [], degraded: [], disabled: [], cards: 24528, releases: 31000,
    uniqueTitles: 24528, metadataGap: 0, missingMeta: 0, matched: 30000,
    unmatched: 1000, backlog: 3, queuePending: 3, titlesWithoutReleases: 12,
    perSource: [],
  },
  voices: { distinct: 55, releasesWithVoice: 1500 },
  matching: {
    queue: { total: 90, pending: 3, resolved: 50, rejected: 37, bySource: [] },
    links: { total: 30000, auto: 29900, manual: 100, distinctTitles: 24000, avgConfidence: 0.97, bySource: [] },
  },
  sources: [
    { source: 'source-a', releases: 1000, titles: 900, voices: 20, inSnapshot: true, degraded: false, disabled: false, rebuild: null, lastError: null },
  ],
  providers: { items: [{ provider: 'provider-a', label: 'Провайдер A', attempts: 10, successes: 9, failures: 1, countingSince: '2026-12-01T00:00:00Z' }] },
  errors: [{ source: 'source-a', message: 'временная ошибка', at: '2026-12-22T09:00:00Z' }],
};
const cloudflare = {
  available: true, generatedAt: '2026-12-22T12:00:00.000Z', stale: false,
  period: { from: '2026-12-21T12:00:00.000Z', to: '2026-12-22T12:00:00.000Z' },
  tokenExpiresAt: '2027-12-22T00:00:00.000Z',
  summary: {
    workersRequests: 123456, workersErrors: 12, workersCpuMs: 45678,
    kvReads: 1000, kvWrites: 100, kvDeletes: 10, kvLists: 20,
    d1RowsRead: 50000, d1RowsWritten: 500, pagesRequests: null,
  },
  workers: [
    { name: 'anhub-gateway', requests: 100000, errors: 10, cpuMs: 30000, scheduled: 0, modifiedAt: '2026-12-22T11:00:00Z' },
    { name: 'anhub-catalog', requests: 23456, errors: 2, cpuMs: 15678, scheduled: 48, modifiedAt: '2026-12-22T11:00:00Z' },
  ],
  kv: [{ title: 'anhub-catalog-index', reads: 1000, writes: 100, deletes: 10, lists: 20, storedBytes: 12345678 }],
  d1: [{ name: 'anhub-identity', rowsRead: 50000, rowsWritten: 500, sizeBytes: 1234567, tables: 20 }],
  pages: [{ name: '0n26', productionBranch: 'main', latestDeploymentAt: '2026-12-22T11:30:00Z', latestDeploymentStatus: 'success' }],
  unavailableBlocks: [], gaps: [],
};
const people = Array.from({ length: 65 }, (_, i) => ({
  id: `u${i + 1}`,
  username: i === 0 ? 'developer' : `member-${i + 1}`,
  displayName: i === 1 ? LONG : `Участник ${i + 1}`,
  statusLine: null, avatarUrl: null,
  role: i === 0 ? 'developer' : i === 1 ? 'admin' : i === 2 ? 'moderator' : 'member',
  createdAt: '2026-12-01T00:00:00.000Z',
  shikimori: i % 3 === 0 ? { id: `s${i}`, username: `shiki-${i}` } : null,
}));
const queueItems = Array.from({ length: 3 }, (_, i) => ({
  source: 'source-a', sourceId: `q${i + 1}`,
  release: {
    titles: { ru: `Спорный релиз ${i + 1}`, en: null, original: null },
    year: 2024, type: 'tv', episodesTotal: 12, posterUrl: null, dubLabel: 'Озвучка',
  },
  candidates: i === 0 ? [{
    shikimoriId: 52991, name: 'Sousou no Frieren', russian: 'Фрирен',
    year: 2023, type: 'tv', score: 0.8,
  }] : [],
  status: 'pending', createdAt: '2026-12-22T10:00:00Z', updatedAt: '2026-12-22T10:00:00Z',
}));
const reports = [1, 2].map((i) => ({
  id: `r${i}`, targetType: 'review', targetId: `review-${i}`,
  reason: 'спойлер без пометки', status: 'open', openCount: 1,
  createdAt: '2026-12-22T10:00:00Z',
  reporter: { id: 'u9', username: 'reporter', displayName: 'Жалобщик', avatarUrl: null, role: 'member' },
  targetBody: 'Текст отзыва, на который пожаловались.',
  targetAuthor: { id: 'u10', username: 'author', displayName: 'Автор', avatarUrl: null, role: 'member' },
  targetSpoiler: false, targetRecommended: true,
  targetCreatedAt: '2026-12-22T09:00:00Z', titleId: 52991, titleName: 'Фрирен',
}));
let lastAuthStartBody = null;
const policy = (channel) => ({
  channel, latestVersion: channel === 'beta' ? '2.33.0' : '2.32.0',
  latestBuildId: 'build-1', minimumVersion: null, minimumApiContract: 1,
  criticality: null, message: null, bannedBuilds: [], revision: 3,
  updatedAt: '2026-12-22T10:00:00Z', updatedBy: 'developer',
});

function userFor(role) {
  return role ? { id: 'u1', username: role, avatarUrl: null, role } : null;
}

async function mock(page, role, options = {}) {
  const user = userFor(role);
  if (user) {
    await page.addInitScript((u) => {
      localStorage.setItem('anhub.session', JSON.stringify({ sessionToken: 't', user: u }));
    }, user);
  }
  await page.route('https://anhub-gateway.0n26.workers.dev/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const method = route.request().method();
    const json = (body, status = 200) => route.fulfill({
      status, contentType: 'application/json',
      headers: { 'access-control-allow-origin': BASE },
      body: JSON.stringify(body),
    });
    const err = (status, code, extra = {}) => json({ error: { code, message: 'raw backend detail' }, ...extra }, status);

    if (path === '/api/client/policy/check') {
      return json({
        generatedAt: '2026-12-22T12:00:00Z', mirror: 'unknown', identity: null,
        policy: policy('stable'),
        decision: { compatible: true, forceUpdate: false, reason: 'compatible', criticality: null, message: null },
      });
    }
    if (path === '/api/client/update-events') return json({ ok: true });
    if (path === '/api/contributors') {
      if (options.contributorsError) return err(502, 'upstream_unavailable');
      return json({
        generatedAt: '2026-12-22T12:00:00.000Z', updatedAt: '2026-12-22T12:00:00.000Z',
        source: 'live', stale: false,
        contributors: [
          { login: '0n26', profileUrl: 'https://github.com/0n26', avatarUrl: '', commits: 200, mergedPullRequests: 160, linesAdded: 150000, linesDeleted: 30000 },
          { login: 'AmenixF3SL', profileUrl: 'https://github.com/AmenixF3SL', avatarUrl: '', commits: 6, mergedPullRequests: 6, linesAdded: 2372, linesDeleted: 217 },
        ],
        totals: { commits: 206, mergedPullRequests: 166, linesAdded: 152372, linesDeleted: 30217 },
        gaps: [],
      });
    }
    if (path === '/api/me') return user ? json({ user }) : err(401, 'unauthorized');
    if (path === '/api/me/profile') {
      if (!user) return err(401, 'unauthorized');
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
    if (path.startsWith('/api/economy/profile/')) return json({ background: null, frame: null, badges: [], items: [] });
    if (path === '/api/economy/shop') return json({ balance: 10, items: [] });
    if (path === '/api/invites') return json({ invites: [] });
    if (path === '/api/members') return json({ members: [] });
    if (path === '/api/catalog/version') return json({ version: 2, builtAt: null, total: options.emptyCatalog ? 0 : 1, degraded: [] });
    if (path === '/api/catalog/snapshot' || path === '/api/catalog/index' || path === '/api/catalog/search') {
      const items = options.emptyCatalog ? [] : [title];
      return json({ version: 2, builtAt: null, total: items.length, degraded: [], part: 0, parts: 1, limit: 60, offset: 0, items });
    }
    if (path === '/api/catalog/schedule') return json({ version: 2, builtAt: null, total: 0, items: [], days: [] });
    if (path === '/api/auth/discord/callback') {
      return err(403, 'invite_required', { returnTo: '/schedule?day=1' });
    }
    if (path === '/api/auth/discord/start') {
      lastAuthStartBody = JSON.parse(route.request().postData() ?? '{}');
      return json({ authorizeUrl: `${BASE}/login` });
    }

    // Админка: серверная матрица в моке повторяет backend, чтобы UI не мог
    // «пройти» за счёт отсутствующего запрета.
    const adminRoles = {
      '/api/admin/overview': ['developer', 'admin'],
      '/api/admin/catalog': ['developer', 'admin'],
      '/api/admin/system': ['developer'],
      '/api/admin/storage': ['developer', 'admin'],
      '/api/admin/badges': ['developer', 'admin', 'moderator'],
      '/api/admin/people': ['developer', 'admin', 'moderator'],
      '/api/admin/match-queue': ['developer', 'admin', 'moderator'],
      '/api/admin/client-versions': ['developer', 'admin'],
      '/api/social/admin/reports': ['developer', 'admin', 'moderator'],
    };
    if (adminRoles[path]) {
      if (!user) return err(401, 'unauthorized');
      if (!adminRoles[path].includes(role)) return err(403, 'forbidden');
    }
    if (path === '/api/admin/badges') {
      return json({
        generatedAt: '2026-12-22T12:00:00Z', viewerRole: role,
        matchingPending: 3, reportsOpen: 2,
        catalogDegraded: role === 'moderator' ? null : 0,
        systemErrors: role === 'developer' ? 1 : null,
        unavailableBlocks: [],
      });
    }
    if (path === '/api/admin/overview') {
      return json({
        generatedAt: '2026-12-22T12:00:00Z', viewerRole: role, unavailableBlocks: [], gaps: [],
        catalog: { ...catalogCore, sources: { total: 4, degraded: [], disabled: [] } },
        users: { total: 65, byRole: { developer: 1, admin: 1, moderator: 1, member: 62 }, shikimoriLinked: 22 },
        invites: { total: 8, active: 2, used: 5, revoked: 1, expired: 0, byRole: { developer: 0, admin: 0, moderator: 1, member: 7 } },
        sessions: role === 'developer' ? { active: 3, total: 10 } : null,
        social: { reports: { total: 5, open: 2, resolved: 2, dismissed: 1, targetsWithOpen: 2 }, reviews: 4, comments: 8, reviewReplies: 1, feedEvents: 20, feedLikes: 3 },
        economy: { wallets: 10, balanceTotal: 100, earnedTotal: 200, spentTotal: 100, ledgerEntries: 30, inventoryItems: 5, cards: 6, marketActive: 1, marketSold: 2, shopItemsActive: 12, pendingEffects: 0 },
        progress: { xpTotal: 1000, xpEntries: 50, usersWithXp: 10, achievements: 20, usersWithAchievements: 8, showcaseSlots: 4, purchasedSlotGrants: 1 },
        cloudflare,
      });
    }
    if (path === '/api/admin/catalog') {
      return json({ generatedAt: '2026-12-22T12:00:00Z', viewerRole: role, catalog: catalogCore, unavailableBlocks: [], gaps: [] });
    }
    if (path === '/api/admin/system') {
      return json({
        generatedAt: '2026-12-22T12:00:00Z', viewerRole: 'developer',
        sessions: { active: 3, total: 10 }, catalog: catalogCore,
        cloudflare, unavailableBlocks: [], gaps: [],
      });
    }
    if (path === '/api/admin/storage') {
      return json({
        generatedAt: '2026-12-22T12:00:00Z',
        kv: {
          keys: 100, truncated: false, knownBytes: 12345678, unknownSizeKeys: 2,
          groups: [{ prefix: 'index', keys: 80, knownBytes: 12000000, unknownSizeKeys: 0 }],
          snapshotKeys: [{ key: 'index-meta:v1', bytes: 12345 }],
          limits: { storageBytes: 1073741824, valueBytes: 26214400, readsPerDay: 100000, writesPerDay: 1000, deletesPerDay: 1000, listsPerDay: 1000 },
        },
        d1: {
          sizeBytes: 1234567,
          rows: { matchLinks: 30000, matchQueue: 90, titleDescriptions: 20000, descriptionsWithText: 19000 },
          limits: { databaseBytes: 536870912, accountBytes: 5368709120, rowsReadPerDay: 5000000, rowsWrittenPerDay: 100000 },
        },
        r2: { enabled: false, note: 'R2 не подключён.', limits: { storageBytesMonth: 10737418240, classAPerMonth: 1000000, classBPerMonth: 10000000 } },
        workers: { available: true, note: 'Реальные данные Cloudflare за 24 часа.', limits: { requestsPerDay: 100000, cpuMsPerRequest: 10 } },
        cloudflare, gaps: [],
      });
    }
    if (path === '/api/admin/people') {
      const q = (url.searchParams.get('q') ?? '').toLowerCase();
      const roleFilter = url.searchParams.get('role');
      const limit = Math.min(100, Number(url.searchParams.get('limit') ?? 30));
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const filtered = people.filter((p) => (!roleFilter || p.role === roleFilter)
        && (!q || p.username.toLowerCase().includes(q) || (p.displayName ?? '').toLowerCase().includes(q)));
      return json({
        generatedAt: '2026-12-22T12:00:00Z', viewerRole: role, unavailableBlocks: [],
        users: filtered.slice(offset, offset + limit),
        usersTotal: filtered.length, usersLimit: limit, usersOffset: offset,
        usersByRole: { developer: 1, admin: 1, moderator: 1, member: 62 },
        usersShikimoriLinked: 22,
        invites: role === 'moderator' ? null : [],
        invitesTotal: role === 'moderator' ? null : 0,
        invitesTruncated: false,
      });
    }
    if (path === '/api/admin/match-queue') {
      return json({
        total: queueItems.length, limit: 20, offset: 0, page: 1, totalPages: 1,
        hasPrev: false, hasNext: false, items: queueItems,
      });
    }
    if (path === '/api/social/admin/reports') return json({ reports, nextCursor: null });
    if (path === '/api/admin/client-versions') {
      return json({
        generatedAt: '2026-12-22T12:00:00Z',
        backend: {
          sha: 'abcdef1234567890', apiContract: 1, supportedApiContracts: [1],
          window: { production: '2.32.0', previous: '2.31.0', beta: '2.33.0' },
        },
        policies: [policy('stable'), policy('beta')],
        distribution: [{
          channel: 'stable', mirror: 'pages', version: '2.32.0', buildId: 'build-1',
          apiContract: 1, schemas: '1', count: 3, lastSeenAt: '2026-12-22T11:00:00Z',
        }],
        updateEvents: [], mirrors: [], audit: [], retentionDays: 90, gaps: [],
      });
    }
    if (method !== 'GET') return json({ ok: true });
    return json({ ok: true });
  });
}

const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4176', '--strictPort'], { stdio: 'pipe' });
let browser;
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* ждём preview */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  browser = await chromium.launch({
    executablePath: chromiumExe(),
    args: ['--mute-audio', '--use-gl=angle', '--enable-unsafe-webgpu'],
  });

  async function open(path, {
    role = 'developer', width = 390, height = 844, theme = 'dark',
    reduced = false, options = {},
  } = {}) {
    const context = await browser.newContext({
      viewport: { width, height }, serviceWorkers: 'block',
      reducedMotion: reduced ? 'reduce' : 'no-preference', colorScheme: theme,
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => {
      if (!e.message.includes('popErrorScope')) errors.push(e.message);
    });
    await page.addInitScript((t) => localStorage.setItem('anhub-theme', t), theme);
    await mock(page, role, options);
    await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(650);
    return { context, page, errors };
  }

  const geometry = (page) => page.evaluate(() => {
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    };
    return {
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
      text: document.body.innerText,
      dom: document.querySelectorAll('*').length,
      smallTargets: [...document.querySelectorAll('a,button,input,select,[role="tab"]')]
        .filter(visible)
        .filter((el) => el.getAttribute('aria-hidden') !== 'true'
          && el.tabIndex !== -1
          && !el.classList.contains('sr-only')
          && el.getBoundingClientRect().width > 2)
        .map((el) => ({
          t: (el.textContent || el.getAttribute('aria-label') || el.id || '').trim().slice(0, 40),
          h: Math.round(el.getBoundingClientRect().height),
          w: Math.round(el.getBoundingClientRect().width),
        }))
        .filter((x) => x.h < 44),
      tables: [...document.querySelectorAll('table')].map((table) => ({
        caption: Boolean(table.querySelector('caption')),
        scoped: [...table.querySelectorAll('th')].every((th) => th.getAttribute('scope')),
        focusableWrap: Boolean(table.closest('[tabindex="0"]')),
      })),
      headings: [...document.querySelectorAll('h1,h2,h3')].filter(visible)
        .map((h) => `${h.tagName}:${h.textContent.trim().slice(0, 60)}`),
    };
  });

  async function shot(page, name) {
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: false });
  }

  // Матрица геометрии: ключевые экраны волны x ширины x темы.
  const matrixPaths = [
    '/admin/overview', '/admin/catalog', '/admin/matching', '/admin/people',
    '/admin/reports', '/admin/versions', '/admin/system',
    '/login', '/register', '/profile', '/about', '/no-such-page',
  ];
  for (const path of matrixPaths) {
    for (const width of [320, 390, 768, 1280, 1920]) {
      for (const theme of ['dark', 'light']) {
        const role = path.startsWith('/admin') || path === '/profile' ? 'developer' : null;
        const { context, page, errors } = await open(path, { role, width, theme });
        const g = await geometry(page);
        check(`${path} ${width} ${theme} no h-overflow`,
          g.scrollW <= g.innerW + 1 && errors.length === 0,
          `${g.scrollW}/${g.innerW} err=${errors[0] ?? ''}`);
        if ([320, 1280].includes(width)) {
          await shot(page, `${path.replaceAll('/', '-').slice(1) || 'root'}-${width}-${theme}`);
        }
        await context.close();
      }
    }
  }

  // Роли и матрица разделов.
  const roleSections = {
    developer: ['overview', 'catalog', 'matching', 'people', 'reports', 'versions', 'system'],
    admin: ['overview', 'catalog', 'matching', 'people', 'reports', 'versions'],
    moderator: ['matching', 'people', 'reports'],
    member: [],
  };
  for (const [role, sections] of Object.entries(roleSections)) {
    const { context, page } = await open('/admin/overview', { role, width: 1280 });
    const nav = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="admin-nav-"]')]
      .map((el) => el.getAttribute('data-testid').replace('admin-nav-', ''))
      .filter((id) => !id.startsWith('badge-')));
    check(`${role} admin nav matrix`, JSON.stringify(nav) === JSON.stringify(sections),
      nav.join(','));
    await context.close();
  }
  for (const [role, path] of [
    ['admin', '/admin/system'], ['moderator', '/admin/overview'],
    ['member', '/admin/people'], [null, '/admin/overview'],
  ]) {
    const { context, page } = await open(path, { role, width: 390 });
    const text = await page.evaluate(() => document.body.innerText);
    const deniedOk = role === 'moderator'
      ? page.url().endsWith('/admin/matching')
      : /недоступ|нет доступа|войдите|сессия|доступна команде/i.test(text)
        && !text.includes('Повторить');
    check(`${role ?? 'anon'} denied ${path} without retry`, deniedOk,
      `${page.url()} ${text.slice(0, 160).replaceAll('\n', ' | ')}`);
    await context.close();
  }

  // Бейджи до визита в разделы, люди страницами, таблицы и заголовки карточек.
  {
    const { context, page } = await open('/admin/overview', { role: 'developer', width: 390 });
    const badges = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="admin-nav-badge-"]')]
      .map((el) => `${el.getAttribute('data-testid')}=${el.textContent.trim()}`));
    check('admin badges visible before section visit',
      badges.some((b) => b.includes('matching')) && badges.some((b) => b.includes('reports')),
      badges.join(','));
    const g = await geometry(page);
    check('overview tables semantic', g.tables.every((t) => t.caption && t.scoped && t.focusableWrap),
      JSON.stringify(g.tables));
    if (!SKIP_CLOUDFLARE) {
      check('overview cloudflare summary', /Cloudflare/.test(g.text) && /123\s?456|123456/.test(g.text),
        g.text.slice(0, 300).replaceAll('\n', ' | '));
    }
    await shot(page, 'admin-overview-390-dark-badges');
    await context.close();
  }
  {
    const { context, page } = await open('/admin/people', { role: 'developer', width: 390 });
    await page.getByTestId('admin-person').first().waitFor({ timeout: 10000 });
    const first = await geometry(page);
    const rows = await page.getByTestId('admin-person').count();
    const selects = await page.locator('[data-testid^="admin-person-role-"]').count();
    check('people first page bounded', rows === 30 && first.dom < 1800,
      `rows=${rows} dom=${first.dom} selects=${selects}`);
    check('people shown range', (await page.getByTestId('admin-people-shown').textContent()).includes('65'));
    await page.getByTestId('admin-people-next').click();
    await page.waitForTimeout(500);
    check('people second page', (await page.getByTestId('admin-people-shown').textContent()).includes('31'));
    await page.getByTestId('admin-people-search').fill('member-65');
    await page.waitForTimeout(700);
    check('people server search', await page.getByTestId('admin-person').count() === 1,
      await page.getByTestId('admin-people-shown').textContent());
    await shot(page, 'admin-people-390-dark-search');
    await context.close();
  }
  for (const [path, testid] of [['/admin/matching', 'match-item'], ['/admin/reports', 'report-card']]) {
    const { context, page } = await open(path, { role: 'moderator', width: 390 });
    await page.getByTestId(testid).first().waitFor({ timeout: 10000 });
    const g = await geometry(page);
    const labelled = await page.evaluate((id) => [...document.querySelectorAll(`[data-testid="${id}"]`)]
      .every((card) => {
        const labelId = card.getAttribute('aria-labelledby');
        return labelId && document.getElementById(labelId);
      }), testid);
    check(`${path} cards have headings`, labelled, g.headings.join(' | '));
    check(`${path} targets at least 44`, g.smallTargets.length === 0,
      JSON.stringify(g.smallTargets.slice(0, 6)));
    await shot(page, `${path.slice(1).replaceAll('/', '-')}-390-dark`);
    await context.close();
  }
  {
    const { context, page } = await open('/admin/system', { role: 'developer', width: 1280 });
    const g = await geometry(page);
    if (!SKIP_CLOUDFLARE) {
      check('system cloudflare full table', /anhub-gateway/.test(g.text) && /anhub-identity/.test(g.text)
        && /anhub-catalog-index/.test(g.text), g.headings.join(' | '));
    }
    check('system tables semantic', g.tables.every((t) => t.caption && t.scoped && t.focusableWrap),
      JSON.stringify(g.tables));
    await shot(page, 'admin-system-1280-dark-cloudflare');
    await context.close();
  }

  {
    const { context, page } = await open('/admin/catalog', { role: 'developer', width: 1280 });
    await page.getByTestId('admin-catalog-storage').waitFor({ timeout: 10000 });
    const g = await geometry(page);
    check('catalog tab has no cloudflare or r2 blocks',
      !/Cloudflare сегодня|R2/.test(g.text) && /Хранилище каталога/.test(g.text),
      g.headings.join(' | '));
    await shot(page, 'admin-catalog-1280-dark-storage');
    await context.close();
  }

  // Версии: tablist клавиатура и dirty-правки переживают смену канала.
  {
    const { context, page } = await open('/admin/versions', { role: 'developer', width: 390 });
    await page.getByTestId('versions-page').waitFor({ timeout: 10000 });
    const tabs = page.locator('[role="tab"]');
    check('versions two channel tabs', await tabs.count() >= 2, String(await tabs.count()));
    await tabs.first().focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(300);
    check('versions tab arrow moves focus/selection', await page.evaluate(() => {
      const active = document.activeElement;
      return active?.getAttribute('role') === 'tab' && active.getAttribute('aria-selected') === 'true';
    }));
    await page.keyboard.press('Home');
    await page.waitForTimeout(300);
    const versionInput = page.locator('input').filter({ hasNotText: '' }).first();
    const inputs = await page.evaluate(() => [...document.querySelectorAll('input')]
      .map((el) => ({ id: el.id, value: el.value, label: el.getAttribute('aria-label') })));
    check('versions form inputs present', inputs.length > 0, JSON.stringify(inputs.slice(0, 4)));
    await shot(page, 'admin-versions-390-dark');
    await context.close();
  }

  // Auth: 320, invite aria/пробелы, залогиненный, callback invite_required.
  {
    const { context, page } = await open('/register?returnTo=%2Fschedule', { role: null, width: 320 });
    const g = await geometry(page);
    const invite = await page.evaluate(() => {
      const input = document.getElementById('invite-code');
      return {
        placeholder: input?.getAttribute('placeholder'),
        describedby: input?.getAttribute('aria-describedby'),
        hint: document.getElementById('invite-hint')?.textContent,
        switchHref: document.querySelector('.auth-switch-link')?.getAttribute('href'),
      };
    });
    check('register 320 no overflow', g.scrollW <= g.innerW + 1, `${g.scrollW}/${g.innerW}`);
    check('invite honest placeholder and aria', invite.placeholder === 'Вставьте код из приглашения'
      && invite.describedby?.includes('invite-hint') && invite.hint?.includes('Пробелы'),
    JSON.stringify(invite));
    check('register returnTo survives to login', invite.switchHref?.includes('returnTo=%2Fschedule'),
      invite.switchHref);
    await page.locator('#invite-code').fill('  ab cd\n');
    await page.getByTestId('discord-register').click();
    await page.waitForTimeout(300);
    check('invite whitespace normalized before start',
      lastAuthStartBody?.inviteCode === 'abcd', JSON.stringify(lastAuthStartBody));
    await shot(page, 'register-320-dark');
    await context.close();
  }
  {
    const { context, page } = await open('/login?returnTo=%2Fprofile', { role: 'member', width: 390 });
    const text = await page.evaluate(() => document.body.innerText);
    check('signed-in login is not a form', text.includes('Вы уже вошли')
      && await page.getByTestId('discord-login').count() === 0);
    await context.close();
  }
  {
    const { context, page } = await open('/auth/callback?code=secret-code&state=secret-state',
      { role: null, width: 390 });
    await page.waitForTimeout(700);
    const state = await page.evaluate(() => ({
      url: location.href, text: document.body.innerText,
      hrefs: [...document.querySelectorAll('a')].map((a) => a.getAttribute('href')),
    }));
    check('callback cleans code/state from URL', !state.url.includes('secret-'), state.url);
    check('callback invite_required leads to register with returnTo',
      state.hrefs.some((href) => href?.startsWith('/register?returnTo=')),
      state.hrefs.join(','));
    check('callback does not show raw backend', !state.text.includes('raw backend detail'));
    await shot(page, 'auth-callback-invite-390-dark');
    await context.close();
  }

  // Install/AppSettings/offline/empty/reduced.
  {
    const { context, page } = await open('/profile', { role: 'member', width: 390 });
    const prompt = page.getByTestId('install-prompt');
    if (await prompt.count()) {
      const box = await prompt.boundingBox();
      const toggle = prompt.getByRole('button', { name: /Как установить|Скрыть шаги/ });
      const hasToggle = await toggle.count() > 0;
      check('install compact and collapsed in profile', box && box.height < 220
        && (!hasToggle || await toggle.getAttribute('aria-expanded') === 'false'),
      `height=${box?.height} toggle=${hasToggle}`);
      if (hasToggle) {
        await toggle.click();
        await page.waitForTimeout(300);
        check('install steps toggle aria', await toggle.getAttribute('aria-expanded') === 'true'
          && await page.locator('#pwa-install-steps').isVisible());
      } else {
        check('install steps toggle aria', await page.locator('#pwa-install-steps').count() === 0,
          'desktop headless: шагов нет, развёрнутого списка нет');
      }
      await shot(page, 'install-profile-390-dark');
    } else {
      check('install prompt present in profile', false, 'not rendered');
    }
    await page.getByTestId('profile-tab-settings').click();
    await page.waitForTimeout(700);
    const settingsText = await page.getByTestId('pwa-settings').textContent().catch(() => '');
    check('AppSettings honest without SW', /service worker|недоступ/i.test(settingsText ?? ''),
      (settingsText ?? '').slice(0, 240));
    await shot(page, 'profile-settings-390-dark');
    await context.close();
  }
  {
    const { context, page } = await open('/', { role: 'member', width: 390 });
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await page.waitForTimeout(400);
    let banner = await page.getByTestId('offline-banner').textContent().catch(() => '');
    check('offline catalog text', /сохранённой копии/.test(banner ?? ''), banner ?? '');
    await page.evaluate(() => {
      history.pushState(null, '', '/schedule');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await page.waitForTimeout(500);
    banner = await page.getByTestId('offline-banner').textContent().catch(() => '');
    check('offline schedule text differs', /расписание может быть устаревшим/i.test(banner ?? ''),
      banner ?? '');
    await shot(page, 'offline-schedule-390-dark');
    await context.setOffline(false);
    await context.close();
  }
  for (const [path, role, options, pattern] of [
    ['/no-such-page', null, {}, /Такой страницы/],
    ['/members', 'member', {}, /Никого не нашлось/],
    ['/shop', 'member', {}, /Магазин пока пуст/],
    ['/', 'member', { emptyCatalog: true }, /Ничего не нашлось|Каталог/],
    ['/about', null, {}, /Contributors/],
    ['/about', null, { contributorsError: true }, /Contributors/],
  ]) {
    const { context, page } = await open(path, { role, width: 390, options });
    const text = await page.evaluate(() => document.body.innerText);
    check(`empty/about ${path} ${JSON.stringify(options)}`, pattern.test(text),
      text.slice(0, 180).replaceAll('\n', ' | '));
    await shot(page, `empty-${path.replaceAll('/', '-') || 'root'}-${options.contributorsError ? 'fallback' : '390'}-dark`);
    await context.close();
  }
  {
    const { context, page } = await open('/admin/overview', {
      role: 'developer', width: 390, reduced: true,
    });
    const durations = await page.evaluate(() => [...document.querySelectorAll('.admin-nav a,.btn')]
      .slice(0, 20).map((el) => getComputedStyle(el).transitionDuration));
    check('reduced motion admin transitions near zero',
      durations.every((d) => d.split(',').every((part) => parseFloat(part) < 0.001)),
      durations.join(','));
    await context.close();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) {
    console.log(`failed: ${failed.map((r) => r.name).join('; ')}`);
    process.exitCode = 1;
  }
} finally {
  await browser?.close();
  preview.kill();
}
