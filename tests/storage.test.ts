// Админ-аналитика free-лимитов: нормализация ответа /api/admin/storage
// и форматирование размеров.
import { describe, expect, it } from 'vitest';
import { normalizeStorage } from '../src/app/admin';
import { formatBytes, percentOfLimit } from '../src/app/analytics';

describe('normalizeStorage', () => {
  it('полный ответ backend проходит без потерь', () => {
    const data = normalizeStorage({
      generatedAt: '2026-12-19T19:00:00.000Z',
      kv: {
        keys: 42, truncated: false, knownBytes: 5_000_000, unknownSizeKeys: 7,
        groups: [{ prefix: 'index', keys: 2, knownBytes: 3_400_000, unknownSizeKeys: 1 }],
        snapshotKeys: [
          { key: 'index:v2', bytes: 3_400_000 },
          { key: 'index:v1', bytes: null },
        ],
        limits: {
          storageBytes: 1_000_000_000, valueBytes: 25 * 1024 * 1024,
          readsPerDay: 100_000, writesPerDay: 1_000, deletesPerDay: 1_000, listsPerDay: 1_000,
        },
      },
      d1: {
        sizeBytes: 5_600_000,
        rows: { matchLinks: 6152, matchQueue: 134, titleDescriptions: 4078, descriptionsWithText: 3636 },
        limits: {
          databaseBytes: 500_000_000, accountBytes: 5_000_000_000,
          rowsReadPerDay: 5_000_000, rowsWrittenPerDay: 100_000,
        },
      },
      r2: {
        enabled: false, note: 'не включён',
        limits: { storageBytesMonth: 10_000_000_000, classAPerMonth: 1_000_000, classBPerMonth: 10_000_000 },
      },
      workers: { available: false, note: 'не видно', limits: { requestsPerDay: 100_000, cpuMsPerRequest: 10 } },
      gaps: ['граница'],
    });
    expect(data.kv.snapshotKeys[0]).toEqual({ key: 'index:v2', bytes: 3_400_000 });
    expect(data.kv.snapshotKeys[1].bytes).toBeNull();
    expect(data.kv.truncated).toBe(false);
    expect(data.kv.groups[0]).toMatchObject({ prefix: 'index', keys: 2 });
    expect(data.kv.limits.deletesPerDay).toBe(1_000);
    expect(data.kv.limits.listsPerDay).toBe(1_000);
    expect(data.d1.rows.titleDescriptions).toBe(4078);
    expect(data.d1.rows.matchQueue).toBe(134);
    expect(data.d1.rows.descriptionsWithText).toBe(3636);
    expect(data.d1.limits.accountBytes).toBe(5_000_000_000);
    expect(data.d1.limits.rowsWrittenPerDay).toBe(100_000);
    expect(data.r2.enabled).toBe(false);
    expect(data.r2.limits.storageBytesMonth).toBe(10_000_000_000);
    expect(data.r2.limits.classAPerMonth).toBe(1_000_000);
    expect(data.workers.available).toBe(false);
    expect(data.generatedAt).toBe('2026-12-19T19:00:00.000Z');
    expect(data.gaps).toEqual(['граница']);
  });

  it('пустой/битый ответ: нет данных — null, а не фейковые нули', () => {
    const data = normalizeStorage(null);
    expect(data.kv.keys).toBeNull();
    expect(data.kv.truncated).toBeNull();
    expect(data.kv.knownBytes).toBeNull();
    expect(data.kv.groups).toEqual([]);
    expect(data.d1.sizeBytes).toBeNull();
    expect(data.d1.rows.matchQueue).toBeNull();
    expect(data.r2.enabled).toBeNull();
    expect(data.r2.limits.classBPerMonth).toBeNull();
    expect(data.workers.available).toBeNull();
    expect(data.generatedAt).toBeNull();
    expect(data.gaps).toEqual([]);
  });

  it('truncated и настоящий ноль сохраняются как есть', () => {
    const data = normalizeStorage({
      kv: { keys: 1000, truncated: true, knownBytes: 0, unknownSizeKeys: 0, groups: [], snapshotKeys: [], limits: {} },
      d1: { sizeBytes: 0, rows: { matchQueue: 0 }, limits: {} },
      r2: { enabled: true },
      workers: { available: true },
    });
    expect(data.kv.truncated).toBe(true);
    expect(data.kv.knownBytes).toBe(0);
    expect(data.d1.rows.matchQueue).toBe(0);
    expect(data.r2.enabled).toBe(true);
  });
});

describe('formatBytes / percentOfLimit', () => {
  it('размеры человеческим текстом', () => {
    expect(formatBytes(null)).toBe('—');
    expect(formatBytes(512)).toBe('512 Б');
    expect(formatBytes(3_374_668)).toContain('МБ');
    expect(formatBytes(1_000_000_000)).toContain('ГБ');
  });

  it('доля лимита', () => {
    expect(percentOfLimit(3_374_668, 25 * 1024 * 1024)).toContain('% лимита');
    expect(percentOfLimit(null, 100)).toBeNull();
    expect(percentOfLimit(10, 0)).toBeNull();
  });
});
