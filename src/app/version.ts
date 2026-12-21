// Версия AnHub отдельным модулем: подпись в шапке/футере не должна тянуть
// всю историю changelog в главный чанк (она живёт ленивой страницей).
// Значение подставляет Vite define из первого заголовка корневого
// changelog.md (см. vite.config.ts): релиз собирает changelog из коммитов,
// materialize в Pages CI кладёт changelog тега до сборки, поэтому подпись
// совпадает с релизом без ручной правки кода.
declare const __ANHUB_VERSION__: string;
declare const __ANHUB_BETA_INFO__: BetaInfo | null;

/** Кандидат следующего релиза на beta (ADR 0025, этап 2). */
export interface BetaInfo {
  /** Версия текущего production-релиза, от которой считается кандидат. */
  baseVersion: string;
  /** Следующий номер по максимальному impact; null — накопление пусто. */
  candidate: string | null;
  /** Подпись вида 2.27.0-beta.3; null — кандидата пока нет. */
  label: string | null;
  /** Прежняя подпись, если рост impact пересчитал номер кандидата. */
  previousLabel: string | null;
  betaNumber: number;
  userCount: number;
  noneCount: number;
  maxImpact: string;
  buildId: string | null;
}

export const APP_VERSION = __ANHUB_VERSION__;
/** Данные beta-кандидата; в production-сборке всегда null. */
export const BETA_INFO: BetaInfo | null = __ANHUB_BETA_INFO__;
/** Подпись версии в интерфейсе: на beta — кандидат, иначе релиз. */
export const APP_VERSION_LABEL = BETA_INFO?.label
  ? `AnHub ${BETA_INFO.label}${BETA_INFO.buildId ? ` · ${BETA_INFO.buildId.slice(0, 7)}` : ''}`
  : `AnHub ${APP_VERSION}`;
