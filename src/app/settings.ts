// Локальные настройки участника (этап 4): тема и плеер по умолчанию.
// Тема хранится в существующем ключе anhub-theme (theme/theme.ts), здесь —
// только синхронизация шапки и профиля событием: storage-событие в своей
// вкладке не приходит, поэтому смена темы диспатчит THEME_EVENT, а соседние
// вкладки ловятся обычным storage по тому же ключу. Настройки плеера —
// отдельный ключ anhub.settings; плеер их раньше не хранил (Anime4K и
// скорость жили только в состоянии плеера), читает при монтировании.
import {
  applyTheme, loadThemeChoice, saveThemeChoice, THEME_KEY, type ThemeChoice,
} from '../theme/theme';
import { STORAGE_KEYS, unknownRecordFields } from './schemas';

export const SETTINGS_KEY = STORAGE_KEYS.settings;
export const SETTINGS_EVENT = 'anhub:settings';
export const THEME_EVENT = 'anhub:theme';

/** Скорости меню Video.js (DEFAULT_RATES плеера) — профиль предлагает те же. */
export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export type PlaybackRate = (typeof PLAYBACK_RATES)[number];

export interface PlayerSettings {
  /** Anime4K включён сразу при открытии тайтла. */
  anime4kDefault: boolean;
  /** Скорость, с которой плеер открывает тайтл. */
  defaultRate: PlaybackRate;
  /** Автопропуск опенинга/эндинга по таймингам AniSkip без кнопки. */
  autoSkip: boolean;
}

export const DEFAULT_PLAYER_SETTINGS: PlayerSettings = {
  anime4kDefault: false,
  defaultRate: 1,
  autoSkip: false,
};

export function isPlaybackRate(value: unknown): value is PlaybackRate {
  return typeof value === 'number'
    && (PLAYBACK_RATES as readonly number[]).includes(value);
}

export function formatRate(rate: number): string {
  return `${String(rate).replace('.', ',')}×`;
}

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function dispatch(name: string): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(name));
}

/** Битые/чужие значения откатываются к дефолтам по полям, а не целиком. */
export function parsePlayerSettings(raw: string | null): PlayerSettings {
  if (!raw) return { ...DEFAULT_PLAYER_SETTINGS };
  try {
    const value = JSON.parse(raw) as Partial<PlayerSettings>;
    return {
      anime4kDefault: typeof value.anime4kDefault === 'boolean'
        ? value.anime4kDefault
        : DEFAULT_PLAYER_SETTINGS.anime4kDefault,
      defaultRate: isPlaybackRate(value.defaultRate)
        ? value.defaultRate
        : DEFAULT_PLAYER_SETTINGS.defaultRate,
      autoSkip: typeof value.autoSkip === 'boolean'
        ? value.autoSkip
        : DEFAULT_PLAYER_SETTINGS.autoSkip,
    };
  } catch {
    return { ...DEFAULT_PLAYER_SETTINGS };
  }
}

export function loadPlayerSettings(): PlayerSettings {
  return parsePlayerSettings(storage()?.getItem(SETTINGS_KEY) ?? null);
}

/** Частичное обновление: остальные поля сохраняются, подписчики — событием. */
export function savePlayerSettings(patch: Partial<PlayerSettings>): PlayerSettings {
  const next: PlayerSettings = {
    ...loadPlayerSettings(),
    ...(typeof patch.anime4kDefault === 'boolean'
      ? { anime4kDefault: patch.anime4kDefault }
      : {}),
    ...(isPlaybackRate(patch.defaultRate) ? { defaultRate: patch.defaultRate } : {}),
    ...(typeof patch.autoSkip === 'boolean' ? { autoSkip: patch.autoSkip } : {}),
  };
  try {
    // Без сессии настройки участника не записываем: соседняя вкладка
    // после выхода данные не воскрешает.
    if (!storage()?.getItem(STORAGE_KEYS.session)) {
      dispatch(SETTINGS_EVENT);
      return next;
    }
    // Downgrade: поля настроек новой версии старая запись не затирает.
    const preserved = unknownRecordFields(
      storage()?.getItem(SETTINGS_KEY) ?? null,
      ['anime4kDefault', 'defaultRate', 'autoSkip'],
    );
    storage()?.setItem(SETTINGS_KEY, JSON.stringify({ ...preserved, ...next }));
  } catch {
    // Приватный режим/квота: настройка просто не сохранится.
  }
  dispatch(SETTINGS_EVENT);
  return next;
}

/**
 * Сменить тему из любого места (шапка, профиль): тот же ключ anhub-theme,
 * применение сразу и событие для остальных подписчиков в этой вкладке.
 */
export function setThemeChoice(choice: ThemeChoice): void {
  saveThemeChoice(choice);
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    applyTheme(choice);
  }
  dispatch(THEME_EVENT);
}

/**
 * Подписка на смену темы: событие своей вкладки + storage соседних.
 * Колбэк получает перечитанный выбор из ключа, а не payload события.
 */
export function subscribeThemeChoice(
  onChange: (choice: ThemeChoice) => void,
): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const sync = () => onChange(loadThemeChoice());
  const onStorage = (event: StorageEvent) => {
    if (event.key === THEME_KEY || event.key === null) sync();
  };
  window.addEventListener(THEME_EVENT, sync);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(THEME_EVENT, sync);
    window.removeEventListener('storage', onStorage);
  };
}
