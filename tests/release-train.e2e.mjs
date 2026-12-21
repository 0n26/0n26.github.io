// Локальная проверка артефакта кандидата релизного поезда браузером
// (ADR 0025, этап 3). В GitHub Actions не запускается: UI e2e там
// запрещены правилом проекта. Сборка кандидата и запуск:
//   node scripts/release-train.mjs freeze --sha <SHA> --base-tag vX.Y.Z \
//     --stage-ready --ledger > /tmp/ledger.json
//   node scripts/release-train.mjs materialize --ledger /tmp/ledger.json
//   ANHUB_BUILD_ID=<SHA> npm run build
//   TRAIN_VERSION=X.Y.Z TRAIN_BUILD_ID=<SHA> node tests/release-train.e2e.mjs
// После проверки materialize-файлы вернуть: git checkout changelog.md package.json package-lock.json
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4175';
const version = process.env.TRAIN_VERSION;
const buildId = process.env.TRAIN_BUILD_ID;
if (!version || !buildId) throw new Error('Нужны TRAIN_VERSION и TRAIN_BUILD_ID кандидата.');
const shots = process.env.TRAIN_SHOTS_DIR || '/tmp/release-train-shots';
mkdirSync(shots, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`);
};

// Манифест артефакта до браузера: stable, версия и buildId кандидата.
const manifest = JSON.parse(readFileSync('dist/release-manifest.json', 'utf8'));
check('манифест stable кандидата', manifest.channel === 'stable'
  && manifest.version === version && manifest.buildId === buildId,
  `${manifest.version} ${manifest.channel} ${manifest.buildId?.slice(0, 7)}`);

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
  ['preview', '--port', '4175', '--strictPort'], { stdio: 'pipe' });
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
    check(`${view.name}: подпись версии кандидата без beta`,
      text.includes(`AnHub ${version}`) && !text.includes(`${version}-beta.`));
    // Раздел beta — по его заголовку: слово «Готовится» легитимно
    // встречается в тексте старых записей changelog.
    const betaSection = await page.locator('#beta-pending-title').count();
    const entries = await page.locator('.changelog-entry h2', { hasText: version }).count();
    check(`${view.name}: одна запись кандидата, раздела «Готовится» нет`,
      entries === 1 && betaSection === 0, `entries=${entries} beta=${betaSection}`);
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
