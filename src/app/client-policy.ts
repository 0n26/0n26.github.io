// Политика версий PWA на клиенте (ADR 0024, этап 3): нормализация ответа
// gateway, локальная оценка предыдущей генерации, policy-check, агрегатные
// отчёты ошибок обновления и клиент админского раздела версий.
// Модуль ленивый (менеджер обновлений и админка), в главный чанк не входит.
import { apiRequest, gatewayUrl } from './api';
import { STORAGE_KEYS } from './schemas';
import {
  clientIdentity, clientIdentityHeaders, clientMirror, compareSemver, isSemver,
  normalizeClientIdentity, normalizeSchemas,
  type ClientChannel, type ClientIdentity, type ClientMirror, type ClientSchemas,
} from './client-identity';

export type { ClientChannel, ClientIdentity, ClientMirror, ClientSchemas };
export type ClientPolicyCriticality = 'security' | 'api';
export type ClientPolicyReason =
  | 'compatible' | 'below_minimum_version' | 'api_contract_too_old'
  | 'banned_build' | 'identity_required';
export type ClientUpdateEventType =
  | 'staging_failed' | 'activation_failed' | 'rollback' | 'repair_failed';
export type ClientUpdateErrorCode =
  | 'network' | 'integrity' | 'storage' | 'manifest' | 'boot' | 'unknown';

export interface BannedClientBuild {
  buildId: string;
  criticality: ClientPolicyCriticality;
  message: string | null;
  createdAt: string | null;
  createdBy: string | null;
}

export interface ClientPolicy {
  channel: ClientChannel;
  latestVersion: string | null;
  latestBuildId: string | null;
  minimumVersion: string | null;
  minimumApiContract: number;
  criticality: ClientPolicyCriticality | null;
  message: string | null;
  bannedBuilds: BannedClientBuild[];
  revision: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface ClientPolicyDecision {
  compatible: boolean;
  forceUpdate: boolean;
  reason: ClientPolicyReason;
  criticality: ClientPolicyCriticality | null;
  message: string | null;
  updateAvailable: boolean;
}

export interface ClientPolicyCheck {
  generatedAt: string | null;
  mirror: ClientMirror;
  identity: ClientIdentity | null;
  policy: ClientPolicy;
  decision: ClientPolicyDecision;
  schemas: ClientSchemas | null;
}

function recordOf(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : null;
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

function nullableSemver(value: unknown): string | null {
  return isSemver(value) ? value : null;
}

function criticalityOf(value: unknown): ClientPolicyCriticality | null {
  return value === 'security' || value === 'api' ? value : null;
}

export function normalizeClientPolicy(raw: unknown): ClientPolicy | null {
  const value = recordOf(raw);
  if (!value || (value.channel !== 'stable' && value.channel !== 'beta')) return null;
  if (typeof value.minimumApiContract !== 'number'
    || !Number.isInteger(value.minimumApiContract) || value.minimumApiContract < 0) return null;
  if (typeof value.revision !== 'number' || !Number.isInteger(value.revision)
    || value.revision < 0) return null;
  const bannedBuilds: BannedClientBuild[] = [];
  if (Array.isArray(value.bannedBuilds)) {
    for (const item of value.bannedBuilds) {
      const banned = recordOf(item);
      const criticality = criticalityOf(banned?.criticality);
      if (!banned || typeof banned.buildId !== 'string' || !banned.buildId || !criticality) {
        continue;
      }
      bannedBuilds.push({
        buildId: banned.buildId,
        criticality,
        message: nullableString(banned.message),
        createdAt: nullableString(banned.createdAt),
        createdBy: nullableString(banned.createdBy),
      });
    }
  }
  return {
    channel: value.channel,
    latestVersion: nullableSemver(value.latestVersion),
    latestBuildId: nullableString(value.latestBuildId),
    minimumVersion: nullableSemver(value.minimumVersion),
    minimumApiContract: value.minimumApiContract,
    criticality: criticalityOf(value.criticality),
    message: nullableString(value.message),
    bannedBuilds,
    revision: value.revision,
    updatedAt: nullableString(value.updatedAt),
    updatedBy: nullableString(value.updatedBy),
  };
}

const REASONS: readonly ClientPolicyReason[] = [
  'compatible', 'below_minimum_version', 'api_contract_too_old',
  'banned_build', 'identity_required',
];

export function normalizePolicyDecision(raw: unknown): ClientPolicyDecision | null {
  const value = recordOf(raw);
  if (!value || !REASONS.includes(value.reason as ClientPolicyReason)) return null;
  return {
    compatible: value.compatible === true,
    forceUpdate: value.forceUpdate === true,
    reason: value.reason as ClientPolicyReason,
    criticality: criticalityOf(value.criticality),
    message: nullableString(value.message),
    updateAvailable: value.updateAvailable === true,
  };
}

/** Ответ policy-check и вложенный clientPolicy из 426 — одна форма. */
export function normalizePolicyCheck(raw: unknown): ClientPolicyCheck | null {
  const value = recordOf(raw);
  if (!value) return null;
  const policy = normalizeClientPolicy(value.policy);
  const decision = normalizePolicyDecision(value.decision);
  if (!policy || !decision) return null;
  const mirror = value.mirror === 'pages' || value.mirror === 'github'
    || value.mirror === 'beta' || value.mirror === 'unknown'
    ? value.mirror
    : clientMirror();
  return {
    generatedAt: nullableString(value.generatedAt),
    mirror,
    identity: normalizeClientIdentity(value.identity),
    policy,
    decision,
    schemas: normalizeSchemas(value.schemas),
  };
}

/**
 * Локальная оценка идентичности против policy — та же семантика, что на
 * backend: обычный релиз не force, force только минимум/контракт/бан.
 * Нужна для предыдущей генерации при запрещённом текущем build.
 */
export function evaluateClientPolicy(
  policy: ClientPolicy,
  identity: ClientIdentity | null,
): ClientPolicyDecision {
  const updateAvailable = Boolean(
    identity && policy.latestVersion
    && compareSemver(policy.latestVersion, identity.version) > 0,
  );
  if (!identity) {
    const force = policy.minimumVersion !== null || policy.minimumApiContract > 1;
    return {
      compatible: !force,
      forceUpdate: force,
      reason: force ? 'identity_required' : 'compatible',
      criticality: force ? policy.criticality : null,
      message: force ? policy.message : null,
      updateAvailable: false,
    };
  }
  const banned = policy.bannedBuilds.find((item) => item.buildId === identity.buildId);
  if (banned) {
    return {
      compatible: false,
      forceUpdate: true,
      reason: 'banned_build',
      criticality: banned.criticality,
      message: banned.message ?? policy.message,
      updateAvailable: true,
    };
  }
  if (policy.minimumVersion
    && compareSemver(identity.version, policy.minimumVersion) < 0) {
    return {
      compatible: false,
      forceUpdate: true,
      reason: 'below_minimum_version',
      criticality: policy.criticality,
      message: policy.message,
      updateAvailable: true,
    };
  }
  if (identity.apiContract < policy.minimumApiContract) {
    return {
      compatible: false,
      forceUpdate: true,
      reason: 'api_contract_too_old',
      criticality: policy.criticality,
      message: policy.message,
      updateAvailable: true,
    };
  }
  return {
    compatible: true,
    forceUpdate: false,
    reason: 'compatible',
    criticality: null,
    message: null,
    updateAvailable,
  };
}

/** Предыдущая генерация годится для rollback, только если сама совместима. */
export function previousIsCompatible(
  policy: ClientPolicy,
  previous: ClientIdentity | null,
): boolean {
  return Boolean(previous && previous.channel === policy.channel
    && evaluateClientPolicy(policy, previous).compatible);
}

export function policyReasonLabel(reason: ClientPolicyReason): string {
  switch (reason) {
    case 'below_minimum_version': return 'Версия ниже минимальной поддерживаемой';
    case 'api_contract_too_old': return 'Версия больше не совместима с сервером';
    case 'banned_build': return 'Эта сборка отключена';
    case 'identity_required': return 'Версию приложения не удалось определить';
    default: return 'Версия совместима';
  }
}

export function criticalityLabel(criticality: ClientPolicyCriticality | null): string {
  if (criticality === 'security') return 'безопасность';
  if (criticality === 'api') return 'совместимость с сервером';
  return 'не задана';
}

const OBSERVATION_KEY = STORAGE_KEYS.policyObservation;

/**
 * Наблюдение для распределения версий — не чаще раза в сутки на
 * идентичность+зеркало, чтобы агрегат приближался к активным клиентам,
 * а не к числу открытий вкладок. Личных идентификаторов нет.
 */
export function shouldRecordObservation(
  identity: ClientIdentity,
  mirror: ClientMirror,
  now = new Date(),
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeLocalStorage(),
): boolean {
  const stamp = `${now.toISOString().slice(0, 10)}:${mirror}:${identity.channel}:`
    + `${identity.version}:${identity.buildId}`;
  try {
    if (storage?.getItem(OBSERVATION_KEY) === stamp) return false;
    storage?.setItem(OBSERVATION_KEY, stamp);
  } catch {
    /* без storage наблюдение просто отправится */
  }
  return true;
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function safeSessionStorage(): Storage | null {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

/** Policy-check без сессии: force нужен и до входа. */
export async function fetchClientPolicy(
  record?: boolean,
): Promise<ClientPolicyCheck | null> {
  const identity = clientIdentity();
  const shouldRecord = record ?? shouldRecordObservation(identity, clientMirror());
  try {
    const response = await fetch(`${gatewayUrl()}/api/client/policy/check`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        ...clientIdentityHeaders(identity),
      },
      body: JSON.stringify({ record: shouldRecord }),
    });
    if (!response.ok) return null;
    return normalizePolicyCheck(await response.json().catch(() => null));
  } catch {
    return null;
  }
}

/** Классификация ошибки SW только в enum-код: текст/стек не отправляются. */
export function updateErrorCode(message: string | null | undefined): ClientUpdateErrorCode {
  const text = (message ?? '').toLowerCase();
  if (/manifest|манифест/.test(text)) return 'manifest';
  if (/sha|hash|хэш|целост|размер/.test(text)) return 'integrity';
  if (/quota|storage|cache|кэш|хранилищ|места/.test(text)) return 'storage';
  if (/boot|запуск|не запустил/.test(text)) return 'boot';
  if (/network|fetch|сеть|offline|офлайн|load failed/.test(text)) return 'network';
  return 'unknown';
}

const REPORTED_KEY = STORAGE_KEYS.updateEvents;

/**
 * Агрегированный отчёт ошибки обновления: только enum-тип и enum-код плюс
 * идентичность сборки в заголовках. Dedup в пределах вкладки и суток,
 * сбой отправки UI не ломает.
 */
export async function reportUpdateEvent(
  eventType: ClientUpdateEventType,
  errorCode: ClientUpdateErrorCode,
  buildId = clientIdentity().buildId,
): Promise<void> {
  const stamp = `${new Date().toISOString().slice(0, 10)}:${eventType}:${errorCode}:${buildId}`;
  try {
    const storage = safeSessionStorage();
    const reported = new Set((storage?.getItem(REPORTED_KEY) ?? '').split('\n').filter(Boolean));
    if (reported.has(stamp)) return;
    reported.add(stamp);
    storage?.setItem(REPORTED_KEY, [...reported].slice(-20).join('\n'));
  } catch {
    /* dedup best-effort */
  }
  try {
    await fetch(`${gatewayUrl()}/api/client/update-events`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        ...clientIdentityHeaders(),
        // Агрегат должен относиться к упавшей сборке, а не к той, что
        // сейчас активна после rollback.
        'x-anhub-client-build': buildId,
      },
      body: JSON.stringify({ eventType, errorCode }),
      keepalive: true,
    });
  } catch {
    /* агрегат не важнее работы приложения */
  }
}

// --- админский раздел версий (developer/admin, backend проверяет повторно) ---

export interface ClientVersionAggregate {
  channel: ClientChannel;
  mirror: ClientMirror;
  version: string;
  buildId: string;
  apiContract: number;
  schemas: string;
  count: number;
  lastSeenAt: string | null;
}

export interface ClientUpdateEventAggregate {
  channel: ClientChannel;
  mirror: ClientMirror;
  version: string;
  buildId: string;
  eventType: string;
  errorCode: string;
  count: number;
  lastSeenAt: string | null;
}

export interface ClientMirrorState {
  mirror: ClientMirror;
  channel: ClientChannel;
  latestObservedVersion: string | null;
  latestObservedBuildId: string | null;
  observations: number;
  lastSeenAt: string | null;
}

export interface ClientPolicyAuditEntry {
  id: string;
  channel: ClientChannel;
  actorId: string;
  actorRole: string;
  action: string;
  createdAt: string | null;
}

export interface AdminBackendInfo {
  sha: string | null;
  apiContract: number | null;
  supportedApiContracts: number[];
  window: {
    production: string | null;
    previous: string | null;
    beta: string | null;
  };
}

export interface AdminClientVersions {
  generatedAt: string | null;
  /** Старый backend без блока: все поля честно null/пустые. */
  backend: AdminBackendInfo;
  policies: ClientPolicy[];
  distribution: ClientVersionAggregate[];
  updateEvents: ClientUpdateEventAggregate[];
  mirrors: ClientMirrorState[];
  audit: ClientPolicyAuditEntry[];
  retentionDays: number | null;
  gaps: string[];
}

function channelOf(value: unknown): ClientChannel | null {
  return value === 'stable' || value === 'beta' ? value : null;
}

function mirrorOf(value: unknown): ClientMirror | null {
  return value === 'pages' || value === 'github' || value === 'beta' || value === 'unknown'
    ? value
    : null;
}

function countOf(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

/** Честная нормализация: битые строки пропускаются, пустое не выдумывается. */
export function normalizeAdminClientVersions(raw: unknown): AdminClientVersions {
  const value = recordOf(raw) ?? {};
  const policies = (Array.isArray(value.policies) ? value.policies : [])
    .map(normalizeClientPolicy)
    .filter((policy): policy is ClientPolicy => policy !== null);
  const distribution: ClientVersionAggregate[] = [];
  for (const item of Array.isArray(value.distribution) ? value.distribution : []) {
    const row = recordOf(item);
    const channel = channelOf(row?.channel);
    const mirror = mirrorOf(row?.mirror);
    if (!row || !channel || !mirror || !isSemver(row.version)
      || typeof row.buildId !== 'string' || !row.buildId) continue;
    distribution.push({
      channel,
      mirror,
      version: row.version,
      buildId: row.buildId,
      apiContract: typeof row.apiContract === 'number' ? row.apiContract : 0,
      schemas: typeof row.schemas === 'string' ? row.schemas : '',
      count: countOf(row.count),
      lastSeenAt: nullableString(row.lastSeenAt),
    });
  }
  const updateEvents: ClientUpdateEventAggregate[] = [];
  for (const item of Array.isArray(value.updateEvents) ? value.updateEvents : []) {
    const row = recordOf(item);
    const channel = channelOf(row?.channel);
    const mirror = mirrorOf(row?.mirror);
    if (!row || !channel || !mirror || !isSemver(row.version)
      || typeof row.buildId !== 'string' || !row.buildId
      || typeof row.eventType !== 'string' || typeof row.errorCode !== 'string') continue;
    updateEvents.push({
      channel,
      mirror,
      version: row.version,
      buildId: row.buildId,
      eventType: row.eventType,
      errorCode: row.errorCode,
      count: countOf(row.count),
      lastSeenAt: nullableString(row.lastSeenAt),
    });
  }
  const mirrors: ClientMirrorState[] = [];
  for (const item of Array.isArray(value.mirrors) ? value.mirrors : []) {
    const row = recordOf(item);
    const mirror = mirrorOf(row?.mirror);
    const channel = channelOf(row?.channel);
    if (!row || !mirror || !channel) continue;
    mirrors.push({
      mirror,
      channel,
      latestObservedVersion: nullableSemver(row.latestObservedVersion),
      latestObservedBuildId: nullableString(row.latestObservedBuildId),
      observations: countOf(row.observations),
      lastSeenAt: nullableString(row.lastSeenAt),
    });
  }
  const audit: ClientPolicyAuditEntry[] = [];
  for (const item of Array.isArray(value.audit) ? value.audit : []) {
    const row = recordOf(item);
    const channel = channelOf(row?.channel);
    if (!row || !channel) continue;
    audit.push({
      id: typeof row.id === 'string' ? row.id : '',
      channel,
      actorId: typeof row.actorId === 'string' ? row.actorId : '',
      actorRole: typeof row.actorRole === 'string' ? row.actorRole : '',
      action: typeof row.action === 'string' ? row.action : '',
      createdAt: nullableString(row.createdAt),
    });
  }
  const backendRaw = recordOf(value.backend) ?? {};
  const windowRaw = recordOf(backendRaw.window) ?? {};
  const backend: AdminBackendInfo = {
    sha: typeof backendRaw.sha === 'string'
      && /^[0-9a-f]{7,64}$/i.test(backendRaw.sha)
      ? backendRaw.sha
      : null,
    apiContract: typeof backendRaw.apiContract === 'number'
      && Number.isInteger(backendRaw.apiContract)
      ? backendRaw.apiContract
      : null,
    supportedApiContracts: (Array.isArray(backendRaw.supportedApiContracts)
      ? backendRaw.supportedApiContracts
      : [])
      .filter((item): item is number =>
        typeof item === 'number' && Number.isInteger(item) && item >= 0),
    window: {
      production: nullableSemver(windowRaw.production),
      previous: nullableSemver(windowRaw.previous),
      beta: nullableSemver(windowRaw.beta),
    },
  };
  return {
    generatedAt: nullableString(value.generatedAt),
    backend,
    policies,
    distribution,
    updateEvents,
    mirrors,
    audit,
    retentionDays: typeof value.retentionDays === 'number' ? value.retentionDays : null,
    gaps: (Array.isArray(value.gaps) ? value.gaps : [])
      .filter((gap): gap is string => typeof gap === 'string' && Boolean(gap)),
  };
}

export async function fetchAdminClientVersions(): Promise<AdminClientVersions> {
  const data = await apiRequest<unknown>('/api/admin/client-versions', { auth: true });
  return normalizeAdminClientVersions(data);
}

export interface ClientPolicyUpdate {
  channel: ClientChannel;
  latestVersion: string | null;
  latestBuildId: string | null;
  minimumVersion: string | null;
  minimumApiContract: number;
  criticality: ClientPolicyCriticality | null;
  message: string | null;
  bannedBuilds: { buildId: string; criticality: ClientPolicyCriticality; message: string | null }[];
  expectedRevision: number;
}

/** Клиентская валидация формы — та же, что backend; backend решает окончательно. */
export function validatePolicyUpdate(update: ClientPolicyUpdate): string | null {
  if (update.latestVersion && !isSemver(update.latestVersion)) {
    return 'Актуальная версия должна быть вида 2.25.0.';
  }
  if (update.minimumVersion && !isSemver(update.minimumVersion)) {
    return 'Минимальная версия должна быть вида 2.25.0.';
  }
  if (!Number.isInteger(update.minimumApiContract) || update.minimumApiContract < 0) {
    return 'Минимальный контракт API — целое число не меньше 0.';
  }
  const force = update.minimumVersion !== null || update.minimumApiContract > 1;
  if (force && !update.criticality) {
    return 'Для обязательного обновления выберите причину: безопасность или совместимость.';
  }
  if (update.minimumVersion && update.latestVersion
    && compareSemver(update.minimumVersion, update.latestVersion) > 0) {
    return 'Минимальная версия не может быть выше актуальной.';
  }
  const banned = new Set<string>();
  for (const item of update.bannedBuilds) {
    if (!item.buildId.trim()) return 'У запрещённой сборки не указан buildId.';
    if (banned.has(item.buildId)) return `Сборка ${item.buildId} запрещена дважды.`;
    banned.add(item.buildId);
  }
  if (update.latestBuildId && banned.has(update.latestBuildId)) {
    return 'Актуальная сборка не может одновременно быть запрещённой.';
  }
  return null;
}

export async function saveClientPolicy(
  update: ClientPolicyUpdate,
): Promise<ClientPolicy | null> {
  const data = await apiRequest<{ policy?: unknown }>('/api/admin/client-policy', {
    method: 'PUT',
    auth: true,
    body: update,
  });
  return normalizeClientPolicy(data?.policy);
}
