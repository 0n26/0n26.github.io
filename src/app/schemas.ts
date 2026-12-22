// Центральный реестр локальных схем и ключей хранилищ (ADR 0024).
// Release manifest публикует версии схем, идентичность сборки шлёт их
// backend policy, а модули хранилищ берут ключи отсюда, а не изобретают
// свои строки. Миграции forward-compatible: новая версия читает данные
// предыдущей, старая игнорирует новые поля и не затирает их при записи
// (downgrade после rollback данные не теряет).
export const API_CONTRACT = 1;

export const SCHEMA_VERSIONS = {
  catalog: 2, // IndexedDB anhub-catalog (catalog-cache.ts)
  settings: 1, // localStorage anhub.settings
  positions: 1, // localStorage anhub.watch.*
  theme: 1, // localStorage anhub-theme
  session: 1, // localStorage anhub.session
  pointer: 1, // Cache Storage anhub-pwa-meta-v1, указатель поколений
  install: 1, // localStorage anhub.installDismissed
  aniskip: 1, // localStorage anhub.aniskip.v1
  adminBadges: 1, // sessionStorage anhub.admin-badges
  returnTo: 1, // localStorage anhub.shikimoriReturnTo
  policyObservation: 1, // localStorage anhub.pwa.policyObservation
  updateEvents: 1, // sessionStorage anhub.pwa.updateEventReported
  tabLock: 1, // localStorage anhub.pwa.lock (fallback multi-tab)
  updatePrompt: 1, // anhub.pwa.dismissed/forceDismissed/lastCheckAt
  communityDrafts: 1, // sessionStorage anhub.communityDraft.* (черновики обсуждения)
} as const;

export type SchemaKey = keyof typeof SCHEMA_VERSIONS;

/** Ключи local/session storage всех локальных хранилищ приложения. */
export const STORAGE_KEYS = {
  session: 'anhub.session',
  returnTo: 'anhub.shikimoriReturnTo',
  settings: 'anhub.settings',
  theme: 'anhub-theme',
  adminBadges: 'anhub.admin-badges',
  aniskip: 'anhub.aniskip.v1',
  installDismissed: 'anhub.installDismissed',
  policyObservation: 'anhub.pwa.policyObservation',
  updateEvents: 'anhub.pwa.updateEventReported',
  tabLock: 'anhub.pwa.lock',
  updateDismissed: 'anhub.pwa.dismissed',
  forceDismissed: 'anhub.pwa.forceDismissed',
  lastCheckAt: 'anhub.pwa.lastCheckAt',
} as const;

/** Префиксы записей по тайтлам: текущие позиции и legacy этапа 3. */
export const POSITION_PREFIX = 'anhub.watch.';
export const LEGACY_POSITION_PREFIX = 'anhub.position.';

/**
 * Префикс черновиков обсуждения в sessionStorage: одна запись на форму
 * (тайтл, тип, родитель ответа), ключ собирает community-drafts.ts.
 * Черновик личный: выход и 401 чистят его вместе с остальными личными
 * данными, следующий участник общего устройства чужой текст не увидит.
 */
export const COMMUNITY_DRAFT_PREFIX = 'anhub.communityDraft.';

/** IndexedDB каталога: имя и версия схемы из реестра выше. */
export const CATALOG_DB_NAME = 'anhub-catalog';
export const CATALOG_DB_VERSION = SCHEMA_VERSIONS.catalog;

/**
 * Неизвестные поля записи хранилища: старая версия при перезаписи
 * сохраняет их как есть, чтобы downgrade не терял данные новой версии.
 */
/**
 * Личные ключи устройства: сессия, настройки, тема, позиции, returnTo,
 * бейджи админки, тайминги пропуска, отложенные prompt обновления и
 * черновики обсуждения (префикс COMMUNITY_DRAFT_PREFIX).
 * Служебное состояние PWA (lock, lastCheck, наблюдение policy, отказ от
 * установки) личным не является и выход переживает осознанно.
 */
export const PERSONAL_STORAGE_KEYS: ReadonlySet<string> = new Set([
  STORAGE_KEYS.session,
  STORAGE_KEYS.returnTo,
  STORAGE_KEYS.settings,
  STORAGE_KEYS.theme,
  STORAGE_KEYS.adminBadges,
  STORAGE_KEYS.aniskip,
  STORAGE_KEYS.updateDismissed,
  STORAGE_KEYS.forceDismissed,
]);

export function isPersonalStorageKey(key: string): boolean {
  return PERSONAL_STORAGE_KEYS.has(key)
    || key.startsWith(POSITION_PREFIX)
    || key.startsWith(LEGACY_POSITION_PREFIX)
    || key.startsWith(COMMUNITY_DRAFT_PREFIX);
}

/** Очистить личные ключи одного хранилища; чужие ключи не трогаются. */
export function clearPersonalStorageKeys(
  store: Pick<Storage, 'length' | 'key' | 'removeItem'> | null,
): void {
  if (!store) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (key && isPersonalStorageKey(key)) keys.push(key);
    }
    for (const key of keys) store.removeItem(key);
  } catch {
    /* storage недоступен: выход всё равно продолжается */
  }
}

export function unknownRecordFields(
  raw: string | null,
  knownKeys: readonly string[],
): Record<string, unknown> {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const known = new Set(knownKeys);
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !known.has(key)),
    );
  } catch {
    return {};
  }
}
