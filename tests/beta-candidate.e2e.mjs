// Локальная проверка beta-кандидата браузером (ADR 0025, этап 2).
// В GitHub Actions не запускается: UI e2e там запрещены правилом проекта.
// Сборка с искусственным кандидатом и запуск:
//   ANHUB_CHANNEL=beta ANHUB_BETA_INFO='{"baseVersion":"2.27.1","candidate":"2.28.0","label":"2.28.0-beta.2","previousLabel":"2.27.2-beta.1","betaNumber":2,"userCount":2,"noneCount":2,"maxImpact":"minor","items":["Раздел «Готовится» показывает накопленные изменения.","Предварительная версия обновляется после релиза."],"buildId":"abcdef1234567890"}' npm run build
//   node tests/beta-candidate.e2e.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4174';
const shots = process.env.BETA_SHOTS_DIR || '/tmp/beta-shots';
mkdirSync(shots, { recursive: true });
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
  throw new Error('Chromium не найден в ~/.cache/ms-playwright');
}

const preview = spawn('./node_modules/.bin/vite',
  ['preview', '--port', '4174', '--strictPort'], { stdio: 'pipe' });
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* ждём */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  const browser = await chromium.launch({ executablePath: chromiumExe() });
  for (const view of [
    { name: 'desktop-dark', width: 1280, height: 900, theme: 'dark' },
    { name: 'desktop-light', width: 1280, height: 900, theme: 'light' },
    { name: 'mobile-dark', width: 390, height: 844, theme: 'dark' },
    { name: 'mobile-light', width: 390, height: 844, theme: 'light' },
  ]) {
    const context = await browser.newContext({
      viewport: { width: view.width, height: view.height },
      serviceWorkers: 'block',
    });
    await context.addInitScript((theme) => {
      localStorage.setItem('anhub-theme', theme);
    }, view.theme);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${BASE}/changelog`, { waitUntil: 'networkidle' });
    const text = await page.locator('body').innerText();
    check(`${view.name}: подпись кандидата и код сборки`,
      text.includes('AnHub 2.28.0-beta.2 · abcdef1'));
    check(`${view.name}: раздел «Готовится» со счётчиком и пунктами`,
      text.includes('Готовится') && text.includes('Накоплено')
      && text.includes('2 из 5')
      && text.includes('Раздел «Готовится» показывает накопленные изменения.'));
    check(`${view.name}: пересчёт номера показан явно`,
      text.includes('2.27.2-beta.1 → 2.28.0-beta.2'));
    check(`${view.name}: основная версия названа честно`,
      text.includes('В основной версии сейчас 2.27.1'));
    const overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    check(`${view.name}: нет горизонтального переполнения`, !overflow);
    check(`${view.name}: нет ошибок страницы`, errors.length === 0, errors.join('; '));
    await page.screenshot({ path: join(shots, `${view.name}.png`), fullPage: false });
    await context.close();
  }
  await browser.close();
} finally {
  preview.kill();
}
const failed = results.filter((ok) => !ok).length;
console.log(`Итого: ${results.length - failed}/${results.length} PASS, скриншоты: ${shots}`);
process.exit(failed ? 1 : 0);
