// Release manifest полной PWA (ADR 0024): каждая сборка публикует
// release-manifest.json — version/buildId/channel/builtAt/apiContract/
// схемы и ассеты по пакетам с SHA-256, размером и обязательностью.
// SW-роутер этапа 2 качает staging и считает дельту по этому файлу;
// здесь только генерация при сборке, staging/update UI не реализуются.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const PACKAGES = {
  core: { required: true },
  routes: { required: true },
  player: { required: false },
  scene3d: { required: false },
  fonts: { required: true },
  // Админка и changelog: догружаются фоном после обязательной готовности,
  // а не блокируют обновление у участников, которые туда не ходят.
  deferred: { required: false },
};

const DEFERRED_BASES = new Set([
  'Admin', 'AdminMatching', 'AdminReports', 'AdminShell', 'AdminVersions',
  'Changelog', 'admin', 'admin-badges', 'analytics', 'catalog-admin',
]);

// Публичные файлы оболочки: в core, чтобы хэш следил и за ними.
// 404.html/_redirects — зеркальный клей (копия index/правило), не ассеты;
// сам release-manifest.json в себя не входит (хэш самого себя невозможен).
export const PUBLIC_CORE_ASSETS = [
  'manifest.webmanifest',
  'icon.svg',
  'icon-192.png',
  'icon-512.png',
  'icon-maskable-512.png',
  'sw.js',
];

export function sha256Hex(source) {
  return createHash('sha256').update(source).digest('hex');
}

function baseName(fileName) {
  return fileName.split('/').pop().replace(/-[A-Za-z0-9_-]+\.(js|css)$/, '');
}

// Классификация по графу чанков Rollup: entry и его статические импорты —
// core; подграф плеера — player, 3D — scene3d; всё остальное — routes.
// Чанк, достижимый и из обязательного, и из необязательного подграфа,
// остаётся обязательным: необязательный пакет не должен уносить код,
// без которого не работает маршрут. Динамические импорты плеера (локали
// Video.js) — часть player, динамические маршрутов — routes.
export function classifyBundle(bundle) {
  const chunks = new Map();
  for (const [fileName, item] of Object.entries(bundle)) {
    if (item.type === 'chunk') chunks.set(fileName, item);
  }
  const reach = (roots, dynamic = false, blocked = new Set()) => {
    const seen = new Set();
    const stack = [...roots];
    while (stack.length) {
      const name = stack.pop();
      if (!name || seen.has(name) || blocked.has(name) || !chunks.has(name)) continue;
      seen.add(name);
      const chunk = chunks.get(name);
      stack.push(...(chunk.imports ?? []));
      if (dynamic) stack.push(...(chunk.dynamicImports ?? []));
    }
    return seen;
  };
  const byBase = (names) => [...chunks.keys()].filter((f) => names.includes(baseName(f)));
  const entries = [...chunks.entries()].filter(([, c]) => c.isEntry).map(([f]) => f);
  const core = reach(entries);
  const playerRoots = byBase(['Player']);
  const sceneRoots = byBase(['Scene3D', 'LazyScene']);
  // Чужие корни не пересекаем: маршрут динамически импортирует плеер и
  // 3D, но от этого они не становятся частью routes, и наоборот.
  const playerAll = reach(playerRoots, true, new Set(sceneRoots));
  const sceneAll = reach(sceneRoots, true, new Set(playerRoots));
  const routeRoots = entries.flatMap((f) => chunks.get(f).dynamicImports ?? [])
    .filter((f) => !playerRoots.includes(f) && !sceneRoots.includes(f));
  const routesAll = reach(routeRoots, true, new Set([...playerRoots, ...sceneRoots]));
  const result = new Map();
  for (const fileName of chunks.keys()) {
    if (core.has(fileName)) result.set(fileName, 'core');
    else if (playerAll.has(fileName) && !sceneAll.has(fileName) && !routesAll.has(fileName)) {
      result.set(fileName, 'player');
    } else if (sceneAll.has(fileName) && !playerAll.has(fileName) && !routesAll.has(fileName)) {
      result.set(fileName, 'scene3d');
    } else if (DEFERRED_BASES.has(baseName(fileName))) {
      result.set(fileName, 'deferred');
    } else result.set(fileName, 'routes');
  }
  return result;
}

export function packageForAsset(fileName, chunkPackages) {
  if (fileName === 'index.html') return 'core';
  if (/\.(woff2?|ttf|otf)$/.test(fileName)) return 'fonts';
  if (chunkPackages.has(fileName)) return chunkPackages.get(fileName);
  const base = baseName(fileName);
  if (base === 'index') return 'core';
  if (base === 'Player') return 'player';
  if (base === 'Scene3D' || base === 'LazyScene') return 'scene3d';
  if (DEFERRED_BASES.has(base)) return 'deferred';
  return 'routes';
}

function toBuffer(source) {
  return typeof source === 'string' ? Buffer.from(source) : Buffer.from(source);
}

// bundle — объект Rollup generateBundle; publicDir — папка public/ для
// файлов оболочки, которых в bundle нет. meta: version/channel/buildId/
// builtAt/apiContract/schemas; buildId по умолчанию — хэш хэшей ассетов,
// чтобы одинаковая сборка давала одинаковый id без CI-переменных.
export function buildReleaseManifest(bundle, publicDir, meta) {
  const chunkPackages = classifyBundle(bundle);
  const assets = [];
  const add = (path, source, pkg) => {
    const buf = toBuffer(source);
    assets.push({
      path: `/${path}`,
      sha256: sha256Hex(buf),
      size: buf.length,
      package: pkg,
      required: PACKAGES[pkg].required,
    });
  };
  for (const [fileName, item] of Object.entries(bundle)) {
    if (fileName === '404.html' || fileName === '_redirects'
      || fileName === 'release-manifest.json') continue;
    const source = item.type === 'chunk' ? item.code : item.source;
    if (source === undefined) continue;
    add(fileName, source, packageForAsset(fileName, chunkPackages));
  }
  for (const name of PUBLIC_CORE_ASSETS) {
    add(name, readFileSync(join(publicDir, name)), 'core');
  }
  assets.sort((a, b) => a.path.localeCompare(b.path));
  const packages = {};
  for (const [name, { required }] of Object.entries(PACKAGES)) {
    const own = assets.filter((a) => a.package === name);
    packages[name] = {
      required,
      size: own.reduce((sum, a) => sum + a.size, 0),
      assets: own.map((a) => a.path),
    };
  }
  const buildId = meta.buildId
    || sha256Hex(assets.map((a) => `${a.path}:${a.sha256}`).join('\n')).slice(0, 16);
  return {
    version: meta.version,
    buildId,
    channel: meta.channel,
    builtAt: meta.builtAt,
    apiContract: meta.apiContract,
    schemas: meta.schemas,
    packages,
    assets,
  };
}

function escapeAttribute(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

/**
 * Идентичность активной генерации в index.html (этап 3): вкладка заявляет
 * backend policy свою сборку, а не network manifest pending-обновления.
 * Meta ставится до финального хэша index в manifest, поэтому SW проверяет
 * именно байты с идентичностью.
 */
export function injectClientIdentity(html, manifest) {
  const identity = {
    version: manifest.version,
    buildId: manifest.buildId,
    channel: manifest.channel,
    apiContract: manifest.apiContract,
    schemas: manifest.schemas,
  };
  const meta = `<meta name="anhub-client-identity" content="${escapeAttribute(JSON.stringify(identity))}">`;
  if (html.includes('name="anhub-client-identity"')) return html;
  if (html.includes('</head>')) return html.replace('</head>', `${meta}</head>`);
  return `${meta}${html}`;
}

// Production CSP: static GitHub Pages cannot configure response headers.
// Hash the actual inline boot scripts before the release manifest hashes HTML.
// Network/media origins stay unrestricted until the live player is audited.
export function injectBuildCsp(html) {
  const hashes = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter((match) => !/\bsrc\s*=/i.test(match[1]))
    .map((match) => `'sha256-${createHash('sha256').update(match[2]).digest('base64')}'`);
  // Telegram Login Widget: только oauth-iframe. Официальный loader
  // telegram.org требует unsafe-eval и в origin сайта не выполняется.
  const policy = `script-src 'self' 'wasm-unsafe-eval' ${hashes.join(' ')}; frame-src https://oauth.telegram.org; worker-src 'self' blob:; object-src 'none'; base-uri 'self'`;
  return html.replace(/<head>/i, `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}">`);
}

// Vite-плагин: emit release-manifest.json в generateBundle post, когда
// известны все чанки и ассеты, включая index.html со splash.
export function releaseManifestPlugin(meta, publicDir) {
  return {
    name: 'anhub-release-manifest',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const index = bundle['index.html'];
        if (index?.type === 'asset' && index.source !== undefined) {
          index.source = injectBuildCsp(toBuffer(index.source).toString('utf8'));
        }
        const manifest = buildReleaseManifest(bundle, publicDir, meta);
        if (index?.type === 'asset' && index.source !== undefined) {
          const html = typeof index.source === 'string'
            ? index.source
            : Buffer.from(index.source).toString('utf8');
          const injected = injectClientIdentity(html, manifest);
          if (injected !== html) {
            index.source = injected;
            const asset = manifest.assets.find((item) => item.path === '/index.html');
            if (asset) {
              const previousSize = asset.size;
              asset.sha256 = sha256Hex(injected);
              asset.size = Buffer.byteLength(injected);
              manifest.packages.core.size += asset.size - previousSize;
            }
          }
        }
        this.emitFile({
          type: 'asset',
          fileName: 'release-manifest.json',
          source: `${JSON.stringify(manifest, null, 2)}\n`,
        });
      },
    },
  };
}
