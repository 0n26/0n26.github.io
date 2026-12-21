// Сторож бюджета главного чанка: index-*.js не больше 150 KiB в gzip-9
// (153600 байт; метод измерения зафиксирован здесь — zlib gzipSync level 9,
// цифры gzip в выводе Vite считаются другим уровнем и для бюджета не берутся).
// Запускается из `npm run build` после vite build, поэтому работает и в
// `npm run check`, и в CI verify/preview. Ленивые чанки плеера и 3D-сцены
// легитимно большие и этим лимитом не сторожтся — проверяется только index.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

export const MAIN_CHUNK_GZIP_LIMIT_BYTES = 150 * 1024;

export function findMainChunk(assetsDir) {
  const matches = readdirSync(assetsDir)
    .filter((name) => /^index-[^/]+\.js$/.test(name))
    .sort();
  if (matches.length !== 1) {
    throw new Error(
      `Главный чанк: ожидался ровно один dist/assets/index-*.js, найдено ${matches.length}`
      + (matches.length ? `: ${matches.join(', ')}` : ' (сборка не запускалась?)'),
    );
  }
  return join(assetsDir, matches[0]);
}

export function measureMainChunk(assetsDir) {
  const path = findMainChunk(assetsDir);
  const raw = readFileSync(path);
  const gzipBytes = gzipSync(raw, { level: 9 }).length;
  return { path, rawBytes: raw.length, gzipBytes };
}

export function checkMainChunk(assetsDir) {
  const { path, rawBytes, gzipBytes } = measureMainChunk(assetsDir);
  const kib = (gzipBytes / 1024).toFixed(2);
  if (gzipBytes > MAIN_CHUNK_GZIP_LIMIT_BYTES) {
    throw new Error(
      `Главный чанк ${path} пробил бюджет: ${rawBytes} байт raw, `
      + `${gzipBytes} байт gzip-9 (${kib} KiB) при лимите `
      + `${MAIN_CHUNK_GZIP_LIMIT_BYTES} байт (150 KiB). Тяжёлые клиенты `
      + 'админки/соцслоя/экономики в оболочку не импортировать — только '
      + 'admin-home.ts, display-name.ts, list-entry.ts, economy-header.ts.',
    );
  }
  return { path, rawBytes, gzipBytes };
}

const invokedDirectly = process.argv[1]
  && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  const assetsDir = process.argv[2]
    ?? fileURLToPath(new URL('../dist/assets', import.meta.url));
  try {
    const { path, rawBytes, gzipBytes } = checkMainChunk(assetsDir);
    console.log(
      `Главный чанк ${path}: ${rawBytes} байт raw, ${gzipBytes} байт gzip-9 `
      + `(${(gzipBytes / 1024).toFixed(2)} KiB) при бюджете 150 KiB — ок.`,
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
