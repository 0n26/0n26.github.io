// Версия AnHub отдельным модулем: подпись в шапке/футере не должна тянуть
// всю историю changelog в главный чанк (она живёт ленивой страницей).
// Значение подставляет Vite define из первого заголовка корневого
// changelog.md (см. vite.config.ts): релиз собирает changelog из коммитов,
// materialize в Pages CI кладёт changelog тега до сборки, поэтому подпись
// совпадает с релизом без ручной правки кода. От beta-кандидата главный
// чанк несёт только подпись и короткий buildId: полные данные кандидата
// для раздела «Готовится» живут в ленивом beta-items.ts, иначе объект
// кандидата съедает бюджет главного чанка именно на beta-сборке.
declare const __ANHUB_VERSION__: string;
declare const __ANHUB_BETA_LABEL__: string | null;
declare const __ANHUB_BETA_BUILD__: string | null;

export const APP_VERSION = __ANHUB_VERSION__;
/** Подпись версии в интерфейсе: на beta — кандидат, иначе релиз. */
export const APP_VERSION_LABEL = __ANHUB_BETA_LABEL__
  ? `AnHub ${__ANHUB_BETA_LABEL__}${__ANHUB_BETA_BUILD__ ? ` · ${__ANHUB_BETA_BUILD__}` : ''}`
  : `AnHub ${APP_VERSION}`;
