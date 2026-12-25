// Админка AnHub: роли, матрица видимости разделов и клиент gateway.
//
// Контракт backend:
//   GET    /api/admin/overview        developer, admin
//   GET    /api/admin/catalog         developer, admin
//   GET    /api/admin/system          developer
//   GET    /api/admin/people          developer, admin, moderator
//                                     (invites в ответе — только developer/admin,
//                                      moderator получает invites: null;
//                                      invitesTotal/invitesTruncated — полнота
//                                      видимой выборки, список режется backend;
//                                      недоступный invites — unavailableBlocks)
//   PATCH  /api/admin/people/:id/role developer, body { role }
//   GET/POST/DELETE /api/invites      developer, admin
//                                     (POST body { role? } -> { invite } с кодом;
//                                      admin — только member, developer — любую роль;
//                                      GET и people кодов не отдают — код виден
//                                      только в ответе создания; DELETE:
//                                      несуществующее — 404, использованное — 409)
//   очередь матчинга — существующие /api/admin/match-queue* (см. catalog.ts)
//   POST   /api/admin/catalog/rebuild developer (пересборка снимка каталога)
//   GET    /api/admin/catalog/hidden  developer, admin (скрытый каталог 18+:
//                                     q/page/pageSize/filter, счётчики и правило)
//   POST   /api/admin/catalog/hidden/:id developer, admin
//                                     (body { override: hide|show|null },
//                                      applied: immediate|next_rebuild)
//   GET    /api/admin/storage         developer, admin (free-лимиты Cloudflare)
//   GET    /api/admin/client-versions developer, admin (policy/агрегаты версий)
//   PUT    /api/admin/client-policy   developer, admin (аудит + revision)
//
// Все admin-ответы: { generatedAt, viewerRole, unavailableBlocks, gaps, ... }.
// Overview: catalog { snapshot, completeness, voices { distinct,
// releasesWithVoice }, matching, sources { total, degraded[], disabled[] } }
// | null, users/invites — статистика с byRole, sessions — только developer
// (у admin всегда null), social/economy/progress — агрегаты счётчиков.
// Catalog: catalog (snapshot, completeness, sources без lastError, voices,
// matching) | null. System (developer): sessions, catalog { errors,
// providers { items с countingSince }, sources с lastError } — снимка нет.
// Storage: kv (truncated/groups/snapshotKeys/лимиты), d1 (строки/лимиты),
// r2/workers с лимитами и честными note, gaps.
// Клиент устойчив к optional-блокам: отсутствующий блок — null, отсутствующее
// поле внутри блока — null («нет данных»), а не выдуманный 0. Настоящий 0
// backend сохраняется нулём.
import {
  ApiError, apiRequest, friendlyError,
  type Invite, type ShikimoriAccount,
} from './api';
import type {
  AdminAnalytics, AnalyticsProviderRow, CatalogAnalytics, CatalogCompleteness,
  Count, VoiceRegistrySummary,
} from './analytics';

export type { Count };

export {
  adminHomePath, normalizeRole, type Role,
} from './admin-home';
export { ROLE_LABELS, roleLabel } from './role-labels';
import { normalizeRole, type Role } from './admin-home';
import { roleLabel } from './role-labels';

export const ROLES: readonly Role[] = ['developer', 'admin', 'moderator', 'member'];

// --- разделы и матрица видимости ---

export type AdminSectionId = 'overview' | 'catalog' | 'matching' | 'people' | 'reports' | 'versions' | 'system';

export interface AdminSection {
  id: AdminSectionId;
  path: string;
  label: string;
  description: string;
  roles: readonly Role[];
}

export const ADMIN_SECTIONS: readonly AdminSection[] = [
  {
    id: 'overview', path: '/admin/overview', label: 'Обзор',
    description: 'Ключевые цифры и здоровье AnHub одним взглядом.',
    roles: ['developer', 'admin'],
  },
  {
    id: 'catalog', path: '/admin/catalog', label: 'Каталог',
    description: 'Снимок каталога, источники, релизы, озвучки и матчинг.',
    roles: ['developer', 'admin'],
  },
  {
    id: 'matching', path: '/admin/matching', label: 'Очередь',
    description: 'Спорные релизы, которые матчер не связал с Shikimori сам.',
    roles: ['developer', 'admin', 'moderator'],
  },
  {
    id: 'people', path: '/admin/people', label: 'Люди',
    description: 'Участники, роли и приглашения.',
    roles: ['developer', 'admin', 'moderator'],
  },
  {
    id: 'reports', path: '/admin/reports', label: 'Жалобы',
    description: 'Жалобы участников на отзывы и комментарии: отклонить или удалить контент.',
    roles: ['developer', 'admin', 'moderator'],
  },
  {
    id: 'versions', path: '/admin/versions', label: 'Версии',
    description: 'Политика обновлений, распределение сборок, ошибки и зеркала.',
    roles: ['developer', 'admin'],
  },
  {
    id: 'system', path: '/admin/system', label: 'Система',
    description: 'Провайдеры потока, ошибки и границы данных.',
    roles: ['developer'],
  },
];

export function adminSection(id: AdminSectionId): AdminSection {
  return ADMIN_SECTIONS.find((s) => s.id === id) ?? ADMIN_SECTIONS[0];
}

/** Разделы, видимые роли: moderator — очередь+люди+жалобы, admin — без системы,
 *  developer — всё, member — ничего. */
export function visibleAdminSections(role: unknown): AdminSection[] {
  const normalized = normalizeRole(role);
  return ADMIN_SECTIONS.filter((s) => s.roles.includes(normalized));
}

export function canAccessAdminSection(role: unknown, id: AdminSectionId): boolean {
  return adminSection(id).roles.includes(normalizeRole(role));
}

/** Приглашения выпускают и отзывают только developer/admin. */
export function canManageInvites(role: unknown): boolean {
  const normalized = normalizeRole(role);
  return normalized === 'developer' || normalized === 'admin';
}

/** Роли, на которые можно выпустить приглашение: admin — только member. */
export function inviteRolesFor(role: unknown): Role[] {
  const normalized = normalizeRole(role);
  if (normalized === 'developer') return [...ROLES];
  if (normalized === 'admin') return ['member'];
  return [];
}

/** Роли участников меняет только developer (и не свою — проверяет UI). */
export function canChangeRoles(role: unknown): boolean {
  return normalizeRole(role) === 'developer';
}

/** Пересборку снимка каталога запускает только developer. */
export function canRebuildCatalog(role: unknown): boolean {
  return normalizeRole(role) === 'developer';
}

/**
 * Скрытый каталог 18+ управляется из раздела каталога: доступ ровно у тех
 * ролей, которым доступна админка каталога (developer/admin). Moderator и
 * member раздел не видят; backend проверяет роль на ручках повторно.
 */
export function canManageHiddenCatalog(role: unknown): boolean {
  return canAccessAdminSection(role, 'catalog');
}

// --- типы ответов (нормализованные) ---

export type SessionsCounts = NonNullable<AdminAnalytics['sessions']>;

/** Статистика людей/приглашений: backend отдаёт byRole по четырём ролям. */
export interface UsersCounts {
  total: Count;
  byRole: Record<Role, Count>;
  developers: Count;
  admins: Count;
  moderators: Count;
  members: Count;
  shikimoriLinked: Count;
}

export interface InvitesCounts {
  total: Count;
  active: Count;
  used: Count;
  revoked: Count;
  expired: Count;
  byRole: Record<Role, Count>;
  developers: Count;
  admins: Count;
  moderators: Count;
  members: Count;
}

/** Агрегаты сообщества для overview: только счётчики, без текстов и людей. */
export interface SocialCounts {
  reports: {
    total: Count; open: Count; resolved: Count; dismissed: Count;
    targetsWithOpen: Count;
  } | null;
  reviews: Count;
  comments: Count;
  reviewReplies: Count;
  feedEvents: Count;
  feedLikes: Count;
}

/** Агрегаты экономики для overview: обороты и счётчики, без кошельков людей. */
export interface EconomyCounts {
  wallets: Count;
  balanceTotal: Count;
  earnedTotal: Count;
  spentTotal: Count;
  ledgerEntries: Count;
  inventoryItems: Count;
  cards: Count;
  marketActive: Count;
  marketSold: Count;
  shopItemsActive: Count;
  pendingEffects: Count;
}

/** Агрегаты прогресса для overview: XP и достижения суммарно, без людей. */
export interface ProgressCounts {
  xpTotal: Count;
  xpEntries: Count;
  usersWithXp: Count;
  achievements: Count;
  usersWithAchievements: Count;
  showcaseSlots: Count;
  purchasedSlotGrants: Count;
}

/**
 * Нормализованный каталог раздела. hasSnapshot=false у system: там catalog
 * без snapshot, и «снимка нет» показывать нельзя. sourcesSummary — форма
 * overview, где sources это { total, degraded[] }, а не строки источников.
 */
export interface AdminCatalogData extends CatalogAnalytics {
  hasSnapshot: boolean;
  sourcesSummary: { total: Count; degraded: string[]; disabled: string[] } | null;
}

/** Реальные агрегаты Cloudflare; summary у admin, полные массивы только developer. */
export interface AdminCloudflare {
  available: boolean;
  generatedAt: string | null;
  stale: boolean;
  reason: string | null;
  period: { from: string | null; to: string | null };
  tokenExpiresAt: string | null;
  summary: {
    workersRequests: Count;
    accountWorkersRequests: Count;
    workersErrors: Count;
    workersSubrequests: Count;
    workersScheduled: Count;
    workersScheduledErrors: Count;
    kvReads: Count;
    kvWrites: Count;
    kvDeletes: Count;
    kvLists: Count;
    d1RowsRead: Count;
    d1RowsWritten: Count;
    d1ReadQueries: Count;
    d1WriteQueries: Count;
    pagesRequests: Count;
  } | null;
  workers: {
    name: string; requests: Count; errors: Count; subrequests: Count;
    wallTimeUs: Count; cpuP50Us: Count; cpuP99Us: Count;
    scheduled: Count; scheduledErrors: Count;
    modifiedAt: string | null; schedules: string[];
  }[];
  kv: {
    title: string; reads: Count; writes: Count; deletes: Count;
    lists: Count; storedBytes: Count;
  }[];
  d1: {
    name: string; rowsRead: Count; rowsWritten: Count;
    readQueries: Count; writeQueries: Count;
    sizeBytes: Count; tables: Count;
  }[];
  pages: {
    name: string; productionBranch: string | null;
    latestDeploymentAt: string | null; latestDeploymentStatus: string | null;
  }[];
  unavailableBlocks: string[];
  gaps: string[];
  /** Burn-down дневных квот аккаунта; null — backend ещё не отдаёт. */
  burnDown: {
    day: string | null;
    dayFraction: number | null;
    quotas: {
      key: string; used: Count; limit: Count; percent: number | null;
      projected: Count; projectedPercent: number | null;
      alertLevel: 'ok' | 'watch' | 'warning' | 'critical';
    }[];
  } | null;
}

export interface AdminOverview {
  generatedAt: string | null;
  viewerRole: Role | null;
  catalog: AdminCatalogData | null;
  users: UsersCounts | null;
  /** Только developer: у admin backend отдаёт null, это не «сессий нет». */
  sessions: SessionsCounts | null;
  invites: InvitesCounts | null;
  social: SocialCounts | null;
  economy: EconomyCounts | null;
  progress: ProgressCounts | null;
  cloudflare: AdminCloudflare | null;
  unavailableBlocks: string[];
  gaps: string[];
}

export interface AdminCatalog {
  generatedAt: string | null;
  viewerRole: Role | null;
  catalog: AdminCatalogData | null;
  unavailableBlocks: string[];
  gaps: string[];
}

export interface AdminSystem {
  generatedAt: string | null;
  viewerRole: Role | null;
  catalog: AdminCatalogData | null;
  providers: AnalyticsProviderRow[];
  errors: CatalogAnalytics['errors'];
  sessions: SessionsCounts | null;
  cloudflare: AdminCloudflare | null;
  unavailableBlocks: string[];
  gaps: string[];
}

/** Потребление free-лимитов Cloudflare изнутри воркера (GET /api/admin/storage). */
export interface AdminStorage {
  generatedAt: string | null;
  kv: {
    keys: Count;
    /** null — backend флаг не отдал: полнота списка ключей неизвестна. */
    truncated: boolean | null;
    knownBytes: Count;
    unknownSizeKeys: Count;
    groups: { prefix: string; keys: Count; knownBytes: Count; unknownSizeKeys: Count }[];
    snapshotKeys: { key: string; bytes: number | null }[];
    limits: {
      storageBytes: Count; valueBytes: Count; readsPerDay: Count;
      writesPerDay: Count; deletesPerDay: Count; listsPerDay: Count;
    };
  };
  d1: {
    sizeBytes: number | null;
    rows: {
      matchLinks: Count; matchQueue: Count;
      titleDescriptions: Count; descriptionsWithText: Count;
    };
    limits: {
      databaseBytes: Count; accountBytes: Count;
      rowsReadPerDay: Count; rowsWrittenPerDay: Count;
    };
  };
  r2: {
    /** null — backend состояние не отдал. */
    enabled: boolean | null;
    note: string | null;
    limits: { storageBytesMonth: Count; classAPerMonth: Count; classBPerMonth: Count };
  };
  workers: {
    available: boolean | null;
    note: string | null;
    limits: { requestsPerDay: Count; cpuMsPerRequest: Count };
  };
  cloudflare: AdminCloudflare | null;
  gaps: string[];
}

export interface AdminPerson {
  id: string;
  username: string;
  /** Отображаемое имя профиля; null — не задано, показываем username. */
  displayName: string | null;
  /** Статусная строка профиля; null — не задана. */
  statusLine: string | null;
  avatarUrl: string | null;
  role: Role;
  createdAt: string | null;
  shikimori: ShikimoriAccount | null;
}

/** Имя для экрана: displayName, иначе username. */
export function personDisplayName(person: Pick<AdminPerson, 'displayName' | 'username'>): string {
  return person.displayName?.trim() || person.username;
}

/** Поиск людей по всем видимым именам и статусной строке. */
export function filterPeople(
  users: readonly AdminPerson[],
  query: string,
  roleFilter: string,
): AdminPerson[] {
  const q = query.trim().toLowerCase();
  return users.filter((person) => {
    if (roleFilter !== 'all' && person.role !== roleFilter) return false;
    if (!q) return true;
    return [
      person.username,
      person.displayName ?? '',
      person.statusLine ?? '',
      person.shikimori?.username ?? '',
      roleLabel(person.role),
    ].some((value) => value.toLowerCase().includes(q));
  });
}

/**
 * Почему смену роли нельзя даже предлагать; null — можно. Backend проверяет
 * то же повторно (self_demotion_forbidden / last_developer), UI не должен
 * вести в заведомо запрещённое действие.
 */
export function roleChangeBlockReason(
  viewer: { id: string; role: unknown },
  person: AdminPerson,
  nextRole: Role,
  users: readonly AdminPerson[],
): string | null {
  if (!canChangeRoles(viewer.role)) return 'Роли меняет только разработчик.';
  if (person.id === viewer.id && nextRole !== person.role) {
    return 'Нельзя изменить собственную роль.';
  }
  if (person.role === 'developer' && nextRole !== 'developer'
    && users.filter((u) => u.role === 'developer').length <= 1) {
    return 'Нельзя убрать последнего разработчика AnHub.';
  }
  return null;
}

export interface PeopleCounts {
  total: number;
  byRole: Record<Role, number>;
  shikimoriLinked: number;
}

export interface AdminPeople {
  generatedAt: string | null;
  viewerRole: Role | null;
  users: AdminPerson[];
  /**
   * null — приглашения роли не положены (moderator) или блок не ответил
   * (тогда 'invites' есть в unavailableBlocks), а не «список пуст».
   */
  invites: Invite[] | null;
  /** Всего приглашений в видимой роли выборке; null — backend не отдал. */
  invitesTotal: Count;
  /** Список обрезан backend; null — полнота неизвестна (старый ответ). */
  invitesTruncated: boolean | null;
  unavailableBlocks: string[];
  counts: PeopleCounts;
  /** Пагинация сервера: всего по фильтру и окно страницы. */
  filteredTotal: number;
  limit: number;
  offset: number;
}

// --- нормализация: optional-блоки и вариации формы ответа ---

type Raw = Record<string, unknown>;

function asRecord(value: unknown): Raw {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Raw)
    : {};
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function asNullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

function asStringArray(value: unknown): string[] {
  return asArray<unknown>(value).filter((v): v is string => typeof v === 'string');
}

/**
 * Блок проверки полноты: старый backend его не отдаёт — тогда null,
 * админка честно показывает отсутствие блока, а не выдуманный вердикт.
 * Битый вердикт тоже null: цифры без вердикта не интерпретируем.
 */
export function normalizeCompleteness(raw: unknown): CatalogCompleteness | null {
  const r = asRecord(raw);
  const verdict = r.verdict;
  if (verdict !== 'complete' && verdict !== 'enumerating'
    && verdict !== 'degraded' && verdict !== 'no-snapshot') {
    return null;
  }
  return {
    verdict,
    sourcesActive: asNullableNumber(r.sourcesActive),
    sourcesFullCycleDone: asNullableNumber(r.sourcesFullCycleDone),
    enumerating: asStringArray(r.enumerating),
    degraded: asStringArray(r.degraded),
    disabled: asStringArray(r.disabled),
    cards: asNullableNumber(r.cards),
    releases: asNullableNumber(r.releases),
    uniqueTitles: asNullableNumber(r.uniqueTitles),
    metadataGap: asNullableNumber(r.metadataGap),
    missingMeta: asNullableNumber(r.missingMeta),
    matched: asNullableNumber(r.matched),
    unmatched: asNullableNumber(r.unmatched),
    backlog: asNullableNumber(r.backlog),
    queuePending: asNullableNumber(r.queuePending),
    titlesWithoutReleases: asNullableNumber(r.titlesWithoutReleases),
    perSource: asArray<Raw>(r.perSource)
      .filter((row) => typeof row.source === 'string')
      .map((row) => ({
        source: row.source as string,
        releases: asNullableNumber(row.releases),
        titles: asNullableNumber(row.titles),
        seen: asNullableNumber(row.seen),
        total: asNullableNumber(row.total),
        coveragePercent: asNullableNumber(row.coveragePercent),
        cycle: asNullableNumber(row.cycle),
        exhausted: row.exhausted === true,
        fullCycleDone: row.fullCycleDone === true,
        degraded: row.degraded === true,
        disabled: row.disabled === true,
        queuePending: asNullableNumber(row.queuePending),
        links: asNullableNumber(row.links),
      })),
  };
}

/** Каталог может прийти как { catalog: {...} }, напрямую или плоскими блоками. */
export function normalizeCatalog(raw: unknown): AdminCatalogData | null {
  const root = asRecord(raw);
  if (root.catalog === null) return null;
  const source = asRecord(root.catalog ?? root);
  if (!root.catalog && !source.snapshot && !source.sources && !source.matching
    && !source.voices && !source.providers && !source.errors) {
    return null;
  }
  const hasSnapshot = Boolean(source.snapshot && typeof source.snapshot === 'object');
  const snapshot = asRecord(source.snapshot);
  // Overview: sources — сводка { total, degraded[] }; catalog/system — строки.
  const sourcesSummaryRaw = Array.isArray(source.sources) ? null : asRecord(source.sources);
  const sourceRows = asArray<CatalogAnalytics['sources'][number]>(source.sources)
    .filter((r) => r && typeof r.source === 'string')
    .map((r) => ({
      source: r.source,
      releases: asNullableNumber(r.releases),
      titles: asNullableNumber(r.titles),
      voices: asNullableNumber(r.voices),
      inSnapshot: r.inSnapshot === true,
      degraded: r.degraded === true,
      disabled: r.disabled === true,
      rebuild: r.rebuild && typeof r.rebuild === 'object'
        ? {
          cursor: asNullableNumber(r.rebuild.cursor),
          cycle: asNullableNumber(r.rebuild.cycle),
          exhausted: r.rebuild.exhausted === true,
          seen: asNullableNumber(r.rebuild.seen),
          total: asNullableNumber(r.rebuild.total),
          updatedAt: asString(r.rebuild.updatedAt),
          cycleCompletedAt: asString(r.rebuild.cycleCompletedAt),
          fullCycleDueAt: asString(r.rebuild.fullCycleDueAt),
          deltaCheckedAt: asString(r.rebuild.deltaCheckedAt),
        }
        : null,
      lastError: r.lastError && typeof r.lastError.message === 'string'
        ? { message: r.lastError.message, at: asString(r.lastError.at) ?? '' }
        : null,
    }));
  const sourcesSummary = sourcesSummaryRaw && Object.keys(sourcesSummaryRaw).length > 0
    ? {
      total: asNullableNumber(sourcesSummaryRaw.total),
      degraded: asStringArray(sourcesSummaryRaw.degraded),
      disabled: asStringArray(sourcesSummaryRaw.disabled),
    }
    : sourceRows.length > 0
      ? {
        total: sourceRows.filter((r) => !r.disabled).length,
        degraded: sourceRows.filter((r) => r.degraded).map((r) => r.source),
        disabled: sourceRows.filter((r) => r.disabled).map((r) => r.source),
      }
      : null;
  const degraded = [...new Set([
    ...asStringArray(snapshot.degraded),
    ...(sourcesSummary?.degraded ?? []),
  ])];
  const voices = asRecord(source.voices);
  const matching = asRecord(source.matching);
  const queue = asRecord(matching.queue);
  const links = asRecord(matching.links);
  const quality = asRecord(matching.quality);
  const providers = source.providers;
  return {
    snapshot: {
      present: snapshot.present === true,
      version: asNullableNumber(snapshot.version),
      builtAt: asString(snapshot.builtAt),
      ageSeconds: asNullableNumber(snapshot.ageSeconds),
      titles: asNullableNumber(snapshot.titles),
      releases: asNullableNumber(snapshot.releases),
      titlesWithoutReleases: asNullableNumber(snapshot.titlesWithoutReleases),
      sources: asStringArray(snapshot.sources),
      degraded,
      stats: snapshot.stats && typeof snapshot.stats === 'object'
        ? {
          releases: asNullableNumber(asRecord(snapshot.stats).releases),
          matched: asNullableNumber(asRecord(snapshot.stats).matched),
          queued: asNullableNumber(asRecord(snapshot.stats).queued),
          unmatched: asNullableNumber(asRecord(snapshot.stats).unmatched),
          uniqueTitles: asNullableNumber(asRecord(snapshot.stats).uniqueTitles),
          missingMeta: asNullableNumber(asRecord(snapshot.stats).missingMeta),
          backlog: asNullableNumber(asRecord(snapshot.stats).backlog),
          backlogSource: asString(asRecord(snapshot.stats).backlogSource),
        }
        : null,
      byStatus: asArray<Raw>(snapshot.byStatus)
        .filter((r) => typeof r.key === 'string')
        .map((r) => ({ key: r.key as string, count: asNullableNumber(r.count) })),
      byType: asArray<Raw>(snapshot.byType)
        .filter((r) => typeof r.key === 'string')
        .map((r) => ({ key: r.key as string, count: asNullableNumber(r.count) })),
      phase: snapshot.phase && typeof snapshot.phase === 'object'
        ? {
          mode: asString(asRecord(snapshot.phase).mode) ?? '',
          checked: asNullableNumber(asRecord(snapshot.phase).checked),
          unchanged: asNullableNumber(asRecord(snapshot.phase).unchanged),
          changed: asNullableNumber(asRecord(snapshot.phase).changed),
          newLinks: asNullableNumber(asRecord(snapshot.phase).newLinks),
          queueRechecked: asNullableNumber(asRecord(snapshot.phase).queueRechecked),
          metaFetched: asNullableNumber(asRecord(snapshot.phase).metaFetched),
          descriptions: asNullableNumber(asRecord(snapshot.phase).descriptions),
          kvWrites: asNullableNumber(asRecord(snapshot.phase).kvWrites),
          subrequests: asNullableNumber(asRecord(snapshot.phase).subrequests),
          at: asString(asRecord(snapshot.phase).at),
        }
        : null,
      shards: asArray<Raw>(snapshot.shards)
        .filter((r) => typeof r.dataset === 'string')
        .map((r) => ({
          dataset: r.dataset as string,
          shards: asNullableNumber(r.shards),
          bytes: asNullableNumber(r.bytes),
          entries: asNullableNumber(r.entries),
          legacyBytes: asNullableNumber(r.legacyBytes),
          previousGeneration: r.previousGeneration === true,
        })),
    },
    sources: sourceRows,
    completeness: normalizeCompleteness(source.completeness),
    voices: {
      distinct: asNullableNumber(voices.distinct),
      releasesWithVoice: asNullableNumber(voices.releasesWithVoice),
      registry: normalizeVoiceRegistrySummary(voices.registry),
      top: asArray<CatalogAnalytics['voices']['top'][number]>(voices.top)
        .filter((v) => v && typeof v.id === 'string')
        .map((v) => ({
          id: v.id,
          name: asString(v.name) ?? v.id,
          titles: asNullableNumber(v.titles),
          releases: asNullableNumber(v.releases),
          sources: asStringArray(v.sources),
        })),
    },
    matching: {
      queue: {
        total: asNullableNumber(queue.total),
        pending: asNullableNumber(queue.pending),
        resolved: asNullableNumber(queue.resolved),
        rejected: asNullableNumber(queue.rejected),
        bySource: asArray<Raw>(queue.bySource)
          .filter((r) => typeof r.source === 'string')
          .map((r) => ({
            source: r.source as string,
            total: asNullableNumber(r.total), pending: asNullableNumber(r.pending),
            resolved: asNullableNumber(r.resolved), rejected: asNullableNumber(r.rejected),
          })),
      },
      links: {
        total: asNullableNumber(links.total),
        auto: asNullableNumber(links.auto),
        manual: asNullableNumber(links.manual),
        distinctTitles: asNullableNumber(links.distinctTitles),
        avgConfidence: asNullableNumber(links.avgConfidence),
        bySource: asArray<CatalogAnalytics['matching']['links']['bySource'][number]>(links.bySource)
          .filter((r) => r && typeof r.source === 'string')
          .map((r) => ({
            source: r.source,
            total: asNullableNumber(r.total), auto: asNullableNumber(r.auto),
            manual: asNullableNumber(r.manual), titles: asNullableNumber(r.titles),
            avgConfidence: asNullableNumber(r.avgConfidence),
            lowConfidence: asNullableNumber(r.lowConfidence),
            linkedPercent: asNullableNumber(r.linkedPercent),
          })),
      },
      quality: Object.keys(quality).length > 0 ? {
        knownReleases: asNullableNumber(quality.knownReleases),
        linkedPercent: asNullableNumber(quality.linkedPercent),
        autoPercent: asNullableNumber(quality.autoPercent),
        manualPercent: asNullableNumber(quality.manualPercent),
        lowConfidence: asNullableNumber(quality.lowConfidence),
        lowConfidencePercent: asNullableNumber(quality.lowConfidencePercent),
        confidenceBuckets: asArray<{ key: string; count: number }>(quality.confidenceBuckets)
          .filter((r) => r && typeof r.key === 'string')
          .map((r) => ({ key: r.key, count: asNullableNumber(r.count) })),
        queueResolutionPercent: asNullableNumber(quality.queueResolutionPercent),
        pendingPercent: asNullableNumber(quality.pendingPercent),
        oldestPendingAt: asString(quality.oldestPendingAt),
        pendingOlderThan7Days: asNullableNumber(quality.pendingOlderThan7Days),
        pendingOlderThan30Days: asNullableNumber(quality.pendingOlderThan30Days),
        titlesWithReleasesPercent: asNullableNumber(quality.titlesWithReleasesPercent),
      } : null,
    },
    errors: asArray<CatalogAnalytics['errors'][number]>(source.errors)
      .filter((e) => e && typeof e.source === 'string' && typeof e.message === 'string'),
    providers: {
      items: normalizeProviders(providers),
    },
    hasSnapshot,
    sourcesSummary,
  };
}

export function normalizeProviders(raw: unknown): AnalyticsProviderRow[] {
  const items = Array.isArray(raw) ? raw : asArray(asRecord(raw).items);
  return (items as AnalyticsProviderRow[])
    .filter((r) => r && typeof r.provider === 'string')
    .map((r) => ({
      provider: r.provider,
      attempts: asNullableNumber(r.attempts),
      successes: asNullableNumber(r.successes),
      failures: asNullableNumber(r.failures),
      cacheHits: asNullableNumber(r.cacheHits),
      lastSuccessAt: asString(r.lastSuccessAt),
      lastFailureAt: asString(r.lastFailureAt),
      lastCode: asString(r.lastCode),
      countingSince: asString(r.countingSince),
    }));
}

function normalizeByRole(r: Raw): Record<Role, Count> {
  const byRole = asRecord(r.byRole);
  return {
    developer: asNullableNumber(byRole.developer ?? r.developers),
    admin: asNullableNumber(byRole.admin ?? r.admins),
    moderator: asNullableNumber(byRole.moderator ?? r.moderators),
    member: asNullableNumber(byRole.member ?? r.members),
  };
}

function normalizeUsersCounts(raw: unknown): UsersCounts | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = asRecord(raw);
  const byRole = normalizeByRole(r);
  return {
    total: asNullableNumber(r.total),
    byRole,
    developers: byRole.developer,
    admins: byRole.admin,
    moderators: byRole.moderator,
    members: byRole.member,
    shikimoriLinked: asNullableNumber(r.shikimoriLinked),
  };
}

function normalizeSessionsCounts(raw: unknown): SessionsCounts | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = asRecord(raw);
  return {
    total: asNullableNumber(r.total),
    active: asNullableNumber(r.active),
    expired: asNullableNumber(r.expired),
    usersWithActiveSessions: asNullableNumber(r.usersWithActiveSessions),
    expiringWithin7Days: asNullableNumber(r.expiringWithin7Days),
  };
}

function normalizeInvitesCounts(raw: unknown): InvitesCounts | null {
  if (Array.isArray(raw)) {
    // Запасной путь: приглашения списком вместо статистики. Total и byRole
    // считаются по списку честно; статусы — по полям записей, а если запись
    // не разбирается, статусные счётчики неизвестны (null), а не нули.
    const byRole: Record<Role, number> = {
      developer: 0, admin: 0, moderator: 0, member: 0,
    };
    const statuses: Record<InviteStatus, number> = {
      active: 0, used: 0, revoked: 0, expired: 0,
    };
    let statusesKnown = true;
    for (const item of raw) {
      byRole[normalizeRole(asRecord(item).role)] += 1;
      const invite = normalizeInvite(item);
      if (invite) statuses[inviteStatus(invite)] += 1;
      else statusesKnown = false;
    }
    return {
      total: raw.length,
      active: statusesKnown ? statuses.active : null,
      used: statusesKnown ? statuses.used : null,
      revoked: statusesKnown ? statuses.revoked : null,
      expired: statusesKnown ? statuses.expired : null,
      byRole,
      developers: byRole.developer, admins: byRole.admin,
      moderators: byRole.moderator, members: byRole.member,
    };
  }
  if (!raw || typeof raw !== 'object') return null;
  const r = asRecord(raw);
  const byRole = normalizeByRole(r);
  return {
    total: asNullableNumber(r.total),
    active: asNullableNumber(r.active),
    used: asNullableNumber(r.used),
    revoked: asNullableNumber(r.revoked),
    expired: asNullableNumber(r.expired),
    byRole,
    developers: byRole.developer,
    admins: byRole.admin,
    moderators: byRole.moderator,
    members: byRole.member,
  };
}

function normalizeSocialCounts(raw: unknown): SocialCounts | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = asRecord(raw);
  const reports = r.reports && typeof r.reports === 'object' && !Array.isArray(r.reports)
    ? asRecord(r.reports)
    : null;
  return {
    reports: reports ? {
      total: asNullableNumber(reports.total),
      open: asNullableNumber(reports.open),
      resolved: asNullableNumber(reports.resolved),
      dismissed: asNullableNumber(reports.dismissed),
      targetsWithOpen: asNullableNumber(reports.targetsWithOpen),
    } : null,
    reviews: asNullableNumber(r.reviews),
    comments: asNullableNumber(r.comments),
    reviewReplies: asNullableNumber(r.reviewReplies),
    feedEvents: asNullableNumber(r.feedEvents),
    feedLikes: asNullableNumber(r.feedLikes),
  };
}

function normalizeEconomyCounts(raw: unknown): EconomyCounts | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = asRecord(raw);
  return {
    wallets: asNullableNumber(r.wallets),
    balanceTotal: asNullableNumber(r.balanceTotal),
    earnedTotal: asNullableNumber(r.earnedTotal),
    spentTotal: asNullableNumber(r.spentTotal),
    ledgerEntries: asNullableNumber(r.ledgerEntries),
    inventoryItems: asNullableNumber(r.inventoryItems),
    cards: asNullableNumber(r.cards),
    marketActive: asNullableNumber(r.marketActive),
    marketSold: asNullableNumber(r.marketSold),
    shopItemsActive: asNullableNumber(r.shopItemsActive),
    pendingEffects: asNullableNumber(r.pendingEffects),
  };
}

function normalizeProgressCounts(raw: unknown): ProgressCounts | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = asRecord(raw);
  return {
    xpTotal: asNullableNumber(r.xpTotal),
    xpEntries: asNullableNumber(r.xpEntries),
    usersWithXp: asNullableNumber(r.usersWithXp),
    achievements: asNullableNumber(r.achievements),
    usersWithAchievements: asNullableNumber(r.usersWithAchievements),
    showcaseSlots: asNullableNumber(r.showcaseSlots),
    purchasedSlotGrants: asNullableNumber(r.purchasedSlotGrants),
  };
}

function unwrap(raw: unknown, key: string): Raw {
  const root = asRecord(raw);
  const inner = asRecord(root[key]);
  return Object.keys(inner).length > 0 ? { ...root, ...inner } : root;
}

export function normalizeCloudflare(raw: unknown): AdminCloudflare | null {
  const r = asRecord(raw);
  if (typeof r.available !== 'boolean') return null;
  const summaryRaw = r.summary && typeof r.summary === 'object' ? asRecord(r.summary) : null;
  const period = asRecord(r.period);
  return {
    available: r.available,
    generatedAt: asString(r.generatedAt),
    stale: r.stale === true,
    reason: asString(r.reason),
    period: { from: asString(period.from), to: asString(period.to) },
    tokenExpiresAt: asString(r.tokenExpiresAt),
    summary: summaryRaw ? {
      workersRequests: asNullableNumber(summaryRaw.workersRequests),
      accountWorkersRequests: asNullableNumber(summaryRaw.accountWorkersRequests),
      workersErrors: asNullableNumber(summaryRaw.workersErrors),
      workersSubrequests: asNullableNumber(summaryRaw.workersSubrequests),
      workersScheduled: asNullableNumber(summaryRaw.workersScheduled),
      workersScheduledErrors: asNullableNumber(summaryRaw.workersScheduledErrors),
      kvReads: asNullableNumber(summaryRaw.kvReads),
      kvWrites: asNullableNumber(summaryRaw.kvWrites),
      kvDeletes: asNullableNumber(summaryRaw.kvDeletes),
      kvLists: asNullableNumber(summaryRaw.kvLists),
      d1RowsRead: asNullableNumber(summaryRaw.d1RowsRead),
      d1RowsWritten: asNullableNumber(summaryRaw.d1RowsWritten),
      d1ReadQueries: asNullableNumber(summaryRaw.d1ReadQueries),
      d1WriteQueries: asNullableNumber(summaryRaw.d1WriteQueries),
      pagesRequests: asNullableNumber(summaryRaw.pagesRequests),
    } : null,
    workers: asArray<Raw>(r.workers)
      .filter((w) => typeof w.name === 'string')
      .map((w) => ({
        name: w.name as string,
        requests: asNullableNumber(w.requests),
        errors: asNullableNumber(w.errors),
        subrequests: asNullableNumber(w.subrequests),
        wallTimeUs: asNullableNumber(w.wallTimeUs),
        cpuP50Us: asNullableNumber(w.cpuP50Us),
        cpuP99Us: asNullableNumber(w.cpuP99Us),
        scheduled: asNullableNumber(w.scheduled),
        scheduledErrors: asNullableNumber(w.scheduledErrors),
        modifiedAt: asString(w.modifiedAt),
        schedules: asStringArray(w.schedules),
      })),
    kv: asArray<Raw>(r.kv)
      .filter((row) => typeof row.title === 'string')
      .map((row) => ({
        title: row.title as string,
        reads: asNullableNumber(row.reads),
        writes: asNullableNumber(row.writes),
        deletes: asNullableNumber(row.deletes),
        lists: asNullableNumber(row.lists),
        storedBytes: asNullableNumber(row.storedBytes),
      })),
    d1: asArray<Raw>(r.d1)
      .filter((row) => typeof row.name === 'string')
      .map((row) => ({
        name: row.name as string,
        rowsRead: asNullableNumber(row.rowsRead),
        rowsWritten: asNullableNumber(row.rowsWritten),
        readQueries: asNullableNumber(row.readQueries),
        writeQueries: asNullableNumber(row.writeQueries),
        sizeBytes: asNullableNumber(row.sizeBytes),
        tables: asNullableNumber(row.tables),
      })),
    pages: asArray<Raw>(r.pages)
      .filter((row) => typeof row.name === 'string')
      .map((row) => ({
        name: row.name as string,
        productionBranch: asString(row.productionBranch),
        latestDeploymentAt: asString(row.latestDeploymentAt),
        latestDeploymentStatus: asString(row.latestDeploymentStatus),
      })),
    unavailableBlocks: asStringArray(r.unavailableBlocks),
    gaps: asStringArray(r.gaps),
    burnDown: (() => {
      const burn = r.burnDown && typeof r.burnDown === 'object'
        ? asRecord(r.burnDown) : null;
      if (!burn) return null;
      return {
        day: asString(burn.day),
        dayFraction: asNullableNumber(burn.dayFraction),
        quotas: asArray<Raw>(burn.quotas)
          .filter((q) => typeof q.key === 'string')
          .map((q) => ({
            key: q.key as string,
            used: asNullableNumber(q.used),
            limit: asNullableNumber(q.limit),
            percent: asNullableNumber(q.percent),
            projected: asNullableNumber(q.projected),
            projectedPercent: asNullableNumber(q.projectedPercent),
            alertLevel: q.alertLevel === 'critical' || q.alertLevel === 'warning'
              || q.alertLevel === 'watch' ? q.alertLevel : 'ok' as const,
          })),
      };
    })(),
  };
}

export function normalizeOverview(raw: unknown): AdminOverview {
  const root = unwrap(raw, 'overview');
  return {
    generatedAt: asString(root.generatedAt),
    viewerRole: root.viewerRole ? normalizeRole(root.viewerRole) : null,
    catalog: normalizeCatalog(root),
    users: normalizeUsersCounts(root.users ?? asRecord(root.people).counts ?? root.people),
    sessions: normalizeSessionsCounts(root.sessions),
    invites: normalizeInvitesCounts(root.invites),
    social: normalizeSocialCounts(root.social),
    economy: normalizeEconomyCounts(root.economy),
    progress: normalizeProgressCounts(root.progress),
    cloudflare: normalizeCloudflare(root.cloudflare),
    unavailableBlocks: asStringArray(root.unavailableBlocks),
    gaps: asStringArray(root.gaps),
  };
}

export function normalizeAdminCatalog(raw: unknown): AdminCatalog {
  const root = asRecord(raw);
  return {
    generatedAt: asString(root.generatedAt),
    viewerRole: root.viewerRole ? normalizeRole(root.viewerRole) : null,
    catalog: normalizeCatalog(root),
    unavailableBlocks: asStringArray(root.unavailableBlocks),
    gaps: asStringArray(root.gaps),
  };
}

export function normalizeSystem(raw: unknown): AdminSystem {
  const root = unwrap(raw, 'system');
  const catalog = normalizeCatalog(root);
  const providers = normalizeProviders(root.providers);
  const errors = asArray<CatalogAnalytics['errors'][number]>(root.errors)
    .filter((e) => e && typeof e.source === 'string' && typeof e.message === 'string');
  return {
    generatedAt: asString(root.generatedAt),
    viewerRole: root.viewerRole ? normalizeRole(root.viewerRole) : null,
    catalog,
    providers: providers.length > 0 ? providers : (catalog?.providers.items ?? []),
    errors: errors.length > 0 ? errors : (catalog?.errors ?? []),
    sessions: normalizeSessionsCounts(root.sessions),
    cloudflare: normalizeCloudflare(root.cloudflare),
    unavailableBlocks: asStringArray(root.unavailableBlocks),
    gaps: asStringArray(root.gaps),
  };
}

function normalizeShikimori(raw: unknown): ShikimoriAccount | null {
  if (typeof raw === 'string' && raw) return { id: '', username: raw };
  const r = asRecord(raw);
  const username = asString(r.username);
  if (!username) return null;
  return { id: asString(r.id) ?? '', username };
}

export function normalizePerson(raw: unknown): AdminPerson | null {
  const r = asRecord(raw);
  const id = asString(r.id);
  const username = asString(r.username);
  if (!id || !username) return null;
  return {
    id,
    username,
    displayName: asString(r.displayName),
    statusLine: asString(r.statusLine),
    avatarUrl: asString(r.avatarUrl),
    role: normalizeRole(r.role),
    createdAt: asString(r.createdAt),
    shikimori: normalizeShikimori(r.shikimori),
  };
}

export function normalizeInvite(raw: unknown): Invite | null {
  const r = asRecord(raw);
  const id = asString(r.id);
  if (!id) return null;
  const createdByRaw = r.createdBy;
  const createdBy = typeof createdByRaw === 'string'
    ? createdByRaw
    : createdByRaw && typeof createdByRaw === 'object'
      ? {
        id: asString(asRecord(createdByRaw).id) ?? undefined,
        username: asString(asRecord(createdByRaw).username) ?? undefined,
      }
      : null;
  return {
    id,
    // Код есть только в ответе создания; в списках backend его не отдаёт.
    code: asString(r.code),
    role: normalizeRole(r.role),
    createdAt: asString(r.createdAt),
    expiresAt: asString(r.expiresAt) ?? '',
    usedAt: asString(r.usedAt),
    revokedAt: asString(r.revokedAt),
    createdBy,
    status: asString(r.status),
  };
}

export type InviteStatus = 'active' | 'used' | 'revoked' | 'expired';

export function inviteStatus(invite: Invite, now = Date.now()): InviteStatus {
  if (invite.usedAt) return 'used';
  if (invite.revokedAt) return 'revoked';
  const expires = invite.expiresAt ? new Date(invite.expiresAt).getTime() : NaN;
  if (Number.isFinite(expires) && expires <= now) return 'expired';
  return 'active';
}

export const INVITE_STATUS_LABELS: Record<InviteStatus, string> = {
  active: 'Активно',
  used: 'Использовано',
  revoked: 'Отозвано',
  expired: 'Просрочено',
};

// --- ошибки backend админки ---

const ADMIN_ERROR_MESSAGES: Record<string, string> = {
  forbidden: 'Нет доступа к этому разделу для вашей роли.',
  bad_role: 'Недопустимая роль.',
  invite_role_forbidden: 'Ваша роль не может выпускать приглашения на эту роль. Администратор выпускает только участников.',
  self_demotion_forbidden: 'Нельзя понизить собственную роль.',
  last_developer: 'Нельзя убрать последнего разработчика AnHub.',
  already_decided: 'Запись очереди уже решена: повторное решение недоступно. Обновите список.',
  self_moderation: 'Жалобу на собственный контент закрывает другой модератор.',
  already_resolved: 'Жалоба уже закрыта. Обновите список.',
  rate_limited: 'Слишком много запросов к админке, подождите минуту.',
  unauthorized: 'Сессия закончилась. Войдите снова.',
};

/** Человеческий текст ошибки админки по коду backend. */
export function adminErrorMessage(error: unknown): string {
  if (error instanceof ApiError && ADMIN_ERROR_MESSAGES[error.code]) {
    return ADMIN_ERROR_MESSAGES[error.code];
  }
  return friendlyError(error);
}

export function normalizePeople(raw: unknown): AdminPeople {
  const root = unwrap(raw, 'people');
  const users = asArray<unknown>(root.users)
    .map(normalizePerson)
    .filter((u): u is AdminPerson => u !== null);
  const invites = root.invites === null || root.invites === undefined
    ? null
    : asArray<unknown>(root.invites)
      .map(normalizeInvite)
      .filter((i): i is Invite => i !== null);

  const rawCounts = asRecord(root.counts);
  const byRoleRaw = asRecord(root.usersByRole ?? rawCounts.byRole ?? rawCounts.roles);
  const computed: Record<Role, number> = {
    developer: 0, admin: 0, moderator: 0, member: 0,
  };
  for (const user of users) computed[user.role] += 1;
  const byRole: Record<Role, number> = {
    developer: asNullableNumber(byRoleRaw.developer ?? rawCounts.developers) ?? computed.developer,
    admin: asNullableNumber(byRoleRaw.admin ?? rawCounts.admins) ?? computed.admin,
    moderator: asNullableNumber(byRoleRaw.moderator ?? rawCounts.moderators) ?? computed.moderator,
    member: asNullableNumber(byRoleRaw.member ?? rawCounts.members) ?? computed.member,
  };
  return {
    generatedAt: asString(root.generatedAt),
    viewerRole: root.viewerRole ? normalizeRole(root.viewerRole) : null,
    users,
    invites,
    invitesTotal: asNullableNumber(root.invitesTotal),
    invitesTruncated: typeof root.invitesTruncated === 'boolean'
      ? root.invitesTruncated : null,
    unavailableBlocks: asStringArray(root.unavailableBlocks),
    counts: {
      total: asNullableNumber(rawCounts.total)
        ?? (root.usersByRole ? byRole.developer + byRole.admin + byRole.moderator + byRole.member : users.length),
      byRole,
      shikimoriLinked: asNullableNumber(root.usersShikimoriLinked ?? rawCounts.shikimoriLinked)
        ?? users.filter((u) => u.shikimori).length,
    },
    filteredTotal: asNullableNumber(root.usersTotal) ?? users.length,
    limit: asNullableNumber(root.usersLimit) ?? users.length,
    offset: asNullableNumber(root.usersOffset) ?? 0,
  };
}

export function normalizeStorage(raw: unknown): AdminStorage {
  const root = asRecord(raw);
  const kv = asRecord(root.kv);
  const kvLimits = asRecord(kv.limits);
  const d1 = asRecord(root.d1);
  const d1Rows = asRecord(d1.rows);
  const d1Limits = asRecord(d1.limits);
  const r2 = asRecord(root.r2);
  const workers = asRecord(root.workers);
  const workersLimits = asRecord(workers.limits);
  return {
    generatedAt: asString(root.generatedAt),
    kv: {
      keys: asNullableNumber(kv.keys),
      truncated: typeof kv.truncated === 'boolean' ? kv.truncated : null,
      knownBytes: asNullableNumber(kv.knownBytes),
      unknownSizeKeys: asNullableNumber(kv.unknownSizeKeys),
      groups: asArray<Raw>(kv.groups).map((g) => ({
        prefix: asString(g.prefix) ?? '—',
        keys: asNullableNumber(g.keys),
        knownBytes: asNullableNumber(g.knownBytes),
        unknownSizeKeys: asNullableNumber(g.unknownSizeKeys),
      })),
      snapshotKeys: asArray<Raw>(kv.snapshotKeys).map((k) => ({
        key: asString(k.key) ?? '—',
        bytes: asNullableNumber(k.bytes),
      })),
      limits: {
        storageBytes: asNullableNumber(kvLimits.storageBytes),
        valueBytes: asNullableNumber(kvLimits.valueBytes),
        readsPerDay: asNullableNumber(kvLimits.readsPerDay),
        writesPerDay: asNullableNumber(kvLimits.writesPerDay),
        deletesPerDay: asNullableNumber(kvLimits.deletesPerDay),
        listsPerDay: asNullableNumber(kvLimits.listsPerDay),
      },
    },
    d1: {
      sizeBytes: asNullableNumber(d1.sizeBytes),
      rows: {
        matchLinks: asNullableNumber(d1Rows.matchLinks),
        matchQueue: asNullableNumber(d1Rows.matchQueue),
        titleDescriptions: asNullableNumber(d1Rows.titleDescriptions),
        descriptionsWithText: asNullableNumber(d1Rows.descriptionsWithText),
      },
      limits: {
        databaseBytes: asNullableNumber(d1Limits.databaseBytes),
        accountBytes: asNullableNumber(d1Limits.accountBytes),
        rowsReadPerDay: asNullableNumber(d1Limits.rowsReadPerDay),
        rowsWrittenPerDay: asNullableNumber(d1Limits.rowsWrittenPerDay),
      },
    },
    r2: {
      enabled: typeof r2.enabled === 'boolean' ? r2.enabled : null,
      note: asString(r2.note),
      limits: {
        storageBytesMonth: asNullableNumber(asRecord(r2.limits).storageBytesMonth),
        classAPerMonth: asNullableNumber(asRecord(r2.limits).classAPerMonth),
        classBPerMonth: asNullableNumber(asRecord(r2.limits).classBPerMonth),
      },
    },
    workers: {
      available: typeof workers.available === 'boolean' ? workers.available : null,
      note: asString(workers.note),
      limits: {
        requestsPerDay: asNullableNumber(workersLimits.requestsPerDay),
        cpuMsPerRequest: asNullableNumber(workersLimits.cpuMsPerRequest),
      },
    },
    cloudflare: normalizeCloudflare(root.cloudflare),
    gaps: asArray<unknown>(root.gaps).filter((g): g is string => typeof g === 'string'),
  };
}

// --- здоровье для обзора ---

export interface AdminHealth {
  level: 'ok' | 'warn' | 'bad' | 'unknown';
  label: string;
  reasons: string[];
}

export function overviewHealth(data: AdminOverview): AdminHealth {
  const reasons: string[] = [];
  const catalog = data.catalog;
  if (!catalog || !catalog.hasSnapshot) {
    return { level: 'unknown', label: 'Нет данных каталога', reasons: ['Блок каталога не ответил.'] };
  }
  if (!catalog.snapshot.present) reasons.push('Снимка каталога ещё нет.');
  if (catalog.snapshot.degraded.length > 0) {
    reasons.push(`Деградировавших источников: ${catalog.snapshot.degraded.length}.`);
  }
  // Ошибок источников в overview нет (они только в system у developer),
  // поэтому причина по catalog.errors здесь была бы мёртвой.
  if (catalog.completeness?.verdict === 'enumerating') {
    const parts = [
      catalog.completeness.enumerating.length > 0
        ? `полный цикл не завершён у источников: ${catalog.completeness.enumerating.length}`
        : null,
      (catalog.completeness.metadataGap ?? 0) > 0
        ? `метаданные отстают на ${catalog.completeness.metadataGap} карточек`
        : null,
      (catalog.completeness.backlog ?? 0) > 0
        ? `backlog матчинга: ${catalog.completeness.backlog}`
        : null,
    ].filter(Boolean);
    reasons.push(`Каталог ещё догружается (${parts.join(', ') || 'идёт перечисление'}).`);
  }
  if ((catalog.matching.queue.pending ?? 0) > 0) {
    reasons.push(`В очереди матчинга ожидают: ${catalog.matching.queue.pending}.`);
  }
  const openReports = data.social?.reports?.open ?? null;
  if (openReports !== null && openReports > 0) {
    reasons.push(`Открытых жалоб: ${openReports}.`);
  }
  if (data.unavailableBlocks.length > 0) {
    reasons.push(`Не ответили блоки: ${data.unavailableBlocks.join(', ')}.`);
  }
  if (!catalog.snapshot.present) return { level: 'bad', label: 'Каталог не собран', reasons };
  if (catalog.snapshot.degraded.length > 0 || data.unavailableBlocks.length > 0
    || (openReports !== null && openReports > 0)) {
    return { level: 'warn', label: 'Есть проблемы', reasons };
  }
  if (catalog.completeness?.verdict === 'enumerating') {
    return { level: 'warn', label: 'Каталог догружается', reasons };
  }
  if ((catalog.matching.queue.pending ?? 0) > 0) {
    return { level: 'warn', label: 'Нужна проверка очереди', reasons };
  }
  return { level: 'ok', label: 'Всё спокойно', reasons: ['Снимок свежий, деградаций, очереди и открытых жалоб нет.'] };
}

// --- бейджи проблем в навигации ---

export interface AdminProblemBadge {
  count: number;
  /** Что именно считает бейдж, для aria-label и title. */
  label: string;
}

export type AdminProblemBadges = Partial<Record<AdminSectionId, AdminProblemBadge>>;

/**
 * Бейджи разделов из overview: только реальные проблемы с известным числом.
 * Нет данных (null/блок недоступен) — бейджа нет, а не ноль и не выдумка.
 */
export function overviewProblemBadges(data: AdminOverview): AdminProblemBadges {
  const badges: AdminProblemBadges = {};
  const pending = data.catalog?.matching.queue.pending ?? null;
  if (pending !== null && pending > 0) {
    badges.matching = { count: pending, label: `ожидают проверки: ${pending}` };
  }
  const degraded = data.catalog?.snapshot.degraded.length ?? 0;
  if (degraded > 0) {
    badges.catalog = { count: degraded, label: `деградировавших источников: ${degraded}` };
  }
  const openReports = data.social?.reports?.open ?? null;
  if (openReports !== null && openReports > 0) {
    badges.reports = { count: openReports, label: `открытых жалоб: ${openReports}` };
  }
  if (data.unavailableBlocks.length > 0) {
    badges.overview = {
      count: data.unavailableBlocks.length,
      label: `не ответили блоки: ${data.unavailableBlocks.join(', ')}`,
    };
  }
  return badges;
}

/** Бейдж системы из system-ответа: последние ошибки источников. */
export function systemProblemBadges(data: AdminSystem): AdminProblemBadges {
  if (data.errors.length === 0) return {};
  return {
    system: {
      count: data.errors.length,
      label: `последних ошибок источников: ${data.errors.length}`,
    },
  };
}

export interface AdminBadgeCounts {
  matchingPending: number | null;
  reportsOpen: number | null;
  catalogDegraded: number | null;
  systemErrors: number | null;
  unavailableBlocks: string[];
}

/** Счётчики бейджей в бейджи навигации; известные нули убирают бейдж. */
export function badgesFromCounts(counts: AdminBadgeCounts): {
  badges: AdminProblemBadges; known: AdminSectionId[];
} {
  const badges: AdminProblemBadges = {};
  const known: AdminSectionId[] = [];
  const put = (id: AdminSectionId, count: number | null, label: string) => {
    if (count === null) return;
    known.push(id);
    if (count > 0) badges[id] = { count, label: `${label}: ${count}` };
  };
  put('matching', counts.matchingPending, 'ожидают проверки');
  put('reports', counts.reportsOpen, 'открытых жалоб');
  put('catalog', counts.catalogDegraded, 'деградировавших источников');
  put('system', counts.systemErrors, 'последних ошибок источников');
  return { badges, known };
}

// --- запросы ---

export async function fetchAdminBadges(): Promise<AdminBadgeCounts> {
  const root = asRecord(await apiRequest<unknown>('/api/admin/badges', { auth: true }));
  return {
    matchingPending: asNullableNumber(root.matchingPending),
    reportsOpen: asNullableNumber(root.reportsOpen),
    catalogDegraded: asNullableNumber(root.catalogDegraded),
    systemErrors: asNullableNumber(root.systemErrors),
    unavailableBlocks: asStringArray(root.unavailableBlocks),
  };
}

export async function fetchAdminOverview(): Promise<AdminOverview> {
  return normalizeOverview(await apiRequest<unknown>('/api/admin/overview', { auth: true }));
}


export function normalizeVoiceRegistrySummary(raw: unknown): VoiceRegistrySummary | null {
  const r = asRecord(raw);
  if (Object.keys(r).length === 0) return null;
  return {
    studios: asNullableNumber(r.studios),
    tracks: asNullableNumber(r.tracks),
    dubTracks: asNullableNumber(r.dubTracks),
    subsTracks: asNullableNumber(r.subsTracks),
    ambiguous: asNullableNumber(r.ambiguous),
    checkedTitles: asNullableNumber(r.checkedTitles),
    titlesTotal: asNullableNumber(r.titlesTotal),
    coveragePercent: asNullableNumber(r.coveragePercent),
    degradedTitles: asNullableNumber(r.degradedTitles),
    degraded: r.degraded === true,
    lastCheckedAt: asString(r.lastCheckedAt),
    cycle: asNullableNumber(r.cycle),
    lastBatchMs: asNullableNumber(r.lastBatchMs),
    listedTitleVoices: asNullableNumber(r.listedTitleVoices),
    playableTitleVoices: asNullableNumber(r.playableTitleVoices),
    episodes: asNullableNumber(r.episodes),
    budget: (() => {
      const budget = r.budget && typeof r.budget === 'object'
        ? asRecord(r.budget) : null;
      if (!budget) return null;
      return {
        day: asString(budget.day),
        mode: budget.mode === 'paused' || budget.mode === 'slowed'
          ? budget.mode : 'normal' as const,
        rowsReadUsed: asNullableNumber(budget.rowsReadUsed),
        rowsReadLimit: asNullableNumber(budget.rowsReadLimit),
        rowsWrittenUsed: asNullableNumber(budget.rowsWrittenUsed),
        rowsWrittenLimit: asNullableNumber(budget.rowsWrittenLimit),
        titlesToday: asNullableNumber(budget.titlesToday),
        pausedUntil: asString(budget.pausedUntil),
        projectedExhaustionAt: asString(budget.projectedExhaustionAt),
        avgRowsWrittenPerTitle: asNullableNumber(budget.avgRowsWrittenPerTitle),
        avgRowsReadPerTitle: asNullableNumber(budget.avgRowsReadPerTitle),
        unchangedTitlesToday: asNullableNumber(budget.unchangedTitlesToday),
        batchCeiling: asNullableNumber(budget.batchCeiling),
      };
    })(),
  };
}

export interface AdminVoiceRegistryEntry {
  key: string;
  studio: string;
  trackType: 'dub' | 'subs';
  titles: Count;
  playableTitles: Count;
  episodes: Count;
  sources: string[];
  aliases: string[];
  externalIds: string[];
  ambiguous: boolean;
  degraded: boolean;
  lastObservedAt: string | null;
}

export interface AdminVoiceRegistry {
  generatedAt: string | null;
  summary: VoiceRegistrySummary | null;
  items: AdminVoiceRegistryEntry[];
  total: Count;
  limit: number;
  offset: number;
  page: number;
  totalPages: number;
  ambiguousItems: AdminVoiceRegistryEntry[];
  ambiguousTotal: Count;
  ambiguousLimit: number;
  ambiguousOffset: number;
}

function normalizeVoiceRegistryEntry(raw: unknown): AdminVoiceRegistryEntry | null {
  const r = asRecord(raw);
  if (typeof r.key !== 'string' || !r.key || typeof r.studio !== 'string' || !r.studio) return null;
  return {
    key: r.key,
    studio: r.studio,
    trackType: r.trackType === 'subs' ? 'subs' : 'dub',
    titles: asNullableNumber(r.titles),
    playableTitles: asNullableNumber(r.playableTitles),
    episodes: asNullableNumber(r.episodes),
    sources: asStringArray(r.sources),
    aliases: asStringArray(r.aliases),
    externalIds: asStringArray(r.externalIds),
    ambiguous: r.ambiguous === true,
    degraded: r.degraded === true,
    lastObservedAt: asString(r.lastObservedAt),
  };
}

export function normalizeVoiceRegistry(raw: unknown): AdminVoiceRegistry {
  const r = asRecord(raw);
  const limit = asNullableNumber(r.limit) ?? 50;
  const offset = asNullableNumber(r.offset) ?? 0;
  return {
    generatedAt: asString(r.generatedAt),
    summary: normalizeVoiceRegistrySummary(r.summary),
    items: asArray<unknown>(r.items)
      .map(normalizeVoiceRegistryEntry)
      .filter((e): e is AdminVoiceRegistryEntry => e !== null),
    total: asNullableNumber(r.total),
    limit, offset,
    page: asNullableNumber(r.page) ?? Math.floor(offset / Math.max(1, limit)) + 1,
    totalPages: asNullableNumber(r.totalPages) ?? 1,
    ambiguousItems: asArray<unknown>(r.ambiguousItems)
      .map(normalizeVoiceRegistryEntry)
      .filter((e): e is AdminVoiceRegistryEntry => e !== null),
    // Старый backend отдавал очередь целиком без total: честный
    // fallback — длина полученного списка, а не выдуманный ноль.
    ambiguousTotal: asNullableNumber(r.ambiguousTotal)
      ?? asArray<unknown>(r.ambiguousItems).length,
    ambiguousLimit: asNullableNumber(r.ambiguousLimit) ?? 100,
    ambiguousOffset: asNullableNumber(r.ambiguousOffset) ?? 0,
  };
}

export interface AdminVoiceRegistryQuery {
  query?: string;
  source?: string;
  trackType?: string;
  ambiguous?: boolean;
  limit?: number;
  offset?: number;
  ambiguousLimit?: number;
  ambiguousOffset?: number;
}

/** Реестр озвучек с поиском и пагинацией backend (developer/admin). */
export async function fetchVoiceRegistry(
  params: AdminVoiceRegistryQuery = {},
): Promise<AdminVoiceRegistry> {
  const search = new URLSearchParams();
  search.set('limit', String(params.limit ?? 50));
  search.set('offset', String(params.offset ?? 0));
  if (params.query?.trim()) search.set('q', params.query.trim());
  if (params.source && params.source !== 'all') search.set('source', params.source);
  if (params.trackType && params.trackType !== 'all') search.set('trackType', params.trackType);
  if (params.ambiguous) search.set('ambiguous', '1');
  search.set('ambiguousLimit', String(params.ambiguousLimit ?? 50));
  search.set('ambiguousOffset', String(params.ambiguousOffset ?? 0));
  return normalizeVoiceRegistry(await apiRequest<unknown>(
    `/api/admin/catalog/voices?${search.toString()}`, { auth: true },
  ));
}

export async function fetchAdminCatalog(): Promise<AdminCatalog> {
  return normalizeAdminCatalog(await apiRequest<unknown>('/api/admin/catalog', { auth: true }));
}

export async function fetchAdminSystem(): Promise<AdminSystem> {
  return normalizeSystem(await apiRequest<unknown>('/api/admin/system', { auth: true }));
}

export async function fetchAdminStorage(): Promise<AdminStorage> {
  return normalizeStorage(await apiRequest<unknown>('/api/admin/storage', { auth: true }));
}

export interface AdminPeopleQuery {
  limit?: number;
  offset?: number;
  query?: string;
  role?: string;
}

export async function fetchAdminPeople(params: AdminPeopleQuery = {}): Promise<AdminPeople> {
  const search = new URLSearchParams();
  search.set('limit', String(params.limit ?? 30));
  search.set('offset', String(params.offset ?? 0));
  if (params.query?.trim()) search.set('q', params.query.trim());
  if (params.role && params.role !== 'all') search.set('role', params.role);
  return normalizePeople(await apiRequest<unknown>(
    `/api/admin/people?${search.toString()}`, { auth: true },
  ));
}

/** Смена роли участника (developer). Возвращает обновлённого участника, если backend его отдал. */
export async function updatePersonRole(id: string, role: Role): Promise<AdminPerson | null> {
  const data = await apiRequest<unknown>(
    `/api/admin/people/${encodeURIComponent(id)}/role`,
    { method: 'PATCH', auth: true, body: { role } },
  );
  const root = asRecord(data);
  return normalizePerson(root.user ?? root.person ?? data);
}

/** Пересборка снимка каталога (developer). */
export async function rebuildCatalog(): Promise<{ message: string | null }> {
  const data = await apiRequest<unknown>('/api/admin/catalog/rebuild', {
    method: 'POST', auth: true,
  });
  const root = asRecord(data);
  return { message: asString(root.message) };
}

// --- скрытый каталог 18+ ---
//
// Правило скрытия (жанр «Хентай»/Hentai, возрастной рейтинг Rx) считает
// backend и отдаёт в ответе; ручной override hide/show перекрывает правило,
// null возвращает тайтл под правило. Клиент только нормализует ответ:
// отсутствующие optional-поля — null/пустой список, а не выдуманные значения.

export type HiddenCatalogFilter = 'all' | 'hidden' | 'shown' | 'rule' | 'manual';
export type HiddenCatalogOverride = 'hide' | 'show';
export type HiddenCatalogReason =
  | 'genre' | 'age_rating' | 'manual_hide' | 'manual_show' | null;

export interface HiddenCatalogItem {
  shikimoriId: number;
  titles: { ru: string | null; en: string | null; original: string | null };
  posterUrl: string | null;
  year: number | null;
  type: string | null;
  genres: string[];
  rating: number | null;
  ageRating: string | null;
  hidden: boolean;
  reason: HiddenCatalogReason;
  override: HiddenCatalogOverride | null;
}

export interface HiddenCatalogCounters {
  totalTitles: Count;
  hidden: Count;
  byGenre: Count;
  byAgeRating: Count;
  manualHide: Count;
  manualShow: Count;
}

export interface HiddenCatalogPage {
  items: HiddenCatalogItem[];
  total: number;
  page: number;
  pageSize: number;
  counters: HiddenCatalogCounters;
  rule: { genres: string[]; ageRatings: string[] };
}

export interface HiddenCatalogActionResult {
  shikimoriId: number | null;
  override: HiddenCatalogOverride | null;
  hidden: boolean | null;
  applied: 'immediate' | 'next_rebuild' | null;
}

export const HIDDEN_CATALOG_FILTERS: readonly { id: HiddenCatalogFilter; label: string }[] = [
  { id: 'all', label: 'Все тайтлы' },
  { id: 'hidden', label: 'Скрытые' },
  { id: 'shown', label: 'Показанные' },
  { id: 'rule', label: 'По правилу' },
  { id: 'manual', label: 'Вручную' },
];

function asOverride(value: unknown): HiddenCatalogOverride | null {
  return value === 'hide' || value === 'show' ? value : null;
}

function asReason(value: unknown): HiddenCatalogReason {
  return value === 'genre' || value === 'age_rating'
    || value === 'manual_hide' || value === 'manual_show'
    ? value
    : null;
}

export function normalizeHiddenCatalogItem(raw: unknown): HiddenCatalogItem | null {
  const r = asRecord(raw);
  const id = asNullableNumber(r.shikimoriId)
    ?? (typeof r.shikimoriId === 'string' && /^\d+$/.test(r.shikimoriId)
      ? Number(r.shikimoriId)
      : null);
  if (id === null) return null;
  const titles = asRecord(r.titles);
  return {
    shikimoriId: id,
    titles: {
      ru: asString(titles.ru),
      en: asString(titles.en),
      original: asString(titles.original),
    },
    posterUrl: asString(r.posterUrl),
    year: asNullableNumber(r.year),
    type: asString(r.type),
    genres: asStringArray(r.genres),
    rating: asNullableNumber(r.rating),
    ageRating: asString(r.ageRating),
    hidden: r.hidden === true,
    reason: asReason(r.reason),
    override: asOverride(r.override),
  };
}

export function normalizeHiddenCatalog(raw: unknown): HiddenCatalogPage {
  const root = asRecord(raw);
  const items = asArray<unknown>(root.items)
    .map(normalizeHiddenCatalogItem)
    .filter((item): item is HiddenCatalogItem => item !== null);
  const counters = asRecord(root.counters);
  const rule = asRecord(root.rule);
  const pageSize = asNullableNumber(root.pageSize);
  return {
    items,
    total: asNullableNumber(root.total) ?? items.length,
    page: Math.max(1, Math.floor(asNullableNumber(root.page) ?? 1)),
    pageSize: pageSize && pageSize > 0 ? Math.floor(pageSize) : Math.max(items.length, 1),
    counters: {
      totalTitles: asNullableNumber(counters.totalTitles),
      hidden: asNullableNumber(counters.hidden),
      byGenre: asNullableNumber(counters.byGenre),
      byAgeRating: asNullableNumber(counters.byAgeRating),
      manualHide: asNullableNumber(counters.manualHide),
      manualShow: asNullableNumber(counters.manualShow),
    },
    rule: {
      genres: asStringArray(rule.genres),
      ageRatings: asStringArray(rule.ageRatings),
    },
  };
}

export function normalizeHiddenCatalogAction(raw: unknown): HiddenCatalogActionResult {
  const r = asRecord(raw);
  return {
    shikimoriId: asNullableNumber(r.shikimoriId),
    override: asOverride(r.override),
    hidden: typeof r.hidden === 'boolean' ? r.hidden : null,
    applied: r.applied === 'immediate' || r.applied === 'next_rebuild'
      ? r.applied
      : null,
  };
}

/** Название тайтла для админки: русское, затем английское и оригинальное. */
export function hiddenCatalogTitle(item: HiddenCatalogItem): string {
  return item.titles.ru ?? item.titles.en ?? item.titles.original
    ?? `Shikimori ${item.shikimoriId}`;
}

export const HIDDEN_CATALOG_REASON_LABELS: Record<
  Exclude<HiddenCatalogReason, null>, string
> = {
  genre: 'Скрыто по жанру',
  age_rating: 'Скрыто по рейтингу Rx',
  manual_hide: 'Скрыто вручную',
  manual_show: 'Показано вручную вопреки правилу',
};

/** Подпись состояния строки: причина скрытия или честное «показывается». */
export function hiddenCatalogStateLabel(item: HiddenCatalogItem): string {
  if (item.reason) return HIDDEN_CATALOG_REASON_LABELS[item.reason];
  return item.hidden ? 'Скрыто' : 'Показывается';
}

export interface HiddenCatalogAction {
  override: HiddenCatalogOverride | null;
  label: string;
}

/**
 * Действия строки по состоянию: скрытому предлагаем «Показать», показанному
 * «Скрыть», а при ручном override дополнительно «Сбросить к правилу».
 * Действие, совпадающее с текущим override, не предлагаем.
 */
export function hiddenCatalogActions(item: HiddenCatalogItem): HiddenCatalogAction[] {
  const actions: HiddenCatalogAction[] = [];
  if (item.hidden && item.override !== 'show') {
    actions.push({ override: 'show', label: 'Показать' });
  }
  if (!item.hidden && item.override !== 'hide') {
    actions.push({ override: 'hide', label: 'Скрыть' });
  }
  if (item.override !== null) {
    actions.push({ override: null, label: 'Сбросить к правилу' });
  }
  return actions;
}

export interface HiddenCatalogQuery {
  q?: string;
  page?: number;
  pageSize?: number;
  filter?: HiddenCatalogFilter;
}

/** Скрытый каталог 18+ страницей backend (developer/admin). */
export async function fetchHiddenCatalog(
  params: HiddenCatalogQuery = {},
): Promise<HiddenCatalogPage> {
  const search = new URLSearchParams();
  if (params.q?.trim()) search.set('q', params.q.trim());
  search.set('page', String(Math.max(1, params.page ?? 1)));
  search.set('pageSize', String(params.pageSize ?? 20));
  search.set('filter', params.filter ?? 'hidden');
  return normalizeHiddenCatalog(await apiRequest<unknown>(
    `/api/admin/catalog/hidden?${search.toString()}`, { auth: true },
  ));
}

/** Ручной override видимости тайтла; null возвращает тайтл под правило. */
export async function setHiddenCatalogOverride(
  shikimoriId: number,
  override: HiddenCatalogOverride | null,
): Promise<HiddenCatalogActionResult> {
  const data = await apiRequest<unknown>(
    `/api/admin/catalog/hidden/${encodeURIComponent(String(shikimoriId))}`,
    { method: 'POST', auth: true, body: { override } },
  );
  return normalizeHiddenCatalogAction(data);
}
