import { describe, expect, it } from 'vitest';
import { cardVoices, normalizeVoiceDictionary } from '../src/app/catalog';

describe('карточка на материализованном агрегате озвучек', () => {
  const dictionary = normalizeVoiceDictionary({
    items: [
      { key: 'anidub', studio: 'AniDUB', trackType: 'dub', name: 'AniDUB', sources: ['kodik'] },
      { key: 'crunchyroll:subs', studio: 'Crunchyroll', trackType: 'subs' },
      { key: '', studio: 'Broken', trackType: 'dub' },
    ],
  });

  it('voiceKeys и словарь дают тот же список, что плеер и расписание', () => {
    const voices = cardVoices({
      voiceKeys: ['anidub', 'crunchyroll:subs', 'unknown'],
      releases: [{ dubLabel: 'AnimeLIB', episodesTotal: 10 } as never],
    }, dictionary);
    expect(voices.map((v) => `${v.studio}:${v.trackType}`))
      .toEqual(['AniDUB:dub', 'Crunchyroll:subs']);
    expect(voices[1].name).toBe('Crunchyroll (субтитры)');
    expect(JSON.stringify(voices)).not.toContain('kodik');
  });

  it('без реестра — родные студии релизов тем же агрегатом', () => {
    const voices = cardVoices({
      releases: [
        { dubLabel: 'AniLibria.TV', episodesTotal: 10 } as never,
        { dubLabel: 'AnimeLIB', episodesTotal: 10 } as never,
      ],
    }, dictionary);
    expect(voices.map((v) => v.name)).toEqual(['AniLibria']);
  });
});
