// Локальный e2e мобильного контрольного бара плеера (в CI не запускается):
// слайдер отдельной строкой и время видно на 320/390, подпись озвучки,
// верхний ряд не перекрывает заголовок, слои AniSkip/ошибки не перекрывают
// контролы, автопропуск и автопереход в настройках плеера, подсказка жестов
// на мобильном, landscape не выше viewport, desktop dark/light, клавиатура,
// фокус и меню в fullscreen. Gateway, AniSkip и потоки замоканны.
// Запуск: npm run build && node tests/player-mobile-bar.e2e.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4182';
const SHOTS = process.env.PLAYER_SHOTS_DIR || '';
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`);
};

// Однотонный 20-секундный mp4 для мок-потоков: тот же фикстурный ролик,
// что в player-autoplay.e2e.mjs, читаем оттуда, чтобы не дублировать base64.
const autoplaySrc = readFileSync(new URL('./player-autoplay.e2e.mjs', import.meta.url), 'utf8');
const tinyMp4 = Buffer.from(autoplaySrc.match(/Buffer\.from\('([A-Za-z0-9+/=]+)'/)[1], 'base64');

function chromiumExe() {
  if (process.env.CHROMIUM_EXE) return process.env.CHROMIUM_EXE;
  const root = join(process.env.HOME, '.cache/ms-playwright');
  for (const dir of readdirSync(root).filter((d) => d.startsWith('chromium-')).sort().reverse()) {
    const exe = join(root, dir, 'chrome-linux64/chrome');
    if (existsSync(exe)) return exe;
  }
  throw new Error('Chromium не найден в ~/.cache/ms-playwright, задайте CHROMIUM_EXE');
}

const me = { id: 'u1', username: 'member', displayName: 'Участник', avatarUrl: null, role: 'member' };
const title = {
  shikimoriId: 52991,
  titles: { ru: 'Фрирен, провожающая в последний путь', en: 'Frieren', original: null },
  posterUrl: null, year: 2023, type: 'tv', genres: ['Драма'], rating: 9.31,
  status: 'released', episodes: 12, episodesAired: 12, nextEpisodeAt: null,
  description: 'Описание тайтла для проверки мобильного бара плеера.',
  releases: [],
  voices: [
    { id: 'v1', name: 'Студийная банда длинное название', episodeCount: 12 },
    { id: 'v2', name: 'AniLiberty', episodeCount: 12 },
  ],
};

async function mockRoutes(page, { streamError = false } = {}) {
  await page.addInitScript((user) => {
    if (!localStorage.getItem('anhub.session')) {
      localStorage.setItem('anhub.session', JSON.stringify({ sessionToken: 'e2e-token', user }));
    }
  }, me);
  await page.route('https://api.aniskip.com/**', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      found: true,
      results: [{ skipType: 'op', interval: { startTime: 0, endTime: 8 }, episodeLength: 20 }],
    }),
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
    if (/\/voice\/v\d\/episodes$/.test(url.pathname)) {
      return json({ episodes: Array.from({ length: 12 }, (_, i) => ({ number: i + 1 })) });
    }
    if (url.pathname === '/api/catalog/title/52991/stream') {
      if (streamError) return json({ error: 'no_streams' }, 502);
      const episode = Number(url.searchParams.get('episode'));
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
}

async function openTitle(page) {
  await page.goto(`${BASE}/anime/52991`, { waitUntil: 'networkidle' });
  await page.getByTestId('voice-menu-trigger').waitFor({ timeout: 10000 });
  await page.waitForFunction(() => {
    const video = document.querySelector('.player-video');
    return video && video.readyState >= 1 && video.duration > 0;
  }, null, { timeout: 10000 }).catch(() => undefined);
  await page.locator('.player-frame').scrollIntoViewIfNeeded();
  await page.waitForTimeout(350);
}

// Геометрия бара одним замером: прямоугольники и видимость ключевых слоёв.
function measure(page) {
  return page.evaluate(() => {
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return {
        x: r.x, y: r.y, width: r.width, height: r.height,
        right: r.right, bottom: r.bottom,
        display: style.display, visibility: style.visibility, opacity: style.opacity,
        text: (el.textContent || '').trim(),
      };
    };
    const q = (s) => document.querySelector(s);
    const titleEl = q('.media-title');
    const titleStyle = titleEl ? getComputedStyle(titleEl) : null;
    const frame = rect(q('.player-frame'));
    const titleRect = rect(titleEl);
    return {
      frame,
      primary: rect(q('.video-controls-primary')),
      secondary: rect(q('.video-controls-secondary')),
      slider: rect(q('.media-time-slider')),
      current: rect(q('.video-controls-current-time-value')),
      remaining: rect(q('.video-controls-remaining-time-value')),
      voice: rect(q('[data-testid="voice-menu-trigger"]')),
      voiceLabel: rect(q('.player-voice-label')),
      episodes: rect(q('[data-testid="episodes-menu-trigger"]')),
      settings: rect(q('[data-testid="settings-menu-trigger"]')),
      play: rect(q('.video-controls-primary .media-play-button')),
      skip: rect(q('[data-testid="player-skip"]')),
      notice: rect(q('[data-testid="player-notice"]')),
      error: rect(q('.player-error')),
      retry: rect(q('[data-testid="player-retry"]')),
      hint: rect(q('.player-hint')),
      hintMobile: rect(q('.player-hint-mobile')),
      hintDesktop: rect(q('.player-hint-desktop')),
      // Текстовая область заголовка: рамка на весь кадр, текст живёт
      // внутри padding, поэтому перекрытие считаем по padding-box.
      titleText: titleRect && titleStyle ? {
        x: titleRect.x + parseFloat(titleStyle.paddingLeft),
        y: titleRect.y + parseFloat(titleStyle.paddingTop),
        right: titleRect.right - parseFloat(titleStyle.paddingRight),
        bottom: titleRect.y + parseFloat(titleStyle.paddingTop)
          + parseFloat(titleStyle.lineHeight || '20'),
        text: titleRect.text,
      } : null,
      cast: rect(q('.media-cast-button')),
      airplay: rect(q('.media-airplay-button')),
      pip: rect(q('.media-pip-button')),
      fullscreen: rect(q('[data-testid="player-fullscreen"]')),
      docScrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    };
  });
}

const overlaps = (a, b) => Boolean(a && b
  && a.x < b.right - 1 && b.x < a.right - 1
  && a.y < b.bottom - 1 && b.y < a.bottom - 1);
const visible = (r) => Boolean(r && r.width > 0 && r.height > 0
  && r.display !== 'none' && r.visibility !== 'hidden');

async function shot(page, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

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

  // --- Мобильные ширины 320 и 390 (touch, coarse pointer) ---
  for (const [name, viewport] of [
    ['320', { width: 320, height: 568 }],
    ['390', { width: 390, height: 844 }],
  ]) {
    const context = await browser.newContext({
      viewport, hasTouch: true, isMobile: true, serviceWorkers: 'block',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await mockRoutes(page);
    // Продолжение с 6-й секунды: уведомление «Продолжаем» и кнопка
    // пропуска опенинга видны одновременно — слои не должны спорить.
    await page.addInitScript(() => localStorage.setItem('anhub.watch.52991',
      JSON.stringify({
        shikimoriId: 52991, voiceId: 'v1', episode: 1, seconds: 6,
        duration: 1200, title: 'Фрирен', posterUrl: null, updatedAt: 1,
        episodeSeconds: { 1: 6 },
      })));
    await openTitle(page);
    // AniSkip-кнопка появляется по секунде внутри опенинга.
    await page.getByTestId('player-skip').waitFor({ timeout: 5000 }).catch(() => undefined);
    const m = await measure(page);
    console.log(`INFO ${name} frame=${Math.round(m.frame.width)}x${Math.round(m.frame.height)}`
      + ` slider=${Math.round(m.slider?.width ?? 0)} primary=${Math.round(m.primary?.width ?? 0)}x${Math.round(m.primary?.height ?? 0)}`
      + ` secondary=${Math.round(m.secondary?.x ?? 0)},${Math.round(m.secondary?.y ?? 0)} ${Math.round(m.secondary?.width ?? 0)}x${Math.round(m.secondary?.height ?? 0)}`
      + ` titleTextRight=${Math.round(m.titleText?.right ?? 0)} cast=${m.cast?.display}/${Math.round(m.cast?.width ?? 0)}`
      + ` airplay=${m.airplay?.display}/${Math.round(m.airplay?.width ?? 0)} pip=${Math.round(m.pip?.width ?? 0)}`);
    check(`${name}: слайдер отдельной строкой, широкий`,
      visible(m.slider) && m.slider.width >= m.frame.width * 0.45
      && m.slider.bottom <= m.play.y + 2,
      `slider=${Math.round(m.slider?.width ?? 0)} frame=${Math.round(m.frame.width)}`);
    check(`${name}: текущее и оставшееся время видно`,
      visible(m.current) && /\d:\d\d/.test(m.current.text)
      && visible(m.remaining) && /\d:\d\d/.test(m.remaining.text),
      `current="${m.current?.text}" remaining="${m.remaining?.text}"`);
    check(`${name}: подпись озвучки видна`,
      visible(m.voiceLabel) && m.voiceLabel.width >= 28 && m.voiceLabel.text.length > 0,
      `label="${m.voiceLabel?.text}" w=${Math.round(m.voiceLabel?.width ?? 0)}`);
    check(`${name}: верхний ряд не перекрывает заголовок`,
      !visible(m.secondary) && !overlaps(m.titleText, m.secondary),
      `titleRight=${Math.round(m.titleText?.right ?? 0)} secondary=${m.secondary?.display}`);
    check(`${name}: AniSkip не перекрывает контролы`,
      visible(m.skip) && !overlaps(m.skip, m.primary) && !overlaps(m.skip, m.secondary),
      `skip=${JSON.stringify(m.skip && [Math.round(m.skip.x), Math.round(m.skip.y), Math.round(m.skip.width), Math.round(m.skip.height)])}`);
    check(`${name}: уведомление продолжения не перекрывает пропуск и заголовок`,
      visible(m.notice) && !overlaps(m.notice, m.skip)
      && !overlaps(m.notice, m.titleText),
      `notice=${JSON.stringify(m.notice && [Math.round(m.notice.x), Math.round(m.notice.y), Math.round(m.notice.width)])}`
      + ` skip=${JSON.stringify(m.skip && [Math.round(m.skip.x), Math.round(m.skip.y), Math.round(m.skip.width)])}`);
    check(`${name}: подсказка жестов видна, клавиатурная скрыта`,
      visible(m.hintMobile) && /удержание/i.test(m.hintMobile.text)
      && !visible(m.hintDesktop),
      `hint="${m.hintMobile?.text?.slice(0, 60)}"`);
    check(`${name}: нет горизонтального переполнения`,
      m.docScrollWidth <= m.innerWidth + 1,
      `scroll=${m.docScrollWidth} inner=${m.innerWidth}`);
    check(`${name}: цели касания ряда не ниже 44`,
      [m.play, m.voice, m.episodes, m.settings].every((r) => r && r.height >= 44),
      [m.play, m.voice, m.episodes, m.settings].map((r) => Math.round(r?.height ?? 0)).join('/'));
    await shot(page, `mobile-${name}`);
    check(`${name}: без pageerror`, errors.length === 0, errors.join('; '));
    await context.close();
  }

  // --- Ошибка потока на 390: слой ошибки не перекрывает бары и заголовок ---
  {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    await mockRoutes(page, { streamError: true });
    await page.goto(`${BASE}/anime/52991`, { waitUntil: 'networkidle' });
    await page.getByTestId('player-retry').waitFor({ timeout: 10000 });
    await page.locator('.player-frame').scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    const m = await measure(page);
    check('ошибка 390: повтор виден, слой не перекрывает бары и заголовок',
      visible(m.retry) && !overlaps(m.error, m.primary)
      && !overlaps(m.error, m.secondary) && !overlaps(m.error, m.titleText),
      `error=${JSON.stringify(m.error && [Math.round(m.error.y), Math.round(m.error.bottom)])}`
      + ` primaryY=${Math.round(m.primary?.y ?? 0)} secondaryBottom=${Math.round(m.secondary?.bottom ?? 0)}`);
    await shot(page, 'mobile-390-error');
    await context.close();
  }

  // --- Landscape 844x390: кадр не выше viewport ---
  {
    const context = await browser.newContext({
      viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true,
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    await mockRoutes(page);
    await openTitle(page);
    const m = await measure(page);
    check('landscape 844x390: высота кадра не выше viewport, слайдер широкий',
      m.frame.height <= 390 && visible(m.slider) && m.slider.width >= 200,
      `frame=${Math.round(m.frame.width)}x${Math.round(m.frame.height)} slider=${Math.round(m.slider?.width ?? 0)}`);
    await shot(page, 'landscape-844x390');
    await context.close();
  }

  // --- Desktop dark/light, настройки, клавиатура, фокус, fullscreen меню ---
  for (const theme of ['dark', 'light']) {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 }, serviceWorkers: 'block',
      colorScheme: theme,
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await mockRoutes(page);
    await page.addInitScript((value) => localStorage.setItem('anhub-theme', value), theme);
    await openTitle(page);
    const m = await measure(page);
    check(`desktop ${theme}: слайдер широкий, время и озвучка видны, подсказка клавиатуры`,
      visible(m.slider) && m.slider.width >= 200 && visible(m.current)
      && visible(m.voiceLabel) && visible(m.hintDesktop) && !visible(m.hintMobile),
      `slider=${Math.round(m.slider?.width ?? 0)}`);
    await shot(page, `desktop-${theme}`);
    check(`desktop ${theme}: без pageerror`, errors.length === 0, errors.join('; '));
    await context.close();
  }

  // --- Desktop: стрелки меню настроек без мёртвых нажатий, якоря шапки ---
  {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 }, serviceWorkers: 'block',
    });
    const page = await context.newPage();
    await mockRoutes(page);
    await openTitle(page);
    // Мобильные пункты настроек на широком экране не рендерятся: стрелки
    // идут только по видимым пунктам и не застревают на последнем.
    await page.getByTestId('settings-menu-trigger').click();
    await page.getByTestId('autoskip-toggle').waitFor({ timeout: 5000 });
    const mobileItems = await page.evaluate(() => document
      .querySelectorAll('.player-menu-mobile-only').length);
    const focusSeq = [];
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('ArrowDown');
      await page.waitForTimeout(120);
      focusSeq.push(await page.evaluate(
        () => document.activeElement?.textContent.trim().slice(0, 30),
      ));
    }
    check('desktop настройки: стрелки без мёртвых нажатий по скрытым пунктам',
      mobileItems === 0
      && focusSeq.every((text, i) => i === 0 || text !== focusSeq[i - 1]),
      `mobileItems=${mobileItems} seq=${focusSeq.join(' > ')}`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    // Кнопка шапки переносит фокус в раздел плеера, а не оставляет в шапке.
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator('.title-list-cta').click();
    await page.waitForTimeout(300);
    const anchorFocus = await page.evaluate(() => document.activeElement?.id);
    check('якорь «Мой список»: фокус в разделе списка',
      anchorFocus === 'my-list', String(anchorFocus));
    await context.close();
  }

  // --- Прямая ссылка #player: раздел появляется после загрузки тайтла ---
  {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    await mockRoutes(page);
    await page.goto(`${BASE}/anime/52991#player`, { waitUntil: 'networkidle' });
    await page.getByTestId('voice-menu-trigger').waitFor({ timeout: 10000 });
    await page.waitForTimeout(600);
    const direct = await page.evaluate(() => ({
      scrollY: Math.round(window.scrollY),
      targetY: Math.round(document.getElementById('player')
        ?.getBoundingClientRect().y ?? -1),
    }));
    check('прямая ссылка #player прокручивает к плееру',
      direct.scrollY > 0 && direct.targetY >= 0 && direct.targetY < 200,
      JSON.stringify(direct));
    await context.close();
  }

  {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    await mockRoutes(page);
    await openTitle(page);

    // Настройки плеера: автопропуск и автопереход переключаются и пишутся
    // в те же anhub.settings, что читает профиль.
    await page.getByTestId('settings-menu-trigger').click();
    await page.getByTestId('autoskip-toggle').waitFor({ timeout: 5000 });
    const before = await page.evaluate(() => ({
      autoSkip: document.querySelector('[data-testid="autoskip-toggle"]')?.getAttribute('aria-checked'),
      autoNext: document.querySelector('[data-testid="autonext-toggle"]')?.getAttribute('aria-checked'),
    }));
    check('настройки: автопропуск выключен, автопереход включён по умолчанию',
      before.autoSkip === 'false' && before.autoNext === 'true', JSON.stringify(before));
    await page.getByTestId('autoskip-toggle').click();
    await page.getByTestId('autonext-toggle').click();
    const saved = await page.evaluate(
      () => JSON.parse(localStorage.getItem('anhub.settings') ?? '{}'),
    );
    check('настройки: переключатели сохранились в anhub.settings',
      saved.autoSkip === true && saved.autoNextEpisode === false, JSON.stringify(saved));
    await shot(page, 'mobile-390-settings');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const focusAfterEsc = await page.evaluate(
      () => document.activeElement?.getAttribute('data-testid'),
    );
    check('настройки: Escape закрывает меню, фокус вернулся на кнопку',
      focusAfterEsc === 'settings-menu-trigger', String(focusAfterEsc));

    // Действия верхнего ряда на мобильном живут в настройках: следующая
    // серия и звук работают оттуда, предыдущая на первой серии выключена.
    await page.getByTestId('settings-menu-trigger').click();
    await page.getByTestId('episode-next-menu').waitFor({ timeout: 5000 });
    const menuState = await page.evaluate(() => ({
      prevDisabled: document.querySelector('[data-testid="episode-prev-menu"]')
        ?.getAttribute('aria-disabled'),
      nextDisabled: document.querySelector('[data-testid="episode-next-menu"]')
        ?.getAttribute('aria-disabled'),
      muteChecked: document.querySelector('[data-testid="mute-menu-toggle"]')
        ?.getAttribute('aria-checked'),
    }));
    await page.getByTestId('mute-menu-toggle').click();
    await page.waitForTimeout(200);
    const muteAfter = await page.evaluate(() => ({
      checked: document.querySelector('[data-testid="mute-menu-toggle"]')
        ?.getAttribute('aria-checked'),
      muted: document.querySelector('.player-video')?.muted,
    }));
    check('настройки мобильные: звук переключается, предыдущая серия выключена на первой',
      menuState.prevDisabled === 'true' && menuState.nextDisabled !== 'true'
      && muteAfter.muted === true,
      `${JSON.stringify(menuState)} -> ${JSON.stringify(muteAfter)}`);
    await page.getByTestId('episode-next-menu').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="episodes-menu-trigger"]')
        ?.textContent?.includes('Серия 2'),
      null, { timeout: 5000 },
    ).catch(() => undefined);
    const episodeAfter = await page.getByTestId('episodes-menu-trigger').textContent();
    check('настройки мобильные: следующая серия открывается из меню',
      episodeAfter.includes('Серия 2'), episodeAfter);

    // Клавиатура: фокус на слайдере, стрелка перематывает.
    const seeked = await page.evaluate(async () => {
      const video = document.querySelector('.player-video');
      video.muted = true;
      video.currentTime = 2;
      const thumb = document.querySelector('.media-time-slider-thumb')
        || document.querySelector('.media-time-slider [role="slider"]');
      thumb?.focus();
      return { focused: document.activeElement === thumb, time: video.currentTime };
    });
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(400);
    const afterSeek = await page.evaluate(
      () => document.querySelector('.player-video')?.currentTime ?? 0,
    );
    check('клавиатура: слайдер в фокусе, стрелка перематывает вперёд',
      seeked.focused && afterSeek >= seeked.time + 0.9,
      `from=${seeked.time.toFixed(1)} to=${afterSeek.toFixed(1)}`);

    // Fullscreen: меню настроек открывается поверх, Escape закрывает меню.
    // На узком экране кнопка полного экрана в нижнем ряду.
    await page.getByTestId('player-fullscreen-mobile').click();
    await page.waitForFunction(() => Boolean(document.fullscreenElement), null, { timeout: 5000 })
      .catch(() => undefined);
    const inFullscreen = await page.evaluate(() => Boolean(document.fullscreenElement));
    check('fullscreen: плеер вошёл в полный экран', inFullscreen);
    if (inFullscreen) {
      await page.getByTestId('settings-menu-trigger').click();
      await page.getByTestId('autoskip-toggle').waitFor({ timeout: 5000 });
      const menuBox = await page.evaluate(() => {
        const popup = document.querySelector('.player-menu-popup');
        const r = popup?.getBoundingClientRect();
        return r ? { x: r.x, y: r.y, right: r.right, bottom: r.bottom } : null;
      });
      check('fullscreen: меню настроек внутри экрана',
        Boolean(menuBox) && menuBox.x >= 0 && menuBox.y >= 0
        && menuBox.right <= 390 + 1 && menuBox.bottom <= 844 + 1,
        JSON.stringify(menuBox));
      await shot(page, 'mobile-390-fullscreen-settings');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
      const stillFullscreen = await page.evaluate(() => Boolean(document.fullscreenElement));
      check('fullscreen: Escape закрыл меню, не выкинул из полного экрана', stillFullscreen);
      await page.evaluate(() => document.exitFullscreen().catch(() => undefined));
    }
    await context.close();
  }
} finally {
  await browser?.close().catch(() => undefined);
  preview.kill();
}

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} PASS`);
process.exit(failed ? 1 : 0);
