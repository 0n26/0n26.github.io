import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MAIN_CHUNK_GZIP_LIMIT_BYTES, checkMainChunk, measureMainChunk,
} from '../scripts/check-main-chunk.mjs';

// Сторож бюджета главного чанка (150 KiB gzip-9): метод измерения и лимит
// зафиксированы в scripts/check-main-chunk.mjs, запуск — из npm run build,
// то есть и в npm run check, и в CI. Плеер/3D этим лимитом не сторожтся.
const dirs = [];
function assetsDir(files) {
  const dir = mkdtempSync(join(tmpdir(), 'anhub-chunk-'));
  dirs.push(dir);
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, name), content);
  }
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('бюджет главного чанка', () => {
  it('лимит — ровно 150 KiB, измерение — gzip-9 только index-чанка', () => {
    expect(MAIN_CHUNK_GZIP_LIMIT_BYTES).toBe(153600);
    const body = 'x'.repeat(10000);
    const dir = assetsDir({
      'index-abc.js': body,
      'index-abc.css': 'y'.repeat(500000),
      'Player-def.js': 'z'.repeat(2000000),
      'Scene3D-ghi.js': 'w'.repeat(2000000),
    });
    const measured = measureMainChunk(dir);
    expect(measured.rawBytes).toBe(10000);
    expect(measured.gzipBytes).toBe(gzipSync(body, { level: 9 }).length);
    expect(checkMainChunk(dir).gzipBytes).toBe(measured.gzipBytes);
  });

  it('пробитие бюджета — ошибка с размерами, а не предупреждение', () => {
    // Несжимаемый мусор: gzip-9 заведомо больше лимита.
    const body = randomBytes(200000).toString('base64');
    const dir = assetsDir({ 'index-abc.js': body });
    expect(measureMainChunk(dir).gzipBytes).toBeGreaterThan(MAIN_CHUNK_GZIP_LIMIT_BYTES);
    expect(() => checkMainChunk(dir)).toThrow(/пробил бюджет/);
  });

  it('нет или несколько index-чанков — ошибка, сторож не молчит', () => {
    expect(() => checkMainChunk(assetsDir({ 'Player-a.js': 'x' }))).toThrow(/ровно один/);
    expect(() => checkMainChunk(assetsDir({
      'index-a.js': 'x', 'index-b.js': 'y',
    }))).toThrow(/ровно один/);
  });

  it('сторож встроен в сборку, а значит в check и CI', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    expect(pkg.scripts.build).toBe('vite build && node scripts/check-main-chunk.mjs');
    expect(pkg.scripts.check).toContain('npm run build');
  });
});
