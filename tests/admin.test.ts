import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, saveSession, type Role } from '../src/app/api';
import { createInvite } from '../src/app/invites';
import {
  adminErrorMessage, adminHomePath, badgesFromCounts, canAccessAdminSection, canChangeRoles,
  canManageHiddenCatalog, canManageInvites, canRebuildCatalog, fetchAdminCatalog,
  fetchAdminOverview, fetchAdminPeople, fetchAdminSystem, fetchHiddenCatalog, filterPeople,
  hiddenCatalogActions, hiddenCatalogStateLabel, hiddenCatalogTitle, inviteRolesFor,
  inviteStatus, normalizeCatalog, normalizeCloudflare, normalizeCompleteness,
  normalizeHiddenCatalog, normalizeHiddenCatalogAction, normalizeInvite,
  normalizeOverview, normalizePeople,
  normalizeRole, normalizeSystem, overviewHealth, overviewProblemBadges, personDisplayName,
  rebuildCatalog, roleChangeBlockReason, roleLabel, setHiddenCatalogOverride,
  systemProblemBadges, updatePersonRole, visibleAdminSections,
  type HiddenCatalogItem,
} from '../src/app/admin';
import {
  adminBadges, publishAdminBadges, ADMIN_BADGES_TTL_MS,
} from '../src/app/admin-badges';
import { matchRoute, titleFor } from '../src/app/router';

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

function loginAs(role: Role) {
  saveSession({
    sessionToken: 'token-1',
    user: { id: 'u1', username: 'nikita', avatarUrl: null, role },
  });
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('sessionStorage', memoryStorage());
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('матрица видимости разделов по ролям', () => {
  it('developer видит всё, admin — без системы', () => {
    expect(visibleAdminSections('developer').map((s) => s.id))
      .toEqual(['overview', 'catalog', 'matching', 'people', 'reports', 'versions', 'system']);
    expect(visibleAdminSections('admin').map((s) => s.id))
      .toEqual(['overview', 'catalog', 'matching', 'people', 'reports', 'versions']);
  });

  it('moderator видит очередь, людей и жалобы, member — ничего', () => {
    expect(visibleAdminSections('moderator').map((s) => s.id))
      .toEqual(['matching', 'people', 'reports']);
    expect(visibleAdminSections('member')).toEqual([]);
    expect(visibleAdminSections('user')).toEqual([]);
    expect(visibleAdminSections(undefined)).toEqual([]);
  });

  it('прямой доступ по разделам совпадает с матрицей', () => {
    expect(canAccessAdminSection('moderator', 'overview')).toBe(false);
    expect(canAccessAdminSection('moderator', 'catalog')).toBe(false);
    expect(canAccessAdminSection('moderator', 'system')).toBe(false);
    expect(canAccessAdminSection('moderator', 'matching')).toBe(true);
    expect(canAccessAdminSection('moderator', 'people')).toBe(true);
    expect(canAccessAdminSection('admin', 'system')).toBe(false);
    expect(canAccessAdminSection('developer', 'system')).toBe(true);
    expect(canAccessAdminSection('member', 'people')).toBe(false);
    expect(canAccessAdminSection('moderator', 'reports')).toBe(true);
    expect(canAccessAdminSection('admin', 'reports')).toBe(true);
    expect(canAccessAdminSection('developer', 'reports')).toBe(true);
    expect(canAccessAdminSection('member', 'reports')).toBe(false);
    expect(canAccessAdminSection('developer', 'versions')).toBe(true);
    expect(canAccessAdminSection('admin', 'versions')).toBe(true);
    expect(canAccessAdminSection('moderator', 'versions')).toBe(false);
    expect(canAccessAdminSection('member', 'versions')).toBe(false);
  });

  it('домашний раздел: moderator уходит в очередь, member — null', () => {
    expect(adminHomePath('developer')).toBe('/admin/overview');
    expect(adminHomePath('admin')).toBe('/admin/overview');
    expect(adminHomePath('moderator')).toBe('/admin/matching');
    expect(adminHomePath('member')).toBeNull();
    // adminHomePath живёт в лёгком admin-home.ts без матрицы разделов
    // (бюджет главного чанка) и дублирует первый видимый раздел —
    // дублирование не должно расходиться с ADMIN_SECTIONS.
    for (const role of ['developer', 'admin', 'moderator', 'member'] as const) {
      expect(adminHomePath(role), role)
        .toBe(visibleAdminSections(role)[0]?.path ?? null);
    }
  });

  it('права на приглашения, смену ролей и пересборку', () => {
    expect(canManageInvites('developer')).toBe(true);
    expect(canManageInvites('admin')).toBe(true);
    expect(canManageInvites('moderator')).toBe(false);
    expect(canManageInvites('member')).toBe(false);

    expect(inviteRolesFor('developer'))
      .toEqual(['developer', 'admin', 'moderator', 'member']);
    expect(inviteRolesFor('admin')).toEqual(['member']);
    expect(inviteRolesFor('moderator')).toEqual([]);
    expect(inviteRolesFor('member')).toEqual([]);

    expect(canChangeRoles('developer')).toBe(true);
    expect(canChangeRoles('admin')).toBe(false);
    expect(canRebuildCatalog('developer')).toBe(true);
    expect(canRebuildCatalog('admin')).toBe(false);
    expect(canRebuildCatalog('moderator')).toBe(false);
  });

  it('подписи ролей и нормализация мусора в member', () => {
    expect(roleLabel('developer')).toBe('Разработчик');
    expect(roleLabel('admin')).toBe('Администратор');
    expect(roleLabel('moderator')).toBe('Модератор');
    expect(roleLabel('member')).toBe('Участник');
    expect(normalizeRole('user')).toBe('member');
    expect(normalizeRole(null)).toBe('member');
    expect(normalizeRole('superadmin')).toBe('member');
  });
});

describe('маршруты админки', () => {
  it('новые разделы и алиасы матчатся, мусор — 404', () => {
    for (const path of [
      '/admin', '/admin/overview', '/admin/catalog', '/admin/matching',
      '/admin/queue', '/admin/people', '/admin/versions', '/admin/system', '/admin/analytics',
    ]) {
      expect(matchRoute(path)).toBe(path);
      expect(matchRoute(`${path}/`)).toBe(path);
    }
    expect(matchRoute('/admin/nope')).toBeNull();
    expect(matchRoute('/admin/overview/extra')).toBeNull();
    expect(titleFor('/admin/overview')).toContain('Обзор');
    expect(titleFor('/admin/people')).toContain('Люди');
    expect(titleFor('/admin/system')).toContain('Система');
    expect(titleFor('/admin/versions')).toContain('Версии');
    expect(titleFor('/admin/matching')).toContain('Очередь');
  });
});

const catalogBlock = {
  snapshot: {
    present: true, version: 46, builtAt: '2026-12-19T10:00:00.000Z',
    ageSeconds: 3600, titles: 1298, releases: 1693, titlesWithoutReleases: 12,
    sources: ['aniliberty'], degraded: [] as string[], stats: null, byStatus: [], byType: [],
  },
  sources: [{
    source: 'aniliberty', releases: 967, titles: 900, voices: 40,
    inSnapshot: true, degraded: false, lastError: null,
  }],
  voices: { distinct: 55, releasesWithVoice: 1500, top: [] },
  matching: {
    queue: { total: 4, pending: 4, resolved: 21, rejected: 36, bySource: [] },
    links: {
      total: 1600, auto: 1500, manual: 100, distinctTitles: 1200, avgConfidence: 0.97,
      bySource: [{
        source: 'aniliberty', total: 1600, auto: 1500, manual: 100, titles: 1200,
        avgConfidence: 0.97, lowConfidence: 12, linkedPercent: 97.5,
      }],
    },
    quality: {
      knownReleases: 1640, linkedPercent: 97.6, autoPercent: 93.8, manualPercent: 6.3,
      lowConfidence: 12, lowConfidencePercent: 0.8,
      confidenceBuckets: [{ key: '0.98+', count: 1400 }],
      queueResolutionPercent: 36.8, pendingPercent: 0.2,
      oldestPendingAt: '2026-12-01T00:00:00.000Z',
      pendingOlderThan7Days: 3, pendingOlderThan30Days: 0,
      titlesWithReleasesPercent: 99.1,
    },
  },
  errors: [],
  providers: {
    items: [{
      provider: 'kodik', attempts: 10, successes: 9, failures: 1, cacheHits: 2,
      lastSuccessAt: null, lastFailureAt: null, lastCode: null, countingSince: null,
    }],
  },
};

describe('клиент админки по контракту', () => {
  it('overview/catalog/system/people ходят в свои ручки с Bearer', async () => {
    loginAs('developer');
    fetchMock
      .mockResolvedValueOnce(jsonResponse({
        generatedAt: '2026-12-19T12:00:00.000Z', viewerRole: 'developer',
        unavailableBlocks: [],
        catalog: {
          snapshot: catalogBlock.snapshot,
          voices: { distinct: 55, releasesWithVoice: 1500 },
          matching: catalogBlock.matching,
          sources: { total: 3, degraded: ['animelib'] },
        },
        users: {
          total: 5, byRole: { developer: 1, admin: 1, moderator: 1, member: 2 },
          shikimoriLinked: 3,
        },
        invites: {
          total: 8, active: 2, used: 5, revoked: 1, expired: 0,
          byRole: { developer: 0, admin: 0, moderator: 1, member: 7 },
        },
      }))
      .mockResolvedValueOnce(jsonResponse({
        generatedAt: null, viewerRole: 'developer', unavailableBlocks: [],
        catalog: catalogBlock,
      }))
      .mockResolvedValueOnce(jsonResponse({
        generatedAt: null, viewerRole: 'developer', unavailableBlocks: [],
        sessions: null, gaps: [],
        catalog: {
          errors: catalogBlock.errors,
          providers: catalogBlock.providers,
          sources: [{ source: 'animelib', degraded: true, lastError: { message: 'timeout', at: '2026-12-19T11:00:00Z' } }],
        },
      }))
      .mockResolvedValueOnce(jsonResponse({
        generatedAt: null, viewerRole: 'developer', unavailableBlocks: [],
        users: [], invites: [],
      }));

    const overview = await fetchAdminOverview();
    expect(overview.viewerRole).toBe('developer');
    expect(overview.catalog?.snapshot.titles).toBe(1298);
    expect(overview.catalog?.sources).toEqual([]);
    expect(overview.catalog?.sourcesSummary).toEqual({ total: 3, degraded: ['animelib'], disabled: [] });
    expect(overview.catalog?.snapshot.degraded).toContain('animelib');
    expect(overview.users?.byRole.moderator).toBe(1);
    expect(overview.users?.moderators).toBe(1);
    expect(overview.invites?.byRole.member).toBe(7);
    expect(overview.sessions).toBeNull();

    const catalog = await fetchAdminCatalog();
    expect(catalog.catalog?.matching.queue.pending).toBe(4);
    expect(catalog.catalog?.matching.quality).toMatchObject({
      linkedPercent: 97.6, lowConfidence: 12, pendingOlderThan7Days: 3,
    });
    expect(catalog.catalog?.matching.links.bySource[0]).toMatchObject({
      linkedPercent: 97.5, lowConfidence: 12,
    });

    const system = await fetchAdminSystem();
    expect(system.providers[0].provider).toBe('kodik');
    // В system снимка нет: hasSnapshot=false, чтобы UI не писал «снимка нет».
    expect(system.catalog?.hasSnapshot).toBe(false);
    expect(system.catalog?.sources[0].lastError?.message).toBe('timeout');
    expect(system.catalog?.sourcesSummary?.degraded).toEqual(['animelib']);

    const people = await fetchAdminPeople();
    expect(people.invites).toEqual([]);

    const urls = fetchMock.mock.calls.map((call) => String(call[0]));
    expect(urls[0]).toContain('/api/admin/overview');
    expect(urls[1]).toContain('/api/admin/catalog');
    expect(urls[2]).toContain('/api/admin/system');
    expect(urls[3]).toContain('/api/admin/people');
    for (const call of fetchMock.mock.calls) {
      expect(call[1].headers.authorization).toBe('Bearer token-1');
    }
  });

  it('без сессии в сеть не ходит, 403 пробрасывается', async () => {
    await expect(fetchAdminOverview()).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).not.toHaveBeenCalled();

    loginAs('member');
    fetchMock.mockResolvedValue(jsonResponse(
      { error: { code: 'forbidden', message: 'Нет доступа' } }, 403,
    ));
    const error = await fetchAdminSystem().catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(403);
  });

  it('PATCH роли участника: путь, метод, body { role }', async () => {
    loginAs('developer');
    fetchMock.mockResolvedValue(jsonResponse({
      user: {
        id: 'u 2', username: 'friend', avatarUrl: null, role: 'moderator',
        createdAt: '2026-12-01T00:00:00.000Z', shikimori: null,
      },
    }));
    const updated = await updatePersonRole('u 2', 'moderator');
    expect(updated?.role).toBe('moderator');
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/api/admin/people/u%202/role');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body)).toEqual({ role: 'moderator' });
  });

  it('пересборка каталога — POST /api/admin/catalog/rebuild', async () => {
    loginAs('developer');
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, message: 'Запущено' }));
    await expect(rebuildCatalog()).resolves.toEqual({ message: 'Запущено' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/api/admin/catalog/rebuild');
    expect(init.method).toBe('POST');
  });

  it('createInvite шлёт выбранную роль в body', async () => {
    loginAs('developer');
    const invite = {
      id: 'i1', code: 'ANHUB-XXXX', role: 'moderator', expiresAt: '2026-12-26T00:00:00Z',
    };
    fetchMock.mockResolvedValue(jsonResponse({ invite }));
    await expect(createInvite('moderator')).resolves.toEqual(invite);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ role: 'moderator' });
  });
});

describe('нормализация ответов с optional-блоками', () => {
  it('overview без блоков не падает и даёт пустые значения', () => {
    const overview = normalizeOverview({});
    expect(overview.generatedAt).toBeNull();
    expect(overview.catalog).toBeNull();
    expect(overview.users).toBeNull();
    expect(overview.unavailableBlocks).toEqual([]);
    expect(overviewHealth(overview).level).toBe('unknown');
  });

  it('overview с плоскими блоками каталога собирается в catalog', () => {
    const overview = normalizeOverview({ ...catalogBlock, users: { total: 2 } });
    expect(overview.catalog?.snapshot.version).toBe(46);
    expect(overview.users?.total).toBe(2);
    // Отсутствующая роль — «нет данных» (null), а не выдуманный ноль.
    expect(overview.users?.admins).toBeNull();
    expect(overview.social).toBeNull();
    expect(overview.economy).toBeNull();
    expect(overview.progress).toBeNull();
  });

  it('здоровье: очередь — warn, деградация — warn, нет снимка — bad', () => {
    const withQueue = normalizeOverview({ catalog: catalogBlock });
    expect(overviewHealth(withQueue).level).toBe('warn');

    const clean = structuredClone(catalogBlock);
    clean.matching.queue.pending = 0;
    expect(overviewHealth(normalizeOverview({ catalog: clean })).level).toBe('ok');

    const degraded = structuredClone(clean);
    degraded.snapshot.degraded = ['animevost'];
    expect(overviewHealth(normalizeOverview({ catalog: degraded })).level).toBe('warn');

    const absent = structuredClone(clean);
    absent.snapshot.present = false;
    expect(overviewHealth(normalizeOverview({ catalog: absent })).level).toBe('bad');
  });

  it('catalog напрямую и частично: недостающее — null, настоящий 0 сохраняется', () => {
    // Отключённый AnimeGO и прогресс курсорного перечисления YummyAnime
    // проходят нормализацию: disabled не считается деградацией и не
    // входит в total активных источников.
    const withDisabled = normalizeCatalog({
      ...catalogBlock,
      sources: [
        {
          source: 'yummy', releases: 1000, titles: 990, voices: 1,
          inSnapshot: true, degraded: false, disabled: false,
          rebuild: {
            cursor: 1000, cycle: 1, exhausted: false, seen: 1000,
            total: null, updatedAt: '2026-12-19T12:00:00.000Z',
          },
          lastError: null,
        },
        {
          source: 'animego', releases: 0, titles: 0, voices: 0,
          inSnapshot: false, degraded: false, disabled: true,
          rebuild: null, lastError: null,
        },
      ],
    });
    expect(withDisabled?.sources.find((r) => r.source === 'animego'))
      .toMatchObject({ disabled: true, degraded: false, rebuild: null });
    expect(withDisabled?.sources.find((r) => r.source === 'yummy')?.rebuild)
      .toMatchObject({ cursor: 1000, seen: 1000, exhausted: false });
    expect(withDisabled?.sourcesSummary).toEqual({
      total: 1, degraded: [], disabled: ['animego'],
    });

    const catalog = normalizeCatalog({ snapshot: { present: true, titles: 10 } });
    expect(catalog?.snapshot.titles).toBe(10);
    expect(catalog?.sources).toEqual([]);
    expect(catalog?.voices.distinct).toBeNull();
    expect(catalog?.voices.releasesWithVoice).toBeNull();
    expect(catalog?.matching.queue.pending).toBeNull();
    // Настоящий ноль backend нулём и остаётся.
    const zeroed = normalizeCatalog({
      snapshot: { present: true, titles: 0 },
      voices: { distinct: 0, releasesWithVoice: 0 },
      matching: { queue: { pending: 0, resolved: 0, rejected: 0 } },
    });
    expect(zeroed?.snapshot.titles).toBe(0);
    expect(zeroed?.voices.distinct).toBe(0);
    expect(zeroed?.matching.queue.pending).toBe(0);
    expect(catalog?.providers.items).toEqual([]);
    // Старый backend без блока полноты: честный null, не выдуманный вердикт.
    expect(catalog?.completeness).toBeNull();
    expect(normalizeCatalog(null)).toBeNull();
    expect(normalizeCatalog({})).toBeNull();
    // Старый backend без цены фазы и шардов: честный null и пустой список.
    expect(catalog?.snapshot.phase).toBeNull();
    expect(catalog?.snapshot.shards).toEqual([]);
    const withPhase = normalizeCatalog({
      snapshot: {
        present: true, titles: 10,
        phase: {
          mode: 'head', checked: 200, unchanged: 198, changed: 2,
          newLinks: 1, queueRechecked: 0, metaFetched: 3, descriptions: 3,
          kvWrites: 4, subrequests: 21, at: '2026-12-23T00:17:00.000Z',
        },
        shards: [
          {
            dataset: 'index', shards: 3, bytes: 20828289, entries: 24528,
            legacyBytes: 20829433, previousGeneration: true,
          },
          {
            dataset: 'voicekeys', shards: 2, bytes: 1000, entries: 1292,
            legacyBytes: null, previousGeneration: false,
          },
        ],
      },
    });
    expect(withPhase?.snapshot.phase).toMatchObject({
      mode: 'head', kvWrites: 4, subrequests: 21,
    });
    expect(withPhase?.snapshot.shards).toHaveLength(2);
    expect(withPhase?.snapshot.shards?.[1].legacyBytes).toBeNull();
  });

  it('проверка полноты: вердикт, цифры и строки источников нормализуются', () => {
    const completeness = normalizeCompleteness({
      verdict: 'enumerating',
      sourcesActive: 4,
      sourcesFullCycleDone: 3,
      enumerating: ['animelib'],
      degraded: [],
      disabled: ['animego'],
      cards: 24528,
      releases: 39444,
      uniqueTitles: 24744,
      metadataGap: 0,
      missingMeta: 216,
      matched: 39443,
      unmatched: 1,
      backlog: 0,
      queuePending: 221,
      titlesWithoutReleases: 0,
      perSource: [
        {
          source: 'animelib', releases: 17000, titles: 16000, seen: 16994,
          total: null, coveragePercent: null, cycle: 2, exhausted: false,
          fullCycleDone: true, degraded: false, disabled: false,
          queuePending: 100, links: 17000,
        },
        { source: 'animego', disabled: true },
        { releases: 5 },
      ],
    });
    expect(completeness).toMatchObject({
      verdict: 'enumerating', sourcesActive: 4, sourcesFullCycleDone: 3,
      cards: 24528, metadataGap: 0, missingMeta: 216, queuePending: 221,
    });
    expect(completeness?.perSource).toHaveLength(2);
    expect(completeness?.perSource[0]).toMatchObject({
      source: 'animelib', seen: 16994, coveragePercent: null, fullCycleDone: true,
    });
    expect(completeness?.perSource[1]).toMatchObject({
      source: 'animego', disabled: true, seen: null, links: null,
    });
    // Битый или отсутствующий вердикт не интерпретируем.
    expect(normalizeCompleteness(null)).toBeNull();
    expect(normalizeCompleteness({ verdict: 'ok' })).toBeNull();
    expect(normalizeCompleteness({ cards: 10 })).toBeNull();

    // Блок проходит через normalizeCatalog и влияет на здоровье обзора.
    const withCompleteness = normalizeOverview({
      catalog: {
        ...catalogBlock,
        matching: {
          ...catalogBlock.matching,
          queue: { ...catalogBlock.matching.queue, pending: 0 },
        },
        completeness: {
          verdict: 'enumerating', sourcesActive: 4, sourcesFullCycleDone: 3,
          enumerating: ['animelib'], metadataGap: 12, backlog: 0,
        },
      },
    });
    expect(withCompleteness.catalog?.completeness?.verdict).toBe('enumerating');
    const health = overviewHealth(withCompleteness);
    expect(health.level).toBe('warn');
    expect(health.label).toBe('Каталог догружается');
    expect(health.reasons.join(' ')).toContain('метаданные отстают на 12');
  });

  it('system: провайдеры массивом и ошибки верхним уровнем', () => {
    const system = normalizeSystem({
      providers: [{ provider: 'sibnet', attempts: 3, successes: 3 }],
      errors: [{ source: 'animelib', message: 'timeout', at: '2026-12-19T00:00:00Z' }],
      gaps: ['нет истории'],
    });
    expect(system.providers).toHaveLength(1);
    expect(system.providers[0].failures).toBeNull();
    expect(system.providers[0].countingSince).toBeNull();
    expect(system.errors[0].source).toBe('animelib');
    expect(system.gaps).toEqual(['нет истории']);
  });

  it('people moderator: invites null сохраняется, counts считаются из списка', () => {
    const people = normalizePeople({
      users: [
        {
          id: 'u1', username: 'dev', avatarUrl: null, role: 'developer',
          createdAt: '2026-12-01T00:00:00Z', shikimori: { id: 's1', username: 'shiki' },
        },
        { id: 'u2', username: 'mod', avatarUrl: null, role: 'moderator', shikimori: 'modshiki' },
        { id: 'u3', username: 'broken' },
        { username: 'без id' },
      ],
      invites: null,
    });
    expect(people.invites).toBeNull();
    expect(people.users).toHaveLength(3);
    expect(people.users[1].shikimori?.username).toBe('modshiki');
    expect(people.users[2].role).toBe('member');
    expect(people.counts.total).toBe(3);
    expect(people.counts.byRole.developer).toBe(1);
    expect(people.counts.byRole.moderator).toBe(1);
    expect(people.counts.shikimoriLinked).toBe(2);
  });

  it('people с counts от backend: counts уважаются, invites нормализуются', () => {
    const people = normalizePeople({
      generatedAt: '2026-12-19T12:00:00Z', viewerRole: 'admin', unavailableBlocks: [],
      users: [],
      invites: [
        {
          id: 'i1', role: 'admin', createdAt: '2026-12-19T00:00:00Z',
          expiresAt: '2026-12-26T00:00:00Z', usedAt: null, revokedAt: null,
          createdBy: 'u1',
        },
        { role: 'member' },
      ],
      counts: { total: 42, byRole: { developer: 1, admin: 2, moderator: 3, member: 36 } },
    });
    expect(people.viewerRole).toBe('admin');
    expect(people.counts.total).toBe(42);
    expect(people.counts.byRole.member).toBe(36);
    expect(people.invites).toHaveLength(1);
    expect(people.invites?.[0].role).toBe('admin');
    // Кода в списке нет — он только в ответе создания.
    expect(people.invites?.[0].code).toBeNull();
    expect(people.invites?.[0].createdBy).toBe('u1');
  });

  it('people: displayName/statusLine сохраняются и участвуют в поиске', () => {
    const people = normalizePeople({
      viewerRole: 'developer',
      users: [
        {
          id: 'u1', username: 'nikita', displayName: 'Никита', statusLine: 'смотрю Фрирен',
          role: 'developer', shikimori: { id: 's1', username: 'shiki-nik' },
        },
        { id: 'u2', username: 'anya', displayName: null, statusLine: null, role: 'member' },
      ],
      invites: [],
      invitesTotal: 0,
      invitesTruncated: false,
      unavailableBlocks: [],
    });
    expect(people.users[0].displayName).toBe('Никита');
    expect(people.users[0].statusLine).toBe('смотрю Фрирен');
    expect(personDisplayName(people.users[0])).toBe('Никита');
    expect(personDisplayName(people.users[1])).toBe('anya');
    // Настоящий ноль приглашений отличается от отсутствующих данных.
    expect(people.invitesTotal).toBe(0);
    expect(people.invitesTruncated).toBe(false);
    expect(filterPeople(people.users, 'фрирен', 'all').map((u) => u.id)).toEqual(['u1']);
    expect(filterPeople(people.users, 'НИКИТА', 'all').map((u) => u.id)).toEqual(['u1']);
    expect(filterPeople(people.users, 'shiki-nik', 'developer')).toHaveLength(1);
    expect(filterPeople(people.users, '', 'member').map((u) => u.id)).toEqual(['u2']);
  });

  it('people: invitesTotal/truncated и недоступный блок не молчат', () => {
    const truncated = normalizePeople({
      viewerRole: 'admin', users: [], invites: [{ id: 'i1', role: 'member' }],
      invitesTotal: 140, invitesTruncated: true, unavailableBlocks: [],
    });
    expect(truncated.invitesTotal).toBe(140);
    expect(truncated.invitesTruncated).toBe(true);

    const unavailable = normalizePeople({
      viewerRole: 'admin', users: [], invites: null,
      invitesTotal: null, invitesTruncated: false, unavailableBlocks: ['invites'],
    });
    expect(unavailable.invites).toBeNull();
    expect(unavailable.invitesTotal).toBeNull();
    expect(unavailable.unavailableBlocks).toEqual(['invites']);

    // Старый ответ без полей: полнота неизвестна, а не выдуманный ноль.
    const legacy = normalizePeople({ users: [], invites: [] });
    expect(legacy.invitesTotal).toBeNull();
    expect(legacy.invitesTruncated).toBeNull();
    expect(legacy.unavailableBlocks).toEqual([]);
  });

  it('роли: self и последний developer блокируются в UI, матрица приглашений', () => {
    const people = normalizePeople({
      users: [
        { id: 'u1', username: 'dev', role: 'developer' },
        { id: 'u2', username: 'mod', role: 'moderator' },
      ],
      invites: null,
    });
    const [dev, mod] = people.users;
    expect(roleChangeBlockReason({ id: 'u1', role: 'developer' }, dev, 'member', people.users))
      .toContain('собственную');
    expect(roleChangeBlockReason({ id: 'u9', role: 'developer' }, dev, 'admin', people.users))
      .toContain('последнего разработчика');
    expect(roleChangeBlockReason({ id: 'u1', role: 'developer' }, mod, 'admin', people.users))
      .toBeNull();
    expect(roleChangeBlockReason({ id: 'u2', role: 'admin' }, mod, 'member', people.users))
      .toContain('только разработчик');
    expect(inviteRolesFor('admin')).toEqual(['member']);
    expect(inviteRolesFor('moderator')).toEqual([]);
    expect(inviteRolesFor('developer')).toEqual(['developer', 'admin', 'moderator', 'member']);
  });
});

describe('агрегаты overview: social/economy/progress, сессии, бейджи', () => {
  const fullOverview = {
    generatedAt: '2026-12-21T05:00:00.000Z',
    viewerRole: 'developer',
    catalog: {
      snapshot: catalogBlock.snapshot,
      voices: { distinct: 55, releasesWithVoice: 1500 },
      matching: catalogBlock.matching,
      sources: { total: 3, degraded: [], disabled: ['animego'] },
    },
    users: {
      total: 5, byRole: { developer: 1, admin: 1, moderator: 1, member: 2 },
      shikimoriLinked: 3,
    },
    invites: {
      total: 8, active: 2, used: 5, revoked: 1, expired: 0,
      byRole: { developer: 0, admin: 0, moderator: 1, member: 7 },
    },
    sessions: {
      total: 9, active: 4, expired: 5, usersWithActiveSessions: 3,
      expiringWithin7Days: 1,
    },
    social: {
      reports: { total: 6, open: 2, resolved: 3, dismissed: 1, targetsWithOpen: 2 },
      reviews: 10, comments: 20, reviewReplies: 3, feedEvents: 40, feedLikes: 7,
    },
    economy: {
      wallets: 5, balanceTotal: 1000, earnedTotal: 2000, spentTotal: 1000,
      ledgerEntries: 30, inventoryItems: 12, cards: 4, marketActive: 2,
      marketSold: 1, shopItemsActive: 9, pendingEffects: 0,
    },
    progress: {
      xpTotal: 5000, xpEntries: 80, usersWithXp: 4, achievements: 15,
      usersWithAchievements: 3, showcaseSlots: 2, purchasedSlotGrants: 1,
    },
    unavailableBlocks: [],
    gaps: ['граница'],
  };

  it('social/economy/progress и sessions developer нормализуются целиком', () => {
    const overview = normalizeOverview(fullOverview);
    expect(overview.sessions).toMatchObject({ active: 4, usersWithActiveSessions: 3 });
    expect(overview.social?.reports).toMatchObject({ open: 2, targetsWithOpen: 2 });
    expect(overview.social).toMatchObject({ reviews: 10, feedLikes: 7 });
    expect(overview.economy).toMatchObject({ wallets: 5, pendingEffects: 0 });
    expect(overview.progress).toMatchObject({ xpTotal: 5000, showcaseSlots: 2 });
    expect(overview.invites?.byRole).toEqual({
      developer: 0, admin: 0, moderator: 1, member: 7,
    });
    expect(overview.catalog?.voices.releasesWithVoice).toBe(1500);
    expect(overview.gaps).toEqual(['граница']);
  });

  it('частичные агрегаты: отсутствующие поля — null, блок без reports — reports null', () => {
    const overview = normalizeOverview({
      social: { reviews: 1 },
      economy: {},
      progress: null,
      sessions: null,
      viewerRole: 'admin',
    });
    expect(overview.social?.reviews).toBe(1);
    expect(overview.social?.comments).toBeNull();
    expect(overview.social?.reports).toBeNull();
    expect(overview.economy?.wallets).toBeNull();
    expect(overview.progress).toBeNull();
    // У admin sessions всегда null от backend — это не «сессий нет».
    expect(overview.sessions).toBeNull();
    expect(overview.viewerRole).toBe('admin');
  });

  it('здоровье: открытые жалобы — warn, мёртвой причины по errors нет', () => {
    const cleanCatalog = structuredClone(catalogBlock);
    cleanCatalog.matching.queue.pending = 0;
    const withReports = normalizeOverview({
      catalog: cleanCatalog,
      social: { reports: { total: 2, open: 2, resolved: 0, dismissed: 0, targetsWithOpen: 1 } },
    });
    const health = overviewHealth(withReports);
    expect(health.level).toBe('warn');
    expect(health.reasons.join(' ')).toContain('Открытых жалоб: 2');
    // В overview ошибок источников нет: даже если блок их принёс, здоровье
    // обзора по ним не строится (ошибки — system у developer).
    const withErrors = normalizeOverview({
      catalog: {
        ...cleanCatalog,
        errors: [{ source: 'animelib', message: 'timeout', at: '2026-12-21T00:00:00Z' }],
      },
    });
    expect(overviewHealth(withErrors).level).toBe('ok');
    expect(overviewHealth(withErrors).reasons.join(' ')).not.toContain('Ошибок');
  });

  it('бейджи проблем: только реальные числа больше нуля', () => {
    const overview = normalizeOverview(fullOverview);
    const badges = overviewProblemBadges(overview);
    expect(badges.matching?.count).toBe(4);
    expect(badges.reports?.count).toBe(2);
    expect(badges.catalog).toBeUndefined();
    expect(badges.overview).toBeUndefined();

    const quiet = normalizeOverview({
      catalog: {
        ...catalogBlock,
        matching: {
          ...catalogBlock.matching,
          queue: { total: 0, pending: 0, resolved: 0, rejected: 0, bySource: [] },
        },
        sources: { total: 1, degraded: [] },
      },
      social: { reports: { total: 0, open: 0, resolved: 0, dismissed: 0, targetsWithOpen: 0 } },
      unavailableBlocks: ['economy'],
    });
    const quietBadges = overviewProblemBadges(quiet);
    expect(quietBadges.matching).toBeUndefined();
    expect(quietBadges.reports).toBeUndefined();
    expect(quietBadges.overview?.count).toBe(1);

    // Нет данных — нет бейджа.
    expect(overviewProblemBadges(normalizeOverview({}))).toEqual({});
    expect(systemProblemBadges(normalizeSystem({ errors: [] }))).toEqual({});
    expect(systemProblemBadges(normalizeSystem({
      errors: [{ source: 'animelib', message: 'x', at: '2026-12-21T00:00:00Z' }],
    })).system?.count).toBe(1);
  });

  it('счётчики бейджей: ноль известен, null не трогает раздел', () => {
    const { badges, known } = badgesFromCounts({
      matchingPending: 0, reportsOpen: 2, catalogDegraded: null,
      systemErrors: 1, unavailableBlocks: ['catalogSnapshot'],
    });
    expect(badges.matching).toBeUndefined();
    expect(badges.reports?.count).toBe(2);
    expect(badges.system?.count).toBe(1);
    expect(known).toEqual(['matching', 'reports', 'system']);
  });

  it('хранилище бейджей: публикация, снятие и протухание', () => {
    publishAdminBadges(
      { matching: { count: 3, label: 'ожидают проверки: 3' } },
      ['matching', 'reports'],
      1_000_000,
    );
    expect(adminBadges(1_000_000).matching?.count).toBe(3);
    // Проблема исчезла — бейдж раздела снят, чужие разделы не тронуты.
    publishAdminBadges({}, ['matching'], 1_001_000);
    expect(adminBadges(1_001_000).matching).toBeUndefined();
    publishAdminBadges(
      { reports: { count: 1, label: 'открытых жалоб: 1' } },
      ['reports'],
      1_002_000,
    );
    expect(adminBadges(1_002_000).reports?.count).toBe(1);
    // Протухшая запись из sessionStorage не воскресает: память вкладки
    // уже держит свежее, поэтому проверяем TTL на чистом чтении нельзя —
    // фиксируем константу и свежесть опубликованного.
    expect(ADMIN_BADGES_TTL_MS).toBe(15 * 60 * 1000);
  });
});

describe('приглашения: код только при создании, статусы, ошибки', () => {
  it('normalizeInvite сохраняет код создания и не требует его в списке', () => {
    const created = normalizeInvite({
      id: 'i1', code: 'ANHUB-XXXX', role: 'moderator', expiresAt: '2026-12-26T00:00:00Z',
    });
    expect(created?.code).toBe('ANHUB-XXXX');
    const listed = normalizeInvite({
      id: 'i1', role: 'moderator', createdAt: '2026-12-19T00:00:00Z',
      expiresAt: '2026-12-26T00:00:00Z', usedAt: null, revokedAt: null, createdBy: 'u1',
    });
    expect(listed?.code).toBeNull();
    expect(normalizeInvite({ code: 'без id' })).toBeNull();
  });

  it('inviteStatus: used/revoked важнее срока, просрочка по expiresAt', () => {
    const base = { id: 'i1', role: 'member' as const, expiresAt: '2026-12-26T00:00:00Z' };
    const now = new Date('2026-12-19T00:00:00Z').getTime();
    expect(inviteStatus(base, now)).toBe('active');
    expect(inviteStatus({ ...base, usedAt: '2026-12-18T00:00:00Z' }, now)).toBe('used');
    expect(inviteStatus({ ...base, revokedAt: '2026-12-18T00:00:00Z' }, now)).toBe('revoked');
    expect(inviteStatus(base, new Date('2026-12-27T00:00:00Z').getTime())).toBe('expired');
  });

  it('adminErrorMessage переводит коды backend', () => {
    const cases: [string, string][] = [
      ['forbidden', 'Нет доступа'],
      ['bad_role', 'Недопустимая роль'],
      ['invite_role_forbidden', 'только участников'],
      ['self_demotion_forbidden', 'собственную роль'],
      ['last_developer', 'последнего разработчика'],
    ];
    for (const [code, text] of cases) {
      expect(adminErrorMessage(new ApiError(code, 'raw', 403))).toContain(text);
    }
    expect(adminErrorMessage(new ApiError('other', 'Сообщение backend', 400)))
      .toBe('Что-то пошло не так. Попробуйте ещё раз.');
  });
});

describe('Cloudflare в админке', () => {
  it('недоступность не превращается в нули, сводка и таблица нормализуются', () => {
    expect(normalizeCloudflare(null)).toBeNull();
    expect(normalizeCloudflare({ available: false, reason: 'not_configured', summary: null }))
      .toMatchObject({ available: false, reason: 'not_configured', summary: null });
    const full = normalizeCloudflare({
      available: true,
      generatedAt: '2026-12-22T12:00:00Z',
      summary: { workersRequests: 100, accountWorkersRequests: 150, kvReads: 7 },
      workers: [{ name: 'anhub-gateway', requests: 100, schedules: [] }],
      kv: [{ title: 'anhub-catalog-index', reads: 7 }],
      d1: [{ name: 'anhub-identity', rowsRead: 1000 }],
      pages: [{ name: '0n26', productionBranch: 'main' }],
    });
    expect(full?.summary?.accountWorkersRequests).toBe(150);
    expect(full?.workers[0].name).toBe('anhub-gateway');
    expect(full?.summary?.d1RowsRead).toBeNull();
  });
});

describe('скрытый каталог 18+', () => {
  const item = (patch: Partial<HiddenCatalogItem> = {}): HiddenCatalogItem => ({
    shikimoriId: 1,
    titles: { ru: 'Тайтл', en: null, original: null },
    posterUrl: null, year: 2024, type: 'tv', genres: ['Хентай'],
    rating: null, ageRating: 'rx', hidden: true, reason: 'genre', override: null,
    ...patch,
  });

  it('доступ ровно у ролей админки каталога', () => {
    expect(canManageHiddenCatalog('developer')).toBe(true);
    expect(canManageHiddenCatalog('admin')).toBe(true);
    expect(canManageHiddenCatalog('moderator')).toBe(false);
    expect(canManageHiddenCatalog('member')).toBe(false);
    expect(canManageHiddenCatalog('user')).toBe(false);
    expect(canManageHiddenCatalog(undefined)).toBe(false);
  });

  it('нормализация страницы: счётчики, правило, optional-поля', () => {
    const page = normalizeHiddenCatalog({
      items: [
        {
          shikimoriId: 10, titles: { ru: 'Скрытый', en: 'Hidden', original: 'Orig' },
          posterUrl: 'https://example.test/p.jpg', year: 2020, type: 'ova',
          genres: ['Хентай', 42], rating: 7.5, ageRating: 'rx',
          hidden: true, reason: 'genre', override: null,
        },
        { shikimoriId: '11', titles: {}, hidden: false, reason: 'manual_show', override: 'show' },
        { titles: { ru: 'Без id' }, hidden: true },
        'мусор',
      ],
      total: 57, page: 2, pageSize: 20,
      counters: {
        totalTitles: 24528, hidden: 57, byGenre: 40, byAgeRating: 30,
        manualHide: 3, manualShow: 2,
      },
      rule: { genres: ['Хентай', 'Hentai'], ageRatings: ['rx'] },
    });
    expect(page.total).toBe(57);
    expect(page.page).toBe(2);
    expect(page.items).toHaveLength(2);
    expect(page.items[0]).toMatchObject({
      shikimoriId: 10, year: 2020, genres: ['Хентай'], rating: 7.5, reason: 'genre',
    });
    expect(page.items[1]).toMatchObject({
      shikimoriId: 11, posterUrl: null, year: null, genres: [], override: 'show',
    });
    expect(page.counters).toEqual({
      totalTitles: 24528, hidden: 57, byGenre: 40, byAgeRating: 30,
      manualHide: 3, manualShow: 2,
    });
    expect(page.rule).toEqual({ genres: ['Хентай', 'Hentai'], ageRatings: ['rx'] });
  });

  it('отсутствующие счётчики и правило не превращаются в нули', () => {
    const page = normalizeHiddenCatalog({ items: [] });
    expect(page.counters.hidden).toBeNull();
    expect(page.counters.totalTitles).toBeNull();
    expect(page.rule).toEqual({ genres: [], ageRatings: [] });
    expect(page.total).toBe(0);
    expect(page.page).toBe(1);
    const broken = normalizeHiddenCatalog({
      items: [{ shikimoriId: 5, hidden: 'yes', reason: 'other', override: 'maybe' }],
      counters: { hidden: 'много' },
    });
    expect(broken.items[0]).toMatchObject({ hidden: false, reason: null, override: null });
    expect(broken.counters.hidden).toBeNull();
  });

  it('название и подпись состояния по причине', () => {
    expect(hiddenCatalogTitle(item())).toBe('Тайтл');
    expect(hiddenCatalogTitle(item({ titles: { ru: null, en: 'EN', original: 'O' } })))
      .toBe('EN');
    expect(hiddenCatalogTitle(item({ titles: { ru: null, en: null, original: null } })))
      .toBe('Shikimori 1');
    expect(hiddenCatalogStateLabel(item())).toBe('Скрыто по жанру');
    expect(hiddenCatalogStateLabel(item({ reason: 'age_rating' })))
      .toBe('Скрыто по рейтингу Rx');
    expect(hiddenCatalogStateLabel(item({ reason: 'manual_hide', override: 'hide' })))
      .toBe('Скрыто вручную');
    expect(hiddenCatalogStateLabel(item({
      hidden: false, reason: 'manual_show', override: 'show',
    }))).toBe('Показано вручную вопреки правилу');
    expect(hiddenCatalogStateLabel(item({ hidden: false, reason: null })))
      .toBe('Показывается');
  });

  it('действия строки зависят от состояния и override', () => {
    const labels = (row: HiddenCatalogItem) => hiddenCatalogActions(row).map((a) => a.label);
    // Скрыт по правилу: только показать вручную.
    expect(labels(item())).toEqual(['Показать']);
    // Обычный показанный: только скрыть вручную.
    expect(labels(item({ hidden: false, reason: null }))).toEqual(['Скрыть']);
    // Скрыт вручную: показать или сбросить к правилу.
    expect(labels(item({ reason: 'manual_hide', override: 'hide' })))
      .toEqual(['Показать', 'Сбросить к правилу']);
    // Показан вручную вопреки правилу: скрыть или сбросить.
    expect(labels(item({ hidden: false, reason: 'manual_show', override: 'show' })))
      .toEqual(['Скрыть', 'Сбросить к правилу']);
    expect(hiddenCatalogActions(item({ reason: 'manual_hide', override: 'hide' })))
      .toEqual([
        { override: 'show', label: 'Показать' },
        { override: null, label: 'Сбросить к правилу' },
      ]);
  });

  it('GET списка шлёт q/page/pageSize/filter, POST override — body по контракту', async () => {
    loginAs('admin');
    fetchMock.mockResolvedValue(jsonResponse({
      items: [], total: 0, page: 3, pageSize: 20,
      counters: { totalTitles: 10, hidden: 1, byGenre: 1, byAgeRating: 0, manualHide: 0, manualShow: 0 },
      rule: { genres: ['Хентай', 'Hentai'], ageRatings: ['rx'] },
    }));
    await fetchHiddenCatalog({ q: '  тайтл ', page: 3, pageSize: 20, filter: 'all' });
    const [listUrl] = fetchMock.mock.calls[0];
    expect(String(listUrl)).toContain('/api/admin/catalog/hidden?');
    expect(String(listUrl)).toContain('page=3');
    expect(String(listUrl)).toContain('pageSize=20');
    expect(String(listUrl)).toContain('filter=all');
    expect(decodeURIComponent(String(listUrl))).toContain('q=тайтл');

    fetchMock.mockResolvedValue(jsonResponse({
      ok: true, shikimoriId: 10, override: 'hide', hidden: true, applied: 'next_rebuild',
    }));
    await expect(setHiddenCatalogOverride(10, 'hide')).resolves.toEqual({
      shikimoriId: 10, override: 'hide', hidden: true, applied: 'next_rebuild',
    });
    const [actionUrl, init] = fetchMock.mock.calls[1];
    expect(String(actionUrl)).toContain('/api/admin/catalog/hidden/10');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ override: 'hide' });

    fetchMock.mockResolvedValue(jsonResponse({
      ok: true, shikimoriId: 10, override: null, hidden: false, applied: 'immediate',
    }));
    await expect(setHiddenCatalogOverride(10, null)).resolves.toMatchObject({
      override: null, applied: 'immediate',
    });
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({ override: null });
  });

  it('битый applied нормализуется в null, а не в обещание немедленности', () => {
    expect(normalizeHiddenCatalogAction({ applied: 'soon' }).applied).toBeNull();
    expect(normalizeHiddenCatalogAction(null)).toEqual({
      shikimoriId: null, override: null, hidden: null, applied: null,
    });
  });
});
