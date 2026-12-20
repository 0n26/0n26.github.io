// Админка AnHub: роли, матрица видимости разделов и клиент gateway.
//
// Контракт backend:
//   GET    /api/admin/overview        developer, admin
//   GET    /api/admin/catalog         developer, admin
//   GET    /api/admin/system          developer
//   GET    /api/admin/people          developer, admin, moderator
//                                     (invites в ответе — только developer/admin,
//                                      moderator получает invites: null)
//   PATCH  /api/admin/people/:id/role developer, body { role }
//   GET/POST/DELETE /api/invites      developer, admin
//                                     (POST body { role? } -> { invite } с кодом;
//                                      admin — только member, developer — любую роль;
//                                      GET и people кодов не отдают — код виден
//                                      только в ответе создания; DELETE:
//                                      несуществующее — 404, использованное — 409)
//   очередь матчинга — существующие /api/admin/match-queue* (см. catalog.ts)
//   POST   /api/admin/catalog/rebuild developer (пересборка снимка каталога)
//   GET    /api/admin/storage         developer, admin (free-лимиты Cloudflare)
//
// Все admin-ответы: { generatedAt, viewerRole, unavailableBlocks, ... }.
// Overview: catalog { snapshot, voices { distinct, releasesWithVoice },
// matching, sources { total, degraded[] } } | null, users/invites —
// статистика с byRole { developer, admin, moderator, member } | null.
// Catalog: catalog (snapshot, sources без lastError, voices, matching) | null.
// System: sessions, catalog { errors, providers { items },
// sources [{ source, degraded, lastError }] }, gaps — снимка там нет.
// Клиент устойчив к optional-блокам: отсутствующие или null-блоки
// нормализуются в пустые значения, а не роняют страницу.
import {
  ApiError, apiRequest, friendlyError,
  type Invite, type Role, type ShikimoriAccount,
} from './api';
import type {
  AdminAnalytics, AnalyticsProviderRow, CatalogAnalytics, CatalogCompleteness,
} from './analytics';

export type { Role };

export const ROLES: readonly Role[] = ['developer', 'admin', 'moderator', 'member'];

export const ROLE_LABELS: Record<Role, string> = {
  developer: 'Разработчик',
  admin: 'Администратор',
  moderator: 'Модератор',
  member: 'Участник',
};

/** Неизвестная/легаси роль ('user' и мусор) безопасно считается member. */
export function normalizeRole(value: unknown): Role {
  return value === 'developer' || value === 'admin' || value === 'moderator'
    ? value
    : 'member';
}

export function roleLabel(role: unknown): string {
  return ROLE_LABELS[normalizeRole(role)];
}

// --- разделы и матрица видимости ---

export type AdminSectionId = 'overview' | 'catalog' | 'matching' | 'people' | 'reports' | 'system';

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

/** Домашний раздел админки для роли; null — админки для роли нет (member). */
export function adminHomePath(role: unknown): string | null {
  return visibleAdminSections(role)[0]?.path ?? null;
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

// --- типы ответов (нормализованные) ---

export type SessionsCounts = NonNullable<AdminAnalytics['sessions']>;

/** Статистика людей/приглашений: backend отдаёт byRole по четырём ролям. */
export interface UsersCounts {
  total: number;
  byRole: Record<Role, number>;
  developers: number;
  admins: number;
  moderators: number;
  members: number;
  shikimoriLinked: number;
}

export interface InvitesCounts {
  total: number;
  active: number;
  used: number;
  revoked: number;
  expired: number;
  byRole: Record<Role, number>;
  developers: number;
  admins: number;
  moderators: number;
  members: number;
}

/**
 * Нормализованный каталог раздела. hasSnapshot=false у system: там catalog
 * без snapshot, и «снимка нет» показывать нельзя. sourcesSummary — форма
 * overview, где sources это { total, degraded[] }, а не строки источников.
 */
export interface AdminCatalogData extends CatalogAnalytics {
  hasSnapshot: boolean;
  sourcesSummary: { total: number; degraded: string[]; disabled: string[] } | null;
}

export interface AdminOverview {
  generatedAt: string | null;
  viewerRole: Role | null;
  catalog: AdminCatalogData | null;
  users: UsersCounts | null;
  sessions: SessionsCounts | null;
  invites: InvitesCounts | null;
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
  unavailableBlocks: string[];
  gaps: string[];
}

/** Потребление free-лимитов Cloudflare изнутри воркера (GET /api/admin/storage). */
export interface AdminStorage {
  generatedAt: string | null;
  kv: {
    keys: number;
    truncated: boolean;
    knownBytes: number;
    unknownSizeKeys: number;
    groups: { prefix: string; keys: number; knownBytes: number; unknownSizeKeys: number }[];
    snapshotKeys: { key: string; bytes: number | null }[];
    limits: { storageBytes: number; valueBytes: number; readsPerDay: number; writesPerDay: number; deletesPerDay: number; listsPerDay: number };
  };
  d1: {
    sizeBytes: number | null;
    rows: { matchLinks: number; matchQueue: number; titleDescriptions: number; descriptionsWithText: number };
    limits: { databaseBytes: number; accountBytes: number; rowsReadPerDay: number; rowsWrittenPerDay: number };
  };
  r2: { enabled: boolean; note: string | null };
  workers: { available: boolean; note: string | null; limits: { requestsPerDay: number; cpuMsPerRequest: number } };
  gaps: string[];
}

export interface AdminPerson {
  id: string;
  username: string;
  avatarUrl: string | null;
  role: Role;
  createdAt: string | null;
  shikimori: ShikimoriAccount | null;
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
  /** null — приглашения роли не положены (moderator), а не «список пуст». */
  invites: Invite[] | null;
  counts: PeopleCounts;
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

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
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
    sourcesActive: asNumber(r.sourcesActive),
    sourcesFullCycleDone: asNumber(r.sourcesFullCycleDone),
    enumerating: asStringArray(r.enumerating),
    degraded: asStringArray(r.degraded),
    disabled: asStringArray(r.disabled),
    cards: asNumber(r.cards),
    releases: asNumber(r.releases),
    uniqueTitles: asNullableNumber(r.uniqueTitles),
    metadataGap: asNullableNumber(r.metadataGap),
    missingMeta: asNullableNumber(r.missingMeta),
    matched: asNullableNumber(r.matched),
    unmatched: asNullableNumber(r.unmatched),
    backlog: asNumber(r.backlog),
    queuePending: asNumber(r.queuePending),
    titlesWithoutReleases: asNumber(r.titlesWithoutReleases),
    perSource: asArray<Raw>(r.perSource)
      .filter((row) => typeof row.source === 'string')
      .map((row) => ({
        source: row.source as string,
        releases: asNumber(row.releases),
        titles: asNumber(row.titles),
        seen: asNullableNumber(row.seen),
        total: asNullableNumber(row.total),
        coveragePercent: asNullableNumber(row.coveragePercent),
        cycle: asNullableNumber(row.cycle),
        exhausted: row.exhausted === true,
        fullCycleDone: row.fullCycleDone === true,
        degraded: row.degraded === true,
        disabled: row.disabled === true,
        queuePending: asNumber(row.queuePending),
        links: asNumber(row.links),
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
      releases: asNumber(r.releases),
      titles: asNumber(r.titles),
      voices: asNumber(r.voices),
      inSnapshot: r.inSnapshot === true,
      degraded: r.degraded === true,
      disabled: r.disabled === true,
      rebuild: r.rebuild && typeof r.rebuild === 'object'
        ? {
          cursor: asNumber(r.rebuild.cursor),
          cycle: asNumber(r.rebuild.cycle),
          exhausted: r.rebuild.exhausted === true,
          seen: asNumber(r.rebuild.seen),
          total: asNullableNumber(r.rebuild.total),
          updatedAt: asString(r.rebuild.updatedAt) ?? '',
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
      total: asNumber(sourcesSummaryRaw.total),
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
      titles: asNumber(snapshot.titles),
      releases: asNumber(snapshot.releases),
      titlesWithoutReleases: asNumber(snapshot.titlesWithoutReleases),
      sources: asStringArray(snapshot.sources),
      degraded,
      stats: snapshot.stats && typeof snapshot.stats === 'object'
        ? {
          releases: asNumber(asRecord(snapshot.stats).releases),
          matched: asNumber(asRecord(snapshot.stats).matched),
          queued: asNumber(asRecord(snapshot.stats).queued),
          unmatched: asNumber(asRecord(snapshot.stats).unmatched),
          uniqueTitles: asNullableNumber(asRecord(snapshot.stats).uniqueTitles) ?? undefined,
          missingMeta: asNullableNumber(asRecord(snapshot.stats).missingMeta) ?? undefined,
          backlog: asNullableNumber(asRecord(snapshot.stats).backlog) ?? undefined,
          backlogSource: asString(asRecord(snapshot.stats).backlogSource),
        }
        : null,
      byStatus: asArray<{ key: string; count: number }>(snapshot.byStatus)
        .filter((r) => r && typeof r.key === 'string'),
      byType: asArray<{ key: string; count: number }>(snapshot.byType)
        .filter((r) => r && typeof r.key === 'string'),
    },
    sources: sourceRows,
    completeness: normalizeCompleteness(source.completeness),
    voices: {
      distinct: asNumber(voices.distinct),
      releasesWithVoice: asNumber(voices.releasesWithVoice),
      top: asArray<CatalogAnalytics['voices']['top'][number]>(voices.top)
        .filter((v) => v && typeof v.id === 'string')
        .map((v) => ({
          id: v.id,
          name: asString(v.name) ?? v.id,
          titles: asNumber(v.titles),
          releases: asNumber(v.releases),
          sources: asStringArray(v.sources),
        })),
    },
    matching: {
      queue: {
        total: asNumber(queue.total),
        pending: asNumber(queue.pending),
        resolved: asNumber(queue.resolved),
        rejected: asNumber(queue.rejected),
        bySource: asArray<CatalogAnalytics['matching']['queue']['bySource'][number]>(queue.bySource)
          .filter((r) => r && typeof r.source === 'string'),
      },
      links: {
        total: asNumber(links.total),
        auto: asNumber(links.auto),
        manual: asNumber(links.manual),
        distinctTitles: asNumber(links.distinctTitles),
        avgConfidence: asNullableNumber(links.avgConfidence),
        bySource: asArray<CatalogAnalytics['matching']['links']['bySource'][number]>(links.bySource)
          .filter((r) => r && typeof r.source === 'string')
          .map((r) => ({
            source: r.source,
            total: asNumber(r.total), auto: asNumber(r.auto),
            manual: asNumber(r.manual), titles: asNumber(r.titles),
            avgConfidence: asNullableNumber(r.avgConfidence),
            lowConfidence: asNumber(r.lowConfidence),
            linkedPercent: asNullableNumber(r.linkedPercent),
          })),
      },
      quality: Object.keys(quality).length > 0 ? {
        knownReleases: asNumber(quality.knownReleases),
        linkedPercent: asNullableNumber(quality.linkedPercent),
        autoPercent: asNullableNumber(quality.autoPercent),
        manualPercent: asNullableNumber(quality.manualPercent),
        lowConfidence: asNumber(quality.lowConfidence),
        lowConfidencePercent: asNullableNumber(quality.lowConfidencePercent),
        confidenceBuckets: asArray<{ key: string; count: number }>(quality.confidenceBuckets)
          .filter((r) => r && typeof r.key === 'string')
          .map((r) => ({ key: r.key, count: asNumber(r.count) })),
        queueResolutionPercent: asNullableNumber(quality.queueResolutionPercent),
        pendingPercent: asNullableNumber(quality.pendingPercent),
        oldestPendingAt: asString(quality.oldestPendingAt),
        pendingOlderThan7Days: asNumber(quality.pendingOlderThan7Days),
        pendingOlderThan30Days: asNumber(quality.pendingOlderThan30Days),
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
      attempts: asNumber(r.attempts),
      successes: asNumber(r.successes),
      failures: asNumber(r.failures),
      cacheHits: asNumber(r.cacheHits),
      lastSuccessAt: asString(r.lastSuccessAt),
      lastFailureAt: asString(r.lastFailureAt),
      lastCode: asString(r.lastCode),
      countingSince: asString(r.countingSince),
    }));
}

function normalizeByRole(r: Raw): Record<Role, number> {
  const byRole = asRecord(r.byRole);
  return {
    developer: asNullableNumber(byRole.developer ?? r.developers) ?? 0,
    admin: asNullableNumber(byRole.admin ?? r.admins) ?? 0,
    moderator: asNullableNumber(byRole.moderator ?? r.moderators) ?? 0,
    member: asNullableNumber(byRole.member ?? r.members) ?? 0,
  };
}

function normalizeUsersCounts(raw: unknown): UsersCounts | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = asRecord(raw);
  const byRole = normalizeByRole(r);
  return {
    total: asNumber(r.total),
    byRole,
    developers: byRole.developer,
    admins: byRole.admin,
    moderators: byRole.moderator,
    members: byRole.member,
    shikimoriLinked: asNumber(r.shikimoriLinked),
  };
}

function normalizeSessionsCounts(raw: unknown): SessionsCounts | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = asRecord(raw);
  return {
    total: asNumber(r.total),
    active: asNumber(r.active),
    expired: asNumber(r.expired),
    usersWithActiveSessions: asNumber(r.usersWithActiveSessions),
    expiringWithin7Days: asNumber(r.expiringWithin7Days),
  };
}

function normalizeInvitesCounts(raw: unknown): InvitesCounts | null {
  if (Array.isArray(raw)) {
    // Запасной путь: приглашения списком вместо статистики.
    const byRole: Record<Role, number> = {
      developer: 0, admin: 0, moderator: 0, member: 0,
    };
    for (const item of raw) byRole[normalizeRole(asRecord(item).role)] += 1;
    return {
      total: raw.length, active: raw.length, used: 0, revoked: 0, expired: 0,
      byRole,
      developers: byRole.developer, admins: byRole.admin,
      moderators: byRole.moderator, members: byRole.member,
    };
  }
  if (!raw || typeof raw !== 'object') return null;
  const r = asRecord(raw);
  const byRole = normalizeByRole(r);
  return {
    total: asNumber(r.total),
    active: asNumber(r.active),
    used: asNumber(r.used),
    revoked: asNumber(r.revoked),
    expired: asNumber(r.expired),
    byRole,
    developers: byRole.developer,
    admins: byRole.admin,
    moderators: byRole.moderator,
    members: byRole.member,
  };
}

function unwrap(raw: unknown, key: string): Raw {
  const root = asRecord(raw);
  const inner = asRecord(root[key]);
  return Object.keys(inner).length > 0 ? { ...root, ...inner } : root;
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
  const byRoleRaw = asRecord(rawCounts.byRole ?? rawCounts.roles);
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
    counts: {
      total: asNullableNumber(rawCounts.total) ?? users.length,
      byRole,
      shikimoriLinked: asNullableNumber(rawCounts.shikimoriLinked)
        ?? users.filter((u) => u.shikimori).length,
    },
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
      keys: asNumber(kv.keys),
      truncated: kv.truncated === true,
      knownBytes: asNumber(kv.knownBytes),
      unknownSizeKeys: asNumber(kv.unknownSizeKeys),
      groups: asArray<Raw>(kv.groups).map((g) => ({
        prefix: asString(g.prefix) ?? '—',
        keys: asNumber(g.keys),
        knownBytes: asNumber(g.knownBytes),
        unknownSizeKeys: asNumber(g.unknownSizeKeys),
      })),
      snapshotKeys: asArray<Raw>(kv.snapshotKeys).map((k) => ({
        key: asString(k.key) ?? '—',
        bytes: asNullableNumber(k.bytes),
      })),
      limits: {
        storageBytes: asNumber(kvLimits.storageBytes),
        valueBytes: asNumber(kvLimits.valueBytes),
        readsPerDay: asNumber(kvLimits.readsPerDay),
        writesPerDay: asNumber(kvLimits.writesPerDay),
        deletesPerDay: asNumber(kvLimits.deletesPerDay),
        listsPerDay: asNumber(kvLimits.listsPerDay),
      },
    },
    d1: {
      sizeBytes: asNullableNumber(d1.sizeBytes),
      rows: {
        matchLinks: asNumber(d1Rows.matchLinks),
        matchQueue: asNumber(d1Rows.matchQueue),
        titleDescriptions: asNumber(d1Rows.titleDescriptions),
        descriptionsWithText: asNumber(d1Rows.descriptionsWithText),
      },
      limits: {
        databaseBytes: asNumber(d1Limits.databaseBytes),
        accountBytes: asNumber(d1Limits.accountBytes),
        rowsReadPerDay: asNumber(d1Limits.rowsReadPerDay),
        rowsWrittenPerDay: asNumber(d1Limits.rowsWrittenPerDay),
      },
    },
    r2: { enabled: r2.enabled === true, note: asString(r2.note) },
    workers: {
      available: workers.available === true,
      note: asString(workers.note),
      limits: {
        requestsPerDay: asNumber(workersLimits.requestsPerDay),
        cpuMsPerRequest: asNumber(workersLimits.cpuMsPerRequest),
      },
    },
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
  if (catalog.errors.length > 0) reasons.push(`Ошибок источников: ${catalog.errors.length}.`);
  if (catalog.completeness?.verdict === 'enumerating') {
    const parts = [
      catalog.completeness.enumerating.length > 0
        ? `полный цикл не завершён у источников: ${catalog.completeness.enumerating.length}`
        : null,
      (catalog.completeness.metadataGap ?? 0) > 0
        ? `метаданные отстают на ${catalog.completeness.metadataGap} карточек`
        : null,
      catalog.completeness.backlog > 0
        ? `backlog матчинга: ${catalog.completeness.backlog}`
        : null,
    ].filter(Boolean);
    reasons.push(`Каталог ещё догружается (${parts.join(', ') || 'идёт перечисление'}).`);
  }
  if (catalog.matching.queue.pending > 0) {
    reasons.push(`В очереди матчинга ожидают: ${catalog.matching.queue.pending}.`);
  }
  if (data.unavailableBlocks.length > 0) {
    reasons.push(`Не ответили блоки: ${data.unavailableBlocks.join(', ')}.`);
  }
  if (!catalog.snapshot.present) return { level: 'bad', label: 'Каталог не собран', reasons };
  if (catalog.snapshot.degraded.length > 0 || catalog.errors.length > 0
    || data.unavailableBlocks.length > 0) {
    return { level: 'warn', label: 'Есть проблемы', reasons };
  }
  if (catalog.completeness?.verdict === 'enumerating') {
    return { level: 'warn', label: 'Каталог догружается', reasons };
  }
  if (catalog.matching.queue.pending > 0) {
    return { level: 'warn', label: 'Нужна проверка очереди', reasons };
  }
  return { level: 'ok', label: 'Всё спокойно', reasons: ['Снимок свежий, деградаций и очереди нет.'] };
}

// --- запросы ---

export async function fetchAdminOverview(): Promise<AdminOverview> {
  return normalizeOverview(await apiRequest<unknown>('/api/admin/overview', { auth: true }));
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

export async function fetchAdminPeople(): Promise<AdminPeople> {
  return normalizePeople(await apiRequest<unknown>('/api/admin/people', { auth: true }));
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
