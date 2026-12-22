import { describe, expect, it } from 'vitest';
import type { Stream } from '../src/app/catalog';
import {
  episodeForVoice, nextFallback, playableStreams, streamLabel,
} from '../src/ui/player/streams';

const hls = (quality: number): Stream => ({
  kind: 'hls', url: `https://cdn.example/${quality}.m3u8`, quality,
});
const embed: Stream = { kind: 'embed', url: 'https://player.example/embed/1', quality: null };

describe('player streams (player rebuild)', () => {
  it('playableStreams: embed и дубли URL отбрасываются, качество по убыванию', () => {
    expect(playableStreams([hls(480), embed, hls(720), hls(720)]).map((s) => s.quality))
      .toEqual([720, 480]);
    expect(playableStreams([embed])).toEqual([]);
    expect(playableStreams([])).toEqual([]);
  });

  it('streamLabel: только качество или тип, внутренние подписи скрыты', () => {
    expect(streamLabel({ ...hls(720), label: '720p' })).toBe('720p');
    expect(streamLabel({ ...hls(720), label: 'Kodik HD' })).toBe('720p');
    expect(streamLabel({ ...hls(720), label: 'HD' })).toBe('720p');
    expect(streamLabel(hls(480))).toBe('480p');
    expect(streamLabel({ kind: 'mp4', url: 'x', quality: null })).toBe('MP4');
  });

  it('nextFallback перебирает непробованные, потом цепочка исчерпана', () => {
    const streams = playableStreams([hls(720), hls(480), hls(360)]);
    const tried = new Set([streams[0].url]);
    expect(nextFallback(streams, tried)?.quality).toBe(480);
    tried.add(streams[1].url);
    expect(nextFallback(streams, tried)?.quality).toBe(360);
    tried.add(streams[2].url);
    expect(nextFallback(streams, tried)).toBeNull();
  });

  it('episodeForVoice: та же серия, иначе ближайшая меньшая, иначе первая', () => {
    expect(episodeForVoice([1, 2, 3], 2)).toBe(2);
    expect(episodeForVoice([1, 2, 3], 12)).toBe(3);
    expect(episodeForVoice([5, 6], 2)).toBe(5);
    expect(episodeForVoice([], 2)).toBeNull();
  });
});
