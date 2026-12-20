import { describe, expect, it } from 'vitest';
import type { Stream } from '../src/app/catalog';
import {
  HLS_BUFFER_CONFIG, initialQualityCap, initialStream, isSlowConnection,
  shouldPrefetchNextEpisode, shouldPreloadPlayerChunk, streamCacheKey,
} from '../src/ui/player/buffering';
import { nextFallback, playableStreams } from '../src/ui/player/streams';

const hls = (quality: number): Stream => ({
  kind: 'hls', url: `https://cdn.example/${quality}.m3u8`, quality,
});
const mp4 = (quality: number): Stream => ({
  kind: 'mp4', url: `https://cdn.example/${quality}.mp4`, quality,
});

describe('player buffering', () => {
  it('конфиг hls.js: увеличенный буфер вперёд и быстрый старт ABR', () => {
    expect(HLS_BUFFER_CONFIG.maxBufferLength).toBeGreaterThanOrEqual(60);
    expect(HLS_BUFFER_CONFIG.maxMaxBufferLength)
      .toBeGreaterThan(HLS_BUFFER_CONFIG.maxBufferLength);
    expect(HLS_BUFFER_CONFIG.backBufferLength).toBeGreaterThan(0);
    expect(HLS_BUFFER_CONFIG.startLevel).toBe(-1);
    expect(HLS_BUFFER_CONFIG.abrEwmaDefaultEstimate).toBeLessThanOrEqual(1_500_000);
    expect(HLS_BUFFER_CONFIG.startFragPrefetch).toBe(true);
  });

  it('initialStream: старт не выше 720p, HLS важнее MP4 при равном качестве', () => {
    expect(initialStream([hls(1080), hls(720), hls(480)])?.quality).toBe(720);
    expect(initialStream([mp4(720), hls(720)])?.kind).toBe('hls');
    expect(initialStream([hls(480), hls(360)])?.quality).toBe(480);
  });

  it('initialStream: все выше потолка — самый лёгкий, пустой список — null', () => {
    expect(initialStream([hls(2160), hls(1080)])?.quality).toBe(1080);
    expect(initialStream([])).toBeNull();
    const unknown: Stream = { kind: 'hls', url: 'https://cdn.example/x.m3u8', quality: null };
    expect(initialStream([hls(1080), unknown])).toBe(unknown);
  });

  it('слабый канал: старт не выше 480p, чанк плеера заранее не качаем', () => {
    expect(isSlowConnection({})).toBe(false);
    expect(isSlowConnection({ effectiveType: '4g', downlink: 10 })).toBe(false);
    expect(isSlowConnection({ saveData: true })).toBe(true);
    expect(isSlowConnection({ effectiveType: '3g' })).toBe(true);
    expect(isSlowConnection({ effectiveType: '4g', downlink: 0.8 })).toBe(true);
    expect(isSlowConnection({ effectiveType: '4g', downlink: 1.3 })).toBe(false);
    expect(initialQualityCap({ effectiveType: '3g' })).toBe(480);
    expect(initialQualityCap({ effectiveType: '4g', downlink: 10 })).toBe(720);
    expect(initialStream(
      [hls(1080), hls(720), hls(480), hls(360)],
      initialQualityCap({ downlink: 0.8 }),
    )?.quality).toBe(480);
    // Ниже потолка ничего нет — самый лёгкий из доступных, не пустота.
    expect(initialStream([hls(1080), hls(720)], 480)?.quality).toBe(720);
    expect(shouldPreloadPlayerChunk({ effectiveType: '4g' })).toBe(true);
    expect(shouldPreloadPlayerChunk({ saveData: true })).toBe(false);
    expect(shouldPreloadPlayerChunk({ downlink: 0.8 })).toBe(false);
  });

  it('nextFallback при падении уходит вниз по качеству, а не вверх', () => {
    const streams = playableStreams([hls(1080), hls(720), hls(480)]);
    const tried = new Set([streams.find((s) => s.quality === 720)!.url]);
    expect(nextFallback(streams, tried)?.quality).toBe(480);
    tried.add(streams.find((s) => s.quality === 480)!.url);
    expect(nextFallback(streams, tried)?.quality).toBe(1080);
  });

  it('shouldPrefetchNextEpisode: только в последние 90 секунд', () => {
    expect(shouldPrefetchNextEpisode(100, 1400)).toBe(false);
    expect(shouldPrefetchNextEpisode(1350, 1400)).toBe(true);
    expect(shouldPrefetchNextEpisode(1400, 1400)).toBe(false);
    expect(shouldPrefetchNextEpisode(10, Number.NaN)).toBe(false);
  });

  it('streamCacheKey разделяет озвучки и серии', () => {
    expect(streamCacheKey('anidub', 1)).not.toBe(streamCacheKey('anidub', 2));
    expect(streamCacheKey('anidub', 1)).not.toBe(streamCacheKey('shiza', 1));
  });
});
