// Фокус-тесты оверлеев AnHub (регрессия обхода preact/compat, спайк этапа 0).
// Запуск: npm run build && npm run test:focus  (скрипт сам поднимает vite preview)
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://localhost:4173';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`);
};

function chromiumExe() {
  if (process.env.CHROMIUM_EXE) return process.env.CHROMIUM_EXE;
  const root = join(process.env.HOME, '.cache/ms-playwright');
  for (const dir of readdirSync(root).filter((d) => d.startsWith('chromium-')).sort().reverse()) {
    const exe = join(root, dir, 'chrome-linux64/chrome');
    if (existsSync(exe)) return exe;
  }
  throw new Error('Chromium не найден в ~/.cache/ms-playwright, задайте CHROMIUM_EXE');
}

const preview = spawn('./node_modules/.bin/vite', ['preview', '--port', '4173', '--strictPort'], {
  stdio: 'pipe',
});
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* ждём */ }
    await new Promise((r) => setTimeout(r, 500));
  }

  const browser = await chromium.launch({
    executablePath: chromiumExe(),
    args: ['--use-gl=angle', '--enable-unsafe-webgpu', '--mute-audio'],
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  // popErrorScope — известное ограничение WebGPU/SwiftShader в headless (спайк этапа 0).
  page.on('pageerror', (e) => { if (!e.message.includes('popErrorScope')) errors.push(e.message); });

  // Gateway замокан, сессия админа подставлена: каталог этапа 3 с карточками.
  const admin = { id: 'u1', username: 'admin', avatarUrl: null, role: 'admin' };
  const catalogTitle = {
    shikimoriId: 52991,
    titles: { ru: 'Фрирен', en: 'Frieren', original: 'Sousou no Frieren' },
    posterUrl: null, year: 2023, type: 'tv', genres: ['Драма'], rating: 9.31,
    status: 'released', episodes: 28, episodesAired: 28, nextEpisodeAt: null,
    description: 'Эльфийка-маг отправляется в путешествие.\n\nВторой абзац описания с Shikimori.',
    releases: [{ source: 'aniliberty', sourceId: 'frieren', dubLabel: 'AniLiberty',
      episodesTotal: 28, posterUrl: null, year: 2023, type: 'tv', updatedAt: null, scheduleDay: null }],
    voices: [
      { id: 'v-studio', name: 'Студийная', episodeCount: 28 },
      { id: 'v-fan', name: 'Любительская', episodeCount: 12 },
      { id: 'v-broken', name: 'Сломанная', episodeCount: 1 },
      // Длинный список озвучек: регрессия пустого хвоста меню плеера.
      ...Array.from({ length: 21 }, (_, i) => (
        { id: `v-extra-${i}`, name: `Дополнительная ${i + 1}`, episodeCount: 28 }
      )),
    ],
  };
  // Однотонный 20-секундный mp4 для мок-потоков плеера.
  const tinyMp4 = Buffer.from(
    'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAQvbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAATiAAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAA1l0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAATiAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAKAAAABaAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAE4gAAAgAAABAAAAAALRbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAFAABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAACfG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAjxzdGJsAAAAwHN0c2QAAAAAAAAAAQAAALBhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAKAAWgBIAAAASAAAAAAAAAABFUxhdmM2Mi4yOC4xMDIgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAANmF2Y0MBZAAK/+EAGWdkAAqs5Ao35MBEAAADAAQAAAMAEDxIlEgBAAZo6+Dksiz9+PgAAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAAAAxgAAAAAAAAAGHN0dHMAAAAAAAAAAQAAACgAACAAAAAAYHN0c3MAAAAAAAAAFAAAAAEAAAADAAAABQAAAAcAAAAJAAAACwAAAA0AAAAPAAAAEQAAABMAAAAVAAAAFwAAABkAAAAbAAAAHQAAAB8AAAAhAAAAIwAAACUAAAAnAAAAGGN0dHMAAAAAAAAAAQAAACgAACAAAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAAoAAAAAQAAALRzdHN6AAAAAAAAAAAAAAAoAAAC3wAAAA4AAAAyAAAADgAAADIAAAAOAAAAMgAAAA4AAAAzAAAADgAAADMAAAAOAAAAMwAAAA4AAAAzAAAADgAAADMAAAAOAAAAMwAAAA4AAAAzAAAADgAAADMAAAAOAAAAMwAAAA4AAAAzAAAADgAAADMAAAAOAAAAMwAAAA4AAAAzAAAADgAAADMAAAAOAAAAMwAAAA4AAAAyAAAADgAAABRzdGNvAAAAAAAAAAEAAARfAAAAYnVkdGEAAABabWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAtaWxzdAAAACWpdG9vAAAAHWRhdGEAAAABAAAAAExhdmY2Mi4xMi4xMDIAAAAIZnJlZQAAB8RtZGF0AAACqgYF//+m3EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3JlIDE2NCByMzEwOCAzMWUxOWY5IC0gSC4yNjQvTVBFRy00IEFWQyBjb2RlYyAtIENvcHlsZWZ0IDIwMDMtMjAyMyAtIGh0dHA6Ly93d3cudmlkZW9sYW4ub3JnL3gyNjQuaHRtbCAtIG9wdGlvbnM6IGNhYmFjPTEgcmVmPTMgZGVibG9jaz0xOjA6MCBhbmFseXNlPTB4MzoweDExMyBtZT1oZXggc3VibWU9NyBwc3k9MSBwc3lfcmQ9MS4wMDowLjAwIG1peGVkX3JlZj0xIG1lX3JhbmdlPTE2IGNocm9tYV9tZT0xIHRyZWxsaXM9MSA4eDhkY3Q9MSBjcW09MCBkZWFkem9uZT0yMSwxMSBmYXN0X3Bza2lwPTEgY2hyb21hX3FwX29mZnNldD0tMiB0aHJlYWRzPTMgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz0xIGJfcHlyYW1pZD0wIGJfYWRhcHQ9MSBiX2JpYXM9MCBkaXJlY3Q9MSB3ZWlnaHRiPTEgb3Blbl9nb3A9MCB3ZWlnaHRwPTIga2V5aW50PTIga2V5aW50X21pbj0xIHNjZW5lY3V0PTQwIGludHJhX3JlZnJlc2g9MCByY19sb29rYWhlYWQ9MiByYz1jcmYgbWJ0cmVlPTEgY3JmPTQwLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MToxLjAwAIAAAAAtZYiEAFP//oQfwKWh0QKZRxQLslc6+QvDLNwk7QXP/gduu1uGYLANWADDiF05AAAACkGaJbEEvwAAm4AAAAAuZYiCABb//qcv4FLxuhJkVW5YMI2v9hGLiSBdw9wblZ5CAdze/zrgErABZwwasQAAAApBmiWxBL8AAJuAAAAALmWIhABb//6nL+BS8boSZFVuWDCNr/YRi4kgXcPcG5WeQgHc3v864BKwAWcMGrEAAAAKQZolsQS/AACbgQAAAC5liIIAFv/+py/gUvG6EmRVblgwja/2EYuJIF3D3BuVnkIB3N7/OuASsAFnDBqxAAAACkGaJbEEvwAAm4EAAAAvZYiEAF///r1n5lj1fHLDc6SGG8JX/S6TCMUn3vHZF9r4uOkE65MQATEAD6B/FIAAAAAKQZolsQS/AACbgAAAAC9liIIAF//+vWfmWPV8csNzpIYbwlf9LpMIxSfe8dkX2vi46QTrkxABMQAPoH8UgQAAAApBmiWxBL8AAJuAAAAAL2WIhABf//69Z+ZY9Xxyw3OkhhvCV/0ukwjFJ97x2Rfa+LjpBOuTEAExAA+gfxSAAAAACkGaJbEEvwAAm4EAAAAvZYiCABf//r1n5lj1fHLDc6SGG8JX/S6TCMUn3vHZF9r4uOkE65MQATEAD6B/FIEAAAAKQZolsQS/AACbgQAAAC9liIQAX//+vWfmWPV8csNzpIYbwlf9LpMIxSfe8dkX2vi46QTrkxABMQAPoH8UgAAAAApBmiWxBL8AAJuAAAAAL2WIggAX//69Z+ZY9Xxyw3OkhhvCV/0ukwjFJ97x2Rfa+LjpBOuTEAExAA+gfxSBAAAACkGaJbEEvwAAm4AAAAAvZYiEAF///r1n5lj1fHLDc6SGG8JX/S6TCMUn3vHZF9r4uOkE65MQATEAD6B/FIAAAAAKQZolsQS/AACbgQAAAC9liIIAF//+vWfmWPV8csNzpIYbwlf9LpMIxSfe8dkX2vi46QTrkxABMQAPoH8UgAAAAApBmiWxBL8AAJuBAAAAL2WIhABf//69Z+ZY9Xxyw3OkhhvCV/0ukwjFJ97x2Rfa+LjpBOuTEAExAA+gfxSBAAAACkGaJbEEvwAAm4AAAAAvZYiCABf//r1n5lj1fHLDc6SGG8JX/S6TCMUn3vHZF9r4uOkE65MQATEAD6B/FIEAAAAKQZolsQS/AACbgAAAAC9liIQAX//+vWfmWPV8csNzpIYbwlf9LpMIxSfe8dkX2vi46QTrkxABMQAPoH8UgQAAAApBmiWxBL8AAJuBAAAAL2WIggAX//69Z+ZY9Xxyw3OkhhvCV/0ukwjFJ97x2Rfa+LjpBOuTEAExAA+gfxSAAAAACkGaJbEEvwAAm4AAAAAvZYiEAF///r1n5lj1fHLDc6SGG8JX/S6TCMUn3vHZF9r4uOkE65MQATEAD6B/FIEAAAAKQZolsQS/AACbgAAAAC9liIIAF//+vWfmWPV8csNzpIYbwlf9LpMIxSfe8dkX2vi46QTrkxABMQAPoH8UgQAAAApBmiWxBL8AAJuAAAAAL2WIhABf//69Z+ZY9Xxyw3OkhhvCV/0ukwjFJ97x2Rfa+LjpBOuTEAExAA+gfxSBAAAACkGaJbEEvwAAm4EAAAAuZYiCABb//qcv4FLxuhJkVW5YMI2v9hGLiSBdw9wblZ5CAdze/zrgErABZwwasQAAAApBmiWxBL8AAJuB',
    'base64',
  );
  // Очередь матчинга: 45 pending — пагинация по 20, ручной ID с ошибками.
  const queueItems = Array.from({ length: 45 }, (_, i) => ({
    source: 'animevost', sourceId: `q${i + 1}`,
    release: {
      titles: { ru: `Спорный релиз ${i + 1}`, en: null, original: null },
      year: 2024, type: 'tv', episodesTotal: 12, posterUrl: null, dubLabel: 'AnimeVost',
    },
    candidates: i === 0 ? [{
      shikimoriId: 52991, name: 'Sousou no Frieren', russian: 'Фрирен',
      year: 2023, type: 'tv', score: 0.8,
    }] : [],
    status: 'pending', createdAt: '2026-12-19T10:00:00Z', updatedAt: '2026-12-19T10:00:00Z',
  }));
  // AniSkip замокан: опенинг серии 2 на 5–15 секунде мок-видео (20 с).
  await page.route('https://api.aniskip.com/**', async (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      found: true,
      results: [{
        interval: { startTime: 5, endTime: 15 }, skipType: 'op',
        skipId: 'mock-op', episodeLength: 20,
      }],
    }),
  }));
  let mockMyReview = null;
  await page.route('https://anhub-gateway.0n26.workers.dev/**', async (route) => {
    const url = route.request().url();
    const json = (body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.endsWith('/api/catalog/version')) {
      return json({ version: 2, builtAt: null, total: 1, degraded: [] });
    }
    if (url.includes('/api/catalog/snapshot')) {
      return json({ version: 2, builtAt: null, total: 1, degraded: [], part: 0, parts: 1, items: [catalogTitle] });
    }
    if (url.includes('/api/catalog/index') || url.includes('/api/catalog/search')) {
      return json({ version: 2, builtAt: null, total: 1, limit: 60, offset: 0, items: [catalogTitle] });
    }
    const voiceEpisodes = url.match(/\/api\/catalog\/title\/52991\/voice\/([^/]+)\/episodes/);
    if (voiceEpisodes) {
      const counts = { 'v-studio': 28, 'v-fan': 12, 'v-broken': 1 };
      const count = counts[voiceEpisodes[1]] ?? 0;
      return json({
        episodes: Array.from({ length: count }, (_, i) => ({
          number: i + 1, title: i === 1 ? 'Вторая серия' : undefined,
        })),
      });
    }
    if (url.includes('/api/catalog/title/52991/stream')) {
      const params = new URL(url).searchParams;
      const voice = params.get('voice');
      const episode = params.get('episode');
      if (voice === 'v-broken') return json({ streams: [] });
      return json({
        streams: [720, 480].map((quality) => ({
          url: `https://cdn.example/${voice}-${episode}-${quality}.mp4`,
          type: 'mp4', quality, label: `${quality}p`,
        })),
      });
    }
    if (url.endsWith('/api/catalog/title/52991/characters')) {
      return json({ characters: [
        { id: 185457, name: 'Frieren', russian: 'Фрирен', posterUrl: null, role: 'main',
          description: 'Эльфийка-маг, прожившая больше тысячи лет.\n\nВторой абзац описания персонажа.',
          seiyu: [{ id: 11, name: 'Atsumi Tanezaki', russian: 'Ацуми Танэдзаки', posterUrl: null }] },
        { id: 185458, name: 'Fern', russian: 'Ферн', posterUrl: null, role: 'main',
          description: 'Юная волшебница и ученица Фрирен.',
          seiyu: [{ id: 12, name: 'Kana Ichinose', russian: null, posterUrl: null }] },
        { id: 185459, name: 'Stark', russian: 'Штарк', posterUrl: null, role: 'supporting',
          description: 'Воин, который боится сражаться.', seiyu: [] },
        { id: 185460, name: 'Secret Mage', russian: 'Тайный Маг', posterUrl: null, role: 'supporting',
          description: 'Секретное описание спойлерного персонажа.', seiyu: [], spoiler: true },
      ] });
    }
    if (url.endsWith('/api/catalog/title/52991')) {
      return json({ version: 2, title: catalogTitle });
    }
    if (url.endsWith('/api/me/recommendations/signals')) {
      return json({ lists: [], feedback: [], friends: [] });
    }
    if (url.includes('/api/me/recommendations/feedback/')) return json({ ok: true });
    if (url.endsWith('/api/me')) return json({ user: admin });
    if (url.endsWith('/api/invites')) {
      // GET приглашений кодов не отдаёт — код только в ответе создания.
      if (route.request().method() === 'POST') {
        return json({ invite: { id: 'i2', code: 'ANHUB-NEWCODE', role: 'member', expiresAt: '2026-12-26T00:00:00Z' } });
      }
      return json({ invites: [{ id: 'i1', role: 'member', createdAt: '2026-12-19T00:00:00Z', expiresAt: '2026-12-26T00:00:00Z', usedAt: null, revokedAt: null, createdBy: 'u1' }] });
    }
    if (url.endsWith('/api/admin/overview')) {
      return json({
        generatedAt: '2026-12-19T12:00:00.000Z', viewerRole: 'admin', unavailableBlocks: [],
        catalog: {
          snapshot: { present: true, version: 46, builtAt: '2026-12-19T10:00:00.000Z', ageSeconds: 3600, titles: 1298, releases: 1693, titlesWithoutReleases: 0, sources: ['aniliberty'], degraded: [], stats: null, byStatus: [], byType: [] },
          voices: { distinct: 55, releasesWithVoice: 1500 },
          matching: { queue: { total: 0, pending: 0, resolved: 21, rejected: 36, bySource: [] }, links: { total: 1600, auto: 1500, manual: 100, distinctTitles: 1200, avgConfidence: 0.97, bySource: [] } },
          sources: { total: 3, degraded: [] },
        },
        users: { total: 5, byRole: { developer: 1, admin: 1, moderator: 1, member: 2 }, shikimoriLinked: 3 },
        invites: { total: 8, active: 2, used: 5, revoked: 1, expired: 0, byRole: { developer: 0, admin: 0, moderator: 1, member: 7 } },
      });
    }
    if (url.endsWith('/api/admin/people')) {
      return json({
        generatedAt: '2026-12-19T12:00:00.000Z', viewerRole: 'admin', unavailableBlocks: [],
        users: [
          { id: 'u1', username: 'admin', avatarUrl: null, role: 'admin', createdAt: '2026-12-01T00:00:00.000Z', shikimori: null },
          { id: 'u2', username: 'friend', avatarUrl: null, role: 'member', createdAt: '2026-12-02T00:00:00.000Z', shikimori: { id: 's1', username: 'friendshiki' } },
        ],
        invites: [{ id: 'i1', role: 'member', createdAt: '2026-12-19T00:00:00Z', expiresAt: '2026-12-26T00:00:00Z', usedAt: null, revokedAt: null, createdBy: 'u1' }],
      });
    }
    if (url.includes('/api/admin/match-queue')) {
      const parsed = new URL(url);
      const action = parsed.pathname.match(/\/api\/admin\/match-queue\/[\w-]+\/(.+)\/(resolve|reject)$/);
      if (action && route.request().method() === 'POST') {
        const sourceId = decodeURIComponent(action[1]);
        if (action[2] === 'resolve') {
          const body = JSON.parse(route.request().postData() ?? '{}');
          if (body.shikimoriId === 999999) {
            return route.fulfill({
              status: 422, contentType: 'application/json',
              body: JSON.stringify({ error: {
                code: 'shikimori_not_found',
                message: 'Тайтл с Shikimori ID 999999 не найден. Проверьте ID — связка не применена, релиз остался в очереди.',
              } }),
            });
          }
          const idx = queueItems.findIndex((x) => x.sourceId === sourceId);
          if (idx >= 0) queueItems.splice(idx, 1);
          return json({
            ok: true, status: 'resolved', shikimoriId: body.shikimoriId,
            title: { name: 'Sousou no Frieren', russian: 'Фрирен', year: 2023, kind: 'tv' },
            snapshotVersion: 47,
          });
        }
        const idx = queueItems.findIndex((x) => x.sourceId === sourceId);
        if (idx >= 0) queueItems.splice(idx, 1);
        return json({ ok: true, status: 'rejected' });
      }
      const status = parsed.searchParams.get('status') ?? 'pending';
      const limit = Number(parsed.searchParams.get('limit') ?? 20);
      const offset = Number(parsed.searchParams.get('offset') ?? 0);
      const all = status === 'pending' ? queueItems : [];
      return json({
        total: all.length, limit, offset,
        page: Math.floor(offset / limit) + 1,
        totalPages: Math.max(1, Math.ceil(all.length / limit)),
        hasPrev: offset > 0, hasNext: offset + limit < all.length,
        items: all.slice(offset, offset + limit),
      });
    }
    if (url.endsWith('/api/me/profile')) {
      return json({ profile: {
        user: { ...admin, displayName: 'Админ', statusLine: 'смотрю онгоинги', createdAt: '2025-12-19T00:00:00Z' },
        displayName: 'Админ', statusLine: 'смотрю онгоинги',
        privacy: { lists: 'everyone', activity: 'friends', shikimori: 'private', stats: 'everyone' },
        shikimori: null,
        sync: { state: 'not_linked', lastSyncAt: null, lastError: null },
        friends: [{ id: 'u2', username: 'friend', displayName: 'Друг', avatarUrl: null, role: 'member', friendship: 'friends' }],
        incoming: [], outgoing: [],
        lists: [{ shikimoriId: 52991, status: 'watching', episodes: 5, score: 9 }],
        activity: [{ shikimoriId: 52991, kind: 'episodes', status: 'watching', episodes: 5, at: '2026-12-19T10:00:00Z' }],
        stats: { total: 1, byStatus: { watching: 1 }, episodesWatched: 5, meanScore: 9, friendsCount: 1 },
        level: { level: 33, xp: 5400, xp_into_level: 400, xp_for_next_level: 1000, xp_to_next_level: 600, progress_percent: 40 },
        badges: [{ code: 'first', title: 'Первый шаг', description: 'Первый вход', xp: 100, awarded_at: '2026-01-01T00:00:00Z' }],
        achievements: [{ code: 'first', title: 'Первый шаг', description: 'Первый вход', xp: 100, awarded_at: '2026-01-01T00:00:00Z' }],
        achievement_definitions: [
          { code: 'first', title: 'Первый шаг', description: 'Первый вход', xp: 100, awarded_at: '2026-01-01T00:00:00Z', progress: { current: 1, target: 1 } },
          { code: 'collector', title: 'Коллекционер', description: 'Списки', xp: 200, awarded_at: null, progress: { current: 3, target: 10 } },
        ],
        showcases: [
          { slot_index: 0, type: 'favorite_titles', config: [52991], source: 'level' },
          { slot_index: 1, type: 'achievements', config: {}, source: 'level' },
          { slot_index: 2, type: 'items', config: {}, source: 'level' },
        ],
        showcase_slots_total: 3,
        cosmetics: { background: null, frame: null },
      } });
    }
    if (url.endsWith('/api/profile/showcases')) return json({ ok: true });
    // Экономика: баланс, магазин, инвентарь, площадка, профиль, дроп.
    if (url.endsWith('/api/economy/me')) {
      return json({ balance: 1250, earnedTotal: 3000, spentTotal: 1750, inventoryCount: 3, cardsCount: 7, listingsCount: 1 });
    }
    if (url.endsWith('/api/economy/shop')) {
      return json({ balance: 1250, items: [
        { id: 'bg-neon', kind: 'background', name: 'Неоновый город', description: 'Фон профиля', price: 500, rarity: 'epic', owned: false, data: { imageUrl: 'https://cdn.example/bg.jpg' } },
        { id: 'frame-gold', kind: 'frame', name: 'Золотая рамка', description: null, price: 300, rarity: 'rare', owned: true, data: { style: 'linear-gradient(135deg, #FFD700, #B85C00)' } },
        { id: 'pack-1', kind: 'card_pack', name: 'Набор карточек', description: 'Три карточки', price: 200, rarity: 'common', owned: false, data: {} },
      ] });
    }
    if (url.endsWith('/api/economy/shop/buy')) {
      return json({ balance: 750, granted: { name: 'Неоновый город' } });
    }
    if (url.endsWith('/api/economy/inventory')) {
      return json({ balance: 1250,
        items: [
          { instanceId: 'i1', itemId: 'bg-neon', kind: 'background', name: 'Неоновый город', rarity: 'epic', equipped: true, acquiredAt: '2026-12-19T10:00:00Z', data: { imageUrl: 'https://cdn.example/bg.jpg' }, tradable: true },
          { instanceId: 'i2', itemId: 'frame-gold', kind: 'frame', name: 'Золотая рамка', rarity: 'rare', equipped: false, acquiredAt: '2026-12-19T10:00:00Z', data: { style: '#FFD700' }, tradable: true },
        ],
        cards: [
          { animeId: 52991, cardNo: 1, name: 'Фрирен', rarity: 'rare', count: 2 },
          { animeId: 52991, cardNo: 2, name: 'Ферн', rarity: 'common', count: 1 },
          { animeId: 52991, cardNo: 3, name: 'Штарк', rarity: 'common', count: 1 },
        ],
        sets: [{ animeId: 52991, owned: 3, total: 3, complete: true }],
      });
    }
    if (url.includes('/api/economy/ledger')) {
      return json({ entries: [
        { id: 'e1', delta: 50, reason: 'watch', createdAt: '2026-12-19T10:00:00Z', balanceAfter: 1250 },
        { id: 'e2', delta: -300, reason: 'shop_buy', createdAt: '2026-12-18T10:00:00Z', balanceAfter: 1200 },
      ] });
    }
    if (url.endsWith('/api/economy/market')) {
      return json({ balance: 1250, listings: [
        { id: 'm1', sellerId: 'u2', sellerName: 'Друг', itemKey: 'bg-neon', kind: 'background', name: 'Неоновый город', rarity: 'epic', price: 700, createdAt: '2026-12-19T10:00:00Z', mine: false, data: {} },
        { id: 'm2', sellerId: 'u3', sellerName: 'Аня', itemKey: 'bg-neon', kind: 'background', name: 'Неоновый город', rarity: 'epic', price: 450, createdAt: '2026-12-19T11:00:00Z', mine: false, data: {} },
        { id: 'm3', sellerId: 'u1', sellerName: 'admin', itemKey: 'frame-gold', kind: 'frame', name: 'Золотая рамка', rarity: 'rare', price: 1000, createdAt: '2026-12-19T12:00:00Z', mine: true, data: { style: '#FFD700' } },
      ] });
    }
    if (url.includes('/api/economy/profile/')) {
      return json({
        background: { name: 'Неоновый город', kind: 'background', rarity: 'epic', data: { imageUrl: 'https://cdn.example/bg.jpg' } },
        frame: { name: 'Золотая рамка', kind: 'frame', rarity: 'rare', data: { style: 'linear-gradient(135deg, #FFD700, #B85C00)' } },
        badges: [{ name: 'Значок Фрирен', kind: 'badge', rarity: 'rare', data: {} }],
        items: [{ name: 'Неоновый город', kind: 'background', rarity: 'epic', data: { imageUrl: 'https://cdn.example/bg.jpg' } }],
      });
    }
    if (url.endsWith('/api/economy/cards/drop-check')) {
      return json({ dropped: true, card: { animeId: 52991, cardNo: 4, name: 'Хайтер', rarity: 'epic' } });
    }

    // Социальная лента, отзывы, комментарии, жалобы (anhub-social).
    if (url.includes('/api/social/feed')) {
      if (route.request().method() === 'POST') {
        return json({ liked: true, count: 4 });
      }
      const cursor = new URL(url).searchParams.get('cursor');
      const actor = { id: 'u2', displayName: 'Друг', username: 'friend', avatarUrl: null, role: 'member' };
      if (cursor === 'c2') {
        return json({ items: [{
          id: 'level:u2.10', type: 'level', actor, payload: { level: 10, xp: 5000 },
          createdAt: '2026-12-18T10:00:00Z', likes: { count: 1, likedByMe: false },
        }], nextCursor: null });
      }
      return json({ items: [
        { id: 'score:u1.52991', type: 'score', isOwn: true,
          actor: { id: 'u1', displayName: 'admin', username: 'admin', avatarUrl: null, role: 'admin' },
          titleId: 52991, titleName: null, posterUrl: null, payload: { score: 9 },
          createdAt: '2026-12-19T11:00:00Z', likes: { count: 2, likedByMe: true } },
        { id: 'list:u2.52991', type: 'episodes', actor, titleId: 52991, titleName: null,
          posterUrl: null, payload: { status: 'watching', episodes: 12 },
          createdAt: '2026-12-19T10:00:00Z', likes: { count: 3, likedByMe: false } },
        { id: 'ach:u2.first', type: 'achievement', actor,
          payload: { code: 'first', title: 'Первый шаг', xp: 100 }, createdAt: '2026-12-19T09:00:00Z',
          likes: { count: 0, likedByMe: false } },
      ], nextCursor: 'c2' });
    }
    if (url.includes('/api/social/titles/52991/community-summary')) {
      return json({
        titleId: 52991,
        reviews: mockMyReview
          ? { total: 5, recommended: 4, notRecommended: 1 }
          : { total: 4, recommended: 3, notRecommended: 1 },
        comments: { total: 1 },
      });
    }
    if (url.includes('/api/social/titles/52991/reviews')) {
      if (route.request().method() === 'POST') {
        const body = JSON.parse(route.request().postData() ?? '{}');
        mockMyReview = {
          id: 'r-mine', author: { id: 'u1', displayName: 'admin', avatarUrl: null, role: 'admin' },
          recommended: body.recommended, body: body.body, spoiler: body.spoiler,
          createdAt: '2026-12-19T12:00:00Z', helpful: { count: 0, markedByMe: false },
          repliesCount: 0, mine: true,
        };
        return json({ review: mockMyReview });
      }
      const filter = new URL(url).searchParams.get('filter') ?? 'all';
      const friendReview = {
        id: 'r1', author: { id: 'u2', displayName: 'Друг', username: 'friend', avatarUrl: null, role: 'member' },
        recommended: true, body: 'Секретный спойлер отзыва', spoiler: true,
        createdAt: '2026-12-19T10:00:00Z', helpfulCount: 2, helpfulByMe: false,
        repliesCount: 2, mine: false,
      };
      const items = filter === 'not_recommended' ? [] : [friendReview];
      return json({
        items,
        summary: mockMyReview
          ? { total: 5, recommended: 4, notRecommended: 1 }
          : { total: 4, recommended: 3, notRecommended: 1 },
        myReview: mockMyReview,
        nextCursor: null,
      });
    }
    if (url.includes('/api/social/reviews/') && url.endsWith('/helpful')) {
      return json({ helpful: true, count: 3, pointsAwarded: 5 });
    }
    if (url.includes('/api/social/titles/52991/comments')) {
      if (route.request().method() === 'POST') {
        const body = JSON.parse(route.request().postData() ?? '{}');
        return json({ comment: {
          id: 'c-mine', author: { id: 'u1', displayName: 'admin', avatarUrl: null, role: 'admin' },
          body: body.body, spoiler: body.spoiler, createdAt: '2026-12-19T12:00:00Z',
        } });
      }
      return json({ items: [{
        id: 'c1', author: { id: 'u2', displayName: 'Друг', username: 'friend', avatarUrl: null, role: 'member' },
        body: 'Секретный спойлер комментария', spoiler: true,
        createdAt: '2026-12-19T10:00:00Z',
      }] });
    }
    if (url.includes('/api/social/admin/reports')) {
      if (route.request().method() === 'POST') return json({ ok: true });
      return json({ items: [{
        id: 'rep1', targetType: 'comment', targetId: 'c1',
        reason: 'Спойлер без пометки', status: 'open', openCount: 2,
        createdAt: '2026-12-19T11:00:00Z',
        reporter: { id: 'u2', displayName: 'Друг', avatarUrl: null, role: 'member' },
        target: { body: 'Текст спорного комментария', titleId: 52991, titleName: 'Фрирен',
          author: { id: 'u3', displayName: 'Аня', avatarUrl: null, role: 'member' } },
      }] });
    }
    if (url.endsWith('/api/social/reports')) return json({ ok: true });
    return json({ ok: true });
  });
  await page.addInitScript((u) => localStorage.setItem('anhub.session',
    JSON.stringify({ sessionToken: 'test-token', user: u })), admin);
  // CDN-мок с Range: без него Chromium не даёт seek по сохранённой секунде.
  await page.route('https://cdn.example/**', (route) => {
    const match = (route.request().headers().range ?? '').match(/bytes=(\d+)-(\d*)/);
    if (match) {
      const start = Number(match[1]);
      const end = match[2] ? Math.min(Number(match[2]), tinyMp4.length - 1) : tinyMp4.length - 1;
      return route.fulfill({
        status: 206, contentType: 'video/mp4',
        headers: {
          'accept-ranges': 'bytes',
          'content-range': `bytes ${start}-${end}/${tinyMp4.length}`,
          'content-length': String(end - start + 1),
        },
        body: tinyMp4.subarray(start, end + 1),
      });
    }
    return route.fulfill({
      status: 200, contentType: 'video/mp4',
      headers: { 'accept-ranges': 'bytes', 'content-length': String(tinyMp4.length) },
      body: tinyMp4,
    });
  });

  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.locator('[data-testid="catalog-grid"]').waitFor({ timeout: 10000 }).catch(() => {});
  check('catalog loads cards', await page.locator('[data-testid="catalog-grid"] >> text=Фрирен').isVisible());
  const catalogSourceLeak = await page.evaluate(() => {
    const match = document.body.textContent.match(/.{0,40}(AniLiberty|AnimeVost|AnimeLIB|AnimeGO|YummyAnime|Источник).{0,40}/);
    return document.querySelector('[data-testid="source-select"]') ? 'source-select present' : (match?.[0] ?? '');
  });
  check('catalog hides sources', catalogSourceLeak === '', catalogSourceLeak);
  check('title', (await page.title()).includes('Каталог'), await page.title());

  // Menu темы: открытие, стрелки, Enter, возврат фокуса
  await page.getByTestId('theme-menu-trigger').click();
  await page.waitForTimeout(500);
  check('menu opens', await page.locator('[role="menu"][data-state="open"]').isVisible().catch(() => false));
  check('menu positioned in viewport', await page.evaluate(() => {
    const menu = document.querySelector('[role="menu"][data-state="open"]')?.getBoundingClientRect();
    const trigger = document.querySelector('[data-testid="theme-menu-trigger"]')?.getBoundingClientRect();
    return !!menu && !!trigger && menu.top >= 0 && menu.bottom <= window.innerHeight
      && Math.abs(menu.right - trigger.right) < 24;
  }));
  check('menu focus inside', await page.evaluate(() => !!document.activeElement?.closest('[role="menu"]')));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  const theme = await page.evaluate(() => localStorage.getItem('anhub-theme'));
  check('menu keyboard select sets theme', theme === 'dark' || theme === 'light', String(theme));
  check('menu focus returns to trigger', await page.evaluate(
    () => document.activeElement?.getAttribute('data-testid') === 'theme-menu-trigger',
  ));

  // Menu темы при прокрутке: sticky-шапка остаётся, меню в координатах
  // документа уезжало за экран с фокусом внутри — прокрутка закрывает его
  // с возвратом фокуса на триггер; Esc — так же.
  await page.evaluate(() => {
    const spacer = document.createElement('div');
    spacer.id = 'scroll-spacer';
    spacer.style.height = '2400px';
    document.body.append(spacer);
  });
  await page.getByTestId('theme-menu-trigger').click();
  await page.waitForTimeout(500);
  check('menu reopens before scroll', await page.locator('[role="menu"][data-state="open"]').isVisible().catch(() => false));
  await page.evaluate(() => window.scrollTo(0, 900));
  await page.waitForTimeout(500);
  check('scroll closes menu and focus returns to trigger', await page.evaluate(
    () => !document.querySelector('[role="menu"][data-state="open"]')
      && document.activeElement?.getAttribute('data-testid') === 'theme-menu-trigger',
  ));
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByTestId('theme-menu-trigger').click();
  await page.waitForTimeout(500);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  check('menu Esc closes and focus returns', await page.evaluate(
    () => !document.querySelector('[role="menu"][data-state="open"]')
      && document.activeElement?.getAttribute('data-testid') === 'theme-menu-trigger',
  ));
  await page.evaluate(() => document.getElementById('scroll-spacer')?.remove());

  // Select типа (фильтра «Источник» в каталоге нет): клавиатура
  await page.getByTestId('type-select').click();
  await page.waitForTimeout(500);
  check('select opens', await page.locator('[role="listbox"][data-scope="select"][data-state="open"]').isVisible().catch(() => false));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  const selectText = await page.getByTestId('type-select').textContent();
  check('select keyboard value', /TV|Фильм|OVA/.test(selectText ?? ''), selectText ?? '');
  check('select focus returns to trigger', await page.evaluate(
    () => document.activeElement?.getAttribute('data-testid') === 'type-select',
  ));
  await page.getByTestId('type-select').click();
  await page.waitForTimeout(500);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  check('select Esc closes and focus returns', await page.evaluate(
    () => !document.querySelector('[role="listbox"][data-scope="select"][data-state="open"]')
      && document.activeElement?.getAttribute('data-testid') === 'type-select',
  ));

  // Dialog отзыва приглашения в профиле админа (Gateway замокан выше):
  // фокус внутри, Tab не уходит, Esc и возврат фокуса
  await page.goto(`${BASE}/profile`, { waitUntil: 'networkidle' });
  check('steam profile hero shows level and xp', await page.locator('text=Уровень 33').first().isVisible().catch(() => false)
    && await page.locator('text=400/1000 XP').isVisible().catch(() => false));
  check('steam showcases render favorite and economy items',
    await page.locator('.steam-showcase', { hasText: 'Любимые тайтлы' }).locator('text=Фрирен').isVisible().catch(() => false)
    && await page.locator('.steam-showcase', { hasText: 'Предметы' }).locator('text=Неоновый город').isVisible().catch(() => false));
  check('profile hero shows equipped background and frame',
    await page.getByTestId('profile-background').isVisible().catch(() => false)
    && await page.getByTestId('profile-frame').isVisible().catch(() => false)
    && await page.getByTestId('profile-economy').isVisible().catch(() => false));
  // Редактор витрин свёрнут по умолчанию: открывается toggle-кнопкой hero.
  check('showcase editor collapsed by default',
    await page.getByTestId('showcase-slot-2-select').isHidden().catch(() => false));
  await page.getByTestId('showcase-edit-toggle').click();
  await page.waitForTimeout(300);
  // Слоты редактора — аккордеон: открываем третий слот.
  await page.locator('.steam-editor-slot-summary', { hasText: 'Слот 3' }).click();
  await page.waitForTimeout(200);
  // Select слота витрины — та же обёртка оверлея: фокус внутри, Esc, возврат.
  await page.getByTestId('showcase-slot-2-select').scrollIntoViewIfNeeded();
  await page.getByTestId('showcase-slot-2-select').click();
  await page.waitForTimeout(500);
  check('showcase select opens with focus inside',
    await page.locator('[role="listbox"][data-scope="select"][data-state="open"]').isVisible().catch(() => false)
    && await page.evaluate(() => !!document.activeElement?.closest('[role="listbox"]')));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  check('showcase select Esc closes and focus returns',
    await page.evaluate(() => !document.querySelector('[role="listbox"][data-scope="select"][data-state="open"]')
      && document.activeElement?.getAttribute('data-testid') === 'showcase-slot-2-select'));
  // Вкладки профиля с клавиатуры: Обзор -> Друзья -> Настройки.
  await page.getByTestId('profile-tab-overview').focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(200);
  check('profile tabs arrow moves to friends',
    await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'profile-tab-friends'
      && document.querySelector('[data-testid="profile-tab-friends"]')?.getAttribute('aria-selected') === 'true'));
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(300);
  check('profile tabs arrow moves to settings',
    await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'profile-tab-settings'));
  check('profile shows admin invites without codes', await page.getByTestId('invite-row').isVisible().catch(() => false)
    && !(await page.locator('text=ANHUB-').count()));
  check('header shows user menu', await page.getByTestId('user-menu-trigger').isVisible().catch(() => false));
  await page.getByTestId('invite-revoke').click();
  await page.waitForTimeout(600);
  check('dialog opens', await page.locator('text=Отозвать приглашение?').isVisible().catch(() => false));
  check('dialog focus inside', await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"][data-state="open"]')));
  for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
  check('dialog Tab stays inside', await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"][data-state="open"]')),
    await page.evaluate(() => document.activeElement?.textContent?.trim() ?? ''));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  check('dialog Esc closes', !(await page.locator('text=Отозвать приглашение?').isVisible().catch(() => false)));
  check('dialog focus returns', await page.evaluate(
    () => document.activeElement?.getAttribute('data-testid') === 'invite-revoke',
  ));
  await page.getByTestId('invite-create').click();
  await page.waitForTimeout(600);
  check('created invite shows code once', await page.locator('text=ANHUB-NEWCODE').isVisible().catch(() => false));

  // Админка с ролями (admin): обзор, навигация без системы, отказ в системе,
  // алиасы analytics/queue, люди с приглашениями
  await page.goto(`${BASE}/admin/overview`, { waitUntil: 'networkidle' });
  check('admin overview loads', await page.getByTestId('admin-health').isVisible().catch(() => false));
  check('admin nav hides system', await page.getByTestId('admin-nav-system').count() === 0);
  check('admin nav shows people', await page.getByTestId('admin-nav-people').isVisible().catch(() => false));
  await page.goto(`${BASE}/admin/system`, { waitUntil: 'networkidle' });
  check('admin system denied', await page.getByTestId('admin-denied').isVisible().catch(() => false));
  await page.goto(`${BASE}/admin/analytics`, { waitUntil: 'networkidle' });
  check('legacy analytics redirects to overview', page.url().endsWith('/admin/overview'), page.url());
  await page.goto(`${BASE}/admin/people`, { waitUntil: 'networkidle' });
  check('admin people loads', await page.getByTestId('admin-person').filter({ hasText: 'friendshiki' }).isVisible().catch(() => false));
  check('admin people invites', await page.getByTestId('invites-panel').isVisible().catch(() => false));
  await page.goto(`${BASE}/admin/queue`, { waitUntil: 'networkidle' });
  check('queue alias redirects to matching', page.url().endsWith('/admin/matching'), page.url());
  // Очередь: пагинация 45 записей по 20, ручной Shikimori ID.
  await page.getByTestId('match-item').first().waitFor({ timeout: 10000 });
  check('matching queue page 1 of 3 with total',
    ((await page.getByTestId('match-total').textContent()) ?? '').includes('из 45')
      && ((await page.getByTestId('match-total').textContent()) ?? '').includes('страница 1 из 3'),
    await page.getByTestId('match-total').textContent());
  check('matching queue shows 20 items', await page.getByTestId('match-item').count() === 20);
  await page.getByTestId('match-page-next-top').click();
  await page.waitForFunction(() =>
    document.querySelector('[data-testid="match-total"]')?.textContent?.includes('страница 2 из 3'));
  check('matching queue page 2 starts at item 21',
    ((await page.getByTestId('match-item').first().textContent()) ?? '').includes('Спорный релиз 21'));
  await page.getByTestId('match-page-1-top').click();
  await page.waitForFunction(() =>
    document.querySelector('[data-testid="match-total"]')?.textContent?.includes('страница 1 из 3'));
  // Ручной ID: мусор — клиентская ошибка у поля, запись на месте.
  const manualInput = page.getByTestId('match-manual-input').first();
  await manualInput.focus();
  // В CI событие input может прийти после submit и сбросить ошибку:
  // повторяем ввод до устойчивого aria-invalid, как это сделал бы человек.
  for (let attempt = 0; attempt < 3; attempt++) {
    await manualInput.fill('abc');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);
    if (await manualInput.getAttribute('aria-invalid') === 'true') break;
  }
  check('manual id garbage shows inline error',
    await page.getByTestId('match-manual-error').first().isVisible().catch(() => false));
  check('manual id input marked invalid',
    await manualInput.getAttribute('aria-invalid') === 'true');
  // Несуществующий ID — серверная 422 у поля, запись осталась.
  await manualInput.fill('999999');
  await page.waitForFunction(() =>
    document.querySelector('[data-testid="match-manual-resolve"]')?.disabled === false,
  null, { timeout: 10000 }).catch(() => {});
  await page.getByTestId('match-manual-resolve').first().click();
  await page.waitForFunction(() =>
    document.querySelector('[data-testid="match-manual-error"]')?.textContent?.includes('не найден'));
  check('manual id nonexistent shows server error, item stays',
    ((await page.getByTestId('match-item').first().textContent()) ?? '').includes('Спорный релиз 1'));
  // Валидная ссылка Shikimori — resolve, запись уходит, total уменьшается.
  await manualInput.fill('https://shikimori.one/animes/52991-sousou-no-frieren');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() =>
    document.querySelector('[data-testid="match-total"]')?.textContent?.includes('из 44'));
  check('manual id link resolves and total drops',
    !((await page.getByTestId('match-item').first().textContent()) ?? '').includes('Спорный релиз 1'));

  // Плеер на странице тайтла: восстановление озвучки/серии/секунды,
  // меню озвучек и серий с клавиатуры, качество, ошибка потока внутри плеера.
  await page.evaluate(() => localStorage.setItem('anhub.watch.52991', JSON.stringify({
    shikimoriId: 52991, voiceId: 'v-fan', episode: 2, seconds: 7,
    duration: 20, title: 'Фрирен', posterUrl: null, updatedAt: Date.now(),
    episodeSeconds: { 2: 7 },
  })));
  await page.goto(`${BASE}/anime/52991`, { waitUntil: 'networkidle' });
  const descriptionText = await page.getByTestId('title-description').textContent().catch(() => null);
  check('title description visible, paragraphs kept',
    !!descriptionText && descriptionText.includes('Эльфийка-маг отправляется в путешествие.')
      && descriptionText.includes('Второй абзац описания с Shikimori.'),
    descriptionText ?? 'нет блока описания');
  await page.getByTestId('voice-menu-trigger').waitFor({ timeout: 10000 });
  await page.waitForTimeout(800);
  const voiceTriggerText = await page.getByTestId('voice-menu-trigger').textContent();
  check('player restores saved voice', (voiceTriggerText ?? '').includes('Любительская'), voiceTriggerText ?? '');
  const episodesTriggerText = await page.getByTestId('episodes-menu-trigger').textContent();
  check('player restores saved episode', (episodesTriggerText ?? '').includes('Серия 2 из 12'), episodesTriggerText ?? '');
  check('player restores saved second', await page.evaluate(() => {
    const video = document.querySelector('.player-video');
    return !!video && Math.abs(video.currentTime - 7) < 1.5 && video.paused;
  }), await page.evaluate(() => String(document.querySelector('.player-video')?.currentTime)));
  // Плашка продолжения: видна, закрывается кликом, не висит.
  const noticeBadge = page.getByTestId('player-notice');
  check('continue notice visible', await noticeBadge.isVisible().catch(() => false)
    && ((await noticeBadge.textContent().catch(() => '')) ?? '').includes('Продолжаем'));
  if (process.env.PLAYER_PLAQUES_SHOT) {
    await page.locator('.player-frame').screenshot({ path: process.env.PLAYER_PLAQUES_SHOT });
  }
  await noticeBadge.click().catch(() => null);
  await page.waitForTimeout(300);
  check('continue notice dismisses on click',
    await page.getByTestId('player-notice').count() === 0);
  // AniSkip: сохранённая секунда 7 внутри опенинга 5–15 — кнопка видна,
  // клик перематывает на конец сегмента и прячет кнопку.
  const skipButton = page.getByTestId('player-skip');
  await skipButton.waitFor({ timeout: 10000 }).catch(() => null);
  check('aniskip button visible inside opening',
    await skipButton.isVisible().catch(() => false)
      && ((await skipButton.textContent().catch(() => '')) ?? '').includes('Пропустить опенинг'));
  await skipButton.click().catch(() => null);
  await page.waitForTimeout(400);
  check('aniskip click seeks to segment end', await page.evaluate(() => {
    const video = document.querySelector('.player-video');
    return !!video && video.currentTime >= 14.5
      && !document.querySelector('[data-testid="player-skip"]');
  }), await page.evaluate(() => String(document.querySelector('.player-video')?.currentTime)));
  // Вернуть секунду для следующих проверок восстановления позиции.
  await page.evaluate(() => {
    const video = document.querySelector('.player-video');
    if (video) video.currentTime = 7;
  });
  await page.waitForTimeout(300);
  // Повторный вход в сегмент показывает кнопку снова, игнор прячет её
  // по таймауту (8 с), хотя секунда всё ещё внутри опенинга.
  check('aniskip button reappears on segment re-entry',
    await page.getByTestId('player-skip').isVisible().catch(() => false));
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="player-skip"]'),
    null, { timeout: 12000 },
  ).catch(() => null);
  check('aniskip button hides on ignore timeout inside segment',
    await page.getByTestId('player-skip').count() === 0
    && await page.evaluate(() => {
      const video = document.querySelector('.player-video');
      return !!video && video.currentTime > 5 && video.currentTime < 15;
    }));
  // Плашка продолжения при игноре уходит сама по таймауту (5 с после
  // готовности плеера): перезагрузка восстанавливает позицию и плашку.
  await page.goto(`${BASE}/anime/52991`, { waitUntil: 'networkidle' });
  await page.getByTestId('voice-menu-trigger').waitFor({ timeout: 10000 });
  await page.getByTestId('player-notice').waitFor({ timeout: 10000 }).catch(() => null);
  check('continue notice visible after reload',
    await page.getByTestId('player-notice').isVisible().catch(() => false));
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="player-notice"]'),
    null, { timeout: 12000 },
  ).catch(() => null);
  check('continue notice auto-hides on timeout',
    await page.getByTestId('player-notice').count() === 0);
  check('title page has no release/source picker', await page.evaluate(() => (
    !document.querySelector('[data-testid="release-chip"]')
    && !document.body.textContent.includes('Источник и озвучка')
    && !/Kodik|AniLiberty|AnimeVost|AnimeLIB/.test(document.body.textContent)
  )));

  // Меню озвучек: фокус внутри, текущая отмечена, клавиатура, возврат фокуса
  await page.getByTestId('voice-menu-trigger').click();
  await page.waitForTimeout(500);
  check('voice menu opens', await page.locator('[role="menu"][data-open]').isVisible().catch(() => false));
  check('voice menu positioned above trigger in viewport', await page.evaluate(() => {
    const menu = document.querySelector('.player-voice-menu')?.getBoundingClientRect();
    const trigger = document.querySelector('[data-testid="voice-menu-trigger"]')?.getBoundingClientRect();
    return !!menu && !!trigger && menu.top >= 0 && menu.bottom <= trigger.top + 1
      && Math.abs(menu.left - trigger.left) < 24;
  }));
  // Попап меню не выше списка: под пунктами нет пустой области,
  // длинный список прокручивается внутри контента.
  const menuGeometry = (contentSelector) => page.evaluate((selector) => {
    const content = document.querySelector(selector);
    const popup = content?.closest('.player-menu-popup');
    if (!content || !popup) return null;
    const popupRect = popup.getBoundingClientRect();
    const contentRect = content.getBoundingClientRect();
    return {
      emptyBelow: Math.round(popupRect.bottom - contentRect.bottom),
      popupHeight: Math.round(popupRect.height),
      scrollable: content.scrollHeight > content.clientHeight,
    };
  }, contentSelector);
  const voiceGeometry = await menuGeometry('.player-voice-menu');
  check('voice menu popup fits list, no empty tail',
    !!voiceGeometry && voiceGeometry.emptyBelow <= 12 && voiceGeometry.scrollable,
    JSON.stringify(voiceGeometry));
  check('voice menu focus inside', await page.evaluate(() => !!document.activeElement?.closest('[role="menu"]')));
  check('voice menu marks current', await page.evaluate(() => {
    const items = [...document.querySelectorAll('[role="menu"][data-open] [role="menuitemradio"]')];
    const current = items.find((i) => i.textContent.includes('Любительская'));
    return current?.getAttribute('aria-checked') === 'true'
      && items.some((i) => i.textContent.includes('Студийная') && i.textContent.includes('28'));
  }));
  await page.keyboard.press('Home');
  await page.waitForTimeout(200);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  const voiceAfter = await page.getByTestId('voice-menu-trigger').textContent();
  check('voice menu keyboard switch keeps episode', (voiceAfter ?? '').includes('Студийная')
    && ((await page.getByTestId('episodes-menu-trigger').textContent()) ?? '').includes('Серия 2 из 28'),
    voiceAfter ?? '');
  check('voice switch keeps second', await page.evaluate(() => {
    const video = document.querySelector('.player-video');
    return !!video && Math.abs(video.currentTime - 7) < 1.5;
  }), await page.evaluate(() => String(document.querySelector('.player-video')?.currentTime)));
  check('voice menu focus returns to trigger', await page.evaluate(
    () => document.activeElement?.getAttribute('data-testid') === 'voice-menu-trigger',
  ));

  // Меню серий: сетка, текущая отмечена, Esc и возврат фокуса, выбор серии
  await page.getByTestId('episodes-menu-trigger').click();
  await page.waitForTimeout(500);
  check('episodes menu opens with focus inside', await page.evaluate(
    () => !!document.activeElement?.closest('[role="menu"][data-open]'),
  ));
  const episodesGeometry = await menuGeometry('.player-episode-menu');
  check('episodes menu popup fits list, no empty tail',
    !!episodesGeometry && episodesGeometry.emptyBelow <= 12,
    JSON.stringify(episodesGeometry));
  // Сетка серий целиком внутри попапа: правые колонки и 28-я серия не
  // обрезаны, горизонтальной прокрутки нет (регрессия замера max-content).
  const episodesGridGeometry = await page.evaluate(() => {
    const content = document.querySelector('.player-episode-menu');
    const popup = content?.closest('.player-menu-popup');
    const items = [...document.querySelectorAll('.player-episode-item')];
    if (!content || !popup || items.length === 0) return null;
    const popupRect = popup.getBoundingClientRect();
    const clipped = items
      .filter((i) => {
        const r = i.getBoundingClientRect();
        return r.left < popupRect.left - 1 || r.right > popupRect.right + 1;
      })
      .map((i) => i.textContent.trim());
    return {
      clipped,
      horizontalScroll: content.scrollWidth > content.clientWidth + 1,
      popupWidth: Math.round(popupRect.width),
      contentWidth: Math.round(content.getBoundingClientRect().width),
    };
  });
  check('episodes grid fits popup width, nothing clipped',
    !!episodesGridGeometry && episodesGridGeometry.clipped.length === 0
      && !episodesGridGeometry.horizontalScroll,
    JSON.stringify(episodesGridGeometry));
  check('episodes menu marks current episode', await page.evaluate(() => {
    const items = [...document.querySelectorAll('[role="menu"][data-open] [role="menuitemradio"]')];
    return items.length === 28
      && items.find((i) => i.textContent.trim() === '2')?.getAttribute('aria-checked') === 'true';
  }));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  check('episodes menu Esc closes', !(await page.locator('[role="menu"][data-open]').isVisible().catch(() => false)));
  check('episodes menu focus returns', await page.evaluate(
    () => document.activeElement?.getAttribute('data-testid') === 'episodes-menu-trigger',
  ));
  await page.getByTestId('episodes-menu-trigger').click();
  await page.waitForTimeout(500);
  await page.locator('[role="menu"][data-open] [role="menuitemradio"]', { hasText: /^3$/ }).click();
  await page.waitForTimeout(900);
  check('episode switch plays from start', await page.evaluate(() => {
    const video = document.querySelector('.player-video');
    return !!video && video.src.includes('v-studio-3-720') && !video.paused && video.currentTime < 3;
  }), await page.evaluate(() => document.querySelector('.player-video')?.src ?? ''));
  await page.evaluate(() => document.querySelector('.player-video')?.pause());

  // Меню качества и скорости: подменю настроек Video.js, клавиатура и Esc
  await page.mouse.move(640, 450);
  await page.waitForTimeout(300);
  await page.getByTestId('settings-menu-trigger').click();
  await page.waitForTimeout(500);
  check('settings menu opens', await page.locator('[role="menu"][data-open]').isVisible().catch(() => false));
  const settingsGeometry = await menuGeometry('.player-menu-popup[data-open] > .media-menu-content');
  check('settings menu popup fits list, no empty tail',
    !!settingsGeometry && settingsGeometry.emptyBelow <= 12,
    JSON.stringify(settingsGeometry));
  await page.getByTestId('quality-menu-trigger').click();
  await page.waitForTimeout(500);
  check('quality menu focus inside', await page.evaluate(() => !!document.activeElement?.closest('[role="menu"]')));
  await page.keyboard.press('End');
  await page.waitForTimeout(200);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  check('quality switch keeps episode', await page.evaluate(
    () => (document.querySelector('.player-video')?.src ?? '').includes('v-studio-3-480'),
  ), await page.evaluate(() => document.querySelector('.player-video')?.src ?? ''));
  await page.evaluate(() => document.querySelector('.player-video')?.pause());
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await page.mouse.move(640, 450);
  await page.waitForTimeout(300);
  await page.getByTestId('settings-menu-trigger').click();
  await page.waitForTimeout(500);
  await page.getByTestId('speed-menu-trigger').click();
  await page.waitForTimeout(500);
  check('speed menu opens', await page.evaluate(() => {
    const items = [...document.querySelectorAll('[role="menu"][data-open] [role="menuitemradio"]')];
    return items.some((i) => /1/.test(i.textContent));
  }));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  check('speed menu Esc closes and focus returns', await page.evaluate(
    () => document.activeElement?.getAttribute('data-testid') === 'settings-menu-trigger',
  ));

  // Ошибка потока: сообщение внутри плеера, повтор, выход сменой озвучки
  await page.getByTestId('voice-menu-trigger').click();
  await page.waitForTimeout(500);
  await page.locator('[role="menu"][data-open] [role="menuitemradio"]', { hasText: 'Сломанная' }).click();
  await page.waitForTimeout(900);
  check('stream error inside player with retry', await page.locator('.player-error').isVisible().catch(() => false)
    && await page.getByTestId('player-retry').isVisible().catch(() => false));
  await page.getByTestId('player-retry').click();
  await page.waitForTimeout(900);
  check('stream retry keeps error when chain exhausted',
    await page.locator('.player-error').isVisible().catch(() => false));
  await page.getByTestId('voice-menu-trigger').click();
  await page.waitForTimeout(500);
  await page.locator('[role="menu"][data-open] [role="menuitemradio"]', { hasText: 'Студийная' }).click();
  await page.waitForTimeout(900);
  check('voice switch recovers from stream error',
    !(await page.locator('.player-error').isVisible().catch(() => false)));
  await page.evaluate(() => document.querySelector('.player-video')?.pause());


  // Экономика: баланс в шапке, магазин с диалогом покупки, инвентарь
  // с набором карточек и журналом, площадка с минимальной ценой и своим лотом
  check('header shows points balance',
    await page.getByTestId('header-balance').isVisible().catch(() => false)
    && /1.250/.test(await page.getByTestId('header-balance').innerText().catch(() => '')));
  await page.goto(`${BASE}/shop`, { waitUntil: 'networkidle' });
  check('shop loads items with balance and owned state',
    await page.locator('text=Неоновый город').first().isVisible().catch(() => false)
    && await page.getByTestId('shop-owned').isVisible().catch(() => false)
    && await page.getByTestId('economy-balance').isVisible().catch(() => false));
  await page.locator('.economy-card', { hasText: 'Неоновый город' })
    .getByRole('button', { name: 'Купить' }).click();
  await page.waitForTimeout(600);
  check('shop buy dialog opens with focus inside',
    await page.getByTestId('shop-buy-dialog').isVisible().catch(() => false)
    && await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"][data-state="open"]')));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  check('shop buy dialog Esc closes',
    !(await page.getByTestId('shop-buy-dialog').isVisible().catch(() => false)));
  await page.locator('.economy-card', { hasText: 'Неоновый город' })
    .getByRole('button', { name: 'Купить' }).click();
  await page.waitForTimeout(600);
  await page.getByTestId('shop-buy-confirm').click();
  await page.waitForTimeout(800);
  check('shop buy confirms and shows notice',
    await page.locator('text=Куплено за 500 очков').isVisible().catch(() => false));
  await page.goto(`${BASE}/inventory`, { waitUntil: 'networkidle' });
  check('inventory shows items, complete card set and ledger',
    await page.locator('text=Экипировано в профиле').isVisible().catch(() => false)
    && await page.locator('text=Набор: 3 из 3').isVisible().catch(() => false)
    && await page.getByRole('button', { name: 'Скрафтить значок' }).isEnabled().catch(() => false)
    && await page.locator('text=Журнал операций').isVisible().catch(() => false));
  await page.goto(`${BASE}/market`, { waitUntil: 'networkidle' });
  check('market groups listings with min price and my lot',
    await page.locator('text=Лотов: 2').isVisible().catch(() => false)
    && await page.locator('text=Ваши лоты').isVisible().catch(() => false)
    && await page.getByRole('button', { name: 'Снять лот' }).isVisible().catch(() => false));

  // Лента: свои и дружеские карточки, лайк toggle, пагинация «ещё», геометрия.
  await page.goto(`${BASE}/feed`, { waitUntil: 'networkidle' });
  check('feed loads events with actor and title',
    await page.getByTestId('feed-card').filter({ hasText: 'Фрирен' }).first().isVisible().catch(() => false)
    && await page.locator('text=Достижение «Первый шаг»').isVisible().catch(() => false)
    && await page.locator('text=Ваши события и события друзей').isVisible().catch(() => false));
  check('feed nav link is current', await page.evaluate(() => (
    document.querySelector('.main-nav a[href="/feed"]')?.getAttribute('aria-current') === 'page'
  )));
  check('feed own event has static counter and no like button',
    await page.getByTestId('feed-like-static').isVisible().catch(() => false)
    && await page.getByTestId('feed-card').first()
      .getByTestId('feed-like').count() === 0);
  check('feed poster is not a tab stop and zero likes show no digit',
    await page.evaluate(() => document.querySelectorAll('a.feed-poster').length === 0)
    && await page.getByTestId('feed-like').nth(1)
      .evaluate((el) => !/\d/.test(el.textContent ?? '')));
  check('feed type marker and time sit in card head',
    await page.getByTestId('feed-type-marker').first().isVisible().catch(() => false)
    && await page.evaluate(() => Boolean(
      document.querySelector('.feed-card-head time.feed-card-time'),
    )));
  const likeBtn = page.getByTestId('feed-like').first();
  await likeBtn.click();
  await page.waitForTimeout(400);
  check('feed like toggles pressed and count',
    await likeBtn.evaluate((el) => el.getAttribute('aria-pressed') === 'true'
      && el.textContent.includes('4')));
  // Фильтр без событий на странице, но с курсором: не тупик, а «Показать ещё».
  await page.getByTestId('feed-filter-reviews').click();
  await page.waitForTimeout(400);
  check('feed empty filter page with cursor offers more, not dead end',
    await page.getByTestId('feed-empty-cursor').isVisible().catch(() => false)
    && await page.getByTestId('feed-more').isVisible().catch(() => false));
  await page.getByTestId('feed-more').click();
  await page.waitForTimeout(400);
  check('feed empty state only without cursor, reset returns all',
    await page.getByTestId('feed-empty').isVisible().catch(() => false));
  await page.getByTestId('feed-filter-reset').click();
  await page.waitForTimeout(400);
  await page.getByTestId('feed-more').click();
  await page.waitForTimeout(400);
  check('feed pagination appends and ends',
    await page.getByTestId('feed-card').count() === 4
    && await page.locator('text=Уровень 10').isVisible().catch(() => false)
    && await page.getByTestId('feed-more').count() === 0);
  check('feed no horizontal overflow desktop', await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
  ));
  check('feed like target at least 44px', await page.getByTestId('feed-like').first()
    .evaluate((el) => el.getBoundingClientRect().height >= 44));

  // Персонажи тайтла: ленивый блок, группы, карточка с ролью и сэйю,
  // модалка описания с фокусом, спойлер скрыт до клика, ошибка не роняет страницу.
  await page.goto(`${BASE}/anime/52991`, { waitUntil: 'networkidle' });
  await page.getByTestId('title-characters').scrollIntoViewIfNeeded();
  await page.getByTestId('character-card').first().waitFor({ timeout: 10000 });
  check('characters groups main and supporting',
    await page.locator('.character-group-title', { hasText: 'Главные' }).isVisible().catch(() => false)
    && await page.locator('.character-group-title', { hasText: 'Второстепенные' }).isVisible().catch(() => false));
  const frierenCard = page.getByRole('button', { name: /Персонаж Фрирен/ });
  check('character card shows name, role and seiyu',
    await frierenCard.isVisible().catch(() => false)
    && ((await frierenCard.textContent()) ?? '').includes('Главная роль')
    && ((await frierenCard.textContent()) ?? '').includes('Сэйю: Ацуми Танэдзаки'));
  check('character card target at least 44px',
    await frierenCard.evaluate((el) => el.getBoundingClientRect().height >= 44));
  check('spoiler character hidden until click',
    await page.locator('text=Тайный Маг').count() === 0
    && await page.locator('text=Секретное описание спойлерного персонажа').count() === 0
    && await page.getByRole('button', { name: /Спойлерный персонаж/ }).isVisible().catch(() => false));
  await frierenCard.click();
  await page.waitForTimeout(600);
  check('character dialog opens with description and seiyu',
    await page.getByTestId('character-dialog').isVisible().catch(() => false)
    && await page.locator('text=Эльфийка-маг, прожившая больше тысячи лет.').isVisible().catch(() => false)
    && await page.locator('text=Второй абзац описания персонажа.').isVisible().catch(() => false));
  check('character dialog focus inside', await page.evaluate(
    () => !!document.activeElement?.closest('[role="dialog"][data-state="open"]'),
  ));
  for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
  check('character dialog Tab stays inside', await page.evaluate(
    () => !!document.activeElement?.closest('[role="dialog"][data-state="open"]'),
  ));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  check('character dialog Esc closes and focus returns to card', await page.evaluate(
    () => !document.querySelector('[data-testid="character-dialog"][data-state="open"]')
      && (document.activeElement?.getAttribute('aria-label') ?? '').includes('Персонаж Фрирен'),
  ));
  await page.getByRole('button', { name: /Спойлерный персонаж/ }).click();
  await page.waitForTimeout(600);
  check('spoiler character reveals on click',
    await page.locator('text=Тайный Маг').first().isVisible().catch(() => false)
    && await page.locator('text=Секретное описание спойлерного персонажа.').isVisible().catch(() => false));
  await page.getByTestId('character-dialog-close').click();
  await page.waitForTimeout(500);
  check('characters no horizontal overflow desktop', await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
  ));
  // Ошибка персонажей: тихая строка с повтором, плеер и отзывы на месте.
  const failCharacters = (route) => route.fulfill({
    status: 502, contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'shikimori_unavailable', message: 'Shikimori недоступен' } }),
  });
  await page.route('**/api/catalog/title/52991/characters', failCharacters);
  await page.goto(`${BASE}/anime/52991`, { waitUntil: 'networkidle' });
  await page.getByTestId('title-characters').scrollIntoViewIfNeeded();
  await page.getByTestId('characters-error').waitFor({ timeout: 10000 }).catch(() => null);
  check('characters error is a quiet line, page intact',
    await page.getByTestId('characters-error').isVisible().catch(() => false)
    && await page.getByTestId('title-description').isVisible().catch(() => false));
  await page.unroute('**/api/catalog/title/52991/characters', failCharacters);

  // Отзывы и комментарии на тайтле: сводка, спойлер скрыт до клика,
  // полезность, форма своего отзыва, жалоба, комментарий.
  await page.goto(`${BASE}/anime/52991`, { waitUntil: 'networkidle' });
  await page.getByTestId('title-reviews').scrollIntoViewIfNeeded();
  check('reviews summary steam style',
    await page.getByTestId('review-summary').filter({ hasText: '75% рекомендуют' }).isVisible().catch(() => false));
  check('review form hidden until write button',
    await page.getByLabel('Ваш отзыв').count() === 0
    && await page.getByRole('button', { name: 'Написать отзыв' }).isVisible().catch(() => false));
  check('review replies counter visible',
    await page.getByTestId('review-replies-count').filter({ hasText: 'Ответы к отзыву · 2' })
      .isVisible().catch(() => false));
  await page.getByRole('button', { name: 'Сначала новые' }).click();
  await page.waitForTimeout(400);
  check('reviews sort switch reloads list',
    await page.getByTestId('review-card').first().isVisible().catch(() => false));
  await page.getByRole('button', { name: 'Сначала полезные' }).click();
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: /Не рекомендуют · 1/ }).click();
  await page.waitForTimeout(400);
  check('reviews empty filter has reset',
    await page.getByTestId('reviews-empty-filter').isVisible().catch(() => false)
    && await page.getByRole('button', { name: 'Сбросить фильтр' }).isVisible().catch(() => false));
  await page.getByRole('button', { name: 'Сбросить фильтр' }).click();
  await page.waitForTimeout(400);
  check('review spoiler hidden until click',
    await page.locator('text=Секретный спойлер отзыва').count() === 0
    && await page.getByRole('button', { name: /Показать спойлер: отзыв/ }).isVisible().catch(() => false));
  await page.getByRole('button', { name: /Показать спойлер: отзыв/ }).click();
  check('review spoiler reveals on click',
    await page.locator('text=Секретный спойлер отзыва').isVisible().catch(() => false));
  const helpfulBtn = page.getByTestId('review-helpful').first();
  await helpfulBtn.click();
  await page.waitForTimeout(400);
  check('review helpful toggles',
    await helpfulBtn.evaluate((el) => el.getAttribute('aria-pressed') === 'true'
      && el.textContent.includes('3')));
  check('comment spoiler hidden until click',
    await page.locator('text=Секретный спойлер комментария').count() === 0);
  await page.getByRole('button', { name: 'Написать отзыв' }).click();
  check('review form focus moves inside',
    await page.evaluate(() => document.activeElement?.getAttribute('type') === 'radio'));
  await page.getByLabel('Рекомендую', { exact: true }).check();
  await page.getByLabel('Ваш отзыв').fill('Тёплая история, рекомендую.');
  await page.getByRole('button', { name: 'Опубликовать отзыв' }).click();
  await page.waitForTimeout(600);
  check('my review form hides after publish',
    await page.getByRole('button', { name: 'Опубликовать отзыв' }).count() === 0
    && await page.getByRole('button', { name: 'Мой отзыв' }).isVisible().catch(() => false)
    && await page.locator('text=Ваш отзыв').first().isVisible().catch(() => false));
  await page.getByLabel('Ваш комментарий').fill('Согласен с отзывом выше.');
  await page.getByRole('button', { name: 'Отправить комментарий' }).click();
  await page.waitForTimeout(400);
  check('comment appears after submit',
    await page.locator('text=Согласен с отзывом выше.').isVisible().catch(() => false));
  await page.getByRole('button', { name: /Пожаловаться: отзыв/ }).click();
  await page.getByLabel('Причина жалобы').fill('Проверка жалобы');
  await page.getByRole('button', { name: 'Отправить жалобу' }).click();
  await page.waitForTimeout(400);
  check('report sends with confirmation',
    await page.locator('text=Жалоба отправлена модераторам.').isVisible().catch(() => false));
  check('title community no horizontal overflow desktop', await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
  ));

  // Жалобы в админке: раздел виден admin, очередь и dismiss.
  await page.goto(`${BASE}/admin/reports`, { waitUntil: 'networkidle' });
  check('admin reports queue loads',
    await page.getByTestId('admin-nav-reports').isVisible().catch(() => false)
    && await page.getByTestId('report-card').filter({ hasText: 'Спойлер без пометки' }).isVisible().catch(() => false)
    && await page.locator('text=Текст спорного комментария').isVisible().catch(() => false));
  await page.getByRole('button', { name: /Отклонить жалобу/ }).click();
  await page.waitForTimeout(400);
  check('admin report dismiss empties queue',
    await page.getByTestId('reports-empty').isVisible().catch(() => false));

  // Мобильная геометрия ленты и отзывов: без горизонтального переполнения.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/feed`, { waitUntil: 'networkidle' });
  check('feed no horizontal overflow mobile', await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
  ));
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(`${BASE}/feed`, { waitUntil: 'networkidle' });
  check('feed filter chips form two rows at 320px', await page.evaluate(() => {
    const tops = [...document.querySelectorAll('.feed-filter .economy-filter-btn')]
      .map((el) => Math.round(el.getBoundingClientRect().top));
    return new Set(tops).size === 2
      && document.documentElement.scrollWidth <= window.innerWidth + 1;
  }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/anime/52991`, { waitUntil: 'networkidle' });
  await page.getByTestId('title-characters').scrollIntoViewIfNeeded();
  await page.getByTestId('character-card').first().waitFor({ timeout: 10000 }).catch(() => null);
  check('characters no horizontal overflow mobile',
    await page.getByTestId('character-card').first().isVisible().catch(() => false)
    && await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await page.getByTestId('title-reviews').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  check('reviews no horizontal overflow mobile', await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
  ));
  await page.setViewportSize({ width: 1280, height: 900 });

  await page.goto(`${BASE}/recommendations`, { waitUntil: 'networkidle' });
  check('recommendations page cold start shelves',
    await page.getByTestId('recommendations-shelf-personal').isVisible().catch(() => false)
    && await page.getByTestId('recommendations-shelf-friends').isVisible().catch(() => false));
  check('recommendation reason visible',
    await page.getByTestId('recommendation-reason').first().isVisible().catch(() => false));
  await page.getByTestId('recommendation-hide').first().click();
  await page.waitForTimeout(400);
  check('recommendation hide shows undo',
    await page.getByTestId('recommendations-undo').isVisible().catch(() => false));
  await page.getByTestId('recommendations-undo').click();
  await page.waitForTimeout(400);
  check('recommendation undo restores card',
    await page.getByTestId('recommendation-card').first().isVisible().catch(() => false));

  await page.goto(`${BASE}/changelog`, { waitUntil: 'networkidle' });
  // Changelog из корня собирается из коммитов: проверяем фактический текст
  // записи 2.0.0, а не ручную ленту в коде.
  check('changelog 2.0.0 describes economy',
    await page.locator('text=/экономика и торговая площадка/i').first().isVisible().catch(() => false));
  check('changelog 2.0.0 describes social layer',
    await page.locator('text=/лента и отзывы/i').first().isVisible().catch(() => false));
  check('changelog 2.0.0 describes characters',
    await page.locator('text=/персонажи Shikimori/i').first().isVisible().catch(() => false));

  // Drawer на mobile
  const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const mobile = await mobileContext.newPage();
  await mobile.goto(BASE, { waitUntil: 'networkidle' });
  await mobile.getByTestId('nav-drawer-trigger').click();
  await mobile.waitForTimeout(600);
  check('drawer opens on mobile', await mobile.locator('.drawer-nav').isVisible().catch(() => false));
  check('drawer focus inside', await mobile.evaluate(() => !!document.activeElement?.closest('[role="dialog"][data-state="open"]')));
  await mobile.keyboard.press('Escape');
  await mobile.waitForTimeout(500);
  check('drawer Esc closes', !(await mobile.locator('.drawer-nav').isVisible().catch(() => false)));
  check('drawer focus returns', await mobile.evaluate(
    () => document.activeElement?.getAttribute('data-testid') === 'nav-drawer-trigger',
  ));

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
} finally {
  preview.kill('SIGTERM');
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} focus checks passed`);
process.exit(failed.length ? 1 : 0);
