// Реальный IndexedDB: два экземпляра store не откатывают версию и не смешивают дельты.
// CHROMIUM_EXE=/path/to/chromium node tests/catalog-store-race.e2e.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const base = 'http://localhost:4196';
const dev = spawn('./node_modules/.bin/vite', ['--port', '4196', '--strictPort'], { stdio: 'pipe' });
function executable() {
  if (process.env.CHROMIUM_EXE) return process.env.CHROMIUM_EXE;
  const root = join(process.env.HOME, '.cache/ms-playwright');
  for (const dir of readdirSync(root).filter((d) => d.startsWith('chromium-')).sort().reverse()) {
    const path = join(root, dir, 'chrome-linux64/chrome');
    if (existsSync(path)) return path;
  }
  throw new Error('Chromium не найден, задайте CHROMIUM_EXE');
}
let browser;
try {
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(base)).ok) break; } catch { /* wait */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  browser = await chromium.launch({ executablePath: executable() });
  const page = await browser.newPage({ serviceWorkers: 'block' });
  await page.route('https://**', (route) => route.abort());
  // Не монтируем приложение: тестируем настоящий IndexedDB через исходный модуль Vite.
  await page.route(`${base}/audit-fixture`, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Catalog fixture</title>' }));
  await page.goto(`${base}/audit-fixture`);
  const result = await page.evaluate(async () => {
    const { createIndexedDbCatalogStore } = await import('/src/app/catalog-cache.ts');
    const card = (id) => ({ shikimoriId: id, titles: { ru: `Title ${id}`, en: null, original: null }, posterUrl: null, year: null, type: null, genres: [], rating: null, status: null, episodes: null, episodesAired: null, nextEpisodeAt: null, releases: [] });
    const snap = (version, ids) => ({ version, builtAt: null, sources: [], degraded: [], total: ids.length, items: ids.map(card), storedAt: new Date().toISOString() });
    const a = createIndexedDbCatalogStore(), b = createIndexedDbCatalogStore();
    await a.write(snap(1, [1])); await b.read();
    await a.write(snap(3, [3]));
    await b.write(snap(2, [2]));
    const afterStale = await createIndexedDbCatalogStore().read();
    // Дельта 1→4 рассчитана по полному валидному локальному снимку v1.
    // В БД уже v3: вместо применения к неправильной базе нужен full replace.
    await b.writeDelta(snap(4, [1, 4]), { fromVersion: 1, toVersion: 4, steps: [{ upserts: [card(4)], deletedIds: [] }] });
    const afterDelta = await createIndexedDbCatalogStore().read();
    return { staleVersion: afterStale?.version, staleIds: afterStale?.items.map((x) => x.shikimoriId), deltaVersion: afterDelta?.version, deltaIds: afterDelta?.items.map((x) => x.shikimoriId) };
  });
  assert.deepEqual(result, { staleVersion: 3, staleIds: [3], deltaVersion: 4, deltaIds: [1, 4] });
  console.log('PASS concurrent catalog writes preserve version and delta base');
  const migrated = await page.evaluate(async () => {
    await new Promise((resolve, reject) => {
      const req = indexedDB.deleteDatabase('anhub-catalog');
      req.onsuccess = resolve; req.onerror = reject;
    });
    const card = { shikimoriId: 7, titles: { ru: 'Public', en: null, original: null, private: 'fixture-secret' }, posterUrl: 'https://shikimori.one/image.png?signature=fixture-secret', year: null, type: null, genres: [], rating: null, status: null, episodes: null, episodesAired: null, nextEpisodeAt: null, releases: [{ source: 'internal', sourceId: 'fixture-secret' }], private: 'fixture-secret' };
    await new Promise((resolve, reject) => {
      const req = indexedDB.open('anhub-catalog', 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore('titles', { keyPath: 'shikimoriId' }).put(card);
        db.createObjectStore('meta').put({ version: 5, total: 1, order: [7], sources: ['fixture-secret'], degraded: [], builtAt: null, storedAt: '2026-12-27' }, 'current');
        db.createObjectStore('snapshot').put({ old: 'fixture-secret' }, 'current');
      };
      req.onsuccess = () => { req.result.close(); resolve(); };
      req.onerror = reject;
    });
    const { createIndexedDbCatalogStore } = await import('/src/app/catalog-cache.ts');
    const snapshot = await createIndexedDbCatalogStore().read();
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('anhub-catalog');
      req.onsuccess = () => {
        const db = req.result;
        const read = db.transaction(['titles','meta'], 'readonly');
        const raw = read.objectStore('titles').get(7);
        const meta = read.objectStore('meta').get('current');
        read.oncomplete = () => { resolve({ version: db.version, legacy: db.objectStoreNames.contains('snapshot'), raw: raw.result, meta: meta.result, snapshot }); db.close(); };
        read.onerror = reject;
      };
      req.onerror = reject;
    });
  });
  assert.equal(migrated.version, 3);
  assert.equal(migrated.legacy, false);
  assert.equal(migrated.snapshot.version, 5);
  assert.equal(migrated.raw.titles.ru, 'Public');
  assert.equal(migrated.raw.posterUrl, null);
  assert.deepEqual(migrated.raw.releases, []);
  assert.ok(!JSON.stringify(migrated).includes('fixture-secret'));
  console.log('PASS v2 migration retains public cards and removes old raw fields/store');

} finally { await browser?.close(); dev.kill(); }
