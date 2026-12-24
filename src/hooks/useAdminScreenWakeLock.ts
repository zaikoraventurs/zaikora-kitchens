import { useCallback, useEffect, useRef, useState } from 'react';

export type ScreenWakeLockStatus = 'active' | 'inactive' | 'unsupported';

const STORAGE_KEY = 'zk_admin_wake_lock_enabled';

interface WakeLockSentinelLike extends EventTarget {
  readonly released: boolean;
  release: () => Promise<void>;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
}

function readInitialEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return true; // Enabled by default
    return raw === 'true';
  } catch {
    return true;
  }
}

export function isWakeLockApiSupported(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as NavigatorWithWakeLock;
  return Boolean(nav.wakeLock && typeof nav.wakeLock.request === 'function');
}

export function getWakeLockStatusLabel(status: ScreenWakeLockStatus): string {
  if (status === 'active') return 'Screen Wake Lock Active';
  if (status === 'unsupported') return 'Browser Not Supported';
  return 'Screen Wake Lock Inactive';
}

export function useAdminScreenWakeLock(isAuthenticated: boolean) {
  const [enabled, setEnabledState] = useState<boolean>(() => readInitialEnabled());
  const [status, setStatus] = useState<ScreenWakeLockStatus>(() =>
    isWakeLockApiSupported() ? 'inactive' : 'unsupported'
  );
  const [reason, setReason] = useState<string>('');

  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);
  const releaseHandlerRef = useRef<(() => void) | null>(null);
  const requestSeqRef = useRef(0);
  const mountedRef = useRef(true);

  const detachSentinelListener = useCallback(() => {
    const sentinel = sentinelRef.current;
    const handler = releaseHandlerRef.current;
    if (sentinel && handler) {
      try {
        sentinel.removeEventListener('release', handler);
      } catch {
        // Ignore listener removal errors on stale sentinels
      }
    }
    releaseHandlerRef.current = null;
  }, []);

  const releaseWakeLock = useCallback(
    async (nextReason = '') => {
      // Invalidate any in-flight wakeLock.request() call
      requestSeqRef.current += 1;
      const sentinel = sentinelRef.current;
      detachSentinelListener();
      sentinelRef.current = null;

      if (sentinel && !sentinel.released) {
        try {
          await sentinel.release();
        } catch {
          // Sentinel may already be released by OS/browser
        }
      }

      if (mountedRef.current) {
        setStatus((prev) => (prev === 'unsupported' ? 'unsupported' : 'inactive'));
        setReason(nextReason);
      }
    },
    [detachSentinelListener]
  );

  const acquireWakeLock = useCallback(async () => {
    if (!isWakeLockApiSupported()) {
      if (mountedRef.current) {
        setStatus('unsupported');
        setReason('');
      }
      return false;
    }

    if (!isAuthenticated || !enabled) {
      await releaseWakeLock('');
      return false;
    }

    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
      if (mountedRef.current) {
        setStatus('inactive');
        setReason('Tab is in the background. Will reacquire when you return.');
      }
      return false;
    }

    // Reuse existing active sentinel without creating duplicates
    if (sentinelRef.current && !sentinelRef.current.released) {
      if (mountedRef.current) {
        setStatus('active');
        setReason('');
      }
      return true;
    }

    const seq = ++requestSeqRef.current;
    const nav = navigator as NavigatorWithWakeLock;

    try {
      const sentinel = await nav.wakeLock!.request('screen');

      // Guard against logout/disable/unmount/tab-hide while awaiting permission
      if (
        seq !== requestSeqRef.current ||
        !mountedRef.current ||
        !isAuthenticated ||
        !enabled ||
        (typeof document !== 'undefined' && document.visibilityState !== 'visible')
      ) {
        if (!sentinel.released) {
          sentinel.release().catch(() => {});
        }
        return false;
      }

      detachSentinelListener();
      sentinelRef.current = sentinel;

      const handleRelease = () => {
        if (sentinelRef.current === sentinel) {
          sentinelRef.current = null;
          releaseHandlerRef.current = null;
        }
        if (mountedRef.current) {
          setStatus((prev) => (prev === 'unsupported' ? 'unsupported' : 'inactive'));
          setReason(
            document.visibilityState === 'visible'
              ? 'Released by device or browser.'
              : 'Paused while tab is hidden.'
          );
        }
      };

      releaseHandlerRef.current = handleRelease;
      sentinel.addEventListener('release', handleRelease);

      setStatus('active');
      setReason('');
      return true;
    } catch (err) {
      if (seq !== requestSeqRef.current || !mountedRef.current) {
        return false;
      }
      const errName = err instanceof Error ? err.name : '';
      if (errName === 'NotSupportedError') {
        setStatus('unsupported');
        setReason('');
      } else if (errName === 'NotAllowedError') {
        setStatus('inactive');
        setReason('Blocked by battery saver or browser policy.');
      } else {
        setStatus('inactive');
        setReason('Could not activate screen wake lock.');
      }
      return false;
    }
  }, [detachSentinelListener, enabled, isAuthenticated, releaseWakeLock]);

  const setEnabled = useCallback((next: boolean) => {
    setEnabledState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, String(next));
    } catch {
      // Non-fatal if storage is blocked
    }
  }, []);

  const toggleEnabled = useCallback(() => {
    setEnabledState((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(STORAGE_KEY, String(next));
      } catch {
        // Non-fatal if storage is blocked
      }
      return next;
    });
  }, []);

  // Track unmount lifetime cleanly
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestSeqRef.current += 1;
      const sentinel = sentinelRef.current;
      detachSentinelListener();
      sentinelRef.current = null;
      if (sentinel && !sentinel.released) {
        sentinel.release().catch(() => {});
      }
    };
  }, [detachSentinelListener]);

  // Acquire/release based on auth + toggle + visibility
  useEffect(() => {
    if (!isWakeLockApiSupported()) {
      setStatus('unsupported');
      return;
    }

    if (!isAuthenticated || !enabled) {
      void releaseWakeLock('');
      return;
    }

    void acquireWakeLock();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void acquireWakeLock();
      } else {
        // OS usually releases automatically on hide; update status truthfully
        if (mountedRef.current && (!sentinelRef.current || sentinelRef.current.released)) {
          setStatus((prev) => (prev === 'unsupported' ? 'unsupported' : 'inactive'));
        }
      }
    };

    const handleWindowFocus = () => {
      if (document.visibilityState === 'visible' && (!sentinelRef.current || sentinelRef.current.released)) {
        void acquireWakeLock();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleWindowFocus);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleWindowFocus);
    };
  }, [acquireWakeLock, enabled, isAuthenticated, releaseWakeLock]);

  return {
    supported: status !== 'unsupported',
    enabled,
    status,
    statusLabel: getWakeLockStatusLabel(status),
    reason,
    setEnabled,
    toggleEnabled,
    releaseWakeLock,
    reacquireWakeLock: acquireWakeLock,
  };
}
