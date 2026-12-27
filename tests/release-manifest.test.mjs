import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildReleaseManifest,
  classifyBundle,
  injectBuildCsp,
  injectClientIdentity,
  PUBLIC_CORE_ASSETS,
  sha256Hex,
} from '../scripts/release-manifest.mjs';

const chunk = (code, imports = [], isEntry = false, dynamicImports = []) => ({
  type: 'chunk', code, imports, isEntry, dynamicImports,
});

// Граф как в реальной сборке: entry тянет shared, плеер тянет shared и
// свои локали, 3D — свой чанк, маршрут — отдельный чанк.
const bundle = {
  'index.html': { type: 'asset', source: '<html>splash</html>' },
  '404.html': { type: 'asset', source: '<html>splash</html>' },
  _redirects: { type: 'asset', source: '/* /index.html 200\n' },
  'assets/index-aaa.js': chunk('core', ['assets/shared-bbb.js'], true,
    ['assets/Profile-ccc.js', 'assets/Player-ddd.js', 'assets/LazyScene-ggg.js']),
  'assets/index-aaa.css': { type: 'asset', source: 'css' },
  'assets/shared-bbb.js': chunk('shared'),
  'assets/Profile-ccc.js': chunk('route', ['assets/shared-bbb.js', 'assets/economy-hhh.js']),
  'assets/economy-hhh.js': chunk('economy'),
  'assets/Player-ddd.js': chunk('player', ['assets/shared-bbb.js', 'assets/economy-hhh.js'], false, ['assets/ru-eee.js']),
  'assets/Player-ddd.css': { type: 'asset', source: 'player css' },
  'assets/ru-eee.js': chunk('locale'),
  'assets/Scene3D-fff.js': chunk('scene'),
  'assets/LazyScene-ggg.js': chunk('lazy', ['assets/Scene3D-fff.js']),
  'assets/Admin-iii.js': chunk('admin'),
  'assets/Changelog-jjj.js': chunk('changelog'),
  'assets/inter-cyrillic-wght-normal-hhh.woff2': { type: 'asset', source: Buffer.from('font') },
};

function manifestWith(meta = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'anhub-manifest-'));
  try {
    for (const name of PUBLIC_CORE_ASSETS) writeFileSync(join(dir, name), `public ${name}`);
    return buildReleaseManifest(bundle, dir, {
      version: '2.22.2',
      channel: 'beta',
      builtAt: '2026-12-21T00:00:00.000Z',
      apiContract: 1,
      schemas: { catalog: 2 },
      ...meta,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('release manifest', () => {
  it('классифицирует пакеты по графу, shared остаётся обязательным', () => {
    const packages = classifyBundle(bundle);
    expect(packages.get('assets/index-aaa.js')).toBe('core');
    expect(packages.get('assets/shared-bbb.js')).toBe('core');
    expect(packages.get('assets/Profile-ccc.js')).toBe('routes');
    expect(packages.get('assets/Player-ddd.js')).toBe('player');
    expect(packages.get('assets/ru-eee.js')).toBe('player');
    expect(packages.get('assets/economy-hhh.js')).toBe('routes');
    expect(packages.get('assets/Scene3D-fff.js')).toBe('scene3d');
    expect(packages.get('assets/LazyScene-ggg.js')).toBe('scene3d');
    expect(packages.get('assets/Admin-iii.js')).toBe('deferred');
    expect(packages.get('assets/Changelog-jjj.js')).toBe('deferred');
  });

  it('пишет метаданные, хэши, размеры и обязательность пакетов', () => {
    const manifest = manifestWith();
    expect(manifest.version).toBe('2.22.2');
    expect(manifest.channel).toBe('beta');
    expect(manifest.apiContract).toBe(1);
    expect(manifest.schemas).toEqual({ catalog: 2 });
    expect(manifest.buildId).toMatch(/^[0-9a-f]{16}$/);
    const byPath = new Map(manifest.assets.map((a) => [a.path, a]));
    expect(byPath.get('/index.html')).toMatchObject({ package: 'core', required: true });
    expect(byPath.get('/assets/Player-ddd.js')).toMatchObject({ package: 'player', required: false });
    expect(byPath.get('/assets/Player-ddd.css')).toMatchObject({ package: 'player', required: false });
    expect(byPath.get('/assets/inter-cyrillic-wght-normal-hhh.woff2'))
      .toMatchObject({ package: 'fonts', required: true, size: 4, sha256: sha256Hex(Buffer.from('font')) });
    expect(byPath.get('/sw.js')).toMatchObject({ package: 'core', required: true });
    expect(byPath.has('/404.html')).toBe(false);
    expect(byPath.has('/_redirects')).toBe(false);
    expect(byPath.has('/release-manifest.json')).toBe(false);
    for (const asset of manifest.assets) {
      expect(asset.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(asset.size).toBeGreaterThan(0);
    }
    expect(manifest.packages.core.required).toBe(true);
    expect(manifest.packages.routes.required).toBe(true);
    expect(manifest.packages.player.required).toBe(false);
    expect(manifest.packages.scene3d.required).toBe(false);
    expect(manifest.packages.deferred.required).toBe(false);
    expect(manifest.packages.fonts.size).toBe(4);
  });

  it('встраивает identity активной генерации в index один раз', () => {
    const html = '<html><head><title>AnHub</title></head><body></body></html>';
    const manifest = manifestWith({ buildId: 'build-old' });
    const injected = injectClientIdentity(html, manifest);
    expect(injected).toContain('name="anhub-client-identity"');
    expect(injected).toContain('&quot;buildId&quot;:&quot;build-old&quot;');
    expect(injected).toContain('&quot;channel&quot;:&quot;beta&quot;');
    expect(injectClientIdentity(injected, manifest)).toBe(injected);
  });

  it('buildId детерминирован без CI и уважает явный', () => {
    expect(manifestWith().buildId).toBe(manifestWith().buildId);
    expect(manifestWith({ buildId: 'abc123' }).buildId).toBe('abc123');
  });
});

describe('шрифты только нужные', () => {
  const css = readFileSync(new URL('../src/fonts.css', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');

  it('main импортирует свой fonts.css, а не полные пакеты', () => {
    expect(main).toContain("import './fonts.css';");
    expect(main).not.toContain('@fontsource-variable/inter\';');
    expect(main).not.toContain('@fontsource/unbounded/600.css');
  });

  it('только кириллица/латиница и только woff2', () => {
    expect(css).toContain('inter-cyrillic-wght-normal.woff2');
    expect(css).toContain('inter-latin-wght-normal.woff2');
    expect(css).toContain('unbounded-cyrillic-600-normal.woff2');
    expect(css).toContain('unbounded-latin-600-normal.woff2');
    expect(css).not.toMatch(/greek|vietnamese/);
    expect(css).not.toMatch(/\.woff['")]/);
  });
});

describe('production CSP', () => {
  it('разрешает только Telegram oauth frame, без loader и unsafe-eval', () => {
    const html = injectBuildCsp('<html><head></head><body><script>boot()</script></body></html>');
    expect(html).toContain('script-src');
    expect(html).not.toContain('https://telegram.org');
    expect(html).not.toContain("'unsafe-eval'");
    expect(html).toContain('frame-src https://oauth.telegram.org');
    expect(html).toContain("object-src 'none'");
  });
});
