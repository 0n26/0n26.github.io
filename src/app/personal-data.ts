// Очистка личных данных при выходе (ADR 0024, этап 3; полнота — этап 5).
// Личные ключи storage чистит синхронно clearSession в главном чанке
// (api.ts) по центральному списку schemas.ts: выход и 401 не зависят от
// загрузки этого ленивого модуля. Здесь остаётся только очистка кэшей:
// каталог, постеры и пакеты PWA сохраняются, неизвестные anhub-* кэши
// считаются личными/устаревшими и удаляются.
import { clearPersonalStorageKeys } from './schemas';

export { isPersonalStorageKey } from './schemas';

function safeStorage(name: 'localStorage' | 'sessionStorage'): Storage | null {
  try {
    return (globalThis as Record<string, unknown>)[name] as Storage | null ?? null;
  } catch {
    return null;
  }
}

/**
 * Кэши, которые выход не трогает: офлайн-каталог, постеры, поколения PWA,
 * указатель поколений и оболочка. Неизвестный anhub-* кэш считается
 * личным/устаревшим и удаляется; чужие кэши origin не трогаем.
 */
export function isKeptCacheName(name: string): boolean {
  return name === 'anhub-catalog-v2'
    || name.startsWith('anhub-posters-')
    || name.startsWith('anhub-gen-')
    || name === 'anhub-pwa-meta-v1'
    || name.startsWith('anhub-shell-');
}

/**
 * Выход чистит личные данные, но не каталог и не пакеты PWA: следующий
 * вход на этом устройстве не качает оболочку и каталог заново.
 */
export async function clearPersonalData(): Promise<void> {
  clearPersonalStorageKeys(safeStorage('localStorage'));
  clearPersonalStorageKeys(safeStorage('sessionStorage'));
  try {
    window.dispatchEvent(new Event('anhub:session'));
  } catch {
    /* вне браузера событие не нужно */
  }
  await clearPersonalCaches();
}

export async function clearPersonalCaches(shouldClear = () => true): Promise<void> {
  try {
    if (typeof caches !== 'undefined') {
      const names = await caches.keys();
      if (!shouldClear()) return;
      await Promise.all(names
        .filter((name) => name.startsWith('anhub-') && !isKeptCacheName(name))
        .map((name) => caches.delete(name).catch(() => false)));
    }
  } catch {
    /* Cache Storage недоступен: личные ключи уже очищены */
  }
}
