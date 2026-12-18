// Фокус-тесты оверлеев AnHub (регрессия обхода preact/compat, спайк этапа 0).
// Запуск: npm run build && npm run test:focus  (скрипт сам поднимает vite preview)
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4173';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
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

const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4173', '--strictPort'], {
  stdio: 'pipe',
});
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* ждём */ }
    await new Promise((r) => setTimeout(r, 500));
  }

  const browser = await chromium.launch({
    executablePath: chromiumExe(),
    args: ['--use-gl=angle', '--enable-unsafe-webgpu', '--mute-audio'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  // popErrorScope — известное ограничение WebGPU/SwiftShader в headless (спайк этапа 0).
  page.on('pageerror', (e) => { if (!e.message.includes('popErrorScope')) errors.push(e.message); });

  await page.goto(BASE, { waitUntil: 'networkidle' });
  check('catalog loads', await page.locator('text=Каталог появится на этапе 3').isVisible());
  check('title', (await page.title()).includes('Каталог'), await page.title());

  // Menu темы: открытие, стрелки, Enter, возврат фокуса
  await page.getByTestId('theme-menu-trigger').click();
  await page.waitForTimeout(500);
  check('menu opens', await page.locator('[role="menu"][data-state="open"]').isVisible().catch(() => false));
  check('menu focus inside', await page.evaluate(() => !!document.activeElement?.closest('[role="menu"]')));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  const theme = await page.evaluate(() => localStorage.getItem('anhub-theme'));
  check('menu keyboard select sets theme', theme === 'dark' || theme === 'light', String(theme));
  check('menu focus returns to trigger', await page.evaluate(
    () => document.activeElement?.getAttribute('data-testid') === 'theme-menu-trigger',
  ));

  // Select источника: клавиатура
  await page.getByTestId('source-select').click();
  await page.waitForTimeout(500);
  check('select opens', await page.locator('[role="listbox"][data-scope="select"][data-state="open"]').isVisible().catch(() => false));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  const selectText = await page.getByTestId('source-select').textContent();
  check('select keyboard value', /AniLiberty|AnimeVost|AnimeLIB/.test(selectText ?? ''), selectText ?? '');
  check('select focus returns to trigger', await page.evaluate(
    () => document.activeElement?.getAttribute('data-testid') === 'source-select',
  ));

  // Dialog на /login: фокус внутри, Tab не уходит, Esc и возврат фокуса
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.getByTestId('discord-login').click();
  await page.waitForTimeout(600);
  check('dialog opens', await page.locator('text=Вход подключим на этапе 2').isVisible().catch(() => false));
  check('dialog focus inside', await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"][data-state="open"]')));
  for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
  check('dialog Tab stays inside', await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"][data-state="open"]')),
    await page.evaluate(() => document.activeElement?.textContent?.trim() ?? ''));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  check('dialog Esc closes', !(await page.locator('text=Вход подключим на этапе 2').isVisible().catch(() => false)));
  check('dialog focus returns', await page.evaluate(
    () => document.activeElement?.getAttribute('data-testid') === 'discord-login',
  ));

  // Drawer на mobile
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await mobile.goto(BASE, { waitUntil: 'networkidle' });
  await mobile.getByTestId('nav-drawer-trigger').click();
  await mobile.waitForTimeout(600);
  check('drawer opens on mobile', await mobile.locator('.drawer-nav').isVisible().catch(() => false));
  check('drawer focus inside', await mobile.evaluate(() => !!document.activeElement?.closest('[role="dialog"][data-state="open"]')));
  await mobile.keyboard.press('Escape');
  await mobile.waitForTimeout(500);
  check('drawer Esc closes', !(await mobile.locator('.drawer-nav').isVisible().catch(() => false)));
  check('drawer focus returns', await mobile.evaluate(
    () => document.activeElement?.getAttribute('data-testid') === 'nav-drawer-trigger',
  ));

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
} finally {
  preview.kill('SIGTERM');
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} focus checks passed`);
process.exit(failed.length ? 1 : 0);
