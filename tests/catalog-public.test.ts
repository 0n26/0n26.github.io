import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { publicCatalogSnapshot } from '../src/app/catalog-public';
import type { CatalogSnapshotData } from '../src/app/catalog-cache';

const card = { shikimoriId: 1, titles: { ru: 'Public', en: null, original: null, secret: 'private' }, posterUrl: 'https://shikimori.one/images/1.png?signature=secret', year: 2020, type: 'tv', genres: ['Drama'], rating: 8, status: 'released', episodes: 12, episodesAired: 12, nextEpisodeAt: null, releases: [{ source: 'internal', sourceId: 'private', streamUrl: 'private' }], secret: 'private' };
const sandbox = () => {
  const context = vm.createContext({ self: { addEventListener() {}, location: { origin: 'https://example.invalid' } }, URL, URLSearchParams, Headers, Response, Request, raw: {}, url: new URL('https://anhub-gateway.0n26.workers.dev/api/catalog/title/1') });
  vm.runInContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), context);
  return context;
};

describe('public offline catalog', () => {
  it('snapshot strips unknown fields, releases, sensitive URLs and retains public aggregates', () => {
    const raw = { version: 3, builtAt: null, total: 1, sources: ['internal'], degraded: ['internal'], items: [card], storedAt: '2026-12-27', secret: 'private' } as unknown as CatalogSnapshotData;
    const result = publicCatalogSnapshot(raw);
    expect(result.items[0]).toMatchObject({ titles: { ru: 'Public' }, posterUrl: null, releases: [], releaseCount: 1 });
    expect(result.items[0].titles).not.toHaveProperty('secret');
    expect(JSON.stringify(result)).not.toContain('private');
    expect(JSON.stringify(result)).not.toContain('internal');
  });

  it('SW title response stores metadata only, not sessions, stream links or sensitive headers', () => {
    const c = sandbox();
    c.raw = { title: card, sessionToken: 'secret', version: 1, screenshots: ['private'] };
    const result = vm.runInContext('publicCatalogPayload(raw, url)', c);
    expect(result.title).toMatchObject({ releases: [], releaseCount: 1, posterUrl: null });
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(JSON.stringify(result)).not.toContain('private');
  });

  it('SW lite page removes unknown data and unsafe poster prefixes but preserves public fields', () => {
    const c = sandbox();
    c.url = new URL('https://anhub-gateway.0n26.workers.dev/api/catalog/index?format=lite1');
    c.raw = { version: 1, total: 1, offset: 0, limit: 60, format: 'lite1', dict: { g: ['Drama'], t: ['tv'], s: [], v: [], p: ['https://shikimori.one/images/?signature=secret'], secret: 'private' }, items: [{ i: 1, r: 'Public', g: [0], p: [0, '1.png'], sessionToken: 'secret' }] };
    const result = vm.runInContext('publicCatalogPayload(raw, url)', c);
    expect(result.items[0]).toMatchObject({ i: 1, r: 'Public', g: [0] });
    expect(result.items[0]).not.toHaveProperty('p');
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  it('SW reconstructed HTML preserves security headers and rejects old boot confirmation', () => {
    const c = sandbox();
    const headers = vm.runInContext(`generationHeaders(new Headers({'content-security-policy': "default-src 'self'", 'x-frame-options': 'DENY'}), 'text/html')`, c);
    expect(headers.get('content-security-policy')).toBe("default-src 'self'");
    expect(headers.get('x-frame-options')).toBe('DENY');
    expect(headers.get('x-content-type-options')).toBe('nosniff');
    expect(vm.runInContext(`confirmBoot({active:'new',boot:{buildId:'new',confirmed:false}}, 'old').boot.confirmed`, c)).toBe(false);
    expect(vm.runInContext(`confirmBoot({active:'new',boot:{buildId:'new',confirmed:false}}, 'new').boot.confirmed`, c)).toBe(true);
  });
});
