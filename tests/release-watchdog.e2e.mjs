// Локальная проверка кандидата и зависшего релиза браузером
// (ADR 0025, этап 6). В GitHub Actions не запускается: UI e2e там
// запрещены правилом проекта. Запуск: node tests/release-watchdog.e2e.mjs
// Проверяет: живую beta (подпись версии, пустое «Готовится» при пустом
// накоплении) и рендер watchdog для имитации зависшего релиза —
// причина, возраст удержания и эскалация видны на desktop и mobile.
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildLedger, changeFromCommit } from '../scripts/release-shadow.mjs';
import { assessWatchdog, renderWatchdog } from '../scripts/release-watchdog.mjs';

const shots = process.env.WATCHDOG_SHOTS_DIR || '/tmp/release-watchdog-shots';
mkdirSync(shots, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`);
};

// Имитация зависания: триггер по количеству сработал двое суток назад.
const changes = [1, 2, 3, 4, 5].map((n) => changeFromCommit({
  sha: 'a'.repeat(40),
  subject: `fix: серия ${n} (#${n})`,
  body: '',
  date: '2026-12-20T00:00:00Z',
}));
const now = '2026-12-22T00:00:00Z';
const ledger = buildLedger({
  baseTag: 'v2.28.3', headSha: 'b'.repeat(40), changes, now,
});
const production = { version: '2.28.3', buildId: 'c'.repeat(40) };
const beta = { version: '2.28.4-beta.5', buildId: 'd'.repeat(40) };
const assessment = assessWatchdog({
  ledger, mode: 'train', production, beta,
  mirrorsEqual: true, quota: 120, now,
});
check('зависший релиз эскалирует', assessment.level === 'escalation');
check('возраст удержания двое суток', assessment.heldDays === 2);
const html = `<!doctype html><html lang="ru"><meta charset="utf-8">
<title>Watchdog релизов</title><body><pre>${
  renderWatchdog(assessment, { mode: 'train', production, beta })
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
}</pre></body></html>`;
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(html);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const local = `http://127.0.0.1:${server.address().port}/`;

function chromiumExe() {
  if (process.env.CHROMIUM_EXE) return process.env.CHROMIUM_EXE;
  const root = join(process.env.HOME, '.cache/ms-playwright');
  for (const dir of readdirSync(root).filter((d) => d.startsWith('chromium-')).sort().reverse()) {
    const exe = join(root, dir, 'chrome-linux64/chrome');
    if (existsSync(exe)) return exe;
  }
  throw new Error('Chromium не найден в ~/.cache/ms-playwright');
}

const betaVersion = process.env.WATCHDOG_BETA_VERSION || '2.28.3';
const manifest = JSON.parse(readFileSync('dist/release-manifest.json', 'utf8'));
check('манифест beta-артефакта', manifest.channel === 'beta'
  && manifest.version === betaVersion,
  `${manifest.version} ${manifest.channel}`);
const preview = spawn('./node_modules/.bin/vite',
  ['preview', '--port', '4176', '--strictPort'], { stdio: 'pipe' });
for (let i = 0; i < 60; i++) {
  try { if ((await fetch('http://localhost:4176/')).ok) break; } catch { /* ждём */ }
  await new Promise((r) => setTimeout(r, 500));
}
const browser = await chromium.launch({ executablePath: chromiumExe() });
try {
  for (const view of [
    { name: 'desktop', width: 1280, height: 900 },
    { name: 'mobile', width: 390, height: 844 },
  ]) {
    const context = await browser.newContext({
      viewport: { width: view.width, height: view.height },
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(local, { waitUntil: 'networkidle' });
    const watchdogText = await page.locator('body').innerText();
    check(`${view.name}: зависание видно с причиной и возрастом`,
      watchdogText.includes('escalation')
      && watchdogText.includes('удержание 2 дн.')
      && watchdogText.includes('локальный e2e'));
    await page.screenshot({ path: join(shots, `watchdog-${view.name}.png`) });

    // Beta-артефакт: накопление пустое, подпись — production-версия,
    // раздела «Готовится» с выдуманным кандидатом нет.
    await page.goto('http://localhost:4176/changelog', { waitUntil: 'networkidle' });
    const betaText = await page.locator('body').innerText();
    const pending = await page.locator('#beta-pending-title').count();
    check(`${view.name}: beta подписана ${betaVersion}, «Готовится» честно пустой`,
      betaText.includes(`AnHub ${betaVersion}`) && pending === 1
      && betaText.includes('Новых пользовательских изменений пока нет')
      && !betaText.includes(`${betaVersion}-beta.`),
      `pending=${pending}`);
    check(`${view.name}: нет ошибок страницы`, errors.length === 0, errors.join('; '));
    await page.screenshot({ path: join(shots, `beta-${view.name}.png`) });
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
  preview.kill();
}
const failed = results.filter((ok) => !ok).length;
console.log(`Итого: ${results.length - failed}/${results.length} PASS, скриншоты: ${shots}`);
process.exit(failed ? 1 : 0);
