// Локальный e2e предохранителя реестра и burn-down квот (0N2-683).
// В CI не запускается: UI e2e только локально по правилам проекта.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4177';
const SHOTS = process.env.BUDGET_SHOTS || '';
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
const registrySummary = {
  studios: 297, tracks: 306, dubTracks: 270, subsTracks: 36, ambiguous: 4,
  checkedTitles: 1200, titlesTotal: 24528, coveragePercent: 4.9,
  degradedTitles: 2, degraded: true, lastCheckedAt: '2026-12-23T01:00:00Z',
  cycle: 1, lastBatchMs: 900, listedTitleVoices: 65048,
  playableTitleVoices: 64000, episodes: 65048,
  budget: {
    day: '2026-12-23', mode: 'paused', rowsReadUsed: 120000,
    rowsReadLimit: 400000, rowsWrittenUsed: 40000, rowsWrittenLimit: 40000,
    titlesToday: 1140, pausedUntil: '2026-12-24T00:00:00Z',
    projectedExhaustionAt: '2026-12-23T20:00:00Z', avgRowsWrittenPerTitle: 3,
    avgRowsReadPerTitle: 2, unchangedTitlesToday: 900, batchCeiling: 10,
  },
};
const cloudflare = {
  available: true, generatedAt: '2026-12-23T12:00:00Z', stale: false, reason: null,
  period: { from: '2026-12-22T12:00:00Z', to: '2026-12-23T12:00:00Z' },
  tokenExpiresAt: null,
  summary: {
    workersRequests: 20000, accountWorkersRequests: 25000, workersErrors: 3,
    workersSubrequests: 9000, workersScheduled: 720, workersScheduledErrors: 0,
    kvReads: 3000, kvWrites: 160, kvDeletes: 20, kvLists: 12,
    d1RowsRead: 900000, d1RowsWritten: 45000, d1ReadQueries: 4000,
    d1WriteQueries: 3000, pagesRequests: null,
  },
  burnDown: {
    day: '2026-12-23', dayFraction: 0.5,
    quotas: [
      { key: 'workersRequests', used: 25000, limit: 100000, percent: 25, projected: 50000, projectedPercent: 50, alertLevel: 'watch' },
      { key: 'kvWrites', used: 400, limit: 1000, percent: 40, projected: 800, projectedPercent: 80, alertLevel: 'warning' },
      { key: 'd1RowsWritten', used: 45000, limit: 100000, percent: 45, projected: 90000, projectedPercent: 90, alertLevel: 'critical' },
    ],
  },
  workers: [], kv: [], d1: [], pages: [], unavailableBlocks: [], gaps: [],
};
const catalogCore = {
  snapshot: { present: true, version: 10, builtAt: '2026-12-23T10:00:00Z', ageSeconds: 60, titles: 24528, releases: 39445, titlesWithoutReleases: 0, sources: [], degraded: [], stats: null, byStatus: [], byType: [] },
  completeness: null,
  voices: { distinct: 306, releasesWithVoice: 1000, top: [], registry: registrySummary },
  matching: { queue: { total: 0, pending: 0, resolved: 0, rejected: 0, bySource: [] }, links: { total: 0, auto: 0, manual: 0, distinctTitles: 0, avgConfidence: null, bySource: [] } },
  sources: [], providers: { items: [] }, errors: [],
};

async function mock(page, role) {
  const user = { id: 'u1', username: role, avatarUrl: null, role };
  await page.addInitScript((u) => {
    localStorage.setItem('anhub.session', JSON.stringify({ sessionToken: 't', user: u }));
  }, user);
  await page.route('https://anhub-gateway.0n26.workers.dev/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({
      status, contentType: 'application/json',
      headers: { 'access-control-allow-origin': BASE }, body: JSON.stringify(body),
    });
    if (path === '/api/me') return json({ user });
    if (path === '/api/client/policy/check') return json({
      generatedAt: '2026-12-23T12:00:00Z', mirror: 'unknown', identity: null,
      policy: { channel: 'stable', latestVersion: '2.37.0', latestBuildId: 'b', minimumVersion: null, minimumApiContract: 1, criticality: null, message: null, bannedBuilds: [], revision: 1, updatedAt: '2026-12-23T10:00:00Z', updatedBy: 'developer' },
      decision: { compatible: true, forceUpdate: false, reason: 'compatible', criticality: null, message: null },
    });
    if (path === '/api/admin/badges') return json({ matchingPending: 0, reportsOpen: 0, catalogDegraded: 0, systemErrors: 0, unavailableBlocks: [] });
    if (path === '/api/admin/catalog/voices') {
      if (!['developer', 'admin'].includes(role)) return json({ error: { code: 'forbidden', message: 'x' } }, 403);
      return json({ generatedAt: '2026-12-23T12:00:00Z', summary: registrySummary, items: [], total: 0, limit: 50, offset: 0, page: 1, totalPages: 1, ambiguousItems: [] });
    }
    if (path === '/api/admin/catalog') {
      if (!['developer', 'admin'].includes(role)) return json({ error: { code: 'forbidden', message: 'x' } }, 403);
      return json({ generatedAt: '2026-12-23T12:00:00Z', viewerRole: role, catalog: catalogCore, unavailableBlocks: [], gaps: [] });
    }
    if (path === '/api/admin/overview') {
      if (!['developer', 'admin'].includes(role)) return json({ error: { code: 'forbidden', message: 'x' } }, 403);
      return json({ generatedAt: '2026-12-23T12:00:00Z', viewerRole: role, catalog: { ...catalogCore, sources: { total: 4, degraded: [], disabled: [] } }, cloudflare, unavailableBlocks: [], gaps: [] });
    }
    if (path === '/api/catalog/version') return json({ version: 10, builtAt: null, total: 0, degraded: [] });
    return json({ ok: true });
  });
}

const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4177', '--strictPort'], { stdio: 'pipe' });
let browser;
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* ждём */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  browser = await chromium.launch({ executablePath: chromiumExe(), args: ['--mute-audio'] });
  for (const [label, width, height] of [['desktop', 1280, 900], ['mobile', 390, 844]]) {
    for (const theme of ['dark', 'light']) {
      const context = await browser.newContext({
        viewport: { width, height }, serviceWorkers: 'block', colorScheme: theme,
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.addInitScript((t) => localStorage.setItem('anhub-theme', t), theme);
      await mock(page, 'developer');
      await page.goto(`${BASE}/admin/catalog`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(900);
      const paused = page.getByTestId('admin-voices-budget-paused');
      check(`${label}/${theme} пауза реестра видна`, await paused.count() === 1);
      const text = await page.locator('body').innerText();
      check(`${label}/${theme} бюджет D1 виден`, text.includes('40') && text.includes('Предохранитель реестра'));
      check(`${label}/${theme} цена тайтла и неизменные видны`,
        text.includes('неизменных 900') && text.includes('строк записи и ~2 чтения')
        && text.includes('батч до 10'));
      if (SHOTS) await page.screenshot({ path: join(SHOTS, `admin-budget-${label}-${theme}.png`), fullPage: false });
      await page.goto(`${BASE}/admin`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(900);
      check(`${label}/${theme} burn-down виден`,
        await page.getByTestId('admin-quota-burndown').count() === 1);
      check(`${label}/${theme} алерт квоты виден`,
        await page.getByTestId('admin-quota-alert').count() === 1);
      if (SHOTS) await page.screenshot({ path: join(SHOTS, `admin-burndown-${label}-${theme}.png`), fullPage: false });
      check(`${label}/${theme} без pageerror`, errors.length === 0, errors.join('; '));
      await context.close();
    }
  }
  // moderator не получает системные данные
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  await mock(page, 'moderator');
  await page.goto(`${BASE}/admin/catalog`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);
  check('moderator без бюджета реестра',
    await page.getByTestId('admin-voices-budget-paused').count() === 0);
  await context.close();
} finally {
  await browser?.close();
  preview.kill();
}
console.log(`Итого: ${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
