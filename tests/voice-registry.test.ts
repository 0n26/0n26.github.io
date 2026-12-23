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

import { normalizeVoiceRegistry } from '../src/app/admin';

describe('клиент реестра озвучек админки', () => {
  it('нормализует summary, записи и ручную очередь без выдуманных нулей', () => {
    const registry = normalizeVoiceRegistry({
      generatedAt: '2026-12-22T17:00:00Z',
      summary: {
        studios: 2, tracks: 3, dubTracks: 2, subsTracks: 1, ambiguous: 1,
        checkedTitles: 10, titlesTotal: 100, coveragePercent: 10,
        degradedTitles: 1, degraded: true, lastCheckedAt: '2026-12-22T17:00:00Z',
        cycle: 1, lastBatchMs: 1200, listedTitleVoices: 30,
        playableTitleVoices: 28, episodes: 300,
      },
      items: [{
        key: 'anidub', studio: 'AniDUB', trackType: 'dub', titles: 10,
        playableTitles: 10, episodes: 120, sources: ['kodik'],
        aliases: ['AniDUB'], externalIds: ['kodik:609:voice'],
        ambiguous: false, degraded: false,
        lastObservedAt: '2026-12-22T17:00:00Z',
      }, { key: '', studio: 'Broken' }],
      total: 3, limit: 50, offset: 0, page: 1, totalPages: 1,
      ambiguousItems: [{
        key: 'jam#kodik:700:voice', studio: 'JAM', trackType: 'dub',
        titles: 1, playableTitles: 1, episodes: 12, sources: ['kodik'],
        aliases: ['JAM'], externalIds: ['kodik:700:voice'],
        ambiguous: true, degraded: true, lastObservedAt: null,
      }],
    });
    expect(registry.summary).toMatchObject({ studios: 2, tracks: 3, degraded: true });
    expect(registry.items).toHaveLength(1);
    expect(registry.items[0].externalIds).toEqual(['kodik:609:voice']);
    expect(registry.ambiguousItems[0].ambiguous).toBe(true);
    // Старый backend без ambiguousTotal: fallback — длина списка.
    expect(registry.ambiguousTotal).toBe(1);
    const paged = normalizeVoiceRegistry({
      items: [], total: 0, ambiguousItems: [],
      ambiguousTotal: 120, ambiguousLimit: 50, ambiguousOffset: 50,
    });
    expect(paged.ambiguousTotal).toBe(120);
    expect(paged.ambiguousLimit).toBe(50);
    expect(paged.ambiguousOffset).toBe(50);
    expect(normalizeVoiceRegistry(null).summary).toBeNull();
    expect(normalizeVoiceRegistry(null).total).toBeNull();
  });
});

describe('бюджет реестра в админке', () => {
  it('цена чтения, неизменные и потолок батча; старый backend — null', () => {
    const withBudget = normalizeVoiceRegistry({
      summary: {
        studios: 2, tracks: 3,
        budget: {
          day: '2026-12-23', mode: 'slowed', rowsReadUsed: 100,
          rowsReadLimit: 400000, rowsWrittenUsed: 200,
          rowsWrittenLimit: 40000, titlesToday: 50,
          avgRowsWrittenPerTitle: 3, avgRowsReadPerTitle: 2,
          unchangedTitlesToday: 40, batchCeiling: 10,
        },
      },
      items: [], total: 0,
    });
    expect(withBudget.summary?.budget).toMatchObject({
      avgRowsWrittenPerTitle: 3, avgRowsReadPerTitle: 2,
      unchangedTitlesToday: 40, batchCeiling: 10,
    });
    const oldBackend = normalizeVoiceRegistry({
      summary: {
        studios: 2, tracks: 3,
        budget: { day: '2026-12-23', mode: 'normal', avgRowsWrittenPerTitle: 35 },
      },
      items: [], total: 0,
    });
    expect(oldBackend.summary?.budget?.avgRowsReadPerTitle).toBeNull();
    expect(oldBackend.summary?.budget?.unchangedTitlesToday).toBeNull();
    expect(oldBackend.summary?.budget?.batchCeiling).toBeNull();
  });
});
