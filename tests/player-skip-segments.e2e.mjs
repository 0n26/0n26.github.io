// Локальный e2e сегментов пропуска плеера (в CI не запускается, 0N2-403):
// родные тайминги озвучки показывают кнопку без запроса AniSkip, смена
// озвучки без таймингов идёт прежним внешним путём, битый интервал
// родного сегмента не показывает кнопку сам, а откатывается на AniSkip,
// автопропуск профиля работает на обоих путях и уведомление родной
// сегмент AniSkip не приписывает. Gateway, AniSkip и потоки замоканны.
// Запуск: npm run build && node tests/player-skip-segments.e2e.mjs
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
  throw new Error('Chromium не найден в ~/.cache/ms-playwright, задайте CHROMIUM_EXE');
}

// Однотонный 20-секундный mp4 для мок-потоков (как в player-autoplay.e2e).
const tinyMp4 = Buffer.from('AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAQvbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAATiAAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAA1l0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAATiAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAKAAAABaAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAE4gAAAgAAABAAAAAALRbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAFAABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAACfG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAjxzdGJsAAAAwHN0c2QAAAAAAAAAAQAAALBhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAKAAWgBIAAAASAAAAAAAAAABFUxhdmM2Mi4yOC4xMDIgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAANmF2Y0MBZAAK/+EAGWdkAAqs5Ao35MBEAAADAAQAAAMAEDxIlEgBAAZo6+Dksiz9+PgAAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAAAAxgAAAAAAAAAGHN0dHMAAAAAAAAAAQAAACgAACAAAAAAYHN0c3MAAAAAAAAAFAAAAAEAAAADAAAABQAAAAcAAAAJAAAACwAAAA0AAAAPAAAAEQAAABMAAAAVAAAAFwAAABkAAAAbAAAAHQAAAB8AAAAhAAAAIwAAACUAAAAnAAAAGGN0dHMAAAAAAAAAAQAAACgAACAAAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAAoAAAAAQAAALRzdHN6AAAAAAAAAAAAAAAoAAAC3wAAAA4AAAAyAAAADgAAADIAAAAOAAAAMgAAAA4AAAAzAAAADgAAADMAAAAOAAAAMwAAAA4AAAAzAAAADgAAADMAAAAOAAAAMwAAAA4AAAAzAAAADgAAADMAAAAOAAAAMwAAAA4AAAAzAAAADgAAADMAAAAOAAAAMwAAAA4AAAAzAAAADgAAADMAAAAOAAAAMwAAAA4AAAAyAAAADgAAABRzdGNvAAAAAAAAAAEAAARfAAAAYnVkdGEAAABabWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAtaWxzdAAAACWpdG9vAAAAHWRhdGEAAAABAAAAAExhdmY2Mi4xMi4xMDIAAAAIZnJlZQAAB8RtZGF0AAACqgYF//+m3EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3JlIDE2NCByMzEwOCAzMWUxOWY5IC0gSC4yNjQvTVBFRy00IEFWQyBjb2RlYyAtIENvcHlsZWZ0IDIwMDMtMjAyMyAtIGh0dHA6Ly93d3cudmlkZW9sYW4ub3JnL3gyNjQuaHRtbCAtIG9wdGlvbnM6IGNhYmFjPTEgcmVmPTMgZGVibG9jaz0xOjA6MCBhbmFseXNlPTB4MzoweDExMyBtZT1oZXggc3VibWU9NyBwc3k9MSBwc3lfcmQ9MS4wMDowLjAwIG1peGVkX3JlZj0xIG1lX3JhbmdlPTE2IGNocm9tYV9tZT0xIHRyZWxsaXM9MSA4eDhkY3Q9MSBjcW09MCBkZWFkem9uZT0yMSwxMSBmYXN0X3Bza2lwPTEgY2hyb21hX3FwX29mZnNldD0tMiB0aHJlYWRzPTMgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz0xIGJfcHlyYW1pZD0wIGJfYWRhcHQ9MSBiX2JpYXM9MCBkaXJlY3Q9MSB3ZWlnaHRiPTEgb3Blbl9nb3A9MCB3ZWlnaHRwPTIga2V5aW50PTIga2V5aW50X21pbj0xIHNjZW5lY3V0PTQwIGludHJhX3JlZnJlc2g9MCByY19sb29rYWhlYWQ9MiByYz1jcmYgbWJ0cmVlPTEgY3JmPTQwLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MToxLjAwAIAAAAAtZYiEAFP//oQfwKWh0QKZRxQLslc6+QvDLNwk7QXP/gduu1uGYLANWADDiF05AAAACkGaJbEEvwAAm4AAAAAuZYiCABb//qcv4FLxuhJkVW5YMI2v9hGLiSBdw9wblZ5CAdze/zrgErABZwwasQAAAApBmiWxBL8AAJuAAAAALmWIhABb//6nL+BS8boSZFVuWDCNr/YRi4kgXcPcG5WeQgHc3v864BKwAWcMGrEAAAAKQZolsQS/AACbgQAAAC5liIIAFv/+py/gUvG6EmRVblgwja/2EYuJIF3D3BuVnkIB3N7/OuASsAFnDBqxAAAACkGaJbEEvwAAm4EAAAAvZYiEAF///r1n5lj1fHLDc6SGG8JX/S6TCMUn3vHZF9r4uOkE65MQATEAD6B/FIAAAAAKQZolsQS/AACbgAAAAC9liIIAF//+vWfmWPV8csNzpIYbwlf9LpMIxSfe8dkX2vi46QTrkxABMQAPoH8UgQAAAApBmiWxBL8AAJuAAAAAL2WIhABf//69Z+ZY9Xxyw3OkhhvCV/0ukwjFJ97x2Rfa+LjpBOuTEAExAA+gfxSAAAAACkGaJbEEvwAAm4EAAAAvZYiCABf//r1n5lj1fHLDc6SGG8JX/S6TCMUn3vHZF9r4uOkE65MQATEAD6B/FIEAAAAKQZolsQS/AACbgQAAAC9liIQAX//+vWfmWPV8csNzpIYbwlf9LpMIxSfe8dkX2vi46QTrkxABMQAPoH8UgAAAAApBmiWxBL8AAJuAAAAAL2WIggAX//69Z+ZY9Xxyw3OkhhvCV/0ukwjFJ97x2Rfa+LjpBOuTEAExAA+gfxSBAAAACkGaJbEEvwAAm4AAAAAvZYiEAF///r1n5lj1fHLDc6SGG8JX/S6TCMUn3vHZF9r4uOkE65MQATEAD6B/FIAAAAAKQZolsQS/AACbgQAAAC9liIIAF//+vWfmWPV8csNzpIYbwlf9LpMIxSfe8dkX2vi46QTrkxABMQAPoH8UgAAAAApBmiWxBL8AAJuBAAAAL2WIhABf//69Z+ZY9Xxyw3OkhhvCV/0ukwjFJ97x2Rfa+LjpBOuTEAExAA+gfxSBAAAACkGaJbEEvwAAm4AAAAAvZYiCABf//r1n5lj1fHLDc6SGG8JX/S6TCMUn3vHZF9r4uOkE65MQATEAD6B/FIEAAAAKQZolsQS/AACbgAAAAC9liIQAX//+vWfmWPV8csNzpIYbwlf9LpMIxSfe8dkX2vi46QTrkxABMQAPoH8UgQAAAApBmiWxBL8AAJuBAAAAL2WIggAX//69Z+ZY9Xxyw3OkhhvCV/0ukwjFJ97x2Rfa+LjpBOuTEAExAA+gfxSAAAAACkGaJbEEvwAAm4AAAAAvZYiEAF///r1n5lj1fHLDc6SGG8JX/S6TCMUn3vHZF9r4uOkE65MQATEAD6B/FIEAAAAKQZolsQS/AACbgAAAAC9liIIAF//+vWfmWPV8csNzpIYbwlf9LpMIxSfe8dkX2vi46QTrkxABMQAPoH8UgQAAAApBmiWxBL8AAJuAAAAAL2WIhABf//69Z+ZY9Xxyw3OkhhvCV/0ukwjFJ97x2Rfa+LjpBOuTEAExAA+gfxSBAAAACkGaJbEEvwAAm4EAAAAuZYiCABb//qcv4FLxuhJkVW5YMI2v9hGLiSBdw9wblZ5CAdze/zrgErABZwwasQAAAApBmiWxBL8AAJuB', 'base64');
const me = { id: 'u1', username: 'member', displayName: 'Участник', avatarUrl: null, role: 'member' };
const title = {
  shikimoriId: 52991,
  titles: { ru: 'Фрирен', en: 'Frieren', original: null },
  posterUrl: null, year: 2023, type: 'tv', genres: ['Драма'], rating: 9.31,
  status: 'released', episodes: 2, episodesAired: 2, nextEpisodeAt: null,
  description: 'Описание тайтла для проверки сегментов пропуска.',
  releases: [],
  voices: [
    { id: 'v-native', name: 'Астра', episodeCount: 2 },
    { id: 'v-plain', name: 'Янтарь', episodeCount: 2 },
  ],
};
// Запросы AniSkip по сериям: родной путь обязан держать счётчик на нуле.
let aniskipRequests = [];

const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4182', '--strictPort'], {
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
  if (process.env.SKIP_E2E_DEBUG) page.on('request', (r) => console.log('REQ', r.url()));
  await page.addInitScript((user) => {
    if (!localStorage.getItem('anhub.session')) {
      localStorage.setItem('anhub.session', JSON.stringify({ sessionToken: 'e2e-token', user }));
    }
  }, me);
  await page.route('https://api.aniskip.com/**', (route) => {
    const match = /skip-times\/\d+\/(\d+)/.exec(route.request().url());
    aniskipRequests.push(Number(match?.[1] ?? 0));
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        found: true,
        results: [{
          skipType: 'op', interval: { startTime: 2, endTime: 8 }, episodeLength: 20,
        }],
      }),
    });
  });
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
    if (url.pathname === '/api/catalog/title/52991/voice/v-native/episodes') {
      return json({ episodes: [
        { number: 1, title: null, skipSegments: [{ kind: 'op', start: 1, end: 6 }] },
        // Битый интервал: клиент отбрасывает, серия идёт запасным путём.
        { number: 2, title: null, skipSegments: [{ kind: 'op', start: 9, end: 3 }] },
      ] });
    }
    if (url.pathname === '/api/catalog/title/52991/voice/v-plain/episodes') {
      return json({ episodes: [{ number: 1, title: null }, { number: 2, title: null }] });
    }
    if (url.pathname === '/api/catalog/title/52991/stream') {
      const episode = Number(url.searchParams.get('episode'));
      const voice = url.searchParams.get('voice');
      return json({
        streams: [{ url: `https://cdn.example/${voice}-ep-${episode}.mp4`, type: 'mp4', quality: 720, label: '720p' }],
      });
    }
    if (url.pathname.endsWith('/characters')) return json({ status: 'empty', retryable: false, characters: [] });
    if (url.pathname.endsWith('/community-summary')) {
      return json({ titleId: 52991, reviews: { total: 0, recommended: 0, notRecommended: 0 }, comments: { total: 0 } });
    }
    return json({ ok: true });
  });

  const openTitle = async () => {
    await page.goto(`${BASE}/anime/52991`, { waitUntil: 'networkidle' });
    await page.getByTestId('voice-menu-trigger').waitFor({ timeout: 10000 });
    await page.waitForFunction(() => {
      const video = document.querySelector('.player-video');
      return video && video.readyState >= 1 && video.duration > 0;
    }, null, { timeout: 10000 });
  };
  const seek = (seconds) => page.evaluate((value) => {
    const video = document.querySelector('.player-video');
    video.muted = true;
    video.currentTime = value;
  }, seconds);
  const currentTime = () => page.evaluate(
    () => document.querySelector('.player-video')?.currentTime ?? -1,
  );
  const switchVoice = async (name) => {
    await page.locator('.player-frame').hover();
    await page.getByTestId('voice-menu-trigger').click();
    await page.waitForTimeout(400);
    await page.locator('.player-voice-menu').getByText(name, { exact: false }).first().click();
    await page.waitForFunction(
      (expected) => document.querySelector('[data-testid="voice-menu-trigger"]')
        ?.textContent?.includes(expected),
      name, { timeout: 10000 },
    ).catch(() => null);
    await page.waitForTimeout(600);
  };

  // 1. Родные тайминги: кнопка внутри сегмента без запроса AniSkip,
  // клик перематывает на конец родного сегмента (6, а не 8 у AniSkip).
  await openTitle();
  await seek(3);
  await page.getByTestId('player-skip').waitFor({ timeout: 10000 }).catch(() => null);
  check('native: skip button visible inside native segment',
    await page.getByTestId('player-skip').isVisible().catch(() => false));
  check('native: no AniSkip request', aniskipRequests.length === 0,
    aniskipRequests.join(','));
  await page.getByTestId('player-skip').click();
  await page.waitForTimeout(400);
  const afterNativeClick = await currentTime();
  check('native: click seeks to native segment end',
    afterNativeClick >= 5.5 && afterNativeClick < 7.5, String(afterNativeClick));

  // 2. Смена озвучки без таймингов: прежний путь AniSkip, кнопка по
  // его сегменту 2-8, клик ведёт на 8.
  await switchVoice('Янтарь');
  await seek(3);
  await page.getByTestId('player-skip').waitFor({ timeout: 10000 }).catch(() => null);
  check('fallback voice: AniSkip requested after switch',
    aniskipRequests.includes(1), aniskipRequests.join(','));
  check('fallback voice: skip button visible',
    await page.getByTestId('player-skip').isVisible().catch(() => false));
  await page.getByTestId('player-skip').click();
  await page.waitForTimeout(400);
  check('fallback voice: click seeks to AniSkip segment end',
    (await currentTime()) >= 7.5, String(await currentTime()));

  // 3. Битый родной интервал серии 2 не показывает кнопку сам:
  // серия откатывается на AniSkip (запрос за серию 2 есть, кнопка по нему).
  await switchVoice('Астра');
  await page.locator('.player-frame').hover();
  await page.getByTestId('episode-next').click({ force: true });
  await page.waitForFunction(
    () => document.querySelector('[data-testid="episodes-menu-trigger"]')
      ?.textContent?.includes('Серия 2 из 2'),
    null, { timeout: 10000 },
  ).catch(() => null);
  await page.waitForTimeout(800);
  await seek(3);
  await page.getByTestId('player-skip').waitFor({ timeout: 10000 }).catch(() => null);
  check('broken native interval: falls back to AniSkip for episode 2',
    aniskipRequests.includes(2)
      && await page.getByTestId('player-skip').isVisible().catch(() => false),
    aniskipRequests.join(','));

  // 4. Автопропуск профиля на родном пути: без AniSkip-запроса,
  // уведомление не приписывает пропуск AniSkip.
  // Уходим с тайтла: плеер при размонтировании перезаписывает позицию,
  // поэтому сохранённую серию ставим уже после ухода.
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.evaluate(() => {
    localStorage.setItem('anhub.watch.52991', JSON.stringify({
      shikimoriId: 52991, voiceId: 'v-native', episode: 1, seconds: 0,
      duration: 20, title: 'Фрирен', posterUrl: null, updatedAt: Date.now(),
      episodeSeconds: { 1: 0 },
    }));
    localStorage.removeItem('anhub.aniskip.v1');
    const settings = JSON.parse(localStorage.getItem('anhub.settings') ?? '{}');
    settings.autoSkip = true;
    localStorage.setItem('anhub.settings', JSON.stringify(settings));
  });
  aniskipRequests = [];
  await openTitle();
  await page.evaluate(async () => {
    const video = document.querySelector('.player-video');
    video.muted = true;
    video.currentTime = 0.5;
    await video.play();
  });
  await page.waitForFunction(
    () => (document.querySelector('.player-video')?.currentTime ?? 0) >= 5.5,
    null, { timeout: 10000 },
  ).catch(() => null);
  const nativeNotice = await page.getByTestId('player-notice').textContent().catch(() => '');
  check('auto-skip native: seeks past native segment', (await currentTime()) >= 5.5,
    String(await currentTime()));
  check('auto-skip native: notice does not credit AniSkip',
    (nativeNotice ?? '').includes('Пропущен опенинг')
      && !(nativeNotice ?? '').includes('AniSkip'), nativeNotice ?? '');
  check('auto-skip native: still no AniSkip request', aniskipRequests.length === 0,
    aniskipRequests.join(','));

  // 5. Автопропуск на запасном пути: смена озвучки внутри сегмента
  // AniSkip пропускает его и честно называет AniSkip в уведомлении.
  await page.evaluate(async () => {
    const video = document.querySelector('.player-video');
    video.muted = true;
    video.currentTime = 3;
    await video.play();
  });
  await switchVoice('Янтарь');
  await page.waitForFunction(
    () => (document.querySelector('.player-video')?.currentTime ?? 0) >= 7.5,
    null, { timeout: 10000 },
  ).catch(() => null);
  const fallbackNotice = await page.getByTestId('player-notice').textContent().catch(() => '');
  check('auto-skip fallback: seeks past AniSkip segment', (await currentTime()) >= 7.5,
    String(await currentTime()));
  check('auto-skip fallback: notice credits AniSkip',
    (fallbackNotice ?? '').includes('AniSkip'), fallbackNotice ?? '');

  check('no page errors', errors.length === 0, errors.join(' | '));
} finally {
  await browser?.close().catch(() => undefined);
  preview.kill();
}
const passed = results.filter(Boolean).length;
console.log(`player-skip-segments e2e: ${passed}/${results.length}`);
if (passed !== results.length) process.exit(1);
