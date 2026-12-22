import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSession } from '../src/app/api';
import {
  catalogTitleMap, clampEpisodes, closedSectionText, displayNameOf,
  episodesLabel, favoriteTitleIds, favoriteTitlesConfig,
  fetchCatalogTitleMap, fetchMemberProfile, fetchMembers,
  fetchMyListEntry, fetchMyProfile, formatActivity, formatMeanScore,
  formatMemberSince, formatSocialDate, formatTenure, friendshipAfter,
  groupListsByStatus, levelDecade, listStatusLabel,
  nextShowcaseSlotLevel, normalizeAchievements, normalizeActivity,
  normalizeListEntries, normalizeMemberCard, normalizeMemberProfile,
  normalizeMyProfile, normalizePrivacy, normalizeProfileLevel,
  normalizeScore, normalizeShowcases, normalizeStats, normalizeSync,
  patchMyProfile, performFriendAction, putMyListEntry, removeFriendConfirmText,
  saveShowcases,
  socialErrorMessage, syncMyLists, syncStateLabel, visibilityLabel,
  applyListPatch, mergeListPatch,
  type ListEntry,
} from '../src/app/social';

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => [...map.keys()][i] ?? null,
    removeItem: (k) => { map.delete(k); },
    setItem: (k, v) => { map.set(k, String(v)); },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('sessionStorage', memoryStorage());
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  saveSession({
    sessionToken: 'token-1',
    user: { id: 'u1', username: 'nikita', avatarUrl: null, role: 'member' },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function lastRequest(): { url: string; init: RequestInit } {
  const call = fetchMock.mock.calls[fetchMock.mock.calls.length - 1];
  return { url: String(call[0]), init: call[1] as RequestInit };
}

describe('подписи и чистые хелперы', () => {
  it('статусы списков и приватность по-русски, мусор — безопасно', () => {
    expect(listStatusLabel('watching')).toBe('Смотрю');
    expect(listStatusLabel('planned')).toBe('Планирую');
    expect(listStatusLabel('completed')).toBe('Просмотрено');
    expect(listStatusLabel('on_hold')).toBe('Отложено');
    expect(listStatusLabel('dropped')).toBe('Брошено');
    expect(listStatusLabel('garbage')).toBe('В списке');
    expect(visibilityLabel('everyone')).toBe('Все участники');
    expect(visibilityLabel('friends')).toBe('Только друзья');
    expect(visibilityLabel('private')).toBe('Только я');
    expect(visibilityLabel(null)).toBe('Только я');
  });

  it('имя в UI — displayName || username', () => {
    expect(displayNameOf({ displayName: 'Никита', username: 'pyw0w' })).toBe('Никита');
    expect(displayNameOf({ displayName: '  ', username: 'pyw0w' })).toBe('pyw0w');
    expect(displayNameOf({ displayName: null, username: 'pyw0w' })).toBe('pyw0w');
    expect(displayNameOf(null)).toBe('Участник');
  });

  it('состояние дружбы после действий', () => {
    expect(friendshipAfter('send')).toBe('outgoing');
    expect(friendshipAfter('accept')).toBe('friends');
    expect(friendshipAfter('cancel')).toBe('none');
    expect(friendshipAfter('decline')).toBe('none');
    expect(friendshipAfter('remove')).toBe('none');
  });

  it('подтверждение удаления из друзей называет друга', () => {
    expect(removeFriendConfirmText('Аня')).toBe('Удалить Аня из друзей?');
  });

  it('заглушки закрытых разделов честные', () => {
    expect(closedSectionText('friends')).toContain('только друзьям');
    expect(closedSectionText('private')).toContain('только владельцу');
    expect(closedSectionText('everyone')).toContain('закрыт');
  });

  it('серии, оценка, средняя оценка, даты, состояние синка', () => {
    expect(episodesLabel(1)).toBe('1 серия');
    expect(episodesLabel(3)).toBe('3 серии');
    expect(episodesLabel(12)).toBe('12 серий');
    expect(episodesLabel(21)).toBe('21 серия');
    expect(clampEpisodes('7')).toBe(7);
    expect(clampEpisodes(-2)).toBe(0);
    expect(clampEpisodes('мусор')).toBe(0);
    expect(normalizeScore(8)).toBe(8);
    expect(normalizeScore(0)).toBeNull();
    expect(normalizeScore(11)).toBeNull();
    expect(formatMeanScore(8.26)).toBe('8,3');
    expect(formatMeanScore(null)).toBe('—');
    expect(formatSocialDate('2026-12-19T10:00:00Z')).toContain('2026');
    expect(formatSocialDate('мусор')).toBe('');
    expect(syncStateLabel('needs_relink')).toContain('перепривязка');
    expect(syncStateLabel('???')).toContain('Ошибка');
  });

  it('мой список: патчи сливаются, оценка null не теряется', () => {
    const entry: ListEntry = {
      shikimoriId: 1, status: 'watching', episodes: 3, score: 9,
      createdAt: null, updatedAt: null,
    };
    expect(mergeListPatch({ episodes: 4 }, { episodes: 6, score: null }))
      .toEqual({ episodes: 6, score: null });
    expect(applyListPatch(entry, { episodes: 6, score: null }, 1))
      .toMatchObject({ status: 'watching', episodes: 6, score: null });
    expect(applyListPatch(null, { status: 'planned' }, 2))
      .toMatchObject({ shikimoriId: 2, status: 'planned', episodes: 0, score: null });
  });

  it('группировка списков: порядок статусов, свежие сверху, пустые скрыты', () => {
    const entry = (id: number, status: ListEntry['status'], updatedAt: string): ListEntry => ({
      shikimoriId: id, status, episodes: 0, score: null,
      createdAt: null, updatedAt,
    });
    const groups = groupListsByStatus([
      entry(1, 'completed', '2026-01-01'),
      entry(2, 'watching', '2026-01-01'),
      entry(3, 'watching', '2026-02-01'),
      entry(4, 'dropped', '2026-01-01'),
    ]);
    expect(groups.map((g) => g.status)).toEqual(['watching', 'completed', 'dropped']);
    expect(groups[0].label).toBe('Смотрю');
    expect(groups[0].items.map((e) => e.shikimoriId)).toEqual([3, 2]);
    expect(groupListsByStatus([])).toEqual([]);
  });

  it('форматирование активности', () => {
    expect(formatActivity({
      shikimoriId: 1, kind: 'added', status: 'watching',
      episodes: 3, score: null, at: null,
    })).toBe('Добавлено в список · Смотрю · 3 серии');
    expect(formatActivity({
      shikimoriId: 1, kind: 'score', status: null,
      episodes: null, score: 9, at: null,
    })).toBe('Оценка · оценка 9/10');
    expect(formatActivity({
      shikimoriId: 1, kind: 'unknown_kind', status: null,
      episodes: null, score: null, at: null,
    })).toBe('Обновление списка');
  });
});

describe('нормализация ответов', () => {
  it('карточка участника: мусор отбрасывается, enum-ы безопасны', () => {
    expect(normalizeMemberCard(null)).toBeNull();
    expect(normalizeMemberCard({ username: 'x' })).toBeNull();
    expect(normalizeMemberCard({
      id: 42, username: 'pyw0w', displayName: ' Никита ', statusLine: '',
      avatarUrl: null, role: 'superuser', friendship: 'besties',
    })).toEqual({
      id: '42', username: 'pyw0w', displayName: 'Никита', statusLine: null,
      avatarUrl: null, role: 'member', friendship: 'none', createdAt: null,
    });
  });

  it('списки: битые записи и дубли по shikimoriId чистятся', () => {
    const entries = normalizeListEntries([
      { shikimoriId: 52991, status: 'watching', episodes: 5, score: 9 },
      { shikimoriId: '52991', status: 'completed', episodes: 28, score: 10 },
      { shikimoriId: -1, status: 'watching' },
      { shikimoriId: 2, status: 'whatever' },
      'мусор',
      { shikimoriId: 3, status: 'planned', episodes: -4, score: 0 },
    ]);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ status: 'completed', episodes: 28, score: 10 });
    expect(entries[1]).toMatchObject({ episodes: 0, score: null });
    expect(normalizeListEntries(null)).toEqual([]);
  });

  it('активность и статистика', () => {
    expect(normalizeActivity([
      { shikimoriId: 1, kind: 'added', status: 'planned', at: '2026-01-01' },
      { kind: 'added' },
    ])).toHaveLength(1);
    expect(normalizeStats(null)).toBeNull();
    expect(normalizeStats({
      byStatus: { watching: 2, completed: 3 },
      episodesWatched: 40, meanScore: 8.5, friendsCount: 4,
    })).toEqual({
      total: 5,
      byStatus: { watching: 2, planned: 0, completed: 3, on_hold: 0, dropped: 0 },
      episodesWatched: 40, meanScore: 8.5, friendsCount: 4,
    });
    expect(normalizeStats({ total: 1, meanScore: 99 })?.meanScore).toBeNull();
  });

  it('приватность и синк: неизвестное не расширяет доступ', () => {
    expect(normalizePrivacy({ lists: 'everyone', activity: 'friends' })).toEqual({
      lists: 'everyone', activity: 'friends', shikimori: 'private', stats: 'private',
    });
    expect(normalizeSync(null)).toEqual({
      state: 'not_linked', lastSyncAt: null, lastError: null,
    });
    expect(normalizeSync({
      state: 'error', lastSyncAt: '2026-01-01', lastError: { message: 'boom' },
    })).toEqual({ state: 'error', lastSyncAt: '2026-01-01', lastError: 'boom' });
  });

  it('чужой профиль: закрытый раздел не несёт данных даже из мусора', () => {
    const profile = normalizeMemberProfile({
      profile: {
        card: { id: 'u2', username: 'friend', role: 'member', friendship: 'none' },
        friendship: 'none',
        sections: {
          lists: {
            visibility: 'friends', allowed: false,
            items: [{ shikimoriId: 1, status: 'watching' }],
          },
          activity: { visibility: 'everyone', allowed: true, items: [] },
          shikimori: { visibility: 'private', allowed: false, account: { id: '9', username: 'x' } },
          stats: { visibility: 'everyone', allowed: true, data: { total: 2 } },
        },
      },
    });
    expect(profile?.card.username).toBe('friend');
    expect(profile?.sections.lists).toEqual({
      visibility: 'friends', allowed: false, data: null,
    });
    expect(profile?.sections.shikimori.data).toBeNull();
    expect(profile?.sections.activity.data).toEqual([]);
    expect(profile?.sections.stats.data?.total).toBe(2);
    expect(normalizeMemberProfile({ profile: {} })).toBeNull();
    expect(normalizeMemberProfile(null)).toBeNull();
  });

  it('свой профиль: все блоки нормализуются, мусор не роняет', () => {
    const profile = normalizeMyProfile({
      profile: {
        user: { id: 'u1', username: 'nikita', role: 'developer' },
        displayName: 'Никита',
        statusLine: 'смотрю онгоинги',
        privacy: { lists: 'friends' },
        shikimori: { id: '7', username: 'pyw0w' },
        sync: { state: 'ready', lastSyncAt: '2026-12-19T00:00:00Z', lastError: null },
        friends: [{ id: 'u2', username: 'a' }, { id: 'u2', username: 'a' }, null],
        incoming: [{ id: 'u3', username: 'b', friendship: 'incoming' }],
        outgoing: [],
        lists: [{ shikimoriId: 1, status: 'watching', episodes: 2 }],
        activity: [{ shikimoriId: 1, kind: 'episodes', episodes: 2 }],
        stats: { total: 1, friendsCount: 1 },
      },
    });
    expect(profile.displayName).toBe('Никита');
    expect(profile.privacy.lists).toBe('friends');
    expect(profile.friends).toHaveLength(1);
    expect(profile.incoming[0].friendship).toBe('incoming');
    expect(profile.lists[0].episodes).toBe(2);
    expect(profile.stats?.friendsCount).toBe(1);
    expect(normalizeMyProfile('мусор').friends).toEqual([]);
  });
});

describe('Steam-профиль: уровень, достижения, витрины', () => {
  it('без полей backend — уровень 1, пустые витрины, ноль слотов', () => {
    const mine = normalizeMyProfile({ profile: { displayName: 'Никита' } });
    expect(mine.level).toEqual({
      level: 1, xp: 0, xpIntoLevel: 0,
      xpForNextLevel: null, xpToNextLevel: null, progressPercent: 0,
    });
    expect(mine.achievements).toEqual([]);
    expect(mine.achievementDefinitions).toEqual([]);
    expect(mine.showcases).toEqual([]);
    // Первый слот на 10 уровне: до него честный 0, не fallback 1.
    expect(mine.showcaseSlotsTotal).toBe(0);
    expect(mine.cosmetics).toEqual({ background: null, frame: null });
    const member = normalizeMemberProfile({
      profile: { card: { id: 'u2', username: 'friend' }, sections: {} },
    });
    expect(member?.level.level).toBe(1);
    expect(member?.showcases).toEqual([]);
    expect(member?.friends).toEqual([]);
  });

  it('snake_case контракта нормализуется, мусор и дубли чистятся', () => {
    const profile = normalizeMemberProfile({
      profile: {
        card: {
          id: 'u2', username: 'friend', created_at: '2025-12-19T00:00:00Z',
        },
        friendship: 'friends',
        friends: [{ id: 'u3', username: 'pal' }],
        level: {
          level: 23, xp: 5400, xp_into_level: 400,
          xp_for_next_level: 1000, xp_to_next_level: 600, progress_percent: 40,
        },
        badges: [
          { code: 'first', title: 'Первый шаг', description: 'Вход', xp: 100, awarded_at: '2026-01-01' },
          { code: 'first', title: 'Дубль', xp: 1 },
          { code: 'broken' },
        ],
        achievements: [
          { code: 'stale', title: 'Не из badges', xp: 1, awarded_at: '2026-01-01' },
        ],
        showcases: [
          { slot_index: 1, type: 'stats', config: {}, source: 'level' },
          { slot_index: 0, type: 'favorite_titles', config: [52991, 52991, -1, 20], source: 'level' },
          { slot_index: 1, type: 'activity', config: {}, source: 'purchase' },
          { slot_index: 2, type: 'unknown_type', config: {} },
          { slot_index: 'x', type: 'stats', config: {} },
        ],
        showcase_slots_total: 2,
        cosmetics: { background: null, frame: null },
        sections: {},
      },
    });
    expect(profile?.card.createdAt).toBe('2025-12-19T00:00:00Z');
    expect(profile?.friends[0].username).toBe('pal');
    expect(profile?.level).toEqual({
      level: 23, xp: 5400, xpIntoLevel: 400,
      xpForNextLevel: 1000, xpToNextLevel: 600, progressPercent: 40,
    });
    // Достижения — из badges, не из achievements.
    expect(profile?.achievements).toHaveLength(1);
    expect(profile?.achievements[0]).toMatchObject({ code: 'first', xp: 100 });
    expect(profile?.showcases.map((x) => [x.slotIndex, x.type, x.source])).toEqual([
      [0, 'favorite_titles', 'level'], [1, 'activity', 'purchase'],
    ]);
    expect(profile?.showcases[0].config).toEqual([52991, 20]);
    expect(profile?.showcaseSlotsTotal).toBe(2);
    expect(favoriteTitleIds(profile!.showcases[0])).toEqual([52991, 20]);
  });

  it('уровень: прогресс считается без percent, значения зажимаются', () => {
    // Знаменатель — полная цена перехода, остаток — xp_to_next_level.
    expect(normalizeProfileLevel({
      level: 5, xp: 900, xp_into_level: 250,
      xp_for_next_level: 500, xp_to_next_level: 250,
    })).toMatchObject({ progressPercent: 50, xpToNextLevel: 250 });
    // Без xp_to_next_level остаток выводится из цены и набранного.
    expect(normalizeProfileLevel({
      level: 5, xp_into_level: 250, xp_for_next_level: 500,
    }).xpToNextLevel).toBe(250);
    expect(normalizeProfileLevel({ level: 0, progress_percent: 140 })).toMatchObject({
      level: 1, progressPercent: 100,
    });
    expect(normalizeProfileLevel(12).level).toBe(12);
    expect(normalizeProfileLevel('мусор').level).toBe(1);
    expect(normalizeAchievements(null)).toEqual([]);
    expect(normalizeShowcases('мусор')).toEqual([]);
  });

  it('любимые тайтлы: config — массив id, лимит 6, старая форма читается', () => {
    const showcase = (config: number[] | Record<string, unknown>) => ({
      slotIndex: 0, type: 'favorite_titles' as const, config, source: null,
    });
    expect(favoriteTitleIds(showcase([1, 2, 2, -3]))).toEqual([1, 2]);
    expect(favoriteTitleIds(showcase({ shikimori_ids: [3, 4] }))).toEqual([3, 4]);
    expect(favoriteTitlesConfig([1, 1, 2, 3, 4, 5, 6, 7, -1]))
      .toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('слоты: 0 до 10 уровня честно, без поля — floor(level/10)', () => {
    const low = normalizeMyProfile({ profile: {
      level: { level: 9, xp: 800, xp_into_level: 0,
        xp_for_next_level: 100, xp_to_next_level: 100, progress_percent: 0 },
      badges: [], achievements: [], showcases: [],
      showcase_slots_total: 0, cosmetics: { background: null, frame: null },
      achievement_definitions: [
        { code: 'first', title: 'Первый шаг', description: 'Вход', xp: 100,
          awarded_at: '2026-01-01', progress: { current: 1, target: 1 } },
        { code: 'collector', title: 'Коллекционер', description: 'Списки', xp: 200,
          awarded_at: null, progress: { current: 3, target: 10 } },
      ],
    } });
    expect(low.showcaseSlotsTotal).toBe(0);
    expect(low.achievementDefinitions).toMatchObject([
      { code: 'first', progress: 1, target: 1, earned: true },
      { code: 'collector', progress: 3, target: 10, earned: false },
    ]);
    const derived = normalizeMyProfile({ profile: {
      level: { level: 23, xp: 0, xp_into_level: 0,
        xp_for_next_level: 300, xp_to_next_level: 300, progress_percent: 0 },
    } });
    expect(derived.showcaseSlotsTotal).toBe(2);
  });

  it('цвет по десяткам, следующий слот и стаж', () => {
    expect(levelDecade(1)).toBe(0);
    expect(levelDecade(9)).toBe(0);
    expect(levelDecade(10)).toBe(1);
    expect(levelDecade(57)).toBe(5);
    expect(levelDecade(100)).toBe(10);
    expect(levelDecade(250)).toBe(10);
    expect(nextShowcaseSlotLevel(1, 0)).toBe(10);
    expect(nextShowcaseSlotLevel(9, 0)).toBe(10);
    expect(nextShowcaseSlotLevel(12, 1)).toBe(20);
    expect(nextShowcaseSlotLevel(25, 2)).toBe(30);
    expect(nextShowcaseSlotLevel(10, 1)).toBe(20);
    expect(formatMemberSince('2025-12-19T00:00:00Z')).toContain('2025');
    expect(formatMemberSince('мусор')).toBe('');
    expect(formatTenure('2026-12-01', new Date('2026-12-19'))).toBe('меньше месяца');
    expect(formatTenure('2026-09-19', new Date('2026-12-19'))).toBe('3 мес.');
    expect(formatTenure('2025-10-19', new Date('2026-12-19'))).toBe('1 г. 2 мес.');
    expect(formatTenure(null)).toBe('');
  });

  it('saveShowcases шлёт PUT в контракт и читает ответ', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      showcases: [
        { slot_index: 0, type: 'favorite_titles', config: [52991], source: 'level' },
      ],
      showcase_slots_total: 2,
    }));
    const saved = await saveShowcases([
      { slotIndex: 1, type: 'stats', config: {} },
      // Даже старая объектная форма уходит на сервер массивом.
      { slotIndex: 0, type: 'favorite_titles', config: { shikimori_ids: [52991] } },
    ]);
    const { url, init } = lastRequest();
    expect(url).toContain('/api/profile/showcases');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(String(init.body))).toEqual({
      showcases: [
        { slot_index: 0, type: 'favorite_titles', config: [52991] },
        { slot_index: 1, type: 'stats', config: {} },
      ],
    });
    expect(saved.showcases).toHaveLength(1);
    expect(saved.showcaseSlotsTotal).toBe(2);

    // Ответ только ok: экран сохраняет отправленный набор.
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    const fallback = await saveShowcases([
      { slotIndex: 0, type: 'achievements', config: {} },
    ]);
    expect(fallback.showcases[0].type).toBe('achievements');
    expect(fallback.showcaseSlotsTotal).toBeNull();
  });
});

describe('клиент social API', () => {
  it('fetchMembers с поиском и без', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      members: [{ id: 'u2', username: 'friend', friendship: 'incoming' }],
    }));
    const members = await fetchMembers('fri end');
    expect(members[0].friendship).toBe('incoming');
    expect(lastRequest().url).toContain('/api/members?q=fri%20end');
    fetchMock.mockResolvedValue(jsonResponse({ members: [] }));
    await fetchMembers();
    expect(lastRequest().url).toMatch(/\/api\/members$/);
  });

  it('fetchMemberProfile и fetchMyProfile', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      profile: {
        card: { id: 'u 2', username: 'friend' },
        sections: {},
        friendship: 'friends',
      },
    }));
    const profile = await fetchMemberProfile('u 2');
    expect(profile?.friendship).toBe('friends');
    expect(lastRequest().url).toContain('/api/members/u%202/profile');

    fetchMock.mockResolvedValue(jsonResponse({ profile: { displayName: 'Никита' } }));
    expect((await fetchMyProfile()).displayName).toBe('Никита');
    expect(lastRequest().url).toContain('/api/me/profile');
  });

  it('patchMyProfile шлёт PATCH и нормализует ответ', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      ok: true, displayName: 'Никита', statusLine: null,
      privacy: { lists: 'private', activity: 'friends', shikimori: 'everyone', stats: 'friends' },
    }));
    const saved = await patchMyProfile({ displayName: 'Никита', privacy: { lists: 'private' } });
    expect(saved.displayName).toBe('Никита');
    expect(saved.privacy.lists).toBe('private');
    const { url, init } = lastRequest();
    expect(url).toContain('/api/me/profile');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({
      displayName: 'Никита', privacy: { lists: 'private' },
    });
  });

  it('действия дружбы бьют в контракт', async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ ok: true }));
    await performFriendAction('send', 'u2');
    expect(lastRequest().url).toContain('/api/friends/requests');
    expect(lastRequest().init.method).toBe('POST');
    expect(JSON.parse(String(lastRequest().init.body))).toEqual({ userId: 'u2' });

    await performFriendAction('accept', 'u2');
    expect(lastRequest().url).toContain('/api/friends/requests/u2/accept');
    await performFriendAction('decline', 'u2');
    expect(lastRequest().url).toContain('/api/friends/requests/u2/decline');
    await performFriendAction('cancel', 'u2');
    expect(lastRequest().url).toMatch(/\/api\/friends\/requests\/u2$/);
    expect(lastRequest().init.method).toBe('DELETE');
    await performFriendAction('remove', 'u2');
    expect(lastRequest().url).toMatch(/\/api\/friends\/u2$/);
    expect(lastRequest().init.method).toBe('DELETE');
  });

  it('списки: entry null, PUT и sync', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ entry: null }));
    expect(await fetchMyListEntry(52991)).toBeNull();
    expect(lastRequest().url).toContain('/api/me/lists/52991');

    fetchMock.mockResolvedValue(jsonResponse({
      entry: { shikimoriId: 52991, status: 'watching', episodes: 3, score: null },
    }));
    const entry = await putMyListEntry(52991, { status: 'watching', episodes: 3 });
    expect(entry?.episodes).toBe(3);
    expect(lastRequest().init.method).toBe('PUT');

    fetchMock.mockResolvedValue(jsonResponse({
      sync: { state: 'ready', lastSyncAt: '2026-12-19T00:00:00Z', lastError: null },
      result: { imported: 12 },
    }));
    const { sync, result } = await syncMyLists();
    expect(sync.state).toBe('ready');
    expect(result.imported).toBe(12);
    expect(lastRequest().url).toContain('/api/me/lists/sync');
  });

  it('ошибки витрин: 403 слотов и 422 config человеческие', async () => {
    const cases: [number, string, string][] = [
      [403, 'showcase_slots_exceeded', 'Слотов витрин не хватает'],
      [422, 'bad_favorite_titles', 'до шести'],
      [422, 'bad_showcase_type', 'тип витрины'],
    ];
    for (const [status, code, text] of cases) {
      fetchMock.mockImplementation(async () => jsonResponse(
        { error: { code, message: 'raw' } }, status,
      ));
      try {
        await saveShowcases([{ slotIndex: 0, type: 'stats', config: {} }]);
        throw new Error('не бросило');
      } catch (e) {
        expect(socialErrorMessage(e)).toContain(text);
      }
    }
  });

  it('ошибки дружбы человеческие', async () => {
    fetchMock.mockImplementation(async () => jsonResponse(
      { error: { code: 'already_friends', message: 'raw' } }, 409,
    ));
    await expect(performFriendAction('send', 'u2')).rejects.toThrow();
    try {
      await performFriendAction('send', 'u2');
    } catch (e) {
      expect(socialErrorMessage(e)).toBe('Вы уже друзья.');
    }
  });
});

describe('названия тайтлов из каталога', () => {
  it('catalogTitleMap фильтрует по нужным ID', () => {
    const map = catalogTitleMap([
      {
        shikimoriId: 1, titles: { ru: 'Фрирен', en: null, original: null },
        posterUrl: 'https://img/1.jpg',
      },
      {
        shikimoriId: 2, titles: { ru: null, en: 'Other', original: null },
        posterUrl: null,
      },
    ] as never, new Set([1]));
    expect(map.get(1)).toEqual({ name: 'Фрирен', posterUrl: 'https://img/1.jpg' });
    expect(map.has(2)).toBe(false);
  });

  it('fetchCatalogTitleMap листает индекс, пока не найдёт нужное', async () => {
    const title = (id: number) => ({
      shikimoriId: id,
      titles: { ru: `Тайтл ${id}`, en: null, original: null },
      posterUrl: null, year: null, type: null, genres: [], rating: null,
      status: null, episodes: null, episodesAired: null, nextEpisodeAt: null,
      releases: [],
    });
    fetchMock
      .mockResolvedValueOnce(jsonResponse({
        version: 1, builtAt: null, total: 3, limit: 2, offset: 0,
        items: [title(1), title(2)],
      }))
      .mockResolvedValueOnce(jsonResponse({
        version: 1, builtAt: null, total: 3, limit: 2, offset: 2,
        items: [title(3)],
      }));
    const map = await fetchCatalogTitleMap([3, 99]);
    expect(map.get(3)?.name).toBe('Тайтл 3');
    expect(map.has(99)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('ошибка каталога не роняет списки', async () => {
    fetchMock.mockRejectedValue(new Error('network'));
    expect((await fetchCatalogTitleMap([1])).size).toBe(0);
    expect((await fetchCatalogTitleMap([])).size).toBe(0);
  });
});
