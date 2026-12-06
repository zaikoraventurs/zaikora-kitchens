import crypto from 'node:crypto';
import type express from 'express';
import {
  aggregateDashboardMetrics,
  buildCreditNoteEntryForOrder,
  buildGstWorkingSummaries,
  buildReconciliationCheck,
  buildSalesRegisterEntryForOrder,
  createAuditEntry,
  createDefaultAccountingSettings,
  determineSupplyType,
  evaluatePurchaseBillItc,
  extractDateOnly,
  findDuplicatePurchaseBill,
  getFinancialYearForDate,
  getGstinStateCode,
  getMonthKey,
  normalizeGstin,
  recalculatePurchaseLine,
  resolvePeriodRange,
  resolveStateCodeByName,
  round2,
  toIstDateStr,
} from './src/lib/accountingEngine.ts';
import type {
  AccountingAuditLogRecord,
  AccountingDocumentRecord,
  AccountingSettingsRecord,
  AccountingTeamMember,
  AdminRole,
  CaClarificationRecord,
  CaReportRecord,
  CaReportStatus,
  ExpenseRecord,
  GstAdjustmentRecord,
  OrderItemRecord,
  OrderRecord,
  PeriodPreset,
  ProductRecipe,
  PurchaseBillItemLine,
  PurchaseBillRecord,
  PurchaseRegisterEntry,
  RawInventoryAction,
  RawInventoryItem,
  RawInventoryLedgerEntry,
  SalesRegisterEntry,
  SupplierRecord,
} from './src/types/index.ts';

type GenAiModule = typeof import('@google/genai');
let genAiModulePromise: Promise<GenAiModule> | null = null;
function loadGenAiModule(): Promise<GenAiModule> {
  if (!genAiModulePromise) {
    genAiModulePromise = import('@google/genai');
  }
  return genAiModulePromise;
}

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const MAX_VAULT_BYTES = 10 * 1024 * 1024; // 10 MB
const CHUNK_CHAR_SIZE = 650_000;

export interface AccountingAuthSession {
  uid: string;
  sessionId: string;
  role: AdminRole;
  displayName?: string;
  teamMemberId?: string;
}

export interface AccountingRouteDeps {
  getFirestorePaths: () => {
    projectId: string;
    databaseId: string;
    docRoot: string;
    baseUrl: string;
    commitUrl: string;
  };
  verifyAdminRequest: (req: express.Request) => AccountingAuthSession | null;
  verifyFirebaseBearerToken: (
    token: string
  ) => Promise<{ uid: string; phoneNumber?: string; source?: string } | null>;
  isSameOriginRequest: (req: express.Request) => boolean;
  signAdminSessionToken: (params: {
    uid: string;
    role: AdminRole;
    displayName?: string;
    teamMemberId?: string;
  }) => { token: string; sessionId: string; expiresAt: number };
  recordAdminSuccessfulLogin: (
    req: express.Request,
    uid: string,
    sessionId: string,
    expiresAtMs: number
  ) => void;
  checkAdminLockout: (uid: string, ip: string) => { blocked: boolean; remainingSeconds: number };
  recordAdminFailedAttempt: (
    req: express.Request,
    uid: string,
    reason: string
  ) => { nowLocked: boolean; remainingAttempts: number };
  getTrustedClientMeta: (req: express.Request) => { ip: string; browser: string; device: string };
  logSecurityEvent: (params: Record<string, unknown>) => void;
  lockoutMessage: string;
  cybercrimeMessage: string;
  lockoutMs: number;
  sessionTtlMs: number;
  adminCookieName: string;
}

// ============================================================================
// Recursive Firestore REST Value Codec (supports maps, arrays, numbers, bools)
// ============================================================================

type FsRestValue = {
  nullValue?: null;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  stringValue?: string;
  timestampValue?: string;
  arrayValue?: { values?: FsRestValue[] };
  mapValue?: { fields?: Record<string, FsRestValue> };
};

export function toFsValue(val: unknown): FsRestValue {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { integerValue: '0' };
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.map((item) => toFsValue(item)),
      },
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FsRestValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFsValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function toFsFields(obj: Record<string, unknown>): Record<string, FsRestValue> {
  const fields: Record<string, FsRestValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = toFsValue(v);
    }
  }
  return fields;
}

export function fromFsValue(v?: FsRestValue): unknown {
  if (!v || typeof v !== 'object') return undefined;
  if ('nullValue' in v) return null;
  if (v.booleanValue !== undefined) return v.booleanValue;
  if (v.integerValue !== undefined) return Number(v.integerValue);
  if (v.doubleValue !== undefined) return Number(v.doubleValue);
  if (v.stringValue !== undefined) return v.stringValue;
  if (v.timestampValue !== undefined) return v.timestampValue;
  if (v.arrayValue !== undefined) {
    return Array.isArray(v.arrayValue.values)
      ? v.arrayValue.values.map((item) => fromFsValue(item))
      : [];
  }
  if (v.mapValue !== undefined) {
    return fromFsFields(v.mapValue.fields);
  }
  return undefined;
}

export function fromFsFields(fields?: Record<string, FsRestValue>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    const decoded = fromFsValue(v);
    if (decoded !== undefined) {
      out[k] = decoded;
    }
  }
  return out;
}

async function fsGetDeepDoc<T = Record<string, unknown>>(
  deps: AccountingRouteDeps,
  bearerToken: string,
  relativePath: string
): Promise<{ ok: boolean; status: number; data: T | null; updateTime?: string; error?: string }> {
  const { projectId, baseUrl } = deps.getFirestorePaths();
  if (!projectId) return { ok: false, status: 500, data: null, error: 'Missing Firebase projectId' };
  const cleanRel = relativePath.replace(/^\/+/, '');
  const res = await fetch(`${baseUrl}/${cleanRel}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${bearerToken}` },
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    return { ok: false, status: res.status, data: null, error: errText.slice(0, 200) };
  }
  const json = (await res.json()) as {
    fields?: Record<string, FsRestValue>;
    updateTime?: string;
  };
  return {
    ok: true,
    status: 200,
    data: fromFsFields(json.fields) as T,
    updateTime: json.updateTime,
  };
}

async function fsRunDeepQuery<T = Record<string, unknown>>(
  deps: AccountingRouteDeps,
  bearerToken: string,
  collectionId: string,
  options?: { parentRelativePath?: string; limit?: number }
): Promise<{ ok: boolean; status: number; docs: T[] }> {
  const { projectId, docRoot } = deps.getFirestorePaths();
  if (!projectId) return { ok: false, status: 500, docs: [] };
  const parent = options?.parentRelativePath
    ? `${docRoot}/${options.parentRelativePath.replace(/^\/+|\/+$/g, '')}`
    : docRoot;
  const res = await fetch(`https://firestore.googleapis.com/v1/${parent}:runQuery`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${bearerToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        limit: options?.limit ?? 1000,
      },
    }),
  });
  if (!res.ok) {
    return { ok: false, status: res.status, docs: [] };
  }
  const rows = (await res.json()) as Array<{ document?: { fields?: Record<string, FsRestValue> } }>;
  const docs = (Array.isArray(rows) ? rows : [])
    .filter((r) => Boolean(r.document?.fields))
    .map((r) => fromFsFields(r.document?.fields) as T);
  return { ok: true, status: 200, docs };
}

async function fsCommitDeepWrites(
  deps: AccountingRouteDeps,
  bearerToken: string,
  writes: Array<Record<string, unknown>>
): Promise<{ ok: boolean; status: number; error?: string }> {
  const { projectId, commitUrl } = deps.getFirestorePaths();
  if (!projectId) return { ok: false, status: 500, error: 'Missing Firebase projectId' };
  const res = await fetch(commitUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${bearerToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ writes }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    return { ok: false, status: res.status, error: errText.slice(0, 260) };
  }
  return { ok: true, status: 200 };
}

async function getAccountingSettingsOrDefault(
  deps: AccountingRouteDeps,
  bearerToken: string
): Promise<AccountingSettingsRecord> {
  const docRes = await fsGetDeepDoc<Partial<AccountingSettingsRecord>>(
    deps,
    bearerToken,
    'accounting_settings/config'
  );
  const defaults = createDefaultAccountingSettings();
  if (!docRes.ok || !docRes.data) return defaults;
  return {
    ...defaults,
    ...docRes.data,
    gstRates:
      Array.isArray(docRes.data.gstRates) && docRes.data.gstRates.length > 0
        ? docRes.data.gstRates
        : defaults.gstRates,
    expenseCategories:
      Array.isArray(docRes.data.expenseCategories) && docRes.data.expenseCategories.length > 0
        ? docRes.data.expenseCategories
        : defaults.expenseCategories,
    inventoryUnits:
      Array.isArray(docRes.data.inventoryUnits) && docRes.data.inventoryUnits.length > 0
        ? docRes.data.inventoryUnits
        : defaults.inventoryUnits,
  };
}

function appendAuditWrite(
  deps: AccountingRouteDeps,
  audit: AccountingAuditLogRecord
): Record<string, unknown> {
  const { docRoot } = deps.getFirestorePaths();
  return {
    currentDocument: { exists: false },
    update: {
      name: `${docRoot}/accounting_audit_logs/${audit.logId}`,
      fields: toFsFields(audit as unknown as Record<string, unknown>),
    },
  };
}

function validateVaultMagicBytes(
  fileName: string,
  mimeType: string,
  buffer: Buffer
): { ok: true; mimeType: string } | { ok: false; error: string } {
  if (buffer.length === 0) {
    return { ok: false, error: 'Uploaded file is empty.' };
  }
  if (buffer.length > MAX_VAULT_BYTES) {
    return { ok: false, error: 'Uploaded file exceeds maximum size limit of 10 MB.' };
  }
  const lowerName = fileName.toLowerCase();
  const mimeLower = mimeType.toLowerCase().split(';')[0].trim();

  const blockedExts = ['.svg', '.html', '.htm', '.js', '.exe', '.sh', '.bat', '.php'];
  if (blockedExts.some((ext) => lowerName.endsWith(ext))) {
    return { ok: false, error: 'File type is blocked for security reasons. Upload PDF, JPG, JPEG, or PNG only.' };
  }

  const isPdf = buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  const isJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng =
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;

  const isWebp =
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';

  if (mimeLower === 'application/pdf' || lowerName.endsWith('.pdf')) {
    if (!isPdf) return { ok: false, error: 'Invalid PDF header bytes (%PDF- required).' };
    return { ok: true, mimeType: 'application/pdf' };
  }
  if (mimeLower === 'image/jpeg' || mimeLower === 'image/jpg' || lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) {
    if (!isJpeg) return { ok: false, error: 'Invalid JPEG file signature.' };
    return { ok: true, mimeType: 'image/jpeg' };
  }
  if (mimeLower === 'image/png' || lowerName.endsWith('.png')) {
    if (!isPng) return { ok: false, error: 'Invalid PNG file signature.' };
    return { ok: true, mimeType: 'image/png' };
  }
  if (mimeLower === 'image/webp' || lowerName.endsWith('.webp')) {
    if (!isWebp) return { ok: false, error: 'Invalid WEBP file signature.' };
    return { ok: true, mimeType: 'image/webp' };
  }

  return { ok: false, error: 'Unsupported document format. Allowed formats: PDF, JPG, JPEG, PNG, WEBP.' };
}

function sanitizeFileName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
  return (cleaned || `document_${Date.now()}`).slice(0, 140);
}

// ============================================================================
// Server Hooks called by Core Order / Payment / Refund Lifecycles
// ============================================================================

export async function syncVerifiedOrderToSalesRegister(params: {
  deps: AccountingRouteDeps;
  bearerToken: string;
  orderId: string;
  actorUid?: string;
}): Promise<{ synced: boolean; entry?: SalesRegisterEntry; error?: string }> {
  const { deps, bearerToken, orderId, actorUid } = params;
  if (!SAFE_ID_REGEX.test(orderId)) return { synced: false, error: 'Invalid orderId' };

  try {
    const [orderRes, itemsRes, settings] = await Promise.all([
      fsGetDeepDoc<OrderRecord>(deps, bearerToken, `orders/${encodeURIComponent(orderId)}`),
      fsRunDeepQuery<OrderItemRecord>(deps, bearerToken, 'items', {
        parentRelativePath: `orders/${orderId}`,
        limit: 100,
      }),
      getAccountingSettingsOrDefault(deps, bearerToken),
    ]);

    if (!orderRes.ok || !orderRes.data) {
      return { synced: false, error: 'Order not found' };
    }

    const entry = buildSalesRegisterEntryForOrder({
      order: { ...orderRes.data, orderId },
      items: itemsRes.ok ? itemsRes.docs : [],
      settings,
    });
    if (!entry) {
      return { synced: false, error: 'Order payment not verified; excluded from Sales Register' };
    }

    const existingSale = await fsGetDeepDoc<SalesRegisterEntry>(
      deps,
      bearerToken,
      `sales_register/${encodeURIComponent(entry.salesId)}`
    );
    const { docRoot } = deps.getFirestorePaths();
    const writes: Array<Record<string, unknown>> = [];

    if (existingSale.ok && existingSale.data) {
      writes.push({
        currentDocument: { exists: true },
        update: {
          name: `${docRoot}/sales_register/${entry.salesId}`,
          fields: toFsFields({
            ...existingSale.data,
            orderStatus: entry.orderStatus,
            paymentStatus: entry.paymentStatus,
            updatedAt: new Date().toISOString(),
          }),
        },
      });
    } else {
      writes.push({
        currentDocument: { exists: false },
        update: {
          name: `${docRoot}/sales_register/${entry.salesId}`,
          fields: toFsFields(entry as unknown as Record<string, unknown>),
        },
      });
      writes.push(
        appendAuditWrite(
          deps,
          createAuditEntry({
            actorUid: actorUid || 'SYSTEM_SALES_SYNC',
            actorName: 'Sales Sync Engine',
            actorRole: 'system',
            module: 'sales_sync',
            action: 'AUTO_RECORD_VERIFIED_SALE',
            entityType: 'sales_register',
            entityId: entry.salesId,
            afterValue: {
              invoiceNumber: entry.invoiceNumber,
              grossAmount: entry.grossAmount,
              outputGstTotal: entry.outputGstTotal,
            },
          })
        )
      );
    }

    const commitRes = await fsCommitDeepWrites(deps, bearerToken, writes);
    if (!commitRes.ok) {
      return { synced: false, error: commitRes.error };
    }
    return { synced: true, entry };
  } catch (err) {
    return { synced: false, error: err instanceof Error ? err.message : 'Sales sync error' };
  }
}

export async function syncRefundCreditNoteToSalesRegister(params: {
  deps: AccountingRouteDeps;
  bearerToken: string;
  orderId: string;
  refundAmount?: number;
  refundId?: string;
  reason?: string;
  orderStatus?: string;
  paymentStatus?: string;
  actorUid: string;
}): Promise<{ synced: boolean; creditNoteId?: string; error?: string }> {
  const { deps, bearerToken, orderId, actorUid } = params;
  if (!SAFE_ID_REGEX.test(orderId)) return { synced: false, error: 'Invalid orderId' };

  try {
    // Ensure original verified sale exists first
    await syncVerifiedOrderToSalesRegister({ deps, bearerToken, orderId, actorUid });

    const [origRes, settings] = await Promise.all([
      fsGetDeepDoc<SalesRegisterEntry>(deps, bearerToken, `sales_register/${encodeURIComponent(orderId)}`),
      getAccountingSettingsOrDefault(deps, bearerToken),
    ]);

    if (!origRes.ok || !origRes.data) {
      return { synced: false, error: 'Original verified sale not present in Sales Register.' };
    }

    const creditNote = buildCreditNoteEntryForOrder({
      originalSale: origRes.data,
      refundAmount: params.refundAmount ?? origRes.data.grossAmount,
      refundId: params.refundId,
      reason: params.reason,
      orderStatus: params.orderStatus || 'REFUNDED',
      paymentStatus: params.paymentStatus || 'refunded',
      settings,
    });

    const existingCn = await fsGetDeepDoc<SalesRegisterEntry>(
      deps,
      bearerToken,
      `sales_register/${encodeURIComponent(creditNote.salesId)}`
    );
    const { docRoot } = deps.getFirestorePaths();
    const writes: Array<Record<string, unknown>> = [
      {
        currentDocument: existingCn.ok ? { exists: true } : { exists: false },
        update: {
          name: `${docRoot}/sales_register/${creditNote.salesId}`,
          fields: toFsFields(creditNote as unknown as Record<string, unknown>),
        },
      },
      {
        currentDocument: { exists: true },
        updateMask: { fieldPaths: ['orderStatus', 'paymentStatus', 'refundAmount', 'refundId', 'updatedAt'] },
        update: {
          name: `${docRoot}/sales_register/${origRes.data.salesId}`,
          fields: toFsFields({
            orderStatus: params.orderStatus || 'REFUNDED',
            paymentStatus: params.paymentStatus || 'refunded',
            refundAmount: creditNote.refundAmount,
            refundId: params.refundId || origRes.data.refundId || '',
            updatedAt: new Date().toISOString(),
          }),
        },
      },
    ];

    if (!existingCn.ok) {
      writes.push(
        appendAuditWrite(
          deps,
          createAuditEntry({
            actorUid,
            actorName: 'Refund Sync',
            actorRole: 'admin',
            module: 'sales_sync',
            action: 'CREATE_REFUND_CREDIT_NOTE',
            entityType: 'sales_register',
            entityId: creditNote.salesId,
            reason: params.reason,
            afterValue: {
              invoiceNumber: creditNote.invoiceNumber,
              refundAmount: creditNote.refundAmount,
              outputGstReversal: creditNote.outputGstTotal,
            },
          })
        )
      );
    }

    const commitRes = await fsCommitDeepWrites(deps, bearerToken, writes);
    if (!commitRes.ok) return { synced: false, error: commitRes.error };
    return { synced: true, creditNoteId: creditNote.salesId };
  } catch (err) {
    return { synced: false, error: err instanceof Error ? err.message : 'Refund credit note sync failed' };
  }
}

export async function deductRecipeInventoryForConfirmedOrder(params: {
  deps: AccountingRouteDeps;
  bearerToken: string;
  orderId: string;
  actorUid: string;
}): Promise<{ deductedCount: number }> {
  const { deps, bearerToken, orderId, actorUid } = params;
  try {
    const [itemsRes, recipesRes, invRes, existingLedgerRes] = await Promise.all([
      fsRunDeepQuery<OrderItemRecord>(deps, bearerToken, 'items', {
        parentRelativePath: `orders/${orderId}`,
        limit: 100,
      }),
      fsRunDeepQuery<ProductRecipe>(deps, bearerToken, 'product_recipes', { limit: 300 }),
      fsRunDeepQuery<RawInventoryItem>(deps, bearerToken, 'accounting_inventory', { limit: 500 }),
      fsRunDeepQuery<RawInventoryLedgerEntry>(deps, bearerToken, 'accounting_inventory_ledger', { limit: 500 }),
    ]);

    if (!itemsRes.ok || !recipesRes.ok || recipesRes.docs.length === 0 || !invRes.ok) {
      return { deductedCount: 0 };
    }

    // Idempotency: avoid re-deducting for the same order
    const alreadyDeducted = existingLedgerRes.ok && existingLedgerRes.docs.some(
      (l) => l.action === 'recipe_consumption' && l.referenceId === orderId
    );
    if (alreadyDeducted) return { deductedCount: 0 };

    const recipeMap = new Map<string, ProductRecipe>();
    for (const r of recipesRes.docs) {
      recipeMap.set(`${r.productType}:${r.productId}`, r);
    }

    const usageByInvId = new Map<string, number>();
    for (const item of itemsRes.docs) {
      const recipe = recipeMap.get(`${item.productType}:${item.productId}`);
      if (!recipe || !Array.isArray(recipe.ingredients)) continue;
      for (const ing of recipe.ingredients) {
        if (!ing.inventoryItemId || !ing.quantityPerOrderUnit) continue;
        const delta = round2(ing.quantityPerOrderUnit * item.quantity);
        if (delta > 0) {
          usageByInvId.set(ing.inventoryItemId, round2((usageByInvId.get(ing.inventoryItemId) || 0) + delta));
        }
      }
    }

    if (usageByInvId.size === 0) return { deductedCount: 0 };

    const invMap = new Map(invRes.docs.map((i) => [i.itemId, i]));
    const { docRoot } = deps.getFirestorePaths();
    const writes: Array<Record<string, unknown>> = [];
    const nowIso = new Date().toISOString();
    let count = 0;

    for (const [invId, usedDelta] of usageByInvId.entries()) {
      const item = invMap.get(invId);
      if (!item) continue;
      const prevStock = round2(item.currentStock);
      const nextStock = round2(Math.max(0, prevStock - usedDelta));
      const unitCost = item.hasReliableCost && typeof item.averageCostPerUnit === 'number'
        ? item.averageCostPerUnit
        : undefined;
      const totalCost = unitCost !== undefined ? round2(usedDelta * unitCost) : undefined;

      writes.push({
        currentDocument: { exists: true },
        update: {
          name: `${docRoot}/accounting_inventory/${item.itemId}`,
          fields: toFsFields({
            ...item,
            usedQty: round2((item.usedQty || 0) + usedDelta),
            currentStock: nextStock,
            updatedAt: nowIso,
            updatedBy: actorUid,
          }),
        },
      });

      const ledgerId = `led_${orderId}_${invId}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
      const ledger: RawInventoryLedgerEntry = {
        ledgerId,
        itemId: item.itemId,
        itemName: item.name,
        unit: item.unit,
        action: 'recipe_consumption',
        deltaQty: -usedDelta,
        previousStock: prevStock,
        newStock: nextStock,
        ...(unitCost !== undefined ? { unitCost } : {}),
        ...(totalCost !== undefined ? { totalCost } : {}),
        referenceType: 'order',
        referenceId: orderId,
        reason: `Auto recipe consumption for confirmed order ${orderId}`,
        actorUid,
        createdAt: nowIso,
      };
      writes.push({
        currentDocument: { exists: false },
        update: {
          name: `${docRoot}/accounting_inventory_ledger/${ledgerId}`,
          fields: toFsFields(ledger as unknown as Record<string, unknown>),
        },
      });
      count += 1;
    }

    if (writes.length > 0) {
      await fsCommitDeepWrites(deps, bearerToken, writes);
    }
    return { deductedCount: count };
  } catch {
    return { deductedCount: 0 };
  }
}

// ============================================================================
// Route Registration
// ============================================================================

export function registerAccountingRoutes(
  app: express.Express,
  deps: AccountingRouteDeps
): void {
  const requireAccountingAuth = async (
    req: express.Request,
    res: express.Response,
    mode: 'read' | 'write' | 'admin_only' | 'ca_allowed_write' = 'read'
  ): Promise<{ session: AccountingAuthSession; fbToken: string } | null> => {
    const fbHeader = req.headers['x-firebase-auth'];
    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const bearerFallback =
      authHeader.startsWith('Bearer ') && !authHeader.startsWith('Bearer zka_')
        ? authHeader.slice(7).trim()
        : '';
    const fbToken = (typeof fbHeader === 'string' && fbHeader.trim()) || bearerFallback;
    const fbUser = fbToken ? await deps.verifyFirebaseBearerToken(fbToken) : null;
    if (!fbUser?.uid || !SAFE_ID_REGEX.test(fbUser.uid)) {
      res.status(401).json({ error: 'Verified Firebase session header is required.' });
      return null;
    }

    let session = deps.verifyAdminRequest(req);
    if (session && session.uid !== fbUser.uid) {
      session = null;
    }

    // Continuity fallback across server restarts / serverless cold-starts:
    // verify active admin membership directly in Firestore using the user's verified Firebase token.
    if (!session) {
      const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase());
      if (isMutating && !deps.isSameOriginRequest(req)) {
        res.status(403).json({ error: 'Invalid request origin.' });
        return null;
      }
      const adminDoc = await fsGetDeepDoc<{
        uid?: string;
        active?: boolean;
        role?: AdminRole;
        name?: string;
        teamMemberId?: string;
      }>(deps, fbToken, `admins/${encodeURIComponent(fbUser.uid)}`);
      const allowedAdminRoles: AdminRole[] = [
        'super_admin',
        'admin',
        'manager',
        'accounting_staff',
        'ca_reviewer',
      ];
      if (
        adminDoc.ok &&
        adminDoc.data &&
        adminDoc.data.active === true &&
        (!adminDoc.data.uid || adminDoc.data.uid === fbUser.uid)
      ) {
        const resolvedRole: AdminRole = allowedAdminRoles.includes(adminDoc.data.role as AdminRole)
          ? (adminDoc.data.role as AdminRole)
          : 'super_admin';
        session = {
          uid: fbUser.uid,
          sessionId: `fs_${fbUser.uid.slice(0, 12)}`,
          role: resolvedRole,
          displayName: adminDoc.data.name || 'Admin',
          teamMemberId: adminDoc.data.teamMemberId,
        };
      }
    }

    if (!session) {
      res.status(401).json({ error: 'Authorised admin, accounting, or CA session required.' });
      return null;
    }

    const role = session.role || 'super_admin';
    if (mode === 'admin_only') {
      if (role !== 'super_admin' && role !== 'admin' && role !== 'manager') {
        res.status(403).json({ error: 'This operation requires an Administrator role.' });
        return null;
      }
    } else if (mode === 'write') {
      if (role === 'ca_reviewer') {
        res.status(403).json({
          error: 'CA Reviewer role is read-only for business transactions. Use CA Clarifications or CA Reviewed Report Upload.',
        });
        return null;
      }
    }

    return { session: { ...session, role }, fbToken };
  };

  // --------------------------------------------------------------------------
  // 1. Staff & CA Dedicated Unlock + Team Management
  // --------------------------------------------------------------------------

  app.post('/api/accounting/auth/unlock', async (req, res) => {
    if (!deps.isSameOriginRequest(req)) {
      res.status(403).json({ unlocked: false, error: 'Invalid request origin.' });
      return;
    }
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ unlocked: false, error: 'Firebase session token is required.' });
      return;
    }
    const idToken = authHeader.slice(7).trim();
    const fbUser = await deps.verifyFirebaseBearerToken(idToken);
    if (!fbUser?.uid || !SAFE_ID_REGEX.test(fbUser.uid)) {
      res.status(401).json({ unlocked: false, error: 'Invalid Firebase session token.' });
      return;
    }

    const clientMeta = deps.getTrustedClientMeta(req);
    const lockoutStatus = deps.checkAdminLockout(fbUser.uid, clientMeta.ip);
    if (lockoutStatus.blocked) {
      res.status(429).json({
        unlocked: false,
        lockoutActive: true,
        retryAfterSeconds: lockoutStatus.remainingSeconds,
        lockoutMinutes: Math.round(deps.lockoutMs / 60000),
        error: deps.lockoutMessage,
        cybercrimeWarning: deps.cybercrimeMessage,
      });
      return;
    }

    const { email, password } = (req.body || {}) as { email?: unknown; password?: unknown };
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanPass = typeof password === 'string' ? password : '';
    if (!cleanEmail || !cleanPass) {
      res.status(400).json({ unlocked: false, error: 'Login email/username and password are required.' });
      return;
    }

    const memberId = `tm_${crypto.createHash('sha256').update(cleanEmail).digest('hex').slice(0, 16)}`;
    const memberRes = await fsGetDeepDoc<{
      id: string;
      name: string;
      email: string;
      role: AdminRole;
      active: boolean;
      passwordSalt: string;
      passwordHash: string;
      proofKeyHash: string;
    }>(deps, idToken, `accounting_team/${encodeURIComponent(memberId)}`);

    if (!memberRes.ok || !memberRes.data || memberRes.data.active !== true) {
      const outcome = deps.recordAdminFailedAttempt(req, fbUser.uid, 'Unknown or inactive accounting/CA login');
      res.status(outcome.nowLocked ? 429 : 401).json({
        unlocked: false,
        lockoutActive: outcome.nowLocked,
        error: outcome.nowLocked
          ? deps.lockoutMessage
          : `Invalid credentials or inactive account. (${outcome.remainingAttempts} attempts left.)`,
      });
      return;
    }

    const member = memberRes.data;
    const candidateHex = crypto.scryptSync(cleanPass, member.passwordSalt || '', 32).toString('hex');
    const candidateBuf = Buffer.from(candidateHex, 'hex');
    const expectedBuf = Buffer.from(member.passwordHash || '', 'hex');
    const matched =
      candidateBuf.length === expectedBuf.length &&
      expectedBuf.length > 0 &&
      crypto.timingSafeEqual(candidateBuf, expectedBuf);

    if (!matched) {
      const outcome = deps.recordAdminFailedAttempt(req, fbUser.uid, `Invalid password for ${cleanEmail}`);
      res.status(outcome.nowLocked ? 429 : 401).json({
        unlocked: false,
        lockoutActive: outcome.nowLocked,
        error: outcome.nowLocked
          ? deps.lockoutMessage
          : `Invalid password. (${outcome.remainingAttempts} attempts left.)`,
      });
      return;
    }

    const allowedRoles: AdminRole[] = ['admin', 'manager', 'accounting_staff', 'ca_reviewer'];
    const role: AdminRole = allowedRoles.includes(member.role) ? member.role : 'accounting_staff';
    const proofDigest = crypto
      .createHash('sha256')
      .update(`${fbUser.uid}:${member.proofKeyHash}`, 'utf8')
      .digest('hex');

    const { docRoot } = deps.getFirestorePaths();
    const existingAdmin = await fsGetDeepDoc(deps, idToken, `admins/${encodeURIComponent(fbUser.uid)}`);

    const adminWrite = existingAdmin.ok
      ? {
          currentDocument: { exists: true },
          updateMask: { fieldPaths: ['name', 'role', 'active', 'teamMemberId', 'proofDigest'] },
          update: {
            name: `${docRoot}/admins/${fbUser.uid}`,
            fields: toFsFields({
              name: member.name || cleanEmail,
              role,
              active: true,
              teamMemberId: member.id,
              proofDigest,
            }),
          },
        }
      : {
          currentDocument: { exists: false },
          update: {
            name: `${docRoot}/admins/${fbUser.uid}`,
            fields: toFsFields({
              uid: fbUser.uid,
              name: member.name || cleanEmail,
              role,
              active: true,
              teamMemberId: member.id,
              proofDigest,
            }),
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
        };

    const commitRes = await fsCommitDeepWrites(deps, idToken, [adminWrite]);
    if (!commitRes.ok) {
      res.status(403).json({
        unlocked: false,
        error: `Unable to activate ${role} session in Firestore: ${commitRes.error || 'permission denied'}`,
      });
      return;
    }

    const issued = deps.signAdminSessionToken({
      uid: fbUser.uid,
      role,
      displayName: member.name || cleanEmail,
      teamMemberId: member.id,
    });
    deps.recordAdminSuccessfulLogin(req, fbUser.uid, issued.sessionId, issued.expiresAt);
    res.cookie(deps.adminCookieName, issued.token, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      maxAge: deps.sessionTtlMs,
      path: '/',
    });

    res.json({
      unlocked: true,
      uid: fbUser.uid,
      role,
      name: member.name,
      sessionId: issued.sessionId,
      sessionToken: issued.token,
    });
  });

  app.get('/api/accounting/team', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'admin_only');
    if (!auth) return;

    const teamRes = await fsRunDeepQuery<
      AccountingTeamMember & { passwordSalt?: string; passwordHash?: string; proofKeyHash?: string }
    >(deps, auth.fbToken, 'accounting_team', { limit: 200 });

    if (!teamRes.ok) {
      res.status(502).json({ error: 'Unable to load accounting & CA users.' });
      return;
    }

    const sanitized: AccountingTeamMember[] = teamRes.docs.map((m) => ({
      id: m.id,
      name: m.name,
      email: m.email,
      role: m.role,
      active: Boolean(m.active),
      createdBy: m.createdBy,
      createdAt: m.createdAt,
      updatedAt: m.updatedAt,
    }));
    res.json({ members: sanitized });
  });

  app.post('/api/accounting/team', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'admin_only');
    if (!auth) return;

    const { name, email, password, role } = (req.body || {}) as {
      name?: unknown;
      email?: unknown;
      password?: unknown;
      role?: unknown;
    };

    const cleanName = typeof name === 'string' ? name.trim().slice(0, 100) : '';
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase().slice(0, 160) : '';
    const cleanPassword = typeof password === 'string' ? password.trim() : '';
    const allowedRoles: AdminRole[] = ['admin', 'manager', 'accounting_staff', 'ca_reviewer'];
    const targetRole: AdminRole = allowedRoles.includes(role as AdminRole)
      ? (role as AdminRole)
      : 'accounting_staff';

    if (!cleanName || !cleanEmail || cleanPassword.length < 8) {
      res.status(400).json({
        error: 'Name, login email/username, and a password of at least 8 characters are required.',
      });
      return;
    }

    const memberId = `tm_${crypto.createHash('sha256').update(cleanEmail).digest('hex').slice(0, 16)}`;
    const passwordSalt = crypto.randomBytes(16).toString('hex');
    const passwordHash = crypto.scryptSync(cleanPassword, passwordSalt, 32).toString('hex');
    const proofKeyHash = crypto.randomBytes(24).toString('hex');
    const nowIso = new Date().toISOString();

    const existing = await fsGetDeepDoc(deps, auth.fbToken, `accounting_team/${encodeURIComponent(memberId)}`);
    const { docRoot } = deps.getFirestorePaths();

    const record = {
      id: memberId,
      name: cleanName,
      email: cleanEmail,
      role: targetRole,
      active: true,
      passwordSalt,
      passwordHash,
      proofKeyHash,
      createdBy: auth.session.uid,
      createdAt: existing.ok && existing.data?.createdAt ? existing.data.createdAt : nowIso,
      updatedAt: nowIso,
    };

    const writes: Array<Record<string, unknown>> = [
      {
        currentDocument: existing.ok ? { exists: true } : { exists: false },
        update: {
          name: `${docRoot}/accounting_team/${memberId}`,
          fields: toFsFields(record),
        },
      },
      appendAuditWrite(
        deps,
        createAuditEntry({
          actorUid: auth.session.uid,
          actorName: auth.session.displayName || 'Admin',
          actorRole: auth.session.role,
          module: 'accounting_settings',
          action: existing.ok ? 'UPDATE_ACCOUNTING_TEAM_USER' : 'CREATE_ACCOUNTING_TEAM_USER',
          entityType: 'accounting_team',
          entityId: memberId,
          afterValue: { name: cleanName, email: cleanEmail, role: targetRole, active: true },
        })
      ),
    ];

    const commitRes = await fsCommitDeepWrites(deps, auth.fbToken, writes);
    if (!commitRes.ok) {
      res.status(502).json({ error: commitRes.error || 'Unable to save team user.' });
      return;
    }

    res.json({
      ok: true,
      member: {
        id: memberId,
        name: cleanName,
        email: cleanEmail,
        role: targetRole,
        active: true,
        createdBy: record.createdBy,
        createdAt: record.createdAt,
        updatedAt: nowIso,
      },
    });
  });

  app.delete('/api/accounting/team/:memberId', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'admin_only');
    if (!auth) return;

    const memberId = req.params.memberId;
    if (!SAFE_ID_REGEX.test(memberId)) {
      res.status(400).json({ error: 'Invalid memberId' });
      return;
    }
    const existing = await fsGetDeepDoc<Record<string, unknown>>(
      deps,
      auth.fbToken,
      `accounting_team/${encodeURIComponent(memberId)}`
    );
    if (!existing.ok || !existing.data) {
      res.status(404).json({ error: 'Team member not found.' });
      return;
    }

    const { docRoot } = deps.getFirestorePaths();
    const nowIso = new Date().toISOString();
    const commitRes = await fsCommitDeepWrites(deps, auth.fbToken, [
      {
        currentDocument: { exists: true },
        updateMask: { fieldPaths: ['active', 'updatedAt'] },
        update: {
          name: `${docRoot}/accounting_team/${memberId}`,
          fields: toFsFields({ active: false, updatedAt: nowIso }),
        },
      },
      appendAuditWrite(
        deps,
        createAuditEntry({
          actorUid: auth.session.uid,
          actorName: auth.session.displayName || 'Admin',
          actorRole: auth.session.role,
          module: 'accounting_settings',
          action: 'DEACTIVATE_ACCOUNTING_TEAM_USER',
          entityType: 'accounting_team',
          entityId: memberId,
          beforeValue: { active: true, email: existing.data.email },
          afterValue: { active: false },
        })
      ),
    ]);

    if (!commitRes.ok) {
      res.status(502).json({ error: commitRes.error || 'Unable to deactivate team user.' });
      return;
    }
    res.json({ ok: true });
  });

  // --------------------------------------------------------------------------
  // 2. Untouched Document Vault (Chunked Firestore storage for Bills, Receipts, PDFs)
  // --------------------------------------------------------------------------

  app.post('/api/accounting/documents/upload', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'ca_allowed_write');
    if (!auth) return;

    const { fileName, mimeType, base64Data, category } = (req.body || {}) as {
      fileName?: unknown;
      mimeType?: unknown;
      base64Data?: unknown;
      category?: unknown;
    };

    const allowedCategories: AccountingDocumentRecord['category'][] = [
      'purchase_bill',
      'expense_receipt',
      'ca_report_original',
      'ca_report_reviewed',
      'clarification_attachment',
    ];
    const cleanCategory: AccountingDocumentRecord['category'] = allowedCategories.includes(
      category as AccountingDocumentRecord['category']
    )
      ? (category as AccountingDocumentRecord['category'])
      : 'purchase_bill';

    if (
      auth.session.role === 'ca_reviewer' &&
      cleanCategory !== 'ca_report_reviewed' &&
      cleanCategory !== 'clarification_attachment'
    ) {
      res.status(403).json({
        error: 'CA Reviewer can only upload signed/reviewed CA report PDFs or clarification attachments.',
      });
      return;
    }

    const cleanFileName = sanitizeFileName(typeof fileName === 'string' ? fileName : 'document');
    const cleanMime = typeof mimeType === 'string' ? mimeType.trim() : 'application/octet-stream';
    const rawBase64 = typeof base64Data === 'string'
      ? base64Data.replace(/^data:[^;]+;base64,/, '').trim()
      : '';

    if (!rawBase64) {
      res.status(400).json({ error: 'File base64Data is required.' });
      return;
    }

    const buffer = Buffer.from(rawBase64, 'base64');
    const validation = validateVaultMagicBytes(cleanFileName, cleanMime, buffer);
    if (validation.ok === false) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    const docId = `doc_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const chunks: string[] = [];
    for (let offset = 0; offset < rawBase64.length; offset += CHUNK_CHAR_SIZE) {
      chunks.push(rawBase64.slice(offset, offset + CHUNK_CHAR_SIZE));
    }

    const nowIso = new Date().toISOString();
    const docMeta: AccountingDocumentRecord = {
      docId,
      fileName: cleanFileName,
      mimeType: validation.mimeType,
      fileSize: buffer.length,
      sha256,
      category: cleanCategory,
      chunkCount: chunks.length,
      uploadedBy: auth.session.uid,
      uploadedByRole: auth.session.role,
      locked: false,
      createdAt: nowIso,
    };

    const { docRoot } = deps.getFirestorePaths();
    const writes: Array<Record<string, unknown>> = [
      {
        currentDocument: { exists: false },
        update: {
          name: `${docRoot}/accounting_documents/${docId}`,
          fields: toFsFields(docMeta as unknown as Record<string, unknown>),
        },
      },
      ...chunks.map((chunkStr, idx) => ({
        currentDocument: { exists: false },
        update: {
          name: `${docRoot}/accounting_documents/${docId}/chunks/chunk_${idx}`,
          fields: toFsFields({
            docId,
            index: idx,
            data: chunkStr,
          }),
        },
      })),
    ];

    const commitRes = await fsCommitDeepWrites(deps, auth.fbToken, writes);
    if (!commitRes.ok) {
      res.status(502).json({ error: commitRes.error || 'Unable to store document in vault.' });
      return;
    }

    res.json({ ok: true, document: docMeta });
  });

  app.get('/api/accounting/documents/:docId/download', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'read');
    if (!auth) return;

    const docId = req.params.docId;
    if (!SAFE_ID_REGEX.test(docId)) {
      res.status(400).json({ error: 'Invalid document ID.' });
      return;
    }

    const [metaRes, chunksRes] = await Promise.all([
      fsGetDeepDoc<AccountingDocumentRecord>(
        deps,
        auth.fbToken,
        `accounting_documents/${encodeURIComponent(docId)}`
      ),
      fsRunDeepQuery<{ docId: string; index: number; data: string }>(
        deps,
        auth.fbToken,
        'chunks',
        { parentRelativePath: `accounting_documents/${docId}`, limit: 50 }
      ),
    ]);

    if (!metaRes.ok || !metaRes.data) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    if (!chunksRes.ok || chunksRes.docs.length === 0) {
      res.status(404).json({ error: 'Document chunks not found.' });
      return;
    }

    const ordered = [...chunksRes.docs].sort((a, b) => Number(a.index) - Number(b.index));
    const joined = ordered.map((c) => c.data || '').join('');
    const buffer = Buffer.from(joined, 'base64');

    const inline = req.query.inline === '1' || req.query.inline === 'true';
    const disposition = inline ? 'inline' : 'attachment';
    const safeName = sanitizeFileName(metaRes.data.fileName || `${docId}.bin`);

    res.setHeader('Content-Type', metaRes.data.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buffer);
  });

  // --------------------------------------------------------------------------
  // 3. Gemini Document OCR for Purchase Bills (Real extraction, zero hallucination)
  // --------------------------------------------------------------------------

  app.post('/api/accounting/purchase-bills/ocr', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'write');
    if (!auth) return;

    const geminiApiKey =
      process.env.OCR_API_KEY?.trim() ||
      process.env.GEMINI_API_KEY?.trim() ||
      process.env.GOOGLE_API_KEY?.trim();
    if (!geminiApiKey) {
      res.status(503).json({
        error:
          'OCR service unavailable: OCR_API_KEY / GEMINI_API_KEY is not configured on the server. Enter bill values manually after checking the original uploaded invoice.',
      });
      return;
    }

    const { documentId, base64Data, mimeType } = (req.body || {}) as {
      documentId?: unknown;
      base64Data?: unknown;
      mimeType?: unknown;
    };

    let rawBase64 = typeof base64Data === 'string'
      ? base64Data.replace(/^data:[^;]+;base64,/, '').trim()
      : '';
    let resolvedMime = typeof mimeType === 'string' ? mimeType.toLowerCase().split(';')[0].trim() : '';
    if (resolvedMime === 'image/jpg') resolvedMime = 'image/jpeg';

    if (!rawBase64 && typeof documentId === 'string' && SAFE_ID_REGEX.test(documentId)) {
      const [metaRes, chunksRes] = await Promise.all([
        fsGetDeepDoc<AccountingDocumentRecord>(
          deps,
          auth.fbToken,
          `accounting_documents/${encodeURIComponent(documentId)}`
        ),
        fsRunDeepQuery<{ index: number; data: string }>(deps, auth.fbToken, 'chunks', {
          parentRelativePath: `accounting_documents/${documentId}`,
          limit: 50,
        }),
      ]);
      if (metaRes.ok && metaRes.data && chunksRes.ok && chunksRes.docs.length > 0) {
        resolvedMime = metaRes.data.mimeType;
        rawBase64 = [...chunksRes.docs]
          .sort((a, b) => Number(a.index) - Number(b.index))
          .map((c) => c.data || '')
          .join('');
      }
    }

    if (!rawBase64 || !resolvedMime) {
      res.status(400).json({ error: 'Uploaded invoice document or image data is required for OCR.' });
      return;
    }

    const allowedOcrMimes = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
    if (!allowedOcrMimes.has(resolvedMime)) {
      res.status(400).json({ error: 'OCR supports PDF, JPG, JPEG, PNG, and WEBP documents only.' });
      return;
    }

    const normalizeOcrDateStrict = (raw: unknown): string => {
      if (typeof raw !== 'string') return '';
      const s = raw.trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
      const dmy = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
      if (dmy) {
        const day = Number(dmy[1]);
        const month = Number(dmy[2]);
        const year = Number(dmy[3]);
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 2000 && year <= 2099) {
          return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        }
      }
      return '';
    };

    const normalizeConfidence = (raw: unknown): 'high' | 'medium' | 'low' | 'missing' => {
      if (typeof raw === 'string') {
        const v = raw.trim().toLowerCase();
        if (v === 'high' || v === 'medium' || v === 'low' || v === 'missing') return v;
        const n = Number(v);
        if (Number.isFinite(n)) {
          if (n >= 0.85) return 'high';
          if (n >= 0.5) return 'medium';
          if (n > 0) return 'low';
          return 'missing';
        }
      } else if (typeof raw === 'number' && Number.isFinite(raw)) {
        if (raw >= 0.85) return 'high';
        if (raw >= 0.5) return 'medium';
        if (raw > 0) return 'low';
        return 'missing';
      }
      return 'low';
    };

    try {
      const { GoogleGenAI, ThinkingLevel, Type } = await loadGenAiModule();
      const ai = new GoogleGenAI({
        apiKey: geminiApiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const prompt = `You are a strict Indian GST accounting OCR extractor for ZAIKORA KITCHENS (Karnataka, state code 29).
Analyze this purchase bill / supplier invoice (PDF or image) and extract ONLY values clearly printed on the document.
CRITICAL ACCURACY RULES:
1. NEVER guess, hallucinate, or invent any GSTIN, invoice number, date, quantity, tax rate, HSN, or amount.
2. If any field is illegible, cut off, or not printed on the document, leave it empty string "" (or 0 for numbers) and set its confidence to "missing" or "low".
3. Format invoiceDate as YYYY-MM-DD if clearly readable (converting DD/MM/YYYY or DD-MM-YYYY), otherwise leave empty "" and add a warning.
4. Set gstClassification to one of: "taxable", "exempt", "nil_rated", "non_gst".
5. Set invoiceType to one of: "tax_invoice", "bill_of_supply", "credit_note", "debit_note", "cash_memo", "other".
6. Set paymentStatus to one of: "paid", "partial", "unpaid" only if clearly shown on the bill, otherwise "unpaid".
7. Set each confidence value strictly to one of: "high", "medium", "low", "missing".
8. List any unclear, handwritten, smudged, or mismatched totals under warnings.`;

      const isTransientOcrError = (err: unknown): boolean => {
        const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
        return (
          msg.includes('503') ||
          msg.includes('429') ||
          msg.includes('unavailable') ||
          msg.includes('high demand') ||
          msg.includes('resource_exhausted') ||
          msg.includes('rate limit') ||
          msg.includes('timeout') ||
          msg.includes('econnreset')
        );
      };

      const ocrRequestBody = {
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType: resolvedMime,
                  data: rawBase64,
                },
              },
            ],
          },
        ],
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              supplierName: { type: Type.STRING },
              supplierGstin: { type: Type.STRING },
              supplierAddress: { type: Type.STRING },
              supplierState: { type: Type.STRING },
              supplierContact: { type: Type.STRING },
              invoiceNumber: { type: Type.STRING },
              invoiceDate: { type: Type.STRING },
              invoiceType: { type: Type.STRING },
              poReference: { type: Type.STRING },
              invoiceDescription: { type: Type.STRING },
              taxableAmount: { type: Type.NUMBER },
              discountTotal: { type: Type.NUMBER },
              gstRateSummary: { type: Type.NUMBER },
              cgstAmount: { type: Type.NUMBER },
              sgstAmount: { type: Type.NUMBER },
              igstAmount: { type: Type.NUMBER },
              otherCharges: { type: Type.NUMBER },
              totalAmount: { type: Type.NUMBER },
              paymentMethod: { type: Type.STRING },
              paymentStatus: { type: Type.STRING },
              amountPaid: { type: Type.NUMBER },
              paymentReference: { type: Type.STRING },
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    itemName: { type: Type.STRING },
                    description: { type: Type.STRING },
                    hsnOrSac: { type: Type.STRING },
                    quantity: { type: Type.NUMBER },
                    unit: { type: Type.STRING },
                    unitPrice: { type: Type.NUMBER },
                    discount: { type: Type.NUMBER },
                    taxableValue: { type: Type.NUMBER },
                    gstClassification: { type: Type.STRING },
                    gstRate: { type: Type.NUMBER },
                    cgstAmount: { type: Type.NUMBER },
                    sgstAmount: { type: Type.NUMBER },
                    igstAmount: { type: Type.NUMBER },
                    lineTotal: { type: Type.NUMBER },
                  },
                },
              },
              confidences: {
                type: Type.OBJECT,
                properties: {
                  supplierName: { type: Type.STRING, enum: ['high', 'medium', 'low', 'missing'] },
                  supplierGstin: { type: Type.STRING, enum: ['high', 'medium', 'low', 'missing'] },
                  invoiceNumber: { type: Type.STRING, enum: ['high', 'medium', 'low', 'missing'] },
                  invoiceDate: { type: Type.STRING, enum: ['high', 'medium', 'low', 'missing'] },
                  items: { type: Type.STRING, enum: ['high', 'medium', 'low', 'missing'] },
                  taxableAmount: { type: Type.STRING, enum: ['high', 'medium', 'low', 'missing'] },
                  gstAmounts: { type: Type.STRING, enum: ['high', 'medium', 'low', 'missing'] },
                  totalAmount: { type: Type.STRING, enum: ['high', 'medium', 'low', 'missing'] },
                },
              },
              warnings: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
          },
        },
      };

      const candidateModels = ['gemini-4-hydrogen', 'gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;
      let result: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;
      let usedModel: string = candidateModels[0];
      let lastErr: unknown = null;

      for (let attempt = 0; attempt < candidateModels.length; attempt += 1) {
        const model = candidateModels[attempt];
        try {
          result = await ai.models.generateContent({
            model,
            ...ocrRequestBody,
          });
          usedModel = model;
          break;
        } catch (attemptErr) {
          lastErr = attemptErr;
          if (!isTransientOcrError(attemptErr) || attempt === candidateModels.length - 1) {
            throw attemptErr;
          }
          await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
        }
      }

      if (!result) {
        throw lastErr || new Error('OCR model invocation failed.');
      }

      const parsed = JSON.parse(result.text || '{}') as Record<string, unknown>;
      const supplierGstin = normalizeGstin(typeof parsed.supplierGstin === 'string' ? parsed.supplierGstin : '');
      const stateCodeFromGstin = getGstinStateCode(supplierGstin);
      const supplierState = typeof parsed.supplierState === 'string' ? parsed.supplierState.trim() : '';
      const supplierStateCode = stateCodeFromGstin || resolveStateCodeByName(supplierState) || '29';

      const settings = await getAccountingSettingsOrDefault(deps, auth.fbToken);
      const supplyType = determineSupplyType(settings.stateCode || '29', supplierStateCode, 'taxable');

      const rawItems = Array.isArray(parsed.items) ? (parsed.items as Array<Partial<PurchaseBillItemLine>>) : [];
      const normalizedItems = rawItems.map((it, idx) =>
        recalculatePurchaseLine(
          {
            ...it,
            id: `ocr_line_${idx + 1}`,
            preserveExplicitTax: true,
          },
          supplyType
        )
      );

      // Run duplicate detection & ITC preview against real database records
      const [existingBillsRes, suppliersRes] = await Promise.all([
        fsRunDeepQuery<PurchaseBillRecord>(deps, auth.fbToken, 'purchase_bills', { limit: 1000 }),
        fsRunDeepQuery<SupplierRecord>(deps, auth.fbToken, 'suppliers', { limit: 500 }),
      ]);

      const invoiceDateClean = normalizeOcrDateStrict(parsed.invoiceDate);
      const sumItemsTaxable = round2(normalizedItems.reduce((s, i) => s + i.taxableValue, 0));
      const sumItemsCgst = round2(normalizedItems.reduce((s, i) => s + i.cgstAmount, 0));
      const sumItemsSgst = round2(normalizedItems.reduce((s, i) => s + i.sgstAmount, 0));
      const sumItemsIgst = round2(normalizedItems.reduce((s, i) => s + i.igstAmount, 0));

      const rawTaxable = round2(parsed.taxableAmount);
      const rawCgst = round2(parsed.cgstAmount);
      const rawSgst = round2(parsed.sgstAmount);
      const rawIgst = round2(parsed.igstAmount);
      const otherCharges = round2(parsed.otherCharges);
      const taxableAmount = rawTaxable > 0 ? rawTaxable : sumItemsTaxable;
      const cgstAmount = rawCgst > 0 ? rawCgst : sumItemsCgst;
      const sgstAmount = rawSgst > 0 ? rawSgst : sumItemsSgst;
      const igstAmount = rawIgst > 0 ? rawIgst : sumItemsIgst;
      const rawTotal = round2(parsed.totalAmount);
      const totalAmount =
        rawTotal > 0 ? rawTotal : round2(taxableAmount + cgstAmount + sgstAmount + igstAmount + otherCharges);

      const rawConf =
        parsed.confidences && typeof parsed.confidences === 'object'
          ? (parsed.confidences as Record<string, unknown>)
          : {};
      const ocrConfidences: Record<string, 'high' | 'medium' | 'low' | 'missing'> = {
        supplierName: normalizeConfidence(rawConf.supplierName),
        supplierGstin: normalizeConfidence(rawConf.supplierGstin),
        invoiceNumber: normalizeConfidence(rawConf.invoiceNumber),
        invoiceDate: normalizeConfidence(rawConf.invoiceDate),
        items: normalizeConfidence(rawConf.items),
        taxableAmount: normalizeConfidence(rawConf.taxableAmount),
        gstAmounts: normalizeConfidence(rawConf.gstAmounts),
        totalAmount: normalizeConfidence(rawConf.totalAmount),
      };

      const extractedPayload = {
        supplierName: typeof parsed.supplierName === 'string' ? parsed.supplierName.trim() : '',
        supplierGstin,
        supplierAddress: typeof parsed.supplierAddress === 'string' ? parsed.supplierAddress.trim() : '',
        supplierState: supplierState || (supplierStateCode === '29' ? 'Karnataka' : ''),
        supplierStateCode,
        supplierContact: typeof parsed.supplierContact === 'string' ? parsed.supplierContact.trim() : '',
        invoiceNumber: typeof parsed.invoiceNumber === 'string' ? parsed.invoiceNumber.trim() : '',
        invoiceDate: invoiceDateClean,
        invoiceType: typeof parsed.invoiceType === 'string' ? parsed.invoiceType : 'tax_invoice',
        poReference: typeof parsed.poReference === 'string' ? parsed.poReference.trim() : '',
        invoiceDescription: typeof parsed.invoiceDescription === 'string' ? parsed.invoiceDescription.trim() : '',
        supplyType,
        items: normalizedItems,
        taxableAmount,
        discountTotal: round2(parsed.discountTotal),
        gstRateSummary: round2(parsed.gstRateSummary || (normalizedItems[0]?.gstRate ?? 0)),
        cgstAmount,
        sgstAmount,
        igstAmount,
        otherCharges,
        totalAmount,
        paymentMethod: typeof parsed.paymentMethod === 'string' ? parsed.paymentMethod.trim() : '',
        paymentStatus:
          parsed.paymentStatus === 'paid' || parsed.paymentStatus === 'partial'
            ? parsed.paymentStatus
            : 'unpaid',
        amountPaid: round2(parsed.amountPaid),
        paymentReference: typeof parsed.paymentReference === 'string' ? parsed.paymentReference.trim() : '',
        ocrConfidences,
        ocrWarnings: Array.isArray(parsed.warnings)
          ? parsed.warnings.map((w) => String(w))
          : [],
      };

      const duplicateWarning = existingBillsRes.ok
        ? findDuplicatePurchaseBill(extractedPayload, existingBillsRes.docs)
        : null;

      const itcPreview = evaluatePurchaseBillItc(
        extractedPayload as unknown as Partial<PurchaseBillRecord>,
        suppliersRes.ok ? suppliersRes.docs : [],
        existingBillsRes.ok ? existingBillsRes.docs : []
      );

      res.json({
        ok: true,
        ocrProvider: usedModel,
        extracted: extractedPayload,
        duplicateWarning,
        itcPreview,
      });
    } catch (err) {
      res.status(502).json({
        error: `OCR extraction failed: ${err instanceof Error ? err.message : 'Unable to parse document'}. Please verify and fill fields manually.`,
      });
    }
  });

  // --------------------------------------------------------------------------
  // 4. Consolidated Bootstrap & Dashboard Overview
  // --------------------------------------------------------------------------

  app.get('/api/accounting/overview', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'read');
    if (!auth) return;

    const preset = (typeof req.query.preset === 'string' ? req.query.preset : 'this_month') as PeriodPreset;
    const customStart = typeof req.query.start === 'string' ? req.query.start : undefined;
    const customEnd = typeof req.query.end === 'string' ? req.query.end : undefined;
    const { start, end, label } = resolvePeriodRange(preset, customStart, customEnd);

    const [
      settings,
      purchaseBillsRes,
      purchaseRegisterRes,
      salesRegisterRes,
      expensesRes,
      suppliersRes,
      inventoryRes,
      ledgerRes,
      recipesRes,
      gstAdjRes,
      reportsRes,
      clarificationsRes,
      auditLogsRes,
      foodMenuRes,
      cakeMenuRes,
    ] = await Promise.all([
      getAccountingSettingsOrDefault(deps, auth.fbToken),
      fsRunDeepQuery<PurchaseBillRecord>(deps, auth.fbToken, 'purchase_bills', { limit: 1000 }),
      fsRunDeepQuery<PurchaseRegisterEntry>(deps, auth.fbToken, 'purchase_register', { limit: 1000 }),
      fsRunDeepQuery<SalesRegisterEntry>(deps, auth.fbToken, 'sales_register', { limit: 1000 }),
      fsRunDeepQuery<ExpenseRecord>(deps, auth.fbToken, 'accounting_expenses', { limit: 1000 }),
      fsRunDeepQuery<SupplierRecord>(deps, auth.fbToken, 'suppliers', { limit: 500 }),
      fsRunDeepQuery<RawInventoryItem>(deps, auth.fbToken, 'accounting_inventory', { limit: 500 }),
      fsRunDeepQuery<RawInventoryLedgerEntry>(deps, auth.fbToken, 'accounting_inventory_ledger', { limit: 1000 }),
      fsRunDeepQuery<ProductRecipe>(deps, auth.fbToken, 'product_recipes', { limit: 300 }),
      fsRunDeepQuery<GstAdjustmentRecord>(deps, auth.fbToken, 'gst_adjustments', { limit: 500 }),
      fsRunDeepQuery<CaReportRecord>(deps, auth.fbToken, 'ca_reports', { limit: 200 }),
      fsRunDeepQuery<CaClarificationRecord>(deps, auth.fbToken, 'ca_clarifications', { limit: 500 }),
      fsRunDeepQuery<AccountingAuditLogRecord>(deps, auth.fbToken, 'accounting_audit_logs', { limit: 500 }),
      fsRunDeepQuery<Record<string, unknown>>(deps, auth.fbToken, 'food_menu', { limit: 300 }),
      fsRunDeepQuery<Record<string, unknown>>(deps, auth.fbToken, 'cake_menu', { limit: 300 }),
    ]);

    const purchaseBills = (purchaseBillsRes.ok ? purchaseBillsRes.docs : [])
      .filter((b) => b.status !== 'deleted')
      .sort((a, b) => String(b.uploadedAt || '').localeCompare(String(a.uploadedAt || '')));
    const purchaseRegister = (purchaseRegisterRes.ok ? purchaseRegisterRes.docs : []).sort((a, b) =>
      String(b.invoiceDate || '').localeCompare(String(a.invoiceDate || ''))
    );
    const salesRegister = (salesRegisterRes.ok ? salesRegisterRes.docs : []).sort((a, b) =>
      String(b.orderDate || '').localeCompare(String(a.orderDate || ''))
    );
    const expenses = (expensesRes.ok ? expensesRes.docs : []).sort((a, b) =>
      String(b.date || '').localeCompare(String(a.date || ''))
    );
    const suppliers = (suppliersRes.ok ? suppliersRes.docs : []).sort((a, b) =>
      String(a.name || '').localeCompare(String(b.name || ''))
    );
    const inventoryItems = (inventoryRes.ok ? inventoryRes.docs : []).sort((a, b) =>
      String(a.name || '').localeCompare(String(b.name || ''))
    );
    const inventoryLedger = (ledgerRes.ok ? ledgerRes.docs : []).sort((a, b) =>
      String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
    );
    const recipes = recipesRes.ok ? recipesRes.docs : [];
    const gstAdjustments = (gstAdjRes.ok ? gstAdjRes.docs : []).sort((a, b) =>
      String(b.date || '').localeCompare(String(a.date || ''))
    );
    const caReports = (reportsRes.ok ? reportsRes.docs : []).sort((a, b) =>
      String(b.generatedAt || '').localeCompare(String(a.generatedAt || ''))
    );
    const clarifications = (clarificationsRes.ok ? clarificationsRes.docs : []).sort((a, b) =>
      String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
    );
    const auditLogs = (auditLogsRes.ok ? auditLogsRes.docs : []).sort((a, b) =>
      String(b.timestamp || '').localeCompare(String(a.timestamp || ''))
    );

    const lowStockMenuCount = [
      ...(foodMenuRes.ok ? foodMenuRes.docs : []),
      ...(cakeMenuRes.ok ? cakeMenuRes.docs : []),
    ].filter((item) => {
      if (item.stockMode !== 'limited') return false;
      const qty = Number(item.stockQuantity ?? 0);
      const thresh = Number(item.lowStockThreshold ?? 5);
      return qty <= thresh || item.soldOut === true;
    }).length;

    const metrics = aggregateDashboardMetrics({
      periodStart: start,
      periodEnd: end,
      sales: salesRegister,
      purchaseBills,
      purchaseRegister,
      expenses,
      gstAdjustments,
      inventoryItems,
      inventoryLedger,
      clarifications,
      lowStockMenuCount,
      settings,
    });

    const gstSummary = buildGstWorkingSummaries({
      periodStart: start,
      periodEnd: end,
      sales: salesRegister,
      purchaseRegister,
      expenses,
      gstAdjustments,
    });

    const reconciliationWarnings = buildReconciliationCheck({
      periodStart: start,
      periodEnd: end,
      purchaseBills,
      purchaseRegister,
      inventoryItems,
      clarifications,
      settings,
    });

    // Strict CA privacy: redact customer phone from CA summary if present
    const scopedSales =
      auth.session.role === 'ca_reviewer'
        ? salesRegister.map((s) => ({
            ...s,
            customerSummary: s.customerSummary.replace(/\(\+?\d[\d\s-]{6,}\)/g, '').trim() || 'Online Customer',
          }))
        : salesRegister;

    res.json({
      role: auth.session.role,
      period: { preset, start, end, label },
      settings,
      metrics,
      gstSummary,
      reconciliationWarnings,
      purchaseBills,
      purchaseRegister,
      salesRegister: scopedSales,
      expenses,
      suppliers,
      inventoryItems,
      inventoryLedger,
      recipes,
      gstAdjustments,
      caReports,
      clarifications,
      auditLogs,
    });
  });

  // --------------------------------------------------------------------------
  // 5. Purchase Bills CRUD, Verification, Replace, Soft Delete, Duplicate Override & Approval
  // --------------------------------------------------------------------------

  app.post('/api/accounting/purchase-bills', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'write');
    if (!auth) return;

    const body = (req.body || {}) as Partial<PurchaseBillRecord>;
    if (!body.documentId || !SAFE_ID_REGEX.test(body.documentId)) {
      res.status(400).json({ error: 'Valid uploaded bill documentId is required.' });
      return;
    }

    const [settings, existingBillsRes, suppliersRes] = await Promise.all([
      getAccountingSettingsOrDefault(deps, auth.fbToken),
      fsRunDeepQuery<PurchaseBillRecord>(deps, auth.fbToken, 'purchase_bills', { limit: 1000 }),
      fsRunDeepQuery<SupplierRecord>(deps, auth.fbToken, 'suppliers', { limit: 500 }),
    ]);

    const existingBills = existingBillsRes.ok ? existingBillsRes.docs : [];
    const suppliers = suppliersRes.ok ? suppliersRes.docs : [];

    const supplierGstin = normalizeGstin(body.supplierGstin);
    const stateCodeFromGstin = getGstinStateCode(supplierGstin);
    const supplierState = (body.supplierState || '').trim();
    const supplierStateCode =
      (body.supplierStateCode || '').trim() ||
      stateCodeFromGstin ||
      resolveStateCodeByName(supplierState) ||
      settings.stateCode ||
      '29';

    const supplyType = determineSupplyType(settings.stateCode || '29', supplierStateCode, 'taxable');
    const items = Array.isArray(body.items)
      ? body.items.map((it, idx) =>
          recalculatePurchaseLine(
            { ...it, id: it.id || `item_${idx + 1}`, preserveExplicitTax: true },
            supplyType
          )
        )
      : [];

    const invoiceDate = body.invoiceDate ? extractDateOnly(body.invoiceDate) : '';
    const fy = invoiceDate
      ? getFinancialYearForDate(invoiceDate, settings.financialYearStartMonth || 4)
      : getFinancialYearForDate(toIstDateStr(), settings.financialYearStartMonth || 4);

    const calcTaxable =
      body.taxableAmount !== undefined && Number(body.taxableAmount) > 0
        ? round2(body.taxableAmount)
        : items.length > 0
          ? round2(items.reduce((s, i) => s + i.taxableValue, 0))
          : round2(body.taxableAmount);
    const calcCgst =
      body.cgstAmount !== undefined && Number(body.cgstAmount) > 0
        ? round2(body.cgstAmount)
        : items.length > 0
          ? round2(items.reduce((s, i) => s + i.cgstAmount, 0))
          : round2(body.cgstAmount);
    const calcSgst =
      body.sgstAmount !== undefined && Number(body.sgstAmount) > 0
        ? round2(body.sgstAmount)
        : items.length > 0
          ? round2(items.reduce((s, i) => s + i.sgstAmount, 0))
          : round2(body.sgstAmount);
    const calcIgst =
      body.igstAmount !== undefined && Number(body.igstAmount) > 0
        ? round2(body.igstAmount)
        : items.length > 0
          ? round2(items.reduce((s, i) => s + i.igstAmount, 0))
          : round2(body.igstAmount);
    const otherCharges = round2(body.otherCharges);
    const totalAmount = round2(
      body.totalAmount !== undefined && Number(body.totalAmount) > 0
        ? body.totalAmount
        : calcTaxable + calcCgst + calcSgst + calcIgst + otherCharges
    );
    const amountPaid = round2(body.amountPaid);
    const outstandingAmount = round2(Math.max(0, totalAmount - amountPaid));
    const paymentStatus =
      body.paymentStatus === 'paid' || amountPaid >= totalAmount && totalAmount > 0
        ? 'paid'
        : amountPaid > 0
          ? 'partial'
          : 'unpaid';

    const billId = `pb_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const nowIso = new Date().toISOString();

    const candidate: PurchaseBillRecord = {
      billId,
      documentId: body.documentId,
      fileName: sanitizeFileName(body.fileName || 'purchase_bill'),
      fileMimeType: body.fileMimeType || 'application/octet-stream',
      fileSize: Number(body.fileSize || 0),
      uploadedAt: nowIso,
      uploadedBy: auth.session.uid,
      status: body.status === 'pending_verification' ? 'pending_verification' : 'uploaded',
      supplierId: body.supplierId,
      supplierName: (body.supplierName || '').trim(),
      supplierGstin,
      supplierAddress: (body.supplierAddress || '').trim(),
      supplierState: supplierState || (supplierStateCode === '29' ? 'Karnataka' : ''),
      supplierStateCode,
      supplierContact: (body.supplierContact || '').trim(),
      invoiceNumber: (body.invoiceNumber || '').trim(),
      invoiceDate,
      financialYear: fy,
      invoiceType: body.invoiceType || 'tax_invoice',
      poReference: (body.poReference || '').trim(),
      invoiceDescription: (body.invoiceDescription || '').trim(),
      supplyType,
      items,
      taxableAmount: calcTaxable,
      discountTotal: round2(body.discountTotal),
      gstRateSummary: round2(body.gstRateSummary || (items[0]?.gstRate ?? 0)),
      cgstAmount: calcCgst,
      sgstAmount: calcSgst,
      igstAmount: calcIgst,
      otherCharges,
      totalAmount,
      paymentMethod: (body.paymentMethod || 'UPI / Bank Transfer').trim(),
      paymentStatus,
      amountPaid,
      outstandingAmount,
      paymentReference: (body.paymentReference || '').trim(),
      ocrExtracted: Boolean(body.ocrExtracted),
      ocrProvider: body.ocrProvider,
      ocrWarnings: body.ocrWarnings || [],
      ocrConfidences: body.ocrConfidences || {},
      ocrRawNotes: body.ocrRawNotes,
      duplicateWarning: findDuplicatePurchaseBill({ ...body, billId }, existingBills),
      itcStatus: 'needs_review',
      itcFlags: [],
      itcVerifiedByCa: false,
      addItemsToInventory: Boolean(body.addItemsToInventory),
      inventorySynced: false,
      updatedAt: nowIso,
      updatedBy: auth.session.uid,
    };

    const itcEval = evaluatePurchaseBillItc(candidate, suppliers, existingBills);
    candidate.itcStatus = itcEval.itcStatus;
    candidate.itcFlags = itcEval.itcFlags;

    const { docRoot } = deps.getFirestorePaths();
    const writes = [
      {
        currentDocument: { exists: false },
        update: {
          name: `${docRoot}/purchase_bills/${billId}`,
          fields: toFsFields(candidate as unknown as Record<string, unknown>),
        },
      },
      appendAuditWrite(
        deps,
        createAuditEntry({
          actorUid: auth.session.uid,
          actorName: auth.session.displayName || 'Admin',
          actorRole: auth.session.role,
          module: 'purchase_bills',
          action: 'UPLOAD_PURCHASE_BILL',
          entityType: 'purchase_bills',
          entityId: billId,
          afterValue: {
            fileName: candidate.fileName,
            supplierName: candidate.supplierName,
            invoiceNumber: candidate.invoiceNumber,
            totalAmount: candidate.totalAmount,
          },
        })
      ),
    ];

    const commitRes = await fsCommitDeepWrites(deps, auth.fbToken, writes);
    if (!commitRes.ok) {
      res.status(502).json({ error: commitRes.error || 'Unable to save purchase bill.' });
      return;
    }

    res.json({ ok: true, bill: candidate });
  });

  app.patch('/api/accounting/purchase-bills/:billId', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'write');
    if (!auth) return;

    const billId = req.params.billId;
    if (!SAFE_ID_REGEX.test(billId)) {
      res.status(400).json({ error: 'Invalid billId' });
      return;
    }

    const existingRes = await fsGetDeepDoc<PurchaseBillRecord>(
      deps,
      auth.fbToken,
      `purchase_bills/${encodeURIComponent(billId)}`
    );
    if (!existingRes.ok || !existingRes.data) {
      res.status(404).json({ error: 'Purchase bill not found.' });
      return;
    }

    const prev = existingRes.data;
    if (prev.status === 'approved') {
      res.status(409).json({
        error: 'Approved purchase bills are locked. Make permitted audited corrections from the Purchase Register.',
      });
      return;
    }
    if (prev.status === 'deleted') {
      res.status(409).json({ error: 'Deleted purchase bills cannot be edited.' });
      return;
    }

    const body = (req.body || {}) as Partial<PurchaseBillRecord>;
    const [settings, allBillsRes, suppliersRes] = await Promise.all([
      getAccountingSettingsOrDefault(deps, auth.fbToken),
      fsRunDeepQuery<PurchaseBillRecord>(deps, auth.fbToken, 'purchase_bills', { limit: 1000 }),
      fsRunDeepQuery<SupplierRecord>(deps, auth.fbToken, 'suppliers', { limit: 500 }),
    ]);

    const supplierGstin = normalizeGstin(body.supplierGstin ?? prev.supplierGstin);
    const stateCodeFromGstin = getGstinStateCode(supplierGstin);
    const supplierState = (body.supplierState ?? prev.supplierState ?? '').trim();
    const supplierStateCode =
      (body.supplierStateCode ?? '').trim() ||
      stateCodeFromGstin ||
      resolveStateCodeByName(supplierState) ||
      prev.supplierStateCode ||
      settings.stateCode ||
      '29';
    const supplyType = determineSupplyType(settings.stateCode || '29', supplierStateCode, 'taxable');

    const items = Array.isArray(body.items)
      ? body.items.map((it, idx) =>
          recalculatePurchaseLine(
            { ...it, id: it.id || `item_${idx + 1}`, preserveExplicitTax: true },
            supplyType
          )
        )
      : prev.items || [];

    const invoiceDate = body.invoiceDate !== undefined
      ? (body.invoiceDate ? extractDateOnly(body.invoiceDate) : '')
      : prev.invoiceDate;
    const fy = invoiceDate
      ? getFinancialYearForDate(invoiceDate, settings.financialYearStartMonth || 4)
      : prev.financialYear;

    const itemTaxableSum = round2(items.reduce((s, i) => s + i.taxableValue, 0));
    const itemCgstSum = round2(items.reduce((s, i) => s + i.cgstAmount, 0));
    const itemSgstSum = round2(items.reduce((s, i) => s + i.sgstAmount, 0));
    const itemIgstSum = round2(items.reduce((s, i) => s + i.igstAmount, 0));

    const taxableAmount =
      body.taxableAmount !== undefined
        ? round2(body.taxableAmount)
        : items.length > 0
          ? itemTaxableSum
          : round2(prev.taxableAmount);
    const cgstAmount =
      body.cgstAmount !== undefined
        ? round2(body.cgstAmount)
        : items.length > 0
          ? itemCgstSum
          : round2(prev.cgstAmount);
    const sgstAmount =
      body.sgstAmount !== undefined
        ? round2(body.sgstAmount)
        : items.length > 0
          ? itemSgstSum
          : round2(prev.sgstAmount);
    const igstAmount =
      body.igstAmount !== undefined
        ? round2(body.igstAmount)
        : items.length > 0
          ? itemIgstSum
          : round2(prev.igstAmount);
    const otherCharges = round2(body.otherCharges ?? prev.otherCharges);
    const totalAmount = round2(
      body.totalAmount !== undefined
        ? body.totalAmount
        : taxableAmount + cgstAmount + sgstAmount + igstAmount + otherCharges
    );
    const amountPaid = round2(body.amountPaid ?? prev.amountPaid);
    const outstandingAmount = round2(Math.max(0, totalAmount - amountPaid));
    const paymentStatus =
      body.paymentStatus ||
      (amountPaid >= totalAmount && totalAmount > 0 ? 'paid' : amountPaid > 0 ? 'partial' : 'unpaid');

    const nowIso = new Date().toISOString();
    const updated: PurchaseBillRecord = {
      ...prev,
      ...body,
      billId,
      documentId: body.documentId && SAFE_ID_REGEX.test(body.documentId) ? body.documentId : prev.documentId,
      fileName: body.fileName ? sanitizeFileName(body.fileName) : prev.fileName,
      supplierGstin,
      supplierState,
      supplierStateCode,
      supplyType,
      invoiceDate,
      financialYear: fy,
      items,
      taxableAmount,
      cgstAmount,
      sgstAmount,
      igstAmount,
      otherCharges,
      totalAmount,
      amountPaid,
      outstandingAmount,
      paymentStatus,
      status: prev.status === 'uploaded' ? 'pending_verification' : (body.status || prev.status),
      updatedAt: nowIso,
      updatedBy: auth.session.uid,
    };

    const existingBills = allBillsRes.ok ? allBillsRes.docs : [];
    const suppliers = suppliersRes.ok ? suppliersRes.docs : [];
    updated.duplicateWarning = findDuplicatePurchaseBill(updated, existingBills);
    const itcEval = evaluatePurchaseBillItc(updated, suppliers, existingBills);
    updated.itcStatus = itcEval.itcStatus;
    updated.itcFlags = itcEval.itcFlags;

    const { docRoot } = deps.getFirestorePaths();
    const commitRes = await fsCommitDeepWrites(deps, auth.fbToken, [
      {
        currentDocument: { exists: true },
        update: {
          name: `${docRoot}/purchase_bills/${billId}`,
          fields: toFsFields(updated as unknown as Record<string, unknown>),
        },
      },
      appendAuditWrite(
        deps,
        createAuditEntry({
          actorUid: auth.session.uid,
          actorName: auth.session.displayName || 'Admin',
          actorRole: auth.session.role,
          module: 'purchase_bills',
          action:
            body.documentId && body.documentId !== prev.documentId
              ? 'REPLACE_UNAPPROVED_BILL_FILE'
              : 'UPDATE_UNAPPROVED_BILL_FIELDS',
          entityType: 'purchase_bills',
          entityId: billId,
          beforeValue: {
            documentId: prev.documentId,
            invoiceNumber: prev.invoiceNumber,
            totalAmount: prev.totalAmount,
          },
          afterValue: {
            documentId: updated.documentId,
            invoiceNumber: updated.invoiceNumber,
            totalAmount: updated.totalAmount,
          },
        })
      ),
    ]);

    if (!commitRes.ok) {
      res.status(502).json({ error: commitRes.error || 'Unable to update purchase bill.' });
      return;
    }

    res.json({ ok: true, bill: updated });
  });

  app.post('/api/accounting/purchase-bills/:billId/delete', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'write');
    if (!auth) return;

    const billId = req.params.billId;
    const { reason } = (req.body || {}) as { reason?: unknown };
    const cleanReason = typeof reason === 'string' ? reason.trim().slice(0, 300) : '';
    if (cleanReason.length < 3) {
      res.status(400).json({ error: 'A recorded deletion reason (at least 3 characters) is mandatory.' });
      return;
    }

    const existingRes = await fsGetDeepDoc<PurchaseBillRecord>(
      deps,
      auth.fbToken,
      `purchase_bills/${encodeURIComponent(billId)}`
    );
    if (!existingRes.ok || !existingRes.data) {
      res.status(404).json({ error: 'Purchase bill not found.' });
      return;
    }
    if (existingRes.data.status === 'approved') {
      res.status(409).json({
        error: 'Approved purchase bills cannot be deleted. Use credit/debit note adjustments instead.',
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const updated: PurchaseBillRecord = {
      ...existingRes.data,
      status: 'deleted',
      deleteReason: cleanReason,
      deletedBy: auth.session.uid,
      deletedAt: nowIso,
      updatedAt: nowIso,
      updatedBy: auth.session.uid,
    };

    const { docRoot } = deps.getFirestorePaths();
    const commitRes = await fsCommitDeepWrites(deps, auth.fbToken, [
      {
        currentDocument: { exists: true },
        update: {
          name: `${docRoot}/purchase_bills/${billId}`,
          fields: toFsFields(updated as unknown as Record<string, unknown>),
        },
      },
      appendAuditWrite(
        deps,
        createAuditEntry({
          actorUid: auth.session.uid,
          actorName: auth.session.displayName || 'Admin',
          actorRole: auth.session.role,
          module: 'purchase_bills',
          action: 'DELETE_UNAPPROVED_BILL',
          entityType: 'purchase_bills',
          entityId: billId,
          reason: cleanReason,
          beforeValue: { fileName: existingRes.data.fileName, invoiceNumber: existingRes.data.invoiceNumber },
          afterValue: { status: 'deleted' },
        })
      ),
    ]);

    if (!commitRes.ok) {
      res.status(502).json({ error: commitRes.error || 'Unable to delete purchase bill.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/accounting/purchase-bills/:billId/approve', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'write');
    if (!auth) return;

    const billId = req.params.billId;
    if (!SAFE_ID_REGEX.test(billId)) {
      res.status(400).json({ error: 'Invalid billId' });
      return;
    }

    const { duplicateOverrideReason, addItemsToInventory } = (req.body || {}) as {
      duplicateOverrideReason?: unknown;
      addItemsToInventory?: unknown;
    };

    const existingRes = await fsGetDeepDoc<PurchaseBillRecord>(
      deps,
      auth.fbToken,
      `purchase_bills/${encodeURIComponent(billId)}`
    );
    if (!existingRes.ok || !existingRes.data) {
      res.status(404).json({ error: 'Purchase bill not found.' });
      return;
    }
    const bill = existingRes.data;
    if (bill.status === 'approved') {
      res.status(409).json({ error: 'This purchase bill is already approved.' });
      return;
    }
    if (bill.status === 'deleted') {
      res.status(409).json({ error: 'Cannot approve a deleted purchase bill.' });
      return;
    }
    if (!bill.supplierName.trim() || !bill.invoiceNumber.trim() || !bill.invoiceDate.trim()) {
      res.status(400).json({
        error: 'Supplier Name, Invoice Number, and Invoice Date must be verified before approval.',
      });
      return;
    }

    const [settings, allBillsRes, suppliersRes, invRes, vaultDocRes] = await Promise.all([
      getAccountingSettingsOrDefault(deps, auth.fbToken),
      fsRunDeepQuery<PurchaseBillRecord>(deps, auth.fbToken, 'purchase_bills', { limit: 1000 }),
      fsRunDeepQuery<SupplierRecord>(deps, auth.fbToken, 'suppliers', { limit: 500 }),
      fsRunDeepQuery<RawInventoryItem>(deps, auth.fbToken, 'accounting_inventory', { limit: 500 }),
      bill.documentId && SAFE_ID_REGEX.test(bill.documentId)
        ? fsGetDeepDoc<AccountingDocumentRecord>(
            deps,
            auth.fbToken,
            `accounting_documents/${encodeURIComponent(bill.documentId)}`
          )
        : Promise.resolve({ ok: false, status: 404, data: null }),
    ]);

    const existingBills = allBillsRes.ok ? allBillsRes.docs : [];
    const suppliers = suppliersRes.ok ? suppliersRes.docs : [];
    const dup = findDuplicatePurchaseBill(bill, existingBills);
    const cleanOverrideReason =
      typeof duplicateOverrideReason === 'string' ? duplicateOverrideReason.trim() : '';

    if (dup && cleanOverrideReason.length < 5) {
      res.status(409).json({
        duplicateDetected: true,
        duplicateWarning: dup,
        error: `Duplicate invoice warning (${dup.matchReason}). Review previously saved invoice ${dup.matchedInvoiceNumber} or provide an authorised override reason (min 5 characters).`,
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const { docRoot } = deps.getFirestorePaths();
    const writes: Array<Record<string, unknown>> = [];

    // 1. Upsert Supplier Master
    const matchedSupplier = suppliers.find(
      (s) =>
        (bill.supplierGstin && normalizeGstin(s.gstin) === normalizeGstin(bill.supplierGstin)) ||
        s.name.trim().toLowerCase() === bill.supplierName.trim().toLowerCase()
    );
    const supplierId =
      matchedSupplier?.id ||
      `sup_${crypto.createHash('sha256').update(bill.supplierGstin || bill.supplierName.toLowerCase()).digest('hex').slice(0, 12)}`;

    const supplierPayload: SupplierRecord = {
      id: supplierId,
      name: bill.supplierName.trim(),
      gstin: normalizeGstin(bill.supplierGstin) || matchedSupplier?.gstin || '',
      address: bill.supplierAddress || matchedSupplier?.address || '',
      stateName: bill.supplierState || matchedSupplier?.stateName || 'Karnataka',
      stateCode: bill.supplierStateCode || matchedSupplier?.stateCode || '29',
      contactPhone: bill.supplierContact || matchedSupplier?.contactPhone || '',
      contactEmail: matchedSupplier?.contactEmail || '',
      category: matchedSupplier?.category || 'Raw Ingredients',
      active: true,
      createdAt: matchedSupplier?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    writes.push({
      currentDocument: matchedSupplier ? { exists: true } : { exists: false },
      update: {
        name: `${docRoot}/suppliers/${supplierId}`,
        fields: toFsFields(supplierPayload as unknown as Record<string, unknown>),
      },
    });

    // Lock document in vault if metadata document exists
    if (vaultDocRes.ok && bill.documentId) {
      writes.push({
        currentDocument: { exists: true },
        updateMask: { fieldPaths: ['locked'] },
        update: {
          name: `${docRoot}/accounting_documents/${bill.documentId}`,
          fields: toFsFields({ locked: true }),
        },
      });
    }

    const itcEval = evaluatePurchaseBillItc(bill, suppliers, existingBills);
    const totalGst = round2(bill.cgstAmount + bill.sgstAmount + bill.igstAmount);
    const approvedBill: PurchaseBillRecord = {
      ...bill,
      supplierId,
      status: 'approved',
      duplicateWarning: dup,
      ...(dup
        ? {
            duplicateOverrideReason: cleanOverrideReason,
            duplicateOverriddenBy: auth.session.uid,
            duplicateOverriddenAt: nowIso,
          }
        : {}),
      itcStatus: itcEval.itcStatus,
      itcFlags: itcEval.itcFlags,
      addItemsToInventory: Boolean(addItemsToInventory ?? bill.addItemsToInventory),
      inventorySynced: Boolean(addItemsToInventory ?? bill.addItemsToInventory) && bill.items.length > 0,
      approvedAt: nowIso,
      approvedBy: auth.session.uid,
      updatedAt: nowIso,
      updatedBy: auth.session.uid,
    };

    writes.push({
      currentDocument: { exists: true },
      update: {
        name: `${docRoot}/purchase_bills/${billId}`,
        fields: toFsFields(approvedBill as unknown as Record<string, unknown>),
      },
    });

    // 2. Create immutable Purchase Register entry
    const registerId = `preg_${billId}`;
    const regEntry: PurchaseRegisterEntry = {
      registerId,
      billId,
      documentId: bill.documentId,
      fileName: bill.fileName,
      supplierId,
      supplierName: bill.supplierName,
      supplierGstin: bill.supplierGstin,
      supplierState: bill.supplierState,
      supplierStateCode: bill.supplierStateCode,
      invoiceNumber: bill.invoiceNumber,
      invoiceDate: extractDateOnly(bill.invoiceDate),
      financialYear: getFinancialYearForDate(bill.invoiceDate, settings.financialYearStartMonth || 4),
      monthKey: getMonthKey(bill.invoiceDate),
      supplyType: bill.supplyType,
      itemsSummary:
        bill.items.length > 0
          ? bill.items.map((i) => `${i.itemName} (${i.quantity} ${i.unit})`).join(', ').slice(0, 300)
          : bill.invoiceDescription || 'Purchase Bill',
      items: bill.items,
      taxableAmount: bill.taxableAmount,
      discountTotal: bill.discountTotal,
      gstRate: bill.gstRateSummary,
      cgstAmount: bill.cgstAmount,
      sgstAmount: bill.sgstAmount,
      igstAmount: bill.igstAmount,
      totalGst,
      otherCharges: bill.otherCharges,
      totalAmount: bill.totalAmount,
      paymentStatus: bill.paymentStatus,
      amountPaid: bill.amountPaid,
      outstandingAmount: bill.outstandingAmount,
      verificationStatus: 'verified',
      itcStatus: itcEval.itcStatus,
      itcEligibleAmount: itcEval.itcStatus === 'eligible' ? totalGst : 0,
      itcIneligibleAmount: itcEval.itcStatus === 'eligible' ? 0 : totalGst,
      itcVerifiedByCa: false,
      itcFlags: itcEval.itcFlags,
      approvedBy: auth.session.uid,
      approvedAt: nowIso,
      updatedAt: nowIso,
      updatedBy: auth.session.uid,
    };

    writes.push({
      currentDocument: { exists: false },
      update: {
        name: `${docRoot}/purchase_register/${registerId}`,
        fields: toFsFields(regEntry as unknown as Record<string, unknown>),
      },
    });

    // 3. Optional Stock-In to Raw Inventory + Cost Update
    const shouldStockIn = Boolean(addItemsToInventory ?? bill.addItemsToInventory);
    if (shouldStockIn && bill.items.length > 0) {
      const existingInv = new Map((invRes.ok ? invRes.docs : []).map((i) => [i.itemId, i]));
      const byNameInv = new Map(
        (invRes.ok ? invRes.docs : []).map((i) => [`${i.name.trim().toLowerCase()}|${i.unit.trim().toLowerCase()}`, i])
      );

      for (const line of bill.items) {
        if (!line.itemName || line.quantity <= 0) continue;
        const unitPrice = line.quantity > 0 ? round2(line.taxableValue / line.quantity) : round2(line.unitPrice);
        const matchedInv =
          (line.inventoryItemId && existingInv.get(line.inventoryItemId)) ||
          byNameInv.get(`${line.itemName.trim().toLowerCase()}|${(line.unit || 'pcs').trim().toLowerCase()}`);

        const invId =
          matchedInv?.itemId ||
          `inv_${crypto.createHash('sha256').update(`${line.itemName.toLowerCase()}_${line.unit.toLowerCase()}`).digest('hex').slice(0, 12)}`;

        const prevStock = round2(matchedInv?.currentStock || 0);
        const newStock = round2(prevStock + line.quantity);
        const prevCostQty = matchedInv?.hasReliableCost ? prevStock : 0;
        const prevAvg = matchedInv?.hasReliableCost ? matchedInv.averageCostPerUnit || 0 : 0;
        const nextAvgCost =
          prevCostQty + line.quantity > 0
            ? round2((prevCostQty * prevAvg + line.quantity * unitPrice) / (prevCostQty + line.quantity))
            : unitPrice;

        const nextInv: RawInventoryItem = {
          itemId: invId,
          name: matchedInv?.name || line.itemName,
          category: matchedInv?.category || 'Ingredients & Supplies',
          unit: matchedInv?.unit || line.unit || 'pcs',
          openingStock: matchedInv?.openingStock ?? 0,
          purchasedQty: round2((matchedInv?.purchasedQty || 0) + line.quantity),
          usedQty: matchedInv?.usedQty ?? 0,
          wastageQty: matchedInv?.wastageQty ?? 0,
          adjustmentQty: matchedInv?.adjustmentQty ?? 0,
          currentStock: newStock,
          minStockThreshold: matchedInv?.minStockThreshold ?? 5,
          lastCostPerUnit: unitPrice > 0 ? unitPrice : matchedInv?.lastCostPerUnit,
          averageCostPerUnit: nextAvgCost > 0 ? nextAvgCost : matchedInv?.averageCostPerUnit,
          hasReliableCost: unitPrice > 0 || Boolean(matchedInv?.hasReliableCost),
          active: true,
          updatedAt: nowIso,
          updatedBy: auth.session.uid,
        };
        existingInv.set(invId, nextInv);

        writes.push({
          currentDocument: matchedInv ? { exists: true } : { exists: false },
          update: {
            name: `${docRoot}/accounting_inventory/${invId}`,
            fields: toFsFields(nextInv as unknown as Record<string, unknown>),
          },
        });

        const ledgerId = `led_${billId}_${line.id}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
        const ledger: RawInventoryLedgerEntry = {
          ledgerId,
          itemId: invId,
          itemName: nextInv.name,
          unit: nextInv.unit,
          action: 'purchase_in',
          deltaQty: line.quantity,
          previousStock: prevStock,
          newStock,
          unitCost: unitPrice,
          totalCost: round2(line.taxableValue),
          referenceType: 'purchase_bill',
          referenceId: billId,
          reason: `Approved Purchase Bill ${bill.invoiceNumber} (${bill.supplierName})`,
          actorUid: auth.session.uid,
          createdAt: nowIso,
        };
        writes.push({
          currentDocument: { exists: false },
          update: {
            name: `${docRoot}/accounting_inventory_ledger/${ledgerId}`,
            fields: toFsFields(ledger as unknown as Record<string, unknown>),
          },
        });
      }
    }

    if (dup) {
      writes.push(
        appendAuditWrite(
          deps,
          createAuditEntry({
            actorUid: auth.session.uid,
            actorName: auth.session.displayName || 'Admin',
            actorRole: auth.session.role,
            module: 'purchase_bills',
            action: 'DUPLICATE_BILL_OVERRIDE',
            entityType: 'purchase_bills',
            entityId: billId,
            reason: cleanOverrideReason,
            metadata: dup as unknown as Record<string, unknown>,
          })
        )
      );
    }

    writes.push(
      appendAuditWrite(
        deps,
        createAuditEntry({
          actorUid: auth.session.uid,
          actorName: auth.session.displayName || 'Admin',
          actorRole: auth.session.role,
          module: 'purchase_bills',
          action: 'APPROVE_PURCHASE_BILL',
          entityType: 'purchase_bills',
          entityId: billId,
          afterValue: {
            registerId,
            invoiceNumber: bill.invoiceNumber,
            totalAmount: bill.totalAmount,
            itcStatus: itcEval.itcStatus,
          },
        })
      )
    );

    const commitRes = await fsCommitDeepWrites(deps, auth.fbToken, writes);
    if (!commitRes.ok) {
      res.status(502).json({ error: commitRes.error || 'Unable to approve purchase bill.' });
      return;
    }

    res.json({ ok: true, bill: approvedBill, registerEntry: regEntry });
  });

  // --------------------------------------------------------------------------
  // 6. Purchase Register Correction (Audited, Never Silent) & CA ITC Verification
  // --------------------------------------------------------------------------

  app.patch('/api/accounting/purchase-register/:registerId', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'write');
    if (!auth) return;

    const registerId = req.params.registerId;
    if (!SAFE_ID_REGEX.test(registerId)) {
      res.status(400).json({ error: 'Invalid registerId' });
      return;
    }

    const body = (req.body || {}) as {
      paymentStatus?: unknown;
      amountPaid?: unknown;
      itcStatus?: unknown;
      itcVerifiedByCa?: unknown;
      reason?: unknown;
    };
    const cleanReason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (cleanReason.length < 3) {
      res.status(400).json({ error: 'A correction reason (min 3 chars) is required for approved accounting entries.' });
      return;
    }

    const existingRes = await fsGetDeepDoc<PurchaseRegisterEntry>(
      deps,
      auth.fbToken,
      `purchase_register/${encodeURIComponent(registerId)}`
    );
    if (!existingRes.ok || !existingRes.data) {
      res.status(404).json({ error: 'Purchase register entry not found.' });
      return;
    }
    const prev = existingRes.data;
    const nowIso = new Date().toISOString();

    const amountPaid = body.amountPaid !== undefined ? round2(body.amountPaid) : prev.amountPaid;
    const outstandingAmount = round2(Math.max(0, prev.totalAmount - amountPaid));
    const paymentStatus =
      body.paymentStatus === 'paid' || body.paymentStatus === 'partial' || body.paymentStatus === 'unpaid'
        ? body.paymentStatus
        : amountPaid >= prev.totalAmount && prev.totalAmount > 0
          ? 'paid'
          : amountPaid > 0
            ? 'partial'
            : 'unpaid';

    const itcStatus =
      body.itcStatus === 'eligible' || body.itcStatus === 'ineligible' || body.itcStatus === 'needs_review'
        ? body.itcStatus
        : prev.itcStatus;

    const updated: PurchaseRegisterEntry = {
      ...prev,
      paymentStatus,
      amountPaid,
      outstandingAmount,
      itcStatus,
      itcEligibleAmount: itcStatus === 'eligible' ? prev.totalGst : 0,
      itcIneligibleAmount: itcStatus === 'eligible' ? 0 : prev.totalGst,
      itcVerifiedByCa:
        typeof body.itcVerifiedByCa === 'boolean' ? body.itcVerifiedByCa : prev.itcVerifiedByCa,
      verificationStatus: 'corrected',
      updatedAt: nowIso,
      updatedBy: auth.session.uid,
    };

    const { docRoot } = deps.getFirestorePaths();
    const commitRes = await fsCommitDeepWrites(deps, auth.fbToken, [
      {
        currentDocument: { exists: true },
        update: {
          name: `${docRoot}/purchase_register/${registerId}`,
          fields: toFsFields(updated as unknown as Record<string, unknown>),
        },
      },
      appendAuditWrite(
        deps,
        createAuditEntry({
          actorUid: auth.session.uid,
          actorName: auth.session.displayName || 'Admin',
          actorRole: auth.session.role,
          module: 'purchase_register',
          action: 'CORRECT_PURCHASE_REGISTER_ENTRY',
          entityType: 'purchase_register',
          entityId: registerId,
          reason: cleanReason,
          beforeValue: {
            paymentStatus: prev.paymentStatus,
            amountPaid: prev.amountPaid,
            itcStatus: prev.itcStatus,
            itcEligibleAmount: prev.itcEligibleAmount,
          },
          afterValue: {
            paymentStatus: updated.paymentStatus,
            amountPaid: updated.amountPaid,
            itcStatus: updated.itcStatus,
            itcEligibleAmount: updated.itcEligibleAmount,
          },
        })
      ),
    ]);

    if (!commitRes.ok) {
      res.status(502).json({ error: commitRes.error || 'Unable to update purchase register entry.' });
      return;
    }
    res.json({ ok: true, entry: updated });
  });

  // --------------------------------------------------------------------------
  // 7. Sales Register Backfill / Historical Sync
  // --------------------------------------------------------------------------

  app.post('/api/accounting/sales/sync-historical', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'write');
    if (!auth) return;

    const [ordersRes, existingSalesRes] = await Promise.all([
      fsRunDeepQuery<OrderRecord>(deps, auth.fbToken, 'orders', { limit: 1000 }),
      fsRunDeepQuery<SalesRegisterEntry>(deps, auth.fbToken, 'sales_register', { limit: 1000 }),
    ]);

    if (!ordersRes.ok) {
      res.status(502).json({ error: 'Unable to load customer orders for sync.' });
      return;
    }

    const existingIds = new Set((existingSalesRes.ok ? existingSalesRes.docs : []).map((s) => s.salesId));
    let newlySynced = 0;
    let creditNotesCreated = 0;

    for (const order of ordersRes.docs) {
      const pStatus = String(order.paymentStatus || '').toLowerCase();
      if (!order.orderId) continue;

      if (
        pStatus === 'successful' ||
        pStatus === 'verified' ||
        pStatus === 'refund_processing' ||
        pStatus === 'refunded'
      ) {
        if (!existingIds.has(order.orderId)) {
          const r = await syncVerifiedOrderToSalesRegister({
            deps,
            bearerToken: auth.fbToken,
            orderId: order.orderId,
            actorUid: auth.session.uid,
          });
          if (r.synced) newlySynced += 1;
        }
        if (
          (pStatus === 'refunded' || pStatus === 'refund_processing' || order.status === 'REFUNDED' || order.status === 'REJECTED') &&
          !existingIds.has(`CN_${order.orderId}`)
        ) {
          const cnRes = await syncRefundCreditNoteToSalesRegister({
            deps,
            bearerToken: auth.fbToken,
            orderId: order.orderId,
            refundAmount: order.refundAmount || order.finalAmount,
            refundId: order.refundId,
            reason: order.rejectionReason || 'Historical refunded order sync',
            orderStatus: order.status,
            paymentStatus: order.paymentStatus,
            actorUid: auth.session.uid,
          });
          if (cnRes.synced) creditNotesCreated += 1;
        }
      }
    }

    res.json({ ok: true, newlySynced, creditNotesCreated });
  });

  // --------------------------------------------------------------------------
  // 8. Expenses Management
  // --------------------------------------------------------------------------

  app.post('/api/accounting/expenses', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'write');
    if (!auth) return;

    const body = (req.body || {}) as Partial<ExpenseRecord>;
    if (!body.categoryId || !body.categoryName || !body.vendorName?.trim()) {
      res.status(400).json({ error: 'Category and Vendor/Payee name are required.' });
      return;
    }
    const settings = await getAccountingSettingsOrDefault(deps, auth.fbToken);
    const dateStr = extractDateOnly(body.date);
    const amountBeforeGst = round2(body.amountBeforeGst);
    const gstApplicable = Boolean(body.gstApplicable);
    const gstRate = gstApplicable ? round2(body.gstRate) : 0;
    const gstClassification = gstApplicable ? (body.gstClassification || 'taxable') : 'non_gst';
    const vendorStateCode = getGstinStateCode(body.vendorGstin) || settings.stateCode || '29';
    const supplyType = determineSupplyType(settings.stateCode || '29', vendorStateCode, gstClassification);

    let cgstAmount = gstApplicable && gstRate > 0 ? round2(body.cgstAmount) : 0;
    let sgstAmount = gstApplicable && gstRate > 0 ? round2(body.sgstAmount) : 0;
    let igstAmount = gstApplicable && gstRate > 0 ? round2(body.igstAmount) : 0;
    if (gstApplicable && gstRate > 0) {
      const expectedTax = round2((amountBeforeGst * gstRate) / 100);
      const providedTax = round2(cgstAmount + sgstAmount + igstAmount);
      const wrongStateSplit =
        supplyType === 'inter_state'
          ? cgstAmount > 0 || sgstAmount > 0
          : igstAmount > 0;
      if (providedTax === 0 || wrongStateSplit || Math.abs(providedTax - expectedTax) > 0.5) {
        if (supplyType === 'inter_state') {
          cgstAmount = 0;
          sgstAmount = 0;
          igstAmount = expectedTax;
        } else {
          cgstAmount = round2(expectedTax / 2);
          sgstAmount = round2(expectedTax - cgstAmount);
          igstAmount = 0;
        }
      }
    }

    const totalAmount = round2(amountBeforeGst + cgstAmount + sgstAmount + igstAmount);
    const nowIso = new Date().toISOString();
    const isEdit = Boolean(body.expenseId && SAFE_ID_REGEX.test(body.expenseId));
    const expenseId = isEdit ? String(body.expenseId) : `exp_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

    const prevRes = isEdit
      ? await fsGetDeepDoc<ExpenseRecord>(deps, auth.fbToken, `accounting_expenses/${encodeURIComponent(expenseId)}`)
      : null;

    const record: ExpenseRecord = {
      expenseId,
      date: dateStr,
      monthKey: getMonthKey(dateStr),
      financialYear: getFinancialYearForDate(dateStr, settings.financialYearStartMonth || 4),
      categoryId: body.categoryId,
      categoryName: body.categoryName.trim(),
      vendorName: body.vendorName.trim(),
      vendorGstin: normalizeGstin(body.vendorGstin) || '',
      description: (body.description || '').trim(),
      paymentMethod: (body.paymentMethod || 'UPI').trim(),
      paymentStatus: body.paymentStatus || 'paid',
      paymentReference: (body.paymentReference || '').trim(),
      amountBeforeGst,
      gstApplicable,
      gstClassification,
      gstRate,
      cgstAmount,
      sgstAmount,
      igstAmount,
      totalAmount,
      itcEligible: Boolean(body.itcEligible) && gstApplicable && Boolean(normalizeGstin(body.vendorGstin)),
      documentId: body.documentId,
      documentFileName: body.documentFileName,
      createdBy: prevRes?.data?.createdBy || auth.session.uid,
      createdAt: prevRes?.data?.createdAt || nowIso,
      updatedBy: auth.session.uid,
      updatedAt: nowIso,
    };

    const { docRoot } = deps.getFirestorePaths();
    const commitRes = await fsCommitDeepWrites(deps, auth.fbToken, [
      {
        currentDocument: prevRes?.ok ? { exists: true } : { exists: false },
        update: {
          name: `${docRoot}/accounting_expenses/${expenseId}`,
          fields: toFsFields(record as unknown as Record<string, unknown>),
        },
      },
      appendAuditWrite(
        deps,
        createAuditEntry({
          actorUid: auth.session.uid,
          actorName: auth.session.displayName || 'Admin',
          actorRole: auth.session.role,
          module: 'expenses',
          action: prevRes?.ok ? 'UPDATE_EXPENSE' : 'CREATE_EXPENSE',
          entityType: 'accounting_expenses',
          entityId: expenseId,
          beforeValue: prevRes?.data ? { totalAmount: prevRes.data.totalAmount, category: prevRes.data.categoryName } : undefined,
          afterValue: { totalAmount: record.totalAmount, category: record.categoryName, vendor: record.vendorName },
        })
      ),
    ]);

    if (!commitRes.ok) {
      res.status(502).json({ error: commitRes.error || 'Unable to save expense.' });
      return;
    }
    res.json({ ok: true, expense: record });
  });

  // --------------------------------------------------------------------------
  // 9. Suppliers Management
  // --------------------------------------------------------------------------

  app.post('/api/accounting/suppliers', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'write');
    if (!auth) return;

    const body = (req.body || {}) as Partial<SupplierRecord>;
    if (!body.name?.trim()) {
      res.status(400).json({ error: 'Supplier name is required.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const isEdit = Boolean(body.id && SAFE_ID_REGEX.test(body.id));
    const id = isEdit ? String(body.id) : `sup_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const prevRes = isEdit
      ? await fsGetDeepDoc<SupplierRecord>(deps, auth.fbToken, `suppliers/${encodeURIComponent(id)}`)
      : null;

    const cleanGstin = normalizeGstin(body.gstin);
    const stateCode = body.stateCode || getGstinStateCode(cleanGstin) || resolveStateCodeByName(body.stateName) || '29';

    const supplier: SupplierRecord = {
      id,
      name: body.name.trim(),
      gstin: cleanGstin,
      address: (body.address || '').trim(),
      stateName: (body.stateName || (stateCode === '29' ? 'Karnataka' : '')).trim(),
      stateCode,
      contactPhone: (body.contactPhone || '').trim(),
      contactEmail: (body.contactEmail || '').trim(),
      category: (body.category || 'Raw Ingredients').trim(),
      notes: (body.notes || '').trim(),
      active: body.active !== false,
      createdAt: prevRes?.data?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    const { docRoot } = deps.getFirestorePaths();
    const commitRes = await fsCommitDeepWrites(deps, auth.fbToken, [
      {
        currentDocument: prevRes?.ok ? { exists: true } : { exists: false },
        update: {
          name: `${docRoot}/suppliers/${id}`,
          fields: toFsFields(supplier as unknown as Record<string, unknown>),
        },
      },
      appendAuditWrite(
        deps,
        createAuditEntry({
          actorUid: auth.session.uid,
          actorName: auth.session.displayName || 'Admin',
          actorRole: auth.session.role,
          module: 'suppliers',
          action: prevRes?.ok ? 'UPDATE_SUPPLIER' : 'CREATE_SUPPLIER',
          entityType: 'suppliers',
          entityId: id,
          afterValue: { name: supplier.name, gstin: supplier.gstin },
        })
      ),
    ]);

    if (!commitRes.ok) {
      res.status(502).json({ error: commitRes.error || 'Unable to save supplier.' });
      return;
    }
    res.json({ ok: true, supplier });
  });

  // --------------------------------------------------------------------------
  // 10. Raw Inventory, Stock Movements, and Optional Product Recipes
  // --------------------------------------------------------------------------

  app.post('/api/accounting/inventory/items', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'write');
    if (!auth) return;

    const body = (req.body || {}) as Partial<RawInventoryItem>;
    if (!body.name?.trim() || !body.unit?.trim()) {
      res.status(400).json({ error: 'Ingredient/material name and unit are required.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const isEdit = Boolean(body.itemId && SAFE_ID_REGEX.test(body.itemId));
    const itemId = isEdit ? String(body.itemId) : `inv_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const prevRes = isEdit
      ? await fsGetDeepDoc<RawInventoryItem>(deps, auth.fbToken, `accounting_inventory/${encodeURIComponent(itemId)}`)
      : null;

    const openingStock = round2(body.openingStock ?? prevRes?.data?.openingStock ?? 0);
    const lastCostPerUnit = body.lastCostPerUnit !== undefined ? round2(body.lastCostPerUnit) : prevRes?.data?.lastCostPerUnit;
    const hasReliableCost =
      typeof lastCostPerUnit === 'number' && lastCostPerUnit > 0
        ? true
        : Boolean(prevRes?.data?.hasReliableCost);

    const record: RawInventoryItem = {
      itemId,
      name: body.name.trim(),
      category: (body.category || 'Raw Ingredients').trim(),
      unit: body.unit.trim(),
      openingStock,
      purchasedQty: prevRes?.data?.purchasedQty ?? 0,
      usedQty: prevRes?.data?.usedQty ?? 0,
      wastageQty: prevRes?.data?.wastageQty ?? 0,
      adjustmentQty: prevRes?.data?.adjustmentQty ?? 0,
      currentStock: prevRes?.data ? prevRes.data.currentStock : openingStock,
      minStockThreshold: round2(body.minStockThreshold ?? prevRes?.data?.minStockThreshold ?? 5),
      lastCostPerUnit,
      averageCostPerUnit: body.averageCostPerUnit ?? lastCostPerUnit ?? prevRes?.data?.averageCostPerUnit,
      hasReliableCost,
      active: body.active !== false,
      updatedAt: nowIso,
      updatedBy: auth.session.uid,
    };

    const { docRoot } = deps.getFirestorePaths();
    const writes: Array<Record<string, unknown>> = [
      {
        currentDocument: prevRes?.ok ? { exists: true } : { exists: false },
        update: {
          name: `${docRoot}/accounting_inventory/${itemId}`,
          fields: toFsFields(record as unknown as Record<string, unknown>),
        },
      },
    ];

    if (!prevRes?.ok && openingStock > 0) {
      const ledgerId = `led_open_${itemId}`;
      const ledger: RawInventoryLedgerEntry = {
        ledgerId,
        itemId,
        itemName: record.name,
        unit: record.unit,
        action: 'opening_balance',
        deltaQty: openingStock,
        previousStock: 0,
        newStock: openingStock,
        unitCost: lastCostPerUnit,
        totalCost: lastCostPerUnit ? round2(openingStock * lastCostPerUnit) : undefined,
        referenceType: 'manual',
        reason: 'Initial opening stock balance',
        actorUid: auth.session.uid,
        createdAt: nowIso,
      };
      writes.push({
        currentDocument: { exists: false },
        update: {
          name: `${docRoot}/accounting_inventory_ledger/${ledgerId}`,
          fields: toFsFields(ledger as unknown as Record<string, unknown>),
        },
      });
    }

    const commitRes = await fsCommitDeepWrites(deps, auth.fbToken, writes);
    if (!commitRes.ok) {
      res.status(502).json({ error: commitRes.error || 'Unable to save inventory item.' });
      return;
    }
    res.json({ ok: true, item: record });
  });

  app.post('/api/accounting/inventory/adjust', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'write');
    if (!auth) return;

    const { itemId, action, quantity, reason } = (req.body || {}) as {
      itemId?: unknown;
      action?: unknown;
      quantity?: unknown;
      reason?: unknown;
    };
    const cleanReason = typeof reason === 'string' ? reason.trim() : '';
    if (cleanReason.length < 3) {
      res.status(400).json({ error: 'A clear reason (at least 3 characters) is required for inventory adjustments.' });
      return;
    }
    if (typeof itemId !== 'string' || !SAFE_ID_REGEX.test(itemId)) {
      res.status(400).json({ error: 'Valid itemId is required.' });
      return;
    }
    const qty = round2(quantity);
    if (qty === 0) {
      res.status(400).json({ error: 'Adjustment quantity must be non-zero.' });
      return;
    }

    const existingRes = await fsGetDeepDoc<RawInventoryItem>(
      deps,
      auth.fbToken,
      `accounting_inventory/${encodeURIComponent(itemId)}`
    );
    if (!existingRes.ok || !existingRes.data) {
      res.status(404).json({ error: 'Inventory item not found.' });
      return;
    }
    const prev = existingRes.data;
    const validAction: RawInventoryAction =
      action === 'manual_usage' || action === 'wastage' || action === 'purchase_in'
        ? action
        : 'stock_adjustment';

    const deltaQty =
      validAction === 'manual_usage' || validAction === 'wastage'
        ? -Math.abs(qty)
        : validAction === 'purchase_in'
          ? Math.abs(qty)
          : qty;
    const newStock = round2(Math.max(0, prev.currentStock + deltaQty));
    const nowIso = new Date().toISOString();

    const updated: RawInventoryItem = {
      ...prev,
      purchasedQty: validAction === 'purchase_in' ? round2(prev.purchasedQty + Math.abs(qty)) : prev.purchasedQty,
      usedQty: validAction === 'manual_usage' ? round2(prev.usedQty + Math.abs(qty)) : prev.usedQty,
      wastageQty: validAction === 'wastage' ? round2(prev.wastageQty + Math.abs(qty)) : prev.wastageQty,
      adjustmentQty: validAction === 'stock_adjustment' ? round2(prev.adjustmentQty + deltaQty) : prev.adjustmentQty,
      currentStock: newStock,
      updatedAt: nowIso,
      updatedBy: auth.session.uid,
    };

    const unitCost = prev.hasReliableCost ? prev.averageCostPerUnit : undefined;
    const ledgerId = `led_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const ledger: RawInventoryLedgerEntry = {
      ledgerId,
      itemId,
      itemName: prev.name,
      unit: prev.unit,
      action: validAction,
      deltaQty,
      previousStock: prev.currentStock,
      newStock,
      ...(unitCost !== undefined ? { unitCost, totalCost: round2(Math.abs(deltaQty) * unitCost) } : {}),
      referenceType: 'manual',
      reason: cleanReason,
      actorUid: auth.session.uid,
      createdAt: nowIso,
    };

    const { docRoot } = deps.getFirestorePaths();
    const commitRes = await fsCommitDeepWrites(deps, auth.fbToken, [
      {
        currentDocument: { exists: true },
        update: {
          name: `${docRoot}/accounting_inventory/${itemId}`,
          fields: toFsFields(updated as unknown as Record<string, unknown>),
        },
      },
      {
        currentDocument: { exists: false },
        update: {
          name: `${docRoot}/accounting_inventory_ledger/${ledgerId}`,
          fields: toFsFields(ledger as unknown as Record<string, unknown>),
        },
      },
      appendAuditWrite(
        deps,
        createAuditEntry({
          actorUid: auth.session.uid,
          actorName: auth.session.displayName || 'Admin',
          actorRole: auth.session.role,
          module: 'inventory',
          action: `INVENTORY_${validAction.toUpperCase()}`,
          entityType: 'accounting_inventory',
          entityId: itemId,
          reason: cleanReason,
          beforeValue: { currentStock: prev.currentStock },
          afterValue: { currentStock: newStock, deltaQty },
        })
      ),
    ]);

    if (!commitRes.ok) {
      res.status(502).json({ error: commitRes.error || 'Unable to adjust inventory.' });
      return;
    }
    res.json({ ok: true, item: updated, ledger });
  });

  app.post('/api/accounting/recipes', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'write');
    if (!auth) return;

    const body = (req.body || {}) as Partial<ProductRecipe>;
    if (!body.productId || !body.productName || !Array.isArray(body.ingredients)) {
      res.status(400).json({ error: 'Product and ingredient mappings are required.' });
      return;
    }
    const productType = body.productType === 'cake' ? 'cake' : 'food';
    const recipeId = `rec_${productType}_${body.productId}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    const nowIso = new Date().toISOString();

    const prevRes = await fsGetDeepDoc(deps, auth.fbToken, `product_recipes/${encodeURIComponent(recipeId)}`);
    const recipe: ProductRecipe = {
      recipeId,
      productId: body.productId,
      productType,
      productName: body.productName,
      ingredients: body.ingredients.filter((i) => i.inventoryItemId && Number(i.quantityPerOrderUnit) > 0),
      updatedAt: nowIso,
      updatedBy: auth.session.uid,
    };

    const { docRoot } = deps.getFirestorePaths();
    const commitRes = await fsCommitDeepWrites(deps, auth.fbToken, [
      {
        currentDocument: prevRes.ok ? { exists: true } : { exists: false },
        update: {
          name: `${docRoot}/product_recipes/${recipeId}`,
          fields: toFsFields(recipe as unknown as Record<string, unknown>),
        },
      },
    ]);
    if (!commitRes.ok) {
      res.status(502).json({ error: commitRes.error || 'Unable to save recipe.' });
      return;
    }
    res.json({ ok: true, recipe });
  });

  // --------------------------------------------------------------------------
  // 11. GST Adjustments & Credit/Debit Notes
  // --------------------------------------------------------------------------

  app.post('/api/accounting/gst-adjustments', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'write');
    if (!auth) return;

    const body = (req.body || {}) as Partial<GstAdjustmentRecord>;
    if (!body.type || !body.description?.trim()) {
      res.status(400).json({ error: 'Adjustment type and description are required.' });
      return;
    }
    const settings = await getAccountingSettingsOrDefault(deps, auth.fbToken);
    const dateStr = extractDateOnly(body.date);
    const adjustmentId = `gstadj_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const record: GstAdjustmentRecord = {
      adjustmentId,
      date: dateStr,
      financialYear: getFinancialYearForDate(dateStr, settings.financialYearStartMonth || 4),
      monthKey: getMonthKey(dateStr),
      type: body.type,
      description: body.description.trim(),
      referenceNumber: (body.referenceNumber || '').trim(),
      taxableImpact: round2(body.taxableImpact),
      cgstImpact: round2(body.cgstImpact),
      sgstImpact: round2(body.sgstImpact),
      igstImpact: round2(body.igstImpact),
      createdBy: auth.session.uid,
      createdAt: new Date().toISOString(),
    };

    const { docRoot } = deps.getFirestorePaths();
    const commitRes = await fsCommitDeepWrites(deps, auth.fbToken, [
      {
        currentDocument: { exists: false },
        update: {
          name: `${docRoot}/gst_adjustments/${adjustmentId}`,
          fields: toFsFields(record as unknown as Record<string, unknown>),
        },
      },
      appendAuditWrite(
        deps,
        createAuditEntry({
          actorUid: auth.session.uid,
          actorName: auth.session.displayName || 'Admin',
          actorRole: auth.session.role,
          module: 'gst_management',
          action: 'CREATE_GST_ADJUSTMENT',
          entityType: 'gst_adjustments',
          entityId: adjustmentId,
          afterValue: record,
        })
      ),
    ]);
    if (!commitRes.ok) {
      res.status(502).json({ error: commitRes.error || 'Unable to record GST adjustment.' });
      return;
    }
    res.json({ ok: true, adjustment: record });
  });

  // --------------------------------------------------------------------------
  // 12. CA Reports (Save Original Generated PDF Metadata & Reviewed PDF Upload)
  // --------------------------------------------------------------------------

  app.post('/api/accounting/reports', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'write');
    if (!auth) return;

    const body = (req.body || {}) as Partial<CaReportRecord>;
    if (!body.title || !body.periodStart || !body.periodEnd || !body.summarySnapshot) {
      res.status(400).json({ error: 'Report title, period, and summary snapshot are required.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const reportId = `rep_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const reportRefId = body.reportRefId || `ZK-CA-${body.monthKey || getMonthKey(body.periodStart)}-${crypto.randomInt(100, 999)}`;
    const record: CaReportRecord = {
      reportId,
      reportRefId,
      reportType: body.reportType || 'monthly_ca_report',
      title: body.title,
      periodStart: body.periodStart,
      periodEnd: body.periodEnd,
      monthKey: body.monthKey || getMonthKey(body.periodStart),
      financialYear: body.financialYear || getFinancialYearForDate(body.periodStart),
      originalPdfDocId: body.originalPdfDocId,
      originalPdfFileName: body.originalPdfFileName,
      status: 'pending_review',
      reconciliationWarnings: Array.isArray(body.reconciliationWarnings) ? body.reconciliationWarnings : [],
      summarySnapshot: body.summarySnapshot,
      generatedBy: auth.session.uid,
      generatedAt: nowIso,
      updatedAt: nowIso,
    };

    const { docRoot } = deps.getFirestorePaths();
    const commitRes = await fsCommitDeepWrites(deps, auth.fbToken, [
      {
        currentDocument: { exists: false },
        update: {
          name: `${docRoot}/ca_reports/${reportId}`,
          fields: toFsFields(record as unknown as Record<string, unknown>),
        },
      },
      appendAuditWrite(
        deps,
        createAuditEntry({
          actorUid: auth.session.uid,
          actorName: auth.session.displayName || 'Admin',
          actorRole: auth.session.role,
          module: 'ca_reports',
          action: 'GENERATE_CA_REPORT',
          entityType: 'ca_reports',
          entityId: reportId,
          afterValue: { reportRefId, title: record.title, originalPdfDocId: record.originalPdfDocId },
        })
      ),
    ]);

    if (!commitRes.ok) {
      res.status(502).json({ error: commitRes.error || 'Unable to save CA report record.' });
      return;
    }
    res.json({ ok: true, report: record });
  });

  app.post('/api/accounting/reports/:reportId/upload-reviewed', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'ca_allowed_write');
    if (!auth) return;

    const reportId = req.params.reportId;
    if (!SAFE_ID_REGEX.test(reportId)) {
      res.status(400).json({ error: 'Invalid reportId' });
      return;
    }

    const body = (req.body || {}) as {
      reviewedPdfDocId?: unknown;
      reviewedPdfFileName?: unknown;
      status?: unknown;
      caName?: unknown;
      caMembershipNo?: unknown;
      udin?: unknown;
      caComments?: unknown;
    };

    if (typeof body.reviewedPdfDocId !== 'string' || !SAFE_ID_REGEX.test(body.reviewedPdfDocId)) {
      res.status(400).json({ error: 'Valid reviewedPdfDocId from vault is required.' });
      return;
    }

    const existingRes = await fsGetDeepDoc<CaReportRecord>(
      deps,
      auth.fbToken,
      `ca_reports/${encodeURIComponent(reportId)}`
    );
    if (!existingRes.ok || !existingRes.data) {
      res.status(404).json({ error: 'CA report record not found.' });
      return;
    }

    const prev = existingRes.data;
    const allowedStatuses: CaReportStatus[] = [
      'pending_review',
      'verified',
      'clarifications_requested',
      'approved',
    ];
    const nextStatus: CaReportStatus = allowedStatuses.includes(body.status as CaReportStatus)
      ? (body.status as CaReportStatus)
      : 'verified';
    const nowIso = new Date().toISOString();

    const updated: CaReportRecord = {
      ...prev,
      reviewedPdfDocId: body.reviewedPdfDocId,
      reviewedPdfFileName:
        typeof body.reviewedPdfFileName === 'string'
          ? sanitizeFileName(body.reviewedPdfFileName)
          : `CA_Reviewed_${prev.reportRefId}.pdf`,
      reviewedUploadedAt: nowIso,
      reviewedUploadedBy: auth.session.uid,
      status: nextStatus,
      caName: typeof body.caName === 'string' ? body.caName.trim() : prev.caName,
      caMembershipNo:
        typeof body.caMembershipNo === 'string' ? body.caMembershipNo.trim() : prev.caMembershipNo,
      udin: typeof body.udin === 'string' ? body.udin.trim().toUpperCase() : prev.udin,
      caComments: typeof body.caComments === 'string' ? body.caComments.trim() : prev.caComments,
      updatedAt: nowIso,
    };

    const { docRoot } = deps.getFirestorePaths();
    const commitRes = await fsCommitDeepWrites(deps, auth.fbToken, [
      {
        currentDocument: { exists: true },
        updateMask: {
          fieldPaths: [
            'reviewedPdfDocId',
            'reviewedPdfFileName',
            'reviewedUploadedAt',
            'reviewedUploadedBy',
            'status',
            'caName',
            'caMembershipNo',
            'udin',
            'caComments',
            'updatedAt',
          ],
        },
        update: {
          name: `${docRoot}/ca_reports/${reportId}`,
          fields: toFsFields({
            reviewedPdfDocId: updated.reviewedPdfDocId,
            reviewedPdfFileName: updated.reviewedPdfFileName,
            reviewedUploadedAt: updated.reviewedUploadedAt,
            reviewedUploadedBy: updated.reviewedUploadedBy,
            status: updated.status,
            caName: updated.caName || '',
            caMembershipNo: updated.caMembershipNo || '',
            udin: updated.udin || '',
            caComments: updated.caComments || '',
            updatedAt: nowIso,
          }),
        },
      },
      appendAuditWrite(
        deps,
        createAuditEntry({
          actorUid: auth.session.uid,
          actorName: auth.session.displayName || updated.caName || 'CA Reviewer',
          actorRole: auth.session.role,
          module: 'ca_reports',
          action: 'UPLOAD_CA_REVIEWED_REPORT',
          entityType: 'ca_reports',
          entityId: reportId,
          afterValue: {
            reviewedPdfDocId: updated.reviewedPdfDocId,
            originalPdfPreserved: prev.originalPdfDocId || null,
            status: updated.status,
            caMembershipNo: updated.caMembershipNo,
            udin: updated.udin,
          },
        })
      ),
    ]);

    if (!commitRes.ok) {
      res.status(502).json({ error: commitRes.error || 'Unable to attach reviewed CA report PDF.' });
      return;
    }
    res.json({ ok: true, report: updated });
  });

  app.patch('/api/accounting/reports/:reportId/status', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'ca_allowed_write');
    if (!auth) return;

    const reportId = req.params.reportId;
    if (!SAFE_ID_REGEX.test(reportId)) {
      res.status(400).json({ error: 'Invalid reportId' });
      return;
    }
    const { status, caName, caMembershipNo, udin, caComments } = (req.body || {}) as {
      status?: unknown;
      caName?: unknown;
      caMembershipNo?: unknown;
      udin?: unknown;
      caComments?: unknown;
    };

    const allowedStatuses: CaReportStatus[] = [
      'pending_review',
      'verified',
      'clarifications_requested',
      'approved',
    ];
    if (!allowedStatuses.includes(status as CaReportStatus)) {
      res.status(400).json({ error: 'Invalid CA verification status.' });
      return;
    }

    const existingRes = await fsGetDeepDoc<CaReportRecord>(
      deps,
      auth.fbToken,
      `ca_reports/${encodeURIComponent(reportId)}`
    );
    if (!existingRes.ok || !existingRes.data) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const { docRoot } = deps.getFirestorePaths();

    const commitRes = await fsCommitDeepWrites(deps, auth.fbToken, [
      {
        currentDocument: { exists: true },
        updateMask: {
          fieldPaths: ['status', 'caName', 'caMembershipNo', 'udin', 'caComments', 'updatedAt'],
        },
        update: {
          name: `${docRoot}/ca_reports/${reportId}`,
          fields: toFsFields({
            status,
            caName: typeof caName === 'string' ? caName.trim() : existingRes.data.caName || '',
            caMembershipNo:
              typeof caMembershipNo === 'string'
                ? caMembershipNo.trim()
                : existingRes.data.caMembershipNo || '',
            udin: typeof udin === 'string' ? udin.trim().toUpperCase() : existingRes.data.udin || '',
            caComments:
              typeof caComments === 'string' ? caComments.trim() : existingRes.data.caComments || '',
            updatedAt: nowIso,
          }),
        },
      },
      appendAuditWrite(
        deps,
        createAuditEntry({
          actorUid: auth.session.uid,
          actorName: auth.session.displayName || 'Reviewer',
          actorRole: auth.session.role,
          module: 'ca_reports',
          action: 'UPDATE_CA_REPORT_STATUS',
          entityType: 'ca_reports',
          entityId: reportId,
          beforeValue: { status: existingRes.data.status },
          afterValue: { status },
        })
      ),
    ]);

    if (!commitRes.ok) {
      res.status(502).json({ error: commitRes.error || 'Unable to update report status.' });
      return;
    }
    res.json({ ok: true });
  });

  // --------------------------------------------------------------------------
  // 13. CA Clarifications Workflow & Threaded Responses
  // --------------------------------------------------------------------------

  app.post('/api/accounting/clarifications', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'ca_allowed_write');
    if (!auth) return;

    const body = (req.body || {}) as Partial<CaClarificationRecord>;
    if (!body.title?.trim() || !body.description?.trim()) {
      res.status(400).json({ error: 'Clarification title and description are required.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const clarificationId = `clr_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const record: CaClarificationRecord = {
      clarificationId,
      reportRefId: (body.reportRefId || '').trim(),
      linkedEntityType: body.linkedEntityType || 'other',
      linkedEntityId: (body.linkedEntityId || '').trim(),
      dateRaised: toIstDateStr(),
      issueCategory: (body.issueCategory || 'GST / Invoice Clarification').trim(),
      title: body.title.trim(),
      description: body.description.trim(),
      status: 'open',
      raisedBy: auth.session.uid,
      raisedByRole: auth.session.role,
      supportingDocId: body.supportingDocId,
      supportingFileName: body.supportingFileName,
      comments: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const { docRoot } = deps.getFirestorePaths();
    const commitRes = await fsCommitDeepWrites(deps, auth.fbToken, [
      {
        currentDocument: { exists: false },
        update: {
          name: `${docRoot}/ca_clarifications/${clarificationId}`,
          fields: toFsFields(record as unknown as Record<string, unknown>),
        },
      },
      appendAuditWrite(
        deps,
        createAuditEntry({
          actorUid: auth.session.uid,
          actorName: auth.session.displayName || auth.session.role,
          actorRole: auth.session.role,
          module: 'ca_clarifications',
          action: 'CREATE_CA_CLARIFICATION',
          entityType: 'ca_clarifications',
          entityId: clarificationId,
          afterValue: { title: record.title, reportRefId: record.reportRefId },
        })
      ),
    ]);

    if (!commitRes.ok) {
      res.status(502).json({ error: commitRes.error || 'Unable to create clarification.' });
      return;
    }
    res.json({ ok: true, clarification: record });
  });

  app.post('/api/accounting/clarifications/:clarificationId/reply', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'ca_allowed_write');
    if (!auth) return;

    const clarificationId = req.params.clarificationId;
    if (!SAFE_ID_REGEX.test(clarificationId)) {
      res.status(400).json({ error: 'Invalid clarificationId' });
      return;
    }

    const { message, status, attachmentDocId, attachmentFileName } = (req.body || {}) as {
      message?: unknown;
      status?: unknown;
      attachmentDocId?: unknown;
      attachmentFileName?: unknown;
    };

    const cleanMsg = typeof message === 'string' ? message.trim() : '';
    if (!cleanMsg && !status) {
      res.status(400).json({ error: 'A reply message or status update is required.' });
      return;
    }

    const existingRes = await fsGetDeepDoc<CaClarificationRecord>(
      deps,
      auth.fbToken,
      `ca_clarifications/${encodeURIComponent(clarificationId)}`
    );
    if (!existingRes.ok || !existingRes.data) {
      res.status(404).json({ error: 'Clarification thread not found.' });
      return;
    }
    const prev = existingRes.data;
    const nowIso = new Date().toISOString();
    const comments = Array.isArray(prev.comments) ? [...prev.comments] : [];

    if (cleanMsg) {
      comments.push({
        id: `msg_${Date.now()}`,
        authorUid: auth.session.uid,
        authorName: auth.session.displayName || auth.session.role,
        authorRole: auth.session.role,
        message: cleanMsg,
        ...(typeof attachmentDocId === 'string' && attachmentDocId ? { attachmentDocId } : {}),
        ...(typeof attachmentFileName === 'string' && attachmentFileName ? { attachmentFileName } : {}),
        createdAt: nowIso,
      });
    }

    const defaultNextStatus =
      auth.session.role === 'ca_reviewer' ? 'under_ca_review' : 'admin_responded';
    const nextStatus =
      status === 'open' ||
      status === 'admin_responded' ||
      status === 'under_ca_review' ||
      status === 'resolved' ||
      status === 'closed'
        ? status
        : defaultNextStatus;

    const updated: CaClarificationRecord = {
      ...prev,
      comments,
      status: nextStatus,
      updatedAt: nowIso,
    };

    const { docRoot } = deps.getFirestorePaths();
    const commitRes = await fsCommitDeepWrites(deps, auth.fbToken, [
      {
        currentDocument: { exists: true },
        update: {
          name: `${docRoot}/ca_clarifications/${clarificationId}`,
          fields: toFsFields(updated as unknown as Record<string, unknown>),
        },
      },
      appendAuditWrite(
        deps,
        createAuditEntry({
          actorUid: auth.session.uid,
          actorName: auth.session.displayName || auth.session.role,
          actorRole: auth.session.role,
          module: 'ca_clarifications',
          action: 'REPLY_CA_CLARIFICATION',
          entityType: 'ca_clarifications',
          entityId: clarificationId,
          afterValue: { status: nextStatus, message: cleanMsg.slice(0, 120) },
        })
      ),
    ]);

    if (!commitRes.ok) {
      res.status(502).json({ error: commitRes.error || 'Unable to update clarification.' });
      return;
    }
    res.json({ ok: true, clarification: updated });
  });

  // --------------------------------------------------------------------------
  // 14. Accounting & GST Settings
  // --------------------------------------------------------------------------

  app.put('/api/accounting/settings', async (req, res) => {
    const auth = await requireAccountingAuth(req, res, 'write');
    if (!auth) return;

    const body = (req.body || {}) as Partial<AccountingSettingsRecord>;
    const current = await getAccountingSettingsOrDefault(deps, auth.fbToken);
    const nowIso = new Date().toISOString();

    const updated: AccountingSettingsRecord = {
      ...current,
      ...body,
      id: 'config',
      gstin: normalizeGstin(body.gstin !== undefined ? body.gstin : current.gstin),
      stateCode: (body.stateCode || current.stateCode || '29').trim().padStart(2, '0'),
      prepCalculationMethod:
        body.prepCalculationMethod === 'sum' || body.prepCalculationMethod === 'max_plus_buffer'
          ? body.prepCalculationMethod
          : body.prepCalculationMethod === 'max'
            ? 'max'
            : current.prepCalculationMethod,
      prepBufferMinutes: Math.max(
        0,
        Math.min(240, Math.round(Number(body.prepBufferMinutes ?? current.prepBufferMinutes ?? 10)))
      ),
      updatedAt: nowIso,
      updatedBy: auth.session.uid,
    };

    const { docRoot } = deps.getFirestorePaths();
    const existingRes = await fsGetDeepDoc(deps, auth.fbToken, 'accounting_settings/config');

    const commitRes = await fsCommitDeepWrites(deps, auth.fbToken, [
      {
        currentDocument: existingRes.ok ? { exists: true } : { exists: false },
        update: {
          name: `${docRoot}/accounting_settings/config`,
          fields: toFsFields(updated as unknown as Record<string, unknown>),
        },
      },
      appendAuditWrite(
        deps,
        createAuditEntry({
          actorUid: auth.session.uid,
          actorName: auth.session.displayName || 'Admin',
          actorRole: auth.session.role,
          module: 'accounting_settings',
          action: 'UPDATE_ACCOUNTING_SETTINGS',
          entityType: 'accounting_settings',
          entityId: 'config',
          beforeValue: { gstin: current.gstin, gstRegistrationStatus: current.gstRegistrationStatus },
          afterValue: { gstin: updated.gstin, gstRegistrationStatus: updated.gstRegistrationStatus },
        })
      ),
    ]);

    if (!commitRes.ok) {
      res.status(502).json({ error: commitRes.error || 'Unable to save accounting settings.' });
      return;
    }
    res.json({ ok: true, settings: updated });
  });
}
