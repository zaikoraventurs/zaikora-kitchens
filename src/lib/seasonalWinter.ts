import { useEffect, useState } from 'react';

/**
 * Seasonal winter theme schedule (Asia/Kolkata / IST).
 * Active strictly through 15 January 2027, 11:59:59.999 PM IST.
 * Automatically expires at 16 January 2027, 12:00:00.000 AM IST.
 */
export const WINTER_LAST_ACTIVE_IST = '2027-01-15T23:59:59+05:30';
export const WINTER_EXPIRY_IST = '2027-01-16T00:00:00+05:30';
export const WINTER_EXPIRY_EPOCH_MS = Date.parse(WINTER_EXPIRY_IST); // 1800037800000

const MAX_SETTIMEOUT_MS = 2_147_483_647; // ~24.85 days (safe 32-bit signed int)
const FALLBACK_RECHECK_INTERVAL_MS = 30_000;

export function isSeasonalWinterActive(nowMs: number = Date.now()): boolean {
  return Number.isFinite(nowMs) && nowMs < WINTER_EXPIRY_EPOCH_MS;
}

export function applySeasonalWinterAttribute(active: boolean): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (active) {
    if (root.dataset.seasonalWinter !== 'true') {
      root.dataset.seasonalWinter = 'true';
    }
  } else if ('seasonalWinter' in root.dataset) {
    delete root.dataset.seasonalWinter;
  }
}

/**
 * Syncs `html[data-seasonal-winter="true"]` with the IST expiry timestamp.
 * Automatically turns off in open browser tabs the moment 16 Jan 2027 00:00:00 IST arrives.
 */
export function useSeasonalWinterTheme(): boolean {
  const [active, setActive] = useState<boolean>(() => isSeasonalWinterActive());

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
      const nextActive = isSeasonalWinterActive(now);
      applySeasonalWinterAttribute(nextActive);
      setActive(nextActive);

      if (!nextActive) {
        if (intervalId !== null) {
          window.clearInterval(intervalId);
          intervalId = null;
        }
        return;
      }

      const remainingMs = WINTER_EXPIRY_EPOCH_MS - now;
      if (remainingMs > 0) {
        const delay = Math.min(remainingMs + 50, MAX_SETTIMEOUT_MS);
        timeoutId = window.setTimeout(syncAndSchedule, delay);
      }
    };

    syncAndSchedule();

    if (isSeasonalWinterActive()) {
      intervalId = window.setInterval(syncAndSchedule, FALLBACK_RECHECK_INTERVAL_MS);
    }

    const onVisibilityChange = () => {
      if (!document.hidden) {
        syncAndSchedule();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      clearScheduledTimeout();
      if (intervalId !== null) {
        window.clearInterval(intervalId);
      }
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  return active;
}
