export const PAYMENT_INIT_TIMEOUT_MS = 20_000;
export const RAZORPAY_SCRIPT_LOAD_TIMEOUT_MS = 10_000;
export const RAZORPAY_MODAL_MOUNT_TIMEOUT_MS = 6_000;

export const GATEWAY_TEMPORARY_ERROR_MESSAGE =
  'We are experiencing a temporary payment gateway issue. Please try again or contact our team for assistance. If money has already been deducted, please do not pay again until your payment status is verified.';

const RAZORPAY_SCRIPT_SRC = 'https://checkout.razorpay.com/v1/checkout.js';

export interface RazorpayScriptLoadResult {
  ok: boolean;
  reason?: string;
  timedOut?: boolean;
  aborted?: boolean;
}

let inflightScriptPromise: Promise<RazorpayScriptLoadResult> | null = null;

function findRazorpayScripts(): HTMLScriptElement[] {
  if (typeof document === 'undefined') return [];
  return Array.from(
    document.querySelectorAll<HTMLScriptElement>(
      'script[src^="https://checkout.razorpay.com/v1/checkout.js"]'
    )
  );
}

/**
 * Loads Razorpay Standard Checkout SDK exactly once per active attempt.
 * - Deduplicates concurrent calls via `inflightScriptPromise`.
 * - Removes stale/failed <script> tags (including failed preload from index.html) before retrying.
 * - Enforces a strict timeout and optional AbortSignal so slow/blocked networks never hang infinitely.
 */
export function loadRazorpayScript(
  timeoutMs: number = RAZORPAY_SCRIPT_LOAD_TIMEOUT_MS,
  signal?: AbortSignal
): Promise<RazorpayScriptLoadResult> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve({ ok: false, reason: 'Browser environment unavailable.' });
  }

  if (typeof window.Razorpay === 'function') {
    return Promise.resolve({ ok: true });
  }

  if (signal?.aborted) {
    return Promise.resolve({ ok: false, aborted: true, reason: 'Payment initialization timed out.' });
  }

  if (inflightScriptPromise) {
    return raceWithAbortSignal(inflightScriptPromise, signal);
  }

  const loadPromise = new Promise<RazorpayScriptLoadResult>((resolve) => {
    const existingScripts = findRazorpayScripts();
    let targetScript: HTMLScriptElement | null = null;
    let isFreshScript = false;

    for (const sc of existingScripts) {
      if (sc.dataset.rzpFailed === 'true' || sc.dataset.rzpTimedOut === 'true') {
        sc.remove();
        continue;
      }
      if (!targetScript) {
        targetScript = sc;
      } else {
        // Clean up any accidental duplicates
        sc.remove();
      }
    }

    // Wait briefly if index.html preload script is still in flight; otherwise replace it cleanly
    const effectiveTimeout = Math.max(2500, Math.min(timeoutMs, RAZORPAY_SCRIPT_LOAD_TIMEOUT_MS));

    if (targetScript && targetScript.dataset.rzpLoading !== 'true') {
      // Check if browser already finished downloading the preload script without initializing window.Razorpay
      const perfEntries =
        typeof performance !== 'undefined' && typeof performance.getEntriesByName === 'function'
          ? performance.getEntriesByName(RAZORPAY_SCRIPT_SRC)
          : [];
      const preloadAlreadySettledFailed =
        targetScript.dataset.rzpFailed === 'true' ||
        (perfEntries.length > 0 && typeof window.Razorpay !== 'function');

      if (preloadAlreadySettledFailed) {
        targetScript.dataset.rzpFailed = 'true';
        targetScript.remove();
        injectFreshScript(effectiveTimeout).then(resolve);
        return;
      }

      // Wait briefly if index.html preload script is still in flight; otherwise replace it cleanly
      const preloadGraceMs = Math.min(2500, Math.floor(effectiveTimeout / 2));
      let settled = false;
      const cleanupPreload = () => {
        targetScript?.removeEventListener('load', onPreloadLoad);
        targetScript?.removeEventListener('error', onPreloadError);
      };
      const finishPreload = (ok: boolean, reason?: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(preloadTimer);
        cleanupPreload();
        if (ok && typeof window.Razorpay === 'function') {
          resolve({ ok: true });
          return;
        }
        // Remove broken/stalled preload tag and inject a fresh script element with clean handlers
        if (targetScript && !ok) {
          targetScript.dataset.rzpFailed = 'true';
          targetScript.remove();
        }
        injectFreshScript(Math.max(3000, effectiveTimeout - preloadGraceMs)).then(resolve);
      };
      const onPreloadLoad = () => {
        if (typeof window.Razorpay === 'function') {
          finishPreload(true);
        } else {
          finishPreload(false, 'Razorpay SDK loaded without initializing checkout global.');
        }
      };
      const onPreloadError = () => {
        finishPreload(false, 'Preloaded Razorpay SDK failed to load.');
      };
      const preloadTimer = window.setTimeout(() => {
        if (typeof window.Razorpay === 'function') {
          finishPreload(true);
        } else {
          finishPreload(false, 'Preloaded Razorpay SDK timed out.');
        }
      }, preloadGraceMs);

      targetScript.addEventListener('load', onPreloadLoad, { once: true });
      targetScript.addEventListener('error', onPreloadError, { once: true });
      return;
    }

    injectFreshScript(effectiveTimeout).then(resolve);

    function injectFreshScript(waitMs: number): Promise<RazorpayScriptLoadResult> {
      return new Promise((resolveInject) => {
        if (typeof window.Razorpay === 'function') {
          resolveInject({ ok: true });
          return;
        }
        isFreshScript = true;
        const script = document.createElement('script');
        script.src = RAZORPAY_SCRIPT_SRC;
        script.async = true;
        script.dataset.rzpLoading = 'true';

        let done = false;
        const finish = (result: RazorpayScriptLoadResult) => {
          if (done) return;
          done = true;
          window.clearTimeout(timer);
          script.removeEventListener('load', onLoad);
          script.removeEventListener('error', onError);
          if (isFreshScript) {
            script.dataset.rzpLoading = 'false';
            if (!result.ok) {
              script.dataset.rzpFailed = result.timedOut ? 'false' : 'true';
              if (result.timedOut) script.dataset.rzpTimedOut = 'true';
              script.remove();
            }
          }
          resolveInject(result);
        };

        const onLoad = () => {
          if (typeof window.Razorpay === 'function') {
            finish({ ok: true });
          } else {
            finish({ ok: false, reason: 'Razorpay global unavailable after script load.' });
          }
        };

        const onError = () => {
          finish({ ok: false, reason: 'Failed to download Razorpay Checkout script.' });
        };

        const timer = window.setTimeout(() => {
          if (typeof window.Razorpay === 'function') {
            finish({ ok: true });
          } else {
            finish({
              ok: false,
              timedOut: true,
              reason: 'Timed out loading Razorpay Checkout script.',
            });
          }
        }, waitMs);

        script.addEventListener('load', onLoad, { once: true });
        script.addEventListener('error', onError, { once: true });
        (document.head || document.body).appendChild(script);
      });
    }
  }).finally(() => {
    inflightScriptPromise = null;
  });

  inflightScriptPromise = loadPromise;
  return raceWithAbortSignal(loadPromise, signal);
}

function raceWithAbortSignal(
  promise: Promise<RazorpayScriptLoadResult>,
  signal?: AbortSignal
): Promise<RazorpayScriptLoadResult> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.resolve({ ok: false, aborted: true, reason: 'Payment initialization timed out.' });
  }
  return new Promise((resolve) => {
    const onAbort = () => {
      resolve({ ok: false, aborted: true, reason: 'Payment initialization timed out.' });
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (res) => {
        signal.removeEventListener('abort', onAbort);
        resolve(res);
      },
      () => {
        signal.removeEventListener('abort', onAbort);
        resolve({ ok: false, reason: 'Unexpected error loading Razorpay Checkout.' });
      }
    );
  });
}

let sdkWarmUpStarted = false;
let apiWarmUpPromise: Promise<void> | null = null;

/**
 * Eagerly preloads the Razorpay Standard Checkout SDK on Cart/Checkout mount
 * so `window.Razorpay` is ready before the customer clicks Pay.
 */
export function warmUpRazorpaySdk(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (typeof window.Razorpay === 'function') return;
  if (sdkWarmUpStarted && inflightScriptPromise) return;
  sdkWarmUpStarted = true;
  void loadRazorpayScript(RAZORPAY_SCRIPT_LOAD_TIMEOUT_MS).catch(() => {
    // Next click will cleanly retry with a fresh script element
    sdkWarmUpStarted = false;
  });
}

/**
 * Fires a lightweight non-blocking ping to wake serverless payment functions
 * when entering checkout so cold starts happen while the user reviews details.
 */
export function warmUpPaymentApi(): void {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return;
  if (apiWarmUpPromise) return;
  apiWarmUpPromise = fetchWithTimeout('/api/config/status', { method: 'GET', cache: 'no-store' }, 4500)
    .then(() => undefined)
    .catch(() => undefined)
    .finally(() => {
      window.setTimeout(() => {
        apiWarmUpPromise = null;
      }, 30_000);
    });
}

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs: number = 12_000,
  outerSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;

  const onOuterAbort = () => {
    controller.abort(outerSignal?.reason || new Error('Aborted'));
  };
  if (outerSignal) {
    if (outerSignal.aborted) {
      controller.abort(outerSignal.reason || new Error('Aborted'));
    } else {
      outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
  }

  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  try {
    return await fetch(input, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new Error('Payment server request timed out.');
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    outerSignal?.removeEventListener('abort', onOuterAbort);
  }
}

export interface BrowserEnvironmentInfo {
  isWhatsApp: boolean;
  isInstagram: boolean;
  isFacebook: boolean;
  isAndroidWebView: boolean;
  isInAppBrowser: boolean;
  isIOS: boolean;
  isAndroid: boolean;
  isSafari: boolean;
  browserLabel: string;
}

export function detectBrowserEnvironment(): BrowserEnvironmentInfo {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isWhatsApp = /WhatsApp/i.test(ua);
  const isInstagram = /Instagram/i.test(ua);
  const isFacebook = /FBAN|FBAV|FB_IAB/i.test(ua);
  const isAndroid = /Android/i.test(ua);
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const isAndroidWebView =
    isAndroid && (/; wv\)/i.test(ua) || (/Version\/\d+\.\d+/i.test(ua) && /Chrome\/\d+/i.test(ua)));
  const isInAppBrowser = isWhatsApp || isInstagram || isFacebook || isAndroidWebView;
  const isSafari = /Safari/i.test(ua) && !/Chrome|CriOS|FxiOS|Edg|OPR|Android/i.test(ua);

  let browserLabel = 'Standard Browser';
  if (isWhatsApp) browserLabel = 'WhatsApp In-App Browser';
  else if (isInstagram) browserLabel = 'Instagram In-App Browser';
  else if (isFacebook) browserLabel = 'Facebook In-App Browser';
  else if (isAndroidWebView) browserLabel = 'In-App WebView';
  else if (isSafari && isIOS) browserLabel = 'Safari (iOS)';
  else if (/CriOS|Chrome/i.test(ua)) browserLabel = 'Chrome';

  return {
    isWhatsApp,
    isInstagram,
    isFacebook,
    isAndroidWebView,
    isInAppBrowser,
    isIOS,
    isAndroid,
    isSafari,
    browserLabel,
  };
}

export function isRazorpayDomMounted(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(
    document.querySelector(
      '.razorpay-container, .razorpay-backdrop, iframe.razorpay-checkout-frame, iframe[src*="razorpay.com"]'
    )
  );
}

export function buildChromeIntentUrl(currentHref: string): string | null {
  try {
    const url = new URL(currentHref);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const scheme = url.protocol.replace(':', '');
    return `intent://${url.host}${url.pathname}${url.search}${url.hash}#Intent;scheme=${scheme};package=com.android.chrome;end`;
  } catch {
    return null;
  }
}

export async function copyCheckoutUrlToClipboard(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const href = window.location.href;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(href);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = href;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

export function logPaymentDiagnostic(
  stage: string,
  details?: Record<string, string | number | boolean | undefined>
): void {
  try {
    const safeDetails: Record<string, string | number | boolean> = {};
    if (details) {
      for (const [k, v] of Object.entries(details)) {
        if (v !== undefined && !/secret|token|signature|key_secret|password/i.test(k)) {
          safeDetails[k] = typeof v === 'string' ? v.slice(0, 160) : v;
        }
      }
    }
    console.info('[ZaikoraPaymentDiag]', stage, safeDetails);
  } catch {
    // Ignore diagnostic logging errors
  }
}
