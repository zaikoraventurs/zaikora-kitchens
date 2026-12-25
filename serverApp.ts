import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import {
  ADMIN_LOCKOUT_MS,
  CYBERCRIME_WARNING_MESSAGE,
  LOCKOUT_PRIMARY_MESSAGE,
  apiRateLimiterMiddleware,
  buildIncidentEvidenceExport,
  checkAdminLockout,
  checkAndRecordCheckoutRateLimit,
  checkRestaurantOpenFromFirestore,
  computeCheckoutFingerprint,
  computeTrustedOrderPricingFromFirestore,
  createRazorpayOrderViaApi,
  evaluateOrderReviewFlags,
  fetchRazorpayOrderByIdViaApi,
  fetchRazorpayOrderPaymentsViaApi,
  fetchRazorpayRefundStatus,
  fetchWithServerTimeout,
  getExpectedOrderPayment,
  getFirebaseServiceAccountAccessToken,
  getIdempotentOrder,
  getProcessedPayment,
  getRazorpayRuntimeConfig,
  getRefundByOrderOrPayment,
  getSecurityOverview,
  getTrustedClientMeta,
  getWebhookPaymentOutcome,
  hasProcessedWebhookEvent,
  initiateRazorpayFullRefund,
  isAdminSessionActive,
  issueCheckoutChallenge,
  loadDeliveryCoverageFromFirestore,
  logAdminAuditAction,
  logSecurityEvent,
  markNotificationsRead,
  markProcessedWebhookEvent,
  markVerifiedPaymentRecoveryResolved,
  precheckOrderItemsInventoryFromFirestore,
  recordAdminFailedAttempt,
  recordAdminSuccessfulLogin,
  recordProcessedPayment,
  recordVerifiedPaymentRecovery,
  recordWebhookPaymentOutcome,
  revokeAdminSessionById,
  runFirestoreQuery,
  setExpectedOrderPayment,
  unblockAdminLockoutById,
  updateIdempotentStatus,
  upsertIdempotentOrder,
  upsertRefundRecord,
  validateAdminMediaUploadPayload,
  verifyAndComputeOrderAmountFromFirestore,
  verifyCheckoutChallenge,
  verifyRazorpayPaymentViaApi,
} from './serverSecurity.ts';
import {
  COLLECTION_READY_MESSAGE,
  DELIVERY_TRANSIT_MESSAGE,
  ORDER_ACCEPTED_NOTIFICATION_MESSAGE,
  ORDER_REJECTED_NOTIFICATION_MESSAGE,
  PAYMENT_VERIFIED_UPDATE_PENDING_MESSAGE,
  PENDING_APPROVAL_CUSTOMER_MESSAGE,
} from './src/data/catalog.ts';
import { evaluateDeliverySelection } from './src/lib/deliveryLocations.ts';
import { normalizeInventoryFields } from './src/lib/inventory.ts';
import {
  deductRecipeInventoryForConfirmedOrder,
  registerAccountingRoutes,
  syncRefundCreditNoteToSalesRegister,
  syncVerifiedOrderToSalesRegister,
  type AccountingAuthSession,
  type AccountingRouteDeps,
} from './serverAccounting.ts';
import {
  getAllAdAnalyticsSummaries,
  recordAdBrokenImage,
  removeAdAnalyticsSummary,
  seedOrMergeAdAnalyticsSummary,
  trackAdEvent,
} from './serverAdsAnalytics.ts';
import type {
  AdminRole,
  DeliveryMode,
  OrderDeliveryCommunity,
} from './src/types/index.ts';

dotenv.config();

const SERVER_DIR =
  typeof __dirname === 'string' && __dirname ? __dirname : process.cwd();

if (process.env.NODE_ENV !== 'production') {
  const localEnvCandidates = [
    path.resolve(SERVER_DIR, '.env'),
    path.resolve(process.cwd(), '.env'),
  ];
  for (const envPath of localEnvCandidates) {
    if (fs.existsSync(envPath)) {
      try {
        const parsedEnv = dotenv.parse(fs.readFileSync(envPath, 'utf8'));
        for (const key of ['ADMIN_LOCK_KEY_1', 'ADMIN_LOCK_KEY_2'] as const) {
          const val = parsedEnv[key]?.trim();
          if (val) {
            process.env[key] = val;
          }
        }
      } catch {
        // Ignore unreadable local .env override
      }
      break;
    }
  }
}





let genAiCtorPromise: Promise<typeof import('@google/genai').GoogleGenAI> | null = null;
async function getGoogleGenAI(): Promise<typeof import('@google/genai').GoogleGenAI> {
  if (!genAiCtorPromise) {
    genAiCtorPromise = import('@google/genai').then((mod) => mod.GoogleGenAI);
  }
  return genAiCtorPromise;
}
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const SESSION_COOKIE_NAME = 'zaikora_session';
const ADMIN_COOKIE_NAME = 'zaikora_admin_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PIN_MAX_ATTEMPTS = 5;
const PIN_LOCKOUT_MS = 60 * 1000;

// Ephemeral fallback ensures secure HMAC signing without hardcoding secrets
const HAS_EXPLICIT_SESSION_SECRET = Boolean(process.env.SESSION_SECRET?.trim());
const SESSION_SECRET = process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
if (
  !HAS_EXPLICIT_SESSION_SECRET &&
  (process.env.NODE_ENV === 'production' || Boolean(process.env.NETLIFY))
) {
  console.warn(
    '[Zaikora] SESSION_SECRET environment variable is not configured; pin/admin HMAC cookies will fall back to Firebase verification across serverless cold starts.'
  );
}

interface FirebaseClientConfig {
  apiKey?: string;
  projectId?: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): FirebaseClientConfig {
  if (process.env.FIREBASE_CONFIG_JSON) {
    try {
      return JSON.parse(process.env.FIREBASE_CONFIG_JSON) as FirebaseClientConfig;
    } catch {
      // Fall through to file lookup
    }
  }
  const candidates = [
    path.resolve(SERVER_DIR, 'firebase-applet-config.json'),
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(SERVER_DIR, '..', '..', 'firebase-applet-config.json'),
  ];
  for (const configPath of candidates) {
    if (fs.existsSync(configPath)) {
      try {
        const raw = fs.readFileSync(configPath, 'utf8');
        return JSON.parse(raw) as FirebaseClientConfig;
      } catch {
        // Continue checking remaining candidate paths
      }
    }
  }
  return {};
}

const firebaseConfig = loadFirebaseConfig();

// In-memory rate limiting for failed 4-digit PIN attempts (keyed by 91XXXXXXXXXX)
const pinFailStore = new Map<string, { count: number; lockUntil: number }>();
const pinResetFailStore = new Map<string, { count: number; lockUntil: number }>();

const recentWebhookLogs: Array<{
  eventId: string;
  event: string;
  orderId?: string;
  paymentId?: string;
  status: string;
  receivedAt: string;
}> = [];

interface AuthenticatedUser {
  uid: string;
  phoneNumber?: string;
  name?: string;
  source: 'pin' | 'firebase';
  firebaseUid?: string;
  firebaseIdToken?: string;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

function signPinSessionToken(phone: string, name?: string, email?: string): string {
  const now = Date.now();
  const payload = {
    phone,
    name: name ? name.slice(0, 100) : undefined,
    email: email ? email.slice(0, 160) : undefined,
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
  return `zks_${payloadB64}.${sigB64}`;
}

function verifyPinSessionToken(
  token: string | undefined
): { phone: string; name?: string; email?: string } | null {
  if (!token || !token.startsWith('zks_') || token.length > 1024) {
    return null;
  }
  const body = token.slice(4);
  const dotIdx = body.indexOf('.');
  if (dotIdx <= 0) return null;

  const payloadB64 = body.slice(0, dotIdx);
  const providedSig = body.slice(dotIdx + 1);
  if (!payloadB64 || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');

  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  const providedBuf = Buffer.from(providedSig, 'utf8');
  if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      phone?: unknown;
      name?: unknown;
      email?: unknown;
      exp?: unknown;
    };
    if (
      typeof parsed.phone !== 'string' ||
      !/^\+91[6-9]\d{9}$/.test(parsed.phone) ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }
    return {
      phone: parsed.phone,
      name: typeof parsed.name === 'string' ? parsed.name : undefined,
      email: typeof parsed.email === 'string' ? parsed.email : undefined,
    };
  } catch {
    return null;
  }
}

const ADMIN_SCRYPT_SLOTS: ReadonlyArray<{
  slot: 1 | 2;
  salt: string;
  hashHex: string;
}> = [
  {
    slot: 1,
    salt: '3e90421d2235636820bcd8d3cb0d720c',
    hashHex:
      '183416f6dc729f2096fcc425fb06805d530639f39ccd638934a0c2c20defca3560744dc08a2eb27a64207c3e1d08f0c43266dab50f8d1afa6743a3ed1600bd5d',
  },
  {
    slot: 2,
    salt: '8e9063b7637567bb84f18eff063be5e0',
    hashHex:
      'efb0c0a1f4858edfb451f16241e767764cc93897a3368f76e2b332bb1847e2402ced7ac86f18d2f084bd462542cb708ada1b950606896280d15b443f7845b999',
  },
];

function timingSafeHexEqual(hexA: string, hexB: string): boolean {
  const bufA = Buffer.from(hexA, 'hex');
  const bufB = Buffer.from(hexB, 'hex');
  return bufA.length === bufB.length && bufA.length > 0 && crypto.timingSafeEqual(bufA, bufB);
}

function timingSafeSha256Equal(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function verifyAdminPasswordCredential(
  candidate: string
): { matched: true; slot: 1 | 2; envOverride: boolean } | { matched: false } {
  const envKey1 = process.env.ADMIN_LOCK_KEY_1?.trim() || '';
  const envKey2 = process.env.ADMIN_LOCK_KEY_2?.trim() || '';

  const slot1 = ADMIN_SCRYPT_SLOTS[0];
  const matchesSlot1 = timingSafeHexEqual(
    crypto.scryptSync(candidate, slot1.salt, 64).toString('hex'),
    slot1.hashHex
  );
  if (envKey1) {
    if (timingSafeSha256Equal(candidate, envKey1)) {
      return { matched: true, slot: 1, envOverride: !matchesSlot1 };
    }
  } else if (matchesSlot1) {
    return { matched: true, slot: 1, envOverride: false };
  }

  const slot2 = ADMIN_SCRYPT_SLOTS[1];
  const matchesSlot2 = timingSafeHexEqual(
    crypto.scryptSync(candidate, slot2.salt, 64).toString('hex'),
    slot2.hashHex
  );
  if (envKey2) {
    if (timingSafeSha256Equal(candidate, envKey2)) {
      return { matched: true, slot: 2, envOverride: !matchesSlot2 };
    }
  } else if (matchesSlot2) {
    return { matched: true, slot: 2, envOverride: false };
  }

  return { matched: false };
}

const ALLOWED_ADMIN_SESSION_ROLES: ReadonlySet<AdminRole> = new Set([
  'super_admin',
  'admin',
  'manager',
  'accounting_staff',
  'ca_reviewer',
]);

function signAdminSessionToken(
  input:
    | string
    | { uid: string; role?: AdminRole; displayName?: string; teamMemberId?: string }
): {
  token: string;
  sessionId: string;
  expiresAt: number;
} {
  const uid = typeof input === 'string' ? input : input.uid;
  const role: AdminRole =
    typeof input === 'string' ? 'super_admin' : input.role || 'super_admin';
  const now = Date.now();
  const sessionId = crypto.randomUUID();
  const expiresAt = now + SESSION_TTL_MS;
  const payload = {
    uid,
    jti: sessionId,
    role,
    ...(typeof input !== 'string' && input.displayName ? { displayName: input.displayName.slice(0, 100) } : {}),
    ...(typeof input !== 'string' && input.teamMemberId ? { teamMemberId: input.teamMemberId.slice(0, 128) } : {}),
    iat: now,
    exp: expiresAt,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`admin:${payloadB64}`)
    .digest('base64url');
  return { token: `zka_${payloadB64}.${sigB64}`, sessionId, expiresAt };
}

function verifyAdminSessionToken(
  token: string | undefined
): AccountingAuthSession | null {
  if (!token || !token.startsWith('zka_') || token.length > 1200) {
    return null;
  }
  const body = token.slice(4);
  const dotIdx = body.indexOf('.');
  if (dotIdx <= 0) return null;

  const payloadB64 = body.slice(0, dotIdx);
  const providedSig = body.slice(dotIdx + 1);
  if (!payloadB64 || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`admin:${payloadB64}`)
    .digest('base64url');

  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  const providedBuf = Buffer.from(providedSig, 'utf8');
  if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      uid?: unknown;
      jti?: unknown;
      role?: unknown;
      displayName?: unknown;
      teamMemberId?: unknown;
      exp?: unknown;
    };
    const role = typeof parsed.role === 'string' && ALLOWED_ADMIN_SESSION_ROLES.has(parsed.role as AdminRole)
      ? (parsed.role as AdminRole)
      : null;
    if (
      typeof parsed.uid !== 'string' ||
      !SAFE_ID_REGEX.test(parsed.uid) ||
      typeof parsed.jti !== 'string' ||
      !isAdminSessionActive(parsed.jti) ||
      !role ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }
    return {
      uid: parsed.uid,
      sessionId: parsed.jti,
      role,
      displayName: typeof parsed.displayName === 'string' ? parsed.displayName : undefined,
      teamMemberId: typeof parsed.teamMemberId === 'string' ? parsed.teamMemberId : undefined,
    };
  } catch {
    return null;
  }
}

function isSameOriginRequest(req: express.Request): boolean {
  const customHeader = req.headers['x-requested-with'];
  const originHeader = req.headers.origin;
  const hostHeader = (req.headers['x-forwarded-host'] || req.headers.host || '')
    .toString()
    .split(',')[0]
    .trim()
    .toLowerCase();

  if (typeof originHeader === 'string' && originHeader) {
    try {
      const originHost = new URL(originHeader).host.toLowerCase();
      if (hostHeader && originHost === hostHeader) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return customHeader === 'XMLHttpRequest';
}

async function verifyFirebaseBearerToken(idToken: string): Promise<AuthenticatedUser | null> {
  if (!idToken || idToken.length > 4096 || !firebaseConfig.apiKey) {
    return null;
  }
  try {
    const response = await fetchWithServerTimeout(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      },
      4500
    );
    if (!response.ok) {
      return null;
    }
    const data = (await response.json()) as {
      users?: Array<{ localId?: string; phoneNumber?: string }>;
    };
    const user = data.users?.[0];
    if (!user?.localId) {
      return null;
    }
    return {
      uid: user.localId,
      phoneNumber: user.phoneNumber,
      source: 'firebase',
    };
  } catch {
    return null;
  }
}

async function verifyRequestAuth(req: express.Request): Promise<AuthenticatedUser | null> {
  const fbHeader = req.headers['x-firebase-auth'];
  const fbTokenFromHeader =
    typeof fbHeader === 'string' && fbHeader.trim() ? fbHeader.trim() : undefined;
  const fbUserFromHeader = fbTokenFromHeader
    ? await verifyFirebaseBearerToken(fbTokenFromHeader)
    : null;

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token.startsWith('zks_')) {
      const pinSession = verifyPinSessionToken(token);
      if (pinSession) {
        return {
          uid: fbUserFromHeader?.uid || pinSession.phone,
          phoneNumber: pinSession.phone,
          name: pinSession.name,
          source: 'pin',
          firebaseUid: fbUserFromHeader?.uid,
          firebaseIdToken: fbTokenFromHeader,
        };
      }
      if (fbUserFromHeader) {
        console.warn(
          '[AuthFallback] Pin session token failed HMAC check; continuing with verified X-Firebase-Auth session.'
        );
        return {
          ...fbUserFromHeader,
          firebaseUid: fbUserFromHeader.uid,
          firebaseIdToken: fbTokenFromHeader,
        };
      }
      return null;
    }
    const fbUser = await verifyFirebaseBearerToken(token);
    if (fbUser) {
      return {
        ...fbUser,
        firebaseUid: fbUser.uid,
        firebaseIdToken: token,
      };
    }
  }

  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase());
    if (isMutating && !isSameOriginRequest(req)) {
      return null;
    }
    const pinSession = verifyPinSessionToken(cookieToken);
    if (pinSession) {
      return {
        uid: fbUserFromHeader?.uid || pinSession.phone,
        phoneNumber: pinSession.phone,
        name: pinSession.name,
        source: 'pin',
        firebaseUid: fbUserFromHeader?.uid,
        firebaseIdToken: fbTokenFromHeader,
      };
    }
  }

  if (fbUserFromHeader) {
    return {
      ...fbUserFromHeader,
      firebaseUid: fbUserFromHeader.uid,
      firebaseIdToken: fbTokenFromHeader,
    };
  }

  return null;
}

function verifyAdminRequest(req: express.Request): AccountingAuthSession | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer zka_')) {
    const token = authHeader.slice(7).trim();
    const verified = verifyAdminSessionToken(token);
    if (verified) return verified;
  }

  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[ADMIN_COOKIE_NAME];
  if (cookieToken) {
    const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase());
    if (isMutating && !isSameOriginRequest(req)) {
      return null;
    }
    const verified = verifyAdminSessionToken(cookieToken);
    if (verified) return verified;
  }

  return null;
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower === '169.254.169.254' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  if (/^10\./.test(lower) || /^192\.168\./.test(lower)) {
    return true;
  }
  const match172 = lower.match(/^172\.(\d+)\./);
  if (match172) {
    const second = Number(match172[1]);
    if (second >= 16 && second <= 31) {
      return true;
    }
  }
  return false;
}

function validateSafeWebhookUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') {
      return null;
    }
    if (isPrivateOrLocalHostname(parsed.hostname)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function normalizeIndianMobile(rawMobile: string): string | null {
  const digits = rawMobile.replace(/\D/g, '');
  if (digits.length === 10 && /^[6-9]\d{9}$/.test(digits)) {
    return `91${digits}`;
  }
  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]\d{9}$/.test(digits.slice(2))) {
    return digits;
  }
  return null;
}

type RestFsVal = {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  timestampValue?: string;
};

function getFirestorePaths() {
  const projectId = firebaseConfig.projectId || '';
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const docRoot = `projects/${projectId}/databases/${databaseId}/documents`;
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents`;
  const commitUrl = `${baseUrl}:commit`;
  return { projectId, databaseId, docRoot, baseUrl, commitUrl };
}

function unwrapRestFsFields(fields?: Record<string, RestFsVal>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    if (v.stringValue !== undefined) out[k] = v.stringValue;
    else if (v.integerValue !== undefined) out[k] = Number(v.integerValue);
    else if (v.doubleValue !== undefined) out[k] = Number(v.doubleValue);
    else if (v.booleanValue !== undefined) out[k] = v.booleanValue;
    else if (v.timestampValue !== undefined) out[k] = v.timestampValue;
  }
  return out;
}

function formatFirestoreRestError(status: number, rawText: string): string {
  const trimmed = (rawText || '').trim();
  if (trimmed) {
    try {
      const parsed = JSON.parse(trimmed) as {
        error?: { code?: number; status?: string; message?: string };
      };
      if (parsed?.error && typeof parsed.error === 'object') {
        const code = typeof parsed.error.code === 'number' ? parsed.error.code : status;
        const errStatus = typeof parsed.error.status === 'string' ? parsed.error.status.trim() : '';
        const message =
          typeof parsed.error.message === 'string'
            ? parsed.error.message.replace(/\s+/g, ' ').trim()
            : '';
        return `${code}${errStatus ? ` ${errStatus}` : ''}${message ? `: ${message}` : ''}`.slice(
          0,
          260
        );
      }
    } catch {
      // Fall back to flattened text
    }
    return trimmed.replace(/\s+/g, ' ').slice(0, 260);
  }
  return `HTTP ${status} Firestore error`;
}

async function fsGetDocument(bearerToken: string, relativePath: string): Promise<{
  ok: boolean;
  status: number;
  data: Record<string, unknown>;
  updateTime?: string;
  error?: string;
}> {
  const { projectId, baseUrl } = getFirestorePaths();
  if (!projectId) {
    return { ok: false, status: 500, data: {}, error: 'Firebase project configuration missing.' };
  }
  const cleanRel = relativePath.replace(/^\/+/, '');
  try {
    const res = await fetchWithServerTimeout(
      `${baseUrl}/${cleanRel}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${bearerToken}` },
      },
      5500
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        status: res.status,
        data: {},
        error: formatFirestoreRestError(res.status, errText),
      };
    }
    const json = (await res.json()) as {
      fields?: Record<string, RestFsVal>;
      updateTime?: string;
    };
    return {
      ok: true,
      status: 200,
      data: unwrapRestFsFields(json.fields),
      updateTime: typeof json.updateTime === 'string' ? json.updateTime : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      status: 504,
      data: {},
      error: err instanceof Error ? err.message.replace(/\s+/g, ' ').slice(0, 200) : 'Firestore read timed out.',
    };
  }
}

async function fsCommitWrites(
  bearerToken: string,
  writes: Array<Record<string, unknown>>
): Promise<{ ok: boolean; status: number; error?: string }> {
  const { projectId, commitUrl } = getFirestorePaths();
  if (!projectId) {
    return { ok: false, status: 500, error: 'Firebase project configuration missing.' };
  }
  try {
    const res = await fetchWithServerTimeout(
      commitUrl,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${bearerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ writes }),
      },
      6000
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        status: res.status,
        error: formatFirestoreRestError(res.status, errText),
      };
    }
    return { ok: true, status: 200 };
  } catch (err) {
    return {
      ok: false,
      status: 504,
      error: err instanceof Error ? err.message.replace(/\s+/g, ' ').slice(0, 220) : 'Firestore write timed out.',
    };
  }
}

export function createApiApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Normalize Netlify Functions proxy prefix (/.netlify/functions/api/* or stripped prefix -> /api/*)
  app.use((req, _res, next) => {
    if (req.url.startsWith('/.netlify/functions/api')) {
      const stripped = req.url.slice('/.netlify/functions/api'.length);
      if (!stripped || stripped === '/') {
        req.url = '/api';
      } else if (stripped.startsWith('/api')) {
        req.url = stripped;
      } else {
        req.url = `/api${stripped.startsWith('/') ? stripped : `/${stripped}`}`;
      }
    } else if (
      !req.url.startsWith('/api/') &&
      req.url !== '/api' &&
      /^\/(accounting|ads|admin\/(unlock|lock|session|orders|customers|upload-authorize|ads)|auth|orders\/(challenge|prepare)|payments|security|support|health|config|media\/report-error|create-order|verify-payment|webhook)(\/|\?|$)/.test(
        req.url
      )
    ) {
      req.url = `/api${req.url}`;
    }
    next();
  });

  const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.NETLIFY);

  // HTTP security headers & Content-Security-Policy (compatible with Razorpay, Firebase, & AI Studio preview)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (isProd) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    const scriptSrc = isProd
      ? "script-src 'self' 'unsafe-inline' https://checkout.razorpay.com https://*.razorpay.com https://apis.google.com https://www.google.com https://www.gstatic.com"
      : "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://checkout.razorpay.com https://*.razorpay.com https://apis.google.com https://www.google.com https://www.gstatic.com";
    const connectSrc = isProd
      ? "connect-src 'self' blob: https://*.googleapis.com https://firebasestorage.googleapis.com https://*.firebasestorage.app https://*.firebaseio.com wss://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://api.razorpay.com https://lumberjack.razorpay.com https://checkout.razorpay.com https://*.razorpay.com https://www.google.com https://www.gstatic.com"
      : "connect-src 'self' blob: ws: wss: https://*.googleapis.com https://firebasestorage.googleapis.com https://*.firebasestorage.app https://*.firebaseio.com wss://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://api.razorpay.com https://lumberjack.razorpay.com https://checkout.razorpay.com https://*.razorpay.com https://www.google.com https://www.gstatic.com";

    const cspDirectives = [
      "default-src 'self'",
      scriptSrc,
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' data: blob: https:",
      "media-src 'self' data: blob: https://*.googleapis.com https://firebasestorage.googleapis.com https://*.firebasestorage.app https:",
      connectSrc,
      "frame-src 'self' blob: https://api.razorpay.com https://checkout.razorpay.com https://*.razorpay.com https://*.firebaseapp.com https://www.google.com https://recaptcha.google.com",
      "object-src 'none'",
      "base-uri 'self'",
    ].join('; ');
    res.setHeader('Content-Security-Policy', cspDirectives);
    next();
  });

  // Strict same-origin CORS guard on /api routes (allows server-to-server Razorpay webhook)
  app.use('/api', (req, res, next) => {
    if (req.path === '/payments/webhook' || req.path === '/webhook') {
      next();
      return;
    }
    const originHeader = req.headers.origin;
    if (typeof originHeader === 'string' && originHeader) {
      const hostHeader = (req.headers['x-forwarded-host'] || req.headers.host || '')
        .toString()
        .split(',')[0]
        .trim()
        .toLowerCase();
      try {
        const originHost = new URL(originHeader).host.toLowerCase();
        if (!hostHeader || originHost !== hostHeader) {
          logSecurityEvent({
            req,
            category: 'api',
            eventType: 'CORS_CROSS_ORIGIN_BLOCKED',
            severity: 'warning',
            endpoint: req.originalUrl,
            actionTaken: `Blocked cross-origin API request from ${originHeader}`,
            result: 'Rejected (HTTP 403)',
            suspicious: true,
          });
          res.status(403).json({ error: 'Cross-origin API access is forbidden.' });
          return;
        }
      } catch {
        res.status(403).json({ error: 'Malformed request origin.' });
        return;
      }
    }
    next();
  });

  // Global API rate limiter
  app.use('/api', apiRateLimiterMiddleware);

  // Accounting upload / OCR / PDF vault routes need up to 16 MB JSON payload for base64 documents
  app.use(
    ['/api/accounting/documents/upload', '/api/accounting/purchase-bills/ocr', '/api/accounting/reports'],
    express.json({ limit: '16mb' })
  );

  // Capture raw body strictly for Razorpay webhook HMAC verification
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  const accountingDeps: AccountingRouteDeps = {
    getFirestorePaths,
    verifyAdminRequest,
    verifyFirebaseBearerToken,
    isSameOriginRequest,
    signAdminSessionToken,
    recordAdminSuccessfulLogin,
    checkAdminLockout,
    recordAdminFailedAttempt,
    getTrustedClientMeta,
    logSecurityEvent: (params) =>
      logSecurityEvent(params as Parameters<typeof logSecurityEvent>[0]),
    lockoutMessage: LOCKOUT_PRIMARY_MESSAGE,
    cybercrimeMessage: CYBERCRIME_WARNING_MESSAGE,
    lockoutMs: ADMIN_LOCKOUT_MS,
    sessionTtlMs: SESSION_TTL_MS,
    adminCookieName: ADMIN_COOKIE_NAME,
  };

  async function resolveAdminSessionWithFirestoreFallback(
    req: express.Request,
    options?: {
      allowedRoles?: readonly AdminRole[];
      requireFirebaseToken?: boolean;
    }
  ): Promise<
    | { ok: true; session: AccountingAuthSession; fbToken: string }
    | { ok: false; status: number; error: string }
  > {
    const fbHeader = req.headers['x-firebase-auth'];
    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const bearerFallback =
      authHeader.startsWith('Bearer ') && !authHeader.startsWith('Bearer zka_')
        ? authHeader.slice(7).trim()
        : '';
    const fbToken = (typeof fbHeader === 'string' && fbHeader.trim()) || bearerFallback;
    const fbUser = fbToken ? await verifyFirebaseBearerToken(fbToken) : null;

    let session = verifyAdminRequest(req);
    if (session && fbToken && (!fbUser?.uid || fbUser.uid !== session.uid)) {
      session = null;
    }
    if (session && options?.requireFirebaseToken && (!fbUser?.uid || fbUser.uid !== session.uid)) {
      session = null;
    }

    // Continuity fallback across dev server restarts & serverless cold starts:
    // Verify the Firebase ID token + active admins/{uid} entry directly in Firestore.
    if (!session) {
      const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase());
      if (isMutating && !isSameOriginRequest(req)) {
        return { ok: false, status: 403, error: 'Invalid request origin.' };
      }
      if (!fbUser?.uid || !SAFE_ID_REGEX.test(fbUser.uid)) {
        return { ok: false, status: 401, error: 'Authorised admin session is required.' };
      }
      const adminDoc = await fsGetDocument(fbToken, `admins/${encodeURIComponent(fbUser.uid)}`);
      const docRole = typeof adminDoc.data.role === 'string' ? adminDoc.data.role : '';
      if (
        adminDoc.ok &&
        adminDoc.data.active === true &&
        (!adminDoc.data.uid || adminDoc.data.uid === fbUser.uid) &&
        ALLOWED_ADMIN_SESSION_ROLES.has(docRole as AdminRole)
      ) {
        session = {
          uid: fbUser.uid,
          sessionId: `fs_${fbUser.uid.slice(0, 12)}`,
          role: docRole as AdminRole,
          displayName: typeof adminDoc.data.name === 'string' ? adminDoc.data.name : 'Admin',
          teamMemberId:
            typeof adminDoc.data.teamMemberId === 'string' ? adminDoc.data.teamMemberId : undefined,
        };
      }
    }

    if (!session) {
      return { ok: false, status: 401, error: 'Authorised admin session is required.' };
    }

    if (options?.allowedRoles && !options.allowedRoles.includes(session.role)) {
      return {
        ok: false,
        status: 403,
        error: 'Operational Administrator role is required for this endpoint.',
      };
    }

    if (options?.requireFirebaseToken && (!fbToken || !fbUser?.uid || fbUser.uid !== session.uid)) {
      return {
        ok: false,
        status: 401,
        error: 'Valid Firebase admin authentication header is required.',
      };
    }

    return { ok: true, session, fbToken };
  }

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', brand: 'ZAIKORA KITCHENS' });
  });

  app.get('/api/config/status', (_req, res) => {
    const rzp = getRazorpayRuntimeConfig();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      razorpayConfigured: rzp.razorpayConfigured && !rzp.blockedTestInProd,
      razorpayWebhookConfigured: rzp.razorpayWebhookConfigured,
      razorpayMode: rzp.razorpayMode,
      isProductionEnv: rzp.isProductionEnv,
    });
  });

  // --- Zero-Cost Mobile Number + 4-Digit PIN Authentication ---

  app.get('/api/auth/session', (req, res) => {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer zks_')) {
      const token = authHeader.slice(7).trim();
      const verified = verifyPinSessionToken(token);
      if (verified) {
        res.json({
          authenticated: true,
          phone: verified.phone,
          name: verified.name || null,
          email: verified.email || null,
          sessionToken: token,
        });
        return;
      }
    }

    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME];
    if (cookieToken) {
      const verified = verifyPinSessionToken(cookieToken);
      if (verified) {
        res.json({
          authenticated: true,
          phone: verified.phone,
          name: verified.name || null,
          email: verified.email || null,
          sessionToken: cookieToken,
        });
        return;
      }
    }

    res.json({ authenticated: false, phone: null, name: null, email: null, sessionToken: null });
  });

  app.post('/api/auth/logout', (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      path: '/',
    });
    res.json({ ok: true });
  });

  app.post('/api/auth/pin-login', async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ verified: false, error: 'Firebase session token is required.' });
      return;
    }

    const idToken = authHeader.slice(7).trim();
    const fbUser = await verifyFirebaseBearerToken(idToken);
    if (!fbUser?.uid) {
      res.status(401).json({ verified: false, error: 'Invalid Firebase session token.' });
      return;
    }

    const { mobile, pin, name, email, marketingConsent, mode } = req.body as {
      mobile?: unknown;
      pin?: unknown;
      name?: unknown;
      email?: unknown;
      marketingConsent?: unknown;
      mode?: unknown;
    };

    const requestedMode = mode === 'register' || mode === 'login' ? mode : 'auto';

    if (typeof mobile !== 'string' || typeof pin !== 'string') {
      res.status(400).json({
        verified: false,
        error: 'Valid +91 mobile number and 4-digit password are required.',
      });
      return;
    }

    const normalizedMobile = normalizeIndianMobile(mobile);
    if (!normalizedMobile) {
      res.status(400).json({
        verified: false,
        error: 'Please enter a valid 10-digit Indian mobile number starting with 6–9.',
      });
      return;
    }

    const cleanPin = pin.replace(/\D/g, '');
    if (!/^\d{4}$/.test(cleanPin)) {
      res.status(400).json({
        verified: false,
        error: 'Please enter a 4-digit numeric account password.',
      });
      return;
    }

    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase().slice(0, 160) : '';
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    if (cleanEmail && !emailPattern.test(cleanEmail)) {
      res.status(400).json({
        verified: false,
        error: 'Please enter a valid email address.',
      });
      return;
    }

    const cleanMarketingConsent = typeof marketingConsent === 'boolean' ? marketingConsent : false;

    const failState = pinFailStore.get(normalizedMobile);
    if (failState && failState.lockUntil > Date.now()) {
      const waitSec = Math.ceil((failState.lockUntil - Date.now()) / 1000);
      res.status(429).json({
        verified: false,
        error: `Too many incorrect password attempts. Please wait ${waitSec} seconds and try again.`,
      });
      return;
    }

    const projectId = firebaseConfig.projectId;
    const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
    if (!projectId) {
      res.status(500).json({ verified: false, error: 'Firebase project configuration missing.' });
      return;
    }

    const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/phone_accounts/${encodeURIComponent(normalizedMobile)}`;
    const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents:commit`;
    const docResourcePath = `projects/${projectId}/databases/${databaseId}/documents/phone_accounts/${normalizedMobile}`;
    const e164Phone = `+${normalizedMobile}`;
    const cleanInputName = typeof name === 'string' ? name.trim().slice(0, 100) : '';

    try {
      const getRes = await fetch(docUrl, {
        method: 'GET',
        headers: { Authorization: `Bearer ${idToken}` },
      });

      if (getRes.status === 404) {
        if (requestedMode === 'login') {
          res.status(404).json({
            verified: false,
            accountNotFound: true,
            error: `No account found for ${e164Phone}. Please select Create Account to register.`,
          });
          return;
        }
        if (!cleanInputName) {
          res.status(400).json({
            verified: false,
            requiresName: true,
            error: 'Please enter your full name to create your account.',
          });
          return;
        }
        if (requestedMode === 'register' && !cleanEmail) {
          res.status(400).json({
            verified: false,
            error: 'Please enter a valid email address to create your account.',
          });
          return;
        }

        const pinSalt = crypto.randomBytes(16).toString('hex');
        const pinHash = crypto.scryptSync(cleanPin, pinSalt, 32).toString('hex');

        const createFields: Record<string, unknown> = {
          phoneId: { stringValue: normalizedMobile },
          phone: { stringValue: e164Phone },
          name: { stringValue: cleanInputName },
          marketingConsent: { booleanValue: cleanMarketingConsent },
          pinSalt: { stringValue: pinSalt },
          pinHash: { stringValue: pinHash },
          lastUid: { stringValue: fbUser.uid },
          loginCount: { integerValue: '1' },
          orderCount: { integerValue: '0' },
        };
        if (cleanEmail) {
          createFields.email = { stringValue: cleanEmail };
        }

        const createCommitRes = await fetch(commitUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${idToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            writes: [
              {
                currentDocument: { exists: false },
                update: {
                  name: docResourcePath,
                  fields: createFields,
                },
                updateTransforms: [
                  { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                  { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
                ],
              },
            ],
          }),
        });

        if (!createCommitRes.ok) {
          const errText = await createCommitRes.text();
          res.status(500).json({
            verified: false,
            error: `Unable to save account to Firestore: ${errText.slice(0, 180)}`,
          });
          return;
        }

        pinFailStore.delete(normalizedMobile);
        const sessionToken = signPinSessionToken(e164Phone, cleanInputName, cleanEmail || undefined);
        res.cookie(SESSION_COOKIE_NAME, sessionToken, {
          httpOnly: true,
          secure: true,
          sameSite: 'none',
          partitioned: true,
          maxAge: SESSION_TTL_MS,
          path: '/',
        });

        res.json({
          verified: true,
          mode: 'registered',
          phone: e164Phone,
          name: cleanInputName,
          email: cleanEmail || undefined,
          marketingConsent: cleanMarketingConsent,
          loginCount: 1,
          orderCount: 0,
          sessionToken,
        });
        return;
      }

      if (!getRes.ok) {
        const errText = await getRes.text();
        res.status(502).json({
          verified: false,
          error: `Unable to verify account in Firestore: ${errText.slice(0, 180)}`,
        });
        return;
      }

      if (requestedMode === 'register') {
        res.status(409).json({
          verified: false,
          accountExists: true,
          error: `An account already exists for ${e164Phone}. Please switch to Sign In and enter your 4-digit password.`,
        });
        return;
      }

      const existingDoc = (await getRes.json()) as {
        fields?: Record<
          string,
          { stringValue?: string; integerValue?: string; booleanValue?: boolean }
        >;
      };
      const fields = existingDoc.fields || {};
      const storedSalt = fields.pinSalt?.stringValue || '';
      const storedHash = fields.pinHash?.stringValue || '';
      const storedName = fields.name?.stringValue || 'ZAIKORA Customer';
      const storedEmail = fields.email?.stringValue || '';
      const storedMarketingConsent =
        typeof fields.marketingConsent?.booleanValue === 'boolean'
          ? fields.marketingConsent.booleanValue
          : false;
      const existingLoginCount = Number(fields.loginCount?.integerValue || '1');
      const existingOrderCount = Number(fields.orderCount?.integerValue || '0');

      const candidateBuf = crypto.scryptSync(cleanPin, storedSalt, 32);
      const expectedBuf = Buffer.from(storedHash, 'hex');
      const isMatch =
        storedSalt.length >= 16 &&
        storedHash.length >= 32 &&
        candidateBuf.length === expectedBuf.length &&
        crypto.timingSafeEqual(candidateBuf, expectedBuf);

      if (!isMatch) {
        const nextCount = (failState?.count || 0) + 1;
        logSecurityEvent({
          req,
          category: 'auth',
          eventType: 'CUSTOMER_PIN_FAILED',
          severity: nextCount >= PIN_MAX_ATTEMPTS ? 'warning' : 'info',
          endpoint: '/api/auth/pin-login',
          accountIdentifier: e164Phone,
          actionTaken: 'Rejected incorrect 4-digit customer password',
          result: nextCount >= PIN_MAX_ATTEMPTS ? 'Customer account temporarily locked (60s)' : `Attempt ${nextCount}/${PIN_MAX_ATTEMPTS}`,
          suspicious: nextCount >= PIN_MAX_ATTEMPTS,
        });
        if (nextCount >= PIN_MAX_ATTEMPTS) {
          pinFailStore.set(normalizedMobile, {
            count: nextCount,
            lockUntil: Date.now() + PIN_LOCKOUT_MS,
          });
          res.status(429).json({
            verified: false,
            error: 'Too many incorrect password attempts. Please wait 60 seconds and try again.',
          });
          return;
        }
        pinFailStore.set(normalizedMobile, { count: nextCount, lockUntil: 0 });
        res.status(401).json({
          verified: false,
          error: `Incorrect 4-digit password for ${e164Phone}. Please enter the password you created earlier.`,
        });
        return;
      }

      pinFailStore.delete(normalizedMobile);
      const finalName = cleanInputName || storedName;
      const finalEmail = cleanEmail || storedEmail;
      const nextLoginCount = Math.max(1, existingLoginCount + 1);

      const updateMaskPaths = ['name', 'lastUid', 'loginCount'];
      const updateFields: Record<string, unknown> = {
        name: { stringValue: finalName },
        lastUid: { stringValue: fbUser.uid },
        loginCount: { integerValue: String(nextLoginCount) },
      };
      if (finalEmail) {
        updateMaskPaths.push('email');
        updateFields.email = { stringValue: finalEmail };
      }

      const updateCommitRes = await fetch(commitUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          writes: [
            {
              currentDocument: { exists: true },
              updateMask: {
                fieldPaths: updateMaskPaths,
              },
              update: {
                name: docResourcePath,
                fields: updateFields,
              },
              updateTransforms: [
                { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
              ],
            },
          ],
        }),
      });

      if (!updateCommitRes.ok) {
        const errText = await updateCommitRes.text();
        res.status(502).json({
          verified: false,
          error: `Unable to update login record: ${errText.slice(0, 180)}`,
        });
        return;
      }

      const sessionToken = signPinSessionToken(e164Phone, finalName, finalEmail || undefined);
      res.cookie(SESSION_COOKIE_NAME, sessionToken, {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        partitioned: true,
        maxAge: SESSION_TTL_MS,
        path: '/',
      });

      res.json({
        verified: true,
        mode: 'logged_in',
        phone: e164Phone,
        name: finalName,
        email: finalEmail || undefined,
        marketingConsent: storedMarketingConsent,
        loginCount: nextLoginCount,
        orderCount: existingOrderCount,
        sessionToken,
      });
    } catch (err) {
      res.status(502).json({
        verified: false,
        error: err instanceof Error ? err.message : 'Unable to complete sign in.',
      });
    }
  });

  // Update logged-in customer profile (full name, mobile number, email, marketing consent)
  app.post('/api/auth/update-profile', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ updated: false, error: 'Invalid request origin.' });
      return;
    }

    const authUser = await verifyRequestAuth(req);
    const fbToken = authUser?.firebaseIdToken;
    const fbUid = authUser?.firebaseUid;
    if (!authUser || !authUser.phoneNumber || !fbToken || !fbUid || !SAFE_ID_REGEX.test(fbUid)) {
      res.status(401).json({
        updated: false,
        error: 'Please sign in to your account before editing profile details.',
      });
      return;
    }

    const oldPhoneId = normalizeIndianMobile(authUser.phoneNumber);
    if (!oldPhoneId) {
      res.status(400).json({ updated: false, error: 'Current account mobile number is invalid.' });
      return;
    }

    const { name, mobile, email, marketingConsent } = req.body as {
      name?: unknown;
      mobile?: unknown;
      email?: unknown;
      marketingConsent?: unknown;
    };

    const cleanName = typeof name === 'string' ? name.trim().slice(0, 100) : '';
    if (!cleanName) {
      res.status(400).json({ updated: false, error: 'Full name is required.' });
      return;
    }

    if (typeof mobile !== 'string') {
      res.status(400).json({ updated: false, error: 'Valid +91 mobile number is required.' });
      return;
    }
    const newPhoneId = normalizeIndianMobile(mobile);
    if (!newPhoneId) {
      res.status(400).json({
        updated: false,
        error: 'Please enter a valid 10-digit Indian mobile number starting with 6–9.',
      });
      return;
    }
    const newE164Phone = `+${newPhoneId}`;

    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase().slice(0, 160) : '';
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    if (cleanEmail && !emailPattern.test(cleanEmail)) {
      res.status(400).json({ updated: false, error: 'Please enter a valid email address.' });
      return;
    }

    const projectId = firebaseConfig.projectId;
    const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
    if (!projectId) {
      res.status(500).json({ updated: false, error: 'Firebase project configuration missing.' });
      return;
    }

    const baseDocsUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents`;
    const commitUrl = `${baseDocsUrl}:commit`;
    const oldPhoneUrl = `${baseDocsUrl}/phone_accounts/${encodeURIComponent(oldPhoneId)}`;
    const oldPhoneResourcePath = `projects/${projectId}/databases/${databaseId}/documents/phone_accounts/${oldPhoneId}`;
    const newPhoneUrl = `${baseDocsUrl}/phone_accounts/${encodeURIComponent(newPhoneId)}`;
    const newPhoneResourcePath = `projects/${projectId}/databases/${databaseId}/documents/phone_accounts/${newPhoneId}`;
    const customerUrl = `${baseDocsUrl}/customers/${encodeURIComponent(fbUid)}`;
    const customerResourcePath = `projects/${projectId}/databases/${databaseId}/documents/customers/${fbUid}`;

    try {
      const [oldPhoneRes, customerRes] = await Promise.all([
        fetch(oldPhoneUrl, { method: 'GET', headers: { Authorization: `Bearer ${fbToken}` } }),
        fetch(customerUrl, { method: 'GET', headers: { Authorization: `Bearer ${fbToken}` } }),
      ]);

      if (!oldPhoneRes.ok) {
        res.status(404).json({
          updated: false,
          error: 'Could not locate your current mobile account record. Please sign out and sign in again.',
        });
        return;
      }

      const oldDoc = (await oldPhoneRes.json()) as {
        fields?: Record<
          string,
          { stringValue?: string; integerValue?: string; booleanValue?: boolean }
        >;
      };
      const oldFields = oldDoc.fields || {};
      const pinSalt = oldFields.pinSalt?.stringValue || '';
      const pinHash = oldFields.pinHash?.stringValue || '';
      const existingEmail = oldFields.email?.stringValue || '';
      const existingConsent =
        typeof oldFields.marketingConsent?.booleanValue === 'boolean'
          ? oldFields.marketingConsent.booleanValue
          : false;
      const loginCount = Math.max(1, Number(oldFields.loginCount?.integerValue || '1'));
      const orderCount = Math.max(0, Number(oldFields.orderCount?.integerValue || '0'));

      const finalEmail = cleanEmail || existingEmail;
      const finalConsent =
        typeof marketingConsent === 'boolean' ? marketingConsent : existingConsent;

      const customerExists = customerRes.ok;
      const customerFields: Record<string, unknown> = {
        uid: { stringValue: fbUid },
        phone: { stringValue: newE164Phone },
        name: { stringValue: cleanName },
        marketingConsent: { booleanValue: finalConsent },
      };
      if (finalEmail) {
        customerFields.email = { stringValue: finalEmail };
      }

      const customerWrite = customerExists
        ? {
            currentDocument: { exists: true },
            updateMask: {
              fieldPaths: finalEmail
                ? ['name', 'phone', 'email', 'marketingConsent']
                : ['name', 'phone', 'marketingConsent'],
            },
            update: {
              name: customerResourcePath,
              fields: {
                name: { stringValue: cleanName },
                phone: { stringValue: newE164Phone },
                marketingConsent: { booleanValue: finalConsent },
                ...(finalEmail ? { email: { stringValue: finalEmail } } : {}),
              },
            },
            updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          }
        : {
            currentDocument: { exists: false },
            update: {
              name: customerResourcePath,
              fields: customerFields,
            },
            updateTransforms: [
              { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
          };

      if (newPhoneId === oldPhoneId) {
        const updateMaskPaths = ['name', 'marketingConsent', 'lastUid'];
        const updateFields: Record<string, unknown> = {
          name: { stringValue: cleanName },
          marketingConsent: { booleanValue: finalConsent },
          lastUid: { stringValue: fbUid },
        };
        if (finalEmail) {
          updateMaskPaths.push('email');
          updateFields.email = { stringValue: finalEmail };
        }

        const commitRes = await fetch(commitUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${fbToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            writes: [
              {
                currentDocument: { exists: true },
                updateMask: { fieldPaths: updateMaskPaths },
                update: {
                  name: oldPhoneResourcePath,
                  fields: updateFields,
                },
                updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
              },
              customerWrite,
            ],
          }),
        });

        if (!commitRes.ok) {
          const errText = await commitRes.text();
          res.status(502).json({
            updated: false,
            error: `Unable to update profile in Firestore: ${errText.slice(0, 180)}`,
          });
          return;
        }
      } else {
        const newPhoneCheckRes = await fetch(newPhoneUrl, {
          method: 'GET',
          headers: { Authorization: `Bearer ${fbToken}` },
        });
        if (newPhoneCheckRes.status === 200) {
          res.status(409).json({
            updated: false,
            error: `Mobile number ${newE164Phone} is already registered to another account.`,
          });
          return;
        }
        if (newPhoneCheckRes.status !== 404) {
          const errText = await newPhoneCheckRes.text();
          res.status(502).json({
            updated: false,
            error: `Unable to check availability of ${newE164Phone}: ${errText.slice(0, 160)}`,
          });
          return;
        }

        // Ensure old phone doc lastUid matches current uid so atomic delete satisfies ownership rule
        if (oldFields.lastUid?.stringValue !== fbUid) {
          await fetch(commitUrl, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${fbToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              writes: [
                {
                  currentDocument: { exists: true },
                  updateMask: { fieldPaths: ['lastUid'] },
                  update: {
                    name: oldPhoneResourcePath,
                    fields: { lastUid: { stringValue: fbUid } },
                  },
                  updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
                },
              ],
            }),
          });
        }

        const newPhoneFields: Record<string, unknown> = {
          phoneId: { stringValue: newPhoneId },
          phone: { stringValue: newE164Phone },
          name: { stringValue: cleanName },
          marketingConsent: { booleanValue: finalConsent },
          pinSalt: { stringValue: pinSalt },
          pinHash: { stringValue: pinHash },
          lastUid: { stringValue: fbUid },
          loginCount: { integerValue: String(loginCount) },
          orderCount: { integerValue: String(orderCount) },
        };
        if (finalEmail) {
          newPhoneFields.email = { stringValue: finalEmail };
        }

        const migrateRes = await fetch(commitUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${fbToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            writes: [
              {
                currentDocument: { exists: false },
                update: {
                  name: newPhoneResourcePath,
                  fields: newPhoneFields,
                },
                updateTransforms: [
                  { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                  { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
                ],
              },
              {
                delete: oldPhoneResourcePath,
              },
              customerWrite,
            ],
          }),
        });

        if (!migrateRes.ok) {
          const errText = await migrateRes.text();
          res.status(502).json({
            updated: false,
            error: `Unable to change mobile number in Firestore: ${errText.slice(0, 180)}`,
          });
          return;
        }
      }

      const sessionToken = signPinSessionToken(newE164Phone, cleanName, finalEmail || undefined);
      res.cookie(SESSION_COOKIE_NAME, sessionToken, {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        partitioned: true,
        maxAge: SESSION_TTL_MS,
        path: '/',
      });

      res.json({
        updated: true,
        phone: newE164Phone,
        name: cleanName,
        email: finalEmail || undefined,
        marketingConsent: finalConsent,
        sessionToken,
      });
    } catch (err) {
      res.status(502).json({
        updated: false,
        error: err instanceof Error ? err.message : 'Unable to update profile details.',
      });
    }
  });

  // Forgot 4-digit customer password: verify Mobile + Registered Name + Registered Email and set new 4-digit PIN
  app.post('/api/auth/reset-pin', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ reset: false, error: 'Invalid request origin.' });
      return;
    }

    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ reset: false, error: 'Firebase session token is required.' });
      return;
    }

    const idToken = authHeader.slice(7).trim();
    const fbUser = await verifyFirebaseBearerToken(idToken);
    if (!fbUser?.uid || !SAFE_ID_REGEX.test(fbUser.uid)) {
      res.status(401).json({ reset: false, error: 'Invalid Firebase session token.' });
      return;
    }

    const { mobile, name, email, newPin } = req.body as {
      mobile?: unknown;
      name?: unknown;
      email?: unknown;
      newPin?: unknown;
    };

    if (typeof mobile !== 'string' || typeof newPin !== 'string') {
      res.status(400).json({
        reset: false,
        error: 'Registered +91 mobile number and a new 4-digit password are required.',
      });
      return;
    }

    const normalizedMobile = normalizeIndianMobile(mobile);
    if (!normalizedMobile) {
      res.status(400).json({
        reset: false,
        error: 'Please enter a valid 10-digit Indian mobile number starting with 6–9.',
      });
      return;
    }

    const failState = pinResetFailStore.get(normalizedMobile);
    if (failState && failState.lockUntil > Date.now()) {
      const waitSec = Math.ceil((failState.lockUntil - Date.now()) / 1000);
      res.status(429).json({
        reset: false,
        error: `Too many failed reset attempts. Please wait ${waitSec} seconds or contact ZAIKORA KITCHENS at +91 8970007665.`,
      });
      return;
    }

    const cleanName = typeof name === 'string' ? name.trim().slice(0, 100) : '';
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase().slice(0, 160) : '';
    const cleanNewPin = newPin.replace(/\D/g, '');
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

    if (!cleanName) {
      res.status(400).json({ reset: false, error: 'Please enter your registered full name.' });
      return;
    }
    if (!cleanEmail || !emailPattern.test(cleanEmail)) {
      res.status(400).json({ reset: false, error: 'Please enter your registered email address.' });
      return;
    }
    if (!/^\d{4}$/.test(cleanNewPin)) {
      res.status(400).json({
        reset: false,
        error: 'New account password must be exactly 4 numeric digits.',
      });
      return;
    }

    const projectId = firebaseConfig.projectId;
    const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
    if (!projectId) {
      res.status(500).json({ reset: false, error: 'Firebase project configuration missing.' });
      return;
    }

    const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/phone_accounts/${encodeURIComponent(normalizedMobile)}`;
    const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents:commit`;
    const docResourcePath = `projects/${projectId}/databases/${databaseId}/documents/phone_accounts/${normalizedMobile}`;
    const e164Phone = `+${normalizedMobile}`;

    try {
      const getRes = await fetch(docUrl, {
        method: 'GET',
        headers: { Authorization: `Bearer ${idToken}` },
      });

      if (getRes.status === 404) {
        res.status(404).json({
          reset: false,
          error: `No customer account found for ${e164Phone}. Select Create Account to register.`,
        });
        return;
      }
      if (!getRes.ok) {
        const errText = await getRes.text();
        res.status(502).json({
          reset: false,
          error: `Unable to look up account in Firestore: ${errText.slice(0, 180)}`,
        });
        return;
      }

      const existingDoc = (await getRes.json()) as {
        fields?: Record<
          string,
          { stringValue?: string; integerValue?: string; booleanValue?: boolean }
        >;
      };
      const fields = existingDoc.fields || {};
      const storedName = fields.name?.stringValue || '';
      const storedEmail = (fields.email?.stringValue || '').trim().toLowerCase();
      const storedMarketingConsent =
        typeof fields.marketingConsent?.booleanValue === 'boolean'
          ? fields.marketingConsent.booleanValue
          : false;
      const existingLoginCount = Number(fields.loginCount?.integerValue || '1');
      const existingOrderCount = Number(fields.orderCount?.integerValue || '0');

      if (!storedEmail) {
        res.status(400).json({
          reset: false,
          requiresAdminSupport: true,
          error:
            'This account has no recovery email on file. Please call or WhatsApp +91 8970007665 so ZAIKORA KITCHENS Admin can reset your 4-digit password.',
        });
        return;
      }

      const normName = (v: string) => v.trim().toLowerCase().replace(/\s+/g, ' ');
      const emailMatches = cleanEmail === storedEmail;
      const nameMatches = normName(cleanName) === normName(storedName);

      if (!emailMatches || !nameMatches) {
        const nextCount = (failState?.count || 0) + 1;
        logSecurityEvent({
          req,
          category: 'auth',
          eventType: 'CUSTOMER_PIN_RESET_FAILED',
          severity: nextCount >= PIN_MAX_ATTEMPTS ? 'warning' : 'info',
          endpoint: '/api/auth/reset-pin',
          accountIdentifier: e164Phone,
          actionTaken: 'Rejected customer password reset due to mismatched name or email',
          result: `Attempt ${nextCount}/${PIN_MAX_ATTEMPTS}`,
          suspicious: nextCount >= PIN_MAX_ATTEMPTS,
        });
        if (nextCount >= PIN_MAX_ATTEMPTS) {
          pinResetFailStore.set(normalizedMobile, {
            count: nextCount,
            lockUntil: Date.now() + PIN_LOCKOUT_MS * 2,
          });
          res.status(429).json({
            reset: false,
            error:
              'Too many unsuccessful verification attempts. Please wait 2 minutes or contact +91 8970007665 for Admin reset.',
          });
          return;
        }
        pinResetFailStore.set(normalizedMobile, { count: nextCount, lockUntil: 0 });
        res.status(401).json({
          reset: false,
          error:
            'Full name or email did not match the registered account for this mobile number. Check your details or contact +91 8970007665.',
        });
        return;
      }

      const newSalt = crypto.randomBytes(16).toString('hex');
      const newHash = crypto.scryptSync(cleanNewPin, newSalt, 32).toString('hex');
      const nextLoginCount = Math.max(1, existingLoginCount + 1);

      const updateCommitRes = await fetch(commitUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          writes: [
            {
              currentDocument: { exists: true },
              updateMask: {
                fieldPaths: ['pinSalt', 'pinHash', 'lastUid', 'loginCount'],
              },
              update: {
                name: docResourcePath,
                fields: {
                  pinSalt: { stringValue: newSalt },
                  pinHash: { stringValue: newHash },
                  lastUid: { stringValue: fbUser.uid },
                  loginCount: { integerValue: String(nextLoginCount) },
                },
              },
              updateTransforms: [
                { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
              ],
            },
          ],
        }),
      });

      if (!updateCommitRes.ok) {
        const errText = await updateCommitRes.text();
        res.status(502).json({
          reset: false,
          error: `Unable to reset 4-digit password in Firestore: ${errText.slice(0, 180)}`,
        });
        return;
      }

      pinFailStore.delete(normalizedMobile);
      pinResetFailStore.delete(normalizedMobile);
      logSecurityEvent({
        req,
        category: 'auth',
        eventType: 'CUSTOMER_PIN_RESET_SUCCESS',
        severity: 'info',
        endpoint: '/api/auth/reset-pin',
        accountIdentifier: e164Phone,
        actionTaken: 'Customer reset forgotten 4-digit password using verified registered name & email',
        result: 'Password updated and signed in',
        suspicious: false,
      });

      const sessionToken = signPinSessionToken(e164Phone, storedName, storedEmail);
      res.cookie(SESSION_COOKIE_NAME, sessionToken, {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        partitioned: true,
        maxAge: SESSION_TTL_MS,
        path: '/',
      });

      res.json({
        reset: true,
        verified: true,
        phone: e164Phone,
        name: storedName,
        email: storedEmail,
        marketingConsent: storedMarketingConsent,
        loginCount: nextLoginCount,
        orderCount: existingOrderCount,
        sessionToken,
      });
    } catch (err) {
      res.status(502).json({
        reset: false,
        error: err instanceof Error ? err.message : 'Unable to reset password right now.',
      });
    }
  });

  // Change 4-digit PIN for already logged-in customer (My Account)
  app.post('/api/auth/change-pin', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ changed: false, error: 'Invalid request origin.' });
      return;
    }

    const authUser = await verifyRequestAuth(req);
    const fbToken = authUser?.firebaseIdToken;
    const fbUid = authUser?.firebaseUid;
    if (!authUser || !authUser.phoneNumber || !fbToken || !fbUid || !SAFE_ID_REGEX.test(fbUid)) {
      res.status(401).json({
        changed: false,
        error: 'Please sign in to change your 4-digit account password.',
      });
      return;
    }

    const phoneId = normalizeIndianMobile(authUser.phoneNumber);
    if (!phoneId) {
      res.status(400).json({ changed: false, error: 'Current account mobile number is invalid.' });
      return;
    }

    const { currentPin, newPin } = req.body as { currentPin?: unknown; newPin?: unknown };
    const cleanCurrent = typeof currentPin === 'string' ? currentPin.replace(/\D/g, '') : '';
    const cleanNew = typeof newPin === 'string' ? newPin.replace(/\D/g, '') : '';

    if (!/^\d{4}$/.test(cleanCurrent) || !/^\d{4}$/.test(cleanNew)) {
      res.status(400).json({
        changed: false,
        error: 'Both current and new passwords must be exactly 4 digits.',
      });
      return;
    }

    const projectId = firebaseConfig.projectId;
    const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
    if (!projectId) {
      res.status(500).json({ changed: false, error: 'Firebase project configuration missing.' });
      return;
    }

    const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/phone_accounts/${encodeURIComponent(phoneId)}`;
    const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents:commit`;
    const docResourcePath = `projects/${projectId}/databases/${databaseId}/documents/phone_accounts/${phoneId}`;

    try {
      const getRes = await fetch(docUrl, {
        method: 'GET',
        headers: { Authorization: `Bearer ${fbToken}` },
      });
      if (!getRes.ok) {
        res.status(404).json({ changed: false, error: 'Account record not found.' });
        return;
      }

      const existingDoc = (await getRes.json()) as {
        fields?: Record<string, { stringValue?: string }>;
      };
      const fields = existingDoc.fields || {};
      const storedSalt = fields.pinSalt?.stringValue || '';
      const storedHash = fields.pinHash?.stringValue || '';
      const candidateBuf = crypto.scryptSync(cleanCurrent, storedSalt, 32);
      const expectedBuf = Buffer.from(storedHash, 'hex');
      const isMatch =
        storedSalt.length >= 16 &&
        storedHash.length >= 32 &&
        candidateBuf.length === expectedBuf.length &&
        crypto.timingSafeEqual(candidateBuf, expectedBuf);

      if (!isMatch) {
        res.status(401).json({
          changed: false,
          error: 'Current 4-digit password is incorrect.',
        });
        return;
      }

      const newSalt = crypto.randomBytes(16).toString('hex');
      const newHash = crypto.scryptSync(cleanNew, newSalt, 32).toString('hex');

      const updateRes = await fetch(commitUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${fbToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          writes: [
            {
              currentDocument: { exists: true },
              updateMask: { fieldPaths: ['pinSalt', 'pinHash'] },
              update: {
                name: docResourcePath,
                fields: {
                  pinSalt: { stringValue: newSalt },
                  pinHash: { stringValue: newHash },
                },
              },
              updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            },
          ],
        }),
      });

      if (!updateRes.ok) {
        const errText = await updateRes.text();
        res.status(502).json({
          changed: false,
          error: `Unable to update password: ${errText.slice(0, 180)}`,
        });
        return;
      }

      res.json({ changed: true });
    } catch (err) {
      res.status(502).json({
        changed: false,
        error: err instanceof Error ? err.message : 'Unable to change password.',
      });
    }
  });

  // Admin-assisted Customer 4-Digit Password Reset (Admin Dashboard -> Customers)
  app.post('/api/admin/customers/reset-pin', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ reset: false, error: 'Invalid request origin.' });
      return;
    }

    const resolvedAdmin = await resolveAdminSessionWithFirestoreFallback(req, {
      allowedRoles: ['super_admin', 'admin', 'manager'],
      requireFirebaseToken: true,
    });
    if (resolvedAdmin.ok === false) {
      res.status(resolvedAdmin.status).json({ reset: false, error: resolvedAdmin.error });
      return;
    }
    const adminSession = resolvedAdmin.session;
    const firebaseIdToken = resolvedAdmin.fbToken;

    const { phone, newPin } = req.body as { phone?: unknown; newPin?: unknown };
    const normalizedMobile = typeof phone === 'string' ? normalizeIndianMobile(phone) : null;
    const cleanNewPin = typeof newPin === 'string' ? newPin.replace(/\D/g, '') : '';

    if (!normalizedMobile) {
      res.status(400).json({ reset: false, error: 'Valid +91 customer mobile number required.' });
      return;
    }
    if (!/^\d{4}$/.test(cleanNewPin)) {
      res.status(400).json({ reset: false, error: 'Temporary password must be exactly 4 digits.' });
      return;
    }

    const projectId = firebaseConfig.projectId;
    const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
    if (!projectId) {
      res.status(500).json({ reset: false, error: 'Firebase project configuration missing.' });
      return;
    }

    const baseDocsUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents`;
    const docUrl = `${baseDocsUrl}/phone_accounts/${encodeURIComponent(normalizedMobile)}`;
    const commitUrl = `${baseDocsUrl}:commit`;
    const docResourcePath = `projects/${projectId}/databases/${databaseId}/documents/phone_accounts/${normalizedMobile}`;
    const e164Phone = `+${normalizedMobile}`;

    try {
      const getRes = await fetch(docUrl, {
        method: 'GET',
        headers: { Authorization: `Bearer ${firebaseIdToken}` },
      });
      if (getRes.status === 404) {
        res.status(404).json({
          reset: false,
          error: `No login password record found for ${e164Phone}. Customer may have placed a legacy order without registering a 4-digit PIN yet.`,
        });
        return;
      }
      if (!getRes.ok) {
        const errText = await getRes.text();
        res.status(502).json({
          reset: false,
          error: `Unable to read customer record: ${errText.slice(0, 180)}`,
        });
        return;
      }

      const existingDoc = (await getRes.json()) as {
        fields?: Record<string, { stringValue?: string }>;
      };
      const customerName = existingDoc.fields?.name?.stringValue || 'Customer';
      const newSalt = crypto.randomBytes(16).toString('hex');
      const newHash = crypto.scryptSync(cleanNewPin, newSalt, 32).toString('hex');

      const updateRes = await fetch(commitUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${firebaseIdToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          writes: [
            {
              currentDocument: { exists: true },
              updateMask: { fieldPaths: ['pinSalt', 'pinHash'] },
              update: {
                name: docResourcePath,
                fields: {
                  pinSalt: { stringValue: newSalt },
                  pinHash: { stringValue: newHash },
                },
              },
              updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            },
          ],
        }),
      });

      if (!updateRes.ok) {
        const errText = await updateRes.text();
        res.status(502).json({
          reset: false,
          error: `Unable to update customer password: ${errText.slice(0, 180)}`,
        });
        return;
      }

      pinFailStore.delete(normalizedMobile);
      pinResetFailStore.delete(normalizedMobile);
      logAdminAuditAction({
        req,
        adminUid: adminSession.uid,
        action: 'ADMIN_RESET_CUSTOMER_PIN',
        target: `phone_accounts/${normalizedMobile}`,
        details: `Admin reset 4-digit password for ${customerName} (${e164Phone})`,
      });

      res.json({ reset: true, phone: e164Phone, name: customerName });
    } catch (err) {
      res.status(502).json({
        reset: false,
        error: err instanceof Error ? err.message : 'Unable to reset customer password.',
      });
    }
  });

  // --- Admin Panel Session & 3-Attempt Persistent Lockout Authentication ---

  app.get('/api/admin/session', (req, res) => {
    const verified = verifyAdminRequest(req);
    if (verified) {
      const authHeader = req.headers.authorization;
      const cookies = parseCookies(req.headers.cookie);
      const token =
        authHeader && authHeader.startsWith('Bearer zka_')
          ? authHeader.slice(7).trim()
          : cookies[ADMIN_COOKIE_NAME] || null;
      res.json({
        unlocked: true,
        uid: verified.uid,
        role: verified.role,
        name: verified.displayName || null,
        teamMemberId: verified.teamMemberId || null,
        sessionId: verified.sessionId,
        sessionToken: token,
      });
      return;
    }

    res.json({ unlocked: false, uid: null, role: null, sessionId: null, sessionToken: null });
  });

  app.post('/api/admin/lock', (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
    const existingAdmin = verifyAdminRequest(req);
    if (existingAdmin) {
      revokeAdminSessionById(existingAdmin.sessionId, existingAdmin.uid, req);
    }
    res.clearCookie(ADMIN_COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      path: '/',
    });
    res.json({ unlocked: false });
  });

  app.post('/api/admin/unlock', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ unlocked: false, error: 'Invalid request origin.' });
      return;
    }

    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ unlocked: false, error: 'Firebase session token is required.' });
      return;
    }

    const idToken = authHeader.slice(7).trim();
    const fbUser = await verifyFirebaseBearerToken(idToken);
    if (!fbUser?.uid || !SAFE_ID_REGEX.test(fbUser.uid)) {
      res.status(401).json({ unlocked: false, error: 'Invalid Firebase session token.' });
      return;
    }

    const clientMeta = getTrustedClientMeta(req);
    const lockoutStatus = checkAdminLockout(fbUser.uid, clientMeta.ip);
    if (lockoutStatus.blocked) {
      logSecurityEvent({
        req,
        category: 'auth',
        eventType: 'ADMIN_LOCKED_OUT_ATTEMPT',
        severity: 'critical',
        endpoint: '/api/admin/unlock',
        accountIdentifier: fbUser.uid,
        actionTaken: 'Blocked login attempt during active 3-strike temporary lockout',
        result: `Rejected (HTTP 429, ${lockoutStatus.remainingSeconds}s remaining)`,
        suspicious: true,
      });
      res.status(429).json({
        unlocked: false,
        lockoutActive: true,
        retryAfterSeconds: lockoutStatus.remainingSeconds,
        lockoutMinutes: Math.round(ADMIN_LOCKOUT_MS / 60000),
        error: LOCKOUT_PRIMARY_MESSAGE,
        cybercrimeWarning: CYBERCRIME_WARNING_MESSAGE,
      });
      return;
    }

    const { password } = req.body as { password?: unknown };
    if (typeof password !== 'string') {
      res.status(400).json({ unlocked: false, error: 'Admin password is required.' });
      return;
    }

    const trimmedPassword = password.trim();
    if (trimmedPassword.length < 4 || trimmedPassword.length > 128) {
      res.status(400).json({ unlocked: false, error: 'Admin password must be between 4 and 128 characters.' });
      return;
    }

    const handleFailedPassword = (reason: string) => {
      const outcome = recordAdminFailedAttempt(req, fbUser.uid, reason);
      if (outcome.nowLocked) {
        res.status(429).json({
          unlocked: false,
          lockoutActive: true,
          retryAfterSeconds: Math.round(ADMIN_LOCKOUT_MS / 1000),
          lockoutMinutes: Math.round(ADMIN_LOCKOUT_MS / 60000),
          error: LOCKOUT_PRIMARY_MESSAGE,
          cybercrimeWarning: CYBERCRIME_WARNING_MESSAGE,
        });
        return;
      }
      res.status(401).json({
        unlocked: false,
        lockoutActive: false,
        remainingAttempts: outcome.remainingAttempts,
        error: `Invalid admin password. (${outcome.remainingAttempts} attempt${outcome.remainingAttempts === 1 ? '' : 's'} remaining before temporary lockout.)`,
      });
    };

    const verification = verifyAdminPasswordCredential(trimmedPassword);
    if (!verification.matched) {
      handleFailedPassword('Incorrect admin password entered');
      return;
    }

    const projectId = firebaseConfig.projectId;
    const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
    if (!projectId) {
      res.status(500).json({ unlocked: false, error: 'Firebase project configuration missing.' });
      return;
    }

    const credDigest = verification.envOverride
      ? crypto.createHash('sha256').update(trimmedPassword, 'utf8').digest('hex')
      : crypto
          .createHash('sha256')
          .update(`zaikora-admin-v2:${verification.slot}:${trimmedPassword}`, 'utf8')
          .digest('hex');
    const proofDigest = crypto
      .createHash('sha256')
      .update(`${fbUser.uid}:${credDigest}`, 'utf8')
      .digest('hex');

    const baseFirestore = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}`;
    const commitUrl = `${baseFirestore}/documents:commit`;
    const lockConfigPath = `projects/${projectId}/databases/${databaseId}/documents/admin_lock_config/primary`;
    const adminDocUrl = `${baseFirestore}/documents/admins/${encodeURIComponent(fbUser.uid)}`;
    const adminDocPath = `projects/${projectId}/databases/${databaseId}/documents/admins/${fbUser.uid}`;

    try {
      const existingAdminRes = await fetch(adminDocUrl, {
        method: 'GET',
        headers: { Authorization: `Bearer ${idToken}` },
      });

      if (verification.envOverride) {
        await fetch(commitUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${idToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            writes: [
              {
                update: {
                  name: lockConfigPath,
                  fields: { lockDigest: { stringValue: credDigest } },
                },
                updateTransforms: [
                  { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
                ],
              },
            ],
          }),
        });
      }

      const writeOp =
        existingAdminRes.status === 200
          ? {
              currentDocument: { exists: true },
              updateMask: { fieldPaths: ['name', 'role', 'active', 'proofDigest'] },
              update: {
                name: adminDocPath,
                fields: {
                  name: { stringValue: 'ZAIKORA Admin' },
                  role: { stringValue: 'super_admin' },
                  active: { booleanValue: true },
                  proofDigest: { stringValue: proofDigest },
                },
              },
            }
          : {
              currentDocument: { exists: false },
              update: {
                name: adminDocPath,
                fields: {
                  uid: { stringValue: fbUser.uid },
                  name: { stringValue: 'ZAIKORA Admin' },
                  role: { stringValue: 'super_admin' },
                  active: { booleanValue: true },
                  proofDigest: { stringValue: proofDigest },
                },
              },
              updateTransforms: [
                { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
              ],
            };

      const adminCommitRes = await fetch(commitUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ writes: [writeOp] }),
      });

      if (!adminCommitRes.ok) {
        const errText = await adminCommitRes.text();
        if (adminCommitRes.status === 403 || errText.includes('PERMISSION_DENIED')) {
          handleFailedPassword('Firestore admin proof verification denied');
          return;
        }
        res.status(502).json({
          unlocked: false,
          error: `Unable to authorize admin session in Firestore: ${errText.slice(0, 180)}`,
        });
        return;
      }

      const issued = signAdminSessionToken(fbUser.uid);
      recordAdminSuccessfulLogin(req, fbUser.uid, issued.sessionId, issued.expiresAt);
      res.cookie(ADMIN_COOKIE_NAME, issued.token, {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        partitioned: true,
        maxAge: SESSION_TTL_MS,
        path: '/',
      });

      res.json({
        unlocked: true,
        uid: fbUser.uid,
        sessionId: issued.sessionId,
        sessionToken: issued.token,
      });
    } catch (err) {
      res.status(502).json({
        unlocked: false,
        error: err instanceof Error ? err.message : 'Unable to unlock admin panel.',
      });
    }
  });

  // --- Order Preparation, Idempotency, Anti-Spam Challenge & Review Flagging ---

  app.post('/api/orders/challenge', async (req, res) => {
    const user = await verifyRequestAuth(req);
    if (!user?.firebaseUid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    res.json({ challenge: issueCheckoutChallenge(req) });
  });

  app.post('/api/orders/prepare', async (req, res) => {
    const prepareStartMs = Date.now();
    try {
    const user = await verifyRequestAuth(req);
    if (!user?.firebaseUid) {
      res.status(401).json({ error: 'Please sign in to submit an order.' });
      return;
    }

    const {
      idempotencyKey,
      fulfillmentType,
      deliveryLocationId,
      deliveryCommunity,
      deliveryMode,
      addressSummary,
      totalItemCount,
      items,
      challengeId,
      challengeSolution,
    } = req.body as {
      idempotencyKey?: unknown;
      fulfillmentType?: unknown;
      deliveryLocationId?: unknown;
      deliveryCommunity?: unknown;
      deliveryMode?: unknown;
      addressSummary?: unknown;
      totalItemCount?: unknown;
      items?: unknown;
      challengeId?: unknown;
      challengeSolution?: unknown;
    };

    if (typeof idempotencyKey !== 'string' || !SAFE_ID_REGEX.test(idempotencyKey)) {
      res.status(400).json({ error: 'Valid idempotencyKey is required.' });
      return;
    }

    const cleanFulfillment = fulfillmentType === 'collection' ? 'collection' : 'delivery';
    const cleanAddress = typeof addressSummary === 'string' ? addressSummary.trim().slice(0, 350) : '';
    const itemCount = Number(totalItemCount);
    if (!cleanAddress || !Number.isFinite(itemCount) || itemCount < 1 || !Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Complete order items and delivery/collection details are required.' });
      return;
    }

    const cleanDeliveryLocationId =
      typeof deliveryLocationId === 'string' && deliveryLocationId.trim()
        ? deliveryLocationId.trim().slice(0, 128)
        : undefined;
    const cleanLegacyCommunity: OrderDeliveryCommunity | undefined =
      deliveryCommunity === 'brigade_eldorado' ||
      deliveryCommunity === 'outside_eldorado' ||
      deliveryCommunity === 'collection_gate'
        ? deliveryCommunity
        : undefined;
    const cleanDeliveryMode: DeliveryMode | undefined =
      deliveryMode === 'doorstep' || deliveryMode === 'main_gate' || deliveryMode === 'collection'
        ? deliveryMode
        : undefined;

    const shouldCheckDelivery = Boolean(
      cleanDeliveryLocationId || cleanLegacyCommunity || cleanDeliveryMode || cleanFulfillment === 'collection'
    );

    const parsedItems = items
      .filter((it): it is {
        productId: string;
        productType: string;
        quantity: number;
        selectedFlavour?: string;
        selectedWeightLabel?: string;
        selectedWeightGrams?: number;
        scheduledDeliveryDate?: string;
      } =>
        Boolean(it) &&
        typeof it === 'object' &&
        typeof (it as { productId?: unknown }).productId === 'string' &&
        typeof (it as { quantity?: unknown }).quantity === 'number'
      )
      .slice(0, 100);

    if (parsedItems.length === 0) {
      res.status(400).json({ error: 'Order must include at least one valid item.' });
      return;
    }

    const fingerprint = computeCheckoutFingerprint({
      customerUid: user.firebaseUid,
      fulfillmentType: cleanFulfillment,
      addressSummary: cleanAddress,
      items: parsedItems,
    });

    const projectId = firebaseConfig.projectId;
    const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';

    // Fast-path: check in-memory idempotent replay & run independent Firestore reads in parallel
    const memExisting = getIdempotentOrder(user.firebaseUid, idempotencyKey);
    if (memExisting && memExisting.fingerprint === fingerprint) {
      const openCheck = await checkRestaurantOpenFromFirestore({
        projectId,
        databaseId,
        bearerToken: user.firebaseIdToken,
      });
      if (openCheck.ok === false) {
        res.status(openCheck.status).json({
          ok: false,
          restaurantClosed: openCheck.closed,
          error: openCheck.error,
        });
        return;
      }
      res.json({
        ok: true,
        idempotentReplay: true,
        idempotencyKey,
        orderId: memExisting.orderId,
        paymentId: memExisting.paymentId,
        razorpayOrderId: memExisting.razorpayOrderId || null,
        status: memExisting.status,
        reviewFlagged: false,
        reviewFlagReason: '',
        suspiciousScore: 0,
      });
      return;
    }

    const [openCheck, coverage, prepareSaToken, stockPrecheck] = await Promise.all([
      checkRestaurantOpenFromFirestore({
        projectId,
        databaseId,
        bearerToken: user.firebaseIdToken,
      }),
      shouldCheckDelivery
        ? loadDeliveryCoverageFromFirestore({
            projectId,
            databaseId,
            bearerToken: user.firebaseIdToken,
          })
        : Promise.resolve(null),
      projectId ? getFirebaseServiceAccountAccessToken().catch(() => null) : Promise.resolve(null),
      precheckOrderItemsInventoryFromFirestore({
        projectId,
        databaseId,
        items: parsedItems,
      }),
    ]);

    if (openCheck.ok === false) {
      res.status(openCheck.status).json({
        ok: false,
        restaurantClosed: openCheck.closed,
        error: openCheck.error,
      });
      return;
    }

    if (coverage) {
      const evalResult = evaluateDeliverySelection({
        fulfillmentType: cleanFulfillment,
        requestedLocationId: cleanDeliveryLocationId,
        legacyCommunity:
          cleanLegacyCommunity === 'brigade_eldorado' || cleanLegacyCommunity === 'outside_eldorado'
            ? cleanLegacyCommunity
            : undefined,
        requestedMode: cleanDeliveryMode,
        effectiveSubtotal: Number.MAX_SAFE_INTEGER,
        locations: coverage.locations,
        deliverySettings: coverage.settings,
      });
      if (!evalResult.eligible) {
        res.status(400).json({
          error:
            evalResult.reason ||
            'Selected delivery location or delivery option is currently unavailable.',
        });
        return;
      }
    }

    // Serverless cold-start fallback: check customer's existing Firestore orders by idempotencyKey
    if (projectId) {
      const prepareToken = prepareSaToken || user.firebaseIdToken;
      if (prepareToken) {
        const customerOrdersQuery = await runFirestoreQuery({
          projectId,
          databaseId,
          collectionId: 'orders',
          limit: 25,
          bearerToken: prepareToken,
          fieldFilter: { fieldPath: 'customerId', value: user.firebaseUid },
        }).catch(() => ({ ok: false, status: 500, docs: [] as Array<Record<string, unknown>> }));

        if (customerOrdersQuery.ok) {
          const matchedOrder = customerOrdersQuery.docs.find(
            (docItem) =>
              docItem.idempotencyKey === idempotencyKey &&
              typeof docItem.orderId === 'string' &&
              SAFE_ID_REGEX.test(docItem.orderId) &&
              docItem.status !== 'PAYMENT FAILED' &&
              docItem.status !== 'REJECTED' &&
              docItem.status !== 'Cancelled' &&
              docItem.status !== 'REFUNDED' &&
              docItem.paymentStatus !== 'failed'
          );
          if (matchedOrder && typeof matchedOrder.orderId === 'string') {
            const matchedPaymentId =
              typeof matchedOrder.paymentId === 'string' && SAFE_ID_REGEX.test(matchedOrder.paymentId)
                ? matchedOrder.paymentId
                : `pay_${matchedOrder.orderId}`;
            const matchedRzpOrderId =
              typeof matchedOrder.razorpayOrderId === 'string' && matchedOrder.razorpayOrderId.trim()
                ? matchedOrder.razorpayOrderId.trim()
                : undefined;
            upsertIdempotentOrder({
              customerUid: user.firebaseUid,
              key: idempotencyKey,
              orderId: matchedOrder.orderId,
              paymentId: matchedPaymentId,
              fingerprint,
              razorpayOrderId: matchedRzpOrderId,
              amountRupees: Number(matchedOrder.finalAmount || 0),
              status: String(matchedOrder.status || 'PAYMENT PENDING'),
            });
            res.json({
              ok: true,
              idempotentReplay: true,
              idempotencyKey,
              orderId: matchedOrder.orderId,
              paymentId: matchedPaymentId,
              razorpayOrderId: matchedRzpOrderId || null,
              status: String(matchedOrder.status || 'PAYMENT PENDING'),
              reviewFlagged: Boolean(matchedOrder.reviewFlagged),
              reviewFlagReason: String(matchedOrder.reviewFlagReason || ''),
              suspiciousScore: Number(matchedOrder.suspiciousScore || 0),
            });
            return;
          }
        }
      }
    }

    if (stockPrecheck.ok === false) {
      res.status(stockPrecheck.status).json({ error: stockPrecheck.error });
      return;
    }

    console.info('[OrdersPrepare Timing]', { totalMs: Date.now() - prepareStartMs });

    const rateCheck = checkAndRecordCheckoutRateLimit(req, user.firebaseUid);
    if (!rateCheck.allowed) {
      res.status(rateCheck.status || 429).json({ error: rateCheck.error || 'Too many checkout attempts.' });
      return;
    }

    if (rateCheck.requiresChallenge) {
      const solved =
        typeof challengeId === 'string' &&
        typeof challengeSolution === 'string' &&
        verifyCheckoutChallenge(challengeId, challengeSolution);
      if (!solved) {
        res.status(428).json({
          requiresChallenge: true,
          challenge: issueCheckoutChallenge(req),
          error: 'Automated or burst traffic detected. Please complete the quick verification check.',
        });
        return;
      }
    }

    const orderId = `ZK${Date.now().toString().slice(-6)}${crypto.randomInt(10, 99)}`;
    const paymentId = `pay_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;

    const review = evaluateOrderReviewFlags({
      req,
      customerUid: user.firebaseUid,
      fingerprint,
      totalItemCount: Math.round(itemCount),
      orderId,
    });

    upsertIdempotentOrder({
      customerUid: user.firebaseUid,
      key: idempotencyKey,
      orderId,
      paymentId,
      fingerprint,
      amountRupees: 0,
      status: 'PREPARED',
    });

    res.json({
      ok: true,
      idempotentReplay: false,
      idempotencyKey,
      orderId,
      paymentId,
      reviewFlagged: review.reviewFlagged,
      reviewFlagReason: review.reviewFlagReason,
      suspiciousScore: review.suspiciousScore,
    });
    } catch (err) {
      console.error('[OrdersPrepare Unhandled]', {
        message: err instanceof Error ? err.message : 'Unknown error',
      });
      if (!res.headersSent) {
        res.status(502).json({
          ok: false,
          error: 'Unable to prepare your order right now. Please try again shortly.',
        });
      }
    }
  });

  // --- Razorpay Order & Payment Verification (Server-Calculated Pricing) ---

  async function incrementCouponUsageAfterPayment(
    bearerToken: string,
    couponCode: string
  ): Promise<void> {
    if (!couponCode) return;
    const { docRoot } = getFirestorePaths();
    for (let attempt = 0; attempt < 2; attempt++) {
      const couponDoc = await fsGetDocument(
        bearerToken,
        `coupons/${encodeURIComponent(couponCode)}`
      );
      if (!couponDoc.ok) return;
      const coupon = couponDoc.data;
      const active = coupon.active === true;
      const usageLimit = typeof coupon.usageLimit === 'number' ? coupon.usageLimit : 0;
      const usedCount = typeof coupon.usedCount === 'number' ? coupon.usedCount : 0;
      if (!active || (usageLimit > 0 && usedCount >= usageLimit)) {
        return;
      }
      const commitRes = await fsCommitWrites(bearerToken, [
        {
          currentDocument: couponDoc.updateTime
            ? { updateTime: couponDoc.updateTime }
            : { exists: true },
          updateMask: { fieldPaths: ['usedCount'] },
          update: {
            name: `${docRoot}/coupons/${couponCode}`,
            fields: {
              usedCount: { integerValue: String(usedCount + 1) },
            },
          },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        },
      ]);
      if (commitRes.ok || (commitRes.status !== 409 && commitRes.status !== 412)) {
        return;
      }
    }
  }

  async function finalizeVerifiedPaymentForOrder(params: {
    req: express.Request;
    res: express.Response;
    fbToken: string;
    actorUid: string;
    isAdminActor: boolean;
    orderId: string;
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature?: string;
    skipSignatureCheck?: boolean;
    via: 'verify' | 'reconcile';
  }): Promise<boolean> {
    const {
      req,
      res,
      fbToken,
      actorUid,
      isAdminActor,
      orderId,
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature,
      skipSignatureCheck,
      via,
    } = params;

    const rzpConfig = getRazorpayRuntimeConfig();
    if (!rzpConfig.razorpayConfigured || rzpConfig.blockedTestInProd) {
      res.status(503).json({
        verified: false,
        error: rzpConfig.blockedTestInProd
          ? 'Razorpay test keys (rzp_test_*) are disabled in production. Configure live Razorpay keys.'
          : 'RAZORPAY_KEY_SECRET is not configured on the server.',
      });
      return false;
    }

    const { keySecret } = rzpConfig;

    const expectedOrder = getExpectedOrderPayment(orderId);
    if (expectedOrder) {
      if (
        (!isAdminActor && expectedOrder.customerUid !== actorUid) ||
        (expectedOrder.razorpayOrderId &&
          razorpayOrderId &&
          expectedOrder.razorpayOrderId !== razorpayOrderId)
      ) {
        logSecurityEvent({
          req,
          category: 'payment',
          eventType: 'PAYMENT_ORDER_MISMATCH_BLOCKED',
          severity: 'critical',
          endpoint: req.originalUrl,
          accountIdentifier: actorUid,
          actionTaken: `Blocked mismatched Razorpay order ${razorpayOrderId} for order ${orderId}`,
          result: 'Rejected (HTTP 403)',
          suspicious: true,
          notifyAdmin: true,
        });
        res.status(403).json({
          verified: false,
          error: 'Razorpay order does not match the customer order record.',
        });
        return false;
      }
    }

    const earlyServiceToken = await getFirebaseServiceAccountAccessToken().catch(() => null);
    const activeReadToken = earlyServiceToken || fbToken;

    const existingRecord = getProcessedPayment(razorpayPaymentId);
    if (existingRecord && existingRecord.orderId !== orderId) {
      logSecurityEvent({
        req,
        category: 'payment',
        eventType: 'PAYMENT_REPLAY_BLOCKED',
        severity: 'critical',
        endpoint: req.originalUrl,
        accountIdentifier: actorUid,
        actionTaken: `Blocked duplicate reuse of Razorpay payment ${razorpayPaymentId} on order ${orderId}`,
        result: 'Rejected (HTTP 409)',
        suspicious: true,
        notifyAdmin: true,
      });
      res.status(409).json({
        verified: false,
        error:
          'Duplicate payment detected: this Razorpay payment ID was already used for another order.',
      });
      return false;
    }

    // Serverless cross-instance payment replay guard via Firestore when service account is configured
    if (!existingRecord && earlyServiceToken && firebaseConfig.projectId) {
      const replayQuery = await runFirestoreQuery({
        projectId: firebaseConfig.projectId,
        databaseId: firebaseConfig.firestoreDatabaseId || '(default)',
        collectionId: 'orders',
        limit: 2,
        bearerToken: earlyServiceToken,
        fieldFilter: { fieldPath: 'razorpayPaymentId', value: razorpayPaymentId },
      }).catch(() => ({ ok: false, status: 500, docs: [] as Array<Record<string, unknown>> }));
      if (replayQuery.ok) {
        const conflictDoc = replayQuery.docs.find(
          (docItem) => typeof docItem.orderId === 'string' && docItem.orderId !== orderId
        );
        if (conflictDoc) {
          logSecurityEvent({
            req,
            category: 'payment',
            eventType: 'PAYMENT_REPLAY_BLOCKED',
            severity: 'critical',
            endpoint: req.originalUrl,
            accountIdentifier: actorUid,
            actionTaken: `Blocked duplicate reuse of Razorpay payment ${razorpayPaymentId} on order ${orderId} (already linked to ${String(conflictDoc.orderId)})`,
            result: 'Rejected (HTTP 409)',
            suspicious: true,
            notifyAdmin: true,
          });
          res.status(409).json({
            verified: false,
            error:
              'Duplicate payment detected: this Razorpay payment ID was already used for another order.',
          });
          return false;
        }
      }
    }

    if (!skipSignatureCheck) {
      const expectedSignature = crypto
        .createHmac('sha256', keySecret)
        .update(`${razorpayOrderId}|${razorpayPaymentId}`)
        .digest('hex');

      const expectedBuf = Buffer.from(expectedSignature, 'utf8');
      const providedBuf = Buffer.from(razorpaySignature || '', 'utf8');

      const isSignatureValid =
        expectedBuf.length === providedBuf.length &&
        crypto.timingSafeEqual(expectedBuf, providedBuf);

      if (!isSignatureValid) {
        logSecurityEvent({
          req,
          category: 'payment',
          eventType: 'RAZORPAY_INVALID_SIGNATURE',
          severity: 'critical',
          endpoint: req.originalUrl,
          accountIdentifier: actorUid,
          actionTaken: `Rejected invalid Razorpay signature for order ${orderId}`,
          result: 'Rejected (HTTP 400)',
          suspicious: true,
          notifyAdmin: true,
        });
        res.status(400).json({
          verified: false,
          error: 'Razorpay payment signature verification failed.',
        });
        return false;
      }
    }

    const orderDoc = await fsGetDocument(activeReadToken, `orders/${encodeURIComponent(orderId)}`);
    if (!orderDoc.ok) {
      res.status(orderDoc.status === 404 ? 404 : 502).json({
        verified: false,
        error: orderDoc.status === 404 ? 'Order record not found.' : 'Unable to load order record.',
      });
      return false;
    }

    const orderData = orderDoc.data;
    const orderCustomerId = String(orderData.customerId || '');
    if (!isAdminActor && orderCustomerId !== actorUid) {
      res.status(403).json({
        verified: false,
        error: 'You are not authorized to verify this order.',
      });
      return false;
    }

    const storedRzpOrderId =
      typeof orderData.razorpayOrderId === 'string' ? orderData.razorpayOrderId.trim() : '';
    if (storedRzpOrderId && razorpayOrderId && storedRzpOrderId !== razorpayOrderId) {
      logSecurityEvent({
        req,
        category: 'payment',
        eventType: 'PAYMENT_ORDER_MISMATCH_BLOCKED',
        severity: 'critical',
        endpoint: req.originalUrl,
        accountIdentifier: actorUid,
        actionTaken: `Blocked mismatched Razorpay order ${razorpayOrderId} against Firestore order ${orderId} (expected ${storedRzpOrderId})`,
        result: 'Rejected (HTTP 403)',
        suspicious: true,
        notifyAdmin: true,
      });
      res.status(403).json({
        verified: false,
        error: 'Razorpay order ID does not match this order record.',
      });
      return false;
    }

    if (
      orderData.adminRejected === true ||
      orderData.status === 'REJECTED' ||
      orderData.status === 'Cancelled' ||
      orderData.status === 'REFUNDED' ||
      orderData.status === 'REFUND PROCESSING'
    ) {
      res.status(409).json({ verified: false, error: 'Order is closed or rejected.' });
      return false;
    }

    const isAlreadyFullySynced =
      orderData.paymentStatus === 'successful' &&
      orderData.status !== 'PAYMENT PENDING' &&
      orderData.status !== 'PAYMENT FAILED' &&
      orderData.status !== 'PAYMENT VERIFIED – ORDER UPDATE PENDING';

    if (isAlreadyFullySynced) {
      if (orderData.razorpayPaymentId === razorpayPaymentId) {
        markVerifiedPaymentRecoveryResolved(orderId);
        res.json({
          verified: true,
          reconciled: via === 'reconcile',
          alreadyVerified: true,
          orderId,
          status: String(orderData.status || 'PENDING ADMIN APPROVAL'),
          paymentStatus: 'successful',
          message: PENDING_APPROVAL_CUSTOMER_MESSAGE,
          razorpayOrderId: String(orderData.razorpayOrderId || razorpayOrderId),
          razorpayPaymentId,
          verifiedAt: String(orderData.paymentVerifiedAt || new Date().toISOString()),
        });
        return true;
      }
      res.status(409).json({
        verified: false,
        error: 'A different payment has already been verified for this order.',
      });
      return false;
    }

    if (
      (orderData.paymentStatus === 'verified' ||
        orderData.status === 'PAYMENT VERIFIED – ORDER UPDATE PENDING') &&
      typeof orderData.razorpayPaymentId === 'string' &&
      orderData.razorpayPaymentId.trim() &&
      orderData.razorpayPaymentId.trim() !== razorpayPaymentId
    ) {
      res.status(409).json({
        verified: false,
        error: 'A different verified payment is already linked to this order.',
      });
      return false;
    }

    const orderFinalRupees = Number(orderData.finalAmount || expectedOrder?.amountRupees || 0);
    if (!Number.isFinite(orderFinalRupees) || orderFinalRupees < 1) {
      res.status(400).json({
        verified: false,
        error: 'Order payable amount could not be validated.',
      });
      return false;
    }
    const effectiveRzpOrderId =
      razorpayOrderId || storedRzpOrderId;

    const apiVerification = await verifyRazorpayPaymentViaApi({
      razorpayPaymentId,
      expectedRazorpayOrderId: effectiveRzpOrderId || undefined,
      expectedZaikoraOrderId: orderId,
      expectedAmountPaise: Math.round(orderFinalRupees * 100),
    });

    if (apiVerification.ok === false) {
      logSecurityEvent({
        req,
        category: 'payment',
        eventType: 'RAZORPAY_API_VERIFICATION_FAILED',
        severity: 'critical',
        endpoint: req.originalUrl,
        accountIdentifier: actorUid,
        actionTaken: `Razorpay Payments API verification failed for payment ${razorpayPaymentId} (Order ${orderId})`,
        result: `Rejected (HTTP ${apiVerification.status})`,
        suspicious: true,
        notifyAdmin: true,
        details: apiVerification.error,
      });
      res.status(apiVerification.status).json({
        verified: false,
        error: apiVerification.error,
      });
      return false;
    }

    const finalRazorpayOrderId =
      effectiveRzpOrderId || apiVerification.orderIdFromRazorpay || '';

    // Caller authorization and Razorpay cryptographic/API verification are already complete.
    // Prefer server-side service account OAuth2 token when configured; fall back cleanly to verified fbToken.
    const serviceAccountToken = await getFirebaseServiceAccountAccessToken().catch(() => null);
    const writeToken = serviceAccountToken || fbToken;
    const usingServerAdminToken = Boolean(serviceAccountToken);

    const openCheck = await checkRestaurantOpenFromFirestore({
      projectId: firebaseConfig.projectId,
      databaseId: firebaseConfig.firestoreDatabaseId || '(default)',
      bearerToken: writeToken,
    });
    const closedMidPayment = openCheck.ok === false && openCheck.closed === true;

    const { projectId, databaseId, docRoot } = getFirestorePaths();
    const itemsQuery = await runFirestoreQuery({
      projectId,
      databaseId,
      collectionId: 'items',
      parentRelativePath: `orders/${orderId}`,
      limit: 100,
      bearerToken: writeToken,
    });
    if (!itemsQuery.ok) {
      res.status(502).json({
        verified: false,
        error: 'Unable to load ordered items for inventory verification.',
      });
      return false;
    }

    const aggregatedItems = new Map<
      string,
      { productId: string; productType: 'food' | 'cake'; qty: number; name: string }
    >();
    for (const item of itemsQuery.docs) {
      const productId = typeof item.productId === 'string' ? item.productId : '';
      const productType = item.productType === 'cake' ? 'cake' : 'food';
      const qty = typeof item.quantity === 'number' ? Math.round(item.quantity) : 0;
      const itemName = typeof item.name === 'string' && item.name ? item.name : productId;
      if (!productId || qty < 1) continue;
      const key = `${productType}:${productId}`;
      const existingAgg = aggregatedItems.get(key);
      aggregatedItems.set(key, {
        productId,
        productType,
        qty: (existingAgg?.qty || 0) + qty,
        name: existingAgg?.name || itemName,
      });
    }

    const MAX_STOCK_COMMIT_ATTEMPTS = 4;
    let commitSucceeded = false;
    let inventoryDeductedInCommit = false;
    let lastCommitError = '';
    let stockConflictMessage = '';
    let latestOrderData = orderData;

    for (let attempt = 0; attempt < MAX_STOCK_COMMIT_ATTEMPTS; attempt++) {
      const freshOrderDoc =
        attempt === 0 && !usingServerAdminToken
          ? orderDoc
          : await fsGetDocument(writeToken, `orders/${encodeURIComponent(orderId)}`);
      if (!freshOrderDoc.ok) {
        lastCommitError = freshOrderDoc.error || 'Unable to reload order document.';
        break;
      }
      latestOrderData = freshOrderDoc.data;

      if (
        latestOrderData.paymentStatus === 'successful' &&
        latestOrderData.status !== 'PAYMENT PENDING' &&
        latestOrderData.status !== 'PAYMENT FAILED' &&
        latestOrderData.status !== 'PAYMENT VERIFIED – ORDER UPDATE PENDING' &&
        latestOrderData.razorpayPaymentId === razorpayPaymentId
      ) {
        commitSucceeded = true;
        inventoryDeductedInCommit = latestOrderData.inventoryDeducted === true;
        break;
      }

      const alreadyDeductedInventory = latestOrderData.inventoryDeducted === true;
      const limitedDeductions: Array<{
        collection: 'food_menu' | 'cake_menu';
        productId: string;
        productName: string;
        productType: 'food' | 'cake';
        previousStock: number;
        qty: number;
        newStock: number;
        stockUnit: string;
        updateTime?: string;
      }> = [];

      if (!alreadyDeductedInventory) {
        const menuEntries = Array.from(aggregatedItems.values());
        const menuDocs = await Promise.all(
          menuEntries.map((entry) =>
            fsGetDocument(
              writeToken,
              `${entry.productType === 'cake' ? 'cake_menu' : 'food_menu'}/${encodeURIComponent(entry.productId)}`
            )
          )
        );

        stockConflictMessage = '';
        for (let i = 0; i < menuEntries.length; i++) {
          const entry = menuEntries[i];
          const menuDoc = menuDocs[i];
          if (!menuDoc.ok) {
            if (menuDoc.status === 404) {
              continue;
            }
            lastCommitError = menuDoc.error || `Unable to check stock for ${entry.name}.`;
            break;
          }
          const norm = normalizeInventoryFields(menuDoc.data, {
            isCake: entry.productType === 'cake',
          });
          const displayName =
            typeof menuDoc.data.name === 'string' && menuDoc.data.name
              ? menuDoc.data.name
              : entry.name;

          if (!norm.available) {
            stockConflictMessage = `"${displayName}" just became unavailable while payment was completing.`;
            break;
          }
          if (norm.stockMode === 'limited') {
            if (norm.soldOut || norm.stockQuantity <= 0) {
              stockConflictMessage = `"${displayName}" just sold out while your payment was being finalized.`;
              break;
            }
            if (entry.qty > norm.stockQuantity) {
              stockConflictMessage = `Only ${norm.stockQuantity} ${norm.stockUnit.toLowerCase()} remaining for "${displayName}" (ordered ${entry.qty}).`;
              break;
            }
            limitedDeductions.push({
              collection: entry.productType === 'cake' ? 'cake_menu' : 'food_menu',
              productId: entry.productId,
              productName: displayName,
              productType: entry.productType,
              previousStock: norm.stockQuantity,
              qty: entry.qty,
              newStock: Math.max(0, norm.stockQuantity - entry.qty),
              stockUnit: norm.stockUnit,
              updateTime: menuDoc.updateTime,
            });
          }
        }
      }

      if (stockConflictMessage || lastCommitError) {
        break;
      }

      const resolvedPaymentDocId =
        typeof latestOrderData.paymentId === 'string' && SAFE_ID_REGEX.test(latestOrderData.paymentId)
          ? latestOrderData.paymentId
          : `pay_${orderId}`;

      const buildStage1OrderWrite = (withInventoryDeducted: boolean): Record<string, unknown> => {
        const orderMask = [
          'paymentStatus',
          'status',
          'paymentId',
          'razorpayOrderId',
          'razorpayPaymentId',
          'inventoryDeducted',
          'inventoryRestored',
        ];
        const orderUpdateFields: Record<string, unknown> = {
          paymentStatus: { stringValue: 'successful' },
          status: { stringValue: 'PENDING ADMIN APPROVAL' },
          paymentId: { stringValue: resolvedPaymentDocId },
          razorpayOrderId: { stringValue: finalRazorpayOrderId },
          razorpayPaymentId: { stringValue: razorpayPaymentId },
          inventoryDeducted: { booleanValue: withInventoryDeducted },
          inventoryRestored: { booleanValue: false },
        };
        const orderTransforms: Array<Record<string, unknown>> = [
          { fieldPath: 'paymentVerifiedAt', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ];
        if (withInventoryDeducted && !alreadyDeductedInventory) {
          orderTransforms.push({ fieldPath: 'inventoryDeductedAt', setToServerValue: 'REQUEST_TIME' });
        }

        if (closedMidPayment) {
          const existingReason =
            typeof latestOrderData.reviewFlagReason === 'string'
              ? latestOrderData.reviewFlagReason.trim()
              : '';
          const closedNote =
            'Payment captured after restaurant closed — Admin must Accept or Reject with 100% refund.';
          const mergedReason = existingReason
            ? `${existingReason}; ${closedNote}`.slice(0, 298)
            : closedNote;
          orderMask.push('reviewFlagged', 'reviewFlagReason');
          orderUpdateFields.reviewFlagged = { booleanValue: true };
          orderUpdateFields.reviewFlagReason = { stringValue: mergedReason };
        }

        return {
          currentDocument: freshOrderDoc.updateTime
            ? { updateTime: freshOrderDoc.updateTime }
            : { exists: true },
          updateMask: { fieldPaths: orderMask },
          update: {
            name: `${docRoot}/orders/${orderId}`,
            fields: orderUpdateFields,
          },
          updateTransforms: orderTransforms,
        };
      };

      // Stage 1: Critical Order + Atomic Inventory Writes ONLY.
      // Secondary writes (payments, status_history, notifications) run in Stage 2 so they can NEVER
      // roll back the verified order transition on legacy/rule edge cases.
      const stage1Writes: Array<Record<string, unknown>> = [buildStage1OrderWrite(true)];
      for (const d of limitedDeductions) {
        const histId = `${orderId}_${d.productId}`.slice(0, 128);
        stage1Writes.push(
          {
            currentDocument: d.updateTime ? { updateTime: d.updateTime } : { exists: true },
            updateMask: {
              fieldPaths: [
                'stockQuantity',
                'soldOut',
                'lastStockUpdatedBy',
                'lastStockOrderId',
              ],
            },
            update: {
              name: `${docRoot}/${d.collection}/${d.productId}`,
              fields: {
                stockQuantity: { integerValue: String(d.newStock) },
                soldOut: { booleanValue: d.newStock === 0 },
                lastStockUpdatedBy: { stringValue: actorUid },
                lastStockOrderId: { stringValue: orderId },
              },
            },
            updateTransforms: [
              { fieldPath: 'lastStockUpdatedAt', setToServerValue: 'REQUEST_TIME' },
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
          },
          {
            currentDocument: { exists: false },
            update: {
              name: `${docRoot}/stock_history/${histId}`,
              fields: {
                historyId: { stringValue: histId },
                productId: { stringValue: d.productId },
                productName: { stringValue: d.productName.slice(0, 120) },
                productType: { stringValue: d.productType },
                actionType: { stringValue: 'order_deduction' },
                previousStock: { integerValue: String(d.previousStock) },
                changeDelta: { integerValue: String(-d.qty) },
                newStock: { integerValue: String(d.newStock) },
                stockUnit: { stringValue: d.stockUnit },
                stockMode: { stringValue: 'limited' },
                orderId: { stringValue: orderId },
                actorUid: { stringValue: actorUid },
                reason: {
                  stringValue: `Order ${orderId} verified payment deduction`.slice(0, 240),
                },
              },
            },
            updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          }
        );
      }

      let commitRes = await fsCommitWrites(writeToken, stage1Writes);
      if (!commitRes.ok && commitRes.status === 403 && limitedDeductions.length > 0) {
        // Retry critical order update alone without inventory batch so order is still recorded
        // (admin-accept still enforces stock check & deduction defensively).
        const orderOnlyWrites = [buildStage1OrderWrite(alreadyDeductedInventory)];
        const orderOnlyRes = await fsCommitWrites(writeToken, orderOnlyWrites);
        if (orderOnlyRes.ok) {
          commitSucceeded = true;
          inventoryDeductedInCommit = alreadyDeductedInventory;
          break;
        }
        commitRes = orderOnlyRes;
      }

      if (commitRes.ok) {
        commitSucceeded = true;
        inventoryDeductedInCommit = true;
        break;
      }

      const isPreconditionRetry = commitRes.status === 409 || commitRes.status === 412;
      if (isPreconditionRetry && attempt < MAX_STOCK_COMMIT_ATTEMPTS - 1) {
        await new Promise((resolve) => setTimeout(resolve, 45 + attempt * 55));
        continue;
      }
      if (commitRes.status === 403) {
        const targetCustomerId = orderCustomerId || actorUid;
        const actorAdminDoc = await fsGetDocument(
          writeToken,
          `admins/${encodeURIComponent(actorUid)}`
        ).catch(() => ({ ok: false, status: 500, data: {} as Record<string, unknown> }));
        const writeTargets = stage1Writes
          .map((w) => {
            const name = (w as { update?: { name?: string } }).update?.name || '';
            return name.split('/documents/')[1] || name;
          })
          .join(', ');
        const diag = `actor=${actorUid}, via=${via}, saConfigured=${usingServerAdminToken}, isAdminActor=${isAdminActor}, fsAdminActive=${actorAdminDoc.ok && actorAdminDoc.data.active === true}, fsAdminRole=${String(actorAdminDoc.data.role || 'none')}, orderCustomer=${targetCustomerId}, orderState=${String(latestOrderData.status || '')}/${String(latestOrderData.paymentStatus || '')}, targets=[${writeTargets}]`;
        console.error('[PaymentFinalize Stage1 403]', diag, commitRes.error);
        logSecurityEvent({
          req,
          category: 'payment',
          eventType: 'PAYMENT_FIRESTORE_PERMISSION_DENIED',
          severity: 'critical',
          endpoint: req.originalUrl,
          accountIdentifier: actorUid,
          actionTaken: `Firestore 403 finalizing payment ${razorpayPaymentId} for order ${orderId}`,
          result: 'Rejected (HTTP 403)',
          suspicious: false,
          notifyAdmin: true,
          details: `${diag} :: ${commitRes.error || ''}`.slice(0, 480),
        });
        lastCommitError = `${commitRes.error || '403 PERMISSION_DENIED'} [${diag}]`;
        break;
      }
      lastCommitError = commitRes.error || 'Firestore commit error';
      break;
    }

    if (stockConflictMessage) {
      const refundAmountRupees = Math.max(1, Math.round(orderFinalRupees));
      const refundRes = await initiateRazorpayFullRefund({
        razorpayPaymentId,
        amountRupees: refundAmountRupees,
        orderId,
        reason: stockConflictMessage,
        adminUid: 'SYSTEM_STOCK_GUARD',
      });

      if (refundRes.ok) {
        const nowIso = new Date().toISOString();
        upsertRefundRecord({
          orderId,
          refundId: refundRes.refundId,
          razorpayPaymentId,
          amountRupees: refundRes.amountRupees,
          status: refundRes.refundStatus,
          razorpayStatus: refundRes.razorpayRefundStatus,
          reason: stockConflictMessage,
          adminUid: 'SYSTEM_STOCK_GUARD',
          createdAt: nowIso,
          updatedAt: nowIso,
          completedAt: refundRes.refundStatus === 'Refund Completed' ? nowIso : undefined,
        });
      }

      logSecurityEvent({
        req,
        category: 'payment',
        eventType: 'PAYMENT_STOCK_CONFLICT_AUTO_REFUND',
        severity: 'warning',
        endpoint: req.originalUrl,
        accountIdentifier: actorUid,
        actionTaken: `Stock exhausted mid-payment for Order ${orderId}: ${stockConflictMessage}`,
        result: refundRes.ok ? `Auto-refunded (${refundRes.refundId})` : 'Refund attempt logged',
        suspicious: false,
      });

      res.status(409).json({
        verified: false,
        stockConflict: true,
        refundInitiated: refundRes.ok,
        refundId: refundRes.ok ? refundRes.refundId : null,
        error: refundRes.ok
          ? `${stockConflictMessage} Your payment has been automatically scheduled for a full refund (Ref: ${refundRes.refundId}).`
          : `${stockConflictMessage} Please contact support with Payment ID ${razorpayPaymentId} for an immediate refund.`,
      });
      return false;
    }

    const paymentDocId =
      typeof latestOrderData.paymentId === 'string' && SAFE_ID_REGEX.test(latestOrderData.paymentId)
        ? latestOrderData.paymentId
        : `pay_${orderId}`;
    const targetCustomerId = orderCustomerId || actorUid;

    if (!commitSucceeded) {
      // Safeguard captured funds: persist verified recovery record + attempt safe fallback marker
      recordVerifiedPaymentRecovery({
        orderId,
        customerUid: targetCustomerId,
        paymentId: paymentDocId,
        razorpayOrderId: finalRazorpayOrderId,
        razorpayPaymentId,
        amountRupees: Math.max(1, Math.round(orderFinalRupees)),
        actorUid,
        lastError: lastCommitError || 'Firestore commit error',
      });
      recordProcessedPayment({
        paymentId: razorpayPaymentId,
        orderId,
        razorpayOrderId: finalRazorpayOrderId,
        amountRupees: orderFinalRupees,
      });

      let fallbackPersisted = false;
      const fallbackRes = await fsCommitWrites(writeToken, [
        {
          currentDocument: { exists: true },
          updateMask: {
            fieldPaths: [
              'paymentStatus',
              'status',
              'paymentId',
              'razorpayOrderId',
              'razorpayPaymentId',
            ],
          },
          update: {
            name: `${docRoot}/orders/${orderId}`,
            fields: {
              paymentStatus: { stringValue: 'verified' },
              status: { stringValue: 'PAYMENT VERIFIED – ORDER UPDATE PENDING' },
              paymentId: { stringValue: paymentDocId },
              razorpayOrderId: { stringValue: finalRazorpayOrderId },
              razorpayPaymentId: { stringValue: razorpayPaymentId },
            },
          },
          updateTransforms: [
            { fieldPath: 'paymentVerifiedAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        },
      ]).catch(() => ({ ok: false, status: 500, error: 'fallback failed' }));

      if (fallbackRes.ok) {
        fallbackPersisted = true;
        updateIdempotentStatus(orderId, {
          status: 'PAYMENT VERIFIED – ORDER UPDATE PENDING',
          razorpayOrderId: finalRazorpayOrderId,
        });
      }

      if (via === 'verify') {
        res.status(202).json({
          verified: true,
          orderUpdatePending: true,
          fallbackPersisted,
          orderId,
          status: fallbackPersisted
            ? 'PAYMENT VERIFIED – ORDER UPDATE PENDING'
            : String(latestOrderData.status || 'PAYMENT PENDING'),
          paymentStatus: fallbackPersisted ? 'verified' : String(latestOrderData.paymentStatus || 'pending'),
          razorpayOrderId: finalRazorpayOrderId,
          razorpayPaymentId,
          message: PAYMENT_VERIFIED_UPDATE_PENDING_MESSAGE,
          error: `Payment verified with Razorpay, awaiting order sync: ${lastCommitError || 'Firestore commit error'}`,
        });
        return false;
      }

      res.status(502).json({
        ok: false,
        verified: true,
        orderUpdatePending: true,
        fallbackPersisted,
        orderId,
        status: fallbackPersisted
          ? 'PAYMENT VERIFIED – ORDER UPDATE PENDING'
          : String(latestOrderData.status || 'PAYMENT PENDING'),
        error: `Payment verified with Razorpay, but order status update failed: ${lastCommitError || 'Firestore commit error'}`,
      });
      return false;
    }

    // Stage 2: Fault-isolated independent secondary syncs (payments, status_history, notifications, coupon, accounting).
    // Any single failure here is logged without blocking or rolling back the verified order.
    const tsBase = Date.now();
    const histVerifiedId = `hist_verified_${tsBase}`;
    const histPendingId = `hist_pending_${tsBase + 1}`;
    const notifId = `notif_received_${tsBase + 2}`;

    const syncPaymentDocTask = async () => {
      const existingPaymentDoc = await fsGetDocument(
        writeToken,
        `payments/${encodeURIComponent(paymentDocId)}`
      );
      if (existingPaymentDoc.ok) {
        const curPayStatus = String(existingPaymentDoc.data.status || '');
        const hasValidExistingPaymentShape =
          existingPaymentDoc.data.paymentId === paymentDocId &&
          existingPaymentDoc.data.orderId === orderId &&
          existingPaymentDoc.data.customerId === targetCustomerId &&
          existingPaymentDoc.data.currency === 'INR' &&
          typeof existingPaymentDoc.data.amount === 'number' &&
          Number.isInteger(existingPaymentDoc.data.amount) &&
          existingPaymentDoc.data.amount > 0 &&
          typeof existingPaymentDoc.data.signatureVerified === 'boolean' &&
          Boolean(existingPaymentDoc.data.createdAt);
        const canUpdatePaymentDoc =
          usingServerAdminToken ||
          isAdminActor ||
          (hasValidExistingPaymentShape &&
            (curPayStatus === 'pending' || curPayStatus === 'failed' || curPayStatus === 'verified'));
        if (canUpdatePaymentDoc) {
          const payUpdateRes = await fsCommitWrites(writeToken, [
            {
              currentDocument: existingPaymentDoc.updateTime
                ? { updateTime: existingPaymentDoc.updateTime }
                : { exists: true },
              updateMask: {
                fieldPaths: [
                  'status',
                  'razorpayOrderId',
                  'razorpayPaymentId',
                  'signatureVerified',
                  'verifiedByServer',
                ],
              },
              update: {
                name: `${docRoot}/payments/${paymentDocId}`,
                fields: {
                  status: { stringValue: 'successful' },
                  razorpayOrderId: { stringValue: finalRazorpayOrderId },
                  razorpayPaymentId: { stringValue: razorpayPaymentId },
                  signatureVerified: { booleanValue: true },
                  verifiedByServer: { booleanValue: true },
                },
              },
              updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            },
          ]);
          if (!payUpdateRes.ok) {
            console.warn('[PaymentFinalize Stage2 payments update]', orderId, payUpdateRes.status, payUpdateRes.error);
          }
        }
      } else if (existingPaymentDoc.status === 404) {
        const safePaymentAmount = Math.max(
          1,
          Math.round(Number(latestOrderData.finalAmount || orderFinalRupees || 1))
        );
        const payCreateRes = await fsCommitWrites(writeToken, [
          {
            currentDocument: { exists: false },
            update: {
              name: `${docRoot}/payments/${paymentDocId}`,
              fields: {
                paymentId: { stringValue: paymentDocId },
                orderId: { stringValue: orderId },
                customerId: { stringValue: targetCustomerId },
                amount: { integerValue: String(safePaymentAmount) },
                currency: { stringValue: 'INR' },
                status: { stringValue: 'successful' },
                razorpayOrderId: { stringValue: finalRazorpayOrderId },
                razorpayPaymentId: { stringValue: razorpayPaymentId },
                signatureVerified: { booleanValue: true },
                verifiedByServer: { booleanValue: true },
              },
            },
            updateTransforms: [
              { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
          },
        ]);
        if (!payCreateRes.ok) {
          console.warn('[PaymentFinalize Stage2 payments create]', orderId, payCreateRes.status, payCreateRes.error);
        }
      }
    };

    const syncStatusHistoryTask = async () => {
      const histRes = await fsCommitWrites(writeToken, [
        {
          currentDocument: { exists: false },
          update: {
            name: `${docRoot}/orders/${orderId}/status_history/${histVerifiedId}`,
            fields: {
              id: { stringValue: histVerifiedId },
              orderId: { stringValue: orderId },
              customerId: { stringValue: targetCustomerId },
              status: { stringValue: 'PAYMENT VERIFIED' },
              note: {
                stringValue: `${via === 'reconcile' ? 'Razorpay payment reconciled by server' : 'Razorpay payment verified by server'} (${razorpayPaymentId}).`.slice(
                  0,
                  240
                ),
              },
              updatedBy: { stringValue: actorUid },
            },
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
        },
        {
          currentDocument: { exists: false },
          update: {
            name: `${docRoot}/orders/${orderId}/status_history/${histPendingId}`,
            fields: {
              id: { stringValue: histPendingId },
              orderId: { stringValue: orderId },
              customerId: { stringValue: targetCustomerId },
              status: { stringValue: 'PENDING ADMIN APPROVAL' },
              note: {
                stringValue: (closedMidPayment
                  ? 'Payment received just as kitchen closed. Sent to Admin for approval or 100% refund.'
                  : PENDING_APPROVAL_CUSTOMER_MESSAGE
                ).slice(0, 240),
              },
              updatedBy: { stringValue: actorUid },
            },
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
        },
      ]);
      if (!histRes.ok) {
        console.warn('[PaymentFinalize Stage2 status_history]', orderId, histRes.status, histRes.error);
      }
    };

    const syncNotificationTask = async () => {
      const notifRes = await fsCommitWrites(writeToken, [
        {
          currentDocument: { exists: false },
          update: {
            name: `${docRoot}/customers/${targetCustomerId}/notifications/${notifId}`,
            fields: {
              id: { stringValue: notifId },
              customerId: { stringValue: targetCustomerId },
              orderId: { stringValue: orderId },
              title: { stringValue: 'Order Request Received' },
              message: { stringValue: PENDING_APPROVAL_CUSTOMER_MESSAGE },
              smsSent: { booleanValue: false },
              smsStatusDetail: { stringValue: 'Awaiting kitchen review and confirmation.' },
              read: { booleanValue: false },
            },
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
        },
      ]);
      if (!notifRes.ok) {
        console.warn('[PaymentFinalize Stage2 notifications]', orderId, notifRes.status, notifRes.error);
      }
    };

    const appliedCouponCode =
      typeof latestOrderData.couponCode === 'string'
        ? latestOrderData.couponCode.trim().toUpperCase()
        : '';

    await Promise.allSettled([
      syncPaymentDocTask(),
      syncStatusHistoryTask(),
      syncNotificationTask(),
      appliedCouponCode ? incrementCouponUsageAfterPayment(writeToken, appliedCouponCode) : Promise.resolve(),
    ]);

    markVerifiedPaymentRecoveryResolved(orderId);
    const verifiedAt = new Date().toISOString();
    recordProcessedPayment({
      paymentId: razorpayPaymentId,
      orderId,
      razorpayOrderId: finalRazorpayOrderId,
      amountRupees: orderFinalRupees,
    });
    updateIdempotentStatus(orderId, {
      status: 'PENDING ADMIN APPROVAL',
      razorpayOrderId: finalRazorpayOrderId,
    });

    logSecurityEvent({
      req,
      category: 'payment',
      eventType: closedMidPayment
        ? 'PAYMENT_VERIFIED_AFTER_CLOSE_FLAGGED'
        : 'PAYMENT_VERIFIED_PENDING_ADMIN_APPROVAL',
      severity: closedMidPayment ? 'warning' : 'info',
      endpoint: req.originalUrl,
      accountIdentifier: actorUid,
      actionTaken: `${via === 'reconcile' ? 'Reconciled' : 'Verified'} payment ${razorpayPaymentId} via ${skipSignatureCheck ? 'Razorpay API' : 'HMAC + Razorpay API'}; moved Order ${orderId} to PENDING ADMIN APPROVAL${closedMidPayment ? ' (flagged: captured after close)' : ''}`,
      result: 'PENDING ADMIN APPROVAL',
      suspicious: false,
      notifyAdmin: closedMidPayment,
      notificationTitle: closedMidPayment
        ? 'Paid Order Captured Right After Closing'
        : undefined,
    });

    await syncVerifiedOrderToSalesRegister({
      deps: accountingDeps,
      bearerToken: writeToken,
      orderId,
      actorUid,
    }).catch(() => undefined);

    res.json({
      verified: true,
      reconciled: via === 'reconcile',
      closedMidPayment,
      inventoryDeducted: inventoryDeductedInCommit,
      orderId,
      status: 'PENDING ADMIN APPROVAL',
      paymentStatus: 'successful',
      message: PENDING_APPROVAL_CUSTOMER_MESSAGE,
      razorpayOrderId: finalRazorpayOrderId,
      razorpayPaymentId,
      verifiedAt,
    });
    return true;
  }

  const handleCreateOrder = async (req: express.Request, res: express.Response) => {
    try {
    const user = await verifyRequestAuth(req);
    if (!user) {
      logSecurityEvent({
        req,
        category: 'payment',
        eventType: 'UNAUTHENTICATED_PAYMENT_ATTEMPT',
        severity: 'warning',
        endpoint: req.originalUrl,
        actionTaken: 'Blocked unauthenticated Razorpay order creation',
        result: 'Rejected (HTTP 401)',
        suspicious: true,
      });
      res.status(401).json({ error: 'Authentication required to initiate payment.' });
      return;
    }

    if (!user.firebaseIdToken || !user.firebaseUid) {
      res.status(401).json({
        error: 'Verified Firebase session header is required to create an order.',
      });
      return;
    }

    const body = (req.body || {}) as {
      orderId?: unknown;
      paymentId?: unknown;
      amount?: unknown;
      amountInRupees?: unknown;
      idempotencyKey?: unknown;
      fulfillmentType?: unknown;
      deliveryCommunity?: unknown;
      deliveryLocationId?: unknown;
      deliveryMode?: unknown;
      apartmentName?: unknown;
      blockOrTower?: unknown;
      floorNumber?: unknown;
      flatNumber?: unknown;
      landmark?: unknown;
      completeAddress?: unknown;
      deliveryInstructions?: unknown;
      spiceLevel?: unknown;
      spiceLevelLabel?: unknown;
      cookingInstructions?: unknown;
      deliveryAddressSummary?: unknown;
      customerName?: unknown;
      customerPhone?: unknown;
      customerEmail?: unknown;
      couponCode?: unknown;
      reviewFlagged?: unknown;
      reviewFlagReason?: unknown;
      suspiciousScore?: unknown;
      items?: unknown;
    };

    // Quick validation if caller explicitly supplied an invalid amount < 100 paise
    if (body.amount !== undefined) {
      const rawPaise = Number(body.amount);
      if (!Number.isFinite(rawPaise) || rawPaise < 100) {
        res.status(400).json({ error: 'Minimum payable amount for Razorpay is ₹1 (100 paise).' });
        return;
      }
    }
    if (body.amountInRupees !== undefined) {
      const rawRupees = Number(body.amountInRupees);
      if (!Number.isFinite(rawRupees) || rawRupees < 1) {
        res.status(400).json({ error: 'Minimum payable amount for Razorpay is ₹1 (100 paise).' });
        return;
      }
    }

    const requestedOrderId =
      typeof body.orderId === 'string' && SAFE_ID_REGEX.test(body.orderId)
        ? body.orderId
        : '';

    const createStartMs = Date.now();
    const hasCartItems = Array.isArray(body.items) && body.items.length > 0;
    const projectId = firebaseConfig.projectId;
    const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';

    // Skip duplicate restaurant_settings check when hasCartItems=true because
    // computeTrustedOrderPricingFromFirestore verifies isAcceptingOrders in parallel with menu/charges.
    const [openCheck, serviceAccountToken] = await Promise.all([
      hasCartItems
        ? Promise.resolve({ ok: true as const, open: true as const })
        : checkRestaurantOpenFromFirestore({
            projectId,
            databaseId,
            bearerToken: user.firebaseIdToken,
          }),
      getFirebaseServiceAccountAccessToken().catch(() => null),
    ]);
    if (openCheck.ok === false) {
      res.status(openCheck.status).json({
        ok: false,
        configured: true,
        restaurantClosed: openCheck.closed,
        error: openCheck.error,
      });
      return;
    }

    const rzpConfig = getRazorpayRuntimeConfig();
    if (!rzpConfig.razorpayConfigured || rzpConfig.blockedTestInProd) {
      if (rzpConfig.blockedTestInProd) {
        logSecurityEvent({
          req,
          category: 'payment',
          eventType: 'RAZORPAY_TEST_KEY_BLOCKED_IN_PROD',
          severity: 'warning',
          endpoint: req.originalUrl,
          accountIdentifier: user.firebaseUid,
          actionTaken: `Blocked production Razorpay test-key checkout attempt`,
          result: 'Rejected (HTTP 503)',
          suspicious: false,
        });
      }
      res.status(503).json({
        configured: false,
        error: rzpConfig.blockedTestInProd
          ? 'Razorpay test keys (rzp_test_*) are disabled in production. Configure live Razorpay keys.'
          : 'Razorpay credentials (RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET) are not configured on the server.',
      });
      return;
    }

    const { keyId } = rzpConfig;
    const fsToken = serviceAccountToken || user.firebaseIdToken;

    let effectiveOrderId = requestedOrderId;
    const cleanIdempotencyKey =
      typeof body.idempotencyKey === 'string' && SAFE_ID_REGEX.test(body.idempotencyKey.trim())
        ? body.idempotencyKey.trim().slice(0, 128)
        : '';

    const freshlyPreparedOrder =
      hasCartItems &&
      cleanIdempotencyKey &&
      (() => {
        const idemp = getIdempotentOrder(user.firebaseUid, cleanIdempotencyKey);
        return Boolean(
          idemp &&
            idemp.status === 'PREPARED' &&
            (!effectiveOrderId || idemp.orderId === effectiveOrderId)
        );
      })();

    // Determine whether orderId (or same idempotencyKey on serverless retry) already exists in Firestore.
    // Skip guaranteed-404 GET for freshly prepared in-memory orders (currentDocument: { exists: false } guards races).
    let existingOrderDoc: Awaited<ReturnType<typeof fsGetDocument>> | null = null;
    if (effectiveOrderId && !freshlyPreparedOrder) {
      const expectedExisting = getExpectedOrderPayment(effectiveOrderId);
      if (expectedExisting && expectedExisting.customerUid !== user.firebaseUid) {
        res.status(403).json({ error: 'You are not authorized to pay for this order.' });
        return;
      }
      existingOrderDoc = await fsGetDocument(
        fsToken,
        `orders/${encodeURIComponent(effectiveOrderId)}`
      );
      if (existingOrderDoc.ok && existingOrderDoc.data.customerId !== user.firebaseUid) {
        res.status(403).json({ error: 'You are not authorized to pay for this order.' });
        return;
      }
      if (!existingOrderDoc.ok && existingOrderDoc.status === 403 && !hasCartItems) {
        res.status(403).json({ error: 'You are not authorized to pay for this order.' });
        return;
      }
    } else if (cleanIdempotencyKey && projectId) {
      const existingByIdemp = await runFirestoreQuery({
        projectId,
        databaseId,
        collectionId: 'orders',
        limit: 25,
        bearerToken: fsToken,
        fieldFilter: { fieldPath: 'customerId', value: user.firebaseUid },
      }).catch(() => ({ ok: false, status: 500, docs: [] as Array<Record<string, unknown>> }));
      if (existingByIdemp.ok) {
        const matched = existingByIdemp.docs.find(
          (docItem) =>
            docItem.idempotencyKey === cleanIdempotencyKey &&
            typeof docItem.orderId === 'string' &&
            SAFE_ID_REGEX.test(docItem.orderId) &&
            docItem.status !== 'PAYMENT FAILED' &&
            docItem.status !== 'REJECTED' &&
            docItem.status !== 'Cancelled' &&
            docItem.status !== 'REFUNDED' &&
            docItem.paymentStatus !== 'failed'
        );
        if (matched && typeof matched.orderId === 'string') {
          effectiveOrderId = matched.orderId;
          existingOrderDoc = await fsGetDocument(
            fsToken,
            `orders/${encodeURIComponent(effectiveOrderId)}`
          );
        }
      }
    }

    const createNewOrderAtomically = (!existingOrderDoc || !existingOrderDoc.ok) && hasCartItems;

    if (!createNewOrderAtomically && !effectiveOrderId) {
      res.status(400).json({ error: 'Either an existing orderId or cart items are required.' });
      return;
    }

    if (createNewOrderAtomically) {
      const cleanName = typeof body.customerName === 'string' ? body.customerName.trim() : '';
      const cleanPhone = typeof body.customerPhone === 'string' ? body.customerPhone.trim() : '';
      const cleanAddress =
        typeof body.deliveryAddressSummary === 'string'
          ? body.deliveryAddressSummary.trim()
          : '';
      const fulfillmentType = body.fulfillmentType === 'collection' ? 'collection' : 'delivery';
      const deliveryCommunity: OrderDeliveryCommunity =
        body.deliveryCommunity === 'brigade_eldorado' ||
        body.deliveryCommunity === 'outside_eldorado' ||
        body.deliveryCommunity === 'collection_gate'
          ? body.deliveryCommunity
          : fulfillmentType === 'collection'
            ? 'collection_gate'
            : 'brigade_eldorado';

      if (cleanName.length < 1 || cleanPhone.length < 10 || cleanAddress.length < 1) {
        res.status(400).json({
          error: 'Customer name, valid mobile number, and delivery/collection address are required.',
        });
        return;
      }

      const rawItems = (body.items as Array<Record<string, unknown>>)
        .filter(
          (it) =>
            it &&
            typeof it === 'object' &&
            typeof it.productId === 'string' &&
            typeof it.quantity === 'number'
        )
        .slice(0, 100)
        .map((it) => ({
          productId: String(it.productId),
          productType: it.productType === 'cake' ? 'cake' : 'food',
          quantity: Number(it.quantity),
          selectedFlavour: typeof it.selectedFlavour === 'string' ? it.selectedFlavour : undefined,
          selectedWeightLabel:
            typeof it.selectedWeightLabel === 'string' ? it.selectedWeightLabel : undefined,
          selectedWeightGrams:
            typeof it.selectedWeightGrams === 'number' ? Number(it.selectedWeightGrams) : undefined,
          scheduledDeliveryDate:
            typeof it.scheduledDeliveryDate === 'string' ? it.scheduledDeliveryDate : undefined,
          originalPrice:
            typeof it.originalPrice === 'number' ? Number(it.originalPrice) : undefined,
        }));

      const finalOrderId =
        effectiveOrderId ||
        `ZK${Date.now().toString().slice(-6)}${crypto.randomInt(10, 99)}`;
      const finalPaymentId =
        typeof body.paymentId === 'string' && SAFE_ID_REGEX.test(body.paymentId)
          ? body.paymentId
          : `pay_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;

      const couponCodeStr =
        typeof body.couponCode === 'string' ? body.couponCode.trim().toUpperCase() : '';

      const cleanDeliveryLocationId =
        typeof body.deliveryLocationId === 'string' && body.deliveryLocationId.trim()
          ? body.deliveryLocationId.trim().slice(0, 128)
          : undefined;
      const cleanDeliveryMode: DeliveryMode | undefined =
        fulfillmentType === 'collection'
          ? 'collection'
          : body.deliveryMode === 'doorstep' || body.deliveryMode === 'main_gate'
            ? body.deliveryMode
            : undefined;

      const cleanBlockOrTower =
        typeof body.blockOrTower === 'string' && body.blockOrTower.trim()
          ? body.blockOrTower.trim().slice(0, 60)
          : undefined;

      const pricingStartMs = Date.now();
      const pricingRes = await computeTrustedOrderPricingFromFirestore({
        req,
        bearerToken: fsToken,
        customerUid: user.firebaseUid,
        items: rawItems,
        fulfillmentType,
        deliveryLocationId: cleanDeliveryLocationId,
        deliveryCommunity,
        deliveryMode: cleanDeliveryMode,
        blockOrTower: cleanBlockOrTower,
        couponCode: couponCodeStr,
        projectId,
        databaseId,
        couponAlreadyIncremented: false,
        orderIdForLogs: finalOrderId,
      });
      const pricingMs = Date.now() - pricingStartMs;

      if (pricingRes.ok === false) {
        res.status(pricingRes.status).json({
          configured: true,
          restaurantClosed: pricingRes.restaurantClosed,
          stockConflict: pricingRes.stockConflict,
          error: pricingRes.error,
        });
        return;
      }

      const pricing = pricingRes.pricing;
      const amountPaise = Math.round(pricing.finalAmount * 100);
      if (!Number.isFinite(amountPaise) || amountPaise < 100) {
        res.status(400).json({ error: 'Minimum payable amount for Razorpay is ₹1 (100 paise).' });
        return;
      }

      const { docRoot } = getFirestorePaths();
      const nowStamp = Date.now();
      const resolvedZoneType: OrderDeliveryCommunity =
        fulfillmentType === 'collection'
          ? 'collection_gate'
          : pricing.deliveryEvaluation?.zoneType || deliveryCommunity;

      // Step 1: Persist the Firestore order draft STRICTLY BEFORE creating any Razorpay order.
      // This guarantees zero orphaned Razorpay orders if Firestore rejects or fails.
      const orderFields: Record<string, unknown> = {
        orderId: { stringValue: finalOrderId },
        customerId: { stringValue: user.firebaseUid },
        customerName: { stringValue: cleanName.slice(0, 100) },
        customerPhone: { stringValue: cleanPhone.slice(0, 20) },
        fulfillmentType: { stringValue: fulfillmentType },
        deliveryCommunity: { stringValue: resolvedZoneType },
        deliveryAddressSummary: { stringValue: cleanAddress.slice(0, 350) },
        deliveryRuleAcknowledged: { booleanValue: true },
        displayedSubtotal: { integerValue: String(pricing.displayedSubtotal) },
        autoDiscountTotal: { integerValue: String(pricing.autoDiscountTotal) },
        couponDiscount: { integerValue: String(pricing.couponDiscount) },
        deliveryCharge: { integerValue: String(pricing.deliveryCharge) },
        handlingCharge: { integerValue: String(pricing.handlingCharge) },
        additionalChargesTotal: { integerValue: String(pricing.additionalChargesTotal) },
        appliedCharges: {
          arrayValue: {
            values: pricing.appliedCharges.slice(0, 20).map((c) => ({
              mapValue: {
                fields: {
                  id: { stringValue: String(c.id).slice(0, 64) },
                  name: { stringValue: String(c.name).slice(0, 60) },
                  type: { stringValue: c.type === 'percentage' ? 'percentage' : 'fixed' },
                  appliesOn: {
                    stringValue: c.appliesOn === 'delivery_only' ? 'delivery_only' : 'all',
                  },
                  rate: Number.isInteger(c.rate)
                    ? { integerValue: String(c.rate) }
                    : { doubleValue: Number(c.rate) },
                  calculatedAmount: {
                    integerValue: String(Math.max(0, Math.round(Number(c.calculatedAmount)))),
                  },
                  isFree: { booleanValue: Boolean(c.isFree) },
                },
              },
            })),
          },
        },
        finalAmount: { integerValue: String(pricing.finalAmount) },
        totalItemCount: { integerValue: String(pricing.totalItemCount) },
        itemsPreview: { stringValue: pricing.itemsPreview },
        paymentStatus: { stringValue: 'pending' },
        paymentId: { stringValue: finalPaymentId },
        status: { stringValue: 'PAYMENT PENDING' },
        estimatedPrepMinutes: { integerValue: String(pricing.safePrepMinutes) },
        prepCalculationMethod: { stringValue: pricing.prepCalculationMethod },
        adminAccepted: { booleanValue: false },
        adminRejected: { booleanValue: false },
        inventoryDeducted: { booleanValue: false },
      };

      if (pricing.festiveDiscountAmount > 0) {
        if (pricing.festiveOfferId) {
          orderFields.festiveOfferId = { stringValue: pricing.festiveOfferId.slice(0, 64) };
        }
        if (pricing.festiveOfferName) {
          orderFields.festiveOfferName = { stringValue: pricing.festiveOfferName.slice(0, 80) };
        }
        orderFields.festiveDiscountPercent = Number.isInteger(pricing.festiveDiscountPercent)
          ? { integerValue: String(pricing.festiveDiscountPercent) }
          : { doubleValue: Number(pricing.festiveDiscountPercent) };
        orderFields.festiveDiscountAmount = {
          integerValue: String(Math.max(0, Math.round(pricing.festiveDiscountAmount))),
        };
      }

      if (pricing.deliveryEvaluation) {
        orderFields.deliveryLocationId = {
          stringValue: pricing.deliveryEvaluation.locationId.slice(0, 128),
        };
        orderFields.deliveryLocationName = {
          stringValue: pricing.deliveryEvaluation.locationName.slice(0, 120),
        };
        orderFields.deliveryMode = {
          stringValue: pricing.deliveryEvaluation.deliveryMode,
        };
        if (pricing.deliveryEvaluation.estimatedDeliveryTime) {
          orderFields.estimatedDeliveryTimeText = {
            stringValue: pricing.deliveryEvaluation.estimatedDeliveryTime.slice(0, 60),
          };
        }
      }
      const optFields: Array<[keyof typeof body, string, number]> = [
        ['apartmentName', 'apartmentName', 120],
        ['blockOrTower', 'blockOrTower', 60],
        ['floorNumber', 'floorNumber', 30],
        ['flatNumber', 'flatNumber', 40],
        ['landmark', 'landmark', 120],
        ['completeAddress', 'completeAddress', 240],
        ['deliveryInstructions', 'deliveryInstructions', 240],
      ];
      for (const [bodyKey, fsKey, maxLen] of optFields) {
        const rawVal = body[bodyKey];
        if (typeof rawVal === 'string' && rawVal.trim()) {
          orderFields[fsKey] = { stringValue: rawVal.trim().slice(0, maxLen) };
        }
      }

      const SPICE_LEVEL_LABELS: Record<string, string> = {
        non_spicy: 'Non-Spicy — No added heat',
        mild_spicy: '🌶️ Mild Spicy',
        medium_spicy: '🌶️🌶️ Medium Spicy',
        extra_spicy: '🌶️🌶️🌶️ Extra Spicy',
        chefs_standard: "Chef's Standard (Regular Taste)",
      };
      if (typeof body.spiceLevel === 'string' && body.spiceLevel in SPICE_LEVEL_LABELS) {
        orderFields.spiceLevel = { stringValue: body.spiceLevel };
        orderFields.spiceLevelLabel = { stringValue: SPICE_LEVEL_LABELS[body.spiceLevel] };
      }
      if (typeof body.cookingInstructions === 'string' && body.cookingInstructions.trim()) {
        orderFields.cookingInstructions = {
          stringValue: body.cookingInstructions.trim().slice(0, 400),
        };
      }

      if (pricing.hasPreOrderItems) {
        orderFields.hasPreOrderItems = { booleanValue: true };
        if (pricing.preOrderDatesSummary) {
          orderFields.preOrderDatesSummary = {
            stringValue: pricing.preOrderDatesSummary.slice(0, 160),
          };
        }
      }
      if (cleanIdempotencyKey) {
        orderFields.idempotencyKey = { stringValue: cleanIdempotencyKey };
      }
      const cleanEmail =
        typeof body.customerEmail === 'string' && body.customerEmail.trim()
          ? body.customerEmail.trim().slice(0, 160)
          : '';
      if (cleanEmail) {
        orderFields.customerEmail = { stringValue: cleanEmail };
      }
      if (pricing.couponCode && pricing.couponDiscount > 0) {
        orderFields.couponCode = { stringValue: pricing.couponCode };
      }
      if (body.reviewFlagged === true) {
        orderFields.reviewFlagged = { booleanValue: true };
        if (typeof body.reviewFlagReason === 'string' && body.reviewFlagReason.trim()) {
          orderFields.reviewFlagReason = {
            stringValue: body.reviewFlagReason.trim().slice(0, 300),
          };
        }
        if (typeof body.suspiciousScore === 'number') {
          orderFields.suspiciousScore = {
            integerValue: String(Math.min(100, Math.max(0, Math.round(body.suspiciousScore)))),
          };
        }
      }

      const writes: Array<Record<string, unknown>> = [
        {
          currentDocument: { exists: false },
          update: {
            name: `${docRoot}/orders/${finalOrderId}`,
            fields: orderFields,
          },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        },
      ];

      pricing.normalizedItems.forEach((item, index) => {
        const itemDocId = `item_${index + 1}_${nowStamp}`;
        const itemFields: Record<string, unknown> = {
          id: { stringValue: itemDocId },
          orderId: { stringValue: finalOrderId },
          customerId: { stringValue: user.firebaseUid! },
          productId: { stringValue: item.productId },
          productType: { stringValue: item.productType },
          name: { stringValue: item.name },
          quantityLabel: { stringValue: item.quantityLabel },
          quantity: { integerValue: String(item.quantity) },
          originalPrice: { integerValue: String(item.originalPrice) },
          displayedPrice: { integerValue: String(item.displayedPrice) },
          autoDiscountPerUnit: { integerValue: String(item.autoDiscountPerUnit) },
          prepTimeMinutes: { integerValue: String(item.prepTimeMinutes) },
          lineTotal: { integerValue: String(item.lineTotal) },
        };
        if (item.selectedFlavour) {
          itemFields.selectedFlavour = { stringValue: item.selectedFlavour };
        }
        if (item.selectedWeightLabel) {
          itemFields.selectedWeightLabel = {
            stringValue: item.selectedWeightLabel.slice(0, 60),
          };
        }
        if (
          typeof item.selectedWeightGrams === 'number' &&
          Number.isFinite(item.selectedWeightGrams)
        ) {
          itemFields.selectedWeightGrams = {
            integerValue: String(Math.round(item.selectedWeightGrams)),
          };
        }
        if (item.scheduledDeliveryDate) {
          itemFields.scheduledDeliveryDate = {
            stringValue: item.scheduledDeliveryDate.slice(0, 10),
          };
        }
        writes.push({
          currentDocument: { exists: false },
          update: {
            name: `${docRoot}/orders/${finalOrderId}/items/${itemDocId}`,
            fields: itemFields,
          },
        });
      });

      const histId = `hist_pending_pay_${nowStamp}`;
      writes.push(
        {
          currentDocument: { exists: false },
          update: {
            name: `${docRoot}/orders/${finalOrderId}/status_history/${histId}`,
            fields: {
              id: { stringValue: histId },
              orderId: { stringValue: finalOrderId },
              customerId: { stringValue: user.firebaseUid },
              status: { stringValue: 'PAYMENT PENDING' },
              note: {
                stringValue: 'Order draft recorded. Awaiting full Razorpay payment completion.',
              },
              updatedBy: { stringValue: user.firebaseUid },
            },
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
        },
        {
          currentDocument: { exists: false },
          update: {
            name: `${docRoot}/payments/${finalPaymentId}`,
            fields: {
              paymentId: { stringValue: finalPaymentId },
              orderId: { stringValue: finalOrderId },
              customerId: { stringValue: user.firebaseUid },
              amount: { integerValue: String(pricing.finalAmount) },
              currency: { stringValue: 'INR' },
              status: { stringValue: 'pending' },
              signatureVerified: { booleanValue: false },
              verifiedByServer: { booleanValue: false },
            },
          },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        }
      );

      const draftStartMs = Date.now();
      let commitRes = await fsCommitWrites(fsToken, writes);
      const draftCommitMs = Date.now() - draftStartMs;
      if (!commitRes.ok && !serviceAccountToken && commitRes.status === 403) {
        const writeTargets = writes
          .map((w) => {
            const name = (w as { update?: { name?: string } }).update?.name || '';
            return name.split('/documents/')[1] || name;
          })
          .join(', ');
        console.error('[CreateOrder DraftCommit 403]', {
          orderId: finalOrderId,
          customerUid: user.firebaseUid,
          authSource: user.source,
          writeTargets,
          firestoreError: commitRes.error,
        });
      }

      if (!commitRes.ok) {
        // Recover cleanly if a parallel request committed the exact same draft moments earlier
        const isAlreadyExists =
          commitRes.status === 409 || Boolean(commitRes.error && /ALREADY_EXISTS/i.test(commitRes.error));
        if (isAlreadyExists) {
          const racedDoc = await fsGetDocument(fsToken, `orders/${encodeURIComponent(finalOrderId)}`);
          if (racedDoc.ok && racedDoc.data.customerId === user.firebaseUid) {
            if (
              racedDoc.data.paymentStatus === 'successful' ||
              racedDoc.data.paymentStatus === 'verified'
            ) {
              res.status(409).json({
                configured: true,
                error: 'Payment has already been completed for this order.',
              });
              return;
            }
            const existingRzpId =
              typeof racedDoc.data.razorpayOrderId === 'string'
                ? racedDoc.data.razorpayOrderId.trim()
                : '';
            if (existingRzpId) {
              res.json({
                ok: true,
                configured: true,
                id: existingRzpId,
                order_id: existingRzpId,
                razorpayOrderId: existingRzpId,
                zaikoraOrderId: finalOrderId,
                paymentId:
                  typeof racedDoc.data.paymentId === 'string' ? racedDoc.data.paymentId : finalPaymentId,
                receipt: finalOrderId,
                amount: amountPaise,
                amountInRupees: pricing.finalAmount,
                currency: 'INR',
                keyId,
                reusedExisting: true,
              });
              return;
            }
          }
        }

        const sanitizedDetail = (commitRes.error || '').replace(/[\r\n]+/g, ' ').slice(0, 180);
        logSecurityEvent({
          req,
          category: 'payment',
          eventType: 'ORDER_DRAFT_COMMIT_FAILED',
          severity: commitRes.status === 403 ? 'critical' : 'warning',
          endpoint: req.originalUrl,
          accountIdentifier: user.firebaseUid,
          actionTaken: `Firestore ${commitRes.status} saving order draft ${finalOrderId} (before Razorpay)`,
          result: `Rejected (HTTP ${commitRes.status})`,
          suspicious: false,
          notifyAdmin: commitRes.status === 403,
          details: sanitizedDetail,
        });
        console.error('[CreateOrder DraftCommitFailed]', {
          orderId: finalOrderId,
          status: commitRes.status,
          customerUid: user.firebaseUid,
          saConfigured: Boolean(serviceAccountToken),
          detail: sanitizedDetail,
        });
        res.status(commitRes.status === 403 ? 403 : 502).json({
          configured: true,
          draftSaved: false,
          firestoreStatus: commitRes.status,
          error:
            commitRes.status === 403
              ? 'Could not record order draft due to account/permission checks. Please refresh and sign in again.'
              : `Unable to save order draft: ${commitRes.error || 'Firestore commit error'}`,
        });
        return;
      }

      setExpectedOrderPayment({
        orderId: finalOrderId,
        customerUid: user.firebaseUid,
        amountRupees: pricing.finalAmount,
      });
      updateIdempotentStatus(finalOrderId, { status: 'PAYMENT PENDING' });

      // Step 2: Only after the draft is safely persisted in Firestore, create the Razorpay order.
      const rzpStartMs = Date.now();
      const rzpCreateRes = await createRazorpayOrderViaApi({
        amountPaise,
        currency: 'INR',
        receipt: finalOrderId,
        notes: {
          zaikoraOrderId: finalOrderId,
          customerUid: user.firebaseUid,
          ...(cleanIdempotencyKey ? { idempotencyKey: cleanIdempotencyKey } : {}),
        },
      });
      const rzpOrderMs = Date.now() - rzpStartMs;

      if (rzpCreateRes.ok === false) {
        logSecurityEvent({
          req,
          category: 'payment',
          eventType: 'RAZORPAY_ORDER_CREATION_FAILED',
          severity: !rzpCreateRes.configured ? 'critical' : 'warning',
          endpoint: req.originalUrl,
          accountIdentifier: user.firebaseUid,
          actionTaken: `Razorpay order creation failed for draft ${finalOrderId}`,
          result: `${rzpCreateRes.status}: ${rzpCreateRes.error}`.slice(0, 200),
          suspicious: false,
        });
        res.status(rzpCreateRes.status).json({
          configured: rzpCreateRes.configured,
          draftSaved: true,
          zaikoraOrderId: finalOrderId,
          error: rzpCreateRes.error,
        });
        return;
      }

      const rzpData = rzpCreateRes.order;

      // Persist linked razorpayOrderId back onto orders & payments draft
      const linkRes = await fsCommitWrites(fsToken, [
        {
          currentDocument: { exists: true },
          updateMask: { fieldPaths: ['razorpayOrderId', 'paymentStatus', 'status'] },
          update: {
            name: `${docRoot}/orders/${finalOrderId}`,
            fields: {
              razorpayOrderId: { stringValue: rzpData.id },
              paymentStatus: { stringValue: 'pending' },
              status: { stringValue: 'PAYMENT PENDING' },
            },
          },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        },
        {
          currentDocument: { exists: true },
          updateMask: { fieldPaths: ['razorpayOrderId', 'status'] },
          update: {
            name: `${docRoot}/payments/${finalPaymentId}`,
            fields: {
              razorpayOrderId: { stringValue: rzpData.id },
              status: { stringValue: 'pending' },
            },
          },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        },
      ]);
      if (!linkRes.ok) {
        console.warn('[CreateOrder LinkRazorpayId]', {
          orderId: finalOrderId,
          razorpayOrderId: rzpData.id,
          status: linkRes.status,
          error: linkRes.error,
        });
      }

      setExpectedOrderPayment({
        orderId: finalOrderId,
        customerUid: user.firebaseUid,
        amountRupees: pricing.finalAmount,
        razorpayOrderId: rzpData.id,
      });
      updateIdempotentStatus(finalOrderId, {
        status: 'PAYMENT PENDING',
        razorpayOrderId: rzpData.id,
      });

      logSecurityEvent({
        req,
        category: 'payment',
        eventType: 'RAZORPAY_ORDER_CREATED',
        severity: 'info',
        endpoint: req.originalUrl,
        accountIdentifier: user.firebaseUid,
        actionTaken: `Saved draft order ${finalOrderId} (₹${pricing.finalAmount}) and created Razorpay order ${rzpData.id}`,
        result: 'Success',
        suspicious: false,
      });

      console.info('[CreateOrder Timing]', {
        pricingMs,
        draftCommitMs,
        rzpOrderMs,
        totalMs: Date.now() - createStartMs,
      });

      res.json({
        ok: true,
        configured: true,
        draftSaved: true,
        id: rzpData.id,
        order_id: rzpData.id,
        razorpayOrderId: rzpData.id,
        zaikoraOrderId: finalOrderId,
        paymentId: finalPaymentId,
        receipt: finalOrderId,
        amount: rzpData.amount,
        amountInRupees: pricing.finalAmount,
        currency: rzpData.currency || 'INR',
        keyId,
      });
      return;
    }

    // Existing Firestore draft or retry path
    const verifiedPricing = await verifyAndComputeOrderAmountFromFirestore({
      req,
      bearerToken: fsToken,
      customerUid: user.firebaseUid,
      orderId: effectiveOrderId,
      clientAmountInRupees: body.amountInRupees,
      projectId,
      databaseId,
    });

    if (verifiedPricing.ok === false) {
      res.status(verifiedPricing.status).json({
        configured: true,
        restaurantClosed: verifiedPricing.restaurantClosed,
        stockConflict: verifiedPricing.stockConflict,
        error: verifiedPricing.error,
      });
      return;
    }

    const amount = verifiedPricing.verifiedAmountRupees;
    const existingOrderData = verifiedPricing.existingOrder;
    const amountPaise = Math.round(amount * 100);
    if (!Number.isFinite(amountPaise) || amountPaise < 100) {
      res.status(400).json({ error: 'Minimum payable amount for Razorpay is ₹1 (100 paise).' });
      return;
    }

    const existingExpected = getExpectedOrderPayment(effectiveOrderId);
    const isFailedRetry =
      existingOrderData.paymentStatus === 'failed' ||
      existingOrderData.status === 'PAYMENT FAILED';
    const reusableRzpId =
      !isFailedRetry &&
      ((existingExpected &&
        existingExpected.customerUid === user.firebaseUid &&
        existingExpected.amountRupees === amount &&
        existingExpected.razorpayOrderId) ||
        (typeof existingOrderData.razorpayOrderId === 'string' &&
        existingOrderData.razorpayOrderId.trim()
          ? existingOrderData.razorpayOrderId.trim()
          : ''));

    if (reusableRzpId) {
      const existingRzpStatus = await fetchRazorpayOrderByIdViaApi(reusableRzpId);
      if (existingRzpStatus.ok) {
        if (existingRzpStatus.order.status === 'paid') {
          res.status(409).json({
            ok: false,
            alreadyPaid: true,
            configured: true,
            draftSaved: true,
            zaikoraOrderId: effectiveOrderId,
            razorpayOrderId: reusableRzpId,
            error:
              'Payment has already been completed for this order. Checking and confirming your order status...',
          });
          return;
        }
        if (
          existingRzpStatus.order.amount === amountPaise &&
          existingRzpStatus.order.currency === 'INR'
        ) {
          setExpectedOrderPayment({
            orderId: effectiveOrderId,
            customerUid: user.firebaseUid,
            amountRupees: amount,
            razorpayOrderId: reusableRzpId,
          });
          res.json({
            ok: true,
            configured: true,
            draftSaved: true,
            id: reusableRzpId,
            order_id: reusableRzpId,
            razorpayOrderId: reusableRzpId,
            zaikoraOrderId: effectiveOrderId,
            paymentId:
              typeof existingOrderData.paymentId === 'string'
                ? existingOrderData.paymentId
                : undefined,
            receipt: effectiveOrderId,
            amount: amountPaise,
            amountInRupees: amount,
            currency: 'INR',
            keyId,
            reusedExisting: true,
          });
          return;
        }
      }
    }

    const rzpRetryCreate = await createRazorpayOrderViaApi({
      amountPaise,
      currency: 'INR',
      receipt: effectiveOrderId,
      notes: {
        zaikoraOrderId: effectiveOrderId,
        customerUid: user.firebaseUid,
        ...(cleanIdempotencyKey ? { idempotencyKey: cleanIdempotencyKey } : {}),
      },
    });

    if (rzpRetryCreate.ok === false) {
      logSecurityEvent({
        req,
        category: 'payment',
        eventType: 'RAZORPAY_ORDER_CREATION_FAILED',
        severity: !rzpRetryCreate.configured ? 'critical' : 'warning',
        endpoint: req.originalUrl,
        accountIdentifier: user.firebaseUid,
        actionTaken: `Razorpay order creation failed for ${effectiveOrderId}`,
        result: `${rzpRetryCreate.status}: ${rzpRetryCreate.error}`.slice(0, 200),
        suspicious: false,
      });

      res.status(rzpRetryCreate.status).json({
        configured: rzpRetryCreate.configured,
        draftSaved: true,
        zaikoraOrderId: effectiveOrderId,
        error: rzpRetryCreate.error,
      });
      return;
    }

    const rzpData = rzpRetryCreate.order;

    // Persist new razorpayOrderId into Firestore orders & payments documents cleanly
    const { docRoot } = getFirestorePaths();
    const persistWrites: Array<Record<string, unknown>> = [
      {
        currentDocument: { exists: true },
        updateMask: { fieldPaths: ['razorpayOrderId', 'paymentStatus', 'status'] },
        update: {
          name: `${docRoot}/orders/${effectiveOrderId}`,
          fields: {
            razorpayOrderId: { stringValue: rzpData.id },
            paymentStatus: { stringValue: 'pending' },
            status: { stringValue: 'PAYMENT PENDING' },
          },
        },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      },
    ];
    if (
      typeof existingOrderData.paymentId === 'string' &&
      SAFE_ID_REGEX.test(existingOrderData.paymentId)
    ) {
      persistWrites.push({
        currentDocument: { exists: true },
        updateMask: { fieldPaths: ['razorpayOrderId', 'status'] },
        update: {
          name: `${docRoot}/payments/${existingOrderData.paymentId}`,
          fields: {
            razorpayOrderId: { stringValue: rzpData.id },
            status: { stringValue: 'pending' },
          },
        },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      });
    }
    const persistRes = await fsCommitWrites(fsToken, persistWrites);
    if (!persistRes.ok) {
      console.warn('[CreateOrder RetryLinkRazorpayId]', {
        orderId: effectiveOrderId,
        razorpayOrderId: rzpData.id,
        status: persistRes.status,
        error: persistRes.error,
      });
    }

    setExpectedOrderPayment({
      orderId: effectiveOrderId,
      customerUid: user.firebaseUid,
      amountRupees: amount,
      razorpayOrderId: rzpData.id,
    });
    updateIdempotentStatus(effectiveOrderId, {
      status: 'PAYMENT PENDING',
      razorpayOrderId: rzpData.id,
    });

    logSecurityEvent({
      req,
      category: 'payment',
      eventType: 'RAZORPAY_ORDER_CREATED',
      severity: 'info',
      endpoint: req.originalUrl,
      accountIdentifier: user.firebaseUid,
      actionTaken: `Verified order ${effectiveOrderId} pricing (₹${amount}) and created Razorpay order ${rzpData.id}`,
      result: 'Success',
      suspicious: false,
    });

    res.json({
      ok: true,
      configured: true,
      draftSaved: true,
      id: rzpData.id,
      order_id: rzpData.id,
      razorpayOrderId: rzpData.id,
      zaikoraOrderId: effectiveOrderId,
      paymentId:
        typeof existingOrderData.paymentId === 'string' ? existingOrderData.paymentId : undefined,
      receipt: effectiveOrderId,
      amount: rzpData.amount,
      amountInRupees: amount,
      currency: rzpData.currency || 'INR',
      keyId,
    });
    } catch (err) {
      console.error('[CreateOrder Unhandled]', {
        message: err instanceof Error ? err.message : 'Unknown error',
      });
      if (!res.headersSent) {
        res.status(502).json({
          ok: false,
          configured: true,
          error: 'Temporary payment gateway error while initializing Razorpay order. Please try again.',
        });
      }
    }
  };

  app.post('/api/payments/create-order', handleCreateOrder);
  app.post('/api/create-order', handleCreateOrder);

  const handleVerifyPayment = async (req: express.Request, res: express.Response) => {
    try {
    const user = await verifyRequestAuth(req);
    if (!user || !user.firebaseUid || !user.firebaseIdToken) {
      res.status(401).json({ error: 'Authenticated Firebase session is required to verify payment.' });
      return;
    }

    const rawBody = (req.body || {}) as Record<string, unknown>;
    const razorpay_order_id = rawBody.razorpay_order_id ?? rawBody.razorpayOrderId;
    const razorpay_payment_id = rawBody.razorpay_payment_id ?? rawBody.razorpayPaymentId;
    const razorpay_signature = rawBody.razorpay_signature ?? rawBody.razorpaySignature;
    const orderId = rawBody.orderId;

    if (
      typeof razorpay_order_id !== 'string' ||
      typeof razorpay_payment_id !== 'string' ||
      typeof razorpay_signature !== 'string' ||
      !razorpay_order_id.trim() ||
      !razorpay_payment_id.trim() ||
      !razorpay_signature.trim()
    ) {
      res.status(400).json({ verified: false, error: 'Missing required Razorpay verification fields.' });
      return;
    }

    let resolvedOrderId =
      typeof orderId === 'string' && SAFE_ID_REGEX.test(orderId) ? orderId : '';

    if (!resolvedOrderId) {
      // Fallback: resolve internal ZK orderId from webhook store or Razorpay Order receipt
      const webhookMatch = getWebhookPaymentOutcome(razorpay_order_id);
      if (webhookMatch?.zaikoraOrderId && SAFE_ID_REGEX.test(webhookMatch.zaikoraOrderId)) {
        resolvedOrderId = webhookMatch.zaikoraOrderId;
      } else {
        const rzpOrderLookup = await fetchRazorpayOrderByIdViaApi(razorpay_order_id);
        if (rzpOrderLookup.ok) {
          const candidate = rzpOrderLookup.order.receipt || '';
          if (SAFE_ID_REGEX.test(candidate)) {
            resolvedOrderId = candidate;
          }
        }
      }
    }

    if (!resolvedOrderId || !SAFE_ID_REGEX.test(resolvedOrderId)) {
      res.status(400).json({ verified: false, error: 'Valid orderId could not be resolved.' });
      return;
    }

    await finalizeVerifiedPaymentForOrder({
      req,
      res,
      fbToken: user.firebaseIdToken,
      actorUid: user.firebaseUid,
      isAdminActor: false,
      orderId: resolvedOrderId,
      razorpayOrderId: razorpay_order_id.trim(),
      razorpayPaymentId: razorpay_payment_id.trim(),
      razorpaySignature: razorpay_signature.trim(),
      skipSignatureCheck: false,
      via: 'verify',
    });
    } catch (err) {
      console.error('[VerifyPayment Unhandled]', {
        message: err instanceof Error ? err.message : 'Unknown error',
      });
      if (!res.headersSent) {
        res.status(502).json({
          verified: false,
          error: 'Unable to verify payment right now. Please check Track Order to reconcile status.',
        });
      }
    }
  };

  app.post('/api/payments/verify', handleVerifyPayment);
  app.post('/api/verify-payment', handleVerifyPayment);

  app.post('/api/payments/reconcile', async (req, res) => {
    try {
    // Allow either dual-auth Admin (with Firestore active admin continuity fallback) OR authenticated customer owning the order
    let fbToken = '';
    let actorUid = '';
    let isAdminActor = false;

    const adminResolved = await resolveAdminSessionWithFirestoreFallback(req, {
      allowedRoles: ['super_admin', 'admin', 'manager'],
      requireFirebaseToken: true,
    });
    if (adminResolved.ok) {
      fbToken = adminResolved.fbToken;
      actorUid = adminResolved.session.uid;
      isAdminActor = true;
    }

    if (!fbToken) {
      const user = await verifyRequestAuth(req);
      if (!user?.firebaseUid || !user.firebaseIdToken) {
        res.status(401).json({ ok: false, error: 'Authentication required to reconcile payment.' });
        return;
      }
      fbToken = user.firebaseIdToken;
      actorUid = user.firebaseUid;
    }

    const { orderId, razorpayOrderId: rawRzpOrderId } = (req.body || {}) as {
      orderId?: unknown;
      razorpayOrderId?: unknown;
    };

    if (typeof orderId !== 'string' || !SAFE_ID_REGEX.test(orderId)) {
      res.status(400).json({ ok: false, error: 'Valid orderId is required.' });
      return;
    }

    const reconcileSaToken = await getFirebaseServiceAccountAccessToken().catch(() => null);
    const reconcileToken = reconcileSaToken || fbToken;

    const orderDoc = await fsGetDocument(reconcileToken, `orders/${encodeURIComponent(orderId)}`);
    if (!orderDoc.ok) {
      res.status(orderDoc.status === 404 ? 404 : orderDoc.status === 403 ? 403 : 502).json({
        ok: false,
        error:
          orderDoc.status === 404
            ? 'Order not found.'
            : orderDoc.status === 403
              ? 'Access denied for this order.'
              : 'Unable to load order.',
      });
      return;
    }

    const orderData = orderDoc.data;
    if (!isAdminActor && orderData.customerId !== actorUid) {
      res.status(403).json({ ok: false, error: 'Access denied for this order.' });
      return;
    }

    const isOrderFullySynced =
      orderData.paymentStatus === 'successful' &&
      orderData.status !== 'PAYMENT PENDING' &&
      orderData.status !== 'PAYMENT FAILED' &&
      orderData.status !== 'PAYMENT VERIFIED – ORDER UPDATE PENDING';

    if (isOrderFullySynced) {
      markVerifiedPaymentRecoveryResolved(orderId);
      res.json({
        ok: true,
        reconciled: true,
        alreadyVerified: true,
        verified: true,
        orderId,
        status: String(orderData.status || 'PENDING ADMIN APPROVAL'),
        paymentStatus: 'successful',
        razorpayOrderId: String(orderData.razorpayOrderId || ''),
        razorpayPaymentId: String(orderData.razorpayPaymentId || ''),
      });
      return;
    }

    // If the order already holds a verified razorpayPaymentId (e.g. from fallback sync), finalize directly after Razorpay API check
    if (
      typeof orderData.razorpayPaymentId === 'string' &&
      orderData.razorpayPaymentId.trim() &&
      (orderData.paymentStatus === 'verified' ||
        orderData.status === 'PAYMENT VERIFIED – ORDER UPDATE PENDING')
    ) {
      await finalizeVerifiedPaymentForOrder({
        req,
        res,
        fbToken,
        actorUid,
        isAdminActor,
        orderId,
        razorpayOrderId:
          (typeof orderData.razorpayOrderId === 'string' && orderData.razorpayOrderId.trim()) ||
          (typeof rawRzpOrderId === 'string' ? rawRzpOrderId.trim() : ''),
        razorpayPaymentId: orderData.razorpayPaymentId.trim(),
        skipSignatureCheck: true,
        via: 'reconcile',
      });
      return;
    }

    if (
      orderData.adminRejected === true ||
      orderData.status === 'REJECTED' ||
      orderData.status === 'Cancelled' ||
      orderData.status === 'REFUNDED' ||
      orderData.status === 'REFUND PROCESSING'
    ) {
      res.json({
        ok: true,
        reconciled: false,
        orderId,
        status: String(orderData.status || 'REJECTED'),
        paymentStatus: String(orderData.paymentStatus || 'failed'),
      });
      return;
    }

    const rzpOrderIdCandidate =
      (typeof rawRzpOrderId === 'string' && rawRzpOrderId.trim()) ||
      (typeof orderData.razorpayOrderId === 'string' && orderData.razorpayOrderId.trim()) ||
      getExpectedOrderPayment(orderId)?.razorpayOrderId ||
      '';

    // Check local verified webhook record first
    const webhookOutcome = getWebhookPaymentOutcome(rzpOrderIdCandidate, orderId);
    if (
      webhookOutcome &&
      (webhookOutcome.status === 'captured' || webhookOutcome.status === 'authorized') &&
      webhookOutcome.razorpayPaymentId
    ) {
      await finalizeVerifiedPaymentForOrder({
        req,
        res,
        fbToken,
        actorUid,
        isAdminActor,
        orderId,
        razorpayOrderId: webhookOutcome.razorpayOrderId || rzpOrderIdCandidate,
        razorpayPaymentId: webhookOutcome.razorpayPaymentId,
        skipSignatureCheck: true,
        via: 'reconcile',
      });
      return;
    }

    // Query Razorpay Orders & Payments REST API directly
    const lookupRes = await fetchRazorpayOrderPaymentsViaApi({
      razorpayOrderId: rzpOrderIdCandidate || undefined,
      zaikoraOrderId: orderId,
    });

    if (lookupRes.ok === false) {
      res.status(lookupRes.status).json({
        ok: false,
        reconciled: false,
        error: lookupRes.error,
      });
      return;
    }

    const lookup = lookupRes.lookup;
    if ((lookup.foundCaptured || lookup.foundAuthorized) && lookup.paymentId) {
      await finalizeVerifiedPaymentForOrder({
        req,
        res,
        fbToken,
        actorUid,
        isAdminActor,
        orderId,
        razorpayOrderId: lookup.razorpayOrderId || rzpOrderIdCandidate,
        razorpayPaymentId: lookup.paymentId,
        skipSignatureCheck: true,
        via: 'reconcile',
      });
      return;
    }

    if (lookup.foundFailed) {
      if (orderData.paymentStatus === 'pending') {
        const { docRoot } = getFirestorePaths();
        const histId = `hist_failed_${Date.now()}`;
        const failMsg = (lookup.failureReason || 'Payment failed at Razorpay gateway.').slice(0, 230);
        const failWrites: Array<Record<string, unknown>> = [
          {
            currentDocument: { exists: true },
            updateMask: {
              fieldPaths: ['paymentStatus', 'status', 'razorpayOrderId', 'razorpayPaymentId'],
            },
            update: {
              name: `${docRoot}/orders/${orderId}`,
              fields: {
                paymentStatus: { stringValue: 'failed' },
                status: { stringValue: 'PAYMENT FAILED' },
                razorpayOrderId: { stringValue: lookup.razorpayOrderId || rzpOrderIdCandidate },
                razorpayPaymentId: { stringValue: lookup.paymentId || '' },
              },
            },
            updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          },
          {
            currentDocument: { exists: false },
            update: {
              name: `${docRoot}/orders/${orderId}/status_history/${histId}`,
              fields: {
                id: { stringValue: histId },
                orderId: { stringValue: orderId },
                customerId: { stringValue: String(orderData.customerId || actorUid) },
                status: { stringValue: 'PAYMENT FAILED' },
                note: { stringValue: failMsg },
                updatedBy: { stringValue: actorUid },
              },
            },
            updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          },
        ];
        if (typeof orderData.paymentId === 'string' && SAFE_ID_REGEX.test(orderData.paymentId)) {
          failWrites.push({
            currentDocument: { exists: true },
            updateMask: {
              fieldPaths: [
                'status',
                'razorpayOrderId',
                'razorpayPaymentId',
                'signatureVerified',
                'verifiedByServer',
                'failureReason',
              ],
            },
            update: {
              name: `${docRoot}/payments/${orderData.paymentId}`,
              fields: {
                status: { stringValue: 'failed' },
                razorpayOrderId: { stringValue: lookup.razorpayOrderId || rzpOrderIdCandidate },
                razorpayPaymentId: { stringValue: lookup.paymentId || '' },
                signatureVerified: { booleanValue: false },
                verifiedByServer: { booleanValue: false },
                failureReason: { stringValue: failMsg },
              },
            },
            updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          });
        }
        await fsCommitWrites(fbToken, failWrites).catch(() => undefined);
      }

      res.json({
        ok: true,
        reconciled: false,
        orderId,
        status: 'PAYMENT FAILED',
        paymentStatus: 'failed',
        razorpayOrderId: lookup.razorpayOrderId || rzpOrderIdCandidate,
        razorpayPaymentId: lookup.paymentId,
        error: lookup.failureReason || 'Payment failed at Razorpay gateway.',
      });
      return;
    }

    res.json({
      ok: true,
      reconciled: false,
      orderId,
      status: String(orderData.status || 'PAYMENT PENDING'),
      paymentStatus: String(orderData.paymentStatus || 'pending'),
      razorpayOrderId: lookup.razorpayOrderId || rzpOrderIdCandidate,
      message: 'No completed payment found on Razorpay yet.',
    });
    } catch (err) {
      console.error('[ReconcilePayment Unhandled]', {
        message: err instanceof Error ? err.message : 'Unknown error',
      });
      if (!res.headersSent) {
        res.status(502).json({
          ok: false,
          reconciled: false,
          error: 'Unable to reconcile payment status right now. Please try again.',
        });
      }
    }
  });

  app.post('/api/payments/mark-failed', async (req, res) => {
    try {
    const user = await verifyRequestAuth(req);
    if (!user?.firebaseUid || !user.firebaseIdToken) {
      res.status(401).json({ ok: false, error: 'Authentication required.' });
      return;
    }

    const { orderId, reason, razorpayOrderId, razorpayPaymentId } = req.body as {
      orderId?: unknown;
      reason?: unknown;
      razorpayOrderId?: unknown;
      razorpayPaymentId?: unknown;
    };

    if (typeof orderId !== 'string' || !SAFE_ID_REGEX.test(orderId)) {
      res.status(400).json({ ok: false, error: 'Valid orderId is required.' });
      return;
    }

    const cleanReason =
      typeof reason === 'string' && reason.trim()
        ? reason.trim().slice(0, 230)
        : 'Payment was cancelled or failed before completion.';

    const markFailedSaToken = await getFirebaseServiceAccountAccessToken().catch(() => null);
    const markFailedToken = markFailedSaToken || user.firebaseIdToken;

    const orderDoc = await fsGetDocument(markFailedToken, `orders/${encodeURIComponent(orderId)}`);
    if (!orderDoc.ok) {
      res.status(orderDoc.status === 404 ? 404 : orderDoc.status === 403 ? 403 : 502).json({
        ok: false,
        error:
          orderDoc.status === 404
            ? 'Order not found.'
            : orderDoc.status === 403
              ? 'Access denied.'
              : 'Unable to load order.',
      });
      return;
    }
    const orderData = orderDoc.data;
    if (orderData.customerId !== user.firebaseUid) {
      res.status(403).json({ ok: false, error: 'Access denied.' });
      return;
    }
    if (orderData.paymentStatus !== 'pending' && orderData.paymentStatus !== 'failed') {
      res.status(409).json({ ok: false, error: 'Payment for this order is already completed or closed.' });
      return;
    }

    const { docRoot } = getFirestorePaths();
    const orderFieldPaths = ['paymentStatus', 'status'];
    const orderFields: Record<string, unknown> = {
      paymentStatus: { stringValue: 'failed' },
      status: { stringValue: 'PAYMENT FAILED' },
    };
    if (typeof razorpayOrderId === 'string' && razorpayOrderId) {
      orderFieldPaths.push('razorpayOrderId');
      orderFields.razorpayOrderId = { stringValue: razorpayOrderId.slice(0, 128) };
    }
    if (typeof razorpayPaymentId === 'string' && razorpayPaymentId) {
      orderFieldPaths.push('razorpayPaymentId');
      orderFields.razorpayPaymentId = { stringValue: razorpayPaymentId.slice(0, 128) };
    }

    const histId = `hist_failed_${Date.now()}`;
    const writes: Array<Record<string, unknown>> = [
      {
        currentDocument: { exists: true },
        updateMask: { fieldPaths: orderFieldPaths },
        update: {
          name: `${docRoot}/orders/${orderId}`,
          fields: orderFields,
        },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      },
      {
        currentDocument: { exists: false },
        update: {
          name: `${docRoot}/orders/${orderId}/status_history/${histId}`,
          fields: {
            id: { stringValue: histId },
            orderId: { stringValue: orderId },
            customerId: { stringValue: user.firebaseUid },
            status: { stringValue: 'PAYMENT FAILED' },
            note: { stringValue: cleanReason },
            updatedBy: { stringValue: user.firebaseUid },
          },
        },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      },
    ];

    if (typeof orderData.paymentId === 'string' && SAFE_ID_REGEX.test(orderData.paymentId)) {
      const payFieldPaths = ['status', 'signatureVerified', 'verifiedByServer', 'failureReason'];
      const payFields: Record<string, unknown> = {
        status: { stringValue: 'failed' },
        signatureVerified: { booleanValue: false },
        verifiedByServer: { booleanValue: false },
        failureReason: { stringValue: cleanReason },
      };
      if (typeof razorpayOrderId === 'string' && razorpayOrderId) {
        payFieldPaths.push('razorpayOrderId');
        payFields.razorpayOrderId = { stringValue: razorpayOrderId.slice(0, 128) };
      }
      if (typeof razorpayPaymentId === 'string' && razorpayPaymentId) {
        payFieldPaths.push('razorpayPaymentId');
        payFields.razorpayPaymentId = { stringValue: razorpayPaymentId.slice(0, 128) };
      }
      writes.push({
        currentDocument: { exists: true },
        updateMask: { fieldPaths: payFieldPaths },
        update: {
          name: `${docRoot}/payments/${orderData.paymentId}`,
          fields: payFields,
        },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      });
    }

    const commitRes = await fsCommitWrites(markFailedToken, writes);
    if (!commitRes.ok) {
      console.error('[MarkPaymentFailed CommitError]', {
        orderId,
        status: commitRes.status,
        error: commitRes.error,
      });
      res.status(commitRes.status === 403 ? 403 : 502).json({
        ok: false,
        error: commitRes.error || 'Unable to record failed payment.',
      });
      return;
    }

    updateIdempotentStatus(orderId, { status: 'PAYMENT FAILED' });

    logSecurityEvent({
      req,
      category: 'payment',
      eventType: 'ORDER_PAYMENT_FAILED',
      severity: 'info',
      endpoint: '/api/payments/mark-failed',
      accountIdentifier: user.firebaseUid,
      actionTaken: `Recorded PAYMENT FAILED for order ${orderId}`,
      result: 'PAYMENT FAILED',
      suspicious: false,
      details: cleanReason,
    });

    res.json({ ok: true, orderId, status: 'PAYMENT FAILED' });
    } catch (err) {
      console.error('[MarkPaymentFailed Unhandled]', {
        message: err instanceof Error ? err.message : 'Unknown error',
      });
      if (!res.headersSent) {
        res.status(502).json({
          ok: false,
          error: 'Unable to record failed payment right now.',
        });
      }
    }
  });

  const handleRazorpayWebhook = (req: express.Request, res: express.Response) => {
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
    if (!webhookSecret) {
      res.status(503).json({ error: 'RAZORPAY_WEBHOOK_SECRET is not configured.' });
      return;
    }

    const signature = req.headers['x-razorpay-signature'];
    const eventId = req.headers['x-razorpay-event-id'];
    const reqWithRaw = req as express.Request & { rawBody?: Buffer; rawLambdaBody?: Buffer };
    const rawBody =
      reqWithRaw.rawBody ||
      reqWithRaw.rawLambdaBody ||
      (Buffer.isBuffer(req.body)
        ? req.body
        : typeof req.body === 'string'
          ? Buffer.from(req.body, 'utf8')
          : undefined);

    if (typeof signature !== 'string' || !rawBody) {
      res.status(400).json({ error: 'Missing webhook signature or payload.' });
      return;
    }

    const expectedSignature = crypto
      .createHmac('sha256', webhookSecret)
      .update(rawBody)
      .digest('hex');

    const expectedBuf = Buffer.from(expectedSignature, 'utf8');
    const providedBuf = Buffer.from(signature, 'utf8');

    if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
      logSecurityEvent({
        req,
        category: 'payment',
        eventType: 'RAZORPAY_WEBHOOK_INVALID_SIGNATURE',
        severity: 'critical',
        endpoint: req.originalUrl,
        accountIdentifier: 'webhook',
        actionTaken: 'Rejected Razorpay webhook with invalid HMAC signature',
        result: 'Rejected (HTTP 400)',
        suspicious: true,
        notifyAdmin: true,
      });
      res.status(400).json({ error: 'Invalid Razorpay webhook signature.' });
      return;
    }

    if (typeof eventId === 'string' && hasProcessedWebhookEvent(eventId)) {
      res.json({ status: 'duplicate_ignored' });
      return;
    }

    let parsedBody: Record<string, unknown> = {};
    if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      parsedBody = req.body as Record<string, unknown>;
    } else {
      try {
        parsedBody = JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>;
      } catch {
        parsedBody = {};
      }
    }

    if (typeof eventId === 'string') {
      markProcessedWebhookEvent(eventId);
    }

    const payload = parsedBody as {
      event?: string;
      payload?: {
        payment?: {
          entity?: {
            id?: string;
            order_id?: string;
            amount?: number;
            status?: string;
            error_description?: string;
            notes?: { zaikoraOrderId?: string };
          };
        };
        order?: {
          entity?: {
            id?: string;
            receipt?: string;
            amount?: number;
            status?: string;
            notes?: { zaikoraOrderId?: string };
          };
        };
        refund?: {
          entity?: {
            id?: string;
            payment_id?: string;
            amount?: number;
            status?: string;
            notes?: { zaikoraOrderId?: string };
          };
        };
      };
    };

    const paymentEntity = payload.payload?.payment?.entity;
    const orderEntity = payload.payload?.order?.entity;
    const refundEntity = payload.payload?.refund?.entity;
    const zaikoraOrderId =
      paymentEntity?.notes?.zaikoraOrderId ||
      orderEntity?.notes?.zaikoraOrderId ||
      orderEntity?.receipt ||
      refundEntity?.notes?.zaikoraOrderId;

    if (zaikoraOrderId && typeof paymentEntity?.amount === 'number') {
      const expectedOrder = getExpectedOrderPayment(zaikoraOrderId);
      if (expectedOrder && expectedOrder.amountRupees * 100 !== paymentEntity.amount) {
        logSecurityEvent({
          req,
          category: 'payment',
          eventType: 'WEBHOOK_AMOUNT_MISMATCH',
          severity: 'critical',
          endpoint: req.originalUrl,
          accountIdentifier: zaikoraOrderId,
          actionTaken: `Webhook amount mismatch for ${zaikoraOrderId}: expected ${expectedOrder.amountRupees * 100}p, got ${paymentEntity.amount}p`,
          result: 'Flagged',
          suspicious: true,
          notifyAdmin: true,
        });
      }
    }

    if (paymentEntity?.id || orderEntity?.id) {
      const rzpOrderId = paymentEntity?.order_id || orderEntity?.id || '';
      const outcomeStatus =
        payload.event === 'order.paid'
          ? 'captured'
          : payload.event === 'payment.failed'
            ? 'failed'
            : paymentEntity?.status || orderEntity?.status || 'received';

      recordWebhookPaymentOutcome({
        event: payload.event || 'unknown',
        razorpayPaymentId: paymentEntity?.id || '',
        razorpayOrderId: rzpOrderId,
        zaikoraOrderId,
        status: outcomeStatus,
        amountPaise: paymentEntity?.amount || orderEntity?.amount || 0,
        failureReason: paymentEntity?.error_description,
      });

      if (outcomeStatus === 'captured' && paymentEntity?.id && zaikoraOrderId) {
        recordProcessedPayment({
          paymentId: paymentEntity.id,
          orderId: zaikoraOrderId,
          razorpayOrderId: rzpOrderId,
          amountRupees: Math.round((paymentEntity.amount || 0) / 100),
        });
      }
    }

    // Sync local refund record if Razorpay webhook reports refund status updates
    if (refundEntity?.id) {
      const tracked = getRefundByOrderOrPayment(
        zaikoraOrderId || '',
        refundEntity.payment_id
      );
      if (tracked) {
        const mappedStatus =
          refundEntity.status === 'processed'
            ? 'Refund Completed'
            : refundEntity.status === 'failed'
              ? 'Refund Rejected'
              : 'Refund Processing';
        upsertRefundRecord({
          ...tracked,
          refundId: refundEntity.id,
          status: mappedStatus,
          razorpayStatus: refundEntity.status || tracked.razorpayStatus,
          updatedAt: new Date().toISOString(),
          completedAt:
            refundEntity.status === 'processed' ? new Date().toISOString() : tracked.completedAt,
        });
      }
    }

    recentWebhookLogs.unshift({
      eventId: typeof eventId === 'string' ? eventId : `evt_${Date.now()}`,
      event: payload.event || 'unknown',
      orderId: zaikoraOrderId,
      paymentId: paymentEntity?.id || refundEntity?.payment_id,
      status: refundEntity?.status || paymentEntity?.status || orderEntity?.status || 'received',
      receivedAt: new Date().toISOString(),
    });
    if (recentWebhookLogs.length > 50) {
      recentWebhookLogs.pop();
    }

    logSecurityEvent({
      req,
      category: 'payment',
      eventType: 'RAZORPAY_WEBHOOK_PROCESSED',
      severity: 'info',
      endpoint: req.originalUrl,
      accountIdentifier:
        zaikoraOrderId || paymentEntity?.id || orderEntity?.id || refundEntity?.id || 'webhook',
      actionTaken: `Processed verified Razorpay webhook (${payload.event || 'unknown'})`,
      result: refundEntity?.status || paymentEntity?.status || orderEntity?.status || 'ok',
      suspicious: false,
    });

    res.json({ status: 'ok' });
  };

  app.post('/api/payments/webhook', handleRazorpayWebhook);
  app.post('/api/webhook', handleRazorpayWebhook);

  app.get('/api/payments/webhook-events', async (req, res) => {
    const resolved = await resolveAdminSessionWithFirestoreFallback(req);
    if (resolved.ok === false) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }
    res.json({ events: recentWebhookLogs });
  });

  // --- Admin Order Approval, Rejection & Refund Sync ---

  async function verifyAdminDualAuth(
    req: express.Request,
    res: express.Response
  ): Promise<{ adminSession: AccountingAuthSession; fbToken: string } | null> {
    const resolved = await resolveAdminSessionWithFirestoreFallback(req, {
      allowedRoles: ['super_admin', 'admin', 'manager'],
      requireFirebaseToken: true,
    });
    if (resolved.ok === false) {
      if (resolved.status === 401) {
        logSecurityEvent({
          req,
          category: 'admin',
          eventType: 'UNAUTHORISED_ADMIN_API_ACCESS',
          severity: 'warning',
          endpoint: req.originalUrl,
          actionTaken: `Blocked unauthenticated access to protected admin endpoint ${req.path}`,
          result: 'Rejected (HTTP 401)',
          suspicious: true,
        });
      }
      res.status(resolved.status).json({ error: resolved.error });
      return null;
    }
    return { adminSession: resolved.session, fbToken: resolved.fbToken };
  }

  app.post('/api/admin/orders/:orderId/accept', async (req, res) => {
    const auth = await verifyAdminDualAuth(req, res);
    if (!auth) return;

    const orderId = req.params.orderId;
    if (!SAFE_ID_REGEX.test(orderId)) {
      res.status(400).json({ accepted: false, error: 'Invalid orderId.' });
      return;
    }

    const orderDoc = await fsGetDocument(auth.fbToken, `orders/${encodeURIComponent(orderId)}`);
    if (!orderDoc.ok) {
      res.status(orderDoc.status === 404 ? 404 : 502).json({
        accepted: false,
        error: orderDoc.status === 404 ? 'Order not found.' : 'Unable to load order.',
      });
      return;
    }

    const order = orderDoc.data;
    if (order.adminRejected === true || order.status === 'REJECTED' || order.status === 'Cancelled' || order.status === 'REFUNDED' || order.status === 'REFUND PROCESSING') {
      res.status(409).json({ accepted: false, error: 'This order was already rejected or closed.' });
      return;
    }
    if (order.adminAccepted === true) {
      res.json({ accepted: true, alreadyAccepted: true, orderId, status: String(order.status || 'CONFIRMED') });
      return;
    }

    // Re-verify payment server-side before allowing kitchen acceptance
    if (order.paymentStatus !== 'successful' && order.paymentStatus !== 'verified') {
      res.status(400).json({
        accepted: false,
        error: `Cannot accept order while payment status is "${String(order.paymentStatus || 'pending')}". Payment must be verified first.`,
      });
      return;
    }

    const rzpPaymentId = typeof order.razorpayPaymentId === 'string' ? order.razorpayPaymentId.trim() : '';
    const rzpOrderId = typeof order.razorpayOrderId === 'string' ? order.razorpayOrderId.trim() : '';
    if (!rzpPaymentId) {
      res.status(400).json({
        accepted: false,
        error: 'Cannot accept order: Razorpay payment transaction reference is missing.',
      });
      return;
    }

    const processedPay = getProcessedPayment(rzpPaymentId);
    if (processedPay && processedPay.orderId !== orderId) {
      res.status(409).json({
        accepted: false,
        error: 'Payment transaction reference conflicts with another order.',
      });
      return;
    }

    const finalAmountRupees = Number(order.finalAmount || 0);
    const liveVerify = await verifyRazorpayPaymentViaApi({
      razorpayPaymentId: rzpPaymentId,
      expectedRazorpayOrderId: rzpOrderId || undefined,
      expectedAmountPaise: finalAmountRupees > 0 ? Math.round(finalAmountRupees * 100) : undefined,
    });
    if (liveVerify.ok === false) {
      res.status(liveVerify.status).json({
        accepted: false,
        error: `Payment verification check failed before acceptance: ${liveVerify.error}`,
      });
      return;
    }

    const { estimatedPrepMinutes, note } = (req.body || {}) as {
      estimatedPrepMinutes?: unknown;
      note?: unknown;
    };
    const prepMinutes =
      Number.isInteger(Number(estimatedPrepMinutes)) && Number(estimatedPrepMinutes) >= 1 && Number(estimatedPrepMinutes) <= 1440
        ? Number(estimatedPrepMinutes)
        : Number(order.estimatedPrepMinutes || 60);
    const acceptNote =
      typeof note === 'string' && note.trim()
        ? note.trim().slice(0, 240)
        : ORDER_ACCEPTED_NOTIFICATION_MESSAGE;

    const notificationDetail = 'Live in-website notification delivered.';

    const { projectId, databaseId, docRoot } = getFirestorePaths();
    const customerId = String(order.customerId || '');
    const needDefensiveDeduct = order.inventoryDeducted !== true;
    const aggregatedAcceptItems = new Map<
      string,
      { productId: string; productType: 'food' | 'cake'; qty: number; name: string }
    >();

    if (needDefensiveDeduct) {
      const itemsQuery = await runFirestoreQuery({
        projectId,
        databaseId,
        collectionId: 'items',
        parentRelativePath: `orders/${orderId}`,
        limit: 100,
        bearerToken: auth.fbToken,
      });
      if (itemsQuery.ok) {
        for (const item of itemsQuery.docs) {
          const productId = typeof item.productId === 'string' ? item.productId : '';
          const productType = item.productType === 'cake' ? 'cake' : 'food';
          const qty = typeof item.quantity === 'number' ? Math.round(item.quantity) : 0;
          const itemName = typeof item.name === 'string' && item.name ? item.name : productId;
          if (!productId || qty < 1) continue;
          const key = `${productType}:${productId}`;
          const prev = aggregatedAcceptItems.get(key);
          aggregatedAcceptItems.set(key, {
            productId,
            productType,
            qty: (prev?.qty || 0) + qty,
            name: prev?.name || itemName,
          });
        }
      }
    }

    const serviceTokenAccept = await getFirebaseServiceAccountAccessToken().catch(() => null);
    const acceptWriteToken = serviceTokenAccept || auth.fbToken;

    let acceptCommitOk = false;
    let acceptCommitErr = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      const freshOrderDoc =
        attempt === 0 && !serviceTokenAccept
          ? orderDoc
          : await fsGetDocument(acceptWriteToken, `orders/${encodeURIComponent(orderId)}`);
      if (!freshOrderDoc.ok) {
        acceptCommitErr = freshOrderDoc.error || 'Unable to load order.';
        break;
      }
      const curOrder = freshOrderDoc.data;
      if (curOrder.adminAccepted === true) {
        res.json({
          accepted: true,
          alreadyAccepted: true,
          orderId,
          status: String(curOrder.status || 'CONFIRMED'),
        });
        return;
      }

      const histId = `hist_confirmed_${Date.now() + attempt}`;
      const orderMask = ['status', 'adminAccepted', 'adminAcceptedBy', 'estimatedPrepMinutes'];
      const orderFields: Record<string, unknown> = {
        status: { stringValue: 'CONFIRMED' },
        adminAccepted: { booleanValue: true },
        adminAcceptedBy: { stringValue: auth.adminSession.uid },
        estimatedPrepMinutes: { integerValue: String(prepMinutes) },
      };
      const orderTransforms: Array<Record<string, unknown>> = [
        { fieldPath: 'adminAcceptedAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ];

      const extraInventoryWrites: Array<Record<string, unknown>> = [];
      if (curOrder.inventoryDeducted !== true && aggregatedAcceptItems.size > 0) {
        const entries = Array.from(aggregatedAcceptItems.values());
        const menuDocs = await Promise.all(
          entries.map((entry) =>
            fsGetDocument(
              acceptWriteToken,
              `${entry.productType === 'cake' ? 'cake_menu' : 'food_menu'}/${encodeURIComponent(entry.productId)}`
            )
          )
        );
        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i];
          const menuDoc = menuDocs[i];
          if (!menuDoc.ok) continue;
          const norm = normalizeInventoryFields(menuDoc.data, {
            isCake: entry.productType === 'cake',
          });
          if (norm.stockMode === 'limited') {
            if (norm.stockQuantity < entry.qty) {
              res.status(409).json({
                accepted: false,
                error: `Insufficient remaining stock for "${entry.name}" (${norm.stockQuantity} left, order needs ${entry.qty}). Reject order or restock first.`,
              });
              return;
            }
            const newStock = Math.max(0, norm.stockQuantity - entry.qty);
            const histStockId = `${orderId}_${entry.productId}`.slice(0, 128);
            const col = entry.productType === 'cake' ? 'cake_menu' : 'food_menu';
            extraInventoryWrites.push(
              {
                currentDocument: menuDoc.updateTime
                  ? { updateTime: menuDoc.updateTime }
                  : { exists: true },
                updateMask: {
                  fieldPaths: [
                    'stockQuantity',
                    'soldOut',
                    'lastStockUpdatedBy',
                    'lastStockOrderId',
                  ],
                },
                update: {
                  name: `${docRoot}/${col}/${entry.productId}`,
                  fields: {
                    stockQuantity: { integerValue: String(newStock) },
                    soldOut: { booleanValue: newStock === 0 },
                    lastStockUpdatedBy: { stringValue: auth.adminSession.uid },
                    lastStockOrderId: { stringValue: orderId },
                  },
                },
                updateTransforms: [
                  { fieldPath: 'lastStockUpdatedAt', setToServerValue: 'REQUEST_TIME' },
                  { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
                ],
              },
              {
                currentDocument: { exists: false },
                update: {
                  name: `${docRoot}/stock_history/${histStockId}`,
                  fields: {
                    historyId: { stringValue: histStockId },
                    productId: { stringValue: entry.productId },
                    productName: { stringValue: entry.name.slice(0, 120) },
                    productType: { stringValue: entry.productType },
                    actionType: { stringValue: 'order_deduction' },
                    previousStock: { integerValue: String(norm.stockQuantity) },
                    changeDelta: { integerValue: String(-entry.qty) },
                    newStock: { integerValue: String(newStock) },
                    stockUnit: { stringValue: norm.stockUnit },
                    stockMode: { stringValue: 'limited' },
                    orderId: { stringValue: orderId },
                    actorUid: { stringValue: auth.adminSession.uid },
                    reason: { stringValue: `Order ${orderId} admin-accept stock deduction`.slice(0, 240) },
                  },
                },
                updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
              }
            );
          }
        }
        orderMask.push('inventoryDeducted', 'inventoryRestored');
        orderFields.inventoryDeducted = { booleanValue: true };
        orderFields.inventoryRestored = { booleanValue: false };
        orderTransforms.push({ fieldPath: 'inventoryDeductedAt', setToServerValue: 'REQUEST_TIME' });
      }

      const criticalWrites: Array<Record<string, unknown>> = [
        {
          currentDocument: freshOrderDoc.updateTime
            ? { updateTime: freshOrderDoc.updateTime }
            : { exists: true },
          updateMask: { fieldPaths: orderMask },
          update: {
            name: `${docRoot}/orders/${orderId}`,
            fields: orderFields,
          },
          updateTransforms: orderTransforms,
        },
        ...extraInventoryWrites,
      ];

      const commitRes = await fsCommitWrites(acceptWriteToken, criticalWrites);
      if (commitRes.ok) {
        acceptCommitOk = true;
        // Stage 2 best-effort history + customer notification (isolated from critical order update)
        const stage2Writes: Array<Record<string, unknown>> = [
          {
            currentDocument: { exists: false },
            update: {
              name: `${docRoot}/orders/${orderId}/status_history/${histId}`,
              fields: {
                id: { stringValue: histId },
                orderId: { stringValue: orderId },
                customerId: { stringValue: customerId },
                status: { stringValue: 'CONFIRMED' },
                note: { stringValue: acceptNote },
                updatedBy: { stringValue: auth.adminSession.uid },
              },
            },
            updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          },
        ];
        if (customerId) {
          const notifId = `notif_confirmed_${Date.now() + attempt}`;
          stage2Writes.push({
            currentDocument: { exists: false },
            update: {
              name: `${docRoot}/customers/${customerId}/notifications/${notifId}`,
              fields: {
                id: { stringValue: notifId },
                customerId: { stringValue: customerId },
                orderId: { stringValue: orderId },
                title: { stringValue: 'Order Confirmed by ZAIKORA KITCHENS' },
                message: { stringValue: ORDER_ACCEPTED_NOTIFICATION_MESSAGE },
                smsSent: { booleanValue: false },
                smsStatusDetail: { stringValue: notificationDetail },
                read: { booleanValue: false },
              },
            },
            updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          });
        }
        await Promise.allSettled(
          stage2Writes.map((w) => fsCommitWrites(acceptWriteToken, [w]))
        );
        break;
      }
      if ((commitRes.status === 409 || commitRes.status === 412) && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 45 + attempt * 50));
        continue;
      }
      acceptCommitErr = commitRes.error || 'commit error';
      break;
    }

    if (!acceptCommitOk) {
      res.status(502).json({
        accepted: false,
        error: `Unable to confirm order in Firestore: ${acceptCommitErr || 'commit error'}`,
      });
      return;
    }

    updateIdempotentStatus(orderId, { status: 'CONFIRMED' });
    logAdminAuditAction({
      req,
      adminUid: auth.adminSession.uid,
      action: 'ACCEPT_ORDER',
      target: orderId,
      details: `Confirmed verified order ${orderId} (prep ${prepMinutes}m, payment ${rzpPaymentId})`,
    });

    await Promise.allSettled([
      syncVerifiedOrderToSalesRegister({
        deps: accountingDeps,
        bearerToken: auth.fbToken,
        orderId,
        actorUid: auth.adminSession.uid,
      }),
      deductRecipeInventoryForConfirmedOrder({
        deps: accountingDeps,
        bearerToken: auth.fbToken,
        orderId,
        actorUid: auth.adminSession.uid,
      }),
    ]);

    res.json({
      accepted: true,
      orderId,
      status: 'CONFIRMED',
      estimatedPrepMinutes: prepMinutes,
    });
  });

  app.post('/api/admin/orders/:orderId/status', async (req, res) => {
    const auth = await verifyAdminDualAuth(req, res);
    if (!auth) return;

    const orderId = req.params.orderId;
    if (!SAFE_ID_REGEX.test(orderId)) {
      res.status(400).json({ ok: false, error: 'Invalid orderId.' });
      return;
    }

    const ALLOWED_STAGE_STATUSES = new Set([
      'CONFIRMED',
      'PREPARING',
      'READY',
      'OUT FOR DELIVERY',
      'READY FOR COLLECTION',
      'DELIVERED',
      'COLLECTED',
      'Confirmed',
      'Preparing',
      'Ready',
      'Out for Delivery',
      'Ready for Collection',
      'Delivered',
      'Collected',
    ]);

    const { status, estimatedPrepMinutes, readySoonerNotice } = (req.body || {}) as {
      status?: unknown;
      estimatedPrepMinutes?: unknown;
      readySoonerNotice?: unknown;
    };

    const targetStatus = typeof status === 'string' ? status.trim() : '';
    if (!ALLOWED_STAGE_STATUSES.has(targetStatus)) {
      res.status(400).json({
        ok: false,
        error: `Invalid order status "${targetStatus || '(empty)'}".`,
      });
      return;
    }

    const serviceToken = await getFirebaseServiceAccountAccessToken().catch(() => null);
    const writeToken = serviceToken || auth.fbToken;
    const { docRoot } = getFirestorePaths();

    const clampPrepMinutes = (val: unknown, fallback = 60): number => {
      const n = Number(val);
      if (Number.isFinite(n) && n >= 1) {
        return Math.min(1440, Math.max(1, Math.round(n)));
      }
      const fb = Number(fallback);
      if (Number.isFinite(fb) && fb >= 1) {
        return Math.min(1440, Math.max(1, Math.round(fb)));
      }
      return 60;
    };

    let commitOk = false;
    let commitErr = '';
    let finalPrepMinutes = 30;
    let finalNotice = '';
    let customerId = '';
    let statusNote = `Updated to ${targetStatus}`;
    if (targetStatus === 'OUT FOR DELIVERY' || targetStatus === 'Out for Delivery') {
      statusNote = DELIVERY_TRANSIT_MESSAGE;
    } else if (targetStatus === 'READY FOR COLLECTION' || targetStatus === 'Ready for Collection') {
      statusNote = COLLECTION_READY_MESSAGE;
    }

    for (let attempt = 0; attempt < 3; attempt++) {
      const orderDoc = await fsGetDocument(writeToken, `orders/${encodeURIComponent(orderId)}`);
      if (!orderDoc.ok) {
        res.status(orderDoc.status === 404 ? 404 : 502).json({
          ok: false,
          error: orderDoc.status === 404 ? 'Order not found.' : (orderDoc.error || 'Unable to load order.'),
        });
        return;
      }

      const order = orderDoc.data;
      if (
        order.adminRejected === true ||
        order.status === 'REJECTED' ||
        order.status === 'Cancelled' ||
        order.status === 'REFUNDED' ||
        order.status === 'REFUND PROCESSING'
      ) {
        res.status(409).json({
          ok: false,
          error: 'This order was already rejected or closed.',
        });
        return;
      }
      if (order.adminAccepted !== true) {
        res.status(400).json({
          ok: false,
          error: 'Accept and confirm this order before advancing kitchen stages.',
        });
        return;
      }
      if (order.paymentStatus !== 'successful' && order.paymentStatus !== 'verified') {
        res.status(400).json({
          ok: false,
          error: `Only paid orders can advance stages (payment status: "${String(order.paymentStatus || 'pending')}").`,
        });
        return;
      }

      customerId = String(order.customerId || '');
      finalPrepMinutes = clampPrepMinutes(estimatedPrepMinutes, Number(order.estimatedPrepMinutes || 30));
      const cleanNotice =
        typeof readySoonerNotice === 'string' && readySoonerNotice.trim()
          ? readySoonerNotice.trim().slice(0, 200)
          : typeof order.readySoonerNotice === 'string' && order.readySoonerNotice.trim()
            ? order.readySoonerNotice.trim().slice(0, 200)
            : '';
      finalNotice = cleanNotice;

      const orderMask = ['status', 'estimatedPrepMinutes'];
      const orderFields: Record<string, unknown> = {
        status: { stringValue: targetStatus },
        estimatedPrepMinutes: { integerValue: String(finalPrepMinutes) },
      };
      if (cleanNotice) {
        orderMask.push('readySoonerNotice');
        orderFields.readySoonerNotice = { stringValue: cleanNotice };
      }

      const commitRes = await fsCommitWrites(writeToken, [
        {
          currentDocument: orderDoc.updateTime
            ? { updateTime: orderDoc.updateTime }
            : { exists: true },
          updateMask: { fieldPaths: orderMask },
          update: {
            name: `${docRoot}/orders/${orderId}`,
            fields: orderFields,
          },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        },
      ]);

      if (commitRes.ok) {
        commitOk = true;
        const ts = Date.now() + attempt;
        const histId = `hist_${ts}`;
        const stage2Writes: Array<Record<string, unknown>> = [
          {
            currentDocument: { exists: false },
            update: {
              name: `${docRoot}/orders/${orderId}/status_history/${histId}`,
              fields: {
                id: { stringValue: histId },
                orderId: { stringValue: orderId },
                customerId: { stringValue: customerId },
                status: { stringValue: targetStatus },
                note: { stringValue: statusNote },
                updatedBy: { stringValue: auth.adminSession.uid },
              },
            },
            updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          },
        ];
        if (customerId) {
          const notifId = `notif_${ts}`;
          stage2Writes.push({
            currentDocument: { exists: false },
            update: {
              name: `${docRoot}/customers/${customerId}/notifications/${notifId}`,
              fields: {
                id: { stringValue: notifId },
                customerId: { stringValue: customerId },
                orderId: { stringValue: orderId },
                title: { stringValue: targetStatus },
                message: { stringValue: statusNote },
                smsSent: { booleanValue: false },
                smsStatusDetail: { stringValue: 'Live in-website order notification delivered.' },
                read: { booleanValue: false },
              },
            },
            updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          });
        }
        await Promise.allSettled(
          stage2Writes.map((w) => fsCommitWrites(writeToken, [w]))
        );
        break;
      }

      if ((commitRes.status === 409 || commitRes.status === 412) && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 45 + attempt * 50));
        continue;
      }
      commitErr = commitRes.error || `HTTP ${commitRes.status}`;
      break;
    }

    if (!commitOk) {
      res.status(502).json({
        ok: false,
        error: `Unable to update order status in Firestore: ${commitErr || 'commit error'}`,
      });
      return;
    }

    updateIdempotentStatus(orderId, { status: targetStatus });
    logAdminAuditAction({
      req,
      adminUid: auth.adminSession.uid,
      action: 'UPDATE_ORDER_STATUS',
      target: orderId,
      details: `Status changed to ${targetStatus} (prep ${finalPrepMinutes}m)`,
    });

    res.json({
      ok: true,
      orderId,
      status: targetStatus,
      estimatedPrepMinutes: finalPrepMinutes,
      readySoonerNotice: finalNotice || undefined,
    });
  });

  app.post('/api/admin/orders/:docId/archive', async (req, res) => {
    const auth = await verifyAdminDualAuth(req, res);
    if (!auth) return;

    const docId = String(req.params.docId || '').trim();
    if (!SAFE_ID_REGEX.test(docId)) {
      res.status(400).json({ ok: false, error: 'Invalid Firestore order document ID.' });
      return;
    }

    const serviceToken = await getFirebaseServiceAccountAccessToken().catch(() => null);
    const writeToken = serviceToken || auth.fbToken;
    const { docRoot } = getFirestorePaths();

    let commitOk = false;
    let commitErr = '';
    let orderDisplayId = docId;

    for (let attempt = 0; attempt < 3; attempt++) {
      const orderDoc = await fsGetDocument(writeToken, `orders/${encodeURIComponent(docId)}`);
      if (!orderDoc.ok) {
        res.status(orderDoc.status === 404 ? 404 : 502).json({
          ok: false,
          error:
            orderDoc.status === 404
              ? `Order document "${docId}" was not found in Firestore.`
              : orderDoc.error || 'Unable to load order from Firestore.',
        });
        return;
      }

      const order = orderDoc.data;
      orderDisplayId = typeof order.orderId === 'string' && order.orderId ? order.orderId : docId;

      if (order.adminArchived === true) {
        res.json({ ok: true, alreadyArchived: true, docId, orderId: orderDisplayId, adminArchived: true });
        return;
      }

      const commitRes = await fsCommitWrites(writeToken, [
        {
          currentDocument: orderDoc.updateTime
            ? { updateTime: orderDoc.updateTime }
            : { exists: true },
          updateMask: {
            fieldPaths: ['adminArchived', 'adminArchivedBy'],
          },
          update: {
            name: `${docRoot}/orders/${docId}`,
            fields: {
              adminArchived: { booleanValue: true },
              adminArchivedBy: { stringValue: auth.adminSession.uid },
            },
          },
          updateTransforms: [
            { fieldPath: 'adminArchivedAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        },
      ]);

      if (commitRes.ok) {
        commitOk = true;

        // Best-effort snapshot into customer_history_archives so permanent records are preserved
        try {
          const validPay = ['pending', 'verified', 'successful', 'failed', 'refund_processing', 'refunded'];
          const safePay = validPay.includes(String(order.paymentStatus || ''))
            ? String(order.paymentStatus)
            : 'pending';
          const safeCustomerId = SAFE_ID_REGEX.test(String(order.customerId || ''))
            ? String(order.customerId)
            : 'customer_unknown';
          const archiveFields: Record<string, unknown> = {
            orderId: { stringValue: orderDisplayId },
            customerId: { stringValue: safeCustomerId },
            customerPhone: { stringValue: String(order.customerPhone || '').slice(0, 20) },
            customerName: { stringValue: String(order.customerName || 'Customer').slice(0, 100) },
            finalAmount: {
              integerValue: String(
                Math.max(0, Math.min(500000, Math.round(Number(order.finalAmount || 0))))
              ),
            },
            paymentStatus: { stringValue: safePay },
            orderStatus: { stringValue: String(order.status || 'Order').slice(0, 80) || 'Order' },
            totalItemCount: {
              integerValue: String(
                Math.max(0, Math.min(200, Math.round(Number(order.totalItemCount || 0))))
              ),
            },
            archivedBy: { stringValue: auth.adminSession.uid },
          };
          const preview = String(order.itemsPreview || '').trim().slice(0, 300);
          if (preview) {
            archiveFields.itemsPreview = { stringValue: preview };
          }
          await fsCommitWrites(writeToken, [
            {
              update: {
                name: `${docRoot}/customer_history_archives/${orderDisplayId}`,
                fields: archiveFields,
              },
              updateTransforms: [{ fieldPath: 'archivedAt', setToServerValue: 'REQUEST_TIME' }],
            },
          ]).catch(() => undefined);
        } catch {
          // Non-fatal: order document is already soft-archived with adminArchived: true
        }
        break;
      }

      if ((commitRes.status === 409 || commitRes.status === 412) && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 45 + attempt * 50));
        continue;
      }
      commitErr = commitRes.error || `HTTP ${commitRes.status}`;
      break;
    }

    if (!commitOk) {
      res.status(502).json({
        ok: false,
        error: `Unable to remove order in Firestore: ${commitErr || 'commit error'}`,
      });
      return;
    }

    logAdminAuditAction({
      req,
      adminUid: auth.adminSession.uid,
      action: 'ARCHIVE_ORDER',
      target: `orders/${docId}`,
      details: `Soft-archived order ${orderDisplayId} (doc ${docId}) via adminArchived=true`,
    });

    res.json({
      ok: true,
      docId,
      orderId: orderDisplayId,
      adminArchived: true,
      message: 'Order removed successfully.',
    });
  });

  app.post('/api/admin/orders/:docId/restore', async (req, res) => {
    const auth = await verifyAdminDualAuth(req, res);
    if (!auth) return;

    const docId = String(req.params.docId || '').trim();
    if (!SAFE_ID_REGEX.test(docId)) {
      res.status(400).json({ ok: false, error: 'Invalid Firestore order document ID.' });
      return;
    }

    const serviceToken = await getFirebaseServiceAccountAccessToken().catch(() => null);
    const writeToken = serviceToken || auth.fbToken;
    const { docRoot } = getFirestorePaths();

    const orderDoc = await fsGetDocument(writeToken, `orders/${encodeURIComponent(docId)}`);
    if (!orderDoc.ok) {
      res.status(orderDoc.status === 404 ? 404 : 502).json({
        ok: false,
        error:
          orderDoc.status === 404
            ? `Order document "${docId}" was not found in Firestore.`
            : orderDoc.error || 'Unable to load order from Firestore.',
      });
      return;
    }

    const orderDisplayId =
      typeof orderDoc.data.orderId === 'string' && orderDoc.data.orderId
        ? orderDoc.data.orderId
        : docId;

    const commitRes = await fsCommitWrites(writeToken, [
      {
        currentDocument: orderDoc.updateTime
          ? { updateTime: orderDoc.updateTime }
          : { exists: true },
        updateMask: {
          fieldPaths: ['adminArchived', 'isDeleted', 'restoredBy'],
        },
        update: {
          name: `${docRoot}/orders/${docId}`,
          fields: {
            adminArchived: { booleanValue: false },
            isDeleted: { booleanValue: false },
            restoredBy: { stringValue: auth.adminSession.uid },
          },
        },
        updateTransforms: [
          { fieldPath: 'restoredAt', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ],
      },
    ]);

    if (!commitRes.ok) {
      res.status(502).json({
        ok: false,
        error: `Unable to restore order in Firestore: ${commitRes.error || `HTTP ${commitRes.status}`}`,
      });
      return;
    }

    logAdminAuditAction({
      req,
      adminUid: auth.adminSession.uid,
      action: 'RESTORE_ORDER',
      target: `orders/${docId}`,
      details: `Restored archived order ${orderDisplayId} (doc ${docId}) back to Active Orders`,
    });

    res.json({
      ok: true,
      docId,
      orderId: orderDisplayId,
      adminArchived: false,
    });
  });

  app.post('/api/admin/orders/:orderId/reject', async (req, res) => {
    const auth = await verifyAdminDualAuth(req, res);
    if (!auth) return;

    const orderId = req.params.orderId;
    if (!SAFE_ID_REGEX.test(orderId)) {
      res.status(400).json({ rejected: false, error: 'Invalid orderId.' });
      return;
    }

    const { reason } = (req.body || {}) as { reason?: unknown };
    const cleanReason = typeof reason === 'string' ? reason.trim().slice(0, 295) : '';
    if (cleanReason.length < 3) {
      res.status(400).json({
        rejected: false,
        error: 'Please enter a rejection reason (at least 3 characters) before rejecting this order.',
      });
      return;
    }

    const orderDoc = await fsGetDocument(auth.fbToken, `orders/${encodeURIComponent(orderId)}`);
    if (!orderDoc.ok) {
      res.status(orderDoc.status === 404 ? 404 : 502).json({
        rejected: false,
        error: orderDoc.status === 404 ? 'Order not found.' : 'Unable to load order.',
      });
      return;
    }

    const order = orderDoc.data;
    if (
      order.adminRejected === true ||
      order.status === 'REJECTED' ||
      order.status === 'REFUND PROCESSING' ||
      order.status === 'REFUNDED' ||
      order.status === 'DELIVERED' ||
      order.status === 'COLLECTED' ||
      order.status === 'Delivered / Collected' ||
      order.status === 'Cancelled'
    ) {
      res.status(409).json({
        rejected: false,
        error: `Order is already in terminal state "${String(order.status || 'rejected')}".`,
      });
      return;
    }

    const rzpPaymentId = typeof order.razorpayPaymentId === 'string' ? order.razorpayPaymentId.trim() : '';
    const existingRefund = getRefundByOrderOrPayment(orderId, rzpPaymentId || undefined);
    if (existingRefund) {
      res.status(409).json({
        rejected: false,
        error: `A refund (${existingRefund.refundId}) has already been initiated for this order/payment.`,
      });
      return;
    }

    const isPaid =
      (order.paymentStatus === 'successful' || order.paymentStatus === 'verified') &&
      Boolean(rzpPaymentId);

    let finalOrderStatus: 'REJECTED' | 'REFUND PROCESSING' | 'REFUNDED' = 'REJECTED';
    let finalPaymentStatus: string = String(order.paymentStatus || 'failed');
    let refundId = '';
    let refundStatus: 'Refund Processing' | 'Refund Completed' | undefined;
    let refundAmount = 0;

    if (isPaid) {
      const amountRupees = Math.max(1, Math.round(Number(order.finalAmount || 0)));
      const refundRes = await initiateRazorpayFullRefund({
        razorpayPaymentId: rzpPaymentId,
        amountRupees,
        orderId,
        reason: cleanReason,
        adminUid: auth.adminSession.uid,
      });

      if (refundRes.ok === false) {
        res.status(refundRes.status).json({
          rejected: false,
          error: refundRes.error,
        });
        return;
      }

      refundId = refundRes.refundId;
      refundStatus = refundRes.refundStatus;
      refundAmount = refundRes.amountRupees;
      finalOrderStatus = refundRes.orderStatus;
      finalPaymentStatus = refundRes.paymentStatus;

      const nowIso = new Date().toISOString();
      upsertRefundRecord({
        orderId,
        refundId: refundRes.refundId,
        razorpayPaymentId: rzpPaymentId,
        amountRupees: refundRes.amountRupees,
        status: refundRes.refundStatus,
        razorpayStatus: refundRes.razorpayRefundStatus,
        reason: cleanReason,
        adminUid: auth.adminSession.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
        completedAt:
          refundRes.refundStatus === 'Refund Completed' ? nowIso : undefined,
      });
    }

    const notificationDetail = 'Live in-website notification delivered.';

    const { projectId, databaseId, docRoot } = getFirestorePaths();
    const customerId = String(order.customerId || '');
    const needStockRestore =
      order.inventoryDeducted === true && order.inventoryRestored !== true;

    const aggregatedRestoreItems = new Map<
      string,
      { productId: string; productType: 'food' | 'cake'; qty: number; name: string }
    >();

    if (needStockRestore) {
      const itemsQuery = await runFirestoreQuery({
        projectId,
        databaseId,
        collectionId: 'items',
        parentRelativePath: `orders/${orderId}`,
        limit: 100,
        bearerToken: auth.fbToken,
      });
      if (itemsQuery.ok) {
        for (const item of itemsQuery.docs) {
          const productId = typeof item.productId === 'string' ? item.productId : '';
          const productType = item.productType === 'cake' ? 'cake' : 'food';
          const qty = typeof item.quantity === 'number' ? Math.round(item.quantity) : 0;
          const itemName = typeof item.name === 'string' && item.name ? item.name : productId;
          if (!productId || qty < 1) continue;
          const key = `${productType}:${productId}`;
          const prev = aggregatedRestoreItems.get(key);
          aggregatedRestoreItems.set(key, {
            productId,
            productType,
            qty: (prev?.qty || 0) + qty,
            name: prev?.name || itemName,
          });
        }
      }
    }

    const serviceTokenReject = await getFirebaseServiceAccountAccessToken().catch(() => null);
    const rejectWriteToken = serviceTokenReject || auth.fbToken;

    let rejectCommitOk = false;
    let rejectCommitErr = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      const freshOrderDoc =
        attempt === 0 && !serviceTokenReject
          ? orderDoc
          : await fsGetDocument(rejectWriteToken, `orders/${encodeURIComponent(orderId)}`);
      if (!freshOrderDoc.ok) {
        rejectCommitErr = freshOrderDoc.error || 'Unable to reload order.';
        break;
      }
      const curOrder = freshOrderDoc.data;
      const shouldRestoreNow =
        curOrder.inventoryDeducted === true && curOrder.inventoryRestored !== true;

      const orderMask = ['status', 'adminAccepted', 'adminRejected', 'adminRejectedBy', 'rejectionReason'];
      const orderFields: Record<string, unknown> = {
        status: { stringValue: finalOrderStatus },
        adminAccepted: { booleanValue: false },
        adminRejected: { booleanValue: true },
        adminRejectedBy: { stringValue: auth.adminSession.uid },
        rejectionReason: { stringValue: cleanReason },
      };
      const orderTransforms: Array<Record<string, unknown>> = [
        { fieldPath: 'adminRejectedAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ];

      if (isPaid && refundId && refundStatus) {
        orderMask.push('paymentStatus', 'refundId', 'refundStatus', 'refundAmount');
        orderFields.paymentStatus = { stringValue: finalPaymentStatus };
        orderFields.refundId = { stringValue: refundId };
        orderFields.refundStatus = { stringValue: refundStatus };
        orderFields.refundAmount = { integerValue: String(refundAmount) };
        orderTransforms.push({ fieldPath: 'refundInitiatedAt', setToServerValue: 'REQUEST_TIME' });
        if (finalOrderStatus === 'REFUNDED') {
          orderTransforms.push({ fieldPath: 'refundCompletedAt', setToServerValue: 'REQUEST_TIME' });
        }
      }

      const restoreWrites: Array<Record<string, unknown>> = [];
      if (shouldRestoreNow) {
        orderMask.push('inventoryRestored');
        orderFields.inventoryRestored = { booleanValue: true };
        orderTransforms.push({ fieldPath: 'inventoryRestoredAt', setToServerValue: 'REQUEST_TIME' });

        if (aggregatedRestoreItems.size > 0) {
          const entries = Array.from(aggregatedRestoreItems.values());
          const menuDocs = await Promise.all(
            entries.map((entry) =>
              fsGetDocument(
                rejectWriteToken,
                `${entry.productType === 'cake' ? 'cake_menu' : 'food_menu'}/${encodeURIComponent(entry.productId)}`
              )
            )
          );
          for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            const menuDoc = menuDocs[i];
            if (!menuDoc.ok) continue;
            const norm = normalizeInventoryFields(menuDoc.data, {
              isCake: entry.productType === 'cake',
            });
            if (norm.stockMode === 'limited') {
              const displayName =
                typeof menuDoc.data.name === 'string' && menuDoc.data.name
                  ? menuDoc.data.name
                  : entry.name;
              const newStock = norm.stockQuantity + entry.qty;
              const col = entry.productType === 'cake' ? 'cake_menu' : 'food_menu';
              const histStockId = `restore_${orderId}_${entry.productId}`.slice(0, 128);
              restoreWrites.push(
                {
                  currentDocument: menuDoc.updateTime
                    ? { updateTime: menuDoc.updateTime }
                    : { exists: true },
                  updateMask: {
                    fieldPaths: [
                      'stockQuantity',
                      'soldOut',
                      'lastStockUpdatedBy',
                      'lastStockOrderId',
                    ],
                  },
                  update: {
                    name: `${docRoot}/${col}/${entry.productId}`,
                    fields: {
                      stockQuantity: { integerValue: String(newStock) },
                      soldOut: { booleanValue: newStock === 0 },
                      lastStockUpdatedBy: { stringValue: auth.adminSession.uid },
                      lastStockOrderId: { stringValue: orderId },
                    },
                  },
                  updateTransforms: [
                    { fieldPath: 'lastStockUpdatedAt', setToServerValue: 'REQUEST_TIME' },
                    { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
                  ],
                },
                {
                  currentDocument: { exists: false },
                  update: {
                    name: `${docRoot}/stock_history/${histStockId}`,
                    fields: {
                      historyId: { stringValue: histStockId },
                      productId: { stringValue: entry.productId },
                      productName: { stringValue: displayName.slice(0, 120) },
                      productType: { stringValue: entry.productType },
                      actionType: { stringValue: 'order_restore' },
                      previousStock: { integerValue: String(norm.stockQuantity) },
                      changeDelta: { integerValue: String(entry.qty) },
                      newStock: { integerValue: String(newStock) },
                      stockUnit: { stringValue: norm.stockUnit },
                      stockMode: { stringValue: 'limited' },
                      orderId: { stringValue: orderId },
                      actorUid: { stringValue: auth.adminSession.uid },
                      reason: {
                        stringValue: `Restored stock from rejected order ${orderId}: ${cleanReason}`.slice(
                          0,
                          240
                        ),
                      },
                    },
                  },
                  updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
                }
              );
            }
          }
        }
      }

      const criticalWrites: Array<Record<string, unknown>> = [
        {
          currentDocument: freshOrderDoc.updateTime
            ? { updateTime: freshOrderDoc.updateTime }
            : { exists: true },
          updateMask: { fieldPaths: orderMask },
          update: {
            name: `${docRoot}/orders/${orderId}`,
            fields: orderFields,
          },
          updateTransforms: orderTransforms,
        },
        ...restoreWrites,
      ];

      const commitRes = await fsCommitWrites(rejectWriteToken, criticalWrites);
      if (commitRes.ok) {
        rejectCommitOk = true;
        const tsBase = Date.now() + attempt * 10;
        const histRejectedId = `hist_rejected_${tsBase}`;
        const stage2Writes: Array<Record<string, unknown>> = [
          {
            currentDocument: { exists: false },
            update: {
              name: `${docRoot}/orders/${orderId}/status_history/${histRejectedId}`,
              fields: {
                id: { stringValue: histRejectedId },
                orderId: { stringValue: orderId },
                customerId: { stringValue: customerId },
                status: { stringValue: 'REJECTED' },
                note: { stringValue: `Order not accepted: ${cleanReason}`.slice(0, 240) },
                updatedBy: { stringValue: auth.adminSession.uid },
              },
            },
            updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          },
        ];

        if (isPaid && refundId && refundStatus) {
          const histRefundId = `hist_refund_${tsBase + 1}`;
          stage2Writes.push({
            currentDocument: { exists: false },
            update: {
              name: `${docRoot}/orders/${orderId}/status_history/${histRefundId}`,
              fields: {
                id: { stringValue: histRefundId },
                orderId: { stringValue: orderId },
                customerId: { stringValue: customerId },
                status: { stringValue: finalOrderStatus },
                note: {
                  stringValue: `Full refund (₹${refundAmount}) status: ${refundStatus}. Ref: ${refundId}`.slice(0, 240),
                },
                updatedBy: { stringValue: auth.adminSession.uid },
              },
            },
            updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          });

          if (typeof order.paymentId === 'string' && SAFE_ID_REGEX.test(order.paymentId)) {
            stage2Writes.push({
              currentDocument: { exists: true },
              updateMask: { fieldPaths: ['status', 'refundId', 'refundStatus', 'refundAmount'] },
              update: {
                name: `${docRoot}/payments/${order.paymentId}`,
                fields: {
                  status: { stringValue: finalPaymentStatus },
                  refundId: { stringValue: refundId },
                  refundStatus: { stringValue: refundStatus },
                  refundAmount: { integerValue: String(refundAmount) },
                },
              },
              updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            });
          }
        }

        if (customerId) {
          const notifId = `notif_rejected_${tsBase + 2}`;
          const notifMessage = isPaid
            ? `${ORDER_REJECTED_NOTIFICATION_MESSAGE} Reason: ${cleanReason} Refund Ref: ${refundId} (Status: ${refundStatus}).`.slice(
                0,
                495
              )
            : `Your ZAIKORA KITCHENS order request (${orderId}) could not be accepted. Reason: ${cleanReason}`.slice(
                0,
                495
              );
          stage2Writes.push({
            currentDocument: { exists: false },
            update: {
              name: `${docRoot}/customers/${customerId}/notifications/${notifId}`,
              fields: {
                id: { stringValue: notifId },
                customerId: { stringValue: customerId },
                orderId: { stringValue: orderId },
                title: { stringValue: isPaid ? 'Order Not Accepted — Refund Initiated' : 'Order Not Accepted' },
                message: { stringValue: notifMessage },
                smsSent: { booleanValue: false },
                smsStatusDetail: { stringValue: notificationDetail },
                read: { booleanValue: false },
              },
            },
            updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          });
        }

        await Promise.allSettled(
          stage2Writes.map((w) => fsCommitWrites(rejectWriteToken, [w]))
        );
        break;
      }
      if ((commitRes.status === 409 || commitRes.status === 412) && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 45 + attempt * 50));
        continue;
      }
      rejectCommitErr = commitRes.error || 'commit error';
      break;
    }

    if (!rejectCommitOk) {
      res.status(502).json({
        rejected: false,
        error: `Unable to update rejected order in Firestore: ${rejectCommitErr || 'commit error'}`,
      });
      return;
    }

    updateIdempotentStatus(orderId, { status: finalOrderStatus });
    logAdminAuditAction({
      req,
      adminUid: auth.adminSession.uid,
      action: 'REJECT_ORDER',
      target: orderId,
      details: isPaid
        ? `Rejected paid order ${orderId}; Razorpay refund ${refundId} (${refundStatus}, ₹${refundAmount}). Reason: ${cleanReason}`
        : `Rejected unpaid order ${orderId}. Reason: ${cleanReason}`,
    });

    if (isPaid && refundId) {
      await syncRefundCreditNoteToSalesRegister({
        deps: accountingDeps,
        bearerToken: rejectWriteToken,
        orderId,
        refundAmount,
        refundId,
        reason: cleanReason,
        orderStatus: finalOrderStatus,
        paymentStatus: finalPaymentStatus,
        actorUid: auth.adminSession.uid,
      }).catch(() => undefined);
    }

    res.json({
      rejected: true,
      orderId,
      status: finalOrderStatus,
      rejectionReason: cleanReason,
      refundId: refundId || null,
      refundStatus: refundStatus || null,
      refundAmount: refundAmount || 0,
    });
  });

  app.post('/api/admin/orders/:orderId/refund-sync', async (req, res) => {
    const auth = await verifyAdminDualAuth(req, res);
    if (!auth) return;

    const orderId = req.params.orderId;
    if (!SAFE_ID_REGEX.test(orderId)) {
      res.status(400).json({ error: 'Invalid orderId.' });
      return;
    }

    const orderDoc = await fsGetDocument(auth.fbToken, `orders/${encodeURIComponent(orderId)}`);
    if (!orderDoc.ok) {
      res.status(orderDoc.status).json({ error: 'Order not found.' });
      return;
    }

    const order = orderDoc.data;
    const refundId = typeof order.refundId === 'string' ? order.refundId : '';
    if (!refundId) {
      res.status(400).json({ error: 'No Razorpay refund ID recorded on this order yet.' });
      return;
    }

    const rzpRefund = await fetchRazorpayRefundStatus(refundId);
    if (rzpRefund.ok === false) {
      res.status(rzpRefund.status).json({ error: rzpRefund.error });
      return;
    }

    const isProcessed = rzpRefund.status === 'processed';
    const isFailed = rzpRefund.status === 'failed';
    const nextRefundStatus = isProcessed
      ? 'Refund Completed'
      : isFailed
        ? 'Refund Rejected'
        : 'Refund Processing';
    const nextOrderStatus = isProcessed ? 'REFUNDED' : isFailed ? 'REJECTED' : 'REFUND PROCESSING';
    const nextPaymentStatus = isProcessed ? 'refunded' : 'refund_processing';

    const { docRoot } = getFirestorePaths();
    const orderTransforms: Array<Record<string, unknown>> = [
      { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
    ];
    if (isProcessed) {
      orderTransforms.push({ fieldPath: 'refundCompletedAt', setToServerValue: 'REQUEST_TIME' });
    }

    const writes: Array<Record<string, unknown>> = [
      {
        currentDocument: { exists: true },
        updateMask: { fieldPaths: ['status', 'paymentStatus', 'refundStatus'] },
        update: {
          name: `${docRoot}/orders/${orderId}`,
          fields: {
            status: { stringValue: nextOrderStatus },
            paymentStatus: { stringValue: nextPaymentStatus },
            refundStatus: { stringValue: nextRefundStatus },
          },
        },
        updateTransforms: orderTransforms,
      },
    ];

    if (typeof order.paymentId === 'string' && SAFE_ID_REGEX.test(order.paymentId)) {
      writes.push({
        currentDocument: { exists: true },
        updateMask: { fieldPaths: ['status', 'refundStatus'] },
        update: {
          name: `${docRoot}/payments/${order.paymentId}`,
          fields: {
            status: { stringValue: nextPaymentStatus },
            refundStatus: { stringValue: nextRefundStatus },
          },
        },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      });
    }

    if (isProcessed && order.status !== 'REFUNDED') {
      const histId = `hist_refunded_${Date.now()}`;
      writes.push({
        currentDocument: { exists: false },
        update: {
          name: `${docRoot}/orders/${orderId}/status_history/${histId}`,
          fields: {
            id: { stringValue: histId },
            orderId: { stringValue: orderId },
            customerId: { stringValue: String(order.customerId || '') },
            status: { stringValue: 'REFUNDED' },
            note: { stringValue: `Razorpay confirmed refund ${refundId} as processed.` },
            updatedBy: { stringValue: auth.adminSession.uid },
          },
        },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      });
    }

    const commitRes = await fsCommitWrites(auth.fbToken, writes);
    if (!commitRes.ok) {
      res.status(502).json({ error: commitRes.error || 'Unable to sync refund status.' });
      return;
    }

    const tracked = getRefundByOrderOrPayment(orderId);
    if (tracked) {
      const nowIso = new Date().toISOString();
      upsertRefundRecord({
        ...tracked,
        status: nextRefundStatus,
        razorpayStatus: rzpRefund.status,
        updatedAt: nowIso,
        completedAt: isProcessed ? nowIso : tracked.completedAt,
      });
    }

    if (isProcessed) {
      await syncRefundCreditNoteToSalesRegister({
        deps: accountingDeps,
        bearerToken: auth.fbToken,
        orderId,
        refundAmount: Number(order.refundAmount || order.finalAmount || 0),
        refundId,
        reason: String(order.rejectionReason || 'Razorpay refund completed'),
        orderStatus: nextOrderStatus,
        paymentStatus: nextPaymentStatus,
        actorUid: auth.adminSession.uid,
      }).catch(() => undefined);
    }

    res.json({
      ok: true,
      orderId,
      refundId,
      razorpayStatus: rzpRefund.status,
      refundStatus: nextRefundStatus,
      orderStatus: nextOrderStatus,
    });
  });

  // --- Admin Security Centre & Protected Upload / Audit APIs ---

  async function requireAdminOrLog(
    req: express.Request,
    res: express.Response
  ): Promise<AccountingAuthSession | null> {
    const resolved = await resolveAdminSessionWithFirestoreFallback(req, {
      allowedRoles: ['super_admin', 'admin', 'manager'],
    });
    if (resolved.ok === false) {
      if (resolved.status === 401) {
        logSecurityEvent({
          req,
          category: 'admin',
          eventType: 'UNAUTHORISED_ADMIN_API_ACCESS',
          severity: 'warning',
          endpoint: req.originalUrl,
          actionTaken: `Blocked unauthenticated access to protected admin endpoint ${req.path}`,
          result: 'Rejected (HTTP 401)',
          suspicious: true,
        });
      }
      res.status(resolved.status).json({ error: resolved.error });
      return null;
    }
    return resolved.session;
  }

  app.post('/api/admin/upload-authorize', async (req, res) => {
    const adminSession = await requireAdminOrLog(req, res);
    if (!adminSession) return;

    const { filename, mimeType, sizeBytes, magicBytesBase64 } = req.body as {
      filename?: unknown;
      mimeType?: unknown;
      sizeBytes?: unknown;
      magicBytesBase64?: unknown;
    };

    const result = validateAdminMediaUploadPayload({
      filename,
      mimeType,
      sizeBytes,
      magicBytesBase64,
    });

    if (result.ok === false) {
      logSecurityEvent({
        req,
        category: 'upload',
        eventType: 'MALICIOUS_OR_INVALID_UPLOAD_BLOCKED',
        severity: 'critical',
        endpoint: '/api/admin/upload-authorize',
        accountIdentifier: adminSession.uid,
        actionTaken: `Blocked disallowed file upload "${String(filename || 'unknown').slice(0, 80)}"`,
        result: 'Rejected (HTTP 400)',
        suspicious: true,
        notifyAdmin: true,
        details: result.error,
      });
      res.status(400).json({ authorized: false, error: result.error });
      return;
    }

    logSecurityEvent({
      req,
      category: 'upload',
      eventType: result.mediaType === 'video' ? 'VIDEO_UPLOAD_AUTHORIZED' : 'IMAGE_UPLOAD_AUTHORIZED',
      severity: 'info',
      endpoint: '/api/admin/upload-authorize',
      accountIdentifier: adminSession.uid,
      actionTaken: `Verified ${result.mediaType} signature (${result.safeExtension}, ${Number(sizeBytes)} bytes)`,
      result: 'Authorized',
      suspicious: false,
    });

    res.json({ authorized: true, safeExtension: result.safeExtension, mediaType: result.mediaType });
  });

  app.post('/api/media/report-error', (req, res) => {
    const { url, mediaType, label, stage } = (req.body || {}) as {
      url?: unknown;
      mediaType?: unknown;
      label?: unknown;
      stage?: unknown;
    };
    const safeUrl = typeof url === 'string' ? url.slice(0, 300) : 'unknown';
    const safeType = mediaType === 'video' ? 'video' : 'image';
    const safeLabel = typeof label === 'string' ? label.slice(0, 120) : 'Media asset';
    const safeStage = typeof stage === 'string' ? stage.slice(0, 60) : 'playback';
    logSecurityEvent({
      req,
      category: 'api',
      eventType: 'MEDIA_LOAD_ERROR',
      severity: 'warning',
      endpoint: '/api/media/report-error',
      actionTaken: `${safeType.toUpperCase()} load failed (${safeStage}): ${safeLabel}`,
      result: 'Fallback displayed cleanly',
      suspicious: false,
      details: safeUrl,
    });
    res.json({ ok: true });
  });

  // --- Multi-Brand Advertising Platform Analytics & Diagnostics ---

  app.post('/api/ads/track', async (req, res) => {
    const { type, advertisementId, cycleId } = (req.body || {}) as {
      type?: unknown;
      advertisementId?: unknown;
      cycleId?: unknown;
    };

    if (type !== 'impression' && type !== 'click') {
      res.status(400).json({ error: 'Invalid ad tracking type.' });
      return;
    }
    if (typeof advertisementId !== 'string' || !SAFE_ID_REGEX.test(advertisementId.trim())) {
      res.status(400).json({ error: 'Invalid advertisementId.' });
      return;
    }

    const cleanAdId = advertisementId.trim();
    const cleanCycleId =
      typeof cycleId === 'string' && /^[a-zA-Z0-9_.:-]{1,64}$/.test(cycleId.trim())
        ? cycleId.trim()
        : 'default';

    let sessionKey = '';
    try {
      const authUser = await verifyRequestAuth(req);
      if (authUser?.uid) {
        sessionKey = `uid:${authUser.uid}`;
      }
    } catch {
      // Fall back to hashed client metadata
    }
    if (!sessionKey) {
      const meta = getTrustedClientMeta(req);
      const ua = String(req.headers['user-agent'] || '').slice(0, 160);
      const digest = crypto
        .createHash('sha256')
        .update(`${meta.ip}|${ua}`)
        .digest('hex')
        .slice(0, 24);
      sessionKey = `anon:${digest}`;
    }

    const tracked = trackAdEvent({
      type,
      advertisementId: cleanAdId,
      sessionKey,
      cycleId: cleanCycleId,
    });

    res.json({ ok: true, counted: tracked.counted, summary: tracked.summary });
  });

  app.post('/api/ads/report-image-error', (req, res) => {
    const { advertisementId, imageUrl, businessName } = (req.body || {}) as {
      advertisementId?: unknown;
      imageUrl?: unknown;
      businessName?: unknown;
    };
    if (typeof advertisementId !== 'string' || !SAFE_ID_REGEX.test(advertisementId.trim())) {
      res.status(400).json({ error: 'Invalid advertisementId.' });
      return;
    }

    const cleanAdId = advertisementId.trim();
    const safeUrl = typeof imageUrl === 'string' ? imageUrl.slice(0, 300) : undefined;
    const safeBusiness =
      typeof businessName === 'string' ? businessName.trim().slice(0, 100) : cleanAdId;

    const summary = recordAdBrokenImage({
      advertisementId: cleanAdId,
      imageUrl: safeUrl,
    });

    logSecurityEvent({
      req,
      category: 'api',
      eventType: 'AD_IMAGE_LOAD_ERROR',
      severity: 'warning',
      endpoint: '/api/ads/report-image-error',
      actionTaken: `Advertising banner image failed to load for ${safeBusiness} (${cleanAdId})`,
      result: 'Ad skipped cleanly without stopping rotation',
      suspicious: false,
      details: safeUrl || '',
    });

    res.json({ ok: true, summary });
  });

  app.get('/api/admin/ads/analytics', async (req, res) => {
    const adminSession = await requireAdminOrLog(req, res);
    if (!adminSession) return;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, summaries: getAllAdAnalyticsSummaries() });
  });

  app.post('/api/admin/ads/analytics/seed', async (req, res) => {
    const adminSession = await requireAdminOrLog(req, res);
    if (!adminSession) return;
    const items = Array.isArray((req.body as { items?: unknown })?.items)
      ? ((req.body as { items: unknown[] }).items as Array<{
          advertisementId?: unknown;
          impressionsCount?: unknown;
          clicksCount?: unknown;
        }>)
      : [];
    for (const item of items.slice(0, 500)) {
      if (
        item &&
        typeof item.advertisementId === 'string' &&
        SAFE_ID_REGEX.test(item.advertisementId.trim())
      ) {
        seedOrMergeAdAnalyticsSummary(
          item.advertisementId.trim(),
          Math.max(0, Math.round(Number(item.impressionsCount) || 0)),
          Math.max(0, Math.round(Number(item.clicksCount) || 0))
        );
      }
    }
    res.json({ ok: true, summaries: getAllAdAnalyticsSummaries() });
  });

  app.post('/api/admin/ads/analytics/remove', async (req, res) => {
    const adminSession = await requireAdminOrLog(req, res);
    if (!adminSession) return;
    const { advertisementId } = (req.body || {}) as { advertisementId?: unknown };
    if (typeof advertisementId !== 'string' || !SAFE_ID_REGEX.test(advertisementId.trim())) {
      res.status(400).json({ error: 'Valid advertisementId is required.' });
      return;
    }
    const cleanId = advertisementId.trim();
    removeAdAnalyticsSummary(cleanId);
    logAdminAuditAction({
      req,
      adminUid: adminSession.uid,
      action: 'DELETE_AD_ANALYTICS',
      target: `advertisements/${cleanId}`,
      details: `Removed ad analytics entry for ${cleanId}`,
    });
    res.json({ ok: true });
  });

  app.get('/api/security/overview', async (req, res) => {
    const adminSession = await requireAdminOrLog(req, res);
    if (!adminSession) return;

    const overview = getSecurityOverview({
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      severity: typeof req.query.severity === 'string' ? req.query.severity : undefined,
      from: typeof req.query.from === 'string' ? req.query.from : undefined,
      to: typeof req.query.to === 'string' ? req.query.to : undefined,
    });
    res.json(overview);
  });

  app.post('/api/security/lockouts/unblock', async (req, res) => {
    const adminSession = await requireAdminOrLog(req, res);
    if (!adminSession) return;

    const { lockoutId } = req.body as { lockoutId?: unknown };
    if (typeof lockoutId !== 'string' || !lockoutId) {
      res.status(400).json({ error: 'lockoutId is required.' });
      return;
    }
    const ok = unblockAdminLockoutById(lockoutId, adminSession.uid, req);
    if (!ok) {
      res.status(404).json({ error: 'Lockout record not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/security/sessions/revoke', async (req, res) => {
    const adminSession = await requireAdminOrLog(req, res);
    if (!adminSession) return;

    const { sessionId } = req.body as { sessionId?: unknown };
    if (typeof sessionId !== 'string' || !sessionId) {
      res.status(400).json({ error: 'sessionId is required.' });
      return;
    }
    const ok = revokeAdminSessionById(sessionId, adminSession.uid, req);
    if (!ok) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    res.json({ ok: true, revokedSelf: sessionId === adminSession.sessionId });
  });

  app.post('/api/security/notifications/read', async (req, res) => {
    const adminSession = await requireAdminOrLog(req, res);
    if (!adminSession) return;

    const { notificationId } = (req.body || {}) as { notificationId?: unknown };
    const count = markNotificationsRead(
      adminSession.uid,
      typeof notificationId === 'string' ? notificationId : undefined
    );
    res.json({ ok: true, markedRead: count });
  });

  app.post('/api/security/audit-action', async (req, res) => {
    const adminSession = await requireAdminOrLog(req, res);
    if (!adminSession) return;

    const { action, target, details } = req.body as {
      action?: unknown;
      target?: unknown;
      details?: unknown;
    };
    if (typeof action !== 'string' || typeof target !== 'string') {
      res.status(400).json({ error: 'action and target are required.' });
      return;
    }
    const cleanDetails = typeof details === 'string' ? details : '';
    const entry = logAdminAuditAction({
      req,
      adminUid: adminSession.uid,
      action,
      target,
      details: cleanDetails,
    });
    logSecurityEvent({
      req,
      category: 'database',
      eventType: action.toUpperCase().replace(/[^A-Z0-9_]/g, '_').slice(0, 60),
      severity: 'info',
      endpoint: '/api/security/audit-action',
      accountIdentifier: adminSession.uid,
      actionTaken: `${action} on ${target}`,
      result: 'Recorded',
      suspicious: false,
      details: cleanDetails,
    });
    res.json({ ok: true, entry });
  });

  app.get('/api/security/incidents/export', async (req, res) => {
    const adminSession = await requireAdminOrLog(req, res);
    if (!adminSession) return;

    const format = req.query.format === 'csv' ? 'csv' : 'json';
    const exported = buildIncidentEvidenceExport(format, {
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      severity: typeof req.query.severity === 'string' ? req.query.severity : undefined,
      from: typeof req.query.from === 'string' ? req.query.from : undefined,
      to: typeof req.query.to === 'string' ? req.query.to : undefined,
    });

    logAdminAuditAction({
      req,
      adminUid: adminSession.uid,
      action: 'EXPORT_SECURITY_EVIDENCE',
      target: exported.filename,
      details: `Exported ${format.toUpperCase()} security incident report`,
    });

    res.setHeader('Content-Type', exported.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
    res.send(exported.body);
  });

  app.post('/api/security/database-audit', async (req, res) => {
    const adminSession = await requireAdminOrLog(req, res);
    if (!adminSession) return;

    const projectId = firebaseConfig.projectId;
    const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
    const authHeader = req.headers['x-firebase-auth'];
    const idToken = typeof authHeader === 'string' ? authHeader.trim() : '';

    let firestoreReachable = false;
    let adminsDocsCount = 0;
    let securityLogsCount = 0;

    if (projectId && idToken) {
      try {
        const [adminsQuery, logsQuery] = await Promise.all([
          runFirestoreQuery({
            projectId,
            databaseId,
            collectionId: 'admins',
            limit: 50,
            bearerToken: idToken,
          }),
          runFirestoreQuery({
            projectId,
            databaseId,
            collectionId: 'security_logs',
            limit: 50,
            bearerToken: idToken,
          }),
        ]);
        firestoreReachable = adminsQuery.ok || logsQuery.ok;
        if (adminsQuery.ok) {
          adminsDocsCount = adminsQuery.docs.length;
        }
        if (logsQuery.ok) {
          securityLogsCount = logsQuery.docs.length;
        }
      } catch {
        firestoreReachable = false;
      }
    }

    logAdminAuditAction({
      req,
      adminUid: adminSession.uid,
      action: 'RUN_DATABASE_AUDIT',
      target: 'firestore',
      details: `Database audit run (reachable=${firestoreReachable}, admins=${adminsDocsCount}, securityLogs=${securityLogsCount})`,
    });

    res.json({
      checkedAt: new Date().toISOString(),
      firestoreProjectId: projectId || null,
      firestoreDatabaseId: databaseId,
      firestoreReachable,
      adminsDocsCount,
      securityLogsCount,
      rulesSummary: [
        'Default-deny catch-all rule enabled across all Firestore collections.',
        'Customer data (orders, payments, addresses, notifications) scoped strictly to owner UID or active admin.',
        'Immutable audit trails: security_logs and status_history forbid client updates & deletions.',
        'Storage rules enforce admin-only uploads for food_menu/, cake_menu/, media_library/, and site_media/ (safe images <= 10 MB & videos <= 50 MB).',
      ],
    });
  });

  // --- Order-Aware AI Customer Support (Order Tracking Page Only) ---

  type FirestoreVal = {
    stringValue?: string;
    integerValue?: string;
    doubleValue?: number;
    booleanValue?: boolean;
    timestampValue?: string;
  };

  function unwrapFsFields(fields?: Record<string, FirestoreVal>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    if (!fields) return out;
    for (const [k, v] of Object.entries(fields)) {
      if (v.stringValue !== undefined) out[k] = v.stringValue;
      else if (v.integerValue !== undefined) out[k] = Number(v.integerValue);
      else if (v.doubleValue !== undefined) out[k] = Number(v.doubleValue);
      else if (v.booleanValue !== undefined) out[k] = v.booleanValue;
      else if (v.timestampValue !== undefined) out[k] = v.timestampValue;
    }
    return out;
  }

  app.post('/api/support/chat', async (req, res) => {
    const authHeader = req.headers.authorization;
    const idToken =
      authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    const fbUser = idToken && !idToken.startsWith('zks_') ? await verifyFirebaseBearerToken(idToken) : null;
    if (!fbUser?.uid) {
      res.status(401).json({ error: 'Please sign in to your account to chat with customer support.' });
      return;
    }

    const { message, orderId, history } = req.body as {
      message?: unknown;
      orderId?: unknown;
      history?: unknown;
    };

    if (typeof message !== 'string' || !message.trim() || message.length > 600) {
      res.status(400).json({ error: 'Please enter a valid support question (1–600 characters).' });
      return;
    }

    const cleanOrderId =
      typeof orderId === 'string' && SAFE_ID_REGEX.test(orderId.trim()) ? orderId.trim() : '';

    const projectId = firebaseConfig.projectId;
    const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
    const baseFirestore = projectId
      ? `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents`
      : '';

    let supportContact = {
      whatsappNumber: '918970007665',
      contactPhone: '+91 8970007665',
      contactEmail: 'contact.zaikoraventures@gmail.com',
      defaultPrepMinutes: 60,
    };

    let orderContextSummary = 'No specific order selected yet.';

    if (baseFirestore) {
      try {
        const settingsRes = await fetch(`${baseFirestore}/restaurant_settings/config`);
        if (settingsRes.ok) {
          const settingsDoc = (await settingsRes.json()) as { fields?: Record<string, FirestoreVal> };
          const s = unwrapFsFields(settingsDoc.fields);
          supportContact = {
            whatsappNumber: (typeof s.whatsappNumber === 'string' && s.whatsappNumber.trim()) || supportContact.whatsappNumber,
            contactPhone: (typeof s.contactPhone === 'string' && s.contactPhone.trim()) || supportContact.contactPhone,
            contactEmail: (typeof s.contactEmail === 'string' && s.contactEmail.trim()) || supportContact.contactEmail,
            defaultPrepMinutes: typeof s.defaultPrepMinutes === 'number' ? s.defaultPrepMinutes : 60,
          };
        }
      } catch {
        // Use fallback contact defaults
      }

      if (cleanOrderId) {
        try {
          const orderRes = await fetch(`${baseFirestore}/orders/${encodeURIComponent(cleanOrderId)}`, {
            headers: { Authorization: `Bearer ${idToken}` },
          });

          if (orderRes.status === 403) {
            res.status(403).json({
              error: 'Access denied: you can only ask support about your own orders.',
              contact: supportContact,
            });
            return;
          }

          if (orderRes.ok) {
            const orderDoc = (await orderRes.json()) as { fields?: Record<string, FirestoreVal> };
            const orderData = unwrapFsFields(orderDoc.fields);
            if (orderData.customerId !== fbUser.uid) {
              res.status(403).json({
                error: 'Access denied: you can only ask support about your own orders.',
                contact: supportContact,
              });
              return;
            }

            let itemsSummary: Array<Record<string, unknown>> = [];
            try {
              const itemsQ = await runFirestoreQuery({
                projectId: projectId!,
                databaseId,
                collectionId: 'items',
                parentRelativePath: `orders/${cleanOrderId}`,
                limit: 100,
                bearerToken: idToken,
              });
              if (itemsQ.ok) {
                itemsSummary = itemsQ.docs.map((row) => ({
                  name: row.name,
                  quantity: row.quantity,
                  selectedFlavour: row.selectedFlavour,
                  lineTotalRupees: row.lineTotal,
                }));
              }
            } catch {
              // Fallback to itemsPreview
            }

            let statusHistorySummary: Array<Record<string, unknown>> = [];
            try {
              const histQ = await runFirestoreQuery({
                projectId: projectId!,
                databaseId,
                collectionId: 'status_history',
                parentRelativePath: `orders/${cleanOrderId}`,
                limit: 50,
                bearerToken: idToken,
              });
              if (histQ.ok) {
                statusHistorySummary = histQ.docs.map((row) => ({
                  status: row.status,
                  note: row.note,
                  createdAt: row.createdAt,
                }));
              }
            } catch {
              // Optional status history
            }

            orderContextSummary = JSON.stringify({
              orderId: orderData.orderId,
              currentStatus: orderData.status,
              paymentStatus: orderData.paymentStatus,
              estimatedPrepMinutes: orderData.estimatedPrepMinutes,
              readySoonerNotice: orderData.readySoonerNotice || null,
              adminAccepted: Boolean(orderData.adminAccepted),
              adminRejected: Boolean(orderData.adminRejected),
              rejectionReason: orderData.rejectionReason || null,
              refundId: orderData.refundId || null,
              refundStatus: orderData.refundStatus || null,
              refundAmountRupees: orderData.refundAmount || null,
              fulfillmentType: orderData.fulfillmentType,
              deliveryCommunity: orderData.deliveryCommunity,
              deliveryLocationName: orderData.deliveryLocationName || null,
              deliveryMode: orderData.deliveryMode || null,
              apartmentName: orderData.apartmentName || null,
              blockOrTower: orderData.blockOrTower || null,
              floorNumber: orderData.floorNumber || null,
              flatNumber: orderData.flatNumber || null,
              landmark: orderData.landmark || null,
              completeAddress: orderData.completeAddress || null,
              deliveryInstructions: orderData.deliveryInstructions || null,
              spiceLevel: orderData.spiceLevel || null,
              spiceLevelLabel: orderData.spiceLevelLabel || null,
              cookingInstructions: orderData.cookingInstructions || null,
              estimatedDeliveryTimeText: orderData.estimatedDeliveryTimeText || null,
              deliveryAddressSummary: orderData.deliveryAddressSummary,
              finalAmountRupees: orderData.finalAmount,
              deliveryChargeRupees: orderData.deliveryCharge,
              handlingChargeRupees: orderData.handlingCharge,
              couponCode: orderData.couponCode || null,
              couponDiscountRupees: orderData.couponDiscount || 0,
              itemsPreview: orderData.itemsPreview || null,
              items: itemsSummary,
              statusHistory: statusHistorySummary,
              placedAt: orderData.createdAt,
              lastUpdatedAt: orderData.updatedAt,
            });
          } else if (orderRes.status === 404) {
            orderContextSummary = `Order ID ${cleanOrderId} was not found in the database.`;
          }
        } catch {
          orderContextSummary = 'Could not load live order details right now.';
        }
      }
    }

    const geminiApiKey = process.env.GEMINI_API_KEY;
    if (!geminiApiKey) {
      res.status(503).json({
        error: 'AI support service is currently unavailable. Please contact us on WhatsApp or phone below.',
        escalationSuggested: true,
        contact: supportContact,
      });
      return;
    }

    const lowerMsg = message.toLowerCase();
    const looksLikeComplaintOrUnresolvable =
      /(missing|wrong|incorrect|refund|damaged|spoiled|cold|cancel|complaint|spill|late|delay|human|manager|call)/.test(
        lowerMsg
      );

    try {
      const GoogleGenAI = await getGoogleGenAI();
      const ai = new GoogleGenAI({
        apiKey: geminiApiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const conversationTurns = Array.isArray(history)
        ? history
            .filter(
              (h): h is { role: 'user' | 'assistant'; text: string } =>
                Boolean(h) &&
                typeof h === 'object' &&
                ((h as { role?: unknown }).role === 'user' ||
                  (h as { role?: unknown }).role === 'assistant') &&
                typeof (h as { text?: unknown }).text === 'string'
            )
            .slice(-8)
            .map((h) => `${h.role === 'user' ? 'Customer' : 'Support'}: ${h.text.slice(0, 400)}`)
            .join('\n')
        : '';

      const systemInstruction = `You are the official AI Customer Support assistant on the ZAIKORA KITCHENS Order Tracking page.

STRICT ACCURACY RULES:
1. NEVER invent, guess, or promise delivery arrival times, rider details, payment confirmations, or order status updates that are not explicitly present in ORDER CONTEXT below.
2. Only state factual order fields from ORDER CONTEXT. If a field says null/missing or no order is selected, state that clearly.
3. Do NOT mention internal automatic pricing rules or +₹10 adjustments.
4. Keep answers friendly, concise (2–5 sentences unless listing order items), and directly helpful.

ZAIKORA KITCHENS OPERATIONAL & REFUND RULES:
- Paid orders start as "PENDING ADMIN APPROVAL" (awaiting kitchen confirmation) and only begin preparation after admin acceptance ("CONFIRMED").
- Standard preparation time: ${supportContact.defaultPrepMinutes} minutes after acceptance (unless "readySoonerNotice" or updated "estimatedPrepMinutes" says otherwise).
- If an order is "REJECTED", "REFUND PROCESSING", or "REFUNDED", state the exact refundStatus and refundId from ORDER CONTEXT. Standard Razorpay refunds settle in 5–7 business days.
- Official Refund and Cancellation Policy is available on the website at /refund-policy (pre-prep cancellation 10% fee / 90% refund; post-prep cancellation 45% fee / 55% refund; kitchen-cancelled orders 100% refund).
- Delivery Coverage: ZAIKORA KITCHENS delivers across Brigade Eldorado (all towers), Prestige Finsbury Park (all towers), Godrej Ananda (all towers), and nearby residential apartments, gated communities, and surrounding serviceable areas near Brigade Eldorado, Bagalur, Bengaluru.
- Delivery Options: Doorstep delivery or main-gate collection depends on the customer's selected delivery location, society access restrictions, and configured checkout delivery settings.
- Self-collection / takeaway: customer collects from our designated pickup point once status is "READY FOR COLLECTION" / "Ready for Collection" (₹0 delivery fee).
- Direct escalation contacts (if missing items, incorrect order, delay investigation, refund, or unresolved complaint): WhatsApp +${supportContact.whatsappNumber.replace(/\D/g, '')}, Phone ${supportContact.contactPhone}, Email ${supportContact.contactEmail}.

AUTHENTICATED CUSTOMER ORDER CONTEXT:
${orderContextSummary}`;

      const prompt = conversationTurns
        ? `Previous conversation:\n${conversationTurns}\n\nLatest customer message: ${message.trim()}`
        : `Customer message: ${message.trim()}`;

      const result = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction,
        },
      });

      const replyText =
        result.text?.trim() ||
        `I'm sorry, I couldn't process that right now. Please reach our kitchen directly on WhatsApp (+${supportContact.whatsappNumber.replace(/\D/g, '')}) or call ${supportContact.contactPhone}.`;

      const aiMentionsWhatsApp = /whatsapp|contact the restaurant|call/i.test(replyText);

      res.json({
        reply: replyText,
        escalationSuggested: looksLikeComplaintOrUnresolvable || aiMentionsWhatsApp,
        contact: {
          whatsappNumber: supportContact.whatsappNumber,
          contactPhone: supportContact.contactPhone,
          contactEmail: supportContact.contactEmail,
        },
      });
    } catch {
      res.status(502).json({
        error: 'Unable to reach AI Customer Support right now. Please contact us directly via WhatsApp or phone.',
        escalationSuggested: true,
        contact: supportContact,
      });
    }
  });

  // --- Permanent Cross-Device Saved Customer Addresses (AES-256-GCM Encrypted Firestore Vault) ---
  const ADDRESS_VAULT_MAX_COUNT = 25;

  const getAddressVaultSecret = (): string => {
    const explicit = process.env.ADDRESS_VAULT_SECRET?.trim();
    if (explicit) return explicit;
    if (HAS_EXPLICIT_SESSION_SECRET) return SESSION_SECRET;
    const rzpSecret = process.env.RAZORPAY_KEY_SECRET?.trim();
    if (rzpSecret) return rzpSecret;
    return SESSION_SECRET;
  };

  const deriveVaultDocId = (phoneId: string): string =>
    `av_${crypto
      .createHmac('sha256', getAddressVaultSecret())
      .update(`zk_addr_doc_v1:${phoneId}`)
      .digest('hex')
      .slice(0, 48)}`;

  const deriveVaultAesKey = (phoneId: string): Buffer =>
    crypto
      .createHmac('sha256', getAddressVaultSecret())
      .update(`zk_addr_key_v1:${phoneId}`)
      .digest();

  interface VaultStoredAddress {
    id: string;
    label: string;
    recipientName: string;
    phone: string;
    community: 'brigade_eldorado' | 'outside_eldorado';
    deliveryLocationId: string;
    deliveryLocationName: string;
    apartmentName: string;
    blockOrTower: string;
    floorNumber: string;
    flatNumber: string;
    landmark: string;
    completeAddress: string;
    deliveryInstructions: string;
    preferredDeliveryMode: 'doorstep' | 'main_gate';
    isDefault: boolean;
    createdAtIso: string;
    updatedAtIso: string;
  }

  const encryptAddressList = (
    phoneId: string,
    list: VaultStoredAddress[]
  ): { iv: string; authTag: string; ciphertext: string } => {
    const key = deriveVaultAesKey(phoneId);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const plaintext = JSON.stringify(list);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return {
      iv: iv.toString('base64url'),
      authTag: authTag.toString('base64url'),
      ciphertext: encrypted.toString('base64url'),
    };
  };

  const decryptAddressList = (
    phoneId: string,
    vaultData: Record<string, unknown>
  ): VaultStoredAddress[] => {
    try {
      const ivB64 = typeof vaultData.iv === 'string' ? vaultData.iv : '';
      const tagB64 = typeof vaultData.authTag === 'string' ? vaultData.authTag : '';
      const ctB64 = typeof vaultData.ciphertext === 'string' ? vaultData.ciphertext : '';
      if (!ivB64 || !tagB64 || !ctB64) return [];
      const key = deriveVaultAesKey(phoneId);
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        key,
        Buffer.from(ivB64, 'base64url')
      );
      decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
      const decrypted = Buffer.concat([
        decipher.update(Buffer.from(ctB64, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
      const parsed = JSON.parse(decrypted);
      return Array.isArray(parsed) ? (parsed as VaultStoredAddress[]) : [];
    } catch {
      return [];
    }
  };

  const sanitizeIncomingVaultAddress = (
    raw: Record<string, unknown>,
    fallbackPhone: string,
    fallbackName: string,
    existingId?: string,
    existingCreatedAtIso?: string
  ): VaultStoredAddress | null => {
    const apartmentName =
      typeof raw.apartmentName === 'string' ? raw.apartmentName.trim().slice(0, 120) : '';
    if (!apartmentName) return null;
    const nowIso = new Date().toISOString();
    const rawId =
      existingId ||
      (typeof raw.id === 'string' && SAFE_ID_REGEX.test(raw.id.trim())
        ? raw.id.trim().slice(0, 64)
        : `addr_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`);
    const labelRaw = typeof raw.label === 'string' ? raw.label.trim().slice(0, 40) : 'Home';
    const community =
      raw.community === 'outside_eldorado' ? 'outside_eldorado' : 'brigade_eldorado';
    const deliveryMode =
      raw.preferredDeliveryMode === 'main_gate' ? 'main_gate' : 'doorstep';
    return {
      id: rawId,
      label: labelRaw || 'Home',
      recipientName: (
        (typeof raw.recipientName === 'string' && raw.recipientName.trim()) ||
        fallbackName ||
        'Customer'
      ).slice(0, 100),
      phone: (
        (typeof raw.phone === 'string' && raw.phone.trim()) ||
        fallbackPhone
      ).slice(0, 20),
      community,
      deliveryLocationId: (
        typeof raw.deliveryLocationId === 'string' && raw.deliveryLocationId.trim()
          ? raw.deliveryLocationId.trim()
          : community === 'brigade_eldorado'
            ? 'brigade_eldorado'
            : 'other_nearby'
      ).slice(0, 128),
      deliveryLocationName: (
        typeof raw.deliveryLocationName === 'string' ? raw.deliveryLocationName.trim() : ''
      ).slice(0, 120),
      apartmentName,
      blockOrTower: (typeof raw.blockOrTower === 'string' ? raw.blockOrTower.trim() : '').slice(
        0,
        60
      ),
      floorNumber: (typeof raw.floorNumber === 'string' ? raw.floorNumber.trim() : '').slice(
        0,
        30
      ),
      flatNumber: (typeof raw.flatNumber === 'string' ? raw.flatNumber.trim() : '').slice(0, 40),
      landmark: (typeof raw.landmark === 'string' ? raw.landmark.trim() : '').slice(0, 120),
      completeAddress: (
        typeof raw.completeAddress === 'string' ? raw.completeAddress.trim() : ''
      ).slice(0, 240),
      deliveryInstructions: (
        typeof raw.deliveryInstructions === 'string' ? raw.deliveryInstructions.trim() : ''
      ).slice(0, 240),
      preferredDeliveryMode: deliveryMode,
      isDefault: Boolean(raw.isDefault),
      createdAtIso: existingCreatedAtIso || nowIso,
      updatedAtIso: nowIso,
    };
  };

  const normalizeVaultDefaults = (list: VaultStoredAddress[]): VaultStoredAddress[] => {
    if (list.length === 0) return list;
    const defaultIdx = list.findIndex((a) => a.isDefault);
    if (defaultIdx === -1) {
      return list.map((a, idx) => ({ ...a, isDefault: idx === 0 }));
    }
    return list.map((a, idx) => ({ ...a, isDefault: idx === defaultIdx }));
  };

  const resolveCustomerVaultAuth = async (
    req: express.Request
  ): Promise<
    | { ok: true; phone: string; phoneId: string; name: string; uid: string; idToken: string }
    | { ok: false; status: number; error: string }
  > => {
    const authHeader = req.headers.authorization || '';
    const fbToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!fbToken || fbToken.startsWith('zks_')) {
      return { ok: false, status: 401, error: 'Firebase authentication token required.' };
    }
    const headerPinSession =
      typeof req.headers['x-zaikora-session'] === 'string'
        ? req.headers['x-zaikora-session'].trim()
        : '';
    const cookies = parseCookies(req.headers.cookie);
    const cookiePinSession = cookies[SESSION_COOKIE_NAME] || '';
    const pinVerified =
      verifyPinSessionToken(headerPinSession) || verifyPinSessionToken(cookiePinSession);
    if (!pinVerified || !pinVerified.phone) {
      return { ok: false, status: 401, error: 'Please sign in with your mobile number and PIN.' };
    }
    const fbUser = await verifyFirebaseBearerToken(fbToken);
    if (!fbUser || !fbUser.firebaseUid || !fbUser.firebaseIdToken) {
      return { ok: false, status: 401, error: 'Invalid or expired authentication session.' };
    }
    const phoneId = pinVerified.phone.replace(/\D/g, '');
    if (!/^91[6-9]\d{9}$/.test(phoneId)) {
      return { ok: false, status: 400, error: 'Invalid registered mobile number.' };
    }
    return {
      ok: true,
      phone: pinVerified.phone,
      phoneId,
      name: pinVerified.name || 'Customer',
      uid: fbUser.firebaseUid,
      idToken: fbUser.firebaseIdToken,
    };
  };

  const saveVaultAddressList = async (
    idToken: string,
    phoneId: string,
    list: VaultStoredAddress[]
  ): Promise<{ ok: boolean; error?: string }> => {
    const projectId = firebaseConfig.projectId;
    const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
    const vaultId = deriveVaultDocId(phoneId);
    const normalized = normalizeVaultDefaults(list).slice(0, ADDRESS_VAULT_MAX_COUNT);
    const enc = encryptAddressList(phoneId, normalized);
    const docResourcePath = `projects/${projectId}/databases/${databaseId}/documents/customer_address_vaults/${vaultId}`;
    const res = await fsCommitWrites(idToken, [
      {
        update: {
          name: docResourcePath,
          fields: {
            vaultId: { stringValue: vaultId },
            version: { integerValue: '1' },
            iv: { stringValue: enc.iv },
            authTag: { stringValue: enc.authTag },
            ciphertext: { stringValue: enc.ciphertext },
            count: { integerValue: String(normalized.length) },
          },
        },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      },
    ]);
    return res;
  };

  const loadVaultAddressList = async (
    idToken: string,
    phoneId: string
  ): Promise<{ ok: true; addresses: VaultStoredAddress[]; exists: boolean } | { ok: false; error: string }> => {
    const vaultId = deriveVaultDocId(phoneId);
    const docRes = await fsGetDocument(idToken, `customer_address_vaults/${vaultId}`);
    if (!docRes.ok) {
      if (docRes.status === 404) {
        return { ok: true, addresses: [], exists: false };
      }
      return { ok: false, error: docRes.error || 'Unable to read saved addresses.' };
    }
    return {
      ok: true,
      addresses: decryptAddressList(phoneId, docRes.data),
      exists: true,
    };
  };

  const serializeAddressesForClient = (uid: string, list: VaultStoredAddress[]) =>
    list.map((a) => ({
      ...a,
      customerId: uid,
      createdAt: a.createdAtIso,
      updatedAt: a.updatedAtIso,
    }));

  app.get('/api/customer/addresses', async (req, res) => {
    const authCtx = await resolveCustomerVaultAuth(req);
    if (authCtx.ok === false) {
      res.status(authCtx.status).json({ error: authCtx.error });
      return;
    }
    try {
      const vault = await loadVaultAddressList(authCtx.idToken, authCtx.phoneId);
      if (vault.ok === false) {
        res.status(502).json({ error: vault.error });
        return;
      }
      let addresses = vault.addresses;

      // Seamless one-time migration from legacy customers/{uid}/addresses if vault doesn't exist yet
      if (!vault.exists && addresses.length === 0) {
        const projectId = firebaseConfig.projectId;
        const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
        if (projectId) {
          const legacyUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/customers/${encodeURIComponent(authCtx.uid)}/addresses?pageSize=25`;
          const legacyRes = await fetchWithServerTimeout(
            legacyUrl,
            { headers: { Authorization: `Bearer ${authCtx.idToken}` } },
            5000
          ).catch(() => null);
          if (legacyRes && legacyRes.ok) {
            const legacyJson = (await legacyRes.json().catch(() => null)) as {
              documents?: Array<{ fields?: Record<string, { stringValue?: string; booleanValue?: boolean }> }>;
            } | null;
            const migrated: VaultStoredAddress[] = [];
            for (const docItem of legacyJson?.documents || []) {
              const f = docItem.fields || {};
              const candidate = sanitizeIncomingVaultAddress(
                {
                  id: f.id?.stringValue,
                  label: f.label?.stringValue,
                  recipientName: f.recipientName?.stringValue,
                  phone: f.phone?.stringValue,
                  community: f.community?.stringValue,
                  deliveryLocationId: f.deliveryLocationId?.stringValue,
                  deliveryLocationName: f.deliveryLocationName?.stringValue,
                  apartmentName: f.apartmentName?.stringValue,
                  blockOrTower: f.blockOrTower?.stringValue,
                  floorNumber: f.floorNumber?.stringValue,
                  flatNumber: f.flatNumber?.stringValue,
                  landmark: f.landmark?.stringValue,
                  completeAddress: f.completeAddress?.stringValue,
                  deliveryInstructions: f.deliveryInstructions?.stringValue,
                  preferredDeliveryMode: f.preferredDeliveryMode?.stringValue,
                  isDefault: f.isDefault?.booleanValue,
                },
                authCtx.phone,
                authCtx.name
              );
              if (candidate) migrated.push(candidate);
            }
            if (migrated.length > 0) {
              const normalizedMigrated = normalizeVaultDefaults(migrated);
              const saveRes = await saveVaultAddressList(
                authCtx.idToken,
                authCtx.phoneId,
                normalizedMigrated
              );
              if (saveRes.ok) {
                addresses = normalizedMigrated;
              }
            }
          }
        }
      }

      res.json({
        ok: true,
        addresses: serializeAddressesForClient(authCtx.uid, normalizeVaultDefaults(addresses)),
      });
    } catch {
      res.status(500).json({ error: 'Unable to load saved addresses right now.' });
    }
  });

  app.post('/api/customer/addresses', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
    const authCtx = await resolveCustomerVaultAuth(req);
    if (authCtx.ok === false) {
      res.status(authCtx.status).json({ error: authCtx.error });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const newAddr = sanitizeIncomingVaultAddress(body, authCtx.phone, authCtx.name);
    if (!newAddr) {
      res.status(400).json({ error: 'Please enter a valid apartment or society name.' });
      return;
    }
    try {
      const vault = await loadVaultAddressList(authCtx.idToken, authCtx.phoneId);
      if (vault.ok === false) {
        res.status(502).json({ error: vault.error });
        return;
      }
      if (vault.addresses.length >= ADDRESS_VAULT_MAX_COUNT) {
        res.status(400).json({
          error: `You can save up to ${ADDRESS_VAULT_MAX_COUNT} delivery addresses.`,
        });
        return;
      }
      const makeDefault = vault.addresses.length === 0 || Boolean(body.isDefault);
      const nextList = normalizeVaultDefaults([
        ...(makeDefault
          ? vault.addresses.map((a) => ({ ...a, isDefault: false }))
          : vault.addresses),
        { ...newAddr, isDefault: makeDefault },
      ]);
      const saveRes = await saveVaultAddressList(authCtx.idToken, authCtx.phoneId, nextList);
      if (!saveRes.ok) {
        res.status(502).json({ error: saveRes.error || 'Unable to save address.' });
        return;
      }
      res.status(201).json({
        ok: true,
        address: serializeAddressesForClient(authCtx.uid, [
          nextList.find((a) => a.id === newAddr.id) || newAddr,
        ])[0],
        addresses: serializeAddressesForClient(authCtx.uid, nextList),
      });
    } catch {
      res.status(500).json({ error: 'Unable to save address right now.' });
    }
  });

  app.put('/api/customer/addresses/:addressId', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
    const authCtx = await resolveCustomerVaultAuth(req);
    if (authCtx.ok === false) {
      res.status(authCtx.status).json({ error: authCtx.error });
      return;
    }
    const addressId = String(req.params.addressId || '').trim();
    if (!SAFE_ID_REGEX.test(addressId)) {
      res.status(400).json({ error: 'Invalid address ID.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    try {
      const vault = await loadVaultAddressList(authCtx.idToken, authCtx.phoneId);
      if (vault.ok === false) {
        res.status(502).json({ error: vault.error });
        return;
      }
      const idx = vault.addresses.findIndex((a) => a.id === addressId);
      if (idx === -1) {
        res.status(404).json({ error: 'Saved address not found.' });
        return;
      }
      const prev = vault.addresses[idx];
      const updated = sanitizeIncomingVaultAddress(
        { ...prev, ...body },
        authCtx.phone,
        authCtx.name,
        prev.id,
        prev.createdAtIso
      );
      if (!updated) {
        res.status(400).json({ error: 'Please enter a valid apartment or society name.' });
        return;
      }
      const wantsDefault =
        typeof body.isDefault === 'boolean' ? body.isDefault : prev.isDefault;
      const nextList = normalizeVaultDefaults(
        vault.addresses.map((a, i) => {
          if (i === idx) return { ...updated, isDefault: wantsDefault };
          return wantsDefault ? { ...a, isDefault: false } : a;
        })
      );
      const saveRes = await saveVaultAddressList(authCtx.idToken, authCtx.phoneId, nextList);
      if (!saveRes.ok) {
        res.status(502).json({ error: saveRes.error || 'Unable to update address.' });
        return;
      }
      res.json({
        ok: true,
        addresses: serializeAddressesForClient(authCtx.uid, nextList),
      });
    } catch {
      res.status(500).json({ error: 'Unable to update address right now.' });
    }
  });

  app.post('/api/customer/addresses/:addressId/default', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
    const authCtx = await resolveCustomerVaultAuth(req);
    if (authCtx.ok === false) {
      res.status(authCtx.status).json({ error: authCtx.error });
      return;
    }
    const addressId = String(req.params.addressId || '').trim();
    if (!SAFE_ID_REGEX.test(addressId)) {
      res.status(400).json({ error: 'Invalid address ID.' });
      return;
    }
    try {
      const vault = await loadVaultAddressList(authCtx.idToken, authCtx.phoneId);
      if (vault.ok === false) {
        res.status(502).json({ error: vault.error });
        return;
      }
      if (!vault.addresses.some((a) => a.id === addressId)) {
        res.status(404).json({ error: 'Saved address not found.' });
        return;
      }
      const nextList = vault.addresses.map((a) => ({
        ...a,
        isDefault: a.id === addressId,
      }));
      const saveRes = await saveVaultAddressList(authCtx.idToken, authCtx.phoneId, nextList);
      if (!saveRes.ok) {
        res.status(502).json({ error: saveRes.error || 'Unable to update default address.' });
        return;
      }
      res.json({
        ok: true,
        addresses: serializeAddressesForClient(authCtx.uid, nextList),
      });
    } catch {
      res.status(500).json({ error: 'Unable to update default address right now.' });
    }
  });

  app.delete('/api/customer/addresses/:addressId', async (req, res) => {
    if (!isSameOriginRequest(req)) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
    const authCtx = await resolveCustomerVaultAuth(req);
    if (authCtx.ok === false) {
      res.status(authCtx.status).json({ error: authCtx.error });
      return;
    }
    const addressId = String(req.params.addressId || '').trim();
    if (!SAFE_ID_REGEX.test(addressId)) {
      res.status(400).json({ error: 'Invalid address ID.' });
      return;
    }
    try {
      const vault = await loadVaultAddressList(authCtx.idToken, authCtx.phoneId);
      if (vault.ok === false) {
        res.status(502).json({ error: vault.error });
        return;
      }
      const remaining = vault.addresses.filter((a) => a.id !== addressId);
      const nextList = normalizeVaultDefaults(remaining);
      const saveRes = await saveVaultAddressList(authCtx.idToken, authCtx.phoneId, nextList);
      if (!saveRes.ok) {
        res.status(502).json({ error: saveRes.error || 'Unable to delete address.' });
        return;
      }
      res.json({
        ok: true,
        addresses: serializeAddressesForClient(authCtx.uid, nextList),
      });
    } catch {
      res.status(500).json({ error: 'Unable to delete address right now.' });
    }
  });

  registerAccountingRoutes(app, accountingDeps);

  app.use('/api', (req, res) => {
    res.status(404).json({
      error: `API endpoint not found: ${req.method} ${req.originalUrl}`,
    });
  });

  return app;
}
