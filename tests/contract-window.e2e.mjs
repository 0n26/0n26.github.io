// Локальный e2e окна совместимости (ADR 0025, этап 5): три связки
// production/previous/beta против живого gateway и админка версий в
// Chromium. В GitHub Actions не запускается: UI e2e там запрещены.
// Запуск: npm run build && node tests/contract-window.e2e.mjs
// Окно по умолчанию — текущее из реестра backend; переопределение:
// WINDOW_PRODUCTION/WINDOW_PREVIOUS/WINDOW_BETA.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const GATEWAY = process.env.GATEWAY_URL || 'https://anhub-gateway.0n26.workers.dev';
const BASE = 'http://localhost:4176';
const SCHEMAS = 'catalog=2,settings=1,positions=1,theme=1,session=1,pointer=1,'
  + 'install=1,aniskip=1,adminBadges=1,returnTo=1,policyObservation=1,'
  + 'updateEvents=1,tabLock=1,updatePrompt=1';
const bundles = [
  { slot: 'production', origin: 'https://0n26.pages.dev', channel: 'stable',
    version: process.env.WINDOW_PRODUCTION || '2.28.3' },
  { slot: 'previous', origin: 'https://0n26.github.io', channel: 'stable',
    version: process.env.WINDOW_PREVIOUS || '2.28.2' },
  { slot: 'beta', origin: 'https://beta.0n26.pages.dev', channel: 'beta',
    version: process.env.WINDOW_BETA || '2.28.3' },
];
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`);
};

// Живой gateway: policy-check каждой связки compatible, закрытые ручки
// без сессии — 401 (не 426/500: старый клиент не отсекается политикой).
for (const bundle of bundles) {
  const headers = {
    origin: bundle.origin,
    'content-type': 'application/json',
    'x-anhub-client-version': bundle.version,
    'x-anhub-client-build': `e2e-${bundle.slot}`,
    'x-anhub-client-channel': bundle.channel,
    'x-anhub-client-api-contract': '1',
    'x-anhub-client-schemas': SCHEMAS,
  };
  const policy = await fetch(`${GATEWAY}/api/client/policy/check`, {
    method: 'POST', headers, body: JSON.stringify({ record: false }),
  });
  const body = await policy.json().catch(() => ({}));
  check(`${bundle.slot} ${bundle.version} policy-check`,
    policy.status === 200 && body.decision?.compatible === true
      && body.identity?.version === bundle.version,
    `status=${policy.status} reason=${body.decision?.reason}`);
  for (const path of ['/api/catalog/version', '/api/admin/client-versions']) {
    const res = await fetch(`${GATEWAY}${path}`, { headers });
    check(`${bundle.slot} ${path} без сессии 401`, res.status === 401,
      `status=${res.status}`);
  }
}

function chromiumExe() {
  if (process.env.CHROMIUM_EXE) return process.env.CHROMIUM_EXE;
  const root = join(process.env.HOME, '.cache/ms-playwright');
  for (const dir of readdirSync(root).filter((d) => d.startsWith('chromium-')).sort().reverse()) {
    const exe = join(root, dir, 'chrome-linux64/chrome');
    if (existsSync(exe)) return exe;
  }
  throw new Error('Chromium не найден в ~/.cache/ms-playwright');
}

const shots = process.env.CONTRACT_SHOTS_DIR || '/tmp/contract-window-shots';
mkdirSync(shots, { recursive: true });
const preview = spawn('./node_modules/.bin/vite',
  ['preview', '--port', '4176', '--strictPort'], { stdio: 'pipe' });
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* ждём */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  const browser = await chromium.launch({ executablePath: chromiumExe() });
  const backendBlock = {
    sha: '7589c5a1b2c3d4e5f60718293a4b5c6d7e8f90a1',
    apiContract: 1,
    supportedApiContracts: [1],
    window: {
      production: bundles[0].version,
      previous: bundles[1].version,
      beta: bundles[2].version,
    },
  };
  for (const view of [
    { name: 'desktop', width: 1280, height: 900 },
    { name: 'mobile', width: 390, height: 844 },
  ]) {
    const context = await browser.newContext({
      viewport: { width: view.width, height: view.height },
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    await page.addInitScript(() => {
      localStorage.setItem('anhub.session', JSON.stringify({
        sessionToken: 'e2e-token',
        user: { id: 'e2e-admin', username: 'e2e', avatarUrl: null, role: 'admin' },
      }));
    });
    await page.route('**/api/**', async (route) => {
      const url = route.request().url();
      if (url.includes('/api/admin/client-versions')) {
        await route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({
            generatedAt: new Date().toISOString(),
            backend: backendBlock,
            policies: [], distribution: [], updateEvents: [],
            mirrors: [], audit: [], retentionDays: 90, gaps: [],
          }),
        });
      } else if (url.includes('/api/client/policy/check')) {
        await route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({
            decision: { compatible: true, forceUpdate: false, reason: 'compatible' },
            policy: { channel: 'stable', latestVersion: bundles[0].version },
          }),
        });
      } else if (url.endsWith('/api/me')) {
        await route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({
            user: { id: 'e2e-admin', username: 'e2e', avatarUrl: null, role: 'admin' },
          }),
        });
      } else {
        await route.fulfill({ contentType: 'application/json', body: '{}' });
      }
    });
    await page.goto(`${BASE}/admin/versions`, { waitUntil: 'networkidle' });
    const block = page.getByTestId('versions-backend');
    try {
      await block.waitFor({ timeout: 10000 });
    } catch {
      console.log('PAGE:', page.url(), (await page.locator('body').innerText()).slice(0, 800));
      throw new Error('versions-backend не появился');
    }
    const text = await block.innerText();
    check(`${view.name} админка: SHA виден`, text.includes('7589c5a1b2c3'), '');
    check(`${view.name} админка: apiContract и окно`,
      text.includes('apiContract') && text.includes(bundles[0].version)
        && text.includes(bundles[1].version), '');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    check(`${view.name} без горизонтального переполнения`, !overflow, '');
    await page.screenshot({ path: join(shots, `admin-versions-${view.name}.png`) });
    await context.close();
  }

  // Участник служебных данных версий не видит.
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 }, serviceWorkers: 'block',
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    localStorage.setItem('anhub.session', JSON.stringify({
      sessionToken: 'e2e-token',
      user: { id: 'e2e-member', username: 'e2e', avatarUrl: null, role: 'member' },
    }));
  });
  await page.route('**/api/**', (route) => route.fulfill({
    contentType: 'application/json',
    body: route.request().url().endsWith('/api/me')
      ? JSON.stringify({
        user: { id: 'e2e-member', username: 'e2e', avatarUrl: null, role: 'member' },
      })
      : '{}',
  }));
  await page.goto(`${BASE}/admin/versions`, { waitUntil: 'networkidle' });
  const denied = await page.getByTestId('admin-denied').count();
  const backendVisible = await page.getByTestId('versions-backend').count();
  check('member: админка закрыта, backend не виден',
    denied > 0 && backendVisible === 0, '');
  await browser.close();
} finally {
  preview.kill();
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} PASS, скриншоты: ${shots}`);
if (passed !== results.length) process.exit(1);
