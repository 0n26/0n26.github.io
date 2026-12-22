// Локальный e2e автоперехода плеера (в CI не запускается): ended при
// включённой настройке открывает следующую серию (прежнее поведение),
// выключенная в профиле останавливает плеер без предзагрузки, ручной
// переход работает, настройка переживает перезагрузку.
// Gateway и потоки замоканны, сессия подставлена.
// Запуск: npm run build && node tests/player-autoplay.e2e.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4181';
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
  throw new Error('Chromium не найден в ~/.cache/ms-playwright, задайте CHROMIUM_EXE');
}

// Однотонный 20-секундный mp4 для мок-потоков (как в focus.e2e).
const tinyMp4 = Buffer.from('AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAQvbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAATiAAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAA1l0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAATiAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAKAAAABaAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAE4gAAAgAAABAAAAAALRbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAFAABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAACfG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAjxzdGJsAAAAwHN0c2QAAAAAAAAAAQAAALBhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAKAAWgBIAAAASAAAAAAAAAABFUxhdmM2Mi4yOC4xMDIgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAANmF2Y0MBZAAK/+EAGWdkAAqs5Ao35MBEAAADAAQAAAMAEDxIlEgBAAZo6+Dksiz9+PgAAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAAAAxgAAAAAAAAAGHN0dHMAAAAAAAAAAQAAACgAACAAAAAAYHN0c3MAAAAAAAAAFAAAAAEAAAADAAAABQAAAAcAAAAJAAAACwAAAA0AAAAPAAAAEQAAABMAAAAVAAAAFwAAABkAAAAbAAAAHQAAAB8AAAAhAAAAIwAAACUAAAAnAAAAGGN0dHMAAAAAAAAAAQAAACgAACAAAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAAoAAAAAQAAALRzdHN6AAAAAAAAAAAAAAAoAAAC3wAAAA4AAAAyAAAADgAAADIAAAAOAAAAMgAAAA4AAAAzAAAADgAAADMAAAAOAAAAMwAAAA4AAAAzAAAADgAAADMAAAAOAAAAMwAAAA4AAAAzAAAADgAAADMAAAAOAAAAMwAAAA4AAAAzAAAADgAAADMAAAAOAAAAMwAAAA4AAAAzAAAADgAAADMAAAAOAAAAMwAAAA4AAAAyAAAADgAAABRzdGNvAAAAAAAAAAEAAARfAAAAYnVkdGEAAABabWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAtaWxzdAAAACWpdG9vAAAAHWRhdGEAAAABAAAAAExhdmY2Mi4xMi4xMDIAAAAIZnJlZQAAB8RtZGF0AAACqgYF//+m3EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3JlIDE2NCByMzEwOCAzMWUxOWY5IC0gSC4yNjQvTVBFRy00IEFWQyBjb2RlYyAtIENvcHlsZWZ0IDIwMDMtMjAyMyAtIGh0dHA6Ly93d3cudmlkZW9sYW4ub3JnL3gyNjQuaHRtbCAtIG9wdGlvbnM6IGNhYmFjPTEgcmVmPTMgZGVibG9jaz0xOjA6MCBhbmFseXNlPTB4MzoweDExMyBtZT1oZXggc3VibWU9NyBwc3k9MSBwc3lfcmQ9MS4wMDowLjAwIG1peGVkX3JlZj0xIG1lX3JhbmdlPTE2IGNocm9tYV9tZT0xIHRyZWxsaXM9MSA4eDhkY3Q9MSBjcW09MCBkZWFkem9uZT0yMSwxMSBmYXN0X3Bza2lwPTEgY2hyb21hX3FwX29mZnNldD0tMiB0aHJlYWRzPTMgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz0xIGJfcHlyYW1pZD0wIGJfYWRhcHQ9MSBiX2JpYXM9MCBkaXJlY3Q9MSB3ZWlnaHRiPTEgb3Blbl9nb3A9MCB3ZWlnaHRwPTIga2V5aW50PTIga2V5aW50X21pbj0xIHNjZW5lY3V0PTQwIGludHJhX3JlZnJlc2g9MCByY19sb29rYWhlYWQ9MiByYz1jcmYgbWJ0cmVlPTEgY3JmPTQwLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MToxLjAwAIAAAAAtZYiEAFP//oQfwKWh0QKZRxQLslc6+QvDLNwk7QXP/gduu1uGYLANWADDiF05AAAACkGaJbEEvwAAm4AAAAAuZYiCABb//qcv4FLxuhJkVW5YMI2v9hGLiSBdw9wblZ5CAdze/zrgErABZwwasQAAAApBmiWxBL8AAJuAAAAALmWIhABb//6nL+BS8boSZFVuWDCNr/YRi4kgXcPcG5WeQgHc3v864BKwAWcMGrEAAAAKQZolsQS/AACbgQAAAC5liIIAFv/+py/gUvG6EmRVblgwja/2EYuJIF3D3BuVnkIB3N7/OuASsAFnDBqxAAAACkGaJbEEvwAAm4EAAAAvZYiEAF///r1n5lj1fHLDc6SGG8JX/S6TCMUn3vHZF9r4uOkE65MQATEAD6B/FIAAAAAKQZolsQS/AACbgAAAAC9liIIAF//+vWfmWPV8csNzpIYbwlf9LpMIxSfe8dkX2vi46QTrkxABMQAPoH8UgQAAAApBmiWxBL8AAJuAAAAAL2WIhABf//69Z+ZY9Xxyw3OkhhvCV/0ukwjFJ97x2Rfa+LjpBOuTEAExAA+gfxSAAAAACkGaJbEEvwAAm4EAAAAvZYiCABf//r1n5lj1fHLDc6SGG8JX/S6TCMUn3vHZF9r4uOkE65MQATEAD6B/FIEAAAAKQZolsQS/AACbgQAAAC9liIQAX//+vWfmWPV8csNzpIYbwlf9LpMIxSfe8dkX2vi46QTrkxABMQAPoH8UgAAAAApBmiWxBL8AAJuAAAAAL2WIggAX//69Z+ZY9Xxyw3OkhhvCV/0ukwjFJ97x2Rfa+LjpBOuTEAExAA+gfxSBAAAACkGaJbEEvwAAm4AAAAAvZYiEAF///r1n5lj1fHLDc6SGG8JX/S6TCMUn3vHZF9r4uOkE65MQATEAD6B/FIAAAAAKQZolsQS/AACbgQAAAC9liIIAF//+vWfmWPV8csNzpIYbwlf9LpMIxSfe8dkX2vi46QTrkxABMQAPoH8UgAAAAApBmiWxBL8AAJuBAAAAL2WIhABf//69Z+ZY9Xxyw3OkhhvCV/0ukwjFJ97x2Rfa+LjpBOuTEAExAA+gfxSBAAAACkGaJbEEvwAAm4AAAAAvZYiCABf//r1n5lj1fHLDc6SGG8JX/S6TCMUn3vHZF9r4uOkE65MQATEAD6B/FIEAAAAKQZolsQS/AACbgAAAAC9liIQAX//+vWfmWPV8csNzpIYbwlf9LpMIxSfe8dkX2vi46QTrkxABMQAPoH8UgQAAAApBmiWxBL8AAJuBAAAAL2WIggAX//69Z+ZY9Xxyw3OkhhvCV/0ukwjFJ97x2Rfa+LjpBOuTEAExAA+gfxSAAAAACkGaJbEEvwAAm4AAAAAvZYiEAF///r1n5lj1fHLDc6SGG8JX/S6TCMUn3vHZF9r4uOkE65MQATEAD6B/FIEAAAAKQZolsQS/AACbgAAAAC9liIIAF//+vWfmWPV8csNzpIYbwlf9LpMIxSfe8dkX2vi46QTrkxABMQAPoH8UgQAAAApBmiWxBL8AAJuAAAAAL2WIhABf//69Z+ZY9Xxyw3OkhhvCV/0ukwjFJ97x2Rfa+LjpBOuTEAExAA+gfxSBAAAACkGaJbEEvwAAm4EAAAAuZYiCABb//qcv4FLxuhJkVW5YMI2v9hGLiSBdw9wblZ5CAdze/zrgErABZwwasQAAAApBmiWxBL8AAJuB', 'base64');
const me = { id: 'u1', username: 'member', displayName: 'Участник', avatarUrl: null, role: 'member' };
const title = {
  shikimoriId: 52991,
  titles: { ru: 'Фрирен', en: 'Frieren', original: null },
  posterUrl: null, year: 2023, type: 'tv', genres: ['Драма'], rating: 9.31,
  status: 'released', episodes: 3, episodesAired: 3, nextEpisodeAt: null,
  description: 'Описание тайтла для проверки автоперехода плеера.',
  releases: [], voices: [{ id: 'v1', name: 'Студийная', episodeCount: 3 }],
};
// Номера серий, чьи потоки запрашивал плеер: предзагрузка и автопереход
// видны здесь, а не по косвенным признакам.
let streamRequests = [];

const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4181', '--strictPort'], {
  stdio: 'pipe',
});
let browser;
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* ждём */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  browser = await chromium.launch({ executablePath: chromiumExe(), args: ['--mute-audio'] });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 }, serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((user) => {
    if (!localStorage.getItem('anhub.session')) {
      localStorage.setItem('anhub.session', JSON.stringify({ sessionToken: 'e2e-token', user }));
    }
  }, me);
  await page.route('https://api.aniskip.com/**', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ found: false, results: [] }),
  }));
  await page.route('https://cdn.example/**', (route) => {
    const range = route.request().headers().range;
    const match = range && /bytes=(\d+)-(\d*)/.exec(range);
    if (match) {
      const start = Number(match[1]);
      const end = match[2] ? Math.min(Number(match[2]), tinyMp4.length - 1) : tinyMp4.length - 1;
      return route.fulfill({
        status: 206, contentType: 'video/mp4',
        headers: {
          'accept-ranges': 'bytes',
          'content-range': `bytes ${start}-${end}/${tinyMp4.length}`,
          'content-length': String(end - start + 1),
        },
        body: tinyMp4.subarray(start, end + 1),
      });
    }
    return route.fulfill({
      status: 200, contentType: 'video/mp4',
      headers: { 'accept-ranges': 'bytes', 'content-length': String(tinyMp4.length) },
      body: tinyMp4,
    });
  });
  await page.route('https://anhub-gateway.0n26.workers.dev/**', async (route) => {
    const url = new URL(route.request().url());
    const json = (body, status = 200) => route.fulfill({
      status, contentType: 'application/json', body: JSON.stringify(body),
    });
    if (url.pathname === '/api/me') return json({ user: me });
    if (url.pathname === '/api/me/profile') return json({ profile: null });
    if (url.pathname === '/api/catalog/version') {
      return json({ version: 1, builtAt: null, total: 1, degraded: [] });
    }
    if (url.pathname === '/api/catalog/snapshot') {
      return json({ version: 1, builtAt: null, total: 1, degraded: [], part: 0, parts: 1, items: [title] });
    }
    if (url.pathname === '/api/catalog/index' || url.pathname === '/api/catalog/search') {
      return json({ version: 1, builtAt: null, total: 1, limit: 60, offset: 0, items: [title] });
    }
    if (url.pathname === '/api/catalog/title/52991') return json({ version: 1, title });
    if (url.pathname === '/api/catalog/title/52991/voice/v1/episodes') {
      return json({ episodes: [1, 2, 3].map((number) => ({ number })) });
    }
    if (url.pathname === '/api/catalog/title/52991/stream') {
      const episode = Number(url.searchParams.get('episode'));
      streamRequests.push(episode);
      return json({
        streams: [{ url: `https://cdn.example/ep-${episode}.mp4`, type: 'mp4', quality: 720, label: '720p' }],
      });
    }
    if (url.pathname.endsWith('/characters')) return json({ status: 'empty', retryable: false, characters: [] });
    if (url.pathname.endsWith('/community-summary')) {
      return json({ titleId: 52991, reviews: { total: 0, recommended: 0, notRecommended: 0 }, comments: { total: 0 } });
    }
    return json({ ok: true });
  });

  const episodeTrigger = () => page.getByTestId('episodes-menu-trigger').textContent();
  const openTitle = async () => {
    await page.goto(`${BASE}/anime/52991`, { waitUntil: 'networkidle' });
    await page.getByTestId('episodes-menu-trigger').waitFor({ timeout: 10000 });
    await page.waitForFunction(() => {
      const video = document.querySelector('.player-video');
      return video && video.readyState >= 1 && video.duration > 0;
    }, null, { timeout: 10000 });
  };
  const playToEnd = async () => {
    await page.evaluate(async () => {
      const video = document.querySelector('.player-video');
      video.muted = true;
      video.currentTime = video.duration - 0.4;
      await video.play();
    });
  };
  const resetWatch = () => page.evaluate(() => {
    localStorage.removeItem('anhub.watch.52991');
  });

  // 1. По умолчанию (настройки нет): прежнее поведение — предзагрузка
  // следующей серии у конца и автопереход по ended.
  await openTitle();
  check('default opens episode 1', ((await episodeTrigger()) ?? '').includes('Серия 1 из 3'),
    await episodeTrigger());
  streamRequests = [];
  await playToEnd();
  await page.waitForFunction(
    () => document.querySelector('[data-testid="episodes-menu-trigger"]')
      ?.textContent?.includes('Серия 2 из 3'),
    null, { timeout: 10000 },
  ).catch(() => null);
  check('default: ended auto-opens episode 2',
    ((await episodeTrigger()) ?? '').includes('Серия 2 из 3'), await episodeTrigger());
  check('default: next episode stream was requested (prefetch/auto)',
    streamRequests.includes(2), streamRequests.join(','));
  await page.evaluate(() => document.querySelector('.player-video')?.pause());

  // 2. Профиль: toggle рядом с автопропуском, по умолчанию включён,
  // выключение переживает перезагрузку.
  await page.goto(`${BASE}/profile`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Настройки' }).click()
    .catch(async () => { await page.getByRole('button', { name: 'Настройки' }).first().click(); });
  const toggle = page.getByLabel('Автопереход к следующей серии');
  await toggle.waitFor({ timeout: 10000 });
  check('profile toggle next to auto-skip, on by default', await toggle.isChecked()
    && await page.getByLabel('Автопропуск опенинга и эндинга').isVisible());
  await toggle.uncheck();
  check('toggle off saved to anhub.settings', await page.evaluate(
    () => JSON.parse(localStorage.getItem('anhub.settings') ?? '{}').autoNextEpisode === false,
  ));
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Настройки' }).click()
    .catch(async () => { await page.getByRole('button', { name: 'Настройки' }).first().click(); });
  await toggle.waitFor({ timeout: 10000 });
  check('toggle off survives reload', !(await toggle.isChecked()));
  if (process.env.PLAYER_AUTOPLAY_SHOT) {
    await page.screenshot({ path: process.env.PLAYER_AUTOPLAY_SHOT, fullPage: true });
  }

  // 3. Выключено: ended не открывает и не предзагружает следующую,
  // уведомление о конце серии, ручной переход работает.
  await resetWatch();
  streamRequests = [];
  await openTitle();
  check('off: opens episode 1', ((await episodeTrigger()) ?? '').includes('Серия 1 из 3'),
    await episodeTrigger());
  await playToEnd();
  await page.getByTestId('player-notice').waitFor({ timeout: 10000 }).catch(() => null);
  const notice = await page.getByTestId('player-notice').textContent().catch(() => '');
  check('off: end-of-episode notice shown',
    (notice ?? '').includes('закончилась') && (notice ?? '').includes('вручную'), notice ?? '');
  await page.waitForTimeout(700);
  check('off: still episode 1 after ended',
    ((await episodeTrigger()) ?? '').includes('Серия 1 из 3'), await episodeTrigger());
  check('off: next episode never requested (no prefetch, no auto-open)',
    !streamRequests.includes(2), streamRequests.join(','));
  await page.locator('.player-frame').hover();
  await page.getByTestId('episode-next').click({ force: true });
  await page.waitForFunction(
    () => document.querySelector('[data-testid="episodes-menu-trigger"]')
      ?.textContent?.includes('Серия 2 из 3'),
    null, { timeout: 10000 },
  ).catch(() => null);
  check('off: manual next episode works',
    ((await episodeTrigger()) ?? '').includes('Серия 2 из 3'), await episodeTrigger());
  check('off: manual transition requested episode 2 stream',
    streamRequests.includes(2), streamRequests.join(','));

  check('no page errors', errors.length === 0, errors.join(' | '));
} finally {
  await browser?.close().catch(() => undefined);
  preview.kill();
}
const passed = results.filter(Boolean).length;
console.log(`player-autoplay e2e: ${passed}/${results.length}`);
if (passed !== results.length) process.exit(1);
