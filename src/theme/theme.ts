import { STORAGE_KEYS } from '../app/schemas';

export type ThemeChoice = 'light' | 'dark' | 'system';
export const THEME_KEY = STORAGE_KEYS.theme;

export function parseThemeChoice(value: string | null): ThemeChoice {
  return value === 'light' || value === 'dark' ? value : 'system';
}

export function resolveDark(choice: ThemeChoice, systemDark: boolean): boolean {
  return choice === 'dark' || (choice === 'system' && systemDark);
}

export function applyTheme(choice: ThemeChoice): boolean {
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const isDark = resolveDark(choice, systemDark);
  document.documentElement.classList.toggle('dark', isDark);
  document.documentElement.style.colorScheme = isDark ? 'dark' : 'light';
  return isDark;
}

export function loadThemeChoice(): ThemeChoice {
  try {
    return parseThemeChoice(localStorage.getItem(THEME_KEY));
  } catch {
    return 'system';
  }
}

export function saveThemeChoice(choice: ThemeChoice): void {
  try {
    localStorage.setItem(THEME_KEY, choice);
  } catch {
    // Приватный режим: тема просто не сохранится.
  }
}
