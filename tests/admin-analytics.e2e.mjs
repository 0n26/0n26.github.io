// Локальный e2e админ-аналитики этапа оптимизации каталога (0N2-666):
// разделы overview/catalog/system/storage по ролям и пагинация ручной
// очереди неоднозначных озвучек. В CI не запускается: UI e2e только
// локально по правилам проекта.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4178';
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

const registrySummary = {
  studios: 297, tracks: 306, dubTracks: 270, subsTracks: 36, ambiguous: 120,
  checkedTitles: 1582, titlesTotal: 24528, coveragePercent: 6.5,
  degradedTitles: 117, degraded: true, lastCheckedAt: '2026-12-23T02:00:00Z',
  cycle: 1, lastBatchMs: 900, listedTitleVoices: 65048,
  playableTitleVoices: 64000, episodes: 65048, budget: null,
};
const catalogCore = {
  snapshot: {
    present: true, version: 227, builtAt: '2026-12-23T02:00:00Z',
    ageSeconds: 60, titles: 24528, releases: 39526, titlesWithoutReleases: 0,
    sources: [], degraded: [], stats: null, byStatus: [], byType: [],
    phase: null, shards: [],
  },
  completeness: null,
  voices: { distinct: 306, releasesWithVoice: 1000, top: [], registry: registrySummary },
  matching: {
    queue: { total: 479, pending: 164, resolved: 222, rejected: 93, bySource: [] },
    links: { total: 39526, auto: 39477, manual: 49, distinctTitles: 24744, avgConfidence: 0.99, bySource: [] },
    quality: null,
  },
  sources: [],
};
const ambiguousEntry = (i) => ({
  key: `studio${i}#kodik:${700 + i}:voice`, studio: `Studio${i}`,
  trackType: 'dub', titles: 1, playableTitles: 1, episodes: 12,
  sources: ['kodik'], aliases: [`Studio${i}`],
  externalIds: [`kodik:${700 + i}:voice`],
  ambiguous: true, degraded: false, lastObservedAt: null,
});
const storage = {
  generatedAt: '2026-12-23T02:00:00Z',
  kv: {
    keys: 105, truncated: false, knownBytes: 125203646, unknownSizeKeys: 66,
    groups: [{ prefix: 'catalog-shard', keys: 22, knownBytes: 80000000, unknownSizeKeys: 0 }],
    snapshotKeys: [{ key: 'index-meta:v1', bytes: 3205 }],
    limits: { storageBytes: 1000000000, valueBytes: 26214400, readsPerDay: 100000, writesPerDay: 1000, deletesPerDay: 1000, listsPerDay: 1000 },
  },
  d1: {
    sizeBytes: 26824704,
    rows: { matchLinks: 39526, matchQueue: 479, titleDescriptions: 24528, descriptionsWithText: 13155 },
    limits: { databaseBytes: 500000000, accountBytes: 5000000000, rowsReadPerDay: 5000000, rowsWrittenPerDay: 100000 },
  },
  r2: { enabled: false, note: 'R2 не подключён.', limits: { storageBytesMonth: 10000000000, classAPerMonth: 1000000, classBPerMonth: 10000000 } },
  workers: { available: false, note: 'нет данных', limits: { requestsPerDay: 100000, cpuMsPerRequest: 10 } },
  cloudflare: { available: false, reason: 'test', gaps: [] },
  gaps: [],
};

async function mock(page, role, seen) {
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
    if (path === '/api/client/policy/check') return json({
      generatedAt: '2026-12-23T02:00:00Z', mirror: 'unknown', identity: null,
      policy: { channel: 'stable', latestVersion: '2.40.1', latestBuildId: 'b', minimumVersion: null, minimumApiContract: 1, criticality: null, message: null, bannedBuilds: [], revision: 1, updatedAt: '2026-12-23T02:00:00Z', updatedBy: 'developer' },
      decision: { compatible: true, forceUpdate: false, reason: 'compatible', criticality: null, message: null },
    });
    if (path === '/api/admin/badges') return json({
      matchingPending: 164, reportsOpen: 0,
      catalogDegraded: role === 'moderator' || role === 'member' ? null : 0,
      systemErrors: role === 'developer' ? 0 : null, unavailableBlocks: [],
    });
    if (path === '/api/admin/catalog/voices') {
      if (!['developer', 'admin'].includes(role)) return forbidden();
      const ambiguousLimit = Number(url.searchParams.get('ambiguousLimit') ?? 100);
      const ambiguousOffset = Number(url.searchParams.get('ambiguousOffset') ?? 0);
      seen.push({ ambiguousLimit, ambiguousOffset });
      const all = Array.from({ length: 120 }, (_, i) => ambiguousEntry(i));
      return json({
        generatedAt: '2026-12-23T02:00:00Z', summary: registrySummary,
        items: [], total: 0, limit: 50, offset: 0, page: 1, totalPages: 1,
        ambiguousItems: all.slice(ambiguousOffset, ambiguousOffset + ambiguousLimit),
        ambiguousTotal: 120, ambiguousLimit, ambiguousOffset,
      });
    }
    if (path === '/api/admin/catalog') {
      if (!['developer', 'admin'].includes(role)) return forbidden();
      return json({ generatedAt: '2026-12-23T02:00:00Z', viewerRole: role, catalog: catalogCore, unavailableBlocks: [], gaps: [] });
    }
    if (path === '/api/admin/overview') {
      if (!['developer', 'admin'].includes(role)) return forbidden();
      return json({
        generatedAt: '2026-12-23T02:00:00Z', viewerRole: role,
        catalog: { ...catalogCore, sources: { total: 4, degraded: [], disabled: [] } },
        cloudflare: { available: false, reason: 'test', gaps: [] },
        unavailableBlocks: [], gaps: [],
      });
    }
    if (path === '/api/admin/system') {
      if (role !== 'developer') return forbidden();
      return json({
        generatedAt: '2026-12-23T02:00:00Z', viewerRole: 'developer',
        sessions: { active: 1, total: 1 },
        catalog: { errors: [], providers: { items: [] }, sources: [] },
        cloudflare: { available: false, reason: 'test', gaps: [] },
        unavailableBlocks: [], gaps: [],
      });
    }
    if (path === '/api/admin/storage') {
      if (!['developer', 'admin'].includes(role)) return forbidden();
      return json(storage);
    }
    if (path === '/api/catalog/version') return json({ version: 227, builtAt: null, total: 24528, degraded: [] });
    return json({ ok: true });
  });
}

const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4178', '--strictPort'], { stdio: 'pipe' });
let browser;
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* ждём preview */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  browser = await chromium.launch({ executablePath: chromiumExe(), args: ['--mute-audio'] });

  async function open(role, path, width = 1280) {
    const context = await browser.newContext({
      viewport: { width, height: 900 }, serviceWorkers: 'block',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const seen = [];
    await mock(page, role, seen);
    await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    return { context, page, errors, seen };
  }

  // Developer: каталог, пагинация неоднозначной очереди.
  {
    const { context, page, errors, seen } = await open('developer', '/admin/catalog');
    const text = await page.locator('body').innerText();
    check('developer каталог: очередь неоднозначных видна страницей',
      text.includes('Ручная очередь неоднозначных имён')
      && text.includes('Показано 1–50 из 120'));
    check('developer каталог: запрос ambiguousLimit=50 offset=0',
      seen.some((s) => s.ambiguousLimit === 50 && s.ambiguousOffset === 0));
    await page.getByTestId('admin-voices-ambiguous-next').click();
    await page.waitForTimeout(800);
    const text2 = await page.locator('body').innerText();
    check('пагинация ambiguous: вторая страница 51–100',
      text2.includes('Показано 51–100 из 120')
      && seen.some((s) => s.ambiguousOffset === 50));
    await page.getByTestId('admin-voices-ambiguous-next').click();
    await page.waitForTimeout(800);
    const text3 = await page.locator('body').innerText();
    check('пагинация ambiguous: третья страница 101–120, дальше нельзя',
      text3.includes('Показано 101–120 из 120')
      && await page.getByTestId('admin-voices-ambiguous-next').isDisabled());
    check('developer storage блок в каталоге виден',
      await page.getByTestId('admin-catalog-storage').count() === 1);
    check('developer каталог без pageerror', errors.length === 0, errors.join('; '));
    await context.close();
  }
  // Developer: system + storage.
  {
    const { context, page, errors } = await open('developer', '/admin/system');
    const text = await page.locator('body').innerText();
    check('developer system открывается', text.includes('Система'));
    check('developer system без pageerror', errors.length === 0, errors.join('; '));
    await context.close();
  }
  // Admin: каталог да, system нет.
  {
    const { context, page } = await open('admin', '/admin/catalog');
    check('admin каталог открывается',
      (await page.locator('body').innerText()).includes('Ручная очередь'));
    await context.close();
    const sys = await open('admin', '/admin/system');
    check('admin system недоступен',
      !(await sys.page.locator('body').innerText()).includes('Хранилище каталога'));
    await sys.context.close();
  }
  // Moderator/member: каталог и system закрыты.
  for (const role of ['moderator', 'member']) {
    const { context, page } = await open(role, '/admin/catalog', 390);
    const text = await page.locator('body').innerText();
    check(`${role} без реестра озвучек`, !text.includes('Ручная очередь неоднозначных'));
    await context.close();
  }
} finally {
  await browser?.close();
  preview.kill();
}
console.log(`Итого: ${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
