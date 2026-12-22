// Локальный e2e блока цены фазы и шардов в админке (0N2-718).
// В CI не запускается: UI e2e только локально по правилам проекта.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4178';
const SHOTS = process.env.PHASE_SHOTS || '';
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
const phase = {
  mode: 'enumeration', checked: 1500, unchanged: 1490, changed: 10,
  newLinks: 3, queueRechecked: 5, metaFetched: 12, descriptions: 12,
  kvWrites: 6, subrequests: 31, at: '2026-12-23T00:17:00.000Z',
};
const shards = [
  { dataset: 'index', shards: 3, bytes: 20828289, entries: 24528, legacyBytes: 20829433, previousGeneration: true },
  { dataset: 'meta', shards: 2, bytes: 13443077, entries: 24744, legacyBytes: 13443077, previousGeneration: false },
  { dataset: 'releases', shards: 2, bytes: 10499031, entries: 24744, legacyBytes: 10499030, previousGeneration: true },
  { dataset: 'voicekeys', shards: 2, bytes: 120000, entries: 1292, legacyBytes: null, previousGeneration: false },
];
let withBlock = true;
function catalogCore() {
  return {
    snapshot: {
      present: true, version: 224, builtAt: '2026-12-23T00:17:00.000Z',
      ageSeconds: 60, titles: 24528, releases: 39478, titlesWithoutReleases: 0,
      sources: [], degraded: [], stats: null, byStatus: [], byType: [],
      ...(withBlock ? { phase, shards } : {}),
    },
    completeness: null,
    voices: { distinct: 306, releasesWithVoice: 1000, top: [], registry: null },
    matching: {
      queue: { total: 0, pending: 0, resolved: 0, rejected: 0, bySource: [] },
      links: { total: 0, auto: 0, manual: 0, distinctTitles: 0, avgConfidence: null, bySource: [] },
    },
    sources: [], providers: { items: [] }, errors: [],
  };
}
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
      generatedAt: '2026-12-23T12:00:00.000Z', mirror: 'unknown', identity: null,
      policy: { channel: 'stable', latestVersion: '2.39.0', latestBuildId: 'b', minimumVersion: null, minimumApiContract: 1, criticality: null, message: null, bannedBuilds: [], revision: 1, updatedAt: '2026-12-23T10:00:00.000Z', updatedBy: 'developer' },
      decision: { compatible: true, forceUpdate: false, reason: 'compatible', criticality: null, message: null },
    });
    if (path === '/api/admin/badges') return json({ matchingPending: 0, reportsOpen: 0, catalogDegraded: 0, systemErrors: 0, unavailableBlocks: [] });
    if (path === '/api/admin/catalog') {
      if (!['developer', 'admin'].includes(role)) return json({ error: { code: 'forbidden', message: 'x' } }, 403);
      return json({ generatedAt: '2026-12-23T12:00:00.000Z', viewerRole: role, catalog: catalogCore(), unavailableBlocks: [], gaps: [] });
    }
    if (path === '/api/catalog/version') return json({ version: 224, builtAt: null, total: 0, degraded: [] });
    return json({ ok: true });
  });
}
const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4178', '--strictPort'], { stdio: 'pipe' });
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
      check(`${label}/${theme} блок фазы виден`,
        await page.getByTestId('admin-phase-shards').count() === 1);
      check(`${label}/${theme} таблица шардов видна`,
        await page.getByTestId('admin-shards-table').count() === 1);
      const text = await page.locator('body').innerText();
      check(`${label}/${theme} цена фазы видна`,
        text.includes('KV writes 6') && text.includes('подзапросов 31 из 50'));
      check(`${label}/${theme} наборы и поколение видны`,
        text.includes('Карта озвучек') && text.includes('есть, откат доступен')
        && text.includes('гейт стабильности шардов не пройден'));
      const overflow = await page.evaluate(() =>
        document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
      check(`${label}/${theme} без горизонтального overflow`, !overflow);
      if (SHOTS) await page.screenshot({ path: join(SHOTS, `admin-phase-${label}-${theme}.png`) });
      check(`${label}/${theme} без pageerror`, errors.length === 0, errors.join('; '));
      await context.close();
    }
  }
  // Старый backend без блока: честное пустое состояние.
  withBlock = false;
  const emptyContext = await browser.newContext({
    viewport: { width: 390, height: 844 }, serviceWorkers: 'block',
  });
  const emptyPage = await emptyContext.newPage();
  await mock(emptyPage, 'admin');
  await emptyPage.goto(`${BASE}/admin/catalog`, { waitUntil: 'domcontentloaded' });
  await emptyPage.waitForTimeout(900);
  check('старый backend: пустое состояние блока',
    await emptyPage.getByTestId('admin-phase-shards-empty').count() === 1);
  await emptyContext.close();
  // moderator блок не получает.
  withBlock = true;
  const modContext = await browser.newContext({
    viewport: { width: 390, height: 844 }, serviceWorkers: 'block',
  });
  const modPage = await modContext.newPage();
  await mock(modPage, 'moderator');
  await modPage.goto(`${BASE}/admin/catalog`, { waitUntil: 'domcontentloaded' });
  await modPage.waitForTimeout(900);
  check('moderator без блока фазы и шардов',
    await modPage.getByTestId('admin-phase-shards').count() === 0);
  await modContext.close();
} finally {
  await browser?.close();
  preview.kill();
}
console.log(`Итого: ${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
