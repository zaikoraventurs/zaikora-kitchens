import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  writeBatch,
} from 'firebase/firestore';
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
  type GstWorkingSummaries,
} from './accountingEngine';
import { auth, db } from './firebase';
import type {
  AccountingAuditLogRecord,
  AccountingDocumentRecord,
  AccountingSettingsRecord,
  AccountingTeamMember,
  AdminRole,
  AdminUserRecord,
  CaClarificationRecord,
  CaClarificationStatus,
  CaReportRecord,
  CaReportStatus,
  DashboardMetricsSummary,
  DuplicateMatchSummary,
  ExpenseRecord,
  GstAdjustmentRecord,
  ItcEligibilityStatus,
  OrderItemRecord,
  OrderRecord,
  PeriodPreset,
  ProductRecipe,
  PurchaseBillRecord,
  PurchaseRegisterEntry,
  RawInventoryAction,
  RawInventoryItem,
  RawInventoryLedgerEntry,
  SalesRegisterEntry,
  SupplierRecord,
} from '../types';

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const MAX_VAULT_BYTES = 10 * 1024 * 1024;
const CHUNK_CHAR_SIZE = 650_000;

export class DuplicateBillConflictError extends Error {
  duplicateWarning: DuplicateMatchSummary;
  constructor(message: string, duplicateWarning: DuplicateMatchSummary) {
    super(message);
    this.name = 'DuplicateBillConflictError';
    this.duplicateWarning = duplicateWarning;
  }
}

export interface AccountingOverviewData {
  role: AdminRole;
  period: {
    preset: PeriodPreset;
    start: string;
    end: string;
    label: string;
  };
  settings: AccountingSettingsRecord;
  metrics: DashboardMetricsSummary;
  gstSummary: GstWorkingSummaries;
  reconciliationWarnings: string[];
  purchaseBills: PurchaseBillRecord[];
  purchaseRegister: PurchaseRegisterEntry[];
  salesRegister: SalesRegisterEntry[];
  expenses: ExpenseRecord[];
  suppliers: SupplierRecord[];
  inventoryItems: RawInventoryItem[];
  inventoryLedger: RawInventoryLedgerEntry[];
  recipes: ProductRecipe[];
  gstAdjustments: GstAdjustmentRecord[];
  caReports: CaReportRecord[];
  clarifications: CaClarificationRecord[];
  auditLogs: AccountingAuditLogRecord[];
}

function randomHex(byteLen = 3): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256ShortHex(input: string, length = 12): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const full = await sha256HexBytes(bytes);
  return full.slice(0, length);
}

function sanitizeFileName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
  return cleaned || 'document';
}

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

function base64ToBytes(rawBase64: string): Uint8Array {
  const binary = atob(rawBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function validateVaultMagicBytes(
  fileName: string,
  declaredMime: string,
  bytes: Uint8Array
): { ok: true; mimeType: string } | { ok: false; error: string } {
  if (bytes.length === 0) {
    return { ok: false, error: 'Uploaded file is empty.' };
  }
  if (bytes.length > MAX_VAULT_BYTES) {
    return { ok: false, error: 'File exceeds the 10 MB document vault limit.' };
  }
  const isPdf =
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d;
  const isPng =
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47;
  const isJpeg =
    bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isWebp =
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50;

  if (isPdf) return { ok: true, mimeType: 'application/pdf' };
  if (isPng) return { ok: true, mimeType: 'image/png' };
  if (isJpeg) return { ok: true, mimeType: 'image/jpeg' };
  if (isWebp) return { ok: true, mimeType: 'image/webp' };

  return {
    ok: false,
    error: `File "${fileName}" (${declaredMime}) is not a valid PDF, JPG, JPEG, PNG, or WEBP document.`,
  };
}

async function requireFirestoreAuth(
  mode: 'read' | 'write' | 'admin_only' | 'ca_allowed_write'
): Promise<{ uid: string; role: AdminRole; displayName: string }> {
  const currentUser = auth.currentUser;
  if (!currentUser?.uid) {
    throw new Error('Verified Firebase session is required to access Business Accounts & GST.');
  }
  const adminSnap = await getDoc(doc(db, 'admins', currentUser.uid));
  if (!adminSnap.exists()) {
    throw new Error('Authorised admin, accounting, or CA session required.');
  }
  const adminData = adminSnap.data() as AdminUserRecord;
  if (!adminData.active) {
    throw new Error('Your admin or accounting session is inactive. Please unlock Admin Panel again.');
  }
  const role: AdminRole = adminData.role || 'super_admin';
  const allowedRoles: AdminRole[] = [
    'super_admin',
    'admin',
    'manager',
    'accounting_staff',
    'ca_reviewer',
  ];
  if (!allowedRoles.includes(role)) {
    throw new Error('Insufficient permissions for Business Accounts & GST.');
  }
  if (mode === 'admin_only' && role !== 'super_admin' && role !== 'admin' && role !== 'manager') {
    throw new Error('This operation requires an Administrator role.');
  }
  if (mode === 'write' && role === 'ca_reviewer') {
    throw new Error(
      'CA Reviewer role is read-only for business transactions. Use CA Clarifications or CA Reviewed Report Upload.'
    );
  }
  return {
    uid: currentUser.uid,
    role,
    displayName: adminData.name || currentUser.displayName || 'Admin',
  };
}

async function fetchCollectionDocs<T>(collectionName: string, maxDocs = 1000): Promise<T[]> {
  try {
    const snap = await getDocs(query(collection(db, collectionName), limit(maxDocs)));
    return snap.docs.map((d) => d.data() as T);
  } catch {
    return [];
  }
}

async function getSettingsOrDefault(): Promise<AccountingSettingsRecord> {
  const defaults = createDefaultAccountingSettings();
  try {
    const snap = await getDoc(doc(db, 'accounting_settings', 'config'));
    if (snap.exists()) {
      return { ...defaults, ...(snap.data() as Partial<AccountingSettingsRecord>), id: 'config' };
    }
  } catch {
    // Fallback to defaults
  }
  return defaults;
}

export async function fallbackFetchAccountingOverview(
  preset: PeriodPreset,
  customStart?: string,
  customEnd?: string
): Promise<AccountingOverviewData> {
  const session = await requireFirestoreAuth('read');
  const { start, end, label } = resolvePeriodRange(preset, customStart, customEnd);

  const [
    settings,
    rawPurchaseBills,
    rawPurchaseRegister,
    rawSalesRegister,
    rawExpenses,
    rawSuppliers,
    rawInventoryItems,
    rawInventoryLedger,
    recipes,
    rawGstAdjustments,
    rawCaReports,
    rawClarifications,
    rawAuditLogs,
    foodMenu,
    cakeMenu,
  ] = await Promise.all([
    getSettingsOrDefault(),
    fetchCollectionDocs<PurchaseBillRecord>('purchase_bills', 1000),
    fetchCollectionDocs<PurchaseRegisterEntry>('purchase_register', 1000),
    fetchCollectionDocs<SalesRegisterEntry>('sales_register', 1000),
    fetchCollectionDocs<ExpenseRecord>('accounting_expenses', 1000),
    fetchCollectionDocs<SupplierRecord>('suppliers', 500),
    fetchCollectionDocs<RawInventoryItem>('accounting_inventory', 500),
    fetchCollectionDocs<RawInventoryLedgerEntry>('accounting_inventory_ledger', 1000),
    fetchCollectionDocs<ProductRecipe>('product_recipes', 300),
    fetchCollectionDocs<GstAdjustmentRecord>('gst_adjustments', 500),
    fetchCollectionDocs<CaReportRecord>('ca_reports', 200),
    fetchCollectionDocs<CaClarificationRecord>('ca_clarifications', 500),
    fetchCollectionDocs<AccountingAuditLogRecord>('accounting_audit_logs', 500),
    fetchCollectionDocs<Record<string, unknown>>('food_menu', 300),
    fetchCollectionDocs<Record<string, unknown>>('cake_menu', 300),
  ]);

  const purchaseBills = rawPurchaseBills
    .filter((b) => b.status !== 'deleted')
    .sort((a, b) => String(b.uploadedAt || '').localeCompare(String(a.uploadedAt || '')));
  const purchaseRegister = [...rawPurchaseRegister].sort((a, b) =>
    String(b.invoiceDate || '').localeCompare(String(a.invoiceDate || ''))
  );
  const salesRegister = [...rawSalesRegister].sort((a, b) =>
    String(b.orderDate || '').localeCompare(String(a.orderDate || ''))
  );
  const expenses = [...rawExpenses].sort((a, b) =>
    String(b.date || '').localeCompare(String(a.date || ''))
  );
  const suppliers = [...rawSuppliers].sort((a, b) =>
    String(a.name || '').localeCompare(String(b.name || ''))
  );
  const inventoryItems = [...rawInventoryItems].sort((a, b) =>
    String(a.name || '').localeCompare(String(b.name || ''))
  );
  const inventoryLedger = [...rawInventoryLedger].sort((a, b) =>
    String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
  );
  const gstAdjustments = [...rawGstAdjustments].sort((a, b) =>
    String(b.date || '').localeCompare(String(a.date || ''))
  );
  const caReports = [...rawCaReports].sort((a, b) =>
    String(b.generatedAt || '').localeCompare(String(a.generatedAt || ''))
  );
  const clarifications = [...rawClarifications].sort((a, b) =>
    String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
  );
  const auditLogs = [...rawAuditLogs].sort((a, b) =>
    String(b.timestamp || '').localeCompare(String(a.timestamp || ''))
  );

  const lowStockMenuCount = [...foodMenu, ...cakeMenu].filter((item) => {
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

  const scopedSales =
    session.role === 'ca_reviewer'
      ? salesRegister.map((s) => ({
          ...s,
          customerSummary:
            s.customerSummary.replace(/\(\+?\d[\d\s-]{6,}\)/g, '').trim() || 'Online Customer',
        }))
      : salesRegister;

  return {
    role: session.role,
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
  };
}

export async function fallbackUploadVaultDocument(params: {
  fileName: string;
  mimeType: string;
  base64Data: string;
  category: AccountingDocumentRecord['category'];
}): Promise<{ ok: boolean; document: AccountingDocumentRecord }> {
  const session = await requireFirestoreAuth('ca_allowed_write');
  const allowedCategories: AccountingDocumentRecord['category'][] = [
    'purchase_bill',
    'expense_receipt',
    'ca_report_original',
    'ca_report_reviewed',
    'clarification_attachment',
  ];
  const cleanCategory: AccountingDocumentRecord['category'] = allowedCategories.includes(
    params.category
  )
    ? params.category
    : 'purchase_bill';

  if (
    session.role === 'ca_reviewer' &&
    cleanCategory !== 'ca_report_reviewed' &&
    cleanCategory !== 'clarification_attachment'
  ) {
    throw new Error(
      'CA Reviewer can only upload signed/reviewed CA report PDFs or clarification attachments.'
    );
  }

  const cleanFileName = sanitizeFileName(params.fileName || 'document');
  const rawBase64 = (params.base64Data || '').replace(/^data:[^;]+;base64,/, '').trim();
  if (!rawBase64) {
    throw new Error('File base64Data is required.');
  }

  const bytes = base64ToBytes(rawBase64);
  const validation = validateVaultMagicBytes(cleanFileName, params.mimeType, bytes);
  if (validation.ok === false) {
    throw new Error(validation.error);
  }

  const sha256 = await sha256HexBytes(bytes);
  const docId = `doc_${Date.now()}_${randomHex(4)}`;
  const chunks: string[] = [];
  for (let offset = 0; offset < rawBase64.length; offset += CHUNK_CHAR_SIZE) {
    chunks.push(rawBase64.slice(offset, offset + CHUNK_CHAR_SIZE));
  }
  if (chunks.length > 40) {
    throw new Error('File exceeds maximum allowed vault chunks.');
  }

  const nowIso = new Date().toISOString();
  const docMeta: AccountingDocumentRecord = {
    docId,
    fileName: cleanFileName,
    mimeType: validation.mimeType,
    fileSize: bytes.length,
    sha256,
    category: cleanCategory,
    chunkCount: chunks.length,
    uploadedBy: session.uid,
    uploadedByRole: session.role,
    locked: false,
    createdAt: nowIso,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'accounting_documents', docId), stripUndefined(docMeta));
  chunks.forEach((chunkStr, idx) => {
    batch.set(doc(db, 'accounting_documents', docId, 'chunks', `chunk_${idx}`), {
      docId,
      index: idx,
      data: chunkStr,
    });
  });
  await batch.commit();

  return { ok: true, document: docMeta };
}

export async function fallbackFetchVaultDocumentBlob(
  docId: string
): Promise<{ blob: Blob; fileName: string; mimeType: string }> {
  await requireFirestoreAuth('read');
  if (!SAFE_ID_REGEX.test(docId)) {
    throw new Error('Invalid document ID.');
  }
  const [metaSnap, chunksSnap] = await Promise.all([
    getDoc(doc(db, 'accounting_documents', docId)),
    getDocs(query(collection(db, 'accounting_documents', docId, 'chunks'), limit(50))),
  ]);
  if (!metaSnap.exists()) {
    throw new Error('Document not found in vault.');
  }
  if (chunksSnap.empty) {
    throw new Error('Document chunks not found.');
  }
  const meta = metaSnap.data() as AccountingDocumentRecord;
  const ordered = chunksSnap.docs
    .map((d) => d.data() as { index: number; data: string })
    .sort((a, b) => Number(a.index) - Number(b.index));
  const joined = ordered.map((c) => c.data || '').join('');
  const bytes = base64ToBytes(joined);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const mimeType = meta.mimeType || 'application/octet-stream';
  return {
    blob: new Blob([copy.buffer], { type: mimeType }),
    fileName: meta.fileName || `${docId}.pdf`,
    mimeType,
  };
}

export async function fallbackCreatePurchaseBill(
  payload: Partial<PurchaseBillRecord>
): Promise<{ ok: boolean; bill: PurchaseBillRecord }> {
  const session = await requireFirestoreAuth('write');
  if (!payload.documentId || !SAFE_ID_REGEX.test(payload.documentId)) {
    throw new Error('Valid uploaded bill documentId is required.');
  }

  const [settings, existingBills, suppliers] = await Promise.all([
    getSettingsOrDefault(),
    fetchCollectionDocs<PurchaseBillRecord>('purchase_bills', 1000),
    fetchCollectionDocs<SupplierRecord>('suppliers', 500),
  ]);

  const supplierGstin = normalizeGstin(payload.supplierGstin);
  const stateCodeFromGstin = getGstinStateCode(supplierGstin);
  const supplierState = (payload.supplierState || '').trim();
  const supplierStateCode =
    (payload.supplierStateCode || '').trim() ||
    stateCodeFromGstin ||
    resolveStateCodeByName(supplierState) ||
    settings.stateCode ||
    '29';

  const supplyType = determineSupplyType(settings.stateCode || '29', supplierStateCode, 'taxable');
  const items = Array.isArray(payload.items)
    ? payload.items.map((it, idx) =>
        recalculatePurchaseLine(
          { ...it, id: it.id || `item_${idx + 1}`, preserveExplicitTax: true },
          supplyType
        )
      )
    : [];

  const invoiceDate = payload.invoiceDate ? extractDateOnly(payload.invoiceDate) : '';
  const fy = invoiceDate
    ? getFinancialYearForDate(invoiceDate, settings.financialYearStartMonth || 4)
    : getFinancialYearForDate(toIstDateStr(), settings.financialYearStartMonth || 4);

  const calcTaxable =
    payload.taxableAmount !== undefined && Number(payload.taxableAmount) > 0
      ? round2(payload.taxableAmount)
      : items.length > 0
        ? round2(items.reduce((s, i) => s + i.taxableValue, 0))
        : round2(payload.taxableAmount);
  const calcCgst =
    payload.cgstAmount !== undefined && Number(payload.cgstAmount) > 0
      ? round2(payload.cgstAmount)
      : items.length > 0
        ? round2(items.reduce((s, i) => s + i.cgstAmount, 0))
        : round2(payload.cgstAmount);
  const calcSgst =
    payload.sgstAmount !== undefined && Number(payload.sgstAmount) > 0
      ? round2(payload.sgstAmount)
      : items.length > 0
        ? round2(items.reduce((s, i) => s + i.sgstAmount, 0))
        : round2(payload.sgstAmount);
  const calcIgst =
    payload.igstAmount !== undefined && Number(payload.igstAmount) > 0
      ? round2(payload.igstAmount)
      : items.length > 0
        ? round2(items.reduce((s, i) => s + i.igstAmount, 0))
        : round2(payload.igstAmount);
  const otherCharges = round2(payload.otherCharges);
  const totalAmount = round2(
    payload.totalAmount !== undefined && payload.totalAmount > 0
      ? payload.totalAmount
      : calcTaxable + calcCgst + calcSgst + calcIgst + otherCharges
  );
  const amountPaid = round2(payload.amountPaid);
  const outstandingAmount = round2(Math.max(0, totalAmount - amountPaid));
  const paymentStatus =
    payload.paymentStatus === 'paid' || (amountPaid >= totalAmount && totalAmount > 0)
      ? 'paid'
      : amountPaid > 0
        ? 'partial'
        : 'unpaid';

  const billId = `pb_${Date.now()}_${randomHex(3)}`;
  const nowIso = new Date().toISOString();

  const candidate: PurchaseBillRecord = {
    billId,
    documentId: payload.documentId,
    fileName: sanitizeFileName(payload.fileName || 'purchase_bill'),
    fileMimeType: payload.fileMimeType || 'application/octet-stream',
    fileSize: Number(payload.fileSize || 0),
    uploadedAt: nowIso,
    uploadedBy: session.uid,
    status: payload.status === 'pending_verification' ? 'pending_verification' : 'uploaded',
    supplierId: payload.supplierId,
    supplierName: (payload.supplierName || '').trim(),
    supplierGstin,
    supplierAddress: (payload.supplierAddress || '').trim(),
    supplierState: supplierState || (supplierStateCode === '29' ? 'Karnataka' : ''),
    supplierStateCode,
    supplierContact: (payload.supplierContact || '').trim(),
    invoiceNumber: (payload.invoiceNumber || '').trim(),
    invoiceDate,
    financialYear: fy,
    invoiceType: payload.invoiceType || 'tax_invoice',
    poReference: (payload.poReference || '').trim(),
    invoiceDescription: (payload.invoiceDescription || '').trim(),
    supplyType,
    items,
    taxableAmount: calcTaxable,
    discountTotal: round2(payload.discountTotal),
    gstRateSummary: round2(payload.gstRateSummary || (items[0]?.gstRate ?? 0)),
    cgstAmount: calcCgst,
    sgstAmount: calcSgst,
    igstAmount: calcIgst,
    otherCharges,
    totalAmount,
    paymentMethod: (payload.paymentMethod || 'UPI / Bank Transfer').trim(),
    paymentStatus,
    amountPaid,
    outstandingAmount,
    paymentReference: (payload.paymentReference || '').trim(),
    ocrExtracted: Boolean(payload.ocrExtracted),
    ocrProvider: payload.ocrProvider,
    ocrWarnings: payload.ocrWarnings || [],
    ocrConfidences: payload.ocrConfidences || {},
    ocrRawNotes: payload.ocrRawNotes,
    duplicateWarning: findDuplicatePurchaseBill({ ...payload, billId }, existingBills),
    itcStatus: 'needs_review',
    itcFlags: [],
    itcVerifiedByCa: false,
    addItemsToInventory: Boolean(payload.addItemsToInventory),
    inventorySynced: false,
    updatedAt: nowIso,
    updatedBy: session.uid,
  };

  const itcEval = evaluatePurchaseBillItc(candidate, suppliers, existingBills);
  candidate.itcStatus = itcEval.itcStatus;
  candidate.itcFlags = itcEval.itcFlags;

  const audit = createAuditEntry({
    actorUid: session.uid,
    actorName: session.displayName,
    actorRole: session.role,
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
  });

  const batch = writeBatch(db);
  batch.set(doc(db, 'purchase_bills', billId), stripUndefined(candidate));
  batch.set(doc(db, 'accounting_audit_logs', audit.logId), stripUndefined(audit));
  await batch.commit();

  return { ok: true, bill: candidate };
}

export async function fallbackUpdatePurchaseBill(
  billId: string,
  payload: Partial<PurchaseBillRecord>
): Promise<{ ok: boolean; bill: PurchaseBillRecord }> {
  const session = await requireFirestoreAuth('write');
  if (!SAFE_ID_REGEX.test(billId)) {
    throw new Error('Invalid billId.');
  }
  const existingSnap = await getDoc(doc(db, 'purchase_bills', billId));
  if (!existingSnap.exists()) {
    throw new Error('Purchase bill not found.');
  }
  const prev = existingSnap.data() as PurchaseBillRecord;
  if (prev.status === 'approved') {
    throw new Error(
      'Approved purchase bills are locked. Make permitted audited corrections from the Purchase Register.'
    );
  }
  if (prev.status === 'deleted') {
    throw new Error('Deleted purchase bills cannot be edited.');
  }

  const [settings, existingBills, suppliers] = await Promise.all([
    getSettingsOrDefault(),
    fetchCollectionDocs<PurchaseBillRecord>('purchase_bills', 1000),
    fetchCollectionDocs<SupplierRecord>('suppliers', 500),
  ]);

  const supplierGstin = normalizeGstin(payload.supplierGstin ?? prev.supplierGstin);
  const stateCodeFromGstin = getGstinStateCode(supplierGstin);
  const supplierState = (payload.supplierState ?? prev.supplierState ?? '').trim();
  const supplierStateCode =
    (payload.supplierStateCode ?? '').trim() ||
    stateCodeFromGstin ||
    resolveStateCodeByName(supplierState) ||
    prev.supplierStateCode ||
    settings.stateCode ||
    '29';
  const supplyType = determineSupplyType(settings.stateCode || '29', supplierStateCode, 'taxable');

  const items = Array.isArray(payload.items)
    ? payload.items.map((it, idx) =>
        recalculatePurchaseLine(
          { ...it, id: it.id || `item_${idx + 1}`, preserveExplicitTax: true },
          supplyType
        )
      )
    : prev.items || [];

  const invoiceDate =
    payload.invoiceDate !== undefined
      ? payload.invoiceDate
        ? extractDateOnly(payload.invoiceDate)
        : ''
      : prev.invoiceDate;
  const fy = invoiceDate
    ? getFinancialYearForDate(invoiceDate, settings.financialYearStartMonth || 4)
    : prev.financialYear;

  const itemTaxableSum = round2(items.reduce((s, i) => s + i.taxableValue, 0));
  const itemCgstSum = round2(items.reduce((s, i) => s + i.cgstAmount, 0));
  const itemSgstSum = round2(items.reduce((s, i) => s + i.sgstAmount, 0));
  const itemIgstSum = round2(items.reduce((s, i) => s + i.igstAmount, 0));

  const taxableAmount =
    payload.taxableAmount !== undefined
      ? round2(payload.taxableAmount)
      : items.length > 0
        ? itemTaxableSum
        : round2(prev.taxableAmount);
  const cgstAmount =
    payload.cgstAmount !== undefined
      ? round2(payload.cgstAmount)
      : items.length > 0
        ? itemCgstSum
        : round2(prev.cgstAmount);
  const sgstAmount =
    payload.sgstAmount !== undefined
      ? round2(payload.sgstAmount)
      : items.length > 0
        ? itemSgstSum
        : round2(prev.sgstAmount);
  const igstAmount =
    payload.igstAmount !== undefined
      ? round2(payload.igstAmount)
      : items.length > 0
        ? itemIgstSum
        : round2(prev.igstAmount);
  const otherCharges = round2(payload.otherCharges ?? prev.otherCharges);
  const totalAmount = round2(
    payload.totalAmount !== undefined
      ? payload.totalAmount
      : taxableAmount + cgstAmount + sgstAmount + igstAmount + otherCharges
  );
  const amountPaid = round2(payload.amountPaid ?? prev.amountPaid);
  const outstandingAmount = round2(Math.max(0, totalAmount - amountPaid));
  const paymentStatus =
    payload.paymentStatus ||
    (amountPaid >= totalAmount && totalAmount > 0 ? 'paid' : amountPaid > 0 ? 'partial' : 'unpaid');

  const nowIso = new Date().toISOString();
  const updated: PurchaseBillRecord = {
    ...prev,
    ...payload,
    billId,
    documentId:
      payload.documentId && SAFE_ID_REGEX.test(payload.documentId)
        ? payload.documentId
        : prev.documentId,
    fileName: payload.fileName ? sanitizeFileName(payload.fileName) : prev.fileName,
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
    status: prev.status === 'uploaded' ? 'pending_verification' : payload.status || prev.status,
    updatedAt: nowIso,
    updatedBy: session.uid,
  };

  updated.duplicateWarning = findDuplicatePurchaseBill(updated, existingBills);
  const itcEval = evaluatePurchaseBillItc(updated, suppliers, existingBills);
  updated.itcStatus = itcEval.itcStatus;
  updated.itcFlags = itcEval.itcFlags;

  const audit = createAuditEntry({
    actorUid: session.uid,
    actorName: session.displayName,
    actorRole: session.role,
    module: 'purchase_bills',
    action:
      payload.documentId && payload.documentId !== prev.documentId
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
  });

  const batch = writeBatch(db);
  batch.set(doc(db, 'purchase_bills', billId), stripUndefined(updated));
  batch.set(doc(db, 'accounting_audit_logs', audit.logId), stripUndefined(audit));
  await batch.commit();

  return { ok: true, bill: updated };
}

export async function fallbackDeleteUnapprovedPurchaseBill(
  billId: string,
  reason: string
): Promise<{ ok: boolean }> {
  const session = await requireFirestoreAuth('write');
  const cleanReason = (reason || '').trim().slice(0, 300);
  if (cleanReason.length < 3) {
    throw new Error('A recorded deletion reason (at least 3 characters) is mandatory.');
  }
  const existingSnap = await getDoc(doc(db, 'purchase_bills', billId));
  if (!existingSnap.exists()) {
    throw new Error('Purchase bill not found.');
  }
  const prev = existingSnap.data() as PurchaseBillRecord;
  if (prev.status === 'approved') {
    throw new Error(
      'Approved purchase bills cannot be deleted. Use credit/debit note adjustments instead.'
    );
  }
  const nowIso = new Date().toISOString();
  const updated: PurchaseBillRecord = {
    ...prev,
    status: 'deleted',
    deleteReason: cleanReason,
    deletedBy: session.uid,
    deletedAt: nowIso,
    updatedAt: nowIso,
    updatedBy: session.uid,
  };
  const audit = createAuditEntry({
    actorUid: session.uid,
    actorName: session.displayName,
    actorRole: session.role,
    module: 'purchase_bills',
    action: 'DELETE_UNAPPROVED_BILL',
    entityType: 'purchase_bills',
    entityId: billId,
    reason: cleanReason,
    beforeValue: { fileName: prev.fileName, invoiceNumber: prev.invoiceNumber },
    afterValue: { status: 'deleted' },
  });

  const batch = writeBatch(db);
  batch.set(doc(db, 'purchase_bills', billId), stripUndefined(updated));
  batch.set(doc(db, 'accounting_audit_logs', audit.logId), stripUndefined(audit));
  await batch.commit();
  return { ok: true };
}

export async function fallbackApprovePurchaseBill(
  billId: string,
  params: { duplicateOverrideReason?: string; addItemsToInventory?: boolean }
): Promise<{ ok: boolean; bill: PurchaseBillRecord; registerEntry: PurchaseRegisterEntry }> {
  const session = await requireFirestoreAuth('write');
  if (!SAFE_ID_REGEX.test(billId)) {
    throw new Error('Invalid billId.');
  }
  const existingSnap = await getDoc(doc(db, 'purchase_bills', billId));
  if (!existingSnap.exists()) {
    throw new Error('Purchase bill not found.');
  }
  const bill = existingSnap.data() as PurchaseBillRecord;
  if (bill.status === 'approved') {
    throw new Error('This purchase bill is already approved.');
  }
  if (bill.status === 'deleted') {
    throw new Error('Cannot approve a deleted purchase bill.');
  }
  if (!bill.supplierName.trim() || !bill.invoiceNumber.trim() || !bill.invoiceDate.trim()) {
    throw new Error(
      'Supplier Name, Invoice Number, and Invoice Date must be verified before approval.'
    );
  }

  const [settings, existingBills, suppliers, invItems] = await Promise.all([
    getSettingsOrDefault(),
    fetchCollectionDocs<PurchaseBillRecord>('purchase_bills', 1000),
    fetchCollectionDocs<SupplierRecord>('suppliers', 500),
    fetchCollectionDocs<RawInventoryItem>('accounting_inventory', 500),
  ]);

  const dup = findDuplicatePurchaseBill(bill, existingBills);
  const cleanOverrideReason = (params.duplicateOverrideReason || '').trim();
  if (dup && cleanOverrideReason.length < 5) {
    throw new DuplicateBillConflictError(
      `Duplicate invoice warning (${dup.matchReason}). Review previously saved invoice ${dup.matchedInvoiceNumber} or provide an authorised override reason (min 5 characters).`,
      dup
    );
  }

  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);

  const matchedSupplier = suppliers.find(
    (s) =>
      (bill.supplierGstin && normalizeGstin(s.gstin) === normalizeGstin(bill.supplierGstin)) ||
      s.name.trim().toLowerCase() === bill.supplierName.trim().toLowerCase()
  );
  const supplierId =
    matchedSupplier?.id ||
    `sup_${await sha256ShortHex(bill.supplierGstin || bill.supplierName.toLowerCase(), 12)}`;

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
  batch.set(doc(db, 'suppliers', supplierId), stripUndefined(supplierPayload));

  if (bill.documentId && SAFE_ID_REGEX.test(bill.documentId)) {
    const docSnap = await getDoc(doc(db, 'accounting_documents', bill.documentId));
    if (docSnap.exists()) {
      batch.update(doc(db, 'accounting_documents', bill.documentId), { locked: true });
    }
  }

  const itcEval = evaluatePurchaseBillItc(bill, suppliers, existingBills);
  const totalGst = round2(bill.cgstAmount + bill.sgstAmount + bill.igstAmount);
  const shouldStockIn = Boolean(params.addItemsToInventory ?? bill.addItemsToInventory);

  const approvedBill: PurchaseBillRecord = {
    ...bill,
    supplierId,
    status: 'approved',
    duplicateWarning: dup,
    ...(dup
      ? {
          duplicateOverrideReason: cleanOverrideReason,
          duplicateOverriddenBy: session.uid,
          duplicateOverriddenAt: nowIso,
        }
      : {}),
    itcStatus: itcEval.itcStatus,
    itcFlags: itcEval.itcFlags,
    addItemsToInventory: shouldStockIn,
    inventorySynced: shouldStockIn && bill.items.length > 0,
    approvedAt: nowIso,
    approvedBy: session.uid,
    updatedAt: nowIso,
    updatedBy: session.uid,
  };
  batch.set(doc(db, 'purchase_bills', billId), stripUndefined(approvedBill));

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
    financialYear: getFinancialYearForDate(
      bill.invoiceDate,
      settings.financialYearStartMonth || 4
    ),
    monthKey: getMonthKey(bill.invoiceDate),
    supplyType: bill.supplyType,
    itemsSummary:
      bill.items.length > 0
        ? bill.items
            .map((i) => `${i.itemName} (${i.quantity} ${i.unit})`)
            .join(', ')
            .slice(0, 300)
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
    approvedBy: session.uid,
    approvedAt: nowIso,
    updatedAt: nowIso,
    updatedBy: session.uid,
  };
  batch.set(doc(db, 'purchase_register', registerId), stripUndefined(regEntry));

  if (shouldStockIn && bill.items.length > 0) {
    const existingInv = new Map(invItems.map((i) => [i.itemId, i]));
    const byNameInv = new Map(
      invItems.map((i) => [`${i.name.trim().toLowerCase()}|${i.unit.trim().toLowerCase()}`, i])
    );

    for (const line of bill.items) {
      if (!line.itemName || line.quantity <= 0) continue;
      const unitPrice =
        line.quantity > 0 ? round2(line.taxableValue / line.quantity) : round2(line.unitPrice);
      const matchedInv =
        (line.inventoryItemId && existingInv.get(line.inventoryItemId)) ||
        byNameInv.get(
          `${line.itemName.trim().toLowerCase()}|${(line.unit || 'pcs').trim().toLowerCase()}`
        );

      const invId =
        matchedInv?.itemId ||
        `inv_${await sha256ShortHex(`${line.itemName.toLowerCase()}_${(line.unit || 'pcs').toLowerCase()}`, 12)}`;

      const prevStock = round2(matchedInv?.currentStock || 0);
      const newStock = round2(prevStock + line.quantity);
      const prevCostQty = matchedInv?.hasReliableCost ? prevStock : 0;
      const prevAvg = matchedInv?.hasReliableCost ? matchedInv.averageCostPerUnit || 0 : 0;
      const nextAvgCost =
        prevCostQty + line.quantity > 0
          ? round2(
              (prevCostQty * prevAvg + line.quantity * unitPrice) / (prevCostQty + line.quantity)
            )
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
        updatedBy: session.uid,
      };
      existingInv.set(invId, nextInv);
      batch.set(doc(db, 'accounting_inventory', invId), stripUndefined(nextInv));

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
        actorUid: session.uid,
        createdAt: nowIso,
      };
      batch.set(doc(db, 'accounting_inventory_ledger', ledgerId), stripUndefined(ledger));
    }
  }

  if (dup) {
    const dupAudit = createAuditEntry({
      actorUid: session.uid,
      actorName: session.displayName,
      actorRole: session.role,
      module: 'purchase_bills',
      action: 'DUPLICATE_BILL_OVERRIDE',
      entityType: 'purchase_bills',
      entityId: billId,
      reason: cleanOverrideReason,
      metadata: dup as unknown as Record<string, unknown>,
    });
    batch.set(doc(db, 'accounting_audit_logs', dupAudit.logId), stripUndefined(dupAudit));
  }

  const approveAudit = createAuditEntry({
    actorUid: session.uid,
    actorName: session.displayName,
    actorRole: session.role,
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
  });
  batch.set(doc(db, 'accounting_audit_logs', approveAudit.logId), stripUndefined(approveAudit));

  await batch.commit();
  return { ok: true, bill: approvedBill, registerEntry: regEntry };
}

export async function fallbackCorrectPurchaseRegisterEntry(
  registerId: string,
  payload: {
    paymentStatus?: PurchaseRegisterEntry['paymentStatus'];
    amountPaid?: number;
    itcStatus?: ItcEligibilityStatus;
    itcVerifiedByCa?: boolean;
    reason: string;
  }
): Promise<{ ok: boolean; entry: PurchaseRegisterEntry }> {
  const session = await requireFirestoreAuth('write');
  if (!SAFE_ID_REGEX.test(registerId)) {
    throw new Error('Invalid registerId.');
  }
  const cleanReason = (payload.reason || '').trim();
  if (cleanReason.length < 3) {
    throw new Error(
      'A correction reason (min 3 chars) is required for approved accounting entries.'
    );
  }
  const existingSnap = await getDoc(doc(db, 'purchase_register', registerId));
  if (!existingSnap.exists()) {
    throw new Error('Purchase register entry not found.');
  }
  const prev = existingSnap.data() as PurchaseRegisterEntry;
  const nowIso = new Date().toISOString();

  const amountPaid =
    payload.amountPaid !== undefined ? round2(payload.amountPaid) : prev.amountPaid;
  const outstandingAmount = round2(Math.max(0, prev.totalAmount - amountPaid));
  const paymentStatus =
    payload.paymentStatus === 'paid' ||
    payload.paymentStatus === 'partial' ||
    payload.paymentStatus === 'unpaid'
      ? payload.paymentStatus
      : amountPaid >= prev.totalAmount && prev.totalAmount > 0
        ? 'paid'
        : amountPaid > 0
          ? 'partial'
          : 'unpaid';

  const itcStatus =
    payload.itcStatus === 'eligible' ||
    payload.itcStatus === 'ineligible' ||
    payload.itcStatus === 'needs_review'
      ? payload.itcStatus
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
      typeof payload.itcVerifiedByCa === 'boolean' ? payload.itcVerifiedByCa : prev.itcVerifiedByCa,
    verificationStatus: 'corrected',
    updatedAt: nowIso,
    updatedBy: session.uid,
  };

  const audit = createAuditEntry({
    actorUid: session.uid,
    actorName: session.displayName,
    actorRole: session.role,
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
  });

  const batch = writeBatch(db);
  batch.set(doc(db, 'purchase_register', registerId), stripUndefined(updated));
  batch.set(doc(db, 'accounting_audit_logs', audit.logId), stripUndefined(audit));
  await batch.commit();
  return { ok: true, entry: updated };
}

export async function fallbackSyncHistoricalSales(): Promise<{
  ok: boolean;
  newlySynced: number;
  creditNotesCreated: number;
}> {
  await requireFirestoreAuth('write');
  const [settings, orders, existingSales] = await Promise.all([
    getSettingsOrDefault(),
    fetchCollectionDocs<OrderRecord>('orders', 1000),
    fetchCollectionDocs<SalesRegisterEntry>('sales_register', 1000),
  ]);

  const salesMap = new Map(existingSales.map((s) => [s.salesId, s]));
  let newlySynced = 0;
  let creditNotesCreated = 0;

  let batch = writeBatch(db);
  let opCount = 0;
  const commitIfNeeded = async (force = false) => {
    if (opCount >= 400 || (force && opCount > 0)) {
      await batch.commit();
      batch = writeBatch(db);
      opCount = 0;
    }
  };

  for (const order of orders) {
    if (!order.orderId) continue;
    const pStatus = String(order.paymentStatus || '').toLowerCase();
    if (
      pStatus === 'successful' ||
      pStatus === 'verified' ||
      pStatus === 'refund_processing' ||
      pStatus === 'refunded'
    ) {
      let saleEntry = salesMap.get(order.orderId);
      if (!saleEntry) {
        const itemsSnap = await getDocs(
          query(collection(db, 'orders', order.orderId, 'items'), limit(100))
        );
        const items = itemsSnap.docs.map((d) => d.data() as OrderItemRecord);
        const built = buildSalesRegisterEntryForOrder({ order, items, settings });
        if (built) {
          saleEntry = built;
          salesMap.set(built.salesId, built);
          batch.set(doc(db, 'sales_register', built.salesId), stripUndefined(built));
          opCount += 1;
          newlySynced += 1;
          await commitIfNeeded();
        }
      }

      if (
        saleEntry &&
        (pStatus === 'refunded' ||
          pStatus === 'refund_processing' ||
          order.status === 'REFUNDED' ||
          order.status === 'REJECTED') &&
        !salesMap.has(`CN_${order.orderId}`)
      ) {
        const cn = buildCreditNoteEntryForOrder({
          originalSale: saleEntry,
          refundAmount: order.refundAmount || order.finalAmount,
          refundId: order.refundId,
          reason: order.rejectionReason || 'Historical refunded order sync',
          orderStatus: order.status,
          paymentStatus: order.paymentStatus,
          settings,
        });
        salesMap.set(cn.salesId, cn);
        batch.set(doc(db, 'sales_register', cn.salesId), stripUndefined(cn));
        opCount += 1;
        creditNotesCreated += 1;
        await commitIfNeeded();
      }
    }
  }

  await commitIfNeeded(true);
  return { ok: true, newlySynced, creditNotesCreated };
}

export async function fallbackSaveExpenseRecord(
  payload: Partial<ExpenseRecord>
): Promise<{ ok: boolean; expense: ExpenseRecord }> {
  const session = await requireFirestoreAuth('write');
  if (!payload.categoryId || !payload.categoryName || !payload.vendorName?.trim()) {
    throw new Error('Category and Vendor/Payee name are required.');
  }
  const settings = await getSettingsOrDefault();
  const dateStr = extractDateOnly(payload.date);
  const amountBeforeGst = round2(payload.amountBeforeGst);
  const gstApplicable = Boolean(payload.gstApplicable);
  const gstRate = gstApplicable ? round2(payload.gstRate) : 0;
  const gstClassification = gstApplicable ? payload.gstClassification || 'taxable' : 'non_gst';
  const vendorStateCode = getGstinStateCode(payload.vendorGstin) || settings.stateCode || '29';
  const supplyType = determineSupplyType(settings.stateCode || '29', vendorStateCode, gstClassification);

  let cgstAmount = gstApplicable && gstRate > 0 ? round2(payload.cgstAmount) : 0;
  let sgstAmount = gstApplicable && gstRate > 0 ? round2(payload.sgstAmount) : 0;
  let igstAmount = gstApplicable && gstRate > 0 ? round2(payload.igstAmount) : 0;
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
  const isEdit = Boolean(payload.expenseId && SAFE_ID_REGEX.test(payload.expenseId));
  const expenseId = isEdit ? String(payload.expenseId) : `exp_${Date.now()}_${randomHex(3)}`;
  const prevSnap = isEdit ? await getDoc(doc(db, 'accounting_expenses', expenseId)) : null;
  const prevData = prevSnap?.exists() ? (prevSnap.data() as ExpenseRecord) : undefined;

  const record: ExpenseRecord = {
    expenseId,
    date: dateStr,
    monthKey: getMonthKey(dateStr),
    financialYear: getFinancialYearForDate(dateStr, settings.financialYearStartMonth || 4),
    categoryId: payload.categoryId,
    categoryName: payload.categoryName.trim(),
    vendorName: payload.vendorName.trim(),
    vendorGstin: normalizeGstin(payload.vendorGstin) || '',
    description: (payload.description || '').trim(),
    paymentMethod: (payload.paymentMethod || 'UPI').trim(),
    paymentStatus: payload.paymentStatus || 'paid',
    paymentReference: (payload.paymentReference || '').trim(),
    amountBeforeGst,
    gstApplicable,
    gstClassification,
    gstRate,
    cgstAmount,
    sgstAmount,
    igstAmount,
    totalAmount,
    itcEligible:
      Boolean(payload.itcEligible) && gstApplicable && Boolean(normalizeGstin(payload.vendorGstin)),
    documentId: payload.documentId,
    documentFileName: payload.documentFileName,
    createdBy: prevData?.createdBy || session.uid,
    createdAt: prevData?.createdAt || nowIso,
    updatedBy: session.uid,
    updatedAt: nowIso,
  };

  const audit = createAuditEntry({
    actorUid: session.uid,
    actorName: session.displayName,
    actorRole: session.role,
    module: 'expenses',
    action: prevData ? 'UPDATE_EXPENSE' : 'CREATE_EXPENSE',
    entityType: 'accounting_expenses',
    entityId: expenseId,
    beforeValue: prevData
      ? { totalAmount: prevData.totalAmount, category: prevData.categoryName }
      : undefined,
    afterValue: {
      totalAmount: record.totalAmount,
      category: record.categoryName,
      vendor: record.vendorName,
    },
  });

  const batch = writeBatch(db);
  batch.set(doc(db, 'accounting_expenses', expenseId), stripUndefined(record));
  batch.set(doc(db, 'accounting_audit_logs', audit.logId), stripUndefined(audit));
  await batch.commit();
  return { ok: true, expense: record };
}

export async function fallbackSaveSupplierRecord(
  payload: Partial<SupplierRecord>
): Promise<{ ok: boolean; supplier: SupplierRecord }> {
  const session = await requireFirestoreAuth('write');
  if (!payload.name?.trim()) {
    throw new Error('Supplier name is required.');
  }
  const nowIso = new Date().toISOString();
  const isEdit = Boolean(payload.id && SAFE_ID_REGEX.test(payload.id));
  const id = isEdit ? String(payload.id) : `sup_${Date.now()}_${randomHex(3)}`;
  const prevSnap = isEdit ? await getDoc(doc(db, 'suppliers', id)) : null;
  const prevData = prevSnap?.exists() ? (prevSnap.data() as SupplierRecord) : undefined;

  const cleanGstin = normalizeGstin(payload.gstin);
  const stateCode =
    payload.stateCode || getGstinStateCode(cleanGstin) || resolveStateCodeByName(payload.stateName) || '29';

  const supplier: SupplierRecord = {
    id,
    name: payload.name.trim(),
    gstin: cleanGstin,
    address: (payload.address || '').trim(),
    stateName: (payload.stateName || (stateCode === '29' ? 'Karnataka' : '')).trim(),
    stateCode,
    contactPhone: (payload.contactPhone || '').trim(),
    contactEmail: (payload.contactEmail || '').trim(),
    category: (payload.category || 'Raw Ingredients').trim(),
    notes: (payload.notes || '').trim(),
    active: payload.active !== false,
    createdAt: prevData?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  const audit = createAuditEntry({
    actorUid: session.uid,
    actorName: session.displayName,
    actorRole: session.role,
    module: 'suppliers',
    action: prevData ? 'UPDATE_SUPPLIER' : 'CREATE_SUPPLIER',
    entityType: 'suppliers',
    entityId: id,
    afterValue: { name: supplier.name, gstin: supplier.gstin },
  });

  const batch = writeBatch(db);
  batch.set(doc(db, 'suppliers', id), stripUndefined(supplier));
  batch.set(doc(db, 'accounting_audit_logs', audit.logId), stripUndefined(audit));
  await batch.commit();
  return { ok: true, supplier };
}

export async function fallbackSaveRawInventoryItem(
  payload: Partial<RawInventoryItem>
): Promise<{ ok: boolean; item: RawInventoryItem }> {
  const session = await requireFirestoreAuth('write');
  if (!payload.name?.trim() || !payload.unit?.trim()) {
    throw new Error('Ingredient/material name and unit are required.');
  }
  const nowIso = new Date().toISOString();
  const isEdit = Boolean(payload.itemId && SAFE_ID_REGEX.test(payload.itemId));
  const itemId = isEdit ? String(payload.itemId) : `inv_${Date.now()}_${randomHex(3)}`;
  const prevSnap = isEdit ? await getDoc(doc(db, 'accounting_inventory', itemId)) : null;
  const prevData = prevSnap?.exists() ? (prevSnap.data() as RawInventoryItem) : undefined;

  const openingStock = round2(payload.openingStock ?? prevData?.openingStock ?? 0);
  const lastCostPerUnit =
    payload.lastCostPerUnit !== undefined
      ? round2(payload.lastCostPerUnit)
      : prevData?.lastCostPerUnit;
  const hasReliableCost =
    typeof lastCostPerUnit === 'number' && lastCostPerUnit > 0
      ? true
      : Boolean(prevData?.hasReliableCost);

  const record: RawInventoryItem = {
    itemId,
    name: payload.name.trim(),
    category: (payload.category || 'Raw Ingredients').trim(),
    unit: payload.unit.trim(),
    openingStock,
    purchasedQty: prevData?.purchasedQty ?? 0,
    usedQty: prevData?.usedQty ?? 0,
    wastageQty: prevData?.wastageQty ?? 0,
    adjustmentQty: prevData?.adjustmentQty ?? 0,
    currentStock: prevData ? prevData.currentStock : openingStock,
    minStockThreshold: round2(payload.minStockThreshold ?? prevData?.minStockThreshold ?? 5),
    lastCostPerUnit,
    averageCostPerUnit: payload.averageCostPerUnit ?? lastCostPerUnit ?? prevData?.averageCostPerUnit,
    hasReliableCost,
    active: payload.active !== false,
    updatedAt: nowIso,
    updatedBy: session.uid,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'accounting_inventory', itemId), stripUndefined(record));

  if (!prevData && openingStock > 0) {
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
      actorUid: session.uid,
      createdAt: nowIso,
    };
    batch.set(doc(db, 'accounting_inventory_ledger', ledgerId), stripUndefined(ledger));
  }

  await batch.commit();
  return { ok: true, item: record };
}

export async function fallbackAdjustRawInventory(payload: {
  itemId: string;
  action: RawInventoryAction;
  quantity: number;
  reason: string;
}): Promise<{ ok: boolean; item: RawInventoryItem; ledger: RawInventoryLedgerEntry }> {
  const session = await requireFirestoreAuth('write');
  const cleanReason = (payload.reason || '').trim();
  if (cleanReason.length < 3) {
    throw new Error('A clear reason (at least 3 characters) is required for inventory adjustments.');
  }
  if (!payload.itemId || !SAFE_ID_REGEX.test(payload.itemId)) {
    throw new Error('Valid itemId is required.');
  }
  const qty = round2(payload.quantity);
  if (qty === 0) {
    throw new Error('Adjustment quantity must be non-zero.');
  }

  const prevSnap = await getDoc(doc(db, 'accounting_inventory', payload.itemId));
  if (!prevSnap.exists()) {
    throw new Error('Inventory item not found.');
  }
  const prev = prevSnap.data() as RawInventoryItem;
  const validAction: RawInventoryAction =
    payload.action === 'manual_usage' ||
    payload.action === 'wastage' ||
    payload.action === 'purchase_in'
      ? payload.action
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
    purchasedQty:
      validAction === 'purchase_in' ? round2(prev.purchasedQty + Math.abs(qty)) : prev.purchasedQty,
    usedQty: validAction === 'manual_usage' ? round2(prev.usedQty + Math.abs(qty)) : prev.usedQty,
    wastageQty: validAction === 'wastage' ? round2(prev.wastageQty + Math.abs(qty)) : prev.wastageQty,
    adjustmentQty:
      validAction === 'stock_adjustment' ? round2(prev.adjustmentQty + deltaQty) : prev.adjustmentQty,
    currentStock: newStock,
    updatedAt: nowIso,
    updatedBy: session.uid,
  };

  const unitCost = prev.hasReliableCost ? prev.averageCostPerUnit : undefined;
  const ledgerId = `led_${Date.now()}_${randomHex(3)}`;
  const ledger: RawInventoryLedgerEntry = {
    ledgerId,
    itemId: payload.itemId,
    itemName: prev.name,
    unit: prev.unit,
    action: validAction,
    deltaQty,
    previousStock: prev.currentStock,
    newStock,
    ...(unitCost !== undefined
      ? { unitCost, totalCost: round2(Math.abs(deltaQty) * unitCost) }
      : {}),
    referenceType: 'manual',
    reason: cleanReason,
    actorUid: session.uid,
    createdAt: nowIso,
  };

  const audit = createAuditEntry({
    actorUid: session.uid,
    actorName: session.displayName,
    actorRole: session.role,
    module: 'inventory',
    action: `INVENTORY_${validAction.toUpperCase()}`,
    entityType: 'accounting_inventory',
    entityId: payload.itemId,
    reason: cleanReason,
    beforeValue: { currentStock: prev.currentStock },
    afterValue: { currentStock: newStock, deltaQty },
  });

  const batch = writeBatch(db);
  batch.set(doc(db, 'accounting_inventory', payload.itemId), stripUndefined(updated));
  batch.set(doc(db, 'accounting_inventory_ledger', ledgerId), stripUndefined(ledger));
  batch.set(doc(db, 'accounting_audit_logs', audit.logId), stripUndefined(audit));
  await batch.commit();

  return { ok: true, item: updated, ledger };
}

export async function fallbackSaveProductRecipe(
  payload: Partial<ProductRecipe>
): Promise<{ ok: boolean; recipe: ProductRecipe }> {
  const session = await requireFirestoreAuth('write');
  if (!payload.productId || !payload.productName || !Array.isArray(payload.ingredients)) {
    throw new Error('Product and ingredient mappings are required.');
  }
  const productType = payload.productType === 'cake' ? 'cake' : 'food';
  const recipeId = `rec_${productType}_${payload.productId}`
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
  const nowIso = new Date().toISOString();

  const recipe: ProductRecipe = {
    recipeId,
    productId: payload.productId,
    productType,
    productName: payload.productName,
    ingredients: payload.ingredients.filter(
      (i) => i.inventoryItemId && Number(i.quantityPerOrderUnit) > 0
    ),
    updatedAt: nowIso,
    updatedBy: session.uid,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'product_recipes', recipeId), stripUndefined(recipe));
  await batch.commit();
  return { ok: true, recipe };
}

export async function fallbackSaveGstAdjustment(
  payload: Partial<GstAdjustmentRecord>
): Promise<{ ok: boolean; adjustment: GstAdjustmentRecord }> {
  const session = await requireFirestoreAuth('write');
  if (!payload.type || !payload.description?.trim()) {
    throw new Error('Adjustment type and description are required.');
  }
  const settings = await getSettingsOrDefault();
  const dateStr = extractDateOnly(payload.date);
  const adjustmentId = `gstadj_${Date.now()}_${randomHex(3)}`;
  const record: GstAdjustmentRecord = {
    adjustmentId,
    date: dateStr,
    financialYear: getFinancialYearForDate(dateStr, settings.financialYearStartMonth || 4),
    monthKey: getMonthKey(dateStr),
    type: payload.type,
    description: payload.description.trim(),
    referenceNumber: (payload.referenceNumber || '').trim(),
    taxableImpact: round2(payload.taxableImpact),
    cgstImpact: round2(payload.cgstImpact),
    sgstImpact: round2(payload.sgstImpact),
    igstImpact: round2(payload.igstImpact),
    createdBy: session.uid,
    createdAt: new Date().toISOString(),
  };

  const audit = createAuditEntry({
    actorUid: session.uid,
    actorName: session.displayName,
    actorRole: session.role,
    module: 'gst_management',
    action: 'CREATE_GST_ADJUSTMENT',
    entityType: 'gst_adjustments',
    entityId: adjustmentId,
    afterValue: record,
  });

  const batch = writeBatch(db);
  batch.set(doc(db, 'gst_adjustments', adjustmentId), stripUndefined(record));
  batch.set(doc(db, 'accounting_audit_logs', audit.logId), stripUndefined(audit));
  await batch.commit();
  return { ok: true, adjustment: record };
}

export async function fallbackCreateCaReportRecord(
  payload: Partial<CaReportRecord>
): Promise<{ ok: boolean; report: CaReportRecord }> {
  const session = await requireFirestoreAuth('write');
  if (!payload.title || !payload.periodStart || !payload.periodEnd || !payload.summarySnapshot) {
    throw new Error('Report title, period, and summary snapshot are required.');
  }
  const nowIso = new Date().toISOString();
  const reportId = `rep_${Date.now()}_${randomHex(3)}`;
  const rand3 = Math.floor(100 + Math.random() * 900);
  const reportRefId =
    payload.reportRefId ||
    `ZK-CA-${payload.monthKey || getMonthKey(payload.periodStart)}-${rand3}`;
  const record: CaReportRecord = {
    reportId,
    reportRefId,
    reportType: payload.reportType || 'monthly_ca_report',
    title: payload.title,
    periodStart: payload.periodStart,
    periodEnd: payload.periodEnd,
    monthKey: payload.monthKey || getMonthKey(payload.periodStart),
    financialYear: payload.financialYear || getFinancialYearForDate(payload.periodStart),
    originalPdfDocId: payload.originalPdfDocId,
    originalPdfFileName: payload.originalPdfFileName,
    status: 'pending_review',
    reconciliationWarnings: Array.isArray(payload.reconciliationWarnings)
      ? payload.reconciliationWarnings
      : [],
    summarySnapshot: payload.summarySnapshot,
    generatedBy: session.uid,
    generatedAt: nowIso,
    updatedAt: nowIso,
  };

  const audit = createAuditEntry({
    actorUid: session.uid,
    actorName: session.displayName,
    actorRole: session.role,
    module: 'ca_reports',
    action: 'GENERATE_CA_REPORT',
    entityType: 'ca_reports',
    entityId: reportId,
    afterValue: {
      reportRefId,
      title: record.title,
      originalPdfDocId: record.originalPdfDocId,
    },
  });

  const batch = writeBatch(db);
  batch.set(doc(db, 'ca_reports', reportId), stripUndefined(record));
  batch.set(doc(db, 'accounting_audit_logs', audit.logId), stripUndefined(audit));
  await batch.commit();
  return { ok: true, report: record };
}

export async function fallbackUploadCaReviewedReport(
  reportId: string,
  payload: {
    reviewedPdfDocId: string;
    reviewedPdfFileName: string;
    status: CaReportStatus;
    caName?: string;
    caMembershipNo?: string;
    udin?: string;
    caComments?: string;
  }
): Promise<{ ok: boolean; report: CaReportRecord }> {
  const session = await requireFirestoreAuth('ca_allowed_write');
  if (!SAFE_ID_REGEX.test(reportId)) {
    throw new Error('Invalid reportId.');
  }
  if (!payload.reviewedPdfDocId || !SAFE_ID_REGEX.test(payload.reviewedPdfDocId)) {
    throw new Error('Valid reviewedPdfDocId from vault is required.');
  }
  const existingSnap = await getDoc(doc(db, 'ca_reports', reportId));
  if (!existingSnap.exists()) {
    throw new Error('CA report record not found.');
  }
  const prev = existingSnap.data() as CaReportRecord;
  const nowIso = new Date().toISOString();
  const allowedStatuses: CaReportStatus[] = [
    'pending_review',
    'verified',
    'clarifications_requested',
    'approved',
  ];
  const nextStatus: CaReportStatus = allowedStatuses.includes(payload.status)
    ? payload.status
    : 'verified';

  const patch = {
    reviewedPdfDocId: payload.reviewedPdfDocId,
    reviewedPdfFileName: sanitizeFileName(
      payload.reviewedPdfFileName || `CA_Reviewed_${prev.reportRefId}.pdf`
    ),
    reviewedUploadedAt: nowIso,
    reviewedUploadedBy: session.uid,
    status: nextStatus,
    caName: payload.caName !== undefined ? payload.caName.trim() : prev.caName || '',
    caMembershipNo:
      payload.caMembershipNo !== undefined
        ? payload.caMembershipNo.trim()
        : prev.caMembershipNo || '',
    udin: payload.udin !== undefined ? payload.udin.trim().toUpperCase() : prev.udin || '',
    caComments: payload.caComments !== undefined ? payload.caComments.trim() : prev.caComments || '',
    updatedAt: nowIso,
  };

  const updated: CaReportRecord = { ...prev, ...patch };
  const audit = createAuditEntry({
    actorUid: session.uid,
    actorName: session.displayName || updated.caName || 'CA Reviewer',
    actorRole: session.role,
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
  });

  const batch = writeBatch(db);
  batch.update(doc(db, 'ca_reports', reportId), stripUndefined(patch));
  batch.set(doc(db, 'accounting_audit_logs', audit.logId), stripUndefined(audit));
  await batch.commit();
  return { ok: true, report: updated };
}

export async function fallbackUpdateCaReportStatus(
  reportId: string,
  payload: {
    status: CaReportStatus;
    caName?: string;
    caMembershipNo?: string;
    udin?: string;
    caComments?: string;
  }
): Promise<{ ok: boolean }> {
  const session = await requireFirestoreAuth('ca_allowed_write');
  if (!SAFE_ID_REGEX.test(reportId)) {
    throw new Error('Invalid reportId.');
  }
  const existingSnap = await getDoc(doc(db, 'ca_reports', reportId));
  if (!existingSnap.exists()) {
    throw new Error('Report not found.');
  }
  const prev = existingSnap.data() as CaReportRecord;
  const nowIso = new Date().toISOString();

  const patch = {
    status: payload.status,
    caName: payload.caName !== undefined ? payload.caName.trim() : prev.caName || '',
    caMembershipNo:
      payload.caMembershipNo !== undefined
        ? payload.caMembershipNo.trim()
        : prev.caMembershipNo || '',
    udin: payload.udin !== undefined ? payload.udin.trim().toUpperCase() : prev.udin || '',
    caComments: payload.caComments !== undefined ? payload.caComments.trim() : prev.caComments || '',
    updatedAt: nowIso,
  };

  const audit = createAuditEntry({
    actorUid: session.uid,
    actorName: session.displayName,
    actorRole: session.role,
    module: 'ca_reports',
    action: 'UPDATE_CA_REPORT_STATUS',
    entityType: 'ca_reports',
    entityId: reportId,
    beforeValue: { status: prev.status },
    afterValue: { status: payload.status },
  });

  const batch = writeBatch(db);
  batch.update(doc(db, 'ca_reports', reportId), stripUndefined(patch));
  batch.set(doc(db, 'accounting_audit_logs', audit.logId), stripUndefined(audit));
  await batch.commit();
  return { ok: true };
}

export async function fallbackCreateCaClarification(
  payload: Partial<CaClarificationRecord>
): Promise<{ ok: boolean; clarification: CaClarificationRecord }> {
  const session = await requireFirestoreAuth('ca_allowed_write');
  if (!payload.title?.trim() || !payload.description?.trim()) {
    throw new Error('Clarification title and description are required.');
  }
  const nowIso = new Date().toISOString();
  const clarificationId = `clr_${Date.now()}_${randomHex(3)}`;
  const record: CaClarificationRecord = {
    clarificationId,
    reportRefId: (payload.reportRefId || '').trim(),
    linkedEntityType: payload.linkedEntityType || 'other',
    linkedEntityId: (payload.linkedEntityId || '').trim(),
    dateRaised: toIstDateStr(),
    issueCategory: (payload.issueCategory || 'GST / Invoice Clarification').trim(),
    title: payload.title.trim(),
    description: payload.description.trim(),
    status: 'open',
    raisedBy: session.uid,
    raisedByRole: session.role,
    supportingDocId: payload.supportingDocId,
    supportingFileName: payload.supportingFileName,
    comments: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const audit = createAuditEntry({
    actorUid: session.uid,
    actorName: session.displayName || session.role,
    actorRole: session.role,
    module: 'ca_clarifications',
    action: 'CREATE_CA_CLARIFICATION',
    entityType: 'ca_clarifications',
    entityId: clarificationId,
    afterValue: { title: record.title, reportRefId: record.reportRefId },
  });

  const batch = writeBatch(db);
  batch.set(doc(db, 'ca_clarifications', clarificationId), stripUndefined(record));
  batch.set(doc(db, 'accounting_audit_logs', audit.logId), stripUndefined(audit));
  await batch.commit();
  return { ok: true, clarification: record };
}

export async function fallbackReplyToCaClarification(
  clarificationId: string,
  payload: {
    message?: string;
    status?: CaClarificationStatus;
    attachmentDocId?: string;
    attachmentFileName?: string;
  }
): Promise<{ ok: boolean; clarification: CaClarificationRecord }> {
  const session = await requireFirestoreAuth('ca_allowed_write');
  if (!SAFE_ID_REGEX.test(clarificationId)) {
    throw new Error('Invalid clarificationId.');
  }
  const cleanMsg = (payload.message || '').trim();
  if (!cleanMsg && !payload.status) {
    throw new Error('A reply message or status update is required.');
  }
  const existingSnap = await getDoc(doc(db, 'ca_clarifications', clarificationId));
  if (!existingSnap.exists()) {
    throw new Error('Clarification thread not found.');
  }
  const prev = existingSnap.data() as CaClarificationRecord;
  const nowIso = new Date().toISOString();
  const comments = Array.isArray(prev.comments) ? [...prev.comments] : [];

  if (cleanMsg) {
    comments.push({
      id: `msg_${Date.now()}`,
      authorUid: session.uid,
      authorName: session.displayName || session.role,
      authorRole: session.role,
      message: cleanMsg,
      ...(payload.attachmentDocId ? { attachmentDocId: payload.attachmentDocId } : {}),
      ...(payload.attachmentFileName ? { attachmentFileName: payload.attachmentFileName } : {}),
      createdAt: nowIso,
    });
  }

  const defaultNextStatus: CaClarificationStatus =
    session.role === 'ca_reviewer' ? 'under_ca_review' : 'admin_responded';
  const nextStatus: CaClarificationStatus = payload.status || defaultNextStatus;

  const updated: CaClarificationRecord = {
    ...prev,
    comments,
    status: nextStatus,
    updatedAt: nowIso,
  };

  const audit = createAuditEntry({
    actorUid: session.uid,
    actorName: session.displayName || session.role,
    actorRole: session.role,
    module: 'ca_clarifications',
    action: 'REPLY_CA_CLARIFICATION',
    entityType: 'ca_clarifications',
    entityId: clarificationId,
    afterValue: { status: nextStatus, message: cleanMsg.slice(0, 120) },
  });

  const batch = writeBatch(db);
  batch.set(doc(db, 'ca_clarifications', clarificationId), stripUndefined(updated));
  batch.set(doc(db, 'accounting_audit_logs', audit.logId), stripUndefined(audit));
  await batch.commit();
  return { ok: true, clarification: updated };
}

export async function fallbackSaveAccountingSettings(
  payload: Partial<AccountingSettingsRecord>
): Promise<{ ok: boolean; settings: AccountingSettingsRecord }> {
  const session = await requireFirestoreAuth('write');
  const current = await getSettingsOrDefault();
  const nowIso = new Date().toISOString();

  const updated: AccountingSettingsRecord = {
    ...current,
    ...payload,
    id: 'config',
    gstin: normalizeGstin(payload.gstin !== undefined ? payload.gstin : current.gstin),
    stateCode: (payload.stateCode || current.stateCode || '29').trim().padStart(2, '0'),
    prepCalculationMethod:
      payload.prepCalculationMethod === 'sum' ||
      payload.prepCalculationMethod === 'max_plus_buffer'
        ? payload.prepCalculationMethod
        : payload.prepCalculationMethod === 'max'
          ? 'max'
          : current.prepCalculationMethod,
    prepBufferMinutes: Math.max(
      0,
      Math.min(240, Math.round(Number(payload.prepBufferMinutes ?? current.prepBufferMinutes ?? 10)))
    ),
    updatedAt: nowIso,
    updatedBy: session.uid,
  };

  const audit = createAuditEntry({
    actorUid: session.uid,
    actorName: session.displayName,
    actorRole: session.role,
    module: 'accounting_settings',
    action: 'UPDATE_ACCOUNTING_SETTINGS',
    entityType: 'accounting_settings',
    entityId: 'config',
    beforeValue: { gstin: current.gstin, gstRegistrationStatus: current.gstRegistrationStatus },
    afterValue: { gstin: updated.gstin, gstRegistrationStatus: updated.gstRegistrationStatus },
  });

  const batch = writeBatch(db);
  batch.set(doc(db, 'accounting_settings', 'config'), stripUndefined(updated));
  batch.set(doc(db, 'accounting_audit_logs', audit.logId), stripUndefined(audit));
  await batch.commit();
  return { ok: true, settings: updated };
}

export async function fallbackFetchAccountingTeam(): Promise<{ members: AccountingTeamMember[] }> {
  const session = await requireFirestoreAuth('admin_only');
  if (session.role !== 'super_admin') {
    return { members: [] };
  }
  const members = await fetchCollectionDocs<AccountingTeamMember>('accounting_team', 200);
  return {
    members: members.map((m) => ({
      id: m.id,
      name: m.name,
      email: m.email,
      role: m.role,
      active: m.active,
      createdAt: m.createdAt,
      updatedAt: m.updatedAt || m.createdAt,
      createdBy: m.createdBy,
    })),
  };
}
