import type {
  AccountingAuditLogRecord,
  AccountingSettingsRecord,
  CaClarificationRecord,
  DashboardMetricsSummary,
  DuplicateMatchSummary,
  ExpenseCategoryConfig,
  ExpenseRecord,
  GstAdjustmentRecord,
  GstClassification,
  GstRateConfig,
  GstSupplyType,
  ItcCheckFlag,
  ItcEligibilityStatus,
  OrderItemRecord,
  OrderRecord,
  PeriodPreset,
  PurchaseBillItemLine,
  PurchaseBillRecord,
  PurchaseRegisterEntry,
  RawInventoryItem,
  RawInventoryLedgerEntry,
  SalesRegisterEntry,
  SalesRegisterLineItem,
  SupplierRecord,
} from '../types/index.ts';

export const BUSINESS_IDENTITY = {
  businessName: 'ZAIKORA KITCHENS',
  tradeName: 'ZAIKORA KITCHENS',
  proprietorName: 'Ateeq Ulla Shariff',
  businessType: 'Cloud Kitchen / Food Business',
  businessAddress: 'Brigade Eldorado, Bengaluru, Karnataka, India',
  stateName: 'Karnataka',
  stateCode: '29',
  contactPhone: '8970007665',
  contactEmail: 'contact.zaikoraventures@gmail.com',
  fssaiNumber: '21226189000544',
} as const;

export const INDIAN_STATE_CODES: ReadonlyArray<{ code: string; name: string }> = [
  { code: '01', name: 'Jammu and Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu' },
  { code: '27', name: 'Maharashtra' },
  { code: '28', name: 'Andhra Pradesh (Old)' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' },
  { code: '35', name: 'Andaman and Nicobar Islands' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '38', name: 'Ladakh' },
];

export const DEFAULT_GST_RATES: GstRateConfig[] = [
  { id: 'gst_0', label: '0% (Exempt / Nil Rated)', rate: 0, cgstRate: 0, sgstRate: 0, igstRate: 0, classification: 'nil_rated', active: true },
  { id: 'gst_5', label: '5% GST (2.5% CGST + 2.5% SGST)', rate: 5, cgstRate: 2.5, sgstRate: 2.5, igstRate: 5, classification: 'taxable', active: true },
  { id: 'gst_12', label: '12% GST (6% CGST + 6% SGST)', rate: 12, cgstRate: 6, sgstRate: 6, igstRate: 12, classification: 'taxable', active: true },
  { id: 'gst_18', label: '18% GST (9% CGST + 9% SGST)', rate: 18, cgstRate: 9, sgstRate: 9, igstRate: 18, classification: 'taxable', active: true },
  { id: 'gst_28', label: '28% GST (14% CGST + 14% SGST)', rate: 28, cgstRate: 14, sgstRate: 14, igstRate: 28, classification: 'taxable', active: true },
];

export const DEFAULT_EXPENSE_CATEGORIES: ExpenseCategoryConfig[] = [
  { id: 'gas_fuel', name: 'Gas & Fuel', defaultGstRate: 5, itcEligibleDefault: true, active: true, isSystem: true },
  { id: 'electricity', name: 'Electricity', defaultGstRate: 0, itcEligibleDefault: false, active: true, isSystem: true },
  { id: 'rent', name: 'Rent', defaultGstRate: 18, itcEligibleDefault: true, active: true, isSystem: true },
  { id: 'packaging', name: 'Packaging Materials', defaultGstRate: 18, itcEligibleDefault: true, active: true, isSystem: true },
  { id: 'staff_salary', name: 'Staff Salary & Wages', defaultGstRate: 0, itcEligibleDefault: false, active: true, isSystem: true },
  { id: 'delivery_charges', name: 'Delivery & Logistics', defaultGstRate: 18, itcEligibleDefault: true, active: true, isSystem: true },
  { id: 'maintenance', name: 'Kitchen Maintenance', defaultGstRate: 18, itcEligibleDefault: true, active: true, isSystem: true },
  { id: 'equipment_repairs', name: 'Equipment Repairs', defaultGstRate: 18, itcEligibleDefault: true, active: true, isSystem: true },
  { id: 'internet_software', name: 'Internet & Software', defaultGstRate: 18, itcEligibleDefault: true, active: true, isSystem: true },
  { id: 'marketing', name: 'Marketing & Promotion', defaultGstRate: 18, itcEligibleDefault: true, active: true, isSystem: true },
  { id: 'razorpay_fees', name: 'Payment Gateway / Razorpay Fees', defaultGstRate: 18, itcEligibleDefault: true, active: true, isSystem: true },
  { id: 'miscellaneous', name: 'Miscellaneous Expenses', defaultGstRate: 0, itcEligibleDefault: false, active: true, isSystem: true },
];

export const DEFAULT_INVENTORY_UNITS = ['kg', 'g', 'L', 'ml', 'pcs', 'packets', 'boxes'];

export function createDefaultAccountingSettings(): AccountingSettingsRecord {
  return {
    id: 'config',
    businessName: BUSINESS_IDENTITY.businessName,
    tradeName: BUSINESS_IDENTITY.tradeName,
    proprietorName: BUSINESS_IDENTITY.proprietorName,
    businessType: BUSINESS_IDENTITY.businessType,
    businessAddress: BUSINESS_IDENTITY.businessAddress,
    stateName: BUSINESS_IDENTITY.stateName,
    stateCode: BUSINESS_IDENTITY.stateCode,
    gstin: '',
    gstRegistrationStatus: 'registered',
    fssaiNumber: BUSINESS_IDENTITY.fssaiNumber,
    contactPhone: BUSINESS_IDENTITY.contactPhone,
    contactEmail: BUSINESS_IDENTITY.contactEmail,
    financialYearStartMonth: 4,
    invoicePrefix: 'ZK/INV/',
    creditNotePrefix: 'ZK/CN/',
    defaultFoodGstRate: 5,
    defaultCakeGstRate: 5,
    defaultSalesGstClassification: 'taxable',
    pricesIncludeGst: true,
    gstRates: DEFAULT_GST_RATES.map((r) => ({ ...r })),
    expenseCategories: DEFAULT_EXPENSE_CATEGORIES.map((c) => ({ ...c })),
    inventoryUnits: [...DEFAULT_INVENTORY_UNITS],
    prepCalculationMethod: 'max',
    prepBufferMinutes: 10,
  };
}

export function round2(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function formatInr(amount: number, useRupeeSymbol = true): string {
  const safe = round2(amount);
  const absFormatted = Math.abs(safe).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const prefix = useRupeeSymbol ? '₹' : 'Rs. ';
  return safe < 0 ? `-${prefix}${absFormatted}` : `${prefix}${absFormatted}`;
}

export function toIstDateStr(input?: Date | string | number): string {
  let d: Date;
  if (input instanceof Date) {
    d = input;
  } else if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    return input.trim();
  } else if (typeof input === 'string' || typeof input === 'number') {
    const parsed = new Date(input);
    d = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  } else {
    d = new Date();
  }
  const istOffsetMs = 330 * 60 * 1000;
  const ist = new Date(d.getTime() + istOffsetMs);
  return ist.toISOString().slice(0, 10);
}

export function extractDateOnly(raw?: unknown): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const ms = Date.parse(trimmed);
    if (Number.isFinite(ms)) return toIstDateStr(ms);
  } else if (typeof raw === 'number' && Number.isFinite(raw)) {
    return toIstDateStr(raw);
  }
  return toIstDateStr();
}

export function getMonthKey(dateStr: string): string {
  const clean = extractDateOnly(dateStr);
  return clean.slice(0, 7);
}

export function getFinancialYearForDate(dateStr: string, startMonth = 4): string {
  const clean = extractDateOnly(dateStr);
  const year = Number(clean.slice(0, 4));
  const month = Number(clean.slice(5, 7));
  if (!Number.isFinite(year) || !Number.isFinite(month)) return '2026-27';
  const fyStartYear = month >= startMonth ? year : year - 1;
  const fyEndShort = String((fyStartYear + 1) % 100).padStart(2, '0');
  return `${fyStartYear}-${fyEndShort}`;
}

export function resolvePeriodRange(
  preset: PeriodPreset,
  customStart?: string,
  customEnd?: string,
  nowDateStr?: string
): { start: string; end: string; label: string } {
  const today = nowDateStr ? extractDateOnly(nowDateStr) : toIstDateStr();
  const [yStr, mStr, dStr] = today.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);

  const fmt = (yr: number, mo: number, dy: number) =>
    `${yr}-${String(mo).padStart(2, '0')}-${String(dy).padStart(2, '0')}`;

  if (preset === 'today') {
    return { start: today, end: today, label: `Today (${today})` };
  }
  if (preset === 'yesterday') {
    const dt = new Date(Date.UTC(y, m - 1, d - 1));
    const yday = dt.toISOString().slice(0, 10);
    return { start: yday, end: yday, label: `Yesterday (${yday})` };
  }
  if (preset === 'this_week') {
    const dt = new Date(Date.UTC(y, m - 1, d));
    const dow = dt.getUTCDay();
    const diffToMon = dow === 0 ? 6 : dow - 1;
    const mon = new Date(Date.UTC(y, m - 1, d - diffToMon));
    const start = mon.toISOString().slice(0, 10);
    return { start, end: today, label: `This Week (${start} to ${today})` };
  }
  if (preset === 'this_month') {
    const start = fmt(y, m, 1);
    return { start, end: today, label: `This Month (${start.slice(0, 7)})` };
  }
  if (preset === 'previous_month') {
    const prevFirst = new Date(Date.UTC(y, m - 2, 1));
    const prevLast = new Date(Date.UTC(y, m - 1, 0));
    const start = prevFirst.toISOString().slice(0, 10);
    const end = prevLast.toISOString().slice(0, 10);
    return { start, end, label: `Previous Month (${start.slice(0, 7)})` };
  }
  if (preset === 'current_quarter') {
    const qStartMonth = Math.floor((m - 1) / 3) * 3 + 1;
    const start = fmt(y, qStartMonth, 1);
    return { start, end: today, label: `Current Quarter (${start} to ${today})` };
  }
  if (preset === 'financial_year') {
    const fyStartYear = m >= 4 ? y : y - 1;
    const start = fmt(fyStartYear, 4, 1);
    const end = fmt(fyStartYear + 1, 3, 31);
    return { start, end, label: `FY ${fyStartYear}-${String((fyStartYear + 1) % 100).padStart(2, '0')}` };
  }
  const s = customStart && /^\d{4}-\d{2}-\d{2}$/.test(customStart) ? customStart : fmt(y, m, 1);
  const e = customEnd && /^\d{4}-\d{2}-\d{2}$/.test(customEnd) ? customEnd : today;
  return s <= e
    ? { start: s, end: e, label: `${s} to ${e}` }
    : { start: e, end: s, label: `${e} to ${s}` };
}

export function isDateInRange(dateStr: string, start: string, end: string): boolean {
  const clean = extractDateOnly(dateStr);
  return clean >= start && clean <= end;
}

export function normalizeGstin(raw?: string): string {
  return (raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export function isValidGstin(raw?: string): boolean {
  const clean = normalizeGstin(raw);
  if (!clean) return false;
  if (!GSTIN_REGEX.test(clean)) return false;
  const code = clean.slice(0, 2);
  return INDIAN_STATE_CODES.some((s) => s.code === code);
}

export function getGstinStateCode(gstin?: string): string {
  const clean = normalizeGstin(gstin);
  if (clean.length >= 2 && /^\d{2}/.test(clean)) {
    return clean.slice(0, 2);
  }
  return '';
}

export function resolveStateNameByCode(code?: string): string {
  if (!code) return '';
  const clean = code.trim().padStart(2, '0');
  return INDIAN_STATE_CODES.find((s) => s.code === clean)?.name || '';
}

export function resolveStateCodeByName(name?: string): string {
  if (!name) return '';
  const lower = name.trim().toLowerCase();
  const exact = INDIAN_STATE_CODES.find((s) => s.name.toLowerCase() === lower);
  if (exact) return exact.code;
  const partial = INDIAN_STATE_CODES.find(
    (s) => s.name.toLowerCase().includes(lower) || lower.includes(s.name.toLowerCase())
  );
  return partial?.code || '';
}

export function determineSupplyType(
  businessStateCode: string,
  counterpartyStateCode?: string,
  classification: GstClassification = 'taxable'
): GstSupplyType {
  if (classification === 'exempt') return 'exempt';
  if (classification === 'nil_rated') return 'nil_rated';
  if (classification === 'non_gst') return 'non_gst';
  const bCode = (businessStateCode || '29').trim().padStart(2, '0');
  const cCode = (counterpartyStateCode || '').trim().padStart(2, '0');
  if (!cCode || cCode === bCode) {
    return 'intra_state';
  }
  return 'inter_state';
}

export function recalculatePurchaseLine(
  line: Partial<PurchaseBillItemLine> & { preserveExplicitTax?: boolean },
  supplyType: GstSupplyType
): PurchaseBillItemLine {
  const qty = Math.max(0, round2(line.quantity ?? 0));
  let unitPrice = Math.max(0, round2(line.unitPrice ?? 0));
  const discount = Math.max(0, round2(line.discount ?? 0));
  const explicitTaxable = round2(line.taxableValue ?? 0);
  const rawTaxable =
    unitPrice === 0 && explicitTaxable > 0
      ? explicitTaxable
      : round2(Math.max(0, qty * unitPrice - discount));
  if (unitPrice === 0 && rawTaxable > 0 && qty > 0) {
    unitPrice = round2((rawTaxable + discount) / qty);
  }
  const classification: GstClassification =
    line.gstClassification === 'exempt' ||
    line.gstClassification === 'nil_rated' ||
    line.gstClassification === 'non_gst'
      ? line.gstClassification
      : 'taxable';
  const gstRate = classification === 'taxable' ? Math.max(0, round2(line.gstRate ?? 0)) : 0;

  let cgstAmount = round2(line.cgstAmount ?? 0);
  let sgstAmount = round2(line.sgstAmount ?? 0);
  let igstAmount = round2(line.igstAmount ?? 0);

  if (classification !== 'taxable' || gstRate === 0) {
    cgstAmount = 0;
    sgstAmount = 0;
    igstAmount = 0;
  } else if (supplyType === 'inter_state') {
    if (!line.preserveExplicitTax || igstAmount === 0) {
      igstAmount = rawTaxable > 0 ? round2((rawTaxable * gstRate) / 100) : 0;
    }
    cgstAmount = 0;
    sgstAmount = 0;
  } else {
    if (!line.preserveExplicitTax || (cgstAmount === 0 && sgstAmount === 0)) {
      const half = rawTaxable > 0 ? round2((rawTaxable * (gstRate / 2)) / 100) : 0;
      cgstAmount = half;
      sgstAmount = half;
    }
    igstAmount = 0;
  }

  const lineTotal = round2(rawTaxable + cgstAmount + sgstAmount + igstAmount);

  return {
    id: line.id || `line_${Math.random().toString(36).slice(2, 8)}`,
    itemName: String(line.itemName || '').trim(),
    description: line.description ? String(line.description).trim() : '',
    hsnOrSac: line.hsnOrSac ? String(line.hsnOrSac).trim() : '',
    quantity: qty,
    unit: String(line.unit || 'pcs').trim() || 'pcs',
    unitPrice,
    discount,
    taxableValue: rawTaxable,
    gstClassification: classification,
    gstRate,
    cgstAmount,
    sgstAmount,
    igstAmount,
    lineTotal,
    inventoryItemId: line.inventoryItemId,
    addToInventory: Boolean(line.addToInventory),
  };
}

export function findDuplicatePurchaseBill(
  candidate: {
    billId?: string;
    supplierGstin?: string;
    supplierName?: string;
    invoiceNumber?: string;
    invoiceDate?: string;
    totalAmount?: number;
  },
  existingBills: PurchaseBillRecord[]
): DuplicateMatchSummary | null {
  const cGstin = normalizeGstin(candidate.supplierGstin);
  const cInvNo = (candidate.invoiceNumber || '').trim().toUpperCase().replace(/\s+/g, '');
  const cDate = candidate.invoiceDate ? extractDateOnly(candidate.invoiceDate) : '';
  const cTotal = round2(candidate.totalAmount ?? 0);
  const cSupplierName = (candidate.supplierName || '').trim().toLowerCase();

  for (const bill of existingBills) {
    if (bill.status === 'deleted' || bill.status === 'rejected') continue;
    if (candidate.billId && bill.billId === candidate.billId) continue;

    const bGstin = normalizeGstin(bill.supplierGstin);
    const bInvNo = (bill.invoiceNumber || '').trim().toUpperCase().replace(/\s+/g, '');
    const bDate = bill.invoiceDate ? extractDateOnly(bill.invoiceDate) : '';
    const bTotal = round2(bill.totalAmount);
    const bSupplierName = (bill.supplierName || '').trim().toLowerCase();

    const sameInvoiceNo = Boolean(cInvNo && bInvNo && cInvNo === bInvNo);
    const sameGstin = Boolean(cGstin && bGstin && cGstin === bGstin);
    const sameDate = Boolean(cDate && bDate && cDate === bDate);
    const sameTotal = cTotal > 0 && bTotal > 0 && Math.abs(cTotal - bTotal) <= 1;
    const sameSupplierName = Boolean(cSupplierName && bSupplierName && cSupplierName === bSupplierName);

    const reasons: string[] = [];
    if (sameGstin && sameInvoiceNo) {
      reasons.push('Same Supplier GSTIN and Invoice Number');
    } else if (sameSupplierName && sameInvoiceNo) {
      reasons.push('Same Supplier Name and Invoice Number');
    } else if (sameGstin && sameDate && sameTotal) {
      reasons.push('Same Supplier GSTIN, Invoice Date, and Invoice Total');
    } else if (sameInvoiceNo && sameDate && sameTotal) {
      reasons.push('Same Invoice Number, Date, and Total Amount');
    }

    if (reasons.length > 0) {
      return {
        matchedBillId: bill.billId,
        matchedInvoiceNumber: bill.invoiceNumber || '(no number)',
        matchedInvoiceDate: bill.invoiceDate || '',
        matchedSupplierName: bill.supplierName || '(unknown supplier)',
        matchedSupplierGstin: bill.supplierGstin || '',
        matchedTotalAmount: bTotal,
        matchReason: reasons.join('; '),
      };
    }
  }
  return null;
}

const POTENTIALLY_BLOCKED_ITC_KEYWORDS = [
  'restaurant food',
  'staff lunch',
  'staff dinner',
  'personal',
  'beverages for staff',
  'outing',
  'alcohol',
  'liquor',
  'tobacco',
  'club membership',
  'motor car',
  'cab personal',
  'health insurance',
  'beauty treatment',
  'gift',
];

export function evaluatePurchaseBillItc(
  bill: Partial<PurchaseBillRecord>,
  suppliers: SupplierRecord[],
  existingBills: PurchaseBillRecord[]
): { itcStatus: ItcEligibilityStatus; itcFlags: ItcCheckFlag[] } {
  const flags: ItcCheckFlag[] = [];
  const totalGst = round2((bill.cgstAmount || 0) + (bill.sgstAmount || 0) + (bill.igstAmount || 0));

  if (totalGst <= 0 || bill.invoiceType === 'bill_of_supply' || bill.invoiceType === 'cash_memo') {
    flags.push({
      code: 'NO_GST_CHARGED',
      severity: 'info',
      message: 'No GST tax charged on this bill or bill of supply / cash memo — zero ITC claimable.',
    });
    return { itcStatus: 'ineligible', itcFlags: flags };
  }

  const gstin = normalizeGstin(bill.supplierGstin);
  if (!gstin) {
    flags.push({
      code: 'MISSING_SUPPLIER_GSTIN',
      severity: 'error',
      message: 'Supplier GSTIN is missing — ITC cannot be claimed without valid supplier GSTIN.',
    });
  } else if (!isValidGstin(gstin)) {
    flags.push({
      code: 'INVALID_SUPPLIER_GSTIN',
      severity: 'error',
      message: `Supplier GSTIN "${gstin}" failed GSTIN format validation.`,
    });
  }

  if (!bill.invoiceNumber || !String(bill.invoiceNumber).trim()) {
    flags.push({
      code: 'MISSING_INVOICE_NO',
      severity: 'error',
      message: 'Supplier Invoice Number is missing.',
    });
  }

  if (!bill.invoiceDate || !/^\d{4}-\d{2}-\d{2}$/.test(extractDateOnly(bill.invoiceDate))) {
    flags.push({
      code: 'MISSING_INVOICE_DATE',
      severity: 'error',
      message: 'Invoice Date is missing or unverified.',
    });
  }

  const cgst = round2(bill.cgstAmount || 0);
  const sgst = round2(bill.sgstAmount || 0);
  const igst = round2(bill.igstAmount || 0);
  if (bill.supplyType === 'intra_state' && igst > 0) {
    flags.push({
      code: 'INTRA_STATE_IGST_MISMATCH',
      severity: 'error',
      message: 'Intra-state Karnataka supplier bill shows IGST instead of CGST + SGST.',
    });
  }
  if (bill.supplyType === 'inter_state' && (cgst > 0 || sgst > 0)) {
    flags.push({
      code: 'INTER_STATE_CGST_MISMATCH',
      severity: 'error',
      message: 'Inter-state supplier bill shows CGST/SGST instead of IGST.',
    });
  }
  if (bill.supplyType === 'intra_state' && Math.abs(cgst - sgst) > 1) {
    flags.push({
      code: 'CGST_SGST_UNEQUAL',
      severity: 'warning',
      message: 'CGST and SGST amounts differ on an intra-state tax invoice.',
    });
  }

  const matchedSupplier = suppliers.find(
    (s) =>
      (gstin && normalizeGstin(s.gstin) === gstin) ||
      (bill.supplierName && s.name.trim().toLowerCase() === bill.supplierName.trim().toLowerCase())
  );
  if (matchedSupplier && gstin && matchedSupplier.gstin && normalizeGstin(matchedSupplier.gstin) !== gstin) {
    flags.push({
      code: 'SUPPLIER_GSTIN_MISMATCH',
      severity: 'warning',
      message: `Entered GSTIN (${gstin}) differs from supplier master GSTIN (${matchedSupplier.gstin}).`,
    });
  }

  const dup = findDuplicatePurchaseBill(
    {
      billId: bill.billId,
      supplierGstin: bill.supplierGstin,
      supplierName: bill.supplierName,
      invoiceNumber: bill.invoiceNumber,
      invoiceDate: bill.invoiceDate,
      totalAmount: bill.totalAmount,
    },
    existingBills
  );
  if (dup) {
    flags.push({
      code: 'DUPLICATE_RISK',
      severity: 'error',
      message: `Potential duplicate of invoice ${dup.matchedInvoiceNumber} (${dup.matchReason}).`,
    });
  }

  const textBlob = [
    bill.invoiceDescription || '',
    ...(Array.isArray(bill.items) ? bill.items.map((i) => `${i.itemName} ${i.description || ''}`) : []),
  ]
    .join(' ')
    .toLowerCase();

  for (const kw of POTENTIALLY_BLOCKED_ITC_KEYWORDS) {
    if (textBlob.includes(kw)) {
      flags.push({
        code: 'SECTION_17_5_CHECK',
        severity: 'warning',
        message: `Contains "${kw}" — Section 17(5) CGST Act may block or restrict ITC; mark for CA verification.`,
      });
      break;
    }
  }

  const hasError = flags.some((f) => f.severity === 'error');
  const hasWarning = flags.some((f) => f.severity === 'warning');

  if (hasError) {
    return { itcStatus: 'ineligible', itcFlags: flags };
  }
  if (hasWarning) {
    return { itcStatus: 'needs_review', itcFlags: flags };
  }
  return { itcStatus: 'eligible', itcFlags: flags };
}

export function buildSalesRegisterEntryForOrder(params: {
  order: Partial<OrderRecord> & { orderId: string };
  items: OrderItemRecord[];
  settings: AccountingSettingsRecord;
}): SalesRegisterEntry | null {
  const { order, items, settings } = params;
  const pStatus = String(order.paymentStatus || '').toLowerCase();
  const oStatus = String(order.status || '').toUpperCase();

  // Strictly exclude pending / failed / unpaid orders
  if (
    pStatus === 'pending' ||
    pStatus === 'failed' ||
    oStatus === 'PAYMENT PENDING' ||
    oStatus === 'PAYMENT FAILED'
  ) {
    return null;
  }

  const verifiedDateIso =
    typeof order.paymentVerifiedAt === 'string' && order.paymentVerifiedAt
      ? order.paymentVerifiedAt
      : typeof order.createdAt === 'string' && order.createdAt
        ? order.createdAt
        : new Date().toISOString();
  const orderDate = extractDateOnly(verifiedDateIso);
  const financialYear = getFinancialYearForDate(orderDate, settings.financialYearStartMonth || 4);
  const monthKey = getMonthKey(orderDate);

  const gstClassification: GstClassification =
    settings.gstRegistrationStatus === 'unregistered'
      ? 'non_gst'
      : settings.defaultSalesGstClassification || 'taxable';

  const supplyType = (
    gstClassification === 'taxable' ? 'intra_state' : gstClassification
  ) as GstSupplyType;

  const lineItems: SalesRegisterLineItem[] = [];
  let itemsTaxable = 0;
  let itemsCgst = 0;
  let itemsSgst = 0;
  let itemsIgst = 0;

  for (const item of items) {
    const rate =
      gstClassification === 'taxable'
        ? item.productType === 'cake'
          ? round2(settings.defaultCakeGstRate ?? 5)
          : round2(settings.defaultFoodGstRate ?? 5)
        : 0;
    const lineGross = round2(item.lineTotal || item.originalPrice * item.quantity);
    let taxable = lineGross;
    let totalGst = 0;

    if (gstClassification === 'taxable' && rate > 0) {
      if (settings.pricesIncludeGst) {
        taxable = round2((lineGross * 100) / (100 + rate));
        totalGst = round2(lineGross - taxable);
      } else {
        taxable = lineGross;
        totalGst = round2((taxable * rate) / 100);
      }
    }

    const cgst = supplyType === 'intra_state' ? round2(totalGst / 2) : 0;
    const sgst = supplyType === 'intra_state' ? round2(totalGst - cgst) : 0;
    const igst = supplyType === 'inter_state' ? totalGst : 0;

    itemsTaxable = round2(itemsTaxable + taxable);
    itemsCgst = round2(itemsCgst + cgst);
    itemsSgst = round2(itemsSgst + sgst);
    itemsIgst = round2(itemsIgst + igst);

    lineItems.push({
      productId: item.productId,
      productType: item.productType,
      name: item.name,
      quantity: item.quantity,
      unitPrice: round2(item.originalPrice),
      lineGross,
      taxableValue: taxable,
      gstRate: rate,
      cgstAmount: cgst,
      sgstAmount: sgst,
      igstAmount: igst,
    });
  }

  const deliveryCharge = round2(order.deliveryCharge || 0);
  const handlingCharge = round2(order.handlingCharge || 0);
  const additionalChargesTotal = round2(order.additionalChargesTotal || 0);
  const couponDiscount = round2(order.couponDiscount || 0);
  const chargesGross = round2(deliveryCharge + handlingCharge + additionalChargesTotal);
  const grossCollected = round2(order.finalAmount || 0);

  // If itemized lines couldn't be loaded or coupon discounted total, derive pro-rata taxable vs GST
  const blendedRate =
    gstClassification === 'taxable' ? round2(settings.defaultFoodGstRate ?? 5) : 0;

  let taxableValue = 0;
  let cgstAmount = 0;
  let sgstAmount = 0;
  let igstAmount = 0;

  if (lineItems.length > 0 && couponDiscount === 0 && chargesGross === 0 && Math.abs((itemsTaxable + itemsCgst + itemsSgst + itemsIgst) - grossCollected) <= 1) {
    taxableValue = itemsTaxable;
    cgstAmount = itemsCgst;
    sgstAmount = itemsSgst;
    igstAmount = itemsIgst;
  } else if (gstClassification === 'taxable' && blendedRate > 0) {
    if (settings.pricesIncludeGst) {
      taxableValue = round2((grossCollected * 100) / (100 + blendedRate));
      const gst = round2(grossCollected - taxableValue);
      cgstAmount = supplyType === 'intra_state' ? round2(gst / 2) : 0;
      sgstAmount = supplyType === 'intra_state' ? round2(gst - cgstAmount) : 0;
      igstAmount = supplyType === 'inter_state' ? gst : 0;
    } else {
      taxableValue = grossCollected;
      const gst = round2((taxableValue * blendedRate) / 100);
      cgstAmount = supplyType === 'intra_state' ? round2(gst / 2) : 0;
      sgstAmount = supplyType === 'intra_state' ? round2(gst - cgstAmount) : 0;
      igstAmount = supplyType === 'inter_state' ? gst : 0;
    }
  } else {
    taxableValue = grossCollected;
  }

  const outputGstTotal = round2(cgstAmount + sgstAmount + igstAmount);
  const prefix = (settings.invoicePrefix || 'ZK/INV/').trim();
  const invoiceNumber = `${prefix}${order.orderId}`;
  const nowIso = new Date().toISOString();

  return {
    salesId: order.orderId,
    recordType: 'sale',
    orderId: order.orderId,
    invoiceNumber,
    orderDate,
    financialYear,
    monthKey,
    customerId: String(order.customerId || ''),
    customerSummary: order.customerName
      ? `${order.customerName}${order.customerPhone ? ` (${order.customerPhone})` : ''}`
      : 'Online Customer',
    fulfillmentType: order.fulfillmentType === 'collection' ? 'collection' : 'delivery',
    paymentMethod: 'Razorpay Online',
    razorpayOrderId: order.razorpayOrderId,
    razorpayPaymentId: order.razorpayPaymentId,
    gstClassification,
    supplyType,
    gstRate: blendedRate,
    taxableValue,
    cgstAmount,
    sgstAmount,
    igstAmount,
    outputGstTotal,
    autoDiscountTotal: round2(order.autoDiscountTotal || 0),
    couponDiscount,
    deliveryCharge,
    handlingCharge,
    additionalChargesTotal,
    grossAmount: grossCollected,
    paymentCollectedAmount: grossCollected,
    refundAmount: 0,
    orderStatus: String(order.status || 'PAYMENT VERIFIED'),
    paymentStatus: String(order.paymentStatus || 'successful'),
    items: lineItems,
    syncedAt: nowIso,
    updatedAt: nowIso,
  };
}

export function buildCreditNoteEntryForOrder(params: {
  originalSale: SalesRegisterEntry;
  refundAmount: number;
  refundId?: string;
  reason?: string;
  orderStatus?: string;
  paymentStatus?: string;
  settings: AccountingSettingsRecord;
}): SalesRegisterEntry {
  const { originalSale, refundAmount, refundId, reason, orderStatus, paymentStatus, settings } = params;
  const refundSafe = Math.min(originalSale.grossAmount, Math.max(0, round2(refundAmount || originalSale.grossAmount)));
  const ratio = originalSale.grossAmount > 0 ? refundSafe / originalSale.grossAmount : 1;

  const negTaxable = -round2(originalSale.taxableValue * ratio);
  const negCgst = -round2(originalSale.cgstAmount * ratio);
  const negSgst = -round2(originalSale.sgstAmount * ratio);
  const negIgst = -round2(originalSale.igstAmount * ratio);
  const negGst = round2(negCgst + negSgst + negIgst);

  const today = toIstDateStr();
  const financialYear = getFinancialYearForDate(today, settings.financialYearStartMonth || 4);
  const monthKey = getMonthKey(today);
  const nowIso = new Date().toISOString();
  const cnId = `CN_${originalSale.orderId}`;
  const cnPrefix = (settings.creditNotePrefix || 'ZK/CN/').trim();

  return {
    salesId: cnId,
    recordType: 'credit_note',
    orderId: originalSale.orderId,
    referenceSalesId: originalSale.salesId,
    invoiceNumber: `${cnPrefix}${originalSale.orderId}`,
    orderDate: today,
    financialYear,
    monthKey,
    customerId: originalSale.customerId,
    customerSummary: originalSale.customerSummary,
    fulfillmentType: originalSale.fulfillmentType,
    paymentMethod: 'Razorpay Refund',
    razorpayOrderId: originalSale.razorpayOrderId,
    razorpayPaymentId: originalSale.razorpayPaymentId,
    refundId: refundId || originalSale.refundId,
    gstClassification: originalSale.gstClassification,
    supplyType: originalSale.supplyType,
    gstRate: originalSale.gstRate,
    taxableValue: negTaxable,
    cgstAmount: negCgst,
    sgstAmount: negSgst,
    igstAmount: negIgst,
    outputGstTotal: negGst,
    autoDiscountTotal: 0,
    couponDiscount: 0,
    deliveryCharge: 0,
    handlingCharge: 0,
    additionalChargesTotal: 0,
    grossAmount: -refundSafe,
    paymentCollectedAmount: 0,
    refundAmount: refundSafe,
    orderStatus: orderStatus || 'REFUNDED',
    paymentStatus: paymentStatus || 'refunded',
    items: [],
    syncedAt: nowIso,
    updatedAt: nowIso,
    notes: reason || `Refund / cancellation reversal against ${originalSale.invoiceNumber}`,
  };
}

export function aggregateDashboardMetrics(params: {
  periodStart: string;
  periodEnd: string;
  sales: SalesRegisterEntry[];
  purchaseBills: PurchaseBillRecord[];
  purchaseRegister: PurchaseRegisterEntry[];
  expenses: ExpenseRecord[];
  gstAdjustments: GstAdjustmentRecord[];
  inventoryItems: RawInventoryItem[];
  inventoryLedger: RawInventoryLedgerEntry[];
  clarifications: CaClarificationRecord[];
  lowStockMenuCount: number;
  settings: AccountingSettingsRecord;
}): DashboardMetricsSummary {
  const {
    periodStart,
    periodEnd,
    sales,
    purchaseBills,
    purchaseRegister,
    expenses,
    gstAdjustments,
    inventoryItems,
    inventoryLedger,
    clarifications,
    lowStockMenuCount,
    settings,
  } = params;

  const today = toIstDateStr();
  const thisMonthPrefix = today.slice(0, 7);
  const currentFy = getFinancialYearForDate(today, settings.financialYearStartMonth || 4);

  const sumSalesRevenue = (list: SalesRegisterEntry[]) =>
    round2(list.reduce((s, r) => s + round2(r.taxableValue), 0));
  const sumPurchasesTotal = (list: PurchaseRegisterEntry[]) =>
    round2(list.reduce((s, r) => s + round2(r.totalAmount), 0));
  const sumExpensesTotal = (list: ExpenseRecord[]) =>
    round2(list.reduce((s, r) => s + round2(r.totalAmount), 0));

  const todaySalesRevenue = sumSalesRevenue(sales.filter((r) => extractDateOnly(r.orderDate) === today));
  const todayPurchases = sumPurchasesTotal(purchaseRegister.filter((r) => extractDateOnly(r.invoiceDate) === today));
  const todayExpenses = sumExpensesTotal(expenses.filter((r) => extractDateOnly(r.date) === today));

  const monthSalesRevenue = sumSalesRevenue(sales.filter((r) => extractDateOnly(r.orderDate).startsWith(thisMonthPrefix)));
  const monthPurchases = sumPurchasesTotal(purchaseRegister.filter((r) => extractDateOnly(r.invoiceDate).startsWith(thisMonthPrefix)));
  const monthExpenses = sumExpensesTotal(expenses.filter((r) => extractDateOnly(r.date).startsWith(thisMonthPrefix)));

  const fySalesRevenue = sumSalesRevenue(sales.filter((r) => r.financialYear === currentFy));
  const fyPurchases = sumPurchasesTotal(purchaseRegister.filter((r) => r.financialYear === currentFy));
  const fyExpenses = sumExpensesTotal(expenses.filter((r) => r.financialYear === currentFy));

  const periodSales = sales.filter((r) => isDateInRange(r.orderDate, periodStart, periodEnd));
  const periodPurchasesList = purchaseRegister.filter((r) => isDateInRange(r.invoiceDate, periodStart, periodEnd));
  const periodExpensesList = expenses.filter((r) => isDateInRange(r.date, periodStart, periodEnd));
  const periodGstAdj = gstAdjustments.filter((r) => isDateInRange(r.date, periodStart, periodEnd));
  const periodLedger = inventoryLedger.filter((l) => isDateInRange(l.createdAt, periodStart, periodEnd));

  const periodGrossSalesCollected = round2(
    periodSales
      .filter((s) => s.recordType === 'sale')
      .reduce((sum, s) => sum + round2(s.paymentCollectedAmount || s.grossAmount), 0)
  );
  const periodRefunds = round2(
    periodSales
      .filter((s) => s.recordType !== 'sale')
      .reduce((sum, s) => sum + Math.abs(round2(s.refundAmount || s.grossAmount)), 0)
  );
  const periodNetRevenueExGst = round2(periodSales.reduce((sum, s) => sum + round2(s.taxableValue), 0));

  const outputGstAdj = round2(
    periodGstAdj
      .filter((a) => a.type === 'output_gst_adjustment' || a.type === 'debit_note')
      .reduce((s, a) => s + round2(a.cgstImpact + a.sgstImpact + a.igstImpact), 0)
  );
  const creditNoteGstAdj = round2(
    periodGstAdj
      .filter((a) => a.type === 'credit_note')
      .reduce((s, a) => s + round2(a.cgstImpact + a.sgstImpact + a.igstImpact), 0)
  );
  const inputItcReversal = round2(
    periodGstAdj
      .filter((a) => a.type === 'input_itc_reversal')
      .reduce((s, a) => s + round2(a.cgstImpact + a.sgstImpact + a.igstImpact), 0)
  );

  const periodOutputGst = round2(
    periodSales.reduce((sum, s) => sum + round2(s.outputGstTotal), 0) + outputGstAdj - creditNoteGstAdj
  );

  const periodPurchasesTaxable = round2(periodPurchasesList.reduce((sum, p) => sum + round2(p.taxableAmount), 0));
  const periodPurchasesTotal = round2(periodPurchasesList.reduce((sum, p) => sum + round2(p.totalAmount), 0));
  const periodPurchaseInputGst = round2(periodPurchasesList.reduce((sum, p) => sum + round2(p.totalGst), 0));
  const periodPurchaseEligibleItc = round2(
    periodPurchasesList.reduce((sum, p) => sum + round2(p.itcEligibleAmount), 0)
  );
  const periodPurchaseIneligibleItc = round2(
    periodPurchasesList.reduce((sum, p) => sum + round2(p.itcIneligibleAmount), 0)
  );

  const periodExpenseGst = round2(
    periodExpensesList.reduce((sum, e) => sum + round2(e.cgstAmount + e.sgstAmount + e.igstAmount), 0)
  );
  const periodExpenseItc = round2(
    periodExpensesList
      .filter((e) => e.itcEligible)
      .reduce((sum, e) => sum + round2(e.cgstAmount + e.sgstAmount + e.igstAmount), 0)
  );
  const periodExpenseIneligibleItc = round2(periodExpenseGst - periodExpenseItc);

  const periodInputGst = round2(periodPurchaseInputGst + periodExpenseGst);
  const periodEligibleItc = round2(Math.max(0, periodPurchaseEligibleItc + periodExpenseItc - inputItcReversal));
  const periodIneligibleItc = round2(periodPurchaseIneligibleItc + periodExpenseIneligibleItc + inputItcReversal);
  const periodEstimatedGstLiability = round2(Math.max(0, periodOutputGst - periodEligibleItc));

  const periodExpensesTotal = round2(periodExpensesList.reduce((sum, e) => sum + round2(e.amountBeforeGst), 0));

  // Cost of Goods Consumed from actual inventory consumption ledger entries (where costing exists)
  const consumptionEntries = periodLedger.filter(
    (l) => l.action === 'recipe_consumption' || l.action === 'manual_usage' || l.action === 'wastage'
  );
  const periodCogsFromLedger = round2(
    consumptionEntries.reduce((sum, l) => sum + round2(l.totalCost || 0), 0)
  );
  const allConsumptionPriced =
    consumptionEntries.length > 0 && consumptionEntries.every((l) => typeof l.totalCost === 'number' && l.totalCost >= 0);

  // If inventory consumption ledger has reliable entries, use it; otherwise fall back to period taxable purchases as partial estimate
  const hasReliableCogs = allConsumptionPriced && periodPurchasesList.length >= 0;
  const periodCogsCost = hasReliableCogs ? periodCogsFromLedger : periodPurchasesTaxable;
  const isProfitEstimate = !hasReliableCogs || purchaseBills.some((b) => b.status === 'uploaded' || b.status === 'pending_verification');

  const estimatedGrossProfit = round2(periodNetRevenueExGst - periodCogsCost);
  const estimatedNetProfit = round2(estimatedGrossProfit - periodExpensesTotal);

  const pendingPurchaseBillsCount = purchaseBills.filter((b) => b.status === 'uploaded').length;
  const pendingInvoiceVerificationCount = purchaseBills.filter(
    (b) => b.status === 'uploaded' || b.status === 'pending_verification'
  ).length;
  const missingPurchaseInvoicesCount = purchaseBills.filter(
    (b) =>
      b.status !== 'deleted' &&
      b.status !== 'rejected' &&
      (!b.documentId || !b.invoiceNumber || !b.invoiceDate)
  ).length;
  const pendingCaClarificationsCount = clarifications.filter(
    (c) => c.status === 'open' || c.status === 'admin_responded' || c.status === 'under_ca_review'
  ).length;

  const activeInventory = inventoryItems.filter((i) => i.active);
  const lowStockInventoryCount = activeInventory.filter(
    (i) => i.currentStock <= i.minStockThreshold
  ).length;

  const costedInventory = activeInventory.filter(
    (i) => i.hasReliableCost && typeof i.averageCostPerUnit === 'number' && i.averageCostPerUnit >= 0
  );
  const inventoryValue =
    costedInventory.length > 0
      ? round2(
          costedInventory.reduce(
            (sum, i) => sum + round2(i.currentStock * (i.averageCostPerUnit || 0)),
            0
          )
        )
      : null;

  const inventoryValuationCoverageNote =
    activeInventory.length === 0
      ? 'No raw inventory items recorded yet.'
      : costedInventory.length === activeInventory.length
        ? `Valued across all ${costedInventory.length} tracked inventory item(s).`
        : costedInventory.length === 0
          ? 'Costing data incomplete — purchase prices not linked yet.'
          : `Partial valuation: ${costedInventory.length} of ${activeInventory.length} item(s) have verified unit cost.`;

  return {
    periodStart,
    periodEnd,
    financialYear: currentFy,
    todaySalesRevenue,
    todayPurchases,
    todayExpenses,
    monthSalesRevenue,
    monthPurchases,
    monthExpenses,
    fySalesRevenue,
    fyPurchases,
    fyExpenses,
    periodGrossSalesCollected,
    periodRefunds,
    periodNetRevenueExGst,
    periodOutputGst,
    periodPurchasesTaxable,
    periodPurchasesTotal,
    periodInputGst,
    periodEligibleItc,
    periodIneligibleItc,
    periodEstimatedGstLiability,
    periodExpensesTotal,
    periodExpenseItc,
    periodCogsCost,
    hasReliableCogs,
    isProfitEstimate,
    estimatedGrossProfit,
    estimatedNetProfit,
    pendingPurchaseBillsCount,
    pendingInvoiceVerificationCount,
    missingPurchaseInvoicesCount,
    pendingCaClarificationsCount,
    lowStockProductsCount: lowStockMenuCount,
    lowStockInventoryCount,
    inventoryValue,
    inventoryValuationCoverageNote,
  };
}

export interface GstRateBucketSummary {
  rate: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalTax: number;
  count: number;
}

export interface GstWorkingSummaries {
  disclaimer: string;
  gstr1: {
    b2cCount: number;
    creditNotesCount: number;
    totalTaxable: number;
    cgst: number;
    sgst: number;
    igst: number;
    totalOutputGst: number;
    rateWise: GstRateBucketSummary[];
  };
  gstr3b: {
    outwardTaxableSupplies: number;
    outwardExemptNilSupplies: number;
    outwardOutputCgst: number;
    outwardOutputSgst: number;
    outwardOutputIgst: number;
    eligibleItcCgst: number;
    eligibleItcSgst: number;
    eligibleItcIgst: number;
    ineligibleItcTotal: number;
    netCgstPayable: number;
    netSgstPayable: number;
    netIgstPayable: number;
    netTotalGstLiability: number;
  };
}

export function buildGstWorkingSummaries(params: {
  periodStart: string;
  periodEnd: string;
  sales: SalesRegisterEntry[];
  purchaseRegister: PurchaseRegisterEntry[];
  expenses: ExpenseRecord[];
  gstAdjustments: GstAdjustmentRecord[];
}): GstWorkingSummaries {
  const { periodStart, periodEnd, sales, purchaseRegister, expenses, gstAdjustments } = params;
  const pSales = sales.filter((s) => isDateInRange(s.orderDate, periodStart, periodEnd));
  const pPurchases = purchaseRegister.filter((p) => isDateInRange(p.invoiceDate, periodStart, periodEnd));
  const pExpenses = expenses.filter((e) => isDateInRange(e.date, periodStart, periodEnd));
  const pAdj = gstAdjustments.filter((a) => isDateInRange(a.date, periodStart, periodEnd));

  const rateMap = new Map<number, GstRateBucketSummary>();
  let exemptTaxable = 0;

  for (const s of pSales) {
    if (s.gstClassification !== 'taxable') {
      exemptTaxable = round2(exemptTaxable + s.taxableValue);
    }
    const existing = rateMap.get(s.gstRate) || {
      rate: s.gstRate,
      taxableValue: 0,
      cgst: 0,
      sgst: 0,
      igst: 0,
      totalTax: 0,
      count: 0,
    };
    existing.taxableValue = round2(existing.taxableValue + s.taxableValue);
    existing.cgst = round2(existing.cgst + s.cgstAmount);
    existing.sgst = round2(existing.sgst + s.sgstAmount);
    existing.igst = round2(existing.igst + s.igstAmount);
    existing.totalTax = round2(existing.cgst + existing.sgst + existing.igst);
    existing.count += 1;
    rateMap.set(s.gstRate, existing);
  }

  let outCgst = round2(pSales.reduce((s, r) => s + r.cgstAmount, 0));
  let outSgst = round2(pSales.reduce((s, r) => s + r.sgstAmount, 0));
  let outIgst = round2(pSales.reduce((s, r) => s + r.igstAmount, 0));
  let outwardTaxable = round2(
    pSales.filter((s) => s.gstClassification === 'taxable').reduce((s, r) => s + r.taxableValue, 0)
  );

  for (const adj of pAdj) {
    if (adj.type === 'output_gst_adjustment' || adj.type === 'debit_note') {
      outwardTaxable = round2(outwardTaxable + adj.taxableImpact);
      outCgst = round2(outCgst + adj.cgstImpact);
      outSgst = round2(outSgst + adj.sgstImpact);
      outIgst = round2(outIgst + adj.igstImpact);
    } else if (adj.type === 'credit_note') {
      outwardTaxable = round2(outwardTaxable - adj.taxableImpact);
      outCgst = round2(outCgst - adj.cgstImpact);
      outSgst = round2(outSgst - adj.sgstImpact);
      outIgst = round2(outIgst - adj.igstImpact);
    }
  }

  let eligCgst = 0;
  let eligSgst = 0;
  let eligIgst = 0;
  let ineligItc = 0;

  for (const p of pPurchases) {
    if (p.itcStatus === 'eligible') {
      eligCgst = round2(eligCgst + p.cgstAmount);
      eligSgst = round2(eligSgst + p.sgstAmount);
      eligIgst = round2(eligIgst + p.igstAmount);
    } else {
      ineligItc = round2(ineligItc + p.totalGst);
    }
  }

  for (const e of pExpenses) {
    if (e.itcEligible) {
      eligCgst = round2(eligCgst + e.cgstAmount);
      eligSgst = round2(eligSgst + e.sgstAmount);
      eligIgst = round2(eligIgst + e.igstAmount);
    } else {
      ineligItc = round2(ineligItc + e.cgstAmount + e.sgstAmount + e.igstAmount);
    }
  }

  for (const adj of pAdj) {
    if (adj.type === 'input_itc_reversal') {
      eligCgst = round2(Math.max(0, eligCgst - adj.cgstImpact));
      eligSgst = round2(Math.max(0, eligSgst - adj.sgstImpact));
      eligIgst = round2(Math.max(0, eligIgst - adj.igstImpact));
      ineligItc = round2(ineligItc + adj.cgstImpact + adj.sgstImpact + adj.igstImpact);
    }
  }

  const netCgst = round2(Math.max(0, outCgst - eligCgst));
  const netSgst = round2(Math.max(0, outSgst - eligSgst));
  const netIgst = round2(Math.max(0, outIgst - eligIgst));

  return {
    disclaimer: 'Working Summary Only — For CA Verification, Not Officially Filed GST Returns',
    gstr1: {
      b2cCount: pSales.filter((s) => s.recordType === 'sale').length,
      creditNotesCount: pSales.filter((s) => s.recordType !== 'sale').length,
      totalTaxable: round2(outwardTaxable + exemptTaxable),
      cgst: outCgst,
      sgst: outSgst,
      igst: outIgst,
      totalOutputGst: round2(outCgst + outSgst + outIgst),
      rateWise: Array.from(rateMap.values()).sort((a, b) => a.rate - b.rate),
    },
    gstr3b: {
      outwardTaxableSupplies: outwardTaxable,
      outwardExemptNilSupplies: exemptTaxable,
      outwardOutputCgst: outCgst,
      outwardOutputSgst: outSgst,
      outwardOutputIgst: outIgst,
      eligibleItcCgst: eligCgst,
      eligibleItcSgst: eligSgst,
      eligibleItcIgst: eligIgst,
      ineligibleItcTotal: ineligItc,
      netCgstPayable: netCgst,
      netSgstPayable: netSgst,
      netIgstPayable: netIgst,
      netTotalGstLiability: round2(netCgst + netSgst + netIgst),
    },
  };
}

export function buildReconciliationCheck(params: {
  periodStart: string;
  periodEnd: string;
  purchaseBills: PurchaseBillRecord[];
  purchaseRegister: PurchaseRegisterEntry[];
  inventoryItems: RawInventoryItem[];
  clarifications: CaClarificationRecord[];
  settings: AccountingSettingsRecord;
}): string[] {
  const warnings: string[] = [];
  const { periodStart, periodEnd, purchaseBills, purchaseRegister, inventoryItems, clarifications, settings } = params;

  const activeBills = purchaseBills.filter(
    (b) =>
      b.status !== 'deleted' &&
      b.status !== 'rejected' &&
      (!b.invoiceDate || isDateInRange(b.invoiceDate, periodStart, periodEnd))
  );

  const unverified = activeBills.filter(
    (b) => b.status === 'uploaded' || b.status === 'pending_verification'
  );
  if (unverified.length > 0) {
    warnings.push(`${unverified.length} purchase bill(s) are still unverified / pending approval.`);
  }

  const missingDoc = activeBills.filter((b) => !b.documentId || !b.invoiceNumber || !b.invoiceDate);
  if (missingDoc.length > 0) {
    warnings.push(`${missingDoc.length} purchase bill(s) have missing invoice file, number, or date.`);
  }

  const periodReg = purchaseRegister.filter((p) => isDateInRange(p.invoiceDate, periodStart, periodEnd));
  const reviewItc = periodReg.filter((p) => p.itcStatus === 'needs_review');
  if (reviewItc.length > 0) {
    warnings.push(`${reviewItc.length} approved purchase entries require CA ITC eligibility review.`);
  }

  const uncostedInv = inventoryItems.filter((i) => i.active && !i.hasReliableCost);
  if (uncostedInv.length > 0) {
    warnings.push(`Inventory costing is incomplete for ${uncostedInv.length} active item(s); Net Profit is marked as Estimate.`);
  }

  const openClarifications = clarifications.filter(
    (c) => c.status === 'open' || c.status === 'admin_responded' || c.status === 'under_ca_review'
  );
  if (openClarifications.length > 0) {
    warnings.push(`${openClarifications.length} CA clarification request(s) remain unresolved.`);
  }

  if (!settings.gstin?.trim() && settings.gstRegistrationStatus === 'registered') {
    warnings.push('Business GSTIN is blank in Accounting Settings; confirm before filing GST working returns.');
  }

  return warnings;
}

export function createAuditEntry(params: {
  actorUid: string;
  actorName: string;
  actorRole: string;
  module: AccountingAuditLogRecord['module'];
  action: string;
  entityType: string;
  entityId: string;
  reason?: string;
  beforeValue?: unknown;
  afterValue?: unknown;
  metadata?: Record<string, unknown>;
}): AccountingAuditLogRecord {
  const nowIso = new Date().toISOString();
  const suffix = Math.random().toString(36).slice(2, 8);
  return {
    logId: `aud_${Date.now()}_${suffix}`,
    timestamp: nowIso,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actorRole: params.actorRole,
    module: params.module,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId,
    ...(params.reason ? { reason: params.reason } : {}),
    ...(params.beforeValue !== undefined ? { beforeValue: params.beforeValue } : {}),
    ...(params.afterValue !== undefined ? { afterValue: params.afterValue } : {}),
    ...(params.metadata ? { metadata: params.metadata } : {}),
  };
}
