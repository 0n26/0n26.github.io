import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import preact from '@preact/preset-vite';
import { normalizePath } from 'vite';
import { defineConfig } from 'vitest/config';
import { releaseManifestPlugin } from './scripts/release-manifest.mjs';
// @ts-expect-error -- служебный .mjs без типов, как release-manifest
import { publicBetaInfo } from './scripts/release-beta.mjs';
import { API_CONTRACT, SCHEMA_VERSIONS } from './src/app/schemas';

// Зеркальная сборка: dist содержит _redirects для Cloudflare Pages и 404.html
// (копию index.html) для GitHub Pages. Важно: на Cloudflare 404.html деплоить нельзя,
// Pages отдаёт его со статусом 404 вместо SPA-fallback, поэтому для Cloudflare
// собирается .cloudflare-dist без 404.html (npm run build:cloudflare), проверено вживую.
const mirrorFallback = {
  name: 'anhub-mirror-fallback',
  apply: 'build' as const,
  generateBundle: {
    order: 'post' as const,
    handler(
      _options: unknown,
      bundle: Record<string, { type: string; source?: string | Uint8Array }>,
      emit: (asset: { type: 'asset'; fileName: string; source: string | Uint8Array }) => void,
    ) {
      const index = bundle['index.html'];
      if (index?.type !== 'asset' || index.source === undefined) {
        throw new Error('Missing index.html for mirror fallback');
      }
      emit({ type: 'asset', fileName: '404.html', source: index.source });
      emit({ type: 'asset', fileName: '_redirects', source: '/* /index.html 200\n' });
    },
  },
};

// Версия интерфейса — первый релиз корневого changelog.md. Файл собирает
// release.mjs из коммитов; Pages CI materialize кладёт changelog тега до
// сборки, Cloudflare/preview собираются из синхронизированного в main файла.
const changelogMarkdown = readFileSync(new URL('./changelog.md', import.meta.url), 'utf8');
const appVersion = /^##\s+\[?(\d+\.\d+\.\d+)\b/m.exec(changelogMarkdown)?.[1];
if (!appVersion) throw new Error('В changelog.md нет заголовка релиза для версии интерфейса');

// Beta candidate этапа 2: данные считает preview-build CI
// (scripts/release-beta.mjs) и передаёт окружением только beta-сборке.
// Production окружения не получает, define остаётся null и подпись
// интерфейса — версия релиза из changelog.
const betaData = process.env.ANHUB_CHANNEL === 'beta' && process.env.ANHUB_BETA_INFO
  ? JSON.parse(process.env.ANHUB_BETA_INFO)
  : null;
// Список «Готовится» отдельным define: его импортирует только ленивая
// страница changelog, главный чанк несёт лишь подпись кандидата.
const { items: betaItems = [] } = betaData ?? {};
const betaInfo = publicBetaInfo(betaData);

export default defineConfig({
  define: {
    __ANHUB_VERSION__: JSON.stringify(appVersion),
    __ANHUB_BETA_INFO__: JSON.stringify(betaData ? betaInfo : null),
    // Главному чанку нужна только подпись кандидата: полные данные
    // остаются define ленивой страницы changelog (beta-items.ts).
    __ANHUB_BETA_LABEL__: JSON.stringify(betaInfo?.label ?? null),
    __ANHUB_BETA_BUILD__: JSON.stringify(betaInfo?.buildId?.slice(0, 7) ?? null),
    __ANHUB_BETA_ITEMS__: JSON.stringify(betaItems),
  },
  plugins: [
    preact(),
    // Release manifest PWA (ADR 0024): пакеты/хэши/канал каждой сборки.
    // beta ставит preview-сборка CI (ANHUB_CHANNEL=beta), зеркала — stable.
    releaseManifestPlugin({
      version: appVersion,
      buildId: process.env.ANHUB_BUILD_ID || process.env.GITHUB_SHA || undefined,
      channel: process.env.ANHUB_CHANNEL === 'beta' ? 'beta' : 'stable',
      builtAt: process.env.SOURCE_DATE_EPOCH
        ? new Date(Number(process.env.SOURCE_DATE_EPOCH) * 1000).toISOString()
        : new Date().toISOString(),
      apiContract: API_CONTRACT,
      schemas: { ...SCHEMA_VERSIONS },
    }, fileURLToPath(new URL('./public/', import.meta.url))),
    {
      name: mirrorFallback.name,
      apply: 'build' as const,
      generateBundle: {
        order: 'post' as const,
        handler(options: unknown, bundle: Record<string, { type: string; source?: string | Uint8Array }>) {
          mirrorFallback.generateBundle.handler(options, bundle, (asset) => this.emitFile(asset));
        },
      },
    },
  ],
  resolve: {
    alias: {
      react: 'preact/compat',
      'react-dom': 'preact/compat',
      'react-dom/client': 'preact/compat/client',
      'react/jsx-runtime': 'preact/jsx-runtime',
    },
  },
  server: {
    fs: {
      deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**',
        `${normalizePath(fileURLToPath(new URL('./services/', import.meta.url)))}**`],
    },
  },
  // Предупреждение Vite — не бюджет: плеер и 3D легитимно ~0,9 МБ raw.
  // Бюджет главного чанка (150 KiB gzip-9) сторожит scripts/check-main-chunk.mjs
  // из npm run build; лимит 1000 здесь лишь не даёт росту чанков пройти тихо.
  build: { chunkSizeWarningLimit: 1000 },
  test: {
    include: ['tests/**/*.test.{ts,mjs}'],
    // Функциональные тесты чистые и детерминированные, глобалы
    // переставляются в beforeEach каждого файла: переиспользование
    // воркеров вдвое ускоряет прогон без потери изоляции данных.
    // UI/e2e скрипты (tests/*.e2e.mjs) в прогон не входят и в CI
    // не запускаются — только локально вручную.
    isolate: false,
  },
});
