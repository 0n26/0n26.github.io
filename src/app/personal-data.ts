// Очистка личных данных при выходе (ADR 0024, этап 3). Ленивый модуль:
// logout грузит его динамически, чтобы главный чанк оставался в бюджете;
// routes-пакет PWA скачан целиком, поэтому офлайн очистка тоже работает.

function safeStorage(name: 'localStorage' | 'sessionStorage'): Storage | null {
  try {
    return (globalThis as Record<string, unknown>)[name] as Storage | null ?? null;
  } catch {
    return null;
  }
}

// --- очистка личных данных при выходе (ADR 0024) ---

/**
 * Личные ключи local/session storage: сессия, настройки, тема, позиции,
 * returnTo, бейджи админки и кэш таймингов пропуска. Служебное состояние
 * PWA (lock, lastCheck, dismissed, install) и каталог личными не являются
 * и переживают выход: пакеты, постеры и офлайн-каталог остаются.
 */
const PERSONAL_STORAGE_KEYS = new Set([
  'anhub.session',
  'anhub.shikimoriReturnTo',
  'anhub.settings',
  'anhub-theme',
  'anhub.admin-badges',
  'anhub.aniskip.v1',
]);
const PERSONAL_STORAGE_PREFIXES = ['anhub.watch.', 'anhub.position.'];

export function isPersonalStorageKey(key: string): boolean {
  return PERSONAL_STORAGE_KEYS.has(key)
    || PERSONAL_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix));
}

/**
 * Кэши, которые выход не трогает: офлайн-каталог, постеры, поколения PWA,
 * указатель поколений и оболочка. Неизвестный anhub-* кэш считается
 * личным/устаревшим и удаляется; чужие кэши origin не трогаем.
 */
export function isKeptCacheName(name: string): boolean {
  return name === 'anhub-catalog-v1'
    || name.startsWith('anhub-posters-')
    || name.startsWith('anhub-gen-')
    || name === 'anhub-pwa-meta-v1'
    || name.startsWith('anhub-shell-');
}

function clearPersonalStorage(store: Storage | null): void {
  if (!store) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (key && isPersonalStorageKey(key)) keys.push(key);
    }
    for (const key of keys) store.removeItem(key);
  } catch {
    /* storage недоступен: сессию всё равно чистит clearSession */
  }
}

/**
 * Выход чистит личные данные, но не каталог и не пакеты PWA: следующий
 * вход на этом устройстве не качает оболочку и каталог заново.
 */
export async function clearPersonalData(): Promise<void> {
  clearPersonalStorage(safeStorage('localStorage'));
  clearPersonalStorage(safeStorage('sessionStorage'));
  try {
    window.dispatchEvent(new Event('anhub:session'));
  } catch {
    /* вне браузера событие не нужно */
  }
  try {
    if (typeof caches !== 'undefined') {
      const names = await caches.keys();
      await Promise.all(names
        .filter((name) => name.startsWith('anhub-') && !isKeptCacheName(name))
        .map((name) => caches.delete(name).catch(() => false)));
    }
  } catch {
    /* Cache Storage недоступен: личные ключи уже очищены */
  }
}

