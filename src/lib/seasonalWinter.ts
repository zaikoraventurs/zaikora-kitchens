import { useEffect, useState } from 'react';

/**
 * Seasonal theme schedule (Asia/Kolkata / IST).
 *
 * - Active IMMEDIATELY through 4 Jan 2027, 11:59:59 PM IST:
 *   New Year 2027 theme (`data-seasonal-new-year="true"`)
 *   (Previous 6:00 PM IST wait removed per urgent correction.)
 * - From 5 Jan 2027, 12:00:00 AM IST onward:
 *   BOTH New Year and winter themes are permanently inactive;
 *   original normal website theme is restored automatically.
 *
 * Overrides the previous 15 Jan 2027 winter expiry date permanently.
 */
export type SeasonalThemeMode = 'none' | 'winter' | 'new-year';

export const NEW_YEAR_START_IST = '2026-12-31T00:00:00+05:30';
export const NEW_YEAR_START_EPOCH_MS = Date.parse(NEW_YEAR_START_IST); // 1798655400000

export const NEW_YEAR_LAST_ACTIVE_IST = '2027-01-04T23:59:59+05:30';
export const SEASONAL_EXPIRY_IST = '2027-01-05T00:00:00+05:30';
export const SEASONAL_EXPIRY_EPOCH_MS = Date.parse(SEASONAL_EXPIRY_IST); // 1799087400000

// Winter theme is permanently capped at 4 January 2027 (never reactivates after New Year)
export const WINTER_LAST_ACTIVE_IST = NEW_YEAR_LAST_ACTIVE_IST;
export const WINTER_EXPIRY_IST = SEASONAL_EXPIRY_IST;
export const WINTER_EXPIRY_EPOCH_MS = SEASONAL_EXPIRY_EPOCH_MS;

const MAX_SETTIMEOUT_MS = 2_147_483_647; // ~24.85 days (safe 32-bit signed int)
const FALLBACK_RECHECK_INTERVAL_MS = 30_000;

export function getActiveSeasonalTheme(nowMs: number = Date.now()): SeasonalThemeMode {
  if (!Number.isFinite(nowMs)) return 'none';
  if (nowMs >= SEASONAL_EXPIRY_EPOCH_MS) return 'none';
  return 'new-year';
}

export function isSeasonalNewYearActive(nowMs: number = Date.now()): boolean {
  return getActiveSeasonalTheme(nowMs) === 'new-year';
}

export function isSeasonalWinterActive(nowMs: number = Date.now()): boolean {
  return getActiveSeasonalTheme(nowMs) === 'winter';
}

export function getNextSeasonalBoundaryMs(nowMs: number = Date.now()): number | null {
  if (!Number.isFinite(nowMs)) return null;
  if (nowMs < SEASONAL_EXPIRY_EPOCH_MS) return SEASONAL_EXPIRY_EPOCH_MS;
  return null;
}

export function applySeasonalThemeAttribute(mode: SeasonalThemeMode): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (mode === 'new-year') {
    if (root.dataset.seasonalNewYear !== 'true') {
      root.dataset.seasonalNewYear = 'true';
    }
    if ('seasonalWinter' in root.dataset) {
      delete root.dataset.seasonalWinter;
    }
  } else if (mode === 'winter') {
    if (root.dataset.seasonalWinter !== 'true') {
      root.dataset.seasonalWinter = 'true';
    }
    if ('seasonalNewYear' in root.dataset) {
      delete root.dataset.seasonalNewYear;
    }
  } else {
    if ('seasonalNewYear' in root.dataset) {
      delete root.dataset.seasonalNewYear;
    }
    if ('seasonalWinter' in root.dataset) {
      delete root.dataset.seasonalWinter;
    }
  }
}

export function applySeasonalWinterAttribute(active: boolean): void {
  applySeasonalThemeAttribute(active ? 'winter' : getActiveSeasonalTheme());
}

/**
 * Syncs `html[data-seasonal-new-year]` with IST expiry timestamp.
 * Immediately active now and expires completely at 5 Jan 2027 12:00 AM IST,
 * restoring the original normal website theme without redeployment.
 */
export function useSeasonalTheme(): SeasonalThemeMode {
  const [mode, setMode] = useState<SeasonalThemeMode>(() => getActiveSeasonalTheme());

  useEffect(() => {
    let timeoutId: number | null = null;
    let intervalId: number | null = null;

    const clearScheduledTimeout = () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
    };

    const syncAndSchedule = () => {
      clearScheduledTimeout();
      const now = Date.now();
      const nextMode = getActiveSeasonalTheme(now);
      applySeasonalThemeAttribute(nextMode);
      setMode(nextMode);

      const nextBoundary = getNextSeasonalBoundaryMs(now);
      if (nextBoundary === null) {
        if (intervalId !== null) {
          window.clearInterval(intervalId);
          intervalId = null;
        }
        return;
      }

      const remainingMs = nextBoundary - now;
      if (remainingMs > 0) {
        const delay = Math.min(remainingMs + 50, MAX_SETTIMEOUT_MS);
        timeoutId = window.setTimeout(syncAndSchedule, delay);
      }
    };

    syncAndSchedule();

    if (getNextSeasonalBoundaryMs() !== null) {
      intervalId = window.setInterval(syncAndSchedule, FALLBACK_RECHECK_INTERVAL_MS);
    }

    const onVisibilityChange = () => {
      if (!document.hidden) {
        syncAndSchedule();
      }
    };

    const onFocusOrShow = () => {
      syncAndSchedule();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pageshow', onFocusOrShow);
    window.addEventListener('focus', onFocusOrShow);

    return () => {
      clearScheduledTimeout();
      if (intervalId !== null) {
        window.clearInterval(intervalId);
      }
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pageshow', onFocusOrShow);
      window.removeEventListener('focus', onFocusOrShow);
    };
  }, []);

  return mode;
}

export function useSeasonalWinterTheme(): boolean {
  return useSeasonalTheme() === 'winter';
}
