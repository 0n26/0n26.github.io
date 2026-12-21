// Идентичность активной сборки PWA (ADR 0024, этап 3). Значения встраивает
// release-manifest plugin в index.html именно этой генерации: network
// manifest при pending-обновлении может описывать уже новую сборку, а
// активная вкладка обязана заявлять себя, а не будущую версию.
// Модуль лёгкий: его импортирует api.ts главного чанка.
import { API_CONTRACT, SCHEMA_VERSIONS } from './schemas';
import { APP_VERSION } from './version';

export type ClientChannel = 'stable' | 'beta';
export type ClientMirror = 'pages' | 'github' | 'beta' | 'unknown';
export type ClientSchemaKey = keyof typeof SCHEMA_VERSIONS;
export type ClientSchemas = Record<ClientSchemaKey, number>;

export interface ClientIdentity {
  version: string;
  buildId: string;
  channel: ClientChannel;
  apiContract: number;
  schemas: ClientSchemas;
}

export const CLIENT_POLICY_EVENT = 'anhub:client-policy';

const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const BUILD_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export const CLIENT_SCHEMA_KEYS = Object.keys(SCHEMA_VERSIONS) as ClientSchemaKey[];

export function isSemver(value: unknown): value is string {
  return typeof value === 'string' && SEMVER_RE.test(value);
}

export function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

/**
 * Схемы forward-compatible: идентичность предыдущей генерации может не
 * знать ключей, добавленных позже (отсутствующие — честный 0), а более
 * новая может нести лишние (игнорируются). Иначе rollback запрещённой
 * сборки терялся бы на нормализации. Битое значение известного ключа
 * по-прежнему отклоняет идентичность целиком.
 */
export function normalizeSchemas(raw: unknown): ClientSchemas | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const out = {} as ClientSchemas;
  for (const key of CLIENT_SCHEMA_KEYS) {
    const value = record[key];
    if (value === undefined) {
      out[key] = 0;
      continue;
    }
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 1000) {
      return null;
    }
    out[key] = value;
  }
  return out;
}

export function formatClientSchemas(schemas: ClientSchemas): string {
  return CLIENT_SCHEMA_KEYS.map((key) => `${key}=${schemas[key]}`).join(',');
}

/** Строгая нормализация идентичности из meta/manifest/backend-ответа. */
export function normalizeClientIdentity(raw: unknown): ClientIdentity | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const schemas = normalizeSchemas(value.schemas);
  if (!isSemver(value.version)
    || typeof value.buildId !== 'string' || !BUILD_ID_RE.test(value.buildId)
    || (value.channel !== 'stable' && value.channel !== 'beta')
    || typeof value.apiContract !== 'number' || !Number.isInteger(value.apiContract)
    || value.apiContract < 0 || value.apiContract > 1000
    || !schemas) return null;
  return {
    version: value.version,
    buildId: value.buildId,
    channel: value.channel,
    apiContract: value.apiContract,
    schemas,
  };
}

export function parseClientIdentityMeta(raw: string | null | undefined): ClientIdentity | null {
  if (!raw) return null;
  try {
    return normalizeClientIdentity(JSON.parse(raw));
  } catch {
    return null;
  }
}

function fallbackIdentity(): ClientIdentity {
  const host = typeof location !== 'undefined' ? location.hostname : '';
  return {
    version: APP_VERSION,
    buildId: 'dev',
    channel: host === 'beta.0n26.pages.dev' ? 'beta' : 'stable',
    apiContract: API_CONTRACT,
    schemas: { ...SCHEMA_VERSIONS },
  };
}

let cachedIdentity: ClientIdentity | null = null;

/** Идентичность активной генерации; dev/тесты получают честный fallback. */
export function clientIdentity(): ClientIdentity {
  if (cachedIdentity) return cachedIdentity;
  let parsed: ClientIdentity | null = null;
  try {
    parsed = parseClientIdentityMeta(
      document.querySelector<HTMLMetaElement>('meta[name="anhub-client-identity"]')?.content,
    );
  } catch {
    parsed = null;
  }
  cachedIdentity = parsed ?? fallbackIdentity();
  return cachedIdentity;
}

/** Только для тестов: сбросить кэш после подмены meta. */
export function resetClientIdentityForTests(): void {
  cachedIdentity = null;
}

/**
 * Заголовки идентичности для gateway. Authorization сюда не входит и не
 * загрязняется; зеркало клиент не заявляет — backend выводит его из Origin.
 */
export function clientIdentityHeaders(
  identity: ClientIdentity = clientIdentity(),
): Record<string, string> {
  return {
    'x-anhub-client-version': identity.version,
    'x-anhub-client-build': identity.buildId,
    'x-anhub-client-channel': identity.channel,
    'x-anhub-client-api-contract': String(identity.apiContract),
    'x-anhub-client-schemas': formatClientSchemas(identity.schemas),
  };
}

export function clientMirror(hostname = typeof location !== 'undefined' ? location.hostname : ''): ClientMirror {
  if (hostname === '0n26.pages.dev') return 'pages';
  if (hostname === '0n26.github.io') return 'github';
  if (hostname === 'beta.0n26.pages.dev') return 'beta';
  return 'unknown';
}
