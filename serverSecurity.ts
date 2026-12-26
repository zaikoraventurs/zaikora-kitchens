import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type express from 'express';
import {
  AUTO_DISCOUNT_PER_ITEM,
  DEFAULT_AUTOMATIC_OFFER,
  DEFAULT_DELIVERY_CHARGE,
  DEFAULT_HANDLING_CHARGE,
  INITIAL_CAKE_MENU,
  INITIAL_FOOD_MENU,
  getFoodPortionOptions,
  isDiscontinuedCakeItem,
  isDiscontinuedFoodItem,
  normalizeAutomaticOffer,
  normalizeCheckoutCharge,
} from './src/data/catalog.ts';
import { normalizeInventoryFields } from './src/lib/inventory.ts';
import {
  evaluateDeliverySelection,
  normalizeDeliveryLocation,
  normalizeDeliverySettings,
  type DeliverySelectionEvaluation,
} from './src/lib/deliveryLocations.ts';
import {
  calculateCartPrepTime,
  normalizePrepCalculationMethod,
  sanitizePrepMinutes,
} from './src/lib/prepTime.ts';
import {
  computeCakeWeightPrice,
  computeCheckoutChargesSummary,
  evaluateAutomaticOffer,
  formatDeliveryDateDisplay,
  validatePreOrderDeliveryDate,
} from './src/lib/pricing.ts';
import type {
  ActiveAdminSessionRecord,
  AdminAuditActionRecord,
  AdminLockoutRecord,
  AdminLoginAttemptRecord,
  CakeWeightOption,
  CheckoutChargeRecord,
  CommunityType,
  DeliveryLocationRecord,
  DeliveryMode,
  DeliverySettingsRecord,
  OrderDeliveryCommunity,
  PrepCalculationMethod,
  SecurityConfigurationStatus,
  SecurityEventCategory,
  SecurityEventRecord,
  SecurityEventSeverity,
  SecurityNotificationRecord,
  SecurityOverviewPayload,
} from './src/types/index.ts';

export const ADMIN_MAX_FAILED_ATTEMPTS = 3;
export const ADMIN_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes temporary lockout
export const LOCKOUT_PRIMARY_MESSAGE =
  'Access temporarily blocked due to three unsuccessful login attempts. Please try again later.';
export const CYBERCRIME_WARNING_MESSAGE =
  'Repeated unauthorised access attempts may be documented and reported to the appropriate cybercrime authorities.';

function resolveDataRoot(): string {
  const isServerless =
    process.env.NETLIFY === 'true' ||
    Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME) ||
    Boolean(process.env.LAMBDA_TASK_ROOT);
  if (isServerless) {
    return path.resolve(os.tmpdir(), 'zaikora-security-data');
  }
  const localRoot = path.resolve(process.cwd(), '.data');
  try {
    fs.accessSync(process.cwd(), fs.constants.W_OK);
    return localRoot;
  } catch {
    return path.resolve(os.tmpdir(), 'zaikora-security-data');
  }
}

const DATA_ROOT = resolveDataRoot();
const STORE_PATH = path.resolve(DATA_ROOT, 'security-store.json');

interface ConsecutiveFailureCounter {
  count: number;
  lastFailedAt: string;
  lastIp: string;
  lastUid: string;
}

export interface IdempotencyRecord {
  key: string;
  customerUid: string;
  orderId: string;
  paymentId: string;
  fingerprint: string;
  razorpayOrderId?: string;
  amountRupees: number;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface RefundTrackingRecord {
  orderId: string;
  razorpayPaymentId: string;
  refundId: string;
  amountRupees: number;
  status: 'Refund Processing' | 'Refund Completed' | 'Refund Rejected';
  razorpayStatus?: string;
  reason: string;
  adminUid: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface VerifiedPaymentRecoveryRecord {
  orderId: string;
  customerUid: string;
  paymentId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  amountRupees: number;
  actorUid: string;
  status: 'pending_sync' | 'resolved';
  lastError: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
}

interface SecurityStoreState {
  events: SecurityEventRecord[];
  loginAttempts: AdminLoginAttemptRecord[];
  lockouts: AdminLockoutRecord[];
  consecutiveFailures: Record<string, ConsecutiveFailureCounter>;
  activeSessions: ActiveAdminSessionRecord[];
  notifications: SecurityNotificationRecord[];
  auditLogs: AdminAuditActionRecord[];
  processedPayments: Record<
    string,
    { orderId: string; razorpayOrderId: string; amountRupees: number; verifiedAt: string }
  >;
  processedWebhookEvents: string[];
  expectedOrderAmounts: Record<
    string,
    { customerUid: string; amountRupees: number; razorpayOrderId?: string; createdAt: string }
  >;
  idempotencyRecords: Record<string, IdempotencyRecord>;
  checkoutAttempts: Record<string, number[]>;
  recentOrderFingerprints: Array<{
    customerUid: string;
    ip: string;
    fingerprint: string;
    orderId: string;
    createdAtMs: number;
  }>;
  refundRecords: Record<string, RefundTrackingRecord>;
  webhookPayments: Record<
    string,
    {
      event: string;
      razorpayPaymentId: string;
      razorpayOrderId: string;
      zaikoraOrderId?: string;
      status: string;
      amountPaise: number;
      receivedAt: string;
      failureReason?: string;
    }
  >;
  challenges: Record<string, { nonce: string; prefix: string; expiresAtMs: number; used: boolean }>;
  paymentRecoveries: Record<string, VerifiedPaymentRecoveryRecord>;
}

const DEFAULT_STORE: SecurityStoreState = {
  events: [],
  loginAttempts: [],
  lockouts: [],
  consecutiveFailures: {},
  activeSessions: [],
  notifications: [],
  auditLogs: [],
  processedPayments: {},
  processedWebhookEvents: [],
  expectedOrderAmounts: {},
  idempotencyRecords: {},
  checkoutAttempts: {},
  recentOrderFingerprints: [],
  refundRecords: {},
  webhookPayments: {},
  challenges: {},
  paymentRecoveries: {},
};

function assertConfinedStorePath(): void {
  const resolvedRoot = path.resolve(DATA_ROOT);
  const resolvedFile = path.resolve(resolvedRoot, 'security-store.json');
  if (!resolvedFile.startsWith(resolvedRoot + path.sep)) {
    throw new Error('Security store path escaped .data directory.');
  }
}

function loadStoreFromDisk(): SecurityStoreState {
  assertConfinedStorePath();
  try {
    if (!fs.existsSync(STORE_PATH)) {
      return structuredClone(DEFAULT_STORE);
    }
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<SecurityStoreState>;
    return {
      events: Array.isArray(parsed.events) ? parsed.events : [],
      loginAttempts: Array.isArray(parsed.loginAttempts) ? parsed.loginAttempts : [],
      lockouts: Array.isArray(parsed.lockouts) ? parsed.lockouts : [],
      consecutiveFailures:
        parsed.consecutiveFailures && typeof parsed.consecutiveFailures === 'object'
          ? parsed.consecutiveFailures
          : {},
      activeSessions: Array.isArray(parsed.activeSessions) ? parsed.activeSessions : [],
      notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
      auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
      processedPayments:
        parsed.processedPayments && typeof parsed.processedPayments === 'object'
          ? parsed.processedPayments
          : {},
      processedWebhookEvents: Array.isArray(parsed.processedWebhookEvents)
        ? parsed.processedWebhookEvents
        : [],
      expectedOrderAmounts:
        parsed.expectedOrderAmounts && typeof parsed.expectedOrderAmounts === 'object'
          ? parsed.expectedOrderAmounts
          : {},
      idempotencyRecords:
        parsed.idempotencyRecords && typeof parsed.idempotencyRecords === 'object'
          ? parsed.idempotencyRecords
          : {},
      checkoutAttempts:
        parsed.checkoutAttempts && typeof parsed.checkoutAttempts === 'object'
          ? parsed.checkoutAttempts
          : {},
      recentOrderFingerprints: Array.isArray(parsed.recentOrderFingerprints)
        ? parsed.recentOrderFingerprints
        : [],
      refundRecords:
        parsed.refundRecords && typeof parsed.refundRecords === 'object'
          ? parsed.refundRecords
          : {},
      webhookPayments:
        parsed.webhookPayments && typeof parsed.webhookPayments === 'object'
          ? parsed.webhookPayments
          : {},
      challenges:
        parsed.challenges && typeof parsed.challenges === 'object'
          ? parsed.challenges
          : {},
      paymentRecoveries:
        parsed.paymentRecoveries && typeof parsed.paymentRecoveries === 'object'
          ? parsed.paymentRecoveries
          : {},
    };
  } catch {
    return structuredClone(DEFAULT_STORE);
  }
}

const store: SecurityStoreState = loadStoreFromDisk();

function persistStore(): void {
  assertConfinedStorePath();
  try {
    fs.mkdirSync(DATA_ROOT, { recursive: true, mode: 0o700 });
    // Trim collections to keep disk usage bounded
    if (store.events.length > 1000) store.events.length = 1000;
    if (store.loginAttempts.length > 500) store.loginAttempts.length = 500;
    if (store.lockouts.length > 300) store.lockouts.length = 300;
    if (store.activeSessions.length > 200) store.activeSessions.length = 200;
    if (store.notifications.length > 300) store.notifications.length = 300;
    if (store.auditLogs.length > 500) store.auditLogs.length = 500;
    if (store.processedWebhookEvents.length > 500) {
      store.processedWebhookEvents = store.processedWebhookEvents.slice(-500);
    }
    if (store.recentOrderFingerprints.length > 500) {
      store.recentOrderFingerprints = store.recentOrderFingerprints.slice(-500);
    }
    const idempKeys = Object.keys(store.idempotencyRecords);
    if (idempKeys.length > 800) {
      for (const k of idempKeys.slice(0, idempKeys.length - 800)) {
        delete store.idempotencyRecords[k];
      }
    }
    const webhookPayKeys = Object.keys(store.webhookPayments);
    if (webhookPayKeys.length > 500) {
      for (const k of webhookPayKeys.slice(0, webhookPayKeys.length - 500)) {
        delete store.webhookPayments[k];
      }
    }
    const challengeKeys = Object.keys(store.challenges);
    if (challengeKeys.length > 400) {
      const nowMs = Date.now();
      for (const k of challengeKeys) {
        if (store.challenges[k].used || store.challenges[k].expiresAtMs <= nowMs) {
          delete store.challenges[k];
        }
      }
    }
    const recoveryKeys = Object.keys(store.paymentRecoveries);
    if (recoveryKeys.length > 500) {
      for (const k of recoveryKeys.slice(0, recoveryKeys.length - 500)) {
        delete store.paymentRecoveries[k];
      }
    }

    const tmpPath = path.resolve(DATA_ROOT, `security-store.${process.pid}.tmp`);
    if (!tmpPath.startsWith(DATA_ROOT + path.sep)) {
      throw new Error('Invalid temp store path.');
    }
    fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, STORE_PATH);
  } catch (err) {
    console.error('Security store persistence error:', err);
  }
}

export function normalizeIp(raw: string | undefined): string {
  if (!raw) return 'unknown';
  let ip = raw.split(',')[0].trim();
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  return ip.slice(0, 64) || 'unknown';
}

export function getTrustedClientMeta(req: express.Request): {
  ip: string;
  browser: string;
  device: string;
  userAgent: string;
} {
  const ip = normalizeIp(req.ip || req.socket.remoteAddress);
  const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 300) : 'Unknown';

  let browser = 'Unknown Browser';
  if (/Edg\//i.test(ua)) browser = 'Microsoft Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Google Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Mozilla Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome/i.test(ua)) browser = 'Apple Safari';
  else if (/curl|wget|python-requests|node|axios|postman|insomnia/i.test(ua)) browser = 'Automated HTTP Client';

  let device = 'Desktop / Unknown';
  if (/iPhone|iPad|iPod/i.test(ua)) device = 'iOS Device';
  else if (/Android/i.test(ua)) device = 'Android Device';
  else if (/Windows/i.test(ua)) device = 'Windows PC';
  else if (/Macintosh|Mac OS X/i.test(ua)) device = 'macOS';
  else if (/Linux/i.test(ua)) device = 'Linux';

  return { ip, browser, device, userAgent: ua };
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

export function logSecurityEvent(params: {
  req?: express.Request;
  ip?: string;
  browser?: string;
  device?: string;
  userAgent?: string;
  category: SecurityEventCategory;
  eventType: string;
  severity: SecurityEventSeverity;
  endpoint: string;
  method?: string;
  accountIdentifier?: string;
  actionTaken: string;
  result: string;
  suspicious?: boolean;
  details?: string;
  notifyAdmin?: boolean;
  notificationTitle?: string;
}): SecurityEventRecord {
  const meta = params.req
    ? getTrustedClientMeta(params.req)
    : {
        ip: params.ip || 'unknown',
        browser: params.browser || 'Server',
        device: params.device || 'Server',
        userAgent: params.userAgent || 'Server',
      };

  const event: SecurityEventRecord = {
    id: makeId('sec'),
    timestamp: new Date().toISOString(),
    category: params.category,
    eventType: params.eventType,
    severity: params.severity,
    ip: meta.ip,
    browser: meta.browser,
    device: meta.device,
    userAgent: meta.userAgent,
    endpoint: params.endpoint.slice(0, 180),
    method: (params.method || params.req?.method || 'SERVER').toUpperCase(),
    accountIdentifier: (params.accountIdentifier || 'anonymous').slice(0, 128),
    actionTaken: params.actionTaken.slice(0, 240),
    result: params.result.slice(0, 240),
    suspicious: Boolean(params.suspicious),
    details: params.details ? params.details.slice(0, 500) : undefined,
  };

  store.events.unshift(event);

  if (params.notifyAdmin || params.severity === 'critical' || params.suspicious) {
    const notif: SecurityNotificationRecord = {
      id: makeId('notif'),
      timestamp: event.timestamp,
      eventType: event.eventType,
      severity: event.severity,
      title: params.notificationTitle || event.eventType.replace(/_/g, ' '),
      message: `${event.actionTaken} — ${event.result}${event.details ? ` (${event.details})` : ''}`,
      ip: event.ip,
      accountIdentifier: event.accountIdentifier,
      read: false,
    };
    store.notifications.unshift(notif);
  }

  persistStore();
  return event;
}

export function logAdminAuditAction(params: {
  req?: express.Request;
  adminUid: string;
  action: string;
  target: string;
  details: string;
}): AdminAuditActionRecord {
  const meta = params.req
    ? getTrustedClientMeta(params.req)
    : { ip: 'unknown', browser: 'Server', device: 'Server' };

  const entry: AdminAuditActionRecord = {
    id: makeId('aud'),
    timestamp: new Date().toISOString(),
    adminUid: params.adminUid.slice(0, 128),
    action: params.action.slice(0, 120),
    target: params.target.slice(0, 180),
    ip: meta.ip,
    browser: meta.browser,
    device: meta.device,
    details: params.details.slice(0, 400),
  };
  store.auditLogs.unshift(entry);
  persistStore();
  return entry;
}

export function expireStaleLockouts(): void {
  const now = Date.now();
  let changed = false;
  for (const lockout of store.lockouts) {
    if (lockout.active && Date.parse(lockout.expiresAt) <= now) {
      lockout.active = false;
      delete store.consecutiveFailures[lockout.key];
      changed = true;
    }
  }
  if (changed) {
    persistStore();
  }
}

export function checkAdminLockout(uid: string, ip: string): {
  blocked: boolean;
  remainingSeconds: number;
  lockout?: AdminLockoutRecord;
} {
  expireStaleLockouts();
  const keys = new Set([`uid:${uid}`, `ip:${ip}`]);
  const now = Date.now();

  for (const lockout of store.lockouts) {
    if (!lockout.active) continue;
    if (keys.has(lockout.key) || lockout.uid === uid || lockout.ip === ip) {
      const expMs = Date.parse(lockout.expiresAt);
      if (expMs > now) {
        return {
          blocked: true,
          remainingSeconds: Math.max(1, Math.ceil((expMs - now) / 1000)),
          lockout,
        };
      }
    }
  }
  return { blocked: false, remainingSeconds: 0 };
}

export function recordAdminFailedAttempt(
  req: express.Request,
  uid: string,
  reason: string
): {
  nowLocked: boolean;
  consecutiveFailures: number;
  remainingAttempts: number;
  lockout?: AdminLockoutRecord;
} {
  expireStaleLockouts();
  const meta = getTrustedClientMeta(req);
  const failKeys = [`uid:${uid}`, `ip:${meta.ip}`];
  const nowIso = new Date().toISOString();

  let maxCount = 0;
  for (const key of failKeys) {
    const prev = store.consecutiveFailures[key];
    const nextCount = (prev?.count || 0) + 1;
    store.consecutiveFailures[key] = {
      count: nextCount,
      lastFailedAt: nowIso,
      lastIp: meta.ip,
      lastUid: uid,
    };
    if (nextCount > maxCount) {
      maxCount = nextCount;
    }
  }

  const attempt: AdminLoginAttemptRecord = {
    id: makeId('att'),
    timestamp: nowIso,
    success: false,
    ip: meta.ip,
    browser: meta.browser,
    device: meta.device,
    accountIdentifier: uid,
    consecutiveFailuresAtTime: maxCount,
    reason,
  };
  store.loginAttempts.unshift(attempt);

  if (maxCount >= ADMIN_MAX_FAILED_ATTEMPTS) {
    const expiresAt = new Date(Date.now() + ADMIN_LOCKOUT_MS).toISOString();
    const lockout: AdminLockoutRecord = {
      id: makeId('lck'),
      key: `ip:${meta.ip}`,
      uid,
      ip: meta.ip,
      browser: meta.browser,
      device: meta.device,
      failedCount: maxCount,
      lockedAt: nowIso,
      expiresAt,
      active: true,
      cybercrimeWarningIssued: true,
    };
    store.lockouts.unshift(lockout);

    logSecurityEvent({
      req,
      category: 'auth',
      eventType: 'ADMIN_BRUTE_FORCE_LOCKOUT',
      severity: 'critical',
      endpoint: '/api/admin/unlock',
      accountIdentifier: uid,
      actionTaken: 'Temporary 15-minute access block activated after 3 consecutive failed admin logins',
      result: 'Blocked (HTTP 429) with cybercrime warning',
      suspicious: true,
      notifyAdmin: true,
      notificationTitle: 'Admin Lockout Triggered (3 Failed Attempts)',
      details: `${reason}. Consecutive failures: ${maxCount}.`,
    });

    return {
      nowLocked: true,
      consecutiveFailures: maxCount,
      remainingAttempts: 0,
      lockout,
    };
  }

  logSecurityEvent({
    req,
    category: 'auth',
    eventType: 'ADMIN_FAILED_LOGIN',
    severity: 'warning',
    endpoint: '/api/admin/unlock',
    accountIdentifier: uid,
    actionTaken: 'Rejected invalid admin login attempt',
    result: `Failed (${maxCount} of ${ADMIN_MAX_FAILED_ATTEMPTS} consecutive attempts)`,
    suspicious: maxCount >= 2,
    notifyAdmin: maxCount >= 2,
    notificationTitle: 'Repeated Failed Admin Login Attempt',
    details: reason,
  });

  return {
    nowLocked: false,
    consecutiveFailures: maxCount,
    remainingAttempts: Math.max(0, ADMIN_MAX_FAILED_ATTEMPTS - maxCount),
  };
}

export function recordAdminSuccessfulLogin(
  req: express.Request,
  uid: string,
  sessionId: string,
  expiresAtMs: number
): void {
  const meta = getTrustedClientMeta(req);
  const nowIso = new Date().toISOString();

  delete store.consecutiveFailures[`uid:${uid}`];
  delete store.consecutiveFailures[`ip:${meta.ip}`];

  for (const lockout of store.lockouts) {
    if (lockout.active && (lockout.uid === uid || lockout.ip === meta.ip)) {
      lockout.active = false;
      lockout.unblockedAt = nowIso;
      lockout.unblockedBy = 'valid_login_after_expiry';
    }
  }

  store.loginAttempts.unshift({
    id: makeId('att'),
    timestamp: nowIso,
    success: true,
    ip: meta.ip,
    browser: meta.browser,
    device: meta.device,
    accountIdentifier: uid,
    consecutiveFailuresAtTime: 0,
    reason: 'Authorised admin login verified',
  });

  store.activeSessions.unshift({
    sessionId,
    uid,
    ip: meta.ip,
    browser: meta.browser,
    device: meta.device,
    createdAt: nowIso,
    lastSeenAt: nowIso,
    expiresAt: new Date(expiresAtMs).toISOString(),
    active: true,
  });

  logSecurityEvent({
    req,
    category: 'auth',
    eventType: 'ADMIN_LOGIN_SUCCESS',
    severity: 'info',
    endpoint: '/api/admin/unlock',
    accountIdentifier: uid,
    actionTaken: 'Verified admin password and issued signed session',
    result: 'Access granted',
    suspicious: false,
    details: `Session ${sessionId.slice(0, 12)} created`,
  });
}

export function isAdminSessionActive(sessionId: string | undefined): boolean {
  if (!sessionId) return false;
  const now = Date.now();
  const session = store.activeSessions.find((s) => s.sessionId === sessionId);
  if (!session) return false;
  if (!session.active || session.revokedAt) return false;
  if (Date.parse(session.expiresAt) <= now) {
    session.active = false;
    persistStore();
    return false;
  }
  const lastSeenMs = Date.parse(session.lastSeenAt);
  if (!Number.isFinite(lastSeenMs) || now - lastSeenMs > 60_000) {
    session.lastSeenAt = new Date(now).toISOString();
    persistStore();
  }
  return true;
}

export function revokeAdminSessionById(
  sessionId: string,
  revokedBy: string,
  req?: express.Request
): boolean {
  const session = store.activeSessions.find((s) => s.sessionId === sessionId);
  if (!session) return false;
  session.active = false;
  session.revokedAt = new Date().toISOString();
  session.revokedBy = revokedBy;

  logSecurityEvent({
    req,
    category: 'admin',
    eventType: 'ADMIN_SESSION_REVOKED',
    severity: 'info',
    endpoint: req?.originalUrl || '/api/security/sessions/revoke',
    accountIdentifier: session.uid,
    actionTaken: `Admin session ${sessionId.slice(0, 12)} revoked`,
    result: 'Session invalidated immediately',
    suspicious: false,
    details: `Revoked by ${revokedBy}`,
  });

  logAdminAuditAction({
    req,
    adminUid: revokedBy,
    action: 'REVOKE_ADMIN_SESSION',
    target: sessionId,
    details: `Revoked session for UID ${session.uid} (${session.ip})`,
  });

  return true;
}

export function unblockAdminLockoutById(
  lockoutId: string,
  adminUid: string,
  req?: express.Request
): boolean {
  const lockout = store.lockouts.find((l) => l.id === lockoutId);
  if (!lockout) return false;
  lockout.active = false;
  lockout.unblockedAt = new Date().toISOString();
  lockout.unblockedBy = adminUid;
  delete store.consecutiveFailures[lockout.key];
  delete store.consecutiveFailures[`uid:${lockout.uid}`];
  delete store.consecutiveFailures[`ip:${lockout.ip}`];

  logAdminAuditAction({
    req,
    adminUid,
    action: 'UNBLOCK_LOCKOUT',
    target: lockoutId,
    details: `Unblocked ${lockout.ip} / ${lockout.uid}`,
  });
  logSecurityEvent({
    req,
    category: 'admin',
    eventType: 'ADMIN_LOCKOUT_CLEARED',
    severity: 'info',
    endpoint: '/api/security/lockouts/unblock',
    accountIdentifier: adminUid,
    actionTaken: `Manually cleared lockout for ${lockout.ip}`,
    result: 'Lockout unblocked',
    suspicious: false,
  });
  return true;
}

export function markNotificationsRead(adminUid: string, notificationId?: string): number {
  let updated = 0;
  for (const n of store.notifications) {
    if (!n.read && (!notificationId || n.id === notificationId)) {
      n.read = true;
      updated += 1;
    }
  }
  if (updated > 0) {
    persistStore();
  }
  return updated;
}

// Replay & order-amount tracking backed by persistent store
export function getProcessedPayment(paymentId: string) {
  return store.processedPayments[paymentId] || null;
}

export function recordProcessedPayment(params: {
  paymentId: string;
  orderId: string;
  razorpayOrderId: string;
  amountRupees: number;
}): void {
  const entries = Object.entries(store.processedPayments);
  if (entries.length >= 500) {
    const oldestKey = entries[0]?.[0];
    if (oldestKey) delete store.processedPayments[oldestKey];
  }
  store.processedPayments[params.paymentId] = {
    orderId: params.orderId,
    razorpayOrderId: params.razorpayOrderId,
    amountRupees: params.amountRupees,
    verifiedAt: new Date().toISOString(),
  };
  persistStore();
}

export function hasProcessedWebhookEvent(eventId: string): boolean {
  return store.processedWebhookEvents.includes(eventId);
}

export function markProcessedWebhookEvent(eventId: string): void {
  if (!store.processedWebhookEvents.includes(eventId)) {
    store.processedWebhookEvents.push(eventId);
    persistStore();
  }
}

export function setExpectedOrderPayment(params: {
  orderId: string;
  customerUid: string;
  amountRupees: number;
  razorpayOrderId?: string;
}): void {
  const keys = Object.keys(store.expectedOrderAmounts);
  if (keys.length >= 500) {
    delete store.expectedOrderAmounts[keys[0]];
  }
  store.expectedOrderAmounts[params.orderId] = {
    customerUid: params.customerUid,
    amountRupees: params.amountRupees,
    razorpayOrderId: params.razorpayOrderId,
    createdAt: new Date().toISOString(),
  };
  persistStore();
}

export function getExpectedOrderPayment(orderId: string) {
  return store.expectedOrderAmounts[orderId] || null;
}

export function recordWebhookPaymentOutcome(params: {
  event: string;
  razorpayPaymentId: string;
  razorpayOrderId: string;
  zaikoraOrderId?: string;
  status: string;
  amountPaise: number;
  failureReason?: string;
}): void {
  if (!params.razorpayOrderId && !params.zaikoraOrderId) return;
  const entry = {
    event: params.event,
    razorpayPaymentId: params.razorpayPaymentId,
    razorpayOrderId: params.razorpayOrderId,
    zaikoraOrderId: params.zaikoraOrderId,
    status: params.status,
    amountPaise: params.amountPaise,
    receivedAt: new Date().toISOString(),
    failureReason: params.failureReason,
  };
  if (params.razorpayOrderId) {
    store.webhookPayments[`rzp:${params.razorpayOrderId}`] = entry;
  }
  if (params.zaikoraOrderId) {
    store.webhookPayments[`zk:${params.zaikoraOrderId}`] = entry;
  }
  persistStore();
}

export function getWebhookPaymentOutcome(
  razorpayOrderId?: string,
  zaikoraOrderId?: string
) {
  if (razorpayOrderId && store.webhookPayments[`rzp:${razorpayOrderId}`]) {
    return store.webhookPayments[`rzp:${razorpayOrderId}`];
  }
  if (zaikoraOrderId && store.webhookPayments[`zk:${zaikoraOrderId}`]) {
    return store.webhookPayments[`zk:${zaikoraOrderId}`];
  }
  return null;
}

// --- Checkout Anti-Spam, PoW Challenge, Idempotency & Review Flagging ---

export function getIdempotentOrder(
  customerUid: string,
  idempotencyKey: string
): IdempotencyRecord | null {
  if (!customerUid || !idempotencyKey) return null;
  const scopedKey = `${customerUid}:${idempotencyKey}`;
  return store.idempotencyRecords[scopedKey] || null;
}

export function upsertIdempotentOrder(params: {
  customerUid: string;
  key: string;
  orderId: string;
  paymentId: string;
  fingerprint: string;
  razorpayOrderId?: string;
  amountRupees: number;
  status: string;
}): IdempotencyRecord {
  const scopedKey = `${params.customerUid}:${params.key}`;
  const nowIso = new Date().toISOString();
  const prev = store.idempotencyRecords[scopedKey];
  const record: IdempotencyRecord = {
    key: params.key,
    customerUid: params.customerUid,
    orderId: params.orderId,
    paymentId: params.paymentId,
    fingerprint: params.fingerprint,
    razorpayOrderId: params.razorpayOrderId ?? prev?.razorpayOrderId,
    amountRupees: params.amountRupees,
    status: params.status,
    createdAt: prev?.createdAt || nowIso,
    updatedAt: nowIso,
  };
  store.idempotencyRecords[scopedKey] = record;
  persistStore();
  return record;
}

export function updateIdempotentStatus(
  orderId: string,
  updates: Partial<Pick<IdempotencyRecord, 'status' | 'razorpayOrderId'>>
): void {
  let changed = false;
  for (const record of Object.values(store.idempotencyRecords)) {
    if (record.orderId === orderId) {
      if (updates.status !== undefined) record.status = updates.status;
      if (updates.razorpayOrderId !== undefined) record.razorpayOrderId = updates.razorpayOrderId;
      record.updatedAt = new Date().toISOString();
      changed = true;
    }
  }
  if (changed) persistStore();
}

export function checkAndRecordCheckoutRateLimit(
  req: express.Request,
  uid: string
): { allowed: boolean; status?: number; error?: string; requiresChallenge?: boolean } {
  const meta = getTrustedClientMeta(req);
  const now = Date.now();
  const windowMs = 60 * 1000;

  const ipKey = `ip:${meta.ip}`;
  const uidKey = `uid:${uid}`;

  const ipTimes = (store.checkoutAttempts[ipKey] || []).filter((t) => now - t < windowMs);
  const uidTimes = (store.checkoutAttempts[uidKey] || []).filter((t) => now - t < windowMs);

  // Hard flood threshold (high IP limit prevents blocking legitimate shared Wi-Fi networks)
  if (uidTimes.length >= 12 || ipTimes.length >= 30) {
    logSecurityEvent({
      req,
      category: 'api',
      eventType: 'CHECKOUT_FLOOD_BLOCKED',
      severity: 'critical',
      endpoint: req.originalUrl,
      accountIdentifier: uid,
      actionTaken: `Blocked checkout spam flood (uid=${uidTimes.length}/min, ip=${ipTimes.length}/min)`,
      result: 'Rejected (HTTP 429)',
      suspicious: true,
      notifyAdmin: true,
      notificationTitle: 'Checkout Spam Flood Blocked',
    });
    return {
      allowed: false,
      status: 429,
      error: 'Too many checkout attempts in a short time. Please wait a minute and try again.',
    };
  }

  ipTimes.push(now);
  uidTimes.push(now);
  store.checkoutAttempts[ipKey] = ipTimes.slice(-40);
  store.checkoutAttempts[uidKey] = uidTimes.slice(-20);
  persistStore();

  const isAutomatedUa =
    meta.browser === 'Automated HTTP Client' || !req.headers['user-agent']?.trim();
  const requiresChallenge = uidTimes.length > 4 || ipTimes.length > 10 || isAutomatedUa;

  return { allowed: true, requiresChallenge };
}

export function issueCheckoutChallenge(req: express.Request): {
  challengeId: string;
  nonce: string;
  prefix: string;
  expiresInSeconds: number;
} {
  const challengeId = makeId('chl');
  const nonce = crypto.randomBytes(16).toString('hex');
  const prefix = '000';
  store.challenges[challengeId] = {
    nonce,
    prefix,
    expiresAtMs: Date.now() + 5 * 60 * 1000,
    used: false,
  };
  persistStore();

  logSecurityEvent({
    req,
    category: 'api',
    eventType: 'CHECKOUT_POW_CHALLENGE_ISSUED',
    severity: 'info',
    endpoint: '/api/orders/challenge',
    actionTaken: 'Issued lightweight SHA-256 verification challenge for burst checkout traffic',
    result: 'Challenge Issued',
    suspicious: false,
  });

  return { challengeId, nonce, prefix, expiresInSeconds: 300 };
}

export function verifyCheckoutChallenge(challengeId: string, solution: string): boolean {
  if (!challengeId || typeof solution !== 'string' || solution.length > 64) return false;
  const entry = store.challenges[challengeId];
  if (!entry || entry.used || entry.expiresAtMs <= Date.now()) {
    return false;
  }
  const digest = crypto
    .createHash('sha256')
    .update(`${entry.nonce}:${solution}`)
    .digest('hex');
  if (!digest.startsWith(entry.prefix)) {
    return false;
  }
  entry.used = true;
  persistStore();
  return true;
}

export function computeCheckoutFingerprint(params: {
  customerUid: string;
  fulfillmentType: string;
  addressSummary: string;
  items: Array<{
    productId: string;
    productType: string;
    quantity: number;
    selectedFlavour?: string;
    selectedWeightLabel?: string;
    quantityLabel?: string;
    selectedWeightGrams?: number;
    scheduledDeliveryDate?: string;
  }>;
}): string {
  const normalizedItems = [...params.items]
    .map((it) => ({
      id: it.productId,
      type: it.productType,
      qty: Math.round(it.quantity),
      flavour: (it.selectedFlavour || '').trim().toLowerCase(),
      label: (it.selectedWeightLabel || it.quantityLabel || '').trim().toLowerCase(),
      weightGrams:
        typeof it.selectedWeightGrams === 'number' && Number.isFinite(it.selectedWeightGrams)
          ? Math.round(it.selectedWeightGrams)
          : 0,
      deliveryDate: (it.scheduledDeliveryDate || '').trim(),
    }))
    .sort((a, b) =>
      `${a.type}:${a.id}:${a.weightGrams}:${a.label}:${a.deliveryDate}:${a.flavour}`.localeCompare(
        `${b.type}:${b.id}:${b.weightGrams}:${b.label}:${b.deliveryDate}:${b.flavour}`
      )
    );

  const canonical = JSON.stringify({
    uid: params.customerUid,
    fulfillment: params.fulfillmentType,
    address: params.addressSummary.trim().toLowerCase().replace(/\s+/g, ' '),
    items: normalizedItems,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function evaluateOrderReviewFlags(params: {
  req: express.Request;
  customerUid: string;
  fingerprint: string;
  totalItemCount: number;
  orderId: string;
}): { reviewFlagged: boolean; reviewFlagReason: string; suspiciousScore: number } {
  const meta = getTrustedClientMeta(params.req);
  const nowMs = Date.now();
  const fiveMinsMs = 5 * 60 * 1000;
  const thirtyMinsMs = 30 * 60 * 1000;

  store.recentOrderFingerprints = store.recentOrderFingerprints.filter(
    (entry) => nowMs - entry.createdAtMs < thirtyMinsMs
  );

  const reasons: string[] = [];
  let score = 0;

  const identicalRecent = store.recentOrderFingerprints.filter(
    (entry) =>
      entry.customerUid === params.customerUid &&
      entry.fingerprint === params.fingerprint &&
      nowMs - entry.createdAtMs < fiveMinsMs &&
      entry.orderId !== params.orderId
  );
  if (identicalRecent.length > 0) {
    score += 45;
    reasons.push(
      `Identical order repeated within 5 minutes (previous: ${identicalRecent[identicalRecent.length - 1].orderId})`
    );
  }

  const recentAccountOrders = store.recentOrderFingerprints.filter(
    (entry) => entry.customerUid === params.customerUid && nowMs - entry.createdAtMs < fiveMinsMs
  );
  if (recentAccountOrders.length >= 2) {
    score += 30;
    reasons.push(`High order frequency (${recentAccountOrders.length + 1} orders in 5 minutes)`);
  }

  if (params.totalItemCount > 25) {
    score += 20;
    reasons.push(`Large item quantity (${params.totalItemCount} items)`);
  }

  if (meta.browser === 'Automated HTTP Client') {
    score += 25;
    reasons.push('Automated HTTP client user-agent');
  }

  store.recentOrderFingerprints.push({
    customerUid: params.customerUid,
    ip: meta.ip,
    fingerprint: params.fingerprint,
    orderId: params.orderId,
    createdAtMs: nowMs,
  });
  persistStore();

  const suspiciousScore = Math.min(100, score);
  const reviewFlagged = suspiciousScore >= 25;
  const reviewFlagReason = reasons.join('; ').slice(0, 295);

  if (reviewFlagged) {
    logSecurityEvent({
      req: params.req,
      category: 'payment',
      eventType: 'ORDER_FLAGGED_FOR_ADMIN_REVIEW',
      severity: 'warning',
      endpoint: params.req.originalUrl,
      accountIdentifier: params.customerUid,
      actionTaken: `Flagged order ${params.orderId} for admin manual review (score=${suspiciousScore})`,
      result: 'Flagged for Review',
      suspicious: true,
      notifyAdmin: true,
      notificationTitle: 'Order Flagged for Kitchen Review',
      details: reviewFlagReason,
    });
  }

  return { reviewFlagged, reviewFlagReason, suspiciousScore };
}

export function getRefundByOrderOrPayment(
  orderId: string,
  razorpayPaymentId?: string
): RefundTrackingRecord | null {
  if (orderId && store.refundRecords[orderId]) {
    return store.refundRecords[orderId];
  }
  if (razorpayPaymentId) {
    for (const rec of Object.values(store.refundRecords)) {
      if (rec.razorpayPaymentId === razorpayPaymentId) {
        return rec;
      }
    }
  }
  return null;
}

export function upsertRefundRecord(record: RefundTrackingRecord): void {
  store.refundRecords[record.orderId] = record;
  persistStore();
}

export function getRazorpayRuntimeConfig(): {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  razorpayConfigured: boolean;
  razorpayWebhookConfigured: boolean;
  razorpayMode: 'live' | 'test' | 'configured' | 'unconfigured';
  isProductionEnv: boolean;
  blockedTestInProd: boolean;
} {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim() || '';
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim() || '';
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || '';
  const isProductionEnv = process.env.CONTEXT
    ? process.env.CONTEXT === 'production'
    : process.env.NODE_ENV === 'production';

  const razorpayConfigured = Boolean(keyId && keySecret);
  const razorpayWebhookConfigured = Boolean(webhookSecret);
  let razorpayMode: 'live' | 'test' | 'configured' | 'unconfigured' = 'unconfigured';
  if (razorpayConfigured) {
    if (keyId.startsWith('rzp_live_')) razorpayMode = 'live';
    else if (keyId.startsWith('rzp_test_')) razorpayMode = 'test';
    else razorpayMode = 'configured';
  }
  const allowTestInProd =
    process.env.ALLOW_RAZORPAY_TEST_IN_PROD?.trim().toLowerCase() !== 'false';
  const blockedTestInProd =
    isProductionEnv &&
    razorpayConfigured &&
    keyId.startsWith('rzp_test_') &&
    !allowTestInProd;

  return {
    keyId,
    keySecret,
    webhookSecret,
    razorpayConfigured,
    razorpayWebhookConfigured,
    razorpayMode,
    isProductionEnv,
    blockedTestInProd,
  };
}

export async function fetchWithServerTimeout(
  input: string | URL,
  init: RequestInit = {},
  timeoutMs: number = 8000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`Upstream request timed out after ${timeoutMs}ms`));
  }, timeoutMs);
  try {
    return await fetch(input, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function createRazorpayOrderViaApi(params: {
  amountPaise: number;
  currency?: string;
  receipt: string;
  notes?: Record<string, string>;
}): Promise<
  | {
      ok: true;
      order: { id: string; amount: number; currency: string; status?: string; receipt?: string };
    }
  | { ok: false; configured: boolean; status: number; error: string }
> {
  const { keyId, keySecret, razorpayConfigured, blockedTestInProd } = getRazorpayRuntimeConfig();
  if (!razorpayConfigured) {
    return {
      ok: false,
      configured: false,
      status: 503,
      error:
        'Razorpay credentials (RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET) are not configured on the server.',
    };
  }
  if (blockedTestInProd) {
    return {
      ok: false,
      configured: false,
      status: 503,
      error:
        'Razorpay test keys (rzp_test_*) are blocked in production. Configure live Razorpay keys before accepting live payments.',
    };
  }

  const amountPaise = Math.round(params.amountPaise);
  if (!Number.isFinite(amountPaise) || amountPaise < 100) {
    return {
      ok: false,
      configured: true,
      status: 400,
      error: 'Minimum payable amount for Razorpay is ₹1 (100 paise).',
    };
  }

  const authToken = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  try {
    const res = await fetchWithServerTimeout(
      'https://api.razorpay.com/v1/orders',
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: amountPaise,
          currency: params.currency || 'INR',
          receipt: params.receipt,
          notes: params.notes || {},
        }),
      },
      8500
    );

    const data = (await res.json().catch(() => ({}))) as {
      id?: string;
      amount?: number;
      currency?: string;
      status?: string;
      receipt?: string;
      error?: { description?: string; reason?: string; code?: string };
    };

    if (!res.ok || !data.id) {
      const upstreamAuthFailed = res.status === 401;
      const status = upstreamAuthFailed
        ? 502
        : res.status >= 400 && res.status < 500
          ? res.status
          : 502;
      return {
        ok: false,
        configured: !upstreamAuthFailed,
        status,
        error: upstreamAuthFailed
          ? 'Razorpay gateway authentication failed on the server.'
          : data.error?.description || `Razorpay order creation failed (HTTP ${res.status}).`,
      };
    }

    return {
      ok: true,
      order: {
        id: data.id,
        amount: typeof data.amount === 'number' ? data.amount : amountPaise,
        currency: data.currency || 'INR',
        status: data.status,
        receipt: data.receipt,
      },
    };
  } catch (err) {
    const isTimeout = err instanceof Error && /timed out|abort/i.test(err.message);
    return {
      ok: false,
      configured: true,
      status: isTimeout ? 504 : 502,
      error: isTimeout
        ? 'Razorpay payment gateway timed out while creating order. Please try again.'
        : err instanceof Error
          ? err.message
          : 'Unable to reach Razorpay API.',
    };
  }
}

export async function fetchRazorpayOrderByIdViaApi(razorpayOrderId: string): Promise<
  | { ok: true; order: { id: string; amount: number; currency: string; status: string; receipt?: string } }
  | { ok: false; configured: boolean; status: number; error: string }
> {
  const { keyId, keySecret, razorpayConfigured, blockedTestInProd } = getRazorpayRuntimeConfig();
  if (!razorpayConfigured || blockedTestInProd) {
    return {
      ok: false,
      configured: false,
      status: 503,
      error: 'Razorpay credentials are not configured on the server.',
    };
  }
  const authToken = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  try {
    const res = await fetchWithServerTimeout(
      `https://api.razorpay.com/v1/orders/${encodeURIComponent(razorpayOrderId)}`,
      {
        method: 'GET',
        headers: { Authorization: `Basic ${authToken}` },
      },
      6000
    );
    const data = (await res.json().catch(() => ({}))) as {
      id?: string;
      amount?: number;
      currency?: string;
      status?: string;
      receipt?: string;
      error?: { description?: string };
    };
    if (!res.ok || !data.id) {
      return {
        ok: false,
        configured: true,
        status: res.status === 404 ? 404 : 502,
        error: data.error?.description || 'Unable to fetch Razorpay order details.',
      };
    }
    return {
      ok: true,
      order: {
        id: data.id,
        amount: typeof data.amount === 'number' ? data.amount : 0,
        currency: data.currency || 'INR',
        status: data.status || 'created',
        receipt: data.receipt,
      },
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      status: 504,
      error: err instanceof Error ? err.message : 'Timed out querying Razorpay order.',
    };
  }
}

export async function verifyRazorpayPaymentViaApi(params: {
  razorpayPaymentId: string;
  expectedRazorpayOrderId?: string;
  expectedZaikoraOrderId?: string;
  expectedAmountPaise?: number;
}): Promise<
  | { ok: true; paymentStatus: string; amountPaise: number; orderIdFromRazorpay: string }
  | { ok: false; configured: boolean; status: number; error: string }
> {
  const { keyId, keySecret, razorpayConfigured, blockedTestInProd } = getRazorpayRuntimeConfig();
  if (!razorpayConfigured) {
    return {
      ok: false,
      configured: false,
      status: 503,
      error:
        'Razorpay credentials (RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET) are not configured on the server.',
    };
  }
  if (blockedTestInProd) {
    return {
      ok: false,
      configured: false,
      status: 503,
      error:
        'Razorpay test keys (rzp_test_*) are blocked in production. Configure live Razorpay keys before accepting live payments.',
    };
  }

  const authToken = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  try {
    const res = await fetchWithServerTimeout(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(params.razorpayPaymentId)}`,
      {
        method: 'GET',
        headers: { Authorization: `Basic ${authToken}` },
      },
      8000
    );

    const data = (await res.json()) as {
      id?: string;
      status?: string;
      amount?: number;
      currency?: string;
      order_id?: string;
      captured?: boolean;
      error?: { description?: string };
    };

    if (!res.ok || !data.id) {
      return {
        ok: false,
        configured: true,
        status: res.status === 404 ? 400 : 502,
        error: data.error?.description || 'Razorpay could not locate this payment transaction.',
      };
    }

    if (data.currency !== 'INR') {
      return {
        ok: false,
        configured: true,
        status: 400,
        error: `Unexpected Razorpay payment currency "${data.currency || 'unknown'}". Expected INR.`,
      };
    }

    if (
      typeof params.expectedAmountPaise === 'number' &&
      params.expectedAmountPaise > 0 &&
      data.amount !== params.expectedAmountPaise
    ) {
      return {
        ok: false,
        configured: true,
        status: 400,
        error: `Razorpay payment amount mismatch: expected ${params.expectedAmountPaise} paise, got ${data.amount ?? 'unknown'} paise.`,
      };
    }

    if (
      params.expectedRazorpayOrderId &&
      data.order_id &&
      data.order_id !== params.expectedRazorpayOrderId
    ) {
      return {
        ok: false,
        configured: true,
        status: 400,
        error: 'Razorpay payment order_id does not match this order.',
      };
    }

    if (params.expectedZaikoraOrderId && data.order_id) {
      const rzpOrderRes = await fetchWithServerTimeout(
        `https://api.razorpay.com/v1/orders/${encodeURIComponent(data.order_id)}`,
        {
          method: 'GET',
          headers: { Authorization: `Basic ${authToken}` },
        },
        6500
      );
      if (rzpOrderRes.ok) {
        const rzpOrderData = (await rzpOrderRes.json()) as { receipt?: string };
        if (rzpOrderData.receipt && rzpOrderData.receipt !== params.expectedZaikoraOrderId) {
          return {
            ok: false,
            configured: true,
            status: 400,
            error: 'Razorpay order receipt does not match this Zaikora order.',
          };
        }
      }
    }

    let finalStatus = data.status || '';
    if (finalStatus === 'authorized' && typeof data.amount === 'number') {
      const capRes = await fetchWithServerTimeout(
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(params.razorpayPaymentId)}/capture`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${authToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ amount: data.amount, currency: 'INR' }),
        },
        8000
      );
      if (capRes.ok) {
        const capData = (await capRes.json()) as { status?: string };
        if (capData.status) {
          finalStatus = capData.status;
        }
      }
    }

    if (finalStatus !== 'captured') {
      return {
        ok: false,
        configured: true,
        status: 400,
        error: `Payment is not captured by Razorpay (current status: ${finalStatus || 'unknown'}).`,
      };
    }

    return {
      ok: true,
      paymentStatus: finalStatus,
      amountPaise: data.amount || 0,
      orderIdFromRazorpay: data.order_id || '',
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      status: 502,
      error: err instanceof Error ? err.message : 'Unable to reach Razorpay Payments API.',
    };
  }
}

export async function initiateRazorpayFullRefund(params: {
  razorpayPaymentId: string;
  amountRupees: number;
  orderId: string;
  reason: string;
  adminUid: string;
}): Promise<
  | {
      ok: true;
      refundId: string;
      razorpayRefundStatus: string;
      refundStatus: 'Refund Processing' | 'Refund Completed';
      orderStatus: 'REFUND PROCESSING' | 'REFUNDED';
      paymentStatus: 'refund_processing' | 'refunded';
      amountRupees: number;
    }
  | { ok: false; configured: boolean; status: number; error: string }
> {
  const { keyId, keySecret, razorpayConfigured, blockedTestInProd } = getRazorpayRuntimeConfig();
  if (!razorpayConfigured) {
    return {
      ok: false,
      configured: false,
      status: 503,
      error:
        'Razorpay credentials (RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET) are required to issue a real automatic refund. Configure them in the environment before rejecting paid orders; no fake refund was recorded.',
    };
  }
  if (blockedTestInProd) {
    return {
      ok: false,
      configured: false,
      status: 503,
      error:
        'Razorpay test keys (rzp_test_*) are blocked in production. Configure live Razorpay credentials to process live refunds.',
    };
  }

  const amountPaise = Math.max(100, Math.round(params.amountRupees * 100));
  const authToken = Buffer.from(`${keyId}:${keySecret}`).toString('base64');

  try {
    const res = await fetchWithServerTimeout(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(params.razorpayPaymentId)}/refund`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: amountPaise,
          speed: 'normal',
          notes: {
            zaikoraOrderId: params.orderId,
            reason: params.reason.slice(0, 200),
            rejectedBy: params.adminUid,
          },
        }),
      },
      8500
    );

    const data = (await res.json()) as {
      id?: string;
      status?: string;
      amount?: number;
      error?: { description?: string };
    };

    if (!res.ok || !data.id) {
      return {
        ok: false,
        configured: true,
        status: res.status >= 400 && res.status < 500 ? res.status : 502,
        error: data.error?.description || 'Razorpay refund initiation failed.',
      };
    }

    if (data.status === 'failed') {
      return {
        ok: false,
        configured: true,
        status: 502,
        error: 'Razorpay rejected the refund request (status: failed).',
      };
    }

    const isProcessed = data.status === 'processed';
    return {
      ok: true,
      refundId: data.id,
      razorpayRefundStatus: data.status || 'pending',
      refundStatus: isProcessed ? 'Refund Completed' : 'Refund Processing',
      orderStatus: isProcessed ? 'REFUNDED' : 'REFUND PROCESSING',
      paymentStatus: isProcessed ? 'refunded' : 'refund_processing',
      amountRupees: Math.round((data.amount || amountPaise) / 100),
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      status: 502,
      error: err instanceof Error ? err.message : 'Unable to reach Razorpay Refunds API.',
    };
  }
}

export async function fetchRazorpayRefundStatus(refundId: string): Promise<
  | { ok: true; status: string; amountPaise: number }
  | { ok: false; configured: boolean; status: number; error: string }
> {
  const { keyId, keySecret, razorpayConfigured, blockedTestInProd } = getRazorpayRuntimeConfig();
  if (!razorpayConfigured || blockedTestInProd) {
    return {
      ok: false,
      configured: false,
      status: 503,
      error: blockedTestInProd
        ? 'Razorpay test keys (rzp_test_*) are blocked in production.'
        : 'Razorpay credentials are not configured on the server.',
    };
  }

  const authToken = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  try {
    const res = await fetchWithServerTimeout(
      `https://api.razorpay.com/v1/refunds/${encodeURIComponent(refundId)}`,
      {
        method: 'GET',
        headers: { Authorization: `Basic ${authToken}` },
      },
      8500
    );
    const data = (await res.json()) as {
      id?: string;
      status?: string;
      amount?: number;
      error?: { description?: string };
    };
    if (!res.ok || !data.id) {
      return {
        ok: false,
        configured: true,
        status: res.status === 404 ? 404 : 502,
        error: data.error?.description || 'Unable to fetch refund status from Razorpay.',
      };
    }
    return {
      ok: true,
      status: data.status || 'pending',
      amountPaise: data.amount || 0,
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      status: 502,
      error: err instanceof Error ? err.message : 'Unable to reach Razorpay Refunds API.',
    };
  }
}

export interface RazorpayOrderPaymentLookupResult {
  foundCaptured: boolean;
  foundAuthorized: boolean;
  foundFailed: boolean;
  razorpayOrderId: string;
  paymentId?: string;
  paymentStatus?: string;
  amountPaise?: number;
  failureReason?: string;
}

export async function fetchRazorpayOrderPaymentsViaApi(params: {
  razorpayOrderId?: string;
  zaikoraOrderId?: string;
}): Promise<
  | { ok: true; lookup: RazorpayOrderPaymentLookupResult }
  | { ok: false; configured: boolean; status: number; error: string }
> {
  const { keyId, keySecret, razorpayConfigured, blockedTestInProd } = getRazorpayRuntimeConfig();
  if (!razorpayConfigured || blockedTestInProd) {
    return {
      ok: false,
      configured: false,
      status: 503,
      error: 'Razorpay credentials are not configured on the server.',
    };
  }

  const authToken = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  let targetRzpOrderId = (params.razorpayOrderId || '').trim();

  try {
    if (!targetRzpOrderId && params.zaikoraOrderId) {
      const ordersRes = await fetchWithServerTimeout(
        `https://api.razorpay.com/v1/orders?receipt=${encodeURIComponent(params.zaikoraOrderId)}&count=5`,
        {
          method: 'GET',
          headers: { Authorization: `Basic ${authToken}` },
        },
        7000
      );
      if (ordersRes.ok) {
        const ordersData = (await ordersRes.json()) as {
          items?: Array<{ id?: string; receipt?: string; created_at?: number }>;
        };
        const match = (ordersData.items || []).find(
          (item) => item.receipt === params.zaikoraOrderId && typeof item.id === 'string'
        );
        if (match?.id) {
          targetRzpOrderId = match.id;
        }
      }
    }

    if (!targetRzpOrderId) {
      return {
        ok: true,
        lookup: {
          foundCaptured: false,
          foundAuthorized: false,
          foundFailed: false,
          razorpayOrderId: '',
        },
      };
    }

    const res = await fetchWithServerTimeout(
      `https://api.razorpay.com/v1/orders/${encodeURIComponent(targetRzpOrderId)}/payments`,
      {
        method: 'GET',
        headers: { Authorization: `Basic ${authToken}` },
      },
      7500
    );

    const data = (await res.json()) as {
      items?: Array<{
        id?: string;
        status?: string;
        amount?: number;
        currency?: string;
        order_id?: string;
        error_description?: string;
      }>;
      error?: { description?: string };
    };

    if (!res.ok) {
      return {
        ok: false,
        configured: true,
        status: res.status === 404 ? 404 : 502,
        error: data.error?.description || 'Unable to query Razorpay order payments.',
      };
    }

    const items = Array.isArray(data.items) ? data.items : [];
    const captured = items.find((p) => p.status === 'captured' && p.id);
    if (captured?.id) {
      return {
        ok: true,
        lookup: {
          foundCaptured: true,
          foundAuthorized: false,
          foundFailed: false,
          razorpayOrderId: targetRzpOrderId,
          paymentId: captured.id,
          paymentStatus: captured.status,
          amountPaise: captured.amount,
        },
      };
    }

    const authorized = items.find((p) => p.status === 'authorized' && p.id);
    if (authorized?.id) {
      return {
        ok: true,
        lookup: {
          foundCaptured: false,
          foundAuthorized: true,
          foundFailed: false,
          razorpayOrderId: targetRzpOrderId,
          paymentId: authorized.id,
          paymentStatus: authorized.status,
          amountPaise: authorized.amount,
        },
      };
    }

    const failed = items.find((p) => p.status === 'failed' && p.id);
    if (failed?.id) {
      return {
        ok: true,
        lookup: {
          foundCaptured: false,
          foundAuthorized: false,
          foundFailed: true,
          razorpayOrderId: targetRzpOrderId,
          paymentId: failed.id,
          paymentStatus: failed.status,
          amountPaise: failed.amount,
          failureReason: failed.error_description || 'Payment failed at Razorpay gateway.',
        },
      };
    }

    return {
      ok: true,
      lookup: {
        foundCaptured: false,
        foundAuthorized: false,
        foundFailed: false,
        razorpayOrderId: targetRzpOrderId,
      },
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      status: 502,
      error: err instanceof Error ? err.message : 'Unable to reach Razorpay Orders API.',
    };
  }
}

// --- Global API Rate Limiter (sliding 60-second window) ---
const rateBuckets = new Map<string, { count: number; windowStart: number; loggedInWindow: boolean }>();
const API_RATE_WINDOW_MS = 60 * 1000;
const API_RATE_MAX_REQUESTS = 120;

export function apiRateLimiterMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  if (
    req.path === '/api/health' ||
    req.path === '/api/config/status' ||
    req.path === '/api/payments/webhook' ||
    req.path === '/api/webhook' ||
    req.path === '/payments/webhook' ||
    req.path === '/webhook'
  ) {
    next();
    return;
  }

  const meta = getTrustedClientMeta(req);
  const now = Date.now();
  const existing = rateBuckets.get(meta.ip);

  if (!existing || now - existing.windowStart >= API_RATE_WINDOW_MS) {
    rateBuckets.set(meta.ip, { count: 1, windowStart: now, loggedInWindow: false });
    next();
    return;
  }

  existing.count += 1;
  if (existing.count > API_RATE_MAX_REQUESTS) {
    if (!existing.loggedInWindow) {
      existing.loggedInWindow = true;
      logSecurityEvent({
        req,
        category: 'api',
        eventType: 'API_RATE_LIMIT_EXCEEDED',
        severity: 'warning',
        endpoint: req.originalUrl,
        accountIdentifier: meta.ip,
        actionTaken: `Rate limit exceeded (${existing.count} requests in 60s window)`,
        result: 'Blocked (HTTP 429)',
        suspicious: true,
        notifyAdmin: true,
        notificationTitle: 'API Rate Limit Triggered',
      });
    }
    const retryAfter = Math.max(
      1,
      Math.ceil((existing.windowStart + API_RATE_WINDOW_MS - now) / 1000)
    );
    res.setHeader('Retry-After', String(retryAfter));
    res.status(429).json({
      error: 'Too many requests from this network. Please slow down and try again shortly.',
    });
    return;
  }

  next();
}

// --- Magic-byte & Extension File Upload Validation (Images & Videos) ---
const ALLOWED_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov']);
const ALLOWED_VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
const MAX_IMAGE_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_VIDEO_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB

export function validateAdminMediaUploadPayload(params: {
  filename: unknown;
  mimeType: unknown;
  sizeBytes: unknown;
  magicBytesBase64: unknown;
}):
  | { ok: true; safeExtension: string; mediaType: 'image' | 'video' }
  | { ok: false; error: string } {
  const { filename, mimeType, sizeBytes, magicBytesBase64 } = params;

  if (typeof filename !== 'string' || !filename.trim() || filename.length > 200) {
    return { ok: false, error: 'Invalid filename.' };
  }
  if (
    filename.includes('..') ||
    filename.includes('/') ||
    filename.includes('\\') ||
    filename.includes('\0')
  ) {
    return { ok: false, error: 'Filename contains disallowed path characters.' };
  }

  const ext = path.extname(filename.trim()).toLowerCase();
  const isImageExt = ALLOWED_IMAGE_EXTS.has(ext);
  const isVideoExt = ALLOWED_VIDEO_EXTS.has(ext);

  if (!isImageExt && !isVideoExt) {
    return {
      ok: false,
      error: `Disallowed file extension "${ext || 'none'}". Only .jpg, .jpeg, .png, .webp images and .mp4, .webm, .mov videos are allowed.`,
    };
  }

  const mimeLower = typeof mimeType === 'string' ? mimeType.toLowerCase().trim() : '';
  if (isImageExt && !ALLOWED_IMAGE_MIMES.has(mimeLower)) {
    return {
      ok: false,
      error: 'Disallowed MIME type. Only image/jpeg, image/png, and image/webp are accepted for photos.',
    };
  }
  if (isVideoExt && !ALLOWED_VIDEO_MIMES.has(mimeLower)) {
    return {
      ok: false,
      error: 'Disallowed MIME type. Only video/mp4, video/webm, and video/quicktime are accepted for videos.',
    };
  }

  const size = Number(sizeBytes);
  const maxBytes = isVideoExt ? MAX_VIDEO_UPLOAD_BYTES : MAX_IMAGE_UPLOAD_BYTES;
  if (!Number.isFinite(size) || size <= 0 || size > maxBytes) {
    return {
      ok: false,
      error: isVideoExt
        ? 'Video size must be between 1 byte and 50 MB.'
        : 'Image size must be between 1 byte and 10 MB.',
    };
  }

  if (typeof magicBytesBase64 !== 'string' || !magicBytesBase64) {
    return { ok: false, error: 'File signature header bytes are required for verification.' };
  }

  const buf = Buffer.from(magicBytesBase64, 'base64');
  if (buf.length < 4) {
    return { ok: false, error: 'File is too small or corrupted.' };
  }

  if (isImageExt) {
    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    const isPng =
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a;
    const isWebp =
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP';

    if (mimeLower === 'image/jpeg' && !isJpeg) {
      return { ok: false, error: 'File content does not match JPEG magic bytes.' };
    }
    if (mimeLower === 'image/png' && !isPng) {
      return { ok: false, error: 'File content does not match PNG magic bytes.' };
    }
    if (mimeLower === 'image/webp' && !isWebp) {
      return { ok: false, error: 'File content does not match WebP magic bytes.' };
    }

    return { ok: true, safeExtension: ext, mediaType: 'image' };
  }

  // Video magic byte validation (ISO BMFF ftyp/moov/wide/mdat for MP4/MOV; EBML 0x1A45DFA3 for WebM)
  const isWebm =
    buf.length >= 4 &&
    buf[0] === 0x1a &&
    buf[1] === 0x45 &&
    buf[2] === 0xdf &&
    buf[3] === 0xa3;
  const boxTag = buf.length >= 8 ? buf.subarray(4, 8).toString('ascii') : '';
  const isIsoBaseMedia =
    boxTag === 'ftyp' || boxTag === 'moov' || boxTag === 'mdat' || boxTag === 'wide' || boxTag === 'free';

  if (mimeLower === 'video/webm' && !isWebm) {
    return { ok: false, error: 'File content does not match WebM signature bytes.' };
  }
  if ((mimeLower === 'video/mp4' || mimeLower === 'video/quicktime') && !isIsoBaseMedia) {
    return { ok: false, error: 'File content does not match MP4/MOV container signature bytes.' };
  }

  return { ok: true, safeExtension: ext, mediaType: 'video' };
}

export const validateAdminImageUploadPayload = validateAdminMediaUploadPayload;

// --- Server-side Order Pricing & Ownership Verification ---
type FsVal = {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  timestampValue?: string;
  arrayValue?: { values?: FsVal[] };
  mapValue?: { fields?: Record<string, FsVal> };
};

function unwrapFsValue(v: FsVal): unknown {
  if (v.stringValue !== undefined) return v.stringValue;
  if (v.integerValue !== undefined) return Number(v.integerValue);
  if (v.doubleValue !== undefined) return Number(v.doubleValue);
  if (v.booleanValue !== undefined) return v.booleanValue;
  if (v.timestampValue !== undefined) return v.timestampValue;
  if (v.arrayValue !== undefined) {
    const vals = Array.isArray(v.arrayValue.values) ? v.arrayValue.values : [];
    return vals.map((entry) => unwrapFsValue(entry));
  }
  if (v.mapValue !== undefined) {
    return unwrapFsFields(v.mapValue.fields);
  }
  return undefined;
}

function unwrapFsFields(fields?: Record<string, FsVal>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    const unwrapped = unwrapFsValue(v);
    if (unwrapped !== undefined) {
      out[k] = unwrapped;
    }
  }
  return out;
}

export async function runFirestoreQuery(params: {
  projectId: string;
  databaseId: string;
  collectionId: string;
  parentRelativePath?: string;
  limit?: number;
  bearerToken?: string;
  fieldFilter?: { fieldPath: string; value: string };
}): Promise<{ ok: boolean; status: number; docs: Array<Record<string, unknown>> }> {
  const {
    projectId,
    databaseId,
    collectionId,
    parentRelativePath,
    limit = 300,
    bearerToken,
    fieldFilter,
  } = params;
  const baseDocRoot = `projects/${projectId}/databases/${databaseId}/documents`;
  const targetParent = parentRelativePath
    ? `${baseDocRoot}/${parentRelativePath.replace(/^\/+|\/+$/g, '')}`
    : baseDocRoot;
  const runQueryUrl = `https://firestore.googleapis.com/v1/${targetParent}:runQuery`;

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (bearerToken) {
    headers.Authorization = `Bearer ${bearerToken}`;
  }

  try {
    const res = await fetchWithServerTimeout(
      runQueryUrl,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId }],
            ...(fieldFilter
              ? {
                  where: {
                    fieldFilter: {
                      field: { fieldPath: fieldFilter.fieldPath },
                      op: 'EQUAL',
                      value: { stringValue: fieldFilter.value },
                    },
                  },
                }
              : {}),
            limit,
          },
        }),
      },
      5500
    );

    if (!res.ok) {
      return { ok: false, status: res.status, docs: [] };
    }

    const rows = (await res.json()) as Array<{ document?: { fields?: Record<string, FsVal> } }>;
    const docs = (Array.isArray(rows) ? rows : [])
      .filter((r) => Boolean(r.document?.fields))
      .map((r) => unwrapFsFields(r.document?.fields));
    return { ok: true, status: res.status, docs };
  } catch {
    return { ok: false, status: 504, docs: [] };
  }
}

export async function checkRestaurantOpenFromFirestore(params: {
  projectId: string | undefined;
  databaseId: string;
  bearerToken?: string;
}): Promise<
  | { ok: true; open: true }
  | { ok: false; closed: boolean; status: number; error: string }
> {
  const { projectId, databaseId, bearerToken } = params;
  if (!projectId) {
    return {
      ok: false,
      closed: false,
      status: 500,
      error: 'Firebase project configuration missing.',
    };
  }

  const baseFs = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents`;
  const headers: Record<string, string> = {};
  if (bearerToken) {
    headers.Authorization = `Bearer ${bearerToken}`;
  }

  let settingsRes: Response;
  try {
    settingsRes = await fetchWithServerTimeout(
      `${baseFs}/restaurant_settings/config`,
      {
        headers,
        cache: 'no-store',
      },
      4500
    );
  } catch {
    return {
      ok: false,
      closed: false,
      status: 503,
      error: 'Unable to verify restaurant availability right now. Please try again shortly.',
    };
  }

  if (settingsRes.status === 404) {
    return { ok: true, open: true };
  }

  if (!settingsRes.ok) {
    return {
      ok: false,
      closed: false,
      status: 503,
      error: 'Unable to verify restaurant availability right now. Please try again shortly.',
    };
  }

  try {
    const sJson = (await settingsRes.json()) as { fields?: Record<string, FsVal> };
    const s = unwrapFsFields(sJson.fields);
    if (s.isAcceptingOrders === false) {
      return {
        ok: false,
        closed: true,
        status: 409,
        error: 'ZAIKORA KITCHENS is currently CLOSED and not accepting new orders.',
      };
    }
    return { ok: true, open: true };
  } catch {
    return {
      ok: false,
      closed: false,
      status: 503,
      error: 'Unable to verify restaurant availability right now. Please try again shortly.',
    };
  }
}

export async function loadDeliveryCoverageFromFirestore(params: {
  projectId: string | undefined;
  databaseId: string;
  bearerToken?: string;
}): Promise<{
  ok: boolean;
  locations: DeliveryLocationRecord[];
  settings: DeliverySettingsRecord;
}> {
  const { projectId, databaseId, bearerToken } = params;
  if (!projectId) {
    return {
      ok: false,
      locations: [],
      settings: normalizeDeliverySettings(null),
    };
  }

  const baseFs = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents`;
  const headers: Record<string, string> = {};
  if (bearerToken) {
    headers.Authorization = `Bearer ${bearerToken}`;
  }

  try {
    const [locQuery, deliverySettingsRes] = await Promise.all([
      runFirestoreQuery({
        projectId,
        databaseId,
        collectionId: 'delivery_locations',
        limit: 200,
        bearerToken,
      }),
      fetchWithServerTimeout(`${baseFs}/delivery_settings/config`, { headers, cache: 'no-store' }, 4500),
    ]);

    const locations = locQuery.ok
      ? locQuery.docs
          .map((d, idx) => normalizeDeliveryLocation(d, idx + 1))
          .filter((d): d is DeliveryLocationRecord => d !== null)
          .sort((a, b) => a.displayOrder - b.displayOrder)
      : [];

    let deliverySettings = normalizeDeliverySettings(null);
    if (deliverySettingsRes.ok) {
      const sJson = (await deliverySettingsRes.json()) as { fields?: Record<string, FsVal> };
      deliverySettings = normalizeDeliverySettings(unwrapFsFields(sJson.fields));
    }

    return { ok: true, locations, settings: deliverySettings };
  } catch {
    return {
      ok: false,
      locations: [],
      settings: normalizeDeliverySettings(null),
    };
  }
}

export interface TrustedOrderPricingBreakdown {
  displayedSubtotal: number;
  autoDiscountTotal: number;
  effectiveSubtotal: number;
  couponCode: string;
  couponDiscount: number;
  festiveOfferId?: string;
  festiveOfferName?: string;
  festiveDiscountPercent: number;
  festiveDiscountAmount: number;
  freeChargesUnlocked: boolean;
  deliveryCharge: number;
  handlingCharge: number;
  additionalChargesTotal: number;
  appliedCharges: ReturnType<typeof computeCheckoutChargesSummary>['appliedCharges'];
  finalAmount: number;
  totalItemCount: number;
  safePrepMinutes: number;
  prepCalculationMethod: PrepCalculationMethod;
  itemsPreview: string;
  hasPreOrderItems: boolean;
  preOrderDatesSummary: string;
  deliveryEvaluation?: DeliverySelectionEvaluation;
  normalizedItems: Array<{
    productId: string;
    productType: 'food' | 'cake';
    name: string;
    quantityLabel: string;
    selectedFlavour?: string;
    selectedWeightLabel?: string;
    selectedWeightGrams?: number;
    scheduledDeliveryDate?: string;
    prepTimeMinutes: number;
    quantity: number;
    originalPrice: number;
    displayedPrice: number;
    autoDiscountPerUnit: number;
    lineTotal: number;
  }>;
}

function parseWeightOptionsList(raw: unknown): CakeWeightOption[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const parsed: CakeWeightOption[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 40) : '';
    const grams = typeof obj.grams === 'number' ? Math.round(obj.grams) : 0;
    const multiplier = typeof obj.multiplier === 'number' ? Number(obj.multiplier) : 0;
    if (label && grams >= 50 && grams <= 20000 && Number.isFinite(multiplier) && multiplier > 0) {
      parsed.push({ label, grams, multiplier });
    }
  }
  return parsed.length > 0 ? parsed : undefined;
}

export async function computeTrustedOrderPricingFromFirestore(params: {
  req: express.Request;
  bearerToken: string;
  customerUid: string;
  items: Array<{
    productId: string;
    productType: string;
    quantity: number;
    selectedFlavour?: string;
    quantityLabel?: string;
    selectedWeightLabel?: string;
    selectedWeightGrams?: number;
    scheduledDeliveryDate?: string;
    originalPrice?: number;
  }>;
  fulfillmentType: 'delivery' | 'collection';
  deliveryLocationId?: string;
  deliveryCommunity?: OrderDeliveryCommunity;
  deliveryMode?: DeliveryMode;
  blockOrTower?: string;
  skipDeliveryLocationCheck?: boolean;
  couponCode?: string;
  projectId: string | undefined;
  databaseId: string;
  couponAlreadyIncremented?: boolean;
  orderIdForLogs?: string;
}): Promise<
  | { ok: true; pricing: TrustedOrderPricingBreakdown }
  | { ok: false; status: number; restaurantClosed?: boolean; stockConflict?: boolean; error: string }
> {
  const {
    req,
    bearerToken,
    customerUid,
    items,
    fulfillmentType,
    deliveryLocationId,
    deliveryCommunity,
    deliveryMode,
    blockOrTower,
    skipDeliveryLocationCheck = false,
    couponCode: rawCouponCode,
    projectId,
    databaseId,
    couponAlreadyIncremented = false,
    orderIdForLogs = 'new_order',
  } = params;

  if (!projectId) {
    return { ok: false, status: 500, error: 'Firebase project configuration missing.' };
  }
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, status: 400, error: 'Order contains no items.' };
  }

  const baseFs = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents`;
  const authHeaders = { Authorization: `Bearer ${bearerToken}` };

  let settingsRes: Response;
  let chargesQuery: Awaited<ReturnType<typeof runFirestoreQuery>>;
  let foodQuery: Awaited<ReturnType<typeof runFirestoreQuery>>;
  let cakeQuery: Awaited<ReturnType<typeof runFirestoreQuery>>;
  let deliveryCoverage: Awaited<ReturnType<typeof loadDeliveryCoverageFromFirestore>>;
  let autoOfferRes: Response | null = null;

  try {
    const [sRes, cQuery, fQuery, ckQuery, dlCov, aoRes] = await Promise.all([
      fetchWithServerTimeout(`${baseFs}/restaurant_settings/config`, { cache: 'no-store' }, 5000),
      runFirestoreQuery({ projectId, databaseId, collectionId: 'checkout_charges', limit: 100 }),
      runFirestoreQuery({ projectId, databaseId, collectionId: 'food_menu', limit: 300 }),
      runFirestoreQuery({ projectId, databaseId, collectionId: 'cake_menu', limit: 300 }),
      loadDeliveryCoverageFromFirestore({ projectId, databaseId, bearerToken }),
      fetchWithServerTimeout(`${baseFs}/automatic_offers/festive_savings`, { cache: 'no-store' }, 4500).catch(
        () => null
      ),
    ]);
    settingsRes = sRes;
    chargesQuery = cQuery;
    foodQuery = fQuery;
    cakeQuery = ckQuery;
    deliveryCoverage = dlCov;
    autoOfferRes = aoRes;
  } catch {
    return {
      ok: false,
      status: 503,
      error: 'Unable to reach pricing database right now. Please try again shortly.',
    };
  }

  let automaticOffer = DEFAULT_AUTOMATIC_OFFER;
  if (autoOfferRes && autoOfferRes.ok) {
    try {
      const oJson = (await autoOfferRes.json()) as { fields?: Record<string, FsVal> };
      automaticOffer = normalizeAutomaticOffer(unwrapFsFields(oJson.fields));
    } catch {
      automaticOffer = DEFAULT_AUTOMATIC_OFFER;
    }
  }

  if (!chargesQuery.ok) {
    return { ok: false, status: 502, error: 'Unable to verify checkout charges from Firestore.' };
  }

  let deliveryFeeSetting = DEFAULT_DELIVERY_CHARGE;
  let handlingFeeSetting = DEFAULT_HANDLING_CHARGE;
  let checkoutChargesConfigured = false;
  let feldsparFreeDeliveryEnabled = true;
  let defaultPrepMinutes = 30;
  let prepCalculationMethod: PrepCalculationMethod = 'max';
  let prepBufferMinutes = 10;
  let autoDiscountUnitSetting = AUTO_DISCOUNT_PER_ITEM;
  let deletedFoodIds: string[] = [];
  let deletedCakeIds: string[] = [];

  if (settingsRes.ok) {
    const sJson = (await settingsRes.json()) as { fields?: Record<string, FsVal> };
    const s = unwrapFsFields(sJson.fields);
    if (s.isAcceptingOrders === false) {
      return {
        ok: false,
        restaurantClosed: true,
        status: 409,
        error: 'ZAIKORA KITCHENS is currently CLOSED and not accepting new orders.',
      };
    }
    if (typeof s.deliveryCharge === 'number' && s.deliveryCharge >= 0) {
      deliveryFeeSetting = Math.round(s.deliveryCharge);
    }
    if (typeof s.handlingCharge === 'number' && s.handlingCharge >= 0) {
      handlingFeeSetting = Math.round(s.handlingCharge);
    }
    if (typeof s.defaultPrepMinutes === 'number' && s.defaultPrepMinutes >= 1) {
      defaultPrepMinutes = Math.min(1440, Math.max(1, Math.round(s.defaultPrepMinutes)));
    }
    if (typeof s.prepCalculationMethod === 'string') {
      prepCalculationMethod = normalizePrepCalculationMethod(s.prepCalculationMethod);
    }
    if (typeof s.prepBufferMinutes === 'number' && s.prepBufferMinutes >= 0) {
      prepBufferMinutes = Math.min(240, Math.max(0, Math.round(s.prepBufferMinutes)));
    }
    if (typeof s.autoDiscountPerItem === 'number' && s.autoDiscountPerItem >= 0) {
      autoDiscountUnitSetting = Math.min(100, Math.max(0, Math.round(s.autoDiscountPerItem)));
    }
    if (s.checkoutChargesConfigured === true) {
      checkoutChargesConfigured = true;
    }
    if (typeof s.feldsparFreeDeliveryEnabled === 'boolean') {
      feldsparFreeDeliveryEnabled = s.feldsparFreeDeliveryEnabled;
    }
    if (Array.isArray(s.deletedFoodIds)) {
      deletedFoodIds = s.deletedFoodIds.filter((x): x is string => typeof x === 'string' && x.length > 0);
    }
    if (Array.isArray(s.deletedCakeIds)) {
      deletedCakeIds = s.deletedCakeIds.filter((x): x is string => typeof x === 'string' && x.length > 0);
    }
  } else if (settingsRes.status !== 404) {
    return {
      ok: false,
      status: 503,
      error: 'Unable to verify restaurant availability right now.',
    };
  }

  const checkoutCharges: CheckoutChargeRecord[] = chargesQuery.docs
    .map((d, idx) => normalizeCheckoutCharge(d as Partial<CheckoutChargeRecord>, idx + 1))
    .filter((c): c is CheckoutChargeRecord => c !== null)
    .sort((a, b) => a.displayOrder - b.displayOrder);

  type CatalogInventoryMeta = {
    price: number;
    name: string;
    quantityLabel: string;
    eligibleForAutoDiscount: boolean;
    available: boolean;
    orderableOnline: boolean;
    stockMode: 'unlimited' | 'limited';
    stockQuantity: number;
    stockUnit: string;
    soldOut: boolean;
    prepTimeMinutes?: number;
    weightOptions?: CakeWeightOption[];
    portionOptions?: ReturnType<typeof getFoodPortionOptions>;
    isPreOrderOnly?: boolean;
    minAdvanceDays?: number;
  };

  const foodPriceMap = new Map<string, CatalogInventoryMeta>();
  for (const f of INITIAL_FOOD_MENU) {
    const norm = normalizeInventoryFields(f);
    const isPendingPrice = Boolean(f.pricePending) && !(f.originalPrice > 0);
    foodPriceMap.set(f.id, {
      price: f.originalPrice,
      name: f.name,
      quantityLabel: f.quantityLabel,
      eligibleForAutoDiscount: true,
      available: isPendingPrice ? false : norm.available,
      orderableOnline: !isPendingPrice && f.originalPrice > 0,
      stockMode: norm.stockMode,
      stockQuantity: norm.stockQuantity,
      stockUnit: norm.stockUnit,
      soldOut: norm.soldOut,
      prepTimeMinutes: f.prepTimeMinutes,
      portionOptions: getFoodPortionOptions(f.id),
      isPreOrderOnly: Boolean(f.isPreOrderOnly),
      minAdvanceDays: f.minAdvanceDays,
    });
  }
  if (foodQuery.ok) {
    for (const f of foodQuery.docs) {
      if (typeof f.id === 'string' && typeof f.originalPrice === 'number') {
        if (
          isDiscontinuedFoodItem({
            id: f.id,
            name: typeof f.name === 'string' ? f.name : undefined,
            category: typeof f.category === 'string' ? f.category : undefined,
            categories: Array.isArray(f.categories) ? (f.categories as string[]) : undefined,
          })
        ) {
          continue;
        }
        const base = foodPriceMap.get(f.id);
        const norm = normalizeInventoryFields({
          category: typeof f.category === 'string' ? f.category : undefined,
          available: typeof f.available === 'boolean' ? f.available : base?.available,
          stockMode: f.stockMode as 'unlimited' | 'limited' | undefined,
          stockQuantity: typeof f.stockQuantity === 'number' ? f.stockQuantity : undefined,
          stockUnit: typeof f.stockUnit === 'string' ? f.stockUnit : undefined,
          lowStockThreshold: typeof f.lowStockThreshold === 'number' ? f.lowStockThreshold : undefined,
          soldOut: typeof f.soldOut === 'boolean' ? f.soldOut : undefined,
        });
        const resolvedPrice = Math.round(f.originalPrice);
        foodPriceMap.set(f.id, {
          price: resolvedPrice,
          name: typeof f.name === 'string' && f.name ? f.name : base?.name || f.id,
          quantityLabel:
            typeof f.quantityLabel === 'string' && f.quantityLabel
              ? f.quantityLabel
              : base?.quantityLabel || '1 serving',
          eligibleForAutoDiscount: true,
          available: resolvedPrice > 0 ? norm.available : false,
          orderableOnline: resolvedPrice > 0,
          stockMode: norm.stockMode,
          stockQuantity: norm.stockQuantity,
          stockUnit: norm.stockUnit,
          soldOut: norm.soldOut,
          prepTimeMinutes:
            typeof f.prepTimeMinutes === 'number' && f.prepTimeMinutes >= 1
              ? Math.round(f.prepTimeMinutes)
              : base?.prepTimeMinutes,
          portionOptions: getFoodPortionOptions(f.id) || base?.portionOptions,
          isPreOrderOnly:
            typeof f.isPreOrderOnly === 'boolean' ? f.isPreOrderOnly : base?.isPreOrderOnly,
          minAdvanceDays:
            typeof f.minAdvanceDays === 'number' ? Math.round(f.minAdvanceDays) : base?.minAdvanceDays,
        });
      }
    }
  }

  for (const deletedId of deletedFoodIds) {
    foodPriceMap.delete(deletedId);
  }

  const cakePriceMap = new Map<string, CatalogInventoryMeta>();
  for (const c of INITIAL_CAKE_MENU) {
    const norm = normalizeInventoryFields(c, { isCake: true });
    cakePriceMap.set(c.id, {
      price: c.originalPrice,
      name: c.name,
      quantityLabel: c.quantityLabel,
      eligibleForAutoDiscount: c.eligibleForAutoDiscount,
      available: norm.available,
      orderableOnline: c.orderableOnline,
      stockMode: norm.stockMode,
      stockQuantity: norm.stockQuantity,
      stockUnit: norm.stockUnit,
      soldOut: norm.soldOut,
      prepTimeMinutes: c.prepTimeMinutes,
      weightOptions: c.weightOptions,
      isPreOrderOnly: Boolean(c.isPreOrderOnly),
      minAdvanceDays: c.minAdvanceDays,
    });
  }
  if (cakeQuery.ok) {
    for (const c of cakeQuery.docs) {
      if (typeof c.id === 'string' && typeof c.originalPrice === 'number') {
        if (
          isDiscontinuedCakeItem({
            id: c.id,
            name: typeof c.name === 'string' ? c.name : undefined,
            cakeType: typeof c.cakeType === 'string' ? c.cakeType : undefined,
          })
        ) {
          continue;
        }
        const base = cakePriceMap.get(c.id);
        const norm = normalizeInventoryFields(
          {
            available: typeof c.available === 'boolean' ? c.available : base?.available,
            stockMode: c.stockMode as 'unlimited' | 'limited' | undefined,
            stockQuantity: typeof c.stockQuantity === 'number' ? c.stockQuantity : undefined,
            stockUnit: typeof c.stockUnit === 'string' ? c.stockUnit : undefined,
            lowStockThreshold:
              typeof c.lowStockThreshold === 'number' ? c.lowStockThreshold : undefined,
            soldOut: typeof c.soldOut === 'boolean' ? c.soldOut : undefined,
          },
          { isCake: true }
        );
        const rawPrice = Math.round(c.originalPrice);
        const effectivePrice =
          c.id === 'bento-cake' && rawPrice === 130
            ? 250
            : c.id === 'chocolate-truffle-cake' && rawPrice === 800
            ? 1200
            : rawPrice;
        const parsedWeights = parseWeightOptionsList(c.weightOptions);
        const effectiveWeights =
          c.id === 'chocolate-truffle-cake' && base?.weightOptions
            ? base.weightOptions
            : parsedWeights || base?.weightOptions;
        cakePriceMap.set(c.id, {
          price: effectivePrice,
          name: typeof c.name === 'string' && c.name ? c.name : base?.name || c.id,
          quantityLabel:
            typeof c.quantityLabel === 'string' && c.quantityLabel
              ? c.quantityLabel
              : base?.quantityLabel || '',
          eligibleForAutoDiscount:
            typeof c.eligibleForAutoDiscount === 'boolean'
              ? c.eligibleForAutoDiscount
              : base?.eligibleForAutoDiscount ?? true,
          available: norm.available,
          orderableOnline: c.orderableOnline !== false,
          stockMode: norm.stockMode,
          stockQuantity: norm.stockQuantity,
          stockUnit: norm.stockUnit,
          soldOut: norm.soldOut,
          prepTimeMinutes:
            typeof c.prepTimeMinutes === 'number' && c.prepTimeMinutes >= 1
              ? Math.round(c.prepTimeMinutes)
              : base?.prepTimeMinutes,
          weightOptions: effectiveWeights,
          isPreOrderOnly:
            typeof c.isPreOrderOnly === 'boolean' ? c.isPreOrderOnly : base?.isPreOrderOnly,
          minAdvanceDays:
            typeof c.minAdvanceDays === 'number' ? Math.round(c.minAdvanceDays) : base?.minAdvanceDays,
        });
      }
    }
  }

  for (const deletedCakeId of deletedCakeIds) {
    cakePriceMap.delete(deletedCakeId);
  }

  let displayedSubtotal = 0;
  let autoDiscountTotal = 0;
  let effectiveSubtotal = 0;
  let totalItemCount = 0;
  const preOrderDatesSet = new Set<string>();
  const normalizedItems: TrustedOrderPricingBreakdown['normalizedItems'] = [];
  const requestedQtyByProduct = new Map<
    string,
    { catalog: CatalogInventoryMeta; qty: number }
  >();

  for (const item of items) {
    const productId = typeof item.productId === 'string' ? item.productId.trim() : '';
    const productType: 'food' | 'cake' = item.productType === 'cake' ? 'cake' : 'food';
    const qty = typeof item.quantity === 'number' ? Math.round(item.quantity) : 0;

    if (!productId || qty < 1 || qty > 100) {
      logSecurityEvent({
        req,
        category: 'payment',
        eventType: 'PAYMENT_INVALID_ORDER_ITEM_BLOCKED',
        severity: 'critical',
        endpoint: req.originalUrl,
        accountIdentifier: customerUid,
        actionTaken: `Blocked invalid order item in ${orderIdForLogs}`,
        result: 'Rejected (HTTP 400)',
        suspicious: true,
        notifyAdmin: true,
      });
      return { ok: false, status: 400, error: 'Order contains invalid item quantities.' };
    }

    const catalogItem =
      productType === 'food' ? foodPriceMap.get(productId) : cakePriceMap.get(productId);

    if (!catalogItem || !catalogItem.orderableOnline) {
      logSecurityEvent({
        req,
        category: 'payment',
        eventType: 'PAYMENT_UNKNOWN_CATALOG_ITEM_BLOCKED',
        severity: 'critical',
        endpoint: req.originalUrl,
        accountIdentifier: customerUid,
        actionTaken: `Blocked payment for unavailable or unknown item "${productId}" in order ${orderIdForLogs}`,
        result: 'Rejected (HTTP 400)',
        suspicious: true,
        notifyAdmin: true,
      });
      return { ok: false, status: 400, error: 'Order references an unavailable catalog item.' };
    }

    if (catalogItem.soldOut) {
      return {
        ok: false,
        stockConflict: true,
        status: 409,
        error: `"${catalogItem.name}" is currently sold out. Please remove it from your cart before paying.`,
      };
    }

    if (!catalogItem.available) {
      return {
        ok: false,
        stockConflict: true,
        status: 409,
        error: `"${catalogItem.name}" is currently unavailable. Please update your cart before paying.`,
      };
    }

    const aggKey = `${productType}:${productId}`;
    const prevAgg = requestedQtyByProduct.get(aggKey);
    requestedQtyByProduct.set(aggKey, {
      catalog: catalogItem,
      qty: (prevAgg?.qty || 0) + qty,
    });

    let officialUnitPrice = catalogItem.price;
    let resolvedQuantityLabel = catalogItem.quantityLabel;
    let resolvedWeightLabel: string | undefined;
    let resolvedWeightGrams: number | undefined;

    if (catalogItem.weightOptions && catalogItem.weightOptions.length > 0) {
      const reqGrams =
        typeof item.selectedWeightGrams === 'number' && Number.isFinite(item.selectedWeightGrams)
          ? Math.round(item.selectedWeightGrams)
          : 0;
      const reqLabel =
        typeof item.selectedWeightLabel === 'string'
          ? item.selectedWeightLabel.trim().toLowerCase()
          : '';
      const matchedWeight = catalogItem.weightOptions.find(
        (opt) =>
          (reqGrams > 0 && opt.grams === reqGrams) ||
          (reqLabel && opt.label.trim().toLowerCase() === reqLabel)
      );
      if (!matchedWeight) {
        return {
          ok: false,
          status: 400,
          error: `Please select a valid weight option for "${catalogItem.name}".`,
        };
      }
      officialUnitPrice = computeCakeWeightPrice(catalogItem.price, matchedWeight.multiplier);
      resolvedQuantityLabel = matchedWeight.label;
      resolvedWeightLabel = matchedWeight.label;
      resolvedWeightGrams = matchedWeight.grams;
    } else if (catalogItem.portionOptions && catalogItem.portionOptions.length > 0) {
      const reqPortionLabel = (
        (typeof item.selectedWeightLabel === 'string' && item.selectedWeightLabel) ||
        (typeof item.quantityLabel === 'string' && item.quantityLabel) ||
        ''
      )
        .trim()
        .toLowerCase();
      const matchedPortion = catalogItem.portionOptions.find(
        (opt) => opt.label.trim().toLowerCase() === reqPortionLabel
      );
      if (!matchedPortion) {
        return {
          ok: false,
          status: 400,
          error: `Please select a valid portion or combo option for "${catalogItem.name}".`,
        };
      }
      officialUnitPrice = matchedPortion.price;
      resolvedQuantityLabel = matchedPortion.label;
      resolvedWeightLabel = matchedPortion.label;
    }

    let resolvedDeliveryDate: string | undefined;
    if (catalogItem.isPreOrderOnly) {
      const dateCheck = validatePreOrderDeliveryDate(
        item.scheduledDeliveryDate,
        catalogItem.minAdvanceDays || 1
      );
      if (dateCheck.valid === false) {
        logSecurityEvent({
          req,
          category: 'payment',
          eventType: 'PRE_ORDER_INVALID_DATE_BLOCKED',
          severity: 'warning',
          endpoint: req.originalUrl,
          accountIdentifier: customerUid,
          actionTaken: `Blocked pre-order item "${productId}" with invalid delivery date "${String(item.scheduledDeliveryDate || '')}"`,
          result: 'Rejected (HTTP 400)',
          suspicious: false,
        });
        return {
          ok: false,
          status: 400,
          error: `${catalogItem.name}: ${dateCheck.reason}`,
        };
      }
      resolvedDeliveryDate = dateCheck.normalizedDate;
      preOrderDatesSet.add(resolvedDeliveryDate);
    }

    if (
      typeof item.originalPrice === 'number' &&
      Math.round(item.originalPrice) !== officialUnitPrice
    ) {
      logSecurityEvent({
        req,
        category: 'payment',
        eventType: 'PAYMENT_PRICE_MANIPULATION_BLOCKED',
        severity: 'critical',
        endpoint: req.originalUrl,
        accountIdentifier: customerUid,
        actionTaken: `Detected tampered item price for "${productId}" in order ${orderIdForLogs}`,
        result: 'Blocked (HTTP 400)',
        suspicious: true,
        notifyAdmin: true,
        details: `Order item originalPrice=${item.originalPrice}, catalog price=${officialUnitPrice}`,
      });
      return {
        ok: false,
        status: 400,
        error: 'Price mismatch detected against official menu pricing.',
      };
    }

    const autoUnit = catalogItem.eligibleForAutoDiscount ? autoDiscountUnitSetting : 0;
    const displayedUnit = officialUnitPrice + autoUnit;
    const lineTotal = officialUnitPrice * qty;

    displayedSubtotal += displayedUnit * qty;
    autoDiscountTotal += autoUnit * qty;
    effectiveSubtotal += lineTotal;
    totalItemCount += qty;

    const resolvedPrepMinutes = sanitizePrepMinutes(catalogItem.prepTimeMinutes, defaultPrepMinutes);

    normalizedItems.push({
      productId: productId.slice(0, 128),
      productType,
      name: catalogItem.name.slice(0, 120),
      quantityLabel: resolvedQuantityLabel.slice(0, 60),
      selectedFlavour:
        typeof item.selectedFlavour === 'string' && item.selectedFlavour.trim()
          ? item.selectedFlavour.trim().slice(0, 40)
          : undefined,
      selectedWeightLabel: resolvedWeightLabel,
      selectedWeightGrams: resolvedWeightGrams,
      scheduledDeliveryDate: resolvedDeliveryDate,
      prepTimeMinutes: resolvedPrepMinutes,
      quantity: qty,
      originalPrice: officialUnitPrice,
      displayedPrice: displayedUnit,
      autoDiscountPerUnit: autoUnit,
      lineTotal,
    });
  }

  for (const { catalog, qty } of requestedQtyByProduct.values()) {
    if (catalog.soldOut) {
      return {
        ok: false,
        stockConflict: true,
        status: 409,
        error: `"${catalog.name}" is currently sold out. Please remove it from your cart.`,
      };
    }
    if (catalog.stockMode === 'limited') {
      if (catalog.stockQuantity <= 0) {
        return {
          ok: false,
          stockConflict: true,
          status: 409,
          error: `"${catalog.name}" is currently sold out. Please remove it from your cart.`,
        };
      }
      if (qty > catalog.stockQuantity) {
        return {
          ok: false,
          stockConflict: true,
          status: 409,
          error: `Only ${catalog.stockQuantity} ${catalog.stockUnit.toLowerCase()} remaining for "${catalog.name}". Please adjust your cart.`,
        };
      }
    }
  }

  let verifiedCouponDiscount = 0;
  let verifiedCouponCode = '';
  const cleanCouponCode =
    typeof rawCouponCode === 'string' ? rawCouponCode.trim().toUpperCase() : '';
  if (cleanCouponCode) {
    let couponRes: Response;
    try {
      couponRes = await fetchWithServerTimeout(
        `${baseFs}/coupons/${encodeURIComponent(cleanCouponCode)}`,
        { headers: authHeaders },
        4500
      );
    } catch {
      return { ok: false, status: 503, error: 'Unable to verify coupon right now. Please try again.' };
    }
    if (!couponRes.ok) {
      logSecurityEvent({
        req,
        category: 'payment',
        eventType: 'PAYMENT_INVALID_COUPON_BLOCKED',
        severity: 'critical',
        endpoint: req.originalUrl,
        accountIdentifier: customerUid,
        actionTaken: `Blocked payment using invalid coupon "${cleanCouponCode}" in order ${orderIdForLogs}`,
        result: 'Rejected (HTTP 400)',
        suspicious: true,
        notifyAdmin: true,
      });
      return { ok: false, status: 400, error: 'Applied coupon could not be verified.' };
    }

    const couponJson = (await couponRes.json()) as { fields?: Record<string, FsVal> };
    const coupon = unwrapFsFields(couponJson.fields);
    const active = coupon.active === true;
    const minOrder = typeof coupon.minOrderAmount === 'number' ? coupon.minOrderAmount : 0;
    const discountValue = typeof coupon.discountValue === 'number' ? coupon.discountValue : 0;
    const discountType = coupon.discountType === 'percentage' ? 'percentage' : 'fixed';
    const usageLimit = typeof coupon.usageLimit === 'number' ? coupon.usageLimit : 0;
    const usedCount = typeof coupon.usedCount === 'number' ? coupon.usedCount : 0;
    const validFromMs =
      typeof coupon.validFrom === 'string' ? Date.parse(coupon.validFrom) : Number.NaN;
    const validUntilMs =
      typeof coupon.validUntil === 'string' ? Date.parse(coupon.validUntil) : Number.NaN;
    const nowMs = Date.now();

    const usageValid =
      usageLimit === 0 ||
      (couponAlreadyIncremented ? usedCount <= usageLimit : usedCount < usageLimit);

    const couponValid =
      active &&
      discountValue > 0 &&
      (discountType !== 'percentage' || discountValue <= 100) &&
      effectiveSubtotal >= minOrder &&
      (!Number.isFinite(validFromMs) || nowMs >= validFromMs) &&
      (!Number.isFinite(validUntilMs) || nowMs <= validUntilMs) &&
      usageValid;

    if (!couponValid) {
      logSecurityEvent({
        req,
        category: 'payment',
        eventType: 'PAYMENT_COUPON_MANIPULATION_BLOCKED',
        severity: 'critical',
        endpoint: req.originalUrl,
        accountIdentifier: customerUid,
        actionTaken: `Blocked ineligible coupon "${cleanCouponCode}" on order ${orderIdForLogs}`,
        result: 'Rejected (HTTP 400)',
        suspicious: true,
        notifyAdmin: true,
      });
      return { ok: false, status: 400, error: 'Applied coupon is expired or ineligible.' };
    }

    if (discountType === 'percentage') {
      verifiedCouponDiscount = Math.round(
        (effectiveSubtotal * Math.min(100, Math.max(0, discountValue))) / 100
      );
    } else {
      verifiedCouponDiscount = Math.round(discountValue);
    }
    verifiedCouponDiscount = Math.max(0, Math.min(verifiedCouponDiscount, effectiveSubtotal));
    if (verifiedCouponDiscount > 0) {
      verifiedCouponCode = cleanCouponCode;
    }
  }

  let deliveryEvaluation: DeliverySelectionEvaluation | undefined;
  if (!skipDeliveryLocationCheck) {
    deliveryEvaluation = evaluateDeliverySelection({
      fulfillmentType,
      requestedLocationId: deliveryLocationId,
      legacyCommunity:
        deliveryCommunity === 'brigade_eldorado' || deliveryCommunity === 'outside_eldorado'
          ? deliveryCommunity
          : undefined,
      requestedMode: deliveryMode,
      effectiveSubtotal,
      locations: deliveryCoverage.locations,
      deliverySettings: deliveryCoverage.settings,
      blockOrTower,
      feldsparFreeDeliveryEnabled,
    });
    if (!deliveryEvaluation.eligible) {
      logSecurityEvent({
        req,
        category: 'payment',
        eventType: 'DELIVERY_LOCATION_REJECTED',
        severity: 'info',
        endpoint: req.originalUrl,
        accountIdentifier: customerUid,
        actionTaken: `Blocked checkout for delivery selection "${deliveryLocationId || deliveryCommunity || fulfillmentType}" in ${orderIdForLogs}`,
        result: deliveryEvaluation.reason || 'Delivery location ineligible',
        suspicious: false,
      });
      return {
        ok: false,
        status: 400,
        error:
          deliveryEvaluation.reason ||
          'Selected delivery location or delivery mode is currently unavailable.',
      };
    }
  }

  const offerEval = evaluateAutomaticOffer(effectiveSubtotal, automaticOffer);
  const festiveDiscountAmount = offerEval.isActive ? offerEval.discountAmount : 0;
  const festiveDiscountPercent = offerEval.isActive ? offerEval.discountPercent : 0;
  const freeChargesUnlocked = offerEval.freeChargesUnlocked;

  if (festiveDiscountAmount > 0 && !offerEval.allowCouponStacking && verifiedCouponDiscount > 0) {
    verifiedCouponDiscount = 0;
    verifiedCouponCode = '';
  }

  const chargesSummary = computeCheckoutChargesSummary({
    effectiveSubtotal,
    couponDiscount: verifiedCouponDiscount + festiveDiscountAmount,
    fulfillmentType,
    checkoutCharges,
    settings: {
      deliveryCharge: deliveryFeeSetting,
      handlingCharge: handlingFeeSetting,
      checkoutChargesConfigured,
      feldsparFreeDeliveryEnabled,
    },
    chargesConfigured: checkoutChargesConfigured,
    locationDeliveryFee:
      fulfillmentType === 'collection'
        ? 0
        : deliveryEvaluation
          ? deliveryEvaluation.deliveryCharge
          : undefined,
    freeChargesUnlocked,
  });

  const rawPayable =
    effectiveSubtotal - verifiedCouponDiscount - festiveDiscountAmount + chargesSummary.chargesTotal;
  if (rawPayable < 1) {
    return {
      ok: false,
      status: 400,
      error: 'Minimum payable amount for Razorpay is ₹1 (100 paise).',
    };
  }
  const computedFinalAmount = Math.round(rawPayable);
  const hasPreOrderItems = preOrderDatesSet.size > 0;
  const preOrderDatesSummary = Array.from(preOrderDatesSet)
    .sort()
    .map((d) => formatDeliveryDateDisplay(d))
    .join(', ')
    .slice(0, 160);
  const itemsPreview = normalizedItems
    .map(
      (c) =>
        `${c.quantity}x ${c.name}${c.selectedWeightLabel ? ` [${c.selectedWeightLabel}]` : ''}${c.selectedFlavour ? ` (${c.selectedFlavour})` : ''}${c.scheduledDeliveryDate ? ` [For ${formatDeliveryDateDisplay(c.scheduledDeliveryDate)}]` : ''}`
    )
    .join(', ')
    .slice(0, 295);

  const prepCalc = calculateCartPrepTime(normalizedItems, {
    method: prepCalculationMethod,
    bufferMinutes: prepBufferMinutes,
    fallbackMinutes: defaultPrepMinutes,
  });

  return {
    ok: true,
    pricing: {
      displayedSubtotal,
      autoDiscountTotal,
      effectiveSubtotal,
      couponCode: verifiedCouponCode,
      couponDiscount: verifiedCouponDiscount,
      ...(offerEval.isActive && festiveDiscountAmount > 0
        ? {
            festiveOfferId: offerEval.offerId,
            festiveOfferName: offerEval.offerName,
          }
        : {}),
      festiveDiscountPercent,
      festiveDiscountAmount,
      freeChargesUnlocked,
      deliveryCharge: chargesSummary.deliveryCharge,
      handlingCharge: chargesSummary.handlingCharge,
      additionalChargesTotal: chargesSummary.additionalChargesTotal,
      appliedCharges: chargesSummary.appliedCharges,
      finalAmount: computedFinalAmount,
      totalItemCount,
      safePrepMinutes: prepCalc.estimatedMinutes,
      prepCalculationMethod: prepCalc.method,
      itemsPreview,
      hasPreOrderItems,
      preOrderDatesSummary,
      deliveryEvaluation,
      normalizedItems,
    },
  };
}

export async function verifyAndComputeOrderAmountFromFirestore(params: {
  req: express.Request;
  bearerToken: string;
  customerUid: string;
  orderId: string;
  clientAmountInRupees: unknown;
  projectId: string | undefined;
  databaseId: string;
}): Promise<
  | { ok: true; verifiedAmountRupees: number; existingOrder: Record<string, unknown> }
  | { ok: false; status: number; restaurantClosed?: boolean; stockConflict?: boolean; error: string }
> {
  const { req, bearerToken, customerUid, orderId, clientAmountInRupees, projectId, databaseId } =
    params;

  if (!projectId) {
    return { ok: false, status: 500, error: 'Firebase project configuration missing.' };
  }

  const baseFs = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents`;
  const authHeaders = { Authorization: `Bearer ${bearerToken}` };

  // 1. Fetch order document
  let orderRes: Response;
  try {
    orderRes = await fetchWithServerTimeout(
      `${baseFs}/orders/${encodeURIComponent(orderId)}`,
      { headers: authHeaders },
      5000
    );
  } catch {
    return { ok: false, status: 502, error: 'Unable to verify order in Firestore.' };
  }

  if (orderRes.status === 403) {
    logSecurityEvent({
      req,
      category: 'payment',
      eventType: 'CROSS_USER_PAYMENT_ACCESS_BLOCKED',
      severity: 'critical',
      endpoint: req.originalUrl,
      accountIdentifier: customerUid,
      actionTaken: `Blocked attempt to initiate payment for another user's order (${orderId})`,
      result: 'Rejected (HTTP 403)',
      suspicious: true,
      notifyAdmin: true,
    });
    return { ok: false, status: 403, error: 'You are not authorized to pay for this order.' };
  }

  if (orderRes.status === 404) {
    logSecurityEvent({
      req,
      category: 'payment',
      eventType: 'PAYMENT_FOR_MISSING_ORDER_BLOCKED',
      severity: 'warning',
      endpoint: req.originalUrl,
      accountIdentifier: customerUid,
      actionTaken: `Rejected payment creation for nonexistent order (${orderId})`,
      result: 'Rejected (HTTP 404)',
      suspicious: true,
    });
    return { ok: false, status: 404, error: 'Order was not found.' };
  }

  if (!orderRes.ok) {
    return { ok: false, status: 502, error: 'Unable to load order record for verification.' };
  }

  const orderDoc = (await orderRes.json()) as { fields?: Record<string, FsVal> };
  const order = unwrapFsFields(orderDoc.fields);

  if (order.customerId !== customerUid) {
    logSecurityEvent({
      req,
      category: 'payment',
      eventType: 'CROSS_USER_PAYMENT_ACCESS_BLOCKED',
      severity: 'critical',
      endpoint: req.originalUrl,
      accountIdentifier: customerUid,
      actionTaken: `Blocked cross-account payment request for order ${orderId}`,
      result: 'Rejected (HTTP 403)',
      suspicious: true,
      notifyAdmin: true,
    });
    return { ok: false, status: 403, error: 'Access denied for this order.' };
  }

  if (
    order.paymentStatus === 'successful' ||
    order.paymentStatus === 'verified' ||
    order.paymentStatus === 'refund_processing' ||
    order.paymentStatus === 'refunded'
  ) {
    logSecurityEvent({
      req,
      category: 'payment',
      eventType: 'DUPLICATE_PAYMENT_INITIATION_BLOCKED',
      severity: 'warning',
      endpoint: req.originalUrl,
      accountIdentifier: customerUid,
      actionTaken: `Blocked duplicate payment initiation for already-paid/refunded order ${orderId}`,
      result: 'Rejected (HTTP 409)',
      suspicious: true,
    });
    return { ok: false, status: 409, error: 'Payment has already been completed for this order.' };
  }

  if (
    order.status === 'REJECTED' ||
    order.status === 'Cancelled' ||
    order.status === 'CONFIRMED' ||
    order.adminAccepted === true ||
    order.adminRejected === true
  ) {
    return { ok: false, status: 409, error: 'This order is no longer eligible for payment.' };
  }

  const itemsQuery = await runFirestoreQuery({
    projectId,
    databaseId,
    collectionId: 'items',
    parentRelativePath: `orders/${orderId}`,
    limit: 100,
    bearerToken,
  });
  if (!itemsQuery.ok) {
    return { ok: false, status: 502, error: 'Unable to verify ordered items.' };
  }

  const mappedItems = itemsQuery.docs.map((item) => ({
    productId: typeof item.productId === 'string' ? item.productId : '',
    productType: item.productType === 'cake' ? 'cake' : 'food',
    quantity: typeof item.quantity === 'number' ? Math.round(item.quantity) : 0,
    selectedFlavour: typeof item.selectedFlavour === 'string' ? item.selectedFlavour : undefined,
    quantityLabel: typeof item.quantityLabel === 'string' ? item.quantityLabel : undefined,
    selectedWeightLabel:
      typeof item.selectedWeightLabel === 'string' ? item.selectedWeightLabel : undefined,
    selectedWeightGrams:
      typeof item.selectedWeightGrams === 'number' ? Math.round(item.selectedWeightGrams) : undefined,
    scheduledDeliveryDate:
      typeof item.scheduledDeliveryDate === 'string' ? item.scheduledDeliveryDate : undefined,
    originalPrice: typeof item.originalPrice === 'number' ? item.originalPrice : undefined,
  }));

  const fulfillmentType = order.fulfillmentType === 'collection' ? 'collection' : 'delivery';
  const deliveryLocationId =
    typeof order.deliveryLocationId === 'string' && order.deliveryLocationId.trim()
      ? order.deliveryLocationId.trim()
      : undefined;
  const deliveryCommunity: OrderDeliveryCommunity | undefined =
    order.deliveryCommunity === 'brigade_eldorado' ||
    order.deliveryCommunity === 'outside_eldorado' ||
    order.deliveryCommunity === 'collection_gate'
      ? order.deliveryCommunity
      : undefined;
  const deliveryMode: DeliveryMode | undefined =
    order.deliveryMode === 'doorstep' ||
    order.deliveryMode === 'main_gate' ||
    order.deliveryMode === 'collection'
      ? order.deliveryMode
      : undefined;
  const couponCode =
    typeof order.couponCode === 'string' ? order.couponCode.trim().toUpperCase() : '';

  const pricingCheck = await computeTrustedOrderPricingFromFirestore({
    req,
    bearerToken,
    customerUid,
    items: mappedItems,
    fulfillmentType,
    deliveryLocationId,
    deliveryCommunity,
    deliveryMode,
    blockOrTower: typeof order.blockOrTower === 'string' ? order.blockOrTower : undefined,
    skipDeliveryLocationCheck: !deliveryLocationId,
    couponCode,
    projectId,
    databaseId,
    couponAlreadyIncremented: true,
    orderIdForLogs: orderId,
  });

  if (pricingCheck.ok === false) {
    return pricingCheck;
  }

  const computedFinalAmount = pricingCheck.pricing.finalAmount;
  const storedFinalAmount =
    typeof order.finalAmount === 'number' ? Math.round(order.finalAmount) : -1;
  const clientAmount =
    clientAmountInRupees === undefined ? computedFinalAmount : Number(clientAmountInRupees);

  if (
    storedFinalAmount !== computedFinalAmount ||
    !Number.isFinite(clientAmount) ||
    Math.round(clientAmount) !== computedFinalAmount
  ) {
    logSecurityEvent({
      req,
      category: 'payment',
      eventType: 'PAYMENT_PRICE_MANIPULATION_BLOCKED',
      severity: 'critical',
      endpoint: req.originalUrl,
      accountIdentifier: customerUid,
      actionTaken: `Blocked order amount mismatch on ${orderId}`,
      result: 'Rejected (HTTP 400)',
      suspicious: true,
      notifyAdmin: true,
      details: `Expected ₹${computedFinalAmount}, order doc ₹${storedFinalAmount}, client ₹${String(clientAmountInRupees)} (autoDiscountDefault=${AUTO_DISCOUNT_PER_ITEM})`,
    });
    return {
      ok: false,
      status: 400,
      error: 'Order amount verification failed against server menu pricing.',
    };
  }

  return { ok: true, verifiedAmountRupees: computedFinalAmount, existingOrder: order };
}

export async function precheckOrderItemsInventoryFromFirestore(params: {
  projectId: string | undefined;
  databaseId: string;
  items: Array<{
    productId: string;
    productType: string;
    quantity: number;
    quantityLabel?: string;
    selectedWeightLabel?: string;
    selectedWeightGrams?: number;
    scheduledDeliveryDate?: string;
  }>;
}): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const { projectId, databaseId, items } = params;
  if (!projectId) {
    return { ok: false, status: 500, error: 'Firebase project configuration missing.' };
  }

  const [foodQuery, cakeQuery] = await Promise.all([
    runFirestoreQuery({ projectId, databaseId, collectionId: 'food_menu', limit: 300 }),
    runFirestoreQuery({ projectId, databaseId, collectionId: 'cake_menu', limit: 300 }),
  ]);

  type PrecheckMeta = {
    name: string;
    available: boolean;
    orderableOnline: boolean;
    stockMode: 'unlimited' | 'limited';
    stockQuantity: number;
    stockUnit: string;
    soldOut: boolean;
    weightOptions?: CakeWeightOption[];
    portionOptions?: ReturnType<typeof getFoodPortionOptions>;
    isPreOrderOnly?: boolean;
    minAdvanceDays?: number;
  };

  const foodMap = new Map<string, PrecheckMeta>();
  for (const f of INITIAL_FOOD_MENU) {
    const norm = normalizeInventoryFields(f);
    const isPendingPrice = Boolean(f.pricePending) && !(f.originalPrice > 0);
    foodMap.set(f.id, {
      name: f.name,
      available: isPendingPrice ? false : norm.available,
      orderableOnline: !isPendingPrice && f.originalPrice > 0,
      stockMode: norm.stockMode,
      stockQuantity: norm.stockQuantity,
      stockUnit: norm.stockUnit,
      soldOut: norm.soldOut,
      portionOptions: getFoodPortionOptions(f.id),
      isPreOrderOnly: Boolean(f.isPreOrderOnly),
      minAdvanceDays: f.minAdvanceDays,
    });
  }
  if (foodQuery.ok) {
    for (const f of foodQuery.docs) {
      if (typeof f.id === 'string') {
        const base = foodMap.get(f.id);
        const norm = normalizeInventoryFields({
          category: typeof f.category === 'string' ? f.category : undefined,
          available: typeof f.available === 'boolean' ? f.available : base?.available,
          stockMode: f.stockMode as 'unlimited' | 'limited' | undefined,
          stockQuantity: typeof f.stockQuantity === 'number' ? f.stockQuantity : undefined,
          stockUnit: typeof f.stockUnit === 'string' ? f.stockUnit : undefined,
          lowStockThreshold:
            typeof f.lowStockThreshold === 'number' ? f.lowStockThreshold : undefined,
          soldOut: typeof f.soldOut === 'boolean' ? f.soldOut : undefined,
        });
        const firestorePrice =
          typeof f.originalPrice === 'number' ? Math.round(f.originalPrice) : undefined;
        const canOrderOnline =
          firestorePrice !== undefined
            ? firestorePrice > 0
            : base?.orderableOnline ?? true;
        foodMap.set(f.id, {
          name: typeof f.name === 'string' && f.name ? f.name : base?.name || f.id,
          available: canOrderOnline ? norm.available : false,
          orderableOnline: canOrderOnline,
          stockMode: norm.stockMode,
          stockQuantity: norm.stockQuantity,
          stockUnit: norm.stockUnit,
          soldOut: norm.soldOut,
          portionOptions: getFoodPortionOptions(f.id) || base?.portionOptions,
          isPreOrderOnly:
            typeof f.isPreOrderOnly === 'boolean' ? f.isPreOrderOnly : base?.isPreOrderOnly,
          minAdvanceDays:
            typeof f.minAdvanceDays === 'number' ? Math.round(f.minAdvanceDays) : base?.minAdvanceDays,
        });
      }
    }
  }

  const cakeMap = new Map<string, PrecheckMeta>();
  for (const c of INITIAL_CAKE_MENU) {
    const norm = normalizeInventoryFields(c, { isCake: true });
    cakeMap.set(c.id, {
      name: c.name,
      available: norm.available,
      orderableOnline: c.orderableOnline,
      stockMode: norm.stockMode,
      stockQuantity: norm.stockQuantity,
      stockUnit: norm.stockUnit,
      soldOut: norm.soldOut,
      weightOptions: c.weightOptions,
      isPreOrderOnly: Boolean(c.isPreOrderOnly),
      minAdvanceDays: c.minAdvanceDays,
    });
  }
  if (cakeQuery.ok) {
    for (const c of cakeQuery.docs) {
      if (typeof c.id === 'string') {
        if (
          isDiscontinuedCakeItem({
            id: c.id,
            name: typeof c.name === 'string' ? c.name : undefined,
            cakeType: typeof c.cakeType === 'string' ? c.cakeType : undefined,
          })
        ) {
          continue;
        }
        const base = cakeMap.get(c.id);
        const norm = normalizeInventoryFields(
          {
            available: typeof c.available === 'boolean' ? c.available : base?.available,
            stockMode: c.stockMode as 'unlimited' | 'limited' | undefined,
            stockQuantity: typeof c.stockQuantity === 'number' ? c.stockQuantity : undefined,
            stockUnit: typeof c.stockUnit === 'string' ? c.stockUnit : undefined,
            lowStockThreshold:
              typeof c.lowStockThreshold === 'number' ? c.lowStockThreshold : undefined,
            soldOut: typeof c.soldOut === 'boolean' ? c.soldOut : undefined,
          },
          { isCake: true }
        );
        cakeMap.set(c.id, {
          name: typeof c.name === 'string' && c.name ? c.name : base?.name || c.id,
          available: norm.available,
          orderableOnline: c.orderableOnline !== false,
          stockMode: norm.stockMode,
          stockQuantity: norm.stockQuantity,
          stockUnit: norm.stockUnit,
          soldOut: norm.soldOut,
          weightOptions:
            c.id === 'chocolate-truffle-cake' && base?.weightOptions
              ? base.weightOptions
              : parseWeightOptionsList(c.weightOptions) || base?.weightOptions,
          isPreOrderOnly:
            typeof c.isPreOrderOnly === 'boolean' ? c.isPreOrderOnly : base?.isPreOrderOnly,
          minAdvanceDays:
            typeof c.minAdvanceDays === 'number' ? Math.round(c.minAdvanceDays) : base?.minAdvanceDays,
        });
      }
    }
  }

  const agg = new Map<string, { meta: PrecheckMeta; qty: number }>();
  for (const item of items) {
    const productType = item.productType === 'cake' ? 'cake' : 'food';
    const meta = productType === 'cake' ? cakeMap.get(item.productId) : foodMap.get(item.productId);
    const qty = Math.round(Number(item.quantity) || 0);
    if (!meta || !meta.orderableOnline || qty < 1) {
      return { ok: false, status: 400, error: 'Order includes an unavailable or invalid item.' };
    }
    if (meta.soldOut) {
      return {
        ok: false,
        status: 409,
        error: `"${meta.name}" is currently sold out. Please remove it from your cart.`,
      };
    }
    if (!meta.available) {
      return {
        ok: false,
        status: 409,
        error: `"${meta.name}" is currently unavailable. Please update your cart.`,
      };
    }
    if (meta.weightOptions && meta.weightOptions.length > 0) {
      const reqGrams =
        typeof item.selectedWeightGrams === 'number' && Number.isFinite(item.selectedWeightGrams)
          ? Math.round(item.selectedWeightGrams)
          : 0;
      const reqLabel =
        typeof item.selectedWeightLabel === 'string'
          ? item.selectedWeightLabel.trim().toLowerCase()
          : '';
      const matched = meta.weightOptions.find(
        (opt) =>
          (reqGrams > 0 && opt.grams === reqGrams) ||
          (reqLabel && opt.label.trim().toLowerCase() === reqLabel)
      );
      if (!matched) {
        return {
          ok: false,
          status: 400,
          error: `Please select a valid weight option for "${meta.name}".`,
        };
      }
    } else if (meta.portionOptions && meta.portionOptions.length > 0) {
      const reqPortionLabel = (
        (typeof item.selectedWeightLabel === 'string' && item.selectedWeightLabel) ||
        (typeof item.quantityLabel === 'string' && item.quantityLabel) ||
        ''
      )
        .trim()
        .toLowerCase();
      const matched = meta.portionOptions.find(
        (opt) => opt.label.trim().toLowerCase() === reqPortionLabel
      );
      if (!matched) {
        return {
          ok: false,
          status: 400,
          error: `Please select a valid portion or combo option for "${meta.name}".`,
        };
      }
    }
    if (meta.isPreOrderOnly) {
      const dateCheck = validatePreOrderDeliveryDate(
        item.scheduledDeliveryDate,
        meta.minAdvanceDays || 1
      );
      if (dateCheck.valid === false) {
        return {
          ok: false,
          status: 400,
          error: `${meta.name}: ${dateCheck.reason}`,
        };
      }
    }
    const key = `${productType}:${item.productId}`;
    const prev = agg.get(key);
    agg.set(key, { meta, qty: (prev?.qty || 0) + qty });
  }

  for (const { meta, qty } of agg.values()) {
    if (meta.soldOut) {
      return {
        ok: false,
        status: 409,
        error: `"${meta.name}" is currently sold out. Please remove it from your cart.`,
      };
    }
    if (meta.stockMode === 'limited') {
      if (meta.stockQuantity <= 0) {
        return {
          ok: false,
          status: 409,
          error: `"${meta.name}" is currently sold out. Please remove it from your cart.`,
        };
      }
      if (qty > meta.stockQuantity) {
        return {
          ok: false,
          status: 409,
          error: `Only ${meta.stockQuantity} ${meta.stockUnit.toLowerCase()} remaining for "${meta.name}". Please reduce the quantity in your cart.`,
        };
      }
    }
  }

  return { ok: true };
}

// --- Security Overview & Incident Export Builders ---
export function getSecurityOverview(filters?: {
  category?: string;
  severity?: string;
  from?: string;
  to?: string;
}): SecurityOverviewPayload {
  expireStaleLockouts();

  const fromMs = filters?.from ? Date.parse(`${filters.from}T00:00:00`) : Number.NaN;
  const toMs = filters?.to ? Date.parse(`${filters.to}T23:59:59.999`) : Number.NaN;
  const categoryFilter =
    filters?.category && filters.category !== 'all' ? filters.category : null;
  const severityFilter =
    filters?.severity && filters.severity !== 'all' ? filters.severity : null;

  const inDateRange = (iso: string) => {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return true;
    if (Number.isFinite(fromMs) && t < fromMs) return false;
    if (Number.isFinite(toMs) && t > toMs) return false;
    return true;
  };

  const events = store.events.filter((e) => {
    if (!inDateRange(e.timestamp)) return false;
    if (categoryFilter && e.category !== categoryFilter) return false;
    if (severityFilter && e.severity !== severityFilter) return false;
    return true;
  });

  const loginAttempts = store.loginAttempts.filter((a) => inDateRange(a.timestamp));
  const lockouts = store.lockouts.filter((l) => inDateRange(l.lockedAt));
  const notifications = store.notifications.filter((n) => inDateRange(n.timestamp));
  const auditLogs = store.auditLogs.filter((a) => inDateRange(a.timestamp));
  const suspiciousAlerts = events.filter((e) => e.suspicious);

  const now = Date.now();
  const activeSessions = store.activeSessions.map((s) => ({
    ...s,
    active: s.active && !s.revokedAt && Date.parse(s.expiresAt) > now,
  }));

  const rzpRuntime = getRazorpayRuntimeConfig();
  const configStatus: SecurityConfigurationStatus = {
    razorpaySecretConfigured: rzpRuntime.razorpayConfigured && !rzpRuntime.blockedTestInProd,
    razorpayWebhookConfigured: rzpRuntime.razorpayWebhookConfigured,
    adminPasswordEnvOverrides: Boolean(
      process.env.ADMIN_LOCK_KEY_1?.trim() || process.env.ADMIN_LOCK_KEY_2?.trim()
    ),
    maxConsecutiveFailedLogins: ADMIN_MAX_FAILED_ATTEMPTS,
    lockoutDurationMinutes: Math.round(ADMIN_LOCKOUT_MS / 60000),
    sessionTtlHours: 24 * 7,
    cspEnabled: true,
    rateLimiterEnabled: true,
    strictSameOriginCors: true,
    fileUploadValidationEnabled: true,
    persistenceMode: 'File-backed local disk store (.data/security-store.json)',
  };

  return {
    events,
    loginAttempts,
    lockouts,
    activeSessions,
    notifications,
    auditLogs,
    suspiciousAlerts,
    configStatus,
  };
}

function escapeCsvCell(value: unknown): string {
  const s = String(value ?? '');
  if (/[,"\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildIncidentEvidenceExport(
  format: 'json' | 'csv',
  filters?: { category?: string; severity?: string; from?: string; to?: string }
): { filename: string; contentType: string; body: string } {
  const overview = getSecurityOverview(filters);
  const generatedAt = new Date().toISOString();

  if (format === 'csv') {
    const header = [
      'Timestamp',
      'Category',
      'Severity',
      'EventType',
      'Suspicious',
      'IPAddress',
      'Browser',
      'Device',
      'Endpoint',
      'AccountIdentifier',
      'ActionTaken',
      'Result',
      'Details',
    ];
    const rows = overview.events.map((e) =>
      [
        e.timestamp,
        e.category,
        e.severity,
        e.eventType,
        e.suspicious ? 'YES' : 'NO',
        e.ip,
        e.browser,
        e.device,
        e.endpoint,
        e.accountIdentifier,
        e.actionTaken,
        e.result,
        e.details || '',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
    return {
      filename: `zaikora-security-evidence-${Date.now()}.csv`,
      contentType: 'text/csv; charset=utf-8',
      body: [header.join(','), ...rows].join('\n'),
    };
  }

  const report = {
    brand: 'ZAIKORA KITCHENS',
    reportTitle: 'Security Incident & Audit Evidence Export',
    generatedAt,
    disclosure:
      'Generated from real server-recorded logs. No automatic external cybercrime report has been filed; authorised personnel may review and submit this evidence manually if required.',
    filtersApplied: filters || {},
    summary: {
      totalRecordedEvents: overview.events.length,
      suspiciousAlerts: overview.suspiciousAlerts.length,
      recordedLoginAttempts: overview.loginAttempts.length,
      lockoutEvents: overview.lockouts.length,
      adminAuditActions: overview.auditLogs.length,
    },
    suspiciousAlerts: overview.suspiciousAlerts,
    lockouts: overview.lockouts,
    loginAttempts: overview.loginAttempts,
    events: overview.events,
    adminAuditLogs: overview.auditLogs,
  };

  return {
    filename: `zaikora-security-evidence-${Date.now()}.json`,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(report, null, 2),
  };
}

// --- Verified Payment Recovery Tracking & Optional Firebase Admin OAuth2 Token ---

export function recordVerifiedPaymentRecovery(input: {
  orderId: string;
  customerUid: string;
  paymentId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  amountRupees: number;
  actorUid: string;
  lastError: string;
}): VerifiedPaymentRecoveryRecord {
  const nowIso = new Date().toISOString();
  const prev = store.paymentRecoveries[input.orderId];
  const record: VerifiedPaymentRecoveryRecord = {
    orderId: input.orderId,
    customerUid: input.customerUid,
    paymentId: input.paymentId,
    razorpayOrderId: input.razorpayOrderId,
    razorpayPaymentId: input.razorpayPaymentId,
    amountRupees: input.amountRupees,
    actorUid: input.actorUid,
    status: 'pending_sync',
    lastError: input.lastError.slice(0, 480),
    createdAt: prev?.createdAt || nowIso,
    updatedAt: nowIso,
  };
  store.paymentRecoveries[input.orderId] = record;
  persistStore();
  return record;
}

export function getVerifiedPaymentRecovery(orderId: string): VerifiedPaymentRecoveryRecord | null {
  return store.paymentRecoveries[orderId] || null;
}

export function markVerifiedPaymentRecoveryResolved(orderId: string): void {
  const existing = store.paymentRecoveries[orderId];
  if (!existing) return;
  const nowIso = new Date().toISOString();
  store.paymentRecoveries[orderId] = {
    ...existing,
    status: 'resolved',
    updatedAt: nowIso,
    resolvedAt: nowIso,
  };
  persistStore();
}

let cachedServiceAccountToken: {
  token: string;
  expiresAtMs: number;
  clientEmail: string;
} | null = null;

function parseServiceAccountCredentials(): {
  clientEmail: string;
  privateKey: string;
  tokenUri: string;
} | null {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() || '';
  if (rawJson) {
    try {
      const decoded = rawJson.startsWith('{')
        ? rawJson
        : Buffer.from(rawJson, 'base64').toString('utf8');
      const parsed = JSON.parse(decoded) as {
        client_email?: string;
        private_key?: string;
        token_uri?: string;
      };
      if (parsed.client_email && parsed.private_key) {
        return {
          clientEmail: parsed.client_email.trim(),
          privateKey: parsed.private_key.replace(/\\n/g, '\n'),
          tokenUri: parsed.token_uri?.trim() || 'https://oauth2.googleapis.com/token',
        };
      }
    } catch {
      // Ignore malformed JSON env var
    }
  }

  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim() || '';
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.trim() || '';
  if (clientEmail && privateKey) {
    return {
      clientEmail,
      privateKey: privateKey.replace(/\\n/g, '\n'),
      tokenUri: 'https://oauth2.googleapis.com/token',
    };
  }
  return null;
}

export function hasFirebaseServiceAccountConfig(): boolean {
  return parseServiceAccountCredentials() !== null;
}

export async function getFirebaseServiceAccountAccessToken(): Promise<string | null> {
  const creds = parseServiceAccountCredentials();
  if (!creds) {
    return null;
  }

  const nowMs = Date.now();
  if (
    cachedServiceAccountToken &&
    cachedServiceAccountToken.clientEmail === creds.clientEmail &&
    cachedServiceAccountToken.expiresAtMs - 300_000 > nowMs
  ) {
    return cachedServiceAccountToken.token;
  }

  try {
    const iat = Math.floor(nowMs / 1000);
    const exp = iat + 3600;
    const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const claimB64 = Buffer.from(
      JSON.stringify({
        iss: creds.clientEmail,
        scope:
          'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/userinfo.email',
        aud: creds.tokenUri,
        exp,
        iat,
      })
    ).toString('base64url');

    const unsigned = `${headerB64}.${claimB64}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(unsigned);
    signer.end();
    const signatureB64 = signer.sign(creds.privateKey).toString('base64url');
    const assertion = `${unsigned}.${signatureB64}`;

    const tokenRes = await fetchWithServerTimeout(
      creds.tokenUri,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }).toString(),
      },
      5000
    );
    if (!tokenRes.ok) {
      return null;
    }
    const tokenJson = (await tokenRes.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!tokenJson.access_token) {
      return null;
    }
    const expiresInSec =
      typeof tokenJson.expires_in === 'number' && tokenJson.expires_in > 120
        ? tokenJson.expires_in
        : 3600;
    cachedServiceAccountToken = {
      token: tokenJson.access_token,
      expiresAtMs: nowMs + expiresInSec * 1000,
      clientEmail: creds.clientEmail,
    };
    return tokenJson.access_token;
  } catch {
    return null;
  }
}

