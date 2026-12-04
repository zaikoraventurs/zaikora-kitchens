import { buildUnexpectedApiResponseError, parseApiResponse } from './api';
import type { GstWorkingSummaries } from './accountingEngine';
import type {
  AccountingAuditLogRecord,
  AccountingDocumentRecord,
  AccountingSettingsRecord,
  AccountingTeamMember,
  AdminRole,
  CaClarificationRecord,
  CaClarificationStatus,
  CaReportRecord,
  CaReportStatus,
  DashboardMetricsSummary,
  DuplicateMatchSummary,
  ExpenseRecord,
  GstAdjustmentRecord,
  ItcCheckFlag,
  ItcEligibilityStatus,
  OcrConfidenceLevel,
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
} from '../types';

export type HeadersProvider = () => Promise<Record<string, string>>;

export interface AccountingOverviewPayload {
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

export interface OcrExtractionResponse {
  ok: boolean;
  ocrProvider: string;
  extracted: {
    supplierName: string;
    supplierGstin: string;
    supplierAddress: string;
    supplierState: string;
    supplierStateCode: string;
    supplierContact: string;
    invoiceNumber: string;
    invoiceDate: string;
    invoiceType: PurchaseBillRecord['invoiceType'];
    poReference: string;
    invoiceDescription: string;
    supplyType: PurchaseBillRecord['supplyType'];
    items: PurchaseBillItemLine[];
    taxableAmount: number;
    discountTotal: number;
    gstRateSummary: number;
    cgstAmount: number;
    sgstAmount: number;
    igstAmount: number;
    otherCharges: number;
    totalAmount: number;
    paymentMethod: string;
    paymentStatus: PurchaseBillRecord['paymentStatus'];
    amountPaid: number;
    paymentReference: string;
    ocrConfidences: Record<string, OcrConfidenceLevel>;
    ocrWarnings: string[];
  };
  duplicateWarning: DuplicateMatchSummary | null;
  itcPreview: {
    itcStatus: ItcEligibilityStatus;
    itcFlags: ItcCheckFlag[];
  };
}

export class DuplicateBillConflictError extends Error {
  duplicateWarning: DuplicateMatchSummary;
  constructor(message: string, duplicateWarning: DuplicateMatchSummary) {
    super(message);
    this.name = 'DuplicateBillConflictError';
    this.duplicateWarning = duplicateWarning;
  }
}

async function apiJson<T>(
  url: string,
  options: RequestInit,
  getHeaders: HeadersProvider
): Promise<T> {
  const headers = await getHeaders();
  const res = await fetch(url, {
    credentials: 'include',
    ...options,
    headers: {
      ...headers,
      ...(options.headers || {}),
    },
  });
  const parsed = await parseApiResponse<
    T & {
      error?: string;
      duplicateDetected?: boolean;
      duplicateWarning?: DuplicateMatchSummary;
    }
  >(res);
  if (!parsed.isJson || !parsed.data) {
    throw new Error(buildUnexpectedApiResponseError(res, 'Accounting API error'));
  }
  if (!res.ok) {
    if (res.status === 409 && parsed.data.duplicateDetected && parsed.data.duplicateWarning) {
      throw new DuplicateBillConflictError(
        parsed.data.error || 'Duplicate purchase bill detected.',
        parsed.data.duplicateWarning
      );
    }
    throw new Error(parsed.data.error || `Request failed (${res.status}).`);
  }
  return parsed.data;
}

export function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const str = typeof reader.result === 'string' ? reader.result : '';
      const idx = str.indexOf(',');
      resolve(idx >= 0 ? str.slice(idx + 1) : str);
    };
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export async function fetchAccountingOverview(
  getHeaders: HeadersProvider,
  preset: PeriodPreset,
  customStart?: string,
  customEnd?: string
): Promise<AccountingOverviewPayload> {
  const params = new URLSearchParams({ preset });
  if (customStart) params.set('start', customStart);
  if (customEnd) params.set('end', customEnd);
  return apiJson<AccountingOverviewPayload>(
    `/api/accounting/overview?${params.toString()}`,
    { method: 'GET', cache: 'no-store' },
    getHeaders
  );
}

export async function uploadVaultDocument(
  getHeaders: HeadersProvider,
  params: {
    fileName: string;
    mimeType: string;
    base64Data: string;
    category: AccountingDocumentRecord['category'];
  }
): Promise<{ ok: boolean; document: AccountingDocumentRecord }> {
  return apiJson(
    '/api/accounting/documents/upload',
    { method: 'POST', body: JSON.stringify(params) },
    getHeaders
  );
}

export async function fetchVaultDocumentBlob(
  getHeaders: HeadersProvider,
  docId: string,
  inline = false
): Promise<{ blob: Blob; fileName: string; mimeType: string }> {
  const headers = await getHeaders();
  const res = await fetch(
    `/api/accounting/documents/${encodeURIComponent(docId)}/download${inline ? '?inline=1' : ''}`,
    {
      method: 'GET',
      credentials: 'include',
      headers: {
        ...(headers.Authorization ? { Authorization: headers.Authorization } : {}),
        ...(headers['X-Firebase-Auth'] ? { 'X-Firebase-Auth': headers['X-Firebase-Auth'] } : {}),
        'X-Requested-With': 'XMLHttpRequest',
      },
    }
  );
  if (!res.ok) {
    const parsed = await parseApiResponse<{ error?: string }>(res);
    throw new Error(parsed.data?.error || `Unable to download document (${res.status}).`);
  }
  const blob = await res.blob();
  const disp = res.headers.get('content-disposition') || '';
  const match = disp.match(/filename="([^"]+)"/);
  return {
    blob,
    fileName: match?.[1] || `${docId}.pdf`,
    mimeType: res.headers.get('content-type') || blob.type || 'application/octet-stream',
  };
}

export async function runPurchaseBillOcr(
  getHeaders: HeadersProvider,
  params: { documentId?: string; base64Data?: string; mimeType?: string }
): Promise<OcrExtractionResponse> {
  return apiJson(
    '/api/accounting/purchase-bills/ocr',
    { method: 'POST', body: JSON.stringify(params) },
    getHeaders
  );
}

export async function createPurchaseBill(
  getHeaders: HeadersProvider,
  payload: Partial<PurchaseBillRecord>
): Promise<{ ok: boolean; bill: PurchaseBillRecord }> {
  return apiJson(
    '/api/accounting/purchase-bills',
    { method: 'POST', body: JSON.stringify(payload) },
    getHeaders
  );
}

export async function updatePurchaseBill(
  getHeaders: HeadersProvider,
  billId: string,
  payload: Partial<PurchaseBillRecord>
): Promise<{ ok: boolean; bill: PurchaseBillRecord }> {
  return apiJson(
    `/api/accounting/purchase-bills/${encodeURIComponent(billId)}`,
    { method: 'PATCH', body: JSON.stringify(payload) },
    getHeaders
  );
}

export async function deleteUnapprovedPurchaseBill(
  getHeaders: HeadersProvider,
  billId: string,
  reason: string
): Promise<{ ok: boolean }> {
  return apiJson(
    `/api/accounting/purchase-bills/${encodeURIComponent(billId)}/delete`,
    { method: 'POST', body: JSON.stringify({ reason }) },
    getHeaders
  );
}

export async function approvePurchaseBill(
  getHeaders: HeadersProvider,
  billId: string,
  params: { duplicateOverrideReason?: string; addItemsToInventory?: boolean }
): Promise<{ ok: boolean; bill: PurchaseBillRecord; registerEntry: PurchaseRegisterEntry }> {
  return apiJson(
    `/api/accounting/purchase-bills/${encodeURIComponent(billId)}/approve`,
    { method: 'POST', body: JSON.stringify(params) },
    getHeaders
  );
}

export async function correctPurchaseRegisterEntry(
  getHeaders: HeadersProvider,
  registerId: string,
  payload: {
    paymentStatus?: PurchaseRegisterEntry['paymentStatus'];
    amountPaid?: number;
    itcStatus?: ItcEligibilityStatus;
    itcVerifiedByCa?: boolean;
    reason: string;
  }
): Promise<{ ok: boolean; entry: PurchaseRegisterEntry }> {
  return apiJson(
    `/api/accounting/purchase-register/${encodeURIComponent(registerId)}`,
    { method: 'PATCH', body: JSON.stringify(payload) },
    getHeaders
  );
}

export async function syncHistoricalSales(
  getHeaders: HeadersProvider
): Promise<{ ok: boolean; newlySynced: number; creditNotesCreated: number }> {
  return apiJson('/api/accounting/sales/sync-historical', { method: 'POST' }, getHeaders);
}

export async function saveExpenseRecord(
  getHeaders: HeadersProvider,
  payload: Partial<ExpenseRecord>
): Promise<{ ok: boolean; expense: ExpenseRecord }> {
  return apiJson(
    '/api/accounting/expenses',
    { method: 'POST', body: JSON.stringify(payload) },
    getHeaders
  );
}

export async function saveSupplierRecord(
  getHeaders: HeadersProvider,
  payload: Partial<SupplierRecord>
): Promise<{ ok: boolean; supplier: SupplierRecord }> {
  return apiJson(
    '/api/accounting/suppliers',
    { method: 'POST', body: JSON.stringify(payload) },
    getHeaders
  );
}

export async function saveRawInventoryItem(
  getHeaders: HeadersProvider,
  payload: Partial<RawInventoryItem>
): Promise<{ ok: boolean; item: RawInventoryItem }> {
  return apiJson(
    '/api/accounting/inventory/items',
    { method: 'POST', body: JSON.stringify(payload) },
    getHeaders
  );
}

export async function adjustRawInventory(
  getHeaders: HeadersProvider,
  payload: { itemId: string; action: RawInventoryAction; quantity: number; reason: string }
): Promise<{ ok: boolean; item: RawInventoryItem; ledger: RawInventoryLedgerEntry }> {
  return apiJson(
    '/api/accounting/inventory/adjust',
    { method: 'POST', body: JSON.stringify(payload) },
    getHeaders
  );
}

export async function saveProductRecipe(
  getHeaders: HeadersProvider,
  payload: Partial<ProductRecipe>
): Promise<{ ok: boolean; recipe: ProductRecipe }> {
  return apiJson(
    '/api/accounting/recipes',
    { method: 'POST', body: JSON.stringify(payload) },
    getHeaders
  );
}

export async function saveGstAdjustment(
  getHeaders: HeadersProvider,
  payload: Partial<GstAdjustmentRecord>
): Promise<{ ok: boolean; adjustment: GstAdjustmentRecord }> {
  return apiJson(
    '/api/accounting/gst-adjustments',
    { method: 'POST', body: JSON.stringify(payload) },
    getHeaders
  );
}

export async function createCaReportRecord(
  getHeaders: HeadersProvider,
  payload: Partial<CaReportRecord>
): Promise<{ ok: boolean; report: CaReportRecord }> {
  return apiJson(
    '/api/accounting/reports',
    { method: 'POST', body: JSON.stringify(payload) },
    getHeaders
  );
}

export async function uploadCaReviewedReport(
  getHeaders: HeadersProvider,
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
  return apiJson(
    `/api/accounting/reports/${encodeURIComponent(reportId)}/upload-reviewed`,
    { method: 'POST', body: JSON.stringify(payload) },
    getHeaders
  );
}

export async function updateCaReportStatus(
  getHeaders: HeadersProvider,
  reportId: string,
  payload: {
    status: CaReportStatus;
    caName?: string;
    caMembershipNo?: string;
    udin?: string;
    caComments?: string;
  }
): Promise<{ ok: boolean }> {
  return apiJson(
    `/api/accounting/reports/${encodeURIComponent(reportId)}/status`,
    { method: 'PATCH', body: JSON.stringify(payload) },
    getHeaders
  );
}

export async function createCaClarification(
  getHeaders: HeadersProvider,
  payload: Partial<CaClarificationRecord>
): Promise<{ ok: boolean; clarification: CaClarificationRecord }> {
  return apiJson(
    '/api/accounting/clarifications',
    { method: 'POST', body: JSON.stringify(payload) },
    getHeaders
  );
}

export async function replyToCaClarification(
  getHeaders: HeadersProvider,
  clarificationId: string,
  payload: {
    message?: string;
    status?: CaClarificationStatus;
    attachmentDocId?: string;
    attachmentFileName?: string;
  }
): Promise<{ ok: boolean; clarification: CaClarificationRecord }> {
  return apiJson(
    `/api/accounting/clarifications/${encodeURIComponent(clarificationId)}/reply`,
    { method: 'POST', body: JSON.stringify(payload) },
    getHeaders
  );
}

export async function saveAccountingSettings(
  getHeaders: HeadersProvider,
  payload: Partial<AccountingSettingsRecord>
): Promise<{ ok: boolean; settings: AccountingSettingsRecord }> {
  return apiJson(
    '/api/accounting/settings',
    { method: 'PUT', body: JSON.stringify(payload) },
    getHeaders
  );
}

export async function fetchAccountingTeam(
  getHeaders: HeadersProvider
): Promise<{ members: AccountingTeamMember[] }> {
  return apiJson('/api/accounting/team', { method: 'GET', cache: 'no-store' }, getHeaders);
}

export async function saveAccountingTeamMember(
  getHeaders: HeadersProvider,
  payload: { name: string; email: string; password: string; role: AdminRole }
): Promise<{ ok: boolean; member: AccountingTeamMember }> {
  return apiJson(
    '/api/accounting/team',
    { method: 'POST', body: JSON.stringify(payload) },
    getHeaders
  );
}

export async function deactivateAccountingTeamMember(
  getHeaders: HeadersProvider,
  memberId: string
): Promise<{ ok: boolean }> {
  return apiJson(
    `/api/accounting/team/${encodeURIComponent(memberId)}`,
    { method: 'DELETE' },
    getHeaders
  );
}
