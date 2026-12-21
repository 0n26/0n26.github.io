// Центральный реестр версий локальных схем и контракта API (ADR 0024).
// Release manifest публикует эти значения; SW-роутер и backend policy
// (этапы 2–3) сверяются с ними. Миграции forward-compatible: новая версия
// читает данные предыдущей, старая игнорирует новые поля.
export const API_CONTRACT = 1;

export const SCHEMA_VERSIONS = {
  catalog: 2, // IndexedDB anhub-catalog (catalog-cache.ts DB_VERSION)
  settings: 1, // localStorage anhub.settings
  positions: 1, // localStorage anhub.watch.*
  theme: 1, // localStorage anhub-theme
  session: 1, // localStorage anhub.session
} as const;
