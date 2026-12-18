import { fileURLToPath } from 'node:url';
import preact from '@preact/preset-vite';
import { normalizePath } from 'vite';
import { defineConfig } from 'vitest/config';

// Зеркальная сборка: одна dist работает и на Cloudflare Pages (_redirects),
// и на GitHub Pages (404.html — копия index.html для чистых маршрутов).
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

export default defineConfig({
  plugins: [
    preact(),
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
  build: { chunkSizeWarningLimit: 2000 },
  test: { include: ['tests/**/*.test.{ts,mjs}'] },
});
