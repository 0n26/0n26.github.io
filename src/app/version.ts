// Версия AnHub отдельным модулем: подпись в шапке/футере не должна тянуть
// всю историю changelog в главный чанк (она живёт ленивой страницей).
// Значение подставляет Vite define из первого заголовка корневого
// changelog.md (см. vite.config.ts): релиз собирает changelog из коммитов,
// materialize в Pages CI кладёт changelog тега до сборки, поэтому подпись
// совпадает с релизом без ручной правки кода.
declare const __ANHUB_VERSION__: string;

export const APP_VERSION = __ANHUB_VERSION__;
/** Подпись версии в интерфейсе. */
export const APP_VERSION_LABEL = `AnHub ${APP_VERSION}`;
