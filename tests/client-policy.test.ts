import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CLIENT_POLICY_EVENT, clientIdentityHeaders, formatClientSchemas,
  parseClientIdentityMeta,
} from '../src/app/client-identity';
import {
  evaluateClientPolicy, normalizeAdminClientVersions, normalizePolicyCheck,
  previousIsCompatible, shouldRecordObservation, updateErrorCode,
  validatePolicyUpdate, type ClientPolicy,
} from '../src/app/client-policy';
import { ApiError, apiRequest, logout, saveSession } from '../src/app/api';
import {
  clearPersonalData, isKeptCacheName, isPersonalStorageKey,
} from '../src/app/personal-data';

const identity = {
  version: '2.24.0',
  buildId: 'build-old',
  channel: 'stable' as const,
  apiContract: 1,
  schemas: {
    catalog: 2, settings: 1, positions: 1, theme: 1, session: 1, pointer: 1,
    install: 1, aniskip: 1, adminBadges: 1, returnTo: 1,
    policyObservation: 1, updateEvents: 1, tabLock: 1, updatePrompt: 1,
    communityDrafts: 1,
  },
};

const policy: ClientPolicy = {
  channel: 'stable',
  latestVersion: '2.25.0',
  latestBuildId: 'build-new',
  minimumVersion: null,
  minimumApiContract: 1,
  criticality: null,
  message: null,
  bannedBuilds: [],
  revision: 3,
  updatedAt: '2026-12-21T00:00:00.000Z',
  updatedBy: 'dev-1',
};

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(initial));
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => { map.delete(key); },
    setItem: (key, value) => { map.set(key, String(value)); },
  };
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('sessionStorage', memoryStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('идентичность сборки', () => {
  it('парсит meta активной генерации и формирует заголовки без Authorization', () => {
    const parsed = parseClientIdentityMeta(JSON.stringify(identity));
    expect(parsed).toEqual(identity);
    expect(formatClientSchemas(identity.schemas))
      .toBe(
        'catalog=2,settings=1,positions=1,theme=1,session=1,pointer=1,'
        + 'install=1,aniskip=1,adminBadges=1,returnTo=1,policyObservation=1,'
        + 'updateEvents=1,tabLock=1,updatePrompt=1,communityDrafts=1',
      );
    const headers = clientIdentityHeaders(identity);
    expect(headers).toMatchObject({
      'x-anhub-client-version': '2.24.0',
      'x-anhub-client-build': 'build-old',
      'x-anhub-client-channel': 'stable',
      'x-anhub-client-api-contract': '1',
    });
    expect(headers).not.toHaveProperty('authorization');
    expect(parseClientIdentityMeta('{"version":"bad"}')).toBeNull();
    expect(parseClientIdentityMeta('not json')).toBeNull();
  });

  it('идентичность предыдущей/будущей генерации: схемы толерантны', () => {
    // Предыдущая генерация не знает новых ключей схем — честные нули,
    // rollback запрещённой сборки на нормализации не теряется.
    const previous = parseClientIdentityMeta(JSON.stringify({
      ...identity,
      schemas: { catalog: 2, settings: 1, positions: 1, theme: 1, session: 1 },
    }));
    expect(previous?.schemas).toMatchObject({
      catalog: 2, pointer: 0, tabLock: 0, updatePrompt: 0, communityDrafts: 0,
    });
    // Будущая генерация с лишним ключом читается, лишний игнорируется.
    const future = parseClientIdentityMeta(JSON.stringify({
      ...identity,
      schemas: { ...identity.schemas, futureStore: 3 },
    }));
    expect(future?.schemas).toEqual(identity.schemas);
    // Битое значение известного ключа отклоняет идентичность.
    expect(parseClientIdentityMeta(JSON.stringify({
      ...identity,
      schemas: { ...identity.schemas, catalog: '2' },
    }))).toBeNull();
  });

});

describe('оценка policy', () => {
  it('обычный релиз не force, минимум и контракт force только с критичностью', () => {
    expect(evaluateClientPolicy(policy, identity)).toMatchObject({
      compatible: true, forceUpdate: false, updateAvailable: true,
    });
    expect(evaluateClientPolicy({
      ...policy, minimumVersion: '2.25.0', criticality: 'security',
      message: 'Обновитесь',
    }, identity)).toMatchObject({
      forceUpdate: true, reason: 'below_minimum_version', criticality: 'security',
    });
    expect(evaluateClientPolicy({
      ...policy, minimumApiContract: 2, criticality: 'api',
    }, identity)).toMatchObject({
      forceUpdate: true, reason: 'api_contract_too_old', criticality: 'api',
    });
    expect(evaluateClientPolicy(policy, null)).toMatchObject({
      compatible: true, forceUpdate: false,
    });
    expect(evaluateClientPolicy({
      ...policy, minimumVersion: '2.25.0', criticality: 'api',
    }, null)).toMatchObject({ forceUpdate: true, reason: 'identity_required' });
  });

  it('запрещённый build откатывается только на совместимую предыдущую', () => {
    const bannedPolicy = {
      ...policy,
      bannedBuilds: [{
        buildId: 'build-old', criticality: 'security' as const,
        message: 'Плохая сборка', createdAt: null, createdBy: 'dev-1',
      }],
    };
    expect(evaluateClientPolicy(bannedPolicy, identity)).toMatchObject({
      forceUpdate: true, reason: 'banned_build', message: 'Плохая сборка',
    });
    expect(previousIsCompatible(bannedPolicy, {
      ...identity, version: '2.23.0', buildId: 'build-prev',
    })).toBe(true);
    expect(previousIsCompatible({
      ...bannedPolicy, minimumVersion: '2.24.0', criticality: 'api',
    }, { ...identity, version: '2.23.0', buildId: 'build-prev' })).toBe(false);
    expect(previousIsCompatible(bannedPolicy, {
      ...identity, channel: 'beta', buildId: 'build-prev',
    })).toBe(false);
  });

  it('нормализует policy-check/426 и отбрасывает битую политику', () => {
    const check = normalizePolicyCheck({
      generatedAt: '2026-12-21T00:00:00.000Z',
      mirror: 'github',
      identity,
      policy,
      decision: {
        compatible: true, forceUpdate: false, reason: 'compatible',
        criticality: null, message: null, updateAvailable: true,
      },
      schemas: identity.schemas,
    });
    expect(check?.mirror).toBe('github');
    expect(check?.policy.revision).toBe(3);
    expect(normalizePolicyCheck({ policy: { channel: 'stable' }, decision: {} })).toBeNull();
  });

  it('наблюдение распределения — раз в сутки на сборку и зеркало', () => {
    const storage = memoryStorage();
    const now = new Date('2026-12-21T10:00:00.000Z');
    expect(shouldRecordObservation(identity, 'pages', now, storage)).toBe(true);
    expect(shouldRecordObservation(identity, 'pages', now, storage)).toBe(false);
    expect(shouldRecordObservation(identity, 'github', now, storage)).toBe(true);
    expect(shouldRecordObservation(
      { ...identity, buildId: 'build-new' }, 'github', now, storage,
    )).toBe(true);
  });

  it('ошибка обновления классифицируется только enum-кодом', () => {
    expect(updateErrorCode('SHA-256 не совпал')).toBe('integrity');
    expect(updateErrorCode('Failed to fetch manifest')).toBe('manifest');
    expect(updateErrorCode('QuotaExceededError cache')).toBe('storage');
    expect(updateErrorCode('secret stack')).toBe('unknown');
  });
});

describe('gateway 426 и logout', () => {
  it('apiRequest шлёт identity и превращает 426 в событие политики', async () => {
    const events: unknown[] = [];
    const listener = (event: Event) => events.push((event as CustomEvent).detail);
    vi.stubGlobal('window', new EventTarget());
    window.addEventListener(CLIENT_POLICY_EVENT, listener);
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({
      error: { code: 'client_upgrade_required', message: 'Обновите AnHub' },
      clientPolicy: {
        mirror: 'pages', identity, policy,
        decision: {
          compatible: false, forceUpdate: true, reason: 'banned_build',
          criticality: 'security', message: 'Плохая сборка', updateAvailable: true,
        },
        schemas: identity.schemas,
      },
    }), { status: 426, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    const error: any = await apiRequest('/api/catalog/version').catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(426);
    expect(error.code).toBe('client_upgrade_required');
    expect(error.clientPolicy.decision.reason).toBe('banned_build');
    expect(events).toHaveLength(1);
    const headers = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers['x-anhub-client-version']).toBeTruthy();
    expect(headers.authorization).toBeUndefined();
  });

  it('logout чистит личные данные, каталог и пакеты сохраняет', async () => {
    vi.stubGlobal('localStorage', memoryStorage({
      'anhub.session': 'x',
      'anhub.settings': 'x',
      'anhub-theme': 'dark',
      'anhub.watch.1': 'x',
      'anhub.position.1': 'x',
      'anhub.aniskip.v1': 'x',
      'anhub.pwa.lastCheckAt': '123',
      'anhub.installDismissed': '123',
    }));
    vi.stubGlobal('sessionStorage', memoryStorage({
      'anhub.session': 'x',
      'anhub.admin-badges': 'x',
      'anhub.shikimoriReturnTo': '/profile',
      'anhub.pwa.dismissed': 'build',
    }));
    const deleted: string[] = [];
    vi.stubGlobal('caches', {
      keys: async () => [
        'anhub-catalog-v1', 'anhub-posters-v1', 'anhub-gen-build',
        'anhub-pwa-meta-v1', 'anhub-shell-v2', 'anhub-private-old', 'other-cache',
      ],
      delete: async (name: string) => { deleted.push(name); return true; },
    });
    saveSession({
      sessionToken: 'tok',
      user: { id: 'u1', username: 'member', avatarUrl: null, role: 'member' },
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"ok":true}', { status: 200 })));

    await logout();

    expect(localStorage.getItem('anhub.session')).toBeNull();
    expect(localStorage.getItem('anhub.settings')).toBeNull();
    expect(localStorage.getItem('anhub-theme')).toBeNull();
    expect(localStorage.getItem('anhub.watch.1')).toBeNull();
    expect(localStorage.getItem('anhub.pwa.lastCheckAt')).toBe('123');
    expect(localStorage.getItem('anhub.installDismissed')).toBe('123');
    expect(sessionStorage.getItem('anhub.admin-badges')).toBeNull();
    // Отложенный prompt обновления не переходит следующему участнику.
    expect(sessionStorage.getItem('anhub.pwa.dismissed')).toBeNull();
    expect(deleted).toEqual(['anhub-private-old']);
    expect(isPersonalStorageKey('anhub.watch.42')).toBe(true);
    expect(isPersonalStorageKey('anhub.pwa.lock')).toBe(false);
    expect(isKeptCacheName('anhub-gen-anything')).toBe(true);
    expect(isKeptCacheName('anhub-private-old')).toBe(false);
  });

  it('401 авторизованного запроса чистит личные данные как выход', async () => {
    vi.stubGlobal('localStorage', memoryStorage({
      'anhub.session': JSON.stringify({
        sessionToken: 'tok',
        user: { id: 'u1', username: 'member', avatarUrl: null, role: 'member' },
      }),
      'anhub.settings': 'x',
      'anhub-theme': 'dark',
      'anhub.watch.1': 'x',
      'anhub.installDismissed': '123',
    }));
    vi.stubGlobal('sessionStorage', memoryStorage({
      'anhub.admin-badges': 'x',
      'anhub.pwa.forceDismissed': 'build',
    }));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      '{"error":{"code":"unauthorized","message":"Сессия истекла"}}',
      { status: 401, headers: { 'content-type': 'application/json' } },
    )));
    await expect(apiRequest('/api/me', { auth: true })).rejects.toBeInstanceOf(ApiError);
    expect(localStorage.getItem('anhub.session')).toBeNull();
    expect(localStorage.getItem('anhub.settings')).toBeNull();
    expect(localStorage.getItem('anhub-theme')).toBeNull();
    expect(localStorage.getItem('anhub.watch.1')).toBeNull();
    expect(localStorage.getItem('anhub.installDismissed')).toBe('123');
    expect(sessionStorage.getItem('anhub.admin-badges')).toBeNull();
    expect(sessionStorage.getItem('anhub.pwa.forceDismissed')).toBeNull();
  });

  it('clearPersonalData не падает без Cache Storage', async () => {
    vi.stubGlobal('caches', undefined);
    await expect(clearPersonalData()).resolves.toBeUndefined();
  });
});

describe('админка версий', () => {
  it('нормализует агрегаты честно и пропускает битые строки', () => {
    const data = normalizeAdminClientVersions({
      generatedAt: '2026-12-21T00:00:00.000Z',
      policies: [policy, { channel: 'stable' }],
      distribution: [
        {
          channel: 'stable', mirror: 'pages', version: '2.24.0',
          buildId: 'build-old', apiContract: 1, schemas: 'catalog=2',
          count: 12, lastSeenAt: '2026-12-21T00:00:00.000Z',
        },
        { channel: 'stable', mirror: 'pages', version: 'bad', buildId: 'x' },
      ],
      updateEvents: [{
        channel: 'beta', mirror: 'beta', version: '2.25.0', buildId: 'b',
        eventType: 'staging_failed', errorCode: 'network', count: 2,
        lastSeenAt: null,
      }],
      mirrors: [{
        mirror: 'github', channel: 'stable', latestObservedVersion: '2.24.0',
        latestObservedBuildId: 'build-old', observations: 5, lastSeenAt: null,
      }],
      audit: [{
        id: 'a1', channel: 'stable', actorId: 'dev-1', actorRole: 'developer',
        action: 'policy_update', createdAt: '2026-12-21T00:00:00.000Z',
      }],
      retentionDays: 90,
      gaps: ['наблюдения, не устройства'],
    });
    expect(data.policies).toHaveLength(1);
    expect(data.distribution).toHaveLength(1);
    expect(data.updateEvents[0].count).toBe(2);
    expect(data.mirrors[0].mirror).toBe('github');
    expect(data.audit[0].actorRole).toBe('developer');
    expect(data.retentionDays).toBe(90);
    // Старый backend без блока backend: честные null, не выдуманные значения.
    expect(data.backend).toEqual({
      sha: null,
      apiContract: null,
      supportedApiContracts: [],
      window: { production: null, previous: null, beta: null },
    });
  });

  it('нормализует backend SHA, apiContract и окно, битый SHA отбрасывает', () => {
    const data = normalizeAdminClientVersions({
      backend: {
        sha: '7589c5a1b2c3d4e5f60718293a4b5c6d7e8f90a1',
        apiContract: 1,
        supportedApiContracts: [1, 'x', -1],
        window: { production: '2.28.3', previous: '2.28.2', beta: 'bad' },
      },
    });
    expect(data.backend.sha).toContain('7589c5a');
    expect(data.backend.apiContract).toBe(1);
    expect(data.backend.supportedApiContracts).toEqual([1]);
    expect(data.backend.window).toEqual({
      production: '2.28.3', previous: '2.28.2', beta: null,
    });
    expect(normalizeAdminClientVersions({ backend: { sha: 'не-sha' } })
      .backend.sha).toBeNull();
  });

  it('валидирует force, минимум выше latest и бан актуальной сборки', () => {
    const base = {
      channel: 'stable' as const,
      latestVersion: '2.25.0',
      latestBuildId: 'build-new',
      minimumVersion: null,
      minimumApiContract: 1,
      criticality: null,
      message: null,
      bannedBuilds: [],
      expectedRevision: 3,
    };
    expect(validatePolicyUpdate(base)).toBeNull();
    expect(validatePolicyUpdate({ ...base, minimumVersion: '2.25.0' }))
      .toContain('причину');
    expect(validatePolicyUpdate({
      ...base, minimumVersion: '2.26.0', criticality: 'api',
    })).toContain('выше актуальной');
    expect(validatePolicyUpdate({
      ...base,
      bannedBuilds: [{ buildId: 'build-new', criticality: 'security', message: null }],
    })).toContain('запрещённой');
  });
});
