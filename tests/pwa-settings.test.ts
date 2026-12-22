import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  catalogTimeLabel,
  channelLabel,
  classifyCache,
  planShellReset,
  summarizePackages,
  summarizeStorage,
  summarizeUpdateStatus,
} from '../src/app/pwa-settings-core';
import { PWA_REQUIRED_PACKAGES, type ReleaseManifest } from '../src/app/pwa-core';

const hash = (ch: string) => ch.repeat(64);
const asset = (
  path: string, ch: string, size: number,
  pkg: 'core' | 'routes' | 'player' | 'scene3d' | 'fonts',
) => ({
  path, sha256: hash(ch), size, package: pkg,
  required: PWA_REQUIRED_PACKAGES.includes(pkg),
});

const manifest: ReleaseManifest = {
  version: '2.26.0',
  buildId: 'build-4',
  channel: 'beta',
  builtAt: '2026-12-21T07:00:00.000Z',
  apiContract: 1,
  schemas: { catalog: 2 },
  assets: [
    asset('/index.html', 'a', 1000, 'core'),
    asset('/assets/Profile-x.js', 'b', 2000, 'routes'),
    asset('/assets/font.woff2', 'c', 3000, 'fonts'),
    asset('/assets/Player-x.js', 'd', 9000, 'player'),
    asset('/assets/Scene3D-x.js', 'e', 7000, 'scene3d'),
  ],
};

describe('pwa-settings: пакеты и офлайн-доступность', () => {
  it('обязательные офлайн при активной генерации, optional по указателю', () => {
    const packages = summarizePackages({
      manifest,
      hasActiveGeneration: true,
      optionalReady: { player: true, scene3d: false },
      optionalStatus: 'idle',
    });
    const byName = Object.fromEntries(packages.map((p) => [p.package, p]));
    expect(byName.core).toMatchObject({ offline: true, state: 'ready', sizeBytes: 1000 });
    expect(byName.routes.offline).toBe(true);
    expect(byName.fonts.offline).toBe(true);
    expect(byName.player).toMatchObject({ offline: true, sizeBytes: 9000, required: false });
    expect(byName.scene3d).toMatchObject({ offline: false, state: 'missing' });
  });

  it('догрузка optional и отсутствие данных не выдумывают готовность', () => {
    const downloading = summarizePackages({
      manifest, hasActiveGeneration: true, optionalStatus: 'downloading',
    });
    expect(downloading.find((p) => p.package === 'player')?.state).toBe('downloading');
    const unknown = summarizePackages({ manifest: null, hasActiveGeneration: false });
    expect(unknown.every((p) => p.state === 'unknown' && !p.offline)).toBe(true);
    const noSw = summarizePackages({
      manifest, hasActiveGeneration: false, hasServiceWorker: false,
    });
    expect(noSw.every((pkg) => pkg.state === 'unknown')).toBe(true);
    const noGeneration = summarizePackages({ manifest, hasActiveGeneration: false });
    expect(noGeneration.every((p) => p.state === 'missing')).toBe(true);
  });
});

describe('pwa-settings: storage и сброс оболочки', () => {
  it('estimate/quota/persistent сводятся честно, без данных — прочерк', () => {
    const summary = summarizeStorage({
      usage: 50 * 1024 * 1024, quota: 200 * 1024 * 1024, persistent: true,
    });
    expect(summary.usageRatio).toBeCloseTo(0.25);
    expect(summary.persistent).toBe(true);
    expect(summary.usageLabel).toContain('МБ');
    const empty = summarizeStorage({});
    expect(empty).toMatchObject({
      usageBytes: null, quotaBytes: null, usageRatio: null, persistent: null,
      usageLabel: 'нет данных', quotaLabel: 'нет данных',
    });
    expect(summarizeStorage({ usage: 10, quota: 0 }).usageRatio).toBeNull();
  });

  it('сброс оболочки после проверенной замены удаляет только чужие генерации', () => {
    const caches = [
      'anhub-gen-build-4', 'anhub-gen-build-3', 'anhub-pwa-meta-v1',
      'anhub-catalog-v1', 'anhub-posters-v1', 'anhub-shell-v2', 'чужой-кэш',
    ];
    // Замена build-4 уже поставлена и проверена: она и указатель остаются,
    // каталог/постеры/legacy не трогаются.
    expect(planShellReset(caches, 'build-4')).toEqual(['anhub-gen-build-3']);
    expect(classifyCache('anhub-catalog-v1')).toBe('catalog');
    expect(classifyCache('anhub-posters-v1')).toBe('posters');
    expect(classifyCache('anhub-gen-x')).toBe('shell');
  });

  it('SW-роутер умеет reset-shell и не сносит каталог/постеры', () => {
    const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
    expect(sw).toContain("data.action === 'reset-shell'");
    expect(sw).toContain('async function resetShell');
    const resetBody = sw.slice(sw.indexOf('async function resetShell'));
    const body = resetBody.slice(0, resetBody.indexOf('\n}\n'));
    // Атомарность: resetShell сам ничего не удаляет до staging, удаление
    // остальных генераций — после успеха внутри checkForUpdate.
    expect(body).toContain('reset: true');
    expect(body).not.toContain('caches.delete');
    expect(body).not.toContain('CATALOG_CACHE');
    expect(body).not.toContain('POSTER_CACHE');
    const stagingAt = sw.indexOf('await obtainAssets(assets, targetCache');
    const deleteAt = sw.indexOf('if (reset) {');
    expect(stagingAt).toBeGreaterThan(-1);
    expect(deleteAt).toBeGreaterThan(stagingAt);
  });
});

describe('styles.css: правила этапа 4 не спрятаны в чужой media query', () => {
  it('скобки сбалансированы, онбординг/настройки на верхнем уровне', () => {
    const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    let depth = 0;
    for (const line of css.split('\n')) {
      // Базовые правила этапа 4 — верхний уровень; мобильные переопределения
      // внутри @media (max-width: 640px) в конце файла допустимы.
      if (/^\.(pwa-install|pwa-settings|pwa-beta-badge)[\s{]/.test(line.trim())
        && !line.includes('flex: 1 1 auto')
        && !line.includes('grid-template-columns: 1fr')) {
        expect(depth, line.trim()).toBe(0);
      }
      depth += (line.match(/{/g) ?? []).length - (line.match(/}/g) ?? []).length;
      expect(depth).toBeGreaterThanOrEqual(0);
    }
    expect(depth).toBe(0);
  });
});

describe('pwa-settings: состояние обновления, каталог, канал', () => {
  it('готовая дельта, ошибка и актуальная версия различаются', () => {
    expect(summarizeUpdateStatus({
      status: 'ready',
      available: { version: '2.26.0', deltaBytes: 12345, ready: true },
      lastCheckedAt: 1,
    })).toMatchObject({ kind: 'ready', deltaBytes: 12345 });
    expect(summarizeUpdateStatus({
      status: 'error', error: 'Хэш не совпал', available: null,
    })).toMatchObject({ kind: 'error', label: 'Хэш не совпал' });
    expect(summarizeUpdateStatus({
      status: 'idle', available: null, lastCheckedAt: 123,
    }).kind).toBe('current');
    expect(summarizeUpdateStatus(null).kind).toBe('unknown');
    expect(summarizeUpdateStatus({
      status: 'downloading',
      available: { version: '2.26.0', deltaBytes: 10, ready: false },
    }).kind).toBe('downloading');
  });

  it('время каталога: сохранён, возраст, версия и число тайтлов', () => {
    const now = Date.parse('2026-12-21T12:00:00Z');
    const label = catalogTimeLabel({
      storedAt: '2026-12-21T11:30:00Z', builtAt: null, version: 42, total: 24528,
    }, now);
    expect(label).toContain('30 мин назад');
    expect(label).toContain('версия каталога 42');
    expect(label).toContain('24');
    expect(catalogTimeLabel(null, now)).toContain('ещё не сохранена');
    expect(catalogTimeLabel({ storedAt: null, builtAt: null }, now))
      .toContain('ещё не сохранена');
  });

  it('канал beta подписан явно и по сборке, и по хосту', () => {
    expect(channelLabel('beta', false)).toContain('beta');
    expect(channelLabel('stable', true)).toContain('beta');
    expect(channelLabel('stable', false)).toContain('stable');
    expect(channelLabel(null, false)).toBe('нет данных');
  });
});
