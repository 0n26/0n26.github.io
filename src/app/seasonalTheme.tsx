import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import styles from './seasonalTheme.module.css';

export const seasons = ['winter', 'spring', 'summer', 'autumn'] as const;
export type Season = (typeof seasons)[number];
export type SeasonPreference = Season | 'auto';

const storageKey = 'app:season-theme';

export function seasonForDate(date: Date): Season {
  const month = date.getMonth();
  if (month === 11 || month <= 1) return 'winter';
  if (month <= 4) return 'spring';
  if (month <= 7) return 'summer';
  return 'autumn';
}

export function isNewYearPeriod(date: Date): boolean {
  const month = date.getMonth();
  const day = date.getDate();
  return (month === 11 && day >= 1) || (month === 0 && day <= 14);
}

function readPreference(): SeasonPreference {
  try {
    const stored = localStorage.getItem(storageKey);
    return stored === 'auto' || seasons.includes(stored as Season) ? stored as SeasonPreference : 'auto';
  } catch {
    return 'auto';
  }
}

type SeasonThemeValue = {
  season: Season;
  preference: SeasonPreference;
  holiday: boolean;
  setPreference: (preference: SeasonPreference) => void;
};

const SeasonThemeContext = createContext<SeasonThemeValue | null>(null);

export function SeasonThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<SeasonPreference>(readPreference);
  const [today, setToday] = useState(() => new Date());
  const season = preference === 'auto' ? seasonForDate(today) : preference;
  const holiday = season === 'winter' && isNewYearPeriod(today);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.season = season;
    root.dataset.seasonPreference = preference;
    root.dataset.holiday = holiday ? 'new-year' : 'none';
  }, [holiday, preference, season]);

  useLayoutEffect(() => {
    const refreshDate = () => setToday(new Date());
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') refreshDate();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== storageKey) return;
      const next = event.newValue;
      setPreferenceState(next === 'auto' || seasons.includes(next as Season) ? next as SeasonPreference : 'auto');
    };
    window.addEventListener('focus', refreshDate);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('focus', refreshDate);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const setPreference = useCallback((next: SeasonPreference) => {
    setPreferenceState(next);
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      // The selected theme still applies for this session when storage is disabled.
    }
  }, []);

  const value = useMemo(() => ({ season, preference, holiday, setPreference }), [holiday, preference, season, setPreference]);
  return (
    <SeasonThemeContext.Provider value={value}>
      <div className={styles.atmosphere} data-season={season} data-holiday={holiday ? 'new-year' : 'none'} aria-hidden="true" />
      {children}
    </SeasonThemeContext.Provider>
  );
}

export function useSeasonTheme() {
  const value = useContext(SeasonThemeContext);
  if (!value) throw new Error('useSeasonTheme must be used within SeasonThemeProvider');
  return value;
}
