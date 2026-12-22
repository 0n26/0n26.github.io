// Данные beta-кандидата и пункты раздела «Готовится». Отдельный модуль
// ленивой страницы changelog: список и полные данные кандидата не должны
// попадать в главный чанк оболочки, там только подпись (version.ts).
declare const __ANHUB_BETA_INFO__: BetaInfo | null;
declare const __ANHUB_BETA_ITEMS__: string[];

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
  userCount: number;
  buildId: string | null;
}

/** Данные beta-кандидата; в production-сборке всегда null. */
export const BETA_INFO: BetaInfo | null = __ANHUB_BETA_INFO__;
export const BETA_ITEMS: readonly string[] = __ANHUB_BETA_ITEMS__;
