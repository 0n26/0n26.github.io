import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  PWA_BOOT_MAX_ATTEMPTS,
  PWA_DOWNLOAD_CONCURRENCY,
  PWA_GENERATION_CACHE_PREFIX,
  PWA_MANIFEST_PATH,
  PWA_META_CACHE,
  PWA_OPTIONAL_PACKAGES,
  PWA_POINTER_PATH,
  PWA_REQUIRED_PACKAGES,
  applyPending,
  canAcquireTabLock,
  heartbeatTabLock,
  parseTabLockRecord,
  tabLockWinner,
  confirmBoot,
  downloadProgress,
  emptyPointer,
  formatBytes,
  generationCacheName,
  markPendingReady,
  normalizePointer,
  planGenerationCleanup,
  planStaging,
  registerBootAttempt,
  rollbackPointer,
  safePointBlock,
  swMessageTimeoutMs,
  validateReleaseManifest,
  verifyAssetBytes,
  type ReleaseManifest,
} from '../src/app/pwa-core';

const hash = (ch: string) => ch.repeat(64);
const asset = (
  path: string, ch: string, size: number,
  pkg: 'core' | 'routes' | 'player' | 'scene3d' | 'fonts',
) => ({
  path,
  sha256: hash(ch),
  size,
  package: pkg,
  required: PWA_REQUIRED_PACKAGES.includes(pkg),
});

function manifest(buildId = 'build-2'): ReleaseManifest {
  return {
    version: '2.23.0',
    buildId,
    channel: 'stable',
    builtAt: '2026-12-21T07:00:00.000Z',
    apiContract: 1,
    schemas: { catalog: 2 },
    assets: [
      asset('/index.html', 'a', 1000, 'core'),
      asset('/assets/index-new.js', 'b', 5000, 'core'),
      asset('/assets/Catalog-new.js', 'c', 2000, 'routes'),
      asset('/assets/font.woff2', 'd', 3000, 'fonts'),
      asset('/assets/Player-new.js', 'e', 9000, 'player'),
      asset('/assets/Scene3D-new.js', 'f', 7000, 'scene3d'),
    ],
  };
}

describe('pwa-core: валидация release manifest', () => {
  it('принимает манифест этапа 1 и отклоняет битый/подменённый', () => {
    expect(validateReleaseManifest(manifest())?.buildId).toBe('build-2');
    const bad: unknown[] = [
      null, {}, { ...manifest(), channel: 'nightly' },
      { ...manifest(), assets: [] },
      { ...manifest(), assets: manifest().assets.filter((a) => a.path !== '/index.html') },
      { ...manifest(), assets: [...manifest().assets, asset('/index.html', 'a', 1, 'core')] },
      { ...manifest(), assets: [asset('/../etc/passwd', 'a', 1, 'core'), ...manifest().assets] },
      { ...manifest(), assets: [asset('https://evil.example/x.js', 'a', 1, 'core'), ...manifest().assets] },
      { ...manifest(), assets: manifest().assets.map((a) => ({ ...a, sha256: 'xyz' })) },
      // Обязательность не согласована с пакетом: player нельзя сделать required.
      {
        ...manifest(),
        assets: manifest().assets.map((a) => (a.package === 'player' ? { ...a, required: true } : a)),
      },
      { ...manifest(), builtAt: 'не дата' },
    ];
    for (const item of bad) expect(validateReleaseManifest(item)).toBeNull();
  });
});

describe('pwa-core: staging-план по хэшам', () => {
  it('неизменённые переносятся без сети, дельта — только изменённые обязательные', () => {
    const local = new Set([hash('a'), hash('d'), hash('e')]);
    const required = planStaging(manifest(), local, PWA_REQUIRED_PACKAGES);
    expect(required.transfer.map((a) => a.path)).toEqual(['/index.html', '/assets/font.woff2']);
    expect(required.download.map((a) => a.path)).toEqual([
      '/assets/index-new.js', '/assets/Catalog-new.js',
    ]);
    expect(required.deltaBytes).toBe(7000);
    // player/scene3d не входят в обязательную готовность.
    expect(required.totalBytes).toBe(11000);
    const optional = planStaging(manifest(), local, PWA_OPTIONAL_PACKAGES);
    expect(optional.transfer.map((a) => a.package)).toEqual(['player']);
    expect(optional.download.map((a) => a.package)).toEqual(['scene3d']);
    expect(optional.deltaBytes).toBe(7000);
  });

  it('перенос по хэшу работает и при другом пути ассета', () => {
    const renamed = manifest();
    renamed.assets = renamed.assets.map((a) => (
      a.path === '/assets/font.woff2' ? { ...a, path: '/assets/font-renamed.woff2' } : a
    ));
    const plan = planStaging(renamed, new Set([hash('d')]), ['fonts']);
    expect(plan.transfer).toHaveLength(1);
    expect(plan.deltaBytes).toBe(0);
  });

  it('проверка ассета требует точных размера и SHA-256', () => {
    const a = asset('/assets/x.js', 'b', 5000, 'core');
    expect(verifyAssetBytes(a, 5000, hash('b'))).toBe(true);
    expect(verifyAssetBytes(a, 4999, hash('b'))).toBe(false);
    expect(verifyAssetBytes(a, 5000, hash('c'))).toBe(false);
  });
});

describe('pwa-core: указатель поколений', () => {
  const activePointer = () => ({
    ...emptyPointer(),
    channel: 'stable' as const,
    active: 'build-1',
  });

  it('staging готов не трогает активную, применение атомарно сдвигает указатель', () => {
    const ready = markPendingReady(activePointer(), manifest(), 7000, 7000);
    expect(ready.active).toBe('build-1');
    expect(ready.pending).toBe('build-2');
    expect(ready.available).toMatchObject({ version: '2.23.0', deltaBytes: 7000 });
    const applied = applyPending(ready);
    expect(applied.active).toBe('build-2');
    expect(applied.previous).toBe('build-1');
    expect(applied.pending).toBeNull();
    expect(applied.boot).toEqual({ buildId: 'build-2', attempts: 1, confirmed: false });
  });

  it('первая генерация boot не требует, подтверждённый boot снимает failed', () => {
    const first = applyPending({ ...emptyPointer(), pending: 'build-1' });
    expect(first.active).toBe('build-1');
    expect(first.boot).toBeNull();
    const applied = applyPending(markPendingReady(activePointer(), manifest(), 1, 1));
    expect(confirmBoot(applied, 'build-1')).toBe(applied);
    const confirmed = confirmBoot({ ...applied, failedBuildId: 'build-0' }, 'build-2');
    expect(confirmed.boot?.confirmed).toBe(true);
    expect(confirmed.failedBuildId).toBeNull();
  });

  it('неудачный запуск после лимита попыток откатывается на предыдущую', () => {
    let pointer = applyPending(markPendingReady(activePointer(), manifest(), 1, 1));
    // Первая попытка уже посчитана при применении (attempts=1).
    for (let i = 0; i < PWA_BOOT_MAX_ATTEMPTS - 1; i += 1) {
      const step = registerBootAttempt(pointer);
      expect(step.rolledBack).toBe(false);
      pointer = step.pointer;
    }
    const final = registerBootAttempt(pointer);
    expect(final.rolledBack).toBe(true);
    expect(final.pointer.active).toBe('build-1');
    expect(final.pointer.previous).toBeNull();
    expect(final.pointer.failedBuildId).toBe('build-2');
    expect(final.pointer.lastError).toContain('предыдущую');
  });

  it('ручной rollback и нормализация битого указателя', () => {
    const pointer = {
      ...activePointer(), previous: 'build-0', active: 'build-1',
    };
    expect(rollbackPointer(pointer).active).toBe('build-0');
    expect(rollbackPointer(activePointer())).toEqual(activePointer());
    expect(normalizePointer(null)).toEqual(emptyPointer());
    expect(normalizePointer({ active: 42, channel: 'x', boot: { buildId: 'b' } }))
      .toMatchObject({ active: null, channel: null, boot: { buildId: 'b', attempts: 0 } });
  });

  it('очистка сносит только старые генерации, каталог/постеры/meta живут', () => {
    const pointer = {
      ...activePointer(), previous: 'build-0', pending: 'build-2',
    };
    const names = [
      generationCacheName('build-0'),
      generationCacheName('build-1'),
      generationCacheName('build-2'),
      generationCacheName('build-old'),
      'anhub-catalog-v1',
      'anhub-posters-v1',
      PWA_META_CACHE,
      'some-other-app',
    ];
    expect(planGenerationCleanup(names, pointer)).toEqual([generationCacheName('build-old')]);
    // Идущий staging защищён от очистки.
    expect(planGenerationCleanup(names, activePointer(), 'build-old'))
      .not.toContain(generationCacheName('build-old'));
    expect(generationCacheName('a/b c')).toBe(`${PWA_GENERATION_CACHE_PREFIX}a-b-c`);
  });
});

describe('pwa-core: безопасная точка и multi-tab', () => {
  it('просмотр, админское действие и грязная форма блокируют применение', () => {
    expect(safePointBlock({ watching: false, dirtyForm: false, adminBusy: false })).toBeNull();
    expect(safePointBlock({ watching: true, dirtyForm: true, adminBusy: true })).toBe('watching');
    expect(safePointBlock({ watching: false, dirtyForm: true, adminBusy: true })).toBe('admin-busy');
    expect(safePointBlock({ watching: false, dirtyForm: true, adminBusy: false })).toBe('dirty-form');
  });

  it('fallback-lock: одна вкладка-лидер, просроченный lock перехватывается', () => {
    const now = 100_000;
    const alive = { owner: 'tab-a', startedAt: now - 1000, expiresAt: now + 1000 };
    expect(canAcquireTabLock(null, 'tab-a', now)).toBe(true);
    expect(canAcquireTabLock(alive, 'tab-a', now)).toBe(true);
    expect(canAcquireTabLock(alive, 'tab-b', now)).toBe(false);
    expect(canAcquireTabLock({ ...alive, expiresAt: now - 1 }, 'tab-b', now)).toBe(true);
  });

  it('выборы fallback-lock: одновременный захват даёт одного лидера', () => {
    const now = 100_000;
    const a = { owner: 'tab-a', startedAt: now, expiresAt: now + 30_000 };
    const b = { owner: 'tab-b', startedAt: now, expiresAt: now + 30_000 };
    // Одинаковое время старта: детерминированный победитель по owner,
    // обе вкладки вычисляют одного и того же.
    expect(tabLockWinner([a, b], now)?.owner).toBe('tab-a');
    expect(tabLockWinner([b, a], now)?.owner).toBe('tab-a');
    // Более ранняя запись побеждает независимо от порядка чтения.
    const earlier = { ...b, startedAt: now - 10 };
    expect(tabLockWinner([a, earlier], now)?.owner).toBe('tab-b');
    // Просроченные записи в выборах не участвуют.
    expect(tabLockWinner([{ ...a, expiresAt: now - 1 }, b], now)?.owner).toBe('tab-b');
    expect(tabLockWinner([null, { ...a, expiresAt: now - 1 }], now)).toBeNull();
  });

  it('heartbeat продлевает только свой lock, запись старой версии читается', () => {
    const now = 100_000;
    const own = { owner: 'tab-a', startedAt: now - 5000, expiresAt: now + 1000 };
    expect(heartbeatTabLock(own, 'tab-a', now))
      .toEqual({ ...own, expiresAt: now + 30_000 });
    expect(heartbeatTabLock(own, 'tab-b', now)).toBeNull();
    expect(heartbeatTabLock(null, 'tab-a', now)).toBeNull();
    // Запись предыдущей версии без startedAt.
    expect(parseTabLockRecord('{"owner":"tab-a","expiresAt":130000}'))
      .toEqual({ owner: 'tab-a', startedAt: 100_000, expiresAt: 130_000 });
    expect(parseTabLockRecord('{"owner":42}')).toBeNull();
    expect(parseTabLockRecord('not json')).toBeNull();
  });

  it('таймауты SW: старый контроллер не блокирует применение и настройки', () => {
    expect(swMessageTimeoutMs('get-state')).toBe(3_000);
    expect(swMessageTimeoutMs('boot-ok')).toBe(3_000);
    expect(swMessageTimeoutMs('apply')).toBe(10_000);
    expect(swMessageTimeoutMs('rollback')).toBe(10_000);
    // Скачивание staging честно ждём долго.
    expect(swMessageTimeoutMs('check')).toBe(120_000);
    expect(swMessageTimeoutMs('repair')).toBe(120_000);
    expect(swMessageTimeoutMs('reset-shell')).toBe(120_000);
  });

  it('размер дельты и прогресс для prompt', () => {
    expect(formatBytes(0)).toBe('0 КБ');
    expect(formatBytes(1536)).toBe('2 КБ');
    expect(formatBytes(2.5 * 1024 * 1024)).toBe('2,5 МБ');
    expect(formatBytes(20 * 1024 * 1024)).toBe('20 МБ');
    expect(downloadProgress(0, 0)).toBe(1);
    expect(downloadProgress(50, 200)).toBe(0.25);
    expect(downloadProgress(300, 200)).toBe(1);
  });
});

describe('public/sw.js синхронизирован с pwa-core.ts', () => {
  const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');

  it('те же константы поколений и лимиты', () => {
    expect(sw).toContain(`'${PWA_META_CACHE}'`);
    expect(sw).toContain(`'${PWA_GENERATION_CACHE_PREFIX}'`);
    expect(sw).toContain(`'${PWA_POINTER_PATH}'`);
    expect(sw).toContain(`'${PWA_MANIFEST_PATH}'`);
    expect(sw).toContain(`PWA_BOOT_MAX_ATTEMPTS = ${PWA_BOOT_MAX_ATTEMPTS}`);
    expect(sw).toContain(`PWA_DOWNLOAD_CONCURRENCY = ${PWA_DOWNLOAD_CONCURRENCY}`);
    for (const pkg of [...PWA_REQUIRED_PACKAGES, ...PWA_OPTIONAL_PACKAGES]) {
      expect(sw).toContain(`'${pkg}'`);
    }
  });

  it('роутер: staging/хэш/указатель/rollback, без принудительного reload', () => {
    // Staging по manifest с проверкой SHA-256 и размера, перенос по хэшу.
    expect(sw).toContain("fetch('/release-manifest.json'");
    expect(sw).toContain('validateReleaseManifest');
    expect(sw).toContain("crypto.subtle.digest('SHA-256'");
    expect(sw).toContain('buffer.byteLength !== asset.size');
    expect(sw).toContain('localHashIndex');
    expect(sw).toContain('markPendingReady');
    expect(sw).toContain('applyPending');
    expect(sw).toContain('registerBootAttempt');
    expect(sw).toContain('rollbackPointer');
    expect(sw).toContain('planGenerationCleanup');
    expect(sw).toContain('scheduleOptional');
    // skipWaiting только первая установка или явное сообщение страницы.
    expect(sw).toContain('if (!isRouterUpdate) await self.skipWaiting()');
    expect(sw).toContain("data.action === 'skip-waiting'");
    expect(sw).not.toContain('precacheBuildAssets');
    // Каталог/постеры поколениями не удаляются.
    expect(sw).not.toMatch(/caches\.delete\(CATALOG_CACHE\)/);
    expect(sw).not.toMatch(/caches\.delete\(POSTER_CACHE\)/);
    // Манифест и роутер не кэшируются, приватное/видео мимо.
    expect(sw).toContain("url.pathname === '/release-manifest.json'");
    expect(sw).toContain('FORBIDDEN_SEGMENT_RE.test(url.pathname)');
  });

  it('менеджер страницы не перезагружает при смене контроллера', () => {
    const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');
    expect(main).not.toContain('controllerchange');
    expect(main).not.toContain('location.reload');
    expect(main).toContain("'boot-ok'");
    const manager = readFileSync(new URL('../src/app/pwa-update.tsx', import.meta.url), 'utf8');
    expect(manager).toContain('withLeaderLock');
    expect(manager).toContain('BroadcastChannel');
    expect(manager).toContain('safePointBlock(collectSafePointSignals())');
    expect(manager).toContain("import.meta.env.PROD");
  });
});
