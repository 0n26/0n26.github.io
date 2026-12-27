// Локальная регрессия: медленный ответ старого маршрута не подменяет новый.
// npm run build && CHROMIUM_EXE=/path/to/chromium node tests/entity-navigation-race.e2e.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const BASE = 'http://localhost:4195';
const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4195', '--strictPort'], { stdio: 'pipe' });
function chromiumExe() {
  if (process.env.CHROMIUM_EXE) return process.env.CHROMIUM_EXE;
  const root = join(process.env.HOME, '.cache/ms-playwright');
  for (const dir of readdirSync(root).filter((d) => d.startsWith('chromium-')).sort().reverse()) {
    const exe = join(root, dir, 'chrome-linux64/chrome');
    if (existsSync(exe)) return exe;
  }
  throw new Error('Chromium не найден, задайте CHROMIUM_EXE');
}
const user = { id: 'viewer', username: 'viewer', avatarUrl: null, role: 'member' };
const title = (id) => ({ shikimoriId: id, titles: { ru: `Тайтл ${id}`, en: null, original: null }, posterUrl: null, year: 2023, type: 'tv', genres: [], rating: 8, status: 'released', episodes: 12, episodesAired: 12, nextEpisodeAt: null, description: 'Описание', releases: [], voices: [] });
let browser;
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* wait */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  browser = await chromium.launch({ executablePath: chromiumExe() });
  const page = await browser.newPage({ serviceWorkers: 'block' });
  await page.addInitScript((u) => localStorage.setItem('anhub.session', JSON.stringify({ sessionToken: 'fixture-token', user: u })), user);
  let releaseSlow;
  let slowFinished;
  let doneSlow;
  const delayNext = () => {
    slowFinished = new Promise((resolve) => { doneSlow = resolve; });
    return new Promise((resolve) => { releaseSlow = resolve; });
  };
  let slow = delayNext();
  await page.route('https://anhub-gateway.0n26.workers.dev/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/api/me') return json({ user });
    const t = /^\/api\/catalog\/title\/(\d+)$/.exec(path);
    if (t) {
      if (t[1] === '100') { await slow; await json({ version: 1, title: title(100) }); doneSlow(); return; }
      return json({ version: 1, title: title(Number(t[1])) });
    }
    const m = /^\/api\/members\/(first|second)\/profile$/.exec(path);
    if (m) {
      const body = { profile: { card: { id: m[1], username: m[1], role: 'member' }, sections: {} } };
      if (m[1] === 'first') { await slow; await json(body); doneSlow(); return; }
      return json(body);
    }
    return json({ error: { code: 'not_found' } }, 404);
  });
  const navigate = (path) => page.evaluate((p) => { history.pushState(null, '', p); window.dispatchEvent(new PopStateEvent('popstate')); }, path);
  let requested = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/catalog/title/100');
  await page.goto(`${BASE}/anime/100`, { waitUntil: 'domcontentloaded' });
  await requested;
  await navigate('/anime/101');
  await page.getByRole('heading', { name: 'Тайтл 101', exact: true }).waitFor();
  releaseSlow(); await slowFinished; await page.waitForTimeout(300);
  assert.match(page.url(), /\/anime\/101$/);
  assert.equal(await page.locator('h1.page-title').textContent(), 'Тайтл 101');
  assert.equal(await page.title(), 'Тайтл 101 — AnHub');
  console.log('PASS title navigation ignores delayed response');
  slow = delayNext();
  requested = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/members/first/profile');
  await navigate('/members/first'); await requested;
  await navigate('/members/second');
  await page.waitForFunction(() => document.title === 'second — AnHub');
  releaseSlow(); await slowFinished; await page.waitForTimeout(300);
  assert.match(page.url(), /\/members\/second$/);
  assert.equal(await page.title(), 'second — AnHub');
  console.log('PASS member navigation ignores delayed response');
} finally { await browser?.close(); preview.kill(); }
