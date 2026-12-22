// Локальный e2e автоматического прогресса плеера (в CI не запускается):
// перемотка в конец не засчитывает серию, реальное покрытие 85% двигает
// список без перезагрузки, последняя серия завершает тайтл, ручного ввода нет.
// Запуск: npm run build && node tests/player-progress.e2e.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4182';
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
const tinyMp4 = Buffer.from('AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAQvbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAATiAAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAA1l0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAATiAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAKAAAABaAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAE4gAAAgAAABAAAAAALRbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAFAABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAACfG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAjxzdGJsAAAAwHN0c2QAAAAAAAAAAQAAALBhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAKAAWgBIAAAASAAAAAAAAAABFUxhdmM2Mi4yOC4xMDIgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAANmF2Y0MBZAAK/+EAGWdkAAqs5Ao35MBEAAADAAQAAAMAEDxIlEgBAAZo6+Dksiz9+PgAAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAAAAxgAAAAAAAAAGHN0dHMAAAAAAAAAAQAAACgAACAAAAAAYHN0c3MAAAAAAAAAFAAAAAEAAAADAAAABQAAAAcAAAAJAAAACwAAAA0AAAAPAAAAEQAAABMAAAAVAAAAFwAAABkAAAAbAAAAHQAAAB8AAAAhAAAAIwAAACUAAAAnAAAAGGN0dHMAAAAAAAAAAQAAACgAACAAAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAAoAAAAAQAAALRzdHN6AAAAAAAAAAAAAAAoAAAC3wAAAA4AAAAyAAAADgAAADIAAAAOAAAAMgAAAA4AAAAzAAAADgAAADMAAAAOAAAAMwAAAA4AAAAzAAAADgAAADMAAAAOAAAAMwAAAA4AAAAzAAAADgAAADMAAAAOAAAAMwAAAA4AAAAzAAAADgAAADMAAAAOAAAAMwAAAA4AAAAzAAAADgAAADMAAAAOAAAAMwAAAA4AAAAyAAAADgAAABRzdGNvAAAAAAAAAAEAAARfAAAAYnVkdGEAAABabWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAtaWxzdAAAACWpdG9vAAAAHWRhdGEAAAABAAAAAExhdmY2Mi4xMi4xMDIAAAAIZnJlZQAAB8RtZGF0AAACqgYF//+m3EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3JlIDE2NCByMzEwOCAzMWUxOWY5IC0gSC4yNjQvTVBFRy00IEFWQyBjb2RlYyAtIENvcHlsZWZ0IDIwMDMtMjAyMyAtIGh0dHA6Ly93d3cudmlkZW9sYW4ub3JnL3gyNjQuaHRtbCAtIG9wdGlvbnM6IGNhYmFjPTEgcmVmPTMgZGVibG9jaz0xOjA6MCBhbmFseXNlPTB4MzoweDExMyBtZT1oZXggc3VibWU9NyBwc3k9MSBwc3lfcmQ9MS4wMDowLjAwIG1peGVkX3JlZj0xIG1lX3JhbmdlPTE2IGNocm9tYV9tZT0xIHRyZWxsaXM9MSA4eDhkY3Q9MSBjcW09MCBkZWFkem9uZT0yMSwxMSBmYXN0X3Bza2lwPTEgY2hyb21hX3FwX29mZnNldD0tMiB0aHJlYWRzPTMgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz0xIGJfcHlyYW1pZD0wIGJfYWRhcHQ9MSBiX2JpYXM9MCBkaXJlY3Q9MSB3ZWlnaHRiPTEgb3Blbl9nb3A9MCB3ZWlnaHRwPTIga2V5aW50PTIga2V5aW50X21pbj0xIHNjZW5lY3V0PTQwIGludHJhX3JlZnJlc2g9MCByY19sb29rYWhlYWQ9MiByYz1jcmYgbWJ0cmVlPTEgY3JmPTQwLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MToxLjAwAIAAAAAtZYiEAFP//oQfwKWh0QKZRxQLslc6+QvDLNwk7QXP/gduu1uGYLANWADDiF05AAAACkGaJbEEvwAAm4AAAAAuZYiCABb//qcv4FLxuhJkVW5YMI2v9hGLiSBdw9wblZ5CAdze/zrgErABZwwasQAAAApBmiWxBL8AAJuAAAAALmWIhABb//6nL+BS8boSZFVuWDCNr/YRi4kgXcPcG5WeQgHc3v864BKwAWcMGrEAAAAKQZolsQS/AACbgQAAAC5liIIAFv/+py/gUvG6EmRVblgwja/2EYuJIF3D3BuVnkIB3N7/OuASsAFnDBqxAAAACkGaJbEEvwAAm4EAAAAvZYiEAF///r1n5lj1fHLDc6SGG8JX/S6TCMUn3vHZF9r4uOkE65MQATEAD6B/FIAAAAAKQZolsQS/AACbgAAAAC9liIIAF//+vWfmWPV8csNzpIYbwlf9LpMIxSfe8dkX2vi46QTrkxABMQAPoH8UgQAAAApBmiWxBL8AAJuAAAAAL2WIhABf//69Z+ZY9Xxyw3OkhhvCV/0ukwjFJ97x2Rfa+LjpBOuTEAExAA+gfxSAAAAACkGaJbEEvwAAm4EAAAAvZYiCABf//r1n5lj1fHLDc6SGG8JX/S6TCMUn3vHZF9r4uOkE65MQATEAD6B/FIEAAAAKQZolsQS/AACbgQAAAC9liIQAX//+vWfmWPV8csNzpIYbwlf9LpMIxSfe8dkX2vi46QTrkxABMQAPoH8UgAAAAApBmiWxBL8AAJuAAAAAL2WIggAX//69Z+ZY9Xxyw3OkhhvCV/0ukwjFJ97x2Rfa+LjpBOuTEAExAA+gfxSBAAAACkGaJbEEvwAAm4AAAAAvZYiEAF///r1n5lj1fHLDc6SGG8JX/S6TCMUn3vHZF9r4uOkE65MQATEAD6B/FIAAAAAKQZolsQS/AACbgQAAAC9liIIAF//+vWfmWPV8csNzpIYbwlf9LpMIxSfe8dkX2vi46QTrkxABMQAPoH8UgAAAAApBmiWxBL8AAJuBAAAAL2WIhABf//69Z+ZY9Xxyw3OkhhvCV/0ukwjFJ97x2Rfa+LjpBOuTEAExAA+gfxSBAAAACkGaJbEEvwAAm4AAAAAvZYiCABf//r1n5lj1fHLDc6SGG8JX/S6TCMUn3vHZF9r4uOkE65MQATEAD6B/FIEAAAAKQZolsQS/AACbgAAAAC9liIQAX//+vWfmWPV8csNzpIYbwlf9LpMIxSfe8dkX2vi46QTrkxABMQAPoH8UgQAAAApBmiWxBL8AAJuBAAAAL2WIggAX//69Z+ZY9Xxyw3OkhhvCV/0ukwjFJ97x2Rfa+LjpBOuTEAExAA+gfxSAAAAACkGaJbEEvwAAm4AAAAAvZYiEAF///r1n5lj1fHLDc6SGG8JX/S6TCMUn3vHZF9r4uOkE65MQATEAD6B/FIEAAAAKQZolsQS/AACbgAAAAC9liIIAF//+vWfmWPV8csNzpIYbwlf9LpMIxSfe8dkX2vi46QTrkxABMQAPoH8UgQAAAApBmiWxBL8AAJuAAAAAL2WIhABf//69Z+ZY9Xxyw3OkhhvCV/0ukwjFJ97x2Rfa+LjpBOuTEAExAA+gfxSBAAAACkGaJbEEvwAAm4EAAAAuZYiCABb//qcv4FLxuhJkVW5YMI2v9hGLiSBdw9wblZ5CAdze/zrgErABZwwasQAAAApBmiWxBL8AAJuB', 'base64');
const me = { id: 'u1', username: 'member', displayName: 'Участник', avatarUrl: null, role: 'member' };
const title = {
  shikimoriId: 52991, titles: { ru: 'Фрирен', en: 'Frieren', original: null },
  posterUrl: null, year: 2023, type: 'tv', genres: ['Драма'], rating: 9.31,
  status: 'released', episodes: 2, episodesAired: 2, nextEpisodeAt: null,
  description: 'Описание.', releases: [],
  voices: [{ id: 'v1', name: 'Студийная', episodeCount: 2 }],
};
let entry = null;
const progressRequests = [];
const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4182', '--strictPort'], { stdio: 'pipe' });
let browser;
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  browser = await chromium.launch({ executablePath: chromiumExe(), args: ['--mute-audio'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((user) => {
    localStorage.setItem('anhub.session', JSON.stringify({ sessionToken: 'e2e-token', user }));
    localStorage.setItem('anhub.settings', JSON.stringify({ autoNextEpisode: false }));
  }, me);
  await page.route('https://api.aniskip.com/**', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ found: false, results: [] }),
  }));
  await page.route('https://cdn.example/**', (route) => {
    const range = route.request().headers().range;
    const match = range && /bytes=(\d+)-(\d*)/.exec(range);
    if (match) {
      const start = Number(match[1]);
      const end = match[2] ? Math.min(Number(match[2]), tinyMp4.length - 1) : tinyMp4.length - 1;
      return route.fulfill({ status: 206, contentType: 'video/mp4', headers: {
        'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${tinyMp4.length}`,
        'content-length': String(end - start + 1),
      }, body: tinyMp4.subarray(start, end + 1) });
    }
    return route.fulfill({ status: 200, contentType: 'video/mp4', headers: {
      'accept-ranges': 'bytes', 'content-length': String(tinyMp4.length),
    }, body: tinyMp4 });
  });
  await page.route('https://anhub-gateway.0n26.workers.dev/**', async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const json = (body, status = 200) => route.fulfill({
      status, contentType: 'application/json', body: JSON.stringify(body),
    });
    if (url.pathname === '/api/me') return json({ user: me });
    if (url.pathname === '/api/catalog/title/52991') return json({ version: 1, title });
    if (url.pathname === '/api/catalog/title/52991/voice/v1/episodes') {
      return json({ episodes: [1, 2].map((number) => ({ number })) });
    }
    if (url.pathname === '/api/catalog/title/52991/stream') {
      const episode = Number(url.searchParams.get('episode'));
      return json({ streams: [{ url: `https://cdn.example/ep-${episode}.mp4`, type: 'mp4', quality: 720, label: '720p' }] });
    }
    if (url.pathname === '/api/me/lists/52991/progress' && method === 'POST') {
      const body = JSON.parse(route.request().postData() ?? '{}');
      progressRequests.push(body);
      const episodes = Math.max(entry?.episodes ?? 0, Math.min(body.episode, body.totalEpisodes ?? body.episode));
      entry = { shikimoriId: 52991, episodes, score: entry?.score ?? null,
        status: body.totalEpisodes && episodes >= body.totalEpisodes ? 'completed' : 'watching' };
      return json({ entry, changed: true });
    }
    if (url.pathname === '/api/me/lists/52991') {
      if (method === 'PUT') {
        const patch = JSON.parse(route.request().postData() ?? '{}');
        entry = { shikimoriId: 52991, episodes: entry?.episodes ?? 0, score: null, ...patch };
        return json({ entry });
      }
      return json({ entry });
    }
    if (url.pathname.endsWith('/characters')) return json({ status: 'empty', retryable: false, characters: [] });
    if (url.pathname.endsWith('/community-summary')) {
      return json({ titleId: 52991, reviews: { total: 0, recommended: 0, notRecommended: 0 }, comments: { total: 0 } });
    }
    return json({ ok: true });
  });
  const openTitle = async () => {
    await page.goto(`${BASE}/anime/52991`, { waitUntil: 'networkidle' });
    await page.getByTestId('episodes-menu-trigger').waitFor({ timeout: 10000 });
    await page.waitForFunction(() => {
      const video = document.querySelector('.player-video');
      return video && video.readyState >= 1 && video.duration > 0;
    }, null, { timeout: 10000 });
  };
  const playFast = () => page.evaluate(async () => {
    const video = document.querySelector('.player-video');
    video.muted = true;
    video.playbackRate = 4;
    await video.play();
  });

  await openTitle();
  check('manual episodes input absent', await page.locator('#list-episodes').count() === 0);
  await page.evaluate(async () => {
    const video = document.querySelector('.player-video');
    video.muted = true;
    video.currentTime = video.duration * 0.9;
    await video.play();
  });
  await page.waitForTimeout(3500);
  check('seek to end does not report progress', progressRequests.length === 0,
    JSON.stringify(progressRequests));

  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.removeItem('anhub.watch.52991'));
  await openTitle();
  await playFast();
  await page.waitForFunction(() => document.querySelector('[data-testid="list-progress"]')
    ?.textContent?.includes('1 из 2'), null, { timeout: 10000 }).catch(() => null);
  check('85% real coverage reports episode 1', progressRequests.length === 1
    && progressRequests[0].episode === 1 && progressRequests[0].watchedRatio >= 0.85,
    JSON.stringify(progressRequests));
  check('list updates without reload', (await page.getByTestId('list-progress').textContent() ?? '')
    .includes('1 из 2'));

  await page.locator('.player-frame').hover();
  await page.getByTestId('episode-next').click({ force: true });
  await page.waitForFunction(() => document.querySelector('[data-testid="episodes-menu-trigger"]')
    ?.textContent?.includes('Серия 2 из 2'), null, { timeout: 10000 });
  await page.waitForFunction(() => {
    const video = document.querySelector('.player-video');
    return video && video.readyState >= 1 && video.duration > 0;
  }, null, { timeout: 10000 });
  await playFast();
  await page.waitForFunction(() => document.querySelector('[data-testid="list-progress"]')
    ?.textContent?.includes('2 из 2'), null, { timeout: 10000 }).catch(() => null);
  check('last episode completes title', progressRequests.length === 2
    && progressRequests[1].episode === 2 && progressRequests[1].totalEpisodes === 2
    && entry.status === 'completed', JSON.stringify({ progressRequests, entry }));
  check('no page errors', errors.length === 0, errors.join(' | '));
} finally {
  await browser?.close().catch(() => undefined);
  preview.kill();
}
const passed = results.filter(Boolean).length;
console.log(`player-progress e2e: ${passed}/${results.length}`);
if (passed !== results.length) process.exit(1);
