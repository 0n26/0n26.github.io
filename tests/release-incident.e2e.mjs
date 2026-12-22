// Локальная проверка инцидентных версий браузером (ADR 0025, этап 4).
// В GitHub Actions не запускается: UI e2e там запрещены правилом
// проекта. Сценарии:
// 1. Stable-артефакт hotfix/rollback: INCIDENT_VERSION, INCIDENT_BUILD_ID,
//    INCIDENT_CHANNEL=stable — подпись версии без beta, одна запись,
//    раздела «Готовится» нет.
// 2. Beta после резерва hotfix: INCIDENT_CHANNEL=beta,
//    INCIDENT_BETA_LABEL=2.28.5-beta.1,
//    INCIDENT_PREVIOUS_LABEL=2.28.4-beta.1 — пересчёт виден участнику.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4176';
const version = process.env.INCIDENT_VERSION;
const buildId = process.env.INCIDENT_BUILD_ID;
const channel = process.env.INCIDENT_CHANNEL || 'stable';
const betaLabel = process.env.INCIDENT_BETA_LABEL || null;
const previousLabel = process.env.INCIDENT_PREVIOUS_LABEL || null;
if (!version || !buildId) throw new Error('Нужны INCIDENT_VERSION и INCIDENT_BUILD_ID.');
const shots = process.env.INCIDENT_SHOTS_DIR || '/tmp/release-incident-shots';
mkdirSync(shots, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`);
};

const manifest = JSON.parse(readFileSync('dist/release-manifest.json', 'utf8'));
check('манифест канала и buildId', manifest.channel === channel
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
  ['preview', '--port', '4176', '--strictPort'], { stdio: 'pipe' });
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* ждём */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  const browser = await chromium.launch({ executablePath: chromiumExe() });
  for (const view of [
    { name: 'desktop-dark', width: 1280, height: 900, theme: 'dark' },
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
    if (channel === 'stable') {
      check(`${view.name}: подпись ${version} без beta`,
        text.includes(`AnHub ${version}`) && !text.includes(`${version}-beta.`));
      const betaSection = await page.locator('#beta-pending-title').count();
      const entries = await page.locator('.changelog-entry h2', { hasText: version }).count();
      check(`${view.name}: одна запись, «Готовится» нет`,
        entries === 1 && betaSection === 0, `entries=${entries} beta=${betaSection}`);
    } else {
      check(`${view.name}: beta-кандидат ${betaLabel} после пересчёта`,
        Boolean(betaLabel) && text.includes(betaLabel)
        && (!previousLabel || text.includes(previousLabel)));
      const betaSection = await page.locator('#beta-pending-title').count();
      check(`${view.name}: раздел «Готовится» на beta`, betaSection === 1);
    }
    const overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    check(`${view.name}: нет горизонтального переполнения`, !overflow);
    check(`${view.name}: нет ошибок страницы`, errors.length === 0, errors.join('; '));
    await page.screenshot({ path: join(shots, `${channel}-${view.name}.png`) });
    await context.close();
  }
  await browser.close();
} finally {
  preview.kill();
}
const failed = results.filter((ok) => !ok).length;
console.log(`Итого: ${results.length - failed}/${results.length} PASS, скриншоты: ${shots}`);
process.exit(failed ? 1 : 0);
