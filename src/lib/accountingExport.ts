import ExcelJS from 'exceljs';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import JSZip from 'jszip';
import {
  BUSINESS_IDENTITY,
  aggregateDashboardMetrics,
  buildGstWorkingSummaries,
  buildReconciliationCheck,
  extractDateOnly,
  formatInr,
  getFinancialYearForDate,
  isDateInRange,
  round2,
} from './accountingEngine';
import type {
  AccountingAuditLogRecord,
  AccountingSettingsRecord,
  CaClarificationRecord,
  DashboardMetricsSummary,
  ExpenseRecord,
  GstAdjustmentRecord,
  PurchaseBillRecord,
  PurchaseRegisterEntry,
  RawInventoryItem,
  RawInventoryLedgerEntry,
  SalesRegisterEntry,
  SupplierRecord,
} from '../types';

type JsPdfWithAutoTable = jsPDF & {
  lastAutoTable?: {
    finalY?: number;
  };
};

function getLastTableY(doc: jsPDF, fallback = 80): number {
  const withTable = doc as JsPdfWithAutoTable;
  return typeof withTable.lastAutoTable?.finalY === 'number'
    ? withTable.lastAutoTable.finalY
    : fallback;
}

function pdfRs(amount: number): string {
  return formatInr(amount, false);
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function blobToBase64(blob: Blob): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = typeof reader.result === 'string' ? reader.result : '';
        const idx = res.indexOf(',');
        resolve(idx >= 0 ? res.slice(idx + 1) : res);
      };
      reader.onerror = () => reject(new Error('Failed to convert PDF blob to base64.'));
      reader.readAsDataURL(blob);
    });
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function generateReportRefId(prefix = 'ZK-CA'): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}-${y}${m}${d}-${rand}`;
}

function drawBusinessHeader(
  doc: jsPDF,
  title: string,
  subtitle: string,
  settings: AccountingSettingsRecord,
  reportRefId: string
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const bName = settings.businessName || BUSINESS_IDENTITY.businessName;
  const proprietor = settings.proprietorName || BUSINESS_IDENTITY.proprietorName;
  const address = settings.businessAddress || BUSINESS_IDENTITY.businessAddress;
  const phone = settings.contactPhone || BUSINESS_IDENTITY.contactPhone;
  const email = settings.contactEmail || BUSINESS_IDENTITY.contactEmail;
  const fssai = settings.fssaiNumber || BUSINESS_IDENTITY.fssaiNumber;
  const gstinDisplay = settings.gstin?.trim()
    ? settings.gstin.trim().toUpperCase()
    : 'Not Entered / Unregistered';

  doc.setFillColor(24, 24, 27);
  doc.rect(0, 0, pageWidth, 34, 'F');

  doc.setFillColor(217, 119, 6);
  doc.rect(0, 34, pageWidth, 1.5, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(bName, 14, 11);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(228, 228, 231);
  doc.text(`Proprietor: ${proprietor} | ${settings.businessType || BUSINESS_IDENTITY.businessType}`, 14, 16.5);
  doc.text(`${address} | State: ${settings.stateName || 'Karnataka'} (${settings.stateCode || '29'})`, 14, 21.5);
  doc.text(`Phone: ${phone} | Email: ${email} | FSSAI No: ${fssai}`, 14, 26.5);
  doc.text(`GSTIN: ${gstinDisplay} | Reg. Status: ${String(settings.gstRegistrationStatus || 'registered').toUpperCase()}`, 14, 31.2);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(251, 191, 36);
  doc.text(title, pageWidth - 14, 12, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(228, 228, 231);
  doc.text(subtitle, pageWidth - 14, 18, { align: 'right' });
  doc.text(`Ref ID: ${reportRefId}`, pageWidth - 14, 24, { align: 'right' });
  doc.text(`Generated: ${new Date().toLocaleString('en-IN')}`, pageWidth - 14, 29.5, { align: 'right' });

  doc.setTextColor(24, 24, 27);
  return 42;
}

function applyPageFooters(doc: jsPDF, reportRefId: string, fssaiNumber: string): void {
  const totalPages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= totalPages; i += 1) {
    doc.setPage(i);
    doc.setDrawColor(212, 212, 216);
    doc.line(14, pageHeight - 13, pageWidth - 14, pageHeight - 13);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `ZAIKORA KITCHENS | FSSAI: ${fssaiNumber} | Report Ref: ${reportRefId}`,
      14,
      pageHeight - 8.5
    );
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - 14, pageHeight - 8.5, {
      align: 'right',
    });
  }
}

export interface MonthlyCaReportParams {
  periodStart: string;
  periodEnd: string;
  periodLabel: string;
  settings: AccountingSettingsRecord;
  sales: SalesRegisterEntry[];
  purchaseBills: PurchaseBillRecord[];
  purchaseRegister: PurchaseRegisterEntry[];
  expenses: ExpenseRecord[];
  gstAdjustments: GstAdjustmentRecord[];
  inventoryItems: RawInventoryItem[];
  inventoryLedger: RawInventoryLedgerEntry[];
  clarifications: CaClarificationRecord[];
  lowStockMenuCount?: number;
  reportRefId?: string;
}

export async function generateCompleteMonthlyCaReportPdf(
  params: MonthlyCaReportParams
): Promise<{
  blob: Blob;
  base64: string;
  fileName: string;
  reportRefId: string;
  metrics: DashboardMetricsSummary;
  reconciliationWarnings: string[];
}> {
  const {
    periodStart,
    periodEnd,
    periodLabel,
    settings,
    sales,
    purchaseBills,
    purchaseRegister,
    expenses,
    gstAdjustments,
    inventoryItems,
    inventoryLedger,
    clarifications,
    lowStockMenuCount = 0,
  } = params;

  const reportRefId = params.reportRefId || generateReportRefId('ZK-CA');
  const metrics = aggregateDashboardMetrics({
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
  });

  const gstWorkings = buildGstWorkingSummaries({
    periodStart,
    periodEnd,
    sales,
    purchaseRegister,
    expenses,
    gstAdjustments,
  });

  const reconciliationWarnings = buildReconciliationCheck({
    periodStart,
    periodEnd,
    purchaseBills,
    purchaseRegister,
    inventoryItems,
    clarifications,
    settings,
  });

  const periodSales = sales.filter((s) => isDateInRange(s.orderDate, periodStart, periodEnd));
  const periodPurchases = purchaseRegister.filter((p) =>
    isDateInRange(p.invoiceDate, periodStart, periodEnd)
  );
  const periodExpenses = expenses.filter((e) => isDateInRange(e.date, periodStart, periodEnd));

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const fssai = settings.fssaiNumber || BUSINESS_IDENTITY.fssaiNumber;

  // ===========================================================================
  // PAGE 1 — EXECUTIVE FINANCIAL & TAX SUMMARY
  // ===========================================================================
  let y = drawBusinessHeader(
    doc,
    'MONTHLY CA ACCOUNTING & GST REPORT',
    `Period: ${periodStart} to ${periodEnd} (${periodLabel})`,
    settings,
    reportRefId
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('1. EXECUTIVE FINANCIAL & GST SUMMARY', 14, y);
  y += 4;

  autoTable(doc, {
    startY: y,
    theme: 'grid',
    headStyles: { fillColor: [24, 24, 27], textColor: 255, fontSize: 8.5 },
    bodyStyles: { fontSize: 8.5, textColor: 30 },
    head: [['Metric / Financial Head', 'Period Value', 'Accounting Basis & Notes']],
    body: [
      ['Gross Online Collections (Verified Orders)', pdfRs(metrics.periodGrossSalesCollected), 'Razorpay payment verified orders only (excludes Pending/Failed)'],
      ['Refunds & Credit Note Reversals', pdfRs(metrics.periodRefunds), 'Recorded separately as Credit Notes against rejected/refunded orders'],
      ['Net Sales Revenue (Excluding Output GST)', pdfRs(metrics.periodNetRevenueExGst), 'Taxable / net outward supply value'],
      ['Output GST Collected (CGST + SGST + IGST)', pdfRs(metrics.periodOutputGst), 'Includes manual output GST adjustments & credit/debit notes'],
      ['Approved Purchases (Taxable Value)', pdfRs(metrics.periodPurchasesTaxable), `${periodPurchases.length} approved purchase register entry/entries`],
      ['Approved Purchases (Gross Invoice Value)', pdfRs(metrics.periodPurchasesTotal), 'Verified supplier invoices only'],
      ['Total Input GST (Purchases + Expenses)', pdfRs(metrics.periodInputGst), 'Combined CGST + SGST + IGST on bills and expenses'],
      ['Eligible Input Tax Credit (ITC)', pdfRs(metrics.periodEligibleItc), 'Passed GSTIN, state match, and Section 17(5) checks'],
      ['Ineligible / Blocked Input Tax Credit', pdfRs(metrics.periodIneligibleItc), 'Missing GSTIN, mismatch, cash memo, or reversed ITC'],
      ['Estimated Net GST Liability', pdfRs(metrics.periodEstimatedGstLiability), 'Output GST minus Eligible ITC (subject to CA GSTR-3B review)'],
      ['Operating Expenses (Pre-GST)', pdfRs(metrics.periodExpensesTotal), `${periodExpenses.length} recorded operating expense entry/entries`],
      [
        metrics.hasReliableCogs ? 'COGS / Inventory Consumed' : 'Purchase Cost Basis (Estimate COGS)',
        pdfRs(metrics.periodCogsCost),
        metrics.hasReliableCogs ? 'From inventory consumption & wastage ledger' : 'Estimate: incomplete recipe/unit costing fallback',
      ],
      [
        `Estimated Gross Profit${metrics.isProfitEstimate ? ' (ESTIMATE)' : ''}`,
        pdfRs(metrics.estimatedGrossProfit),
        'Net Sales Revenue ex-GST minus COGS / Purchase Cost Basis',
      ],
      [
        `Estimated Net Profit${metrics.isProfitEstimate ? ' (ESTIMATE)' : ''}`,
        pdfRs(metrics.estimatedNetProfit),
        metrics.isProfitEstimate ? 'ESTIMATE ONLY — unverified bills or partial costing present' : 'Based on recorded consumption & verified expenses',
      ],
    ],
  });

  y = getLastTableY(doc, y + 60) + 7;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Compliance, Verification & Stock Health Counters', 14, y);
  y += 3.5;

  autoTable(doc, {
    startY: y,
    theme: 'striped',
    headStyles: { fillColor: [63, 63, 70], textColor: 255, fontSize: 8 },
    bodyStyles: { fontSize: 8 },
    head: [['Compliance Indicator', 'Count / Value', 'Compliance Status']],
    body: [
      ['Pending Purchase Bill Approvals', String(metrics.pendingInvoiceVerificationCount), metrics.pendingInvoiceVerificationCount > 0 ? 'Action Required before finalisation' : 'Clear'],
      ['Bills Missing Attachment / Number / Date', String(metrics.missingPurchaseInvoicesCount), metrics.missingPurchaseInvoicesCount > 0 ? 'Evidence Incomplete' : 'Clear'],
      ['Open / Unresolved CA Clarifications', String(metrics.pendingCaClarificationsCount), metrics.pendingCaClarificationsCount > 0 ? 'Pending Resolution' : 'All Resolved'],
      ['Low-Stock Menu Products / Raw Ingredients', `${metrics.lowStockProductsCount} menu / ${metrics.lowStockInventoryCount} raw`, 'Monitor stock replenishment'],
      ['Raw Inventory Closing Valuation', metrics.inventoryValue !== null ? pdfRs(metrics.inventoryValue) : 'Not Available', metrics.inventoryValuationCoverageNote],
    ],
  });

  y = getLastTableY(doc, y + 40) + 6;
  if (reconciliationWarnings.length > 0 && y < 258) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(180, 83, 9);
    doc.text('Pre-Submission Reconciliation Warnings:', 14, y);
    y += 4.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(50, 50, 50);
    for (const w of reconciliationWarnings.slice(0, 6)) {
      const lines = doc.splitTextToSize(`- ${w}`, pageWidth - 28);
      if (y + lines.length * 4 > 278) break;
      doc.text(lines, 16, y);
      y += lines.length * 4 + 1;
    }
    doc.setTextColor(24, 24, 27);
  }

  // ===========================================================================
  // PAGE 2 — SALES REGISTER & OUTPUT GST SCHEDULE
  // ===========================================================================
  doc.addPage();
  y = drawBusinessHeader(
    doc,
    'SALES REGISTER & OUTPUT GST SCHEDULE',
    `Period: ${periodStart} to ${periodEnd}`,
    settings,
    reportRefId
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('2. VERIFIED SALES & CREDIT NOTE SCHEDULE', 14, y);
  y += 3;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(82, 82, 91);
  doc.text(
    'Includes only Razorpay-verified orders and Credit Note refund reversals. Pending and Failed orders are excluded.',
    14,
    y + 3
  );
  doc.setTextColor(24, 24, 27);
  y += 6;

  autoTable(doc, {
    startY: y,
    theme: 'grid',
    headStyles: { fillColor: [24, 24, 27], textColor: 255, fontSize: 7.5 },
    bodyStyles: { fontSize: 7.2 },
    head: [['Date', 'Invoice / CN No', 'Type', 'Order ID', 'Taxable', 'CGST', 'SGST', 'IGST', 'Gross', 'Status']],
    body:
      periodSales.length > 0
        ? periodSales.map((s) => [
            s.orderDate,
            s.invoiceNumber,
            s.recordType === 'credit_note' ? 'CR NOTE' : 'SALE',
            s.orderId,
            pdfRs(s.taxableValue),
            pdfRs(s.cgstAmount),
            pdfRs(s.sgstAmount),
            pdfRs(s.igstAmount),
            pdfRs(s.grossAmount),
            s.orderStatus,
          ])
        : [['-', 'No verified sales recorded in this date range', '-', '-', 'Rs. 0.00', 'Rs. 0.00', 'Rs. 0.00', 'Rs. 0.00', 'Rs. 0.00', '-']],
  });

  // ===========================================================================
  // PAGE 3 — PURCHASE REGISTER & ITC ELIGIBILITY SCHEDULE
  // ===========================================================================
  doc.addPage();
  y = drawBusinessHeader(
    doc,
    'PURCHASE REGISTER & INPUT TAX CREDIT (ITC)',
    `Period: ${periodStart} to ${periodEnd}`,
    settings,
    reportRefId
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('3. APPROVED PURCHASE INVOICES & ITC CLASSIFICATION', 14, y);
  y += 4;

  autoTable(doc, {
    startY: y,
    theme: 'grid',
    headStyles: { fillColor: [24, 24, 27], textColor: 255, fontSize: 7.2 },
    bodyStyles: { fontSize: 7 },
    head: [['Inv Date', 'Invoice No', 'Supplier Name & GSTIN', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total', 'ITC Status']],
    body:
      periodPurchases.length > 0
        ? periodPurchases.map((p) => [
            p.invoiceDate,
            p.invoiceNumber,
            `${p.supplierName}\n${p.supplierGstin || 'No GSTIN'}`,
            pdfRs(p.taxableAmount),
            pdfRs(p.cgstAmount),
            pdfRs(p.sgstAmount),
            pdfRs(p.igstAmount),
            pdfRs(p.totalAmount),
            p.itcStatus.toUpperCase(),
          ])
        : [['-', 'No approved purchases in this date range', '-', 'Rs. 0.00', 'Rs. 0.00', 'Rs. 0.00', 'Rs. 0.00', 'Rs. 0.00', '-']],
  });

  // ===========================================================================
  // PAGE 4 — EXPENSE BREAKDOWN & PROFIT & LOSS STATEMENT
  // ===========================================================================
  doc.addPage();
  y = drawBusinessHeader(
    doc,
    'EXPENSES & PROFIT & LOSS STATEMENT',
    `Period: ${periodStart} to ${periodEnd}`,
    settings,
    reportRefId
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('4A. OPERATING EXPENSES SCHEDULE', 14, y);
  y += 4;

  autoTable(doc, {
    startY: y,
    theme: 'grid',
    headStyles: { fillColor: [24, 24, 27], textColor: 255, fontSize: 7.5 },
    bodyStyles: { fontSize: 7.2 },
    head: [['Date', 'Category', 'Vendor / Payee', 'Ex-GST', 'GST Amt', 'Total Paid', 'ITC']],
    body:
      periodExpenses.length > 0
        ? periodExpenses.map((e) => [
            e.date,
            e.categoryName,
            `${e.vendorName}${e.vendorGstin ? ` (${e.vendorGstin})` : ''}`,
            pdfRs(e.amountBeforeGst),
            pdfRs(round2(e.cgstAmount + e.sgstAmount + e.igstAmount)),
            pdfRs(e.totalAmount),
            e.itcEligible ? 'Yes' : 'No',
          ])
        : [['-', 'No expenses recorded in this date range', '-', 'Rs. 0.00', 'Rs. 0.00', 'Rs. 0.00', '-']],
  });

  y = getLastTableY(doc, y + 40) + 8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(
    `4B. STATEMENT OF PROFIT & LOSS${metrics.isProfitEstimate ? ' (ESTIMATE)' : ''}`,
    14,
    y
  );
  y += 4;

  autoTable(doc, {
    startY: y,
    theme: 'grid',
    headStyles: { fillColor: [24, 24, 27], textColor: 255, fontSize: 8 },
    bodyStyles: { fontSize: 8 },
    head: [['Line Item', 'Amount', 'Remarks']],
    body: [
      ['Sales Revenue (Net of Refunds, Ex-GST)', pdfRs(metrics.periodNetRevenueExGst), 'Verified Sales Register minus Credit Notes'],
      [
        metrics.hasReliableCogs ? 'Less: Cost of Goods Consumed (Inventory Ledger)' : 'Less: Purchases (Estimate COGS Basis)',
        pdfRs(metrics.periodCogsCost),
        metrics.hasReliableCogs ? 'Actual consumption costed from ledger' : 'ESTIMATE — inventory/recipe consumption incomplete',
      ],
      ['Gross Profit', pdfRs(metrics.estimatedGrossProfit), metrics.isProfitEstimate ? 'ESTIMATE' : 'Computed'],
      ['Less: Total Operating Expenses (Ex-GST)', pdfRs(metrics.periodExpensesTotal), 'Rent, Gas, Packaging, Staff, Utilities, Gateway fees, etc.'],
      ['Net Profit / (Loss)', pdfRs(metrics.estimatedNetProfit), metrics.isProfitEstimate ? 'ESTIMATE — subject to CA closing stock adjustment' : 'Computed'],
    ],
  });

  // ===========================================================================
  // PAGE 5 — GST WORKING SUMMARY (GSTR-1 & GSTR-3B)
  // ===========================================================================
  doc.addPage();
  y = drawBusinessHeader(
    doc,
    'GST WORKING SUMMARY (GSTR-1 & GSTR-3B)',
    `Period: ${periodStart} to ${periodEnd}`,
    settings,
    reportRefId
  );

  doc.setFillColor(254, 243, 199);
  doc.setDrawColor(217, 119, 6);
  doc.rect(14, y, pageWidth - 28, 10, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(146, 64, 14);
  doc.text(
    'WORKING SUMMARY ONLY — FOR CA VERIFICATION, NOT OFFICIALLY FILED GST RETURNS',
    pageWidth / 2,
    y + 6.3,
    { align: 'center' }
  );
  doc.setTextColor(24, 24, 27);
  y += 15;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('5A. GSTR-1 OUTWARD SUPPLIES WORKING (RATE-WISE & CREDIT NOTES)', 14, y);
  y += 4;

  autoTable(doc, {
    startY: y,
    theme: 'grid',
    headStyles: { fillColor: [24, 24, 27], textColor: 255, fontSize: 8 },
    bodyStyles: { fontSize: 8 },
    head: [['GST Rate Slab', 'Entries', 'Taxable Value', 'CGST', 'SGST', 'IGST', 'Total Tax']],
    body:
      gstWorkings.gstr1.rateWise.length > 0
        ? gstWorkings.gstr1.rateWise.map((b) => [
            `${b.rate}%`,
            String(b.count),
            pdfRs(b.taxableValue),
            pdfRs(b.cgst),
            pdfRs(b.sgst),
            pdfRs(b.igst),
            pdfRs(b.totalTax),
          ])
        : [['0% / None', '0', 'Rs. 0.00', 'Rs. 0.00', 'Rs. 0.00', 'Rs. 0.00', 'Rs. 0.00']],
  });

  y = getLastTableY(doc, y + 35) + 8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('5B. GSTR-3B TAX LIABILITY & INPUT TAX CREDIT WORKING', 14, y);
  y += 4;

  autoTable(doc, {
    startY: y,
    theme: 'grid',
    headStyles: { fillColor: [24, 24, 27], textColor: 255, fontSize: 8 },
    bodyStyles: { fontSize: 8 },
    head: [['GSTR-3B Section', 'Taxable / Value', 'CGST', 'SGST', 'IGST', 'Total']],
    body: [
      [
        '3.1(a) Outward Taxable Supplies',
        pdfRs(gstWorkings.gstr3b.outwardTaxableSupplies),
        pdfRs(gstWorkings.gstr3b.outwardOutputCgst),
        pdfRs(gstWorkings.gstr3b.outwardOutputSgst),
        pdfRs(gstWorkings.gstr3b.outwardOutputIgst),
        pdfRs(
          gstWorkings.gstr3b.outwardOutputCgst +
            gstWorkings.gstr3b.outwardOutputSgst +
            gstWorkings.gstr3b.outwardOutputIgst
        ),
      ],
      [
        '3.1(c) Exempt / Nil Rated Outward Supplies',
        pdfRs(gstWorkings.gstr3b.outwardExemptNilSupplies),
        'Rs. 0.00',
        'Rs. 0.00',
        'Rs. 0.00',
        'Rs. 0.00',
      ],
      [
        '4(A) Eligible Input Tax Credit (ITC)',
        '-',
        pdfRs(gstWorkings.gstr3b.eligibleItcCgst),
        pdfRs(gstWorkings.gstr3b.eligibleItcSgst),
        pdfRs(gstWorkings.gstr3b.eligibleItcIgst),
        pdfRs(
          gstWorkings.gstr3b.eligibleItcCgst +
            gstWorkings.gstr3b.eligibleItcSgst +
            gstWorkings.gstr3b.eligibleItcIgst
        ),
      ],
      [
        '4(D) Ineligible / Blocked / Unverified ITC',
        '-',
        '-',
        '-',
        '-',
        pdfRs(gstWorkings.gstr3b.ineligibleItcTotal),
      ],
      [
        '6.1 Estimated Net GST Payable in Cash',
        '-',
        pdfRs(gstWorkings.gstr3b.netCgstPayable),
        pdfRs(gstWorkings.gstr3b.netSgstPayable),
        pdfRs(gstWorkings.gstr3b.netIgstPayable),
        pdfRs(gstWorkings.gstr3b.netTotalGstLiability),
      ],
    ],
  });

  // ===========================================================================
  // FINAL DEDICATED PAGE — CHARTERED ACCOUNTANT (CA) VERIFICATION & SIGN-OFF
  // ===========================================================================
  doc.addPage();
  y = drawBusinessHeader(
    doc,
    'CA VERIFICATION & SIGN-OFF SHEET',
    `Report Ref ID: ${reportRefId}`,
    settings,
    reportRefId
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('CHARTERED ACCOUNTANT (CA) VERIFICATION & ATTESTATION', 14, y);
  y += 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    `Entity: ${settings.businessName || BUSINESS_IDENTITY.businessName} | Proprietor: ${settings.proprietorName || BUSINESS_IDENTITY.proprietorName}`,
    14,
    y
  );
  y += 5;
  doc.text(
    `Period Covered: ${periodStart} to ${periodEnd} (${periodLabel}) | FSSAI No: ${fssai} | GSTIN: ${settings.gstin?.trim() || 'Not Entered'}`,
    14,
    y
  );
  y += 8;

  // Verification Status Checkboxes
  doc.setDrawColor(161, 161, 170);
  doc.rect(14, y, pageWidth - 28, 22);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('VERIFICATION STATUS (Tick One):', 18, y + 6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.rect(18, y + 10, 4, 4);
  doc.text('Verified & Approved', 24, y + 13.3);
  doc.rect(74, y + 10, 4, 4);
  doc.text('Verified with Remarks / Adjustments', 80, y + 13.3);
  doc.rect(144, y + 10, 4, 4);
  doc.text('Clarifications Requested', 150, y + 13.3);

  y += 28;

  // Structured CA Details Table
  autoTable(doc, {
    startY: y,
    theme: 'grid',
    headStyles: { fillColor: [39, 39, 42], textColor: 255, fontSize: 8.5 },
    bodyStyles: { fontSize: 9, minCellHeight: 11 },
    head: [['Particulars', 'Entry Field (To Be Completed By Reviewing CA)']],
    body: [
      ['Chartered Accountant Name', ''],
      ['Firm Name / FRN', ''],
      ['ICAI Membership Number', ''],
      ['UDIN (If Applicable)', ''],
      ['Date of Verification & Place', 'Date: ____ / ____ / 20____      Place: ________________________'],
    ],
  });

  y = getLastTableY(doc, y + 60) + 8;

  // Comments box
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('CA Observations / Qualifications / Clarifications Summary:', 14, y);
  y += 3;
  doc.setDrawColor(161, 161, 170);
  doc.rect(14, y, pageWidth - 28, 38);
  doc.setDrawColor(228, 228, 231);
  doc.line(18, y + 10, pageWidth - 18, y + 10);
  doc.line(18, y + 20, pageWidth - 18, y + 20);
  doc.line(18, y + 30, pageWidth - 18, y + 30);

  y += 46;

  // Signature & Stamp Boxes side-by-side
  const boxWidth = (pageWidth - 36) / 2;
  doc.setDrawColor(113, 113, 122);
  doc.rect(14, y, boxWidth, 34);
  doc.rect(14 + boxWidth + 8, y, boxWidth, 34);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('CHARTERED ACCOUNTANT SIGNATURE', 14 + boxWidth / 2, y + 29, { align: 'center' });
  doc.text('PRACTICING CA STAMP / SEAL BOX', 14 + boxWidth + 8 + boxWidth / 2, y + 29, {
    align: 'center',
  });

  applyPageFooters(doc, reportRefId, fssai);

  const blob = doc.output('blob');
  const base64 = await blobToBase64(blob);
  const fileName = `ZAIKORA_CA_Report_${periodStart}_to_${periodEnd}_${reportRefId}.pdf`;
  return {
    blob,
    base64,
    fileName,
    reportRefId,
    metrics,
    reconciliationWarnings,
  };
}

export async function generateSalesRegisterPdf(params: {
  periodStart: string;
  periodEnd: string;
  settings: AccountingSettingsRecord;
  sales: SalesRegisterEntry[];
}): Promise<{ blob: Blob; fileName: string; reportRefId: string }> {
  const reportRefId = generateReportRefId('ZK-SLS');
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const rows = params.sales.filter((s) => isDateInRange(s.orderDate, params.periodStart, params.periodEnd));
  const y = drawBusinessHeader(
    doc,
    'SALES REGISTER EXPORT',
    `Period: ${params.periodStart} to ${params.periodEnd}`,
    params.settings,
    reportRefId
  );

  autoTable(doc, {
    startY: y,
    theme: 'grid',
    headStyles: { fillColor: [24, 24, 27], textColor: 255, fontSize: 7.5 },
    bodyStyles: { fontSize: 7.3 },
    head: [['Date', 'Invoice / CN', 'Order ID', 'Type', 'Customer', 'Taxable', 'CGST', 'SGST', 'IGST', 'Gross', 'Payment Status']],
    body:
      rows.length > 0
        ? rows.map((r) => [
            r.orderDate,
            r.invoiceNumber,
            r.orderId,
            r.recordType,
            r.customerSummary,
            pdfRs(r.taxableValue),
            pdfRs(r.cgstAmount),
            pdfRs(r.sgstAmount),
            pdfRs(r.igstAmount),
            pdfRs(r.grossAmount),
            r.paymentStatus,
          ])
        : [['-', 'No sales records in selected period', '-', '-', '-', 'Rs. 0.00', 'Rs. 0.00', 'Rs. 0.00', 'Rs. 0.00', 'Rs. 0.00', '-']],
  });

  applyPageFooters(doc, reportRefId, params.settings.fssaiNumber || BUSINESS_IDENTITY.fssaiNumber);
  return {
    blob: doc.output('blob'),
    fileName: `ZAIKORA_Sales_Register_${params.periodStart}_to_${params.periodEnd}.pdf`,
    reportRefId,
  };
}

export async function generatePurchaseRegisterPdf(params: {
  periodStart: string;
  periodEnd: string;
  settings: AccountingSettingsRecord;
  purchases: PurchaseRegisterEntry[];
}): Promise<{ blob: Blob; fileName: string; reportRefId: string }> {
  const reportRefId = generateReportRefId('ZK-PUR');
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const rows = params.purchases.filter((p) => isDateInRange(p.invoiceDate, params.periodStart, params.periodEnd));
  const y = drawBusinessHeader(
    doc,
    'PURCHASE REGISTER EXPORT',
    `Period: ${params.periodStart} to ${params.periodEnd}`,
    params.settings,
    reportRefId
  );

  autoTable(doc, {
    startY: y,
    theme: 'grid',
    headStyles: { fillColor: [24, 24, 27], textColor: 255, fontSize: 7.5 },
    bodyStyles: { fontSize: 7.2 },
    head: [['Inv Date', 'Invoice No', 'Supplier', 'GSTIN', 'Taxable', 'CGST', 'SGST', 'IGST', 'Other', 'Total', 'Payment', 'ITC']],
    body:
      rows.length > 0
        ? rows.map((r) => [
            r.invoiceDate,
            r.invoiceNumber,
            r.supplierName,
            r.supplierGstin || '-',
            pdfRs(r.taxableAmount),
            pdfRs(r.cgstAmount),
            pdfRs(r.sgstAmount),
            pdfRs(r.igstAmount),
            pdfRs(r.otherCharges),
            pdfRs(r.totalAmount),
            r.paymentStatus.toUpperCase(),
            r.itcStatus.toUpperCase(),
          ])
        : [['-', 'No purchase records in selected period', '-', '-', 'Rs. 0.00', 'Rs. 0.00', 'Rs. 0.00', 'Rs. 0.00', 'Rs. 0.00', 'Rs. 0.00', '-', '-']],
  });

  applyPageFooters(doc, reportRefId, params.settings.fssaiNumber || BUSINESS_IDENTITY.fssaiNumber);
  return {
    blob: doc.output('blob'),
    fileName: `ZAIKORA_Purchase_Register_${params.periodStart}_to_${params.periodEnd}.pdf`,
    reportRefId,
  };
}

export async function generateExpenseRegisterPdf(params: {
  periodStart: string;
  periodEnd: string;
  settings: AccountingSettingsRecord;
  expenses: ExpenseRecord[];
}): Promise<{ blob: Blob; fileName: string; reportRefId: string }> {
  const reportRefId = generateReportRefId('ZK-EXP');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const rows = params.expenses.filter((e) => isDateInRange(e.date, params.periodStart, params.periodEnd));
  const y = drawBusinessHeader(
    doc,
    'EXPENSE REGISTER EXPORT',
    `Period: ${params.periodStart} to ${params.periodEnd}`,
    params.settings,
    reportRefId
  );

  autoTable(doc, {
    startY: y,
    theme: 'grid',
    headStyles: { fillColor: [24, 24, 27], textColor: 255, fontSize: 7.5 },
    bodyStyles: { fontSize: 7.3 },
    head: [['Date', 'Category', 'Vendor', 'Description', 'Ex-GST', 'GST', 'Total', 'ITC']],
    body:
      rows.length > 0
        ? rows.map((e) => [
            e.date,
            e.categoryName,
            e.vendorName,
            e.description || '-',
            pdfRs(e.amountBeforeGst),
            pdfRs(round2(e.cgstAmount + e.sgstAmount + e.igstAmount)),
            pdfRs(e.totalAmount),
            e.itcEligible ? 'Yes' : 'No',
          ])
        : [['-', 'No expenses recorded in selected period', '-', '-', 'Rs. 0.00', 'Rs. 0.00', 'Rs. 0.00', '-']],
  });

  applyPageFooters(doc, reportRefId, params.settings.fssaiNumber || BUSINESS_IDENTITY.fssaiNumber);
  return {
    blob: doc.output('blob'),
    fileName: `ZAIKORA_Expenses_${params.periodStart}_to_${params.periodEnd}.pdf`,
    reportRefId,
  };
}

export async function generateClarificationsPdf(params: {
  settings: AccountingSettingsRecord;
  clarifications: CaClarificationRecord[];
}): Promise<{ blob: Blob; fileName: string; reportRefId: string }> {
  const reportRefId = generateReportRefId('ZK-CLR');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const y = drawBusinessHeader(
    doc,
    'CA CLARIFICATION QUERY LOG',
    `Total Clarifications: ${params.clarifications.length}`,
    params.settings,
    reportRefId
  );

  autoTable(doc, {
    startY: y,
    theme: 'grid',
    headStyles: { fillColor: [24, 24, 27], textColor: 255, fontSize: 7.5 },
    bodyStyles: { fontSize: 7.5 },
    head: [['Date', 'ID / Ref', 'Category', 'Title & Issue Description', 'Status', 'Replies']],
    body:
      params.clarifications.length > 0
        ? params.clarifications.map((c) => [
            c.dateRaised,
            c.reportRefId || c.clarificationId,
            c.issueCategory,
            `${c.title}\n${c.description}`,
            c.status.toUpperCase(),
            c.comments.map((cm) => `${cm.authorName} (${cm.authorRole}): ${cm.message}`).join('\n') || 'None',
          ])
        : [['-', '-', '-', 'No CA clarification queries recorded', '-', '-']],
  });

  applyPageFooters(doc, reportRefId, params.settings.fssaiNumber || BUSINESS_IDENTITY.fssaiNumber);
  return {
    blob: doc.output('blob'),
    fileName: `ZAIKORA_CA_Clarifications_${extractDateOnly()}.pdf`,
    reportRefId,
  };
}

export async function exportAccountingWorkbookXlsx(params: {
  periodStart: string;
  periodEnd: string;
  periodLabel: string;
  settings: AccountingSettingsRecord;
  sales: SalesRegisterEntry[];
  purchaseBills: PurchaseBillRecord[];
  purchaseRegister: PurchaseRegisterEntry[];
  expenses: ExpenseRecord[];
  gstAdjustments: GstAdjustmentRecord[];
  inventoryItems: RawInventoryItem[];
  inventoryLedger: RawInventoryLedgerEntry[];
  suppliers: SupplierRecord[];
  clarifications: CaClarificationRecord[];
  auditLogs: AccountingAuditLogRecord[];
}): Promise<{ blob: Blob; fileName: string }> {
  const wb = new ExcelJS.Workbook();
  wb.creator = params.settings.businessName || BUSINESS_IDENTITY.businessName;
  wb.created = new Date();

  const metrics = aggregateDashboardMetrics({
    periodStart: params.periodStart,
    periodEnd: params.periodEnd,
    sales: params.sales,
    purchaseBills: params.purchaseBills,
    purchaseRegister: params.purchaseRegister,
    expenses: params.expenses,
    gstAdjustments: params.gstAdjustments,
    inventoryItems: params.inventoryItems,
    inventoryLedger: params.inventoryLedger,
    clarifications: params.clarifications,
    lowStockMenuCount: 0,
    settings: params.settings,
  });

  const gstWorkings = buildGstWorkingSummaries({
    periodStart: params.periodStart,
    periodEnd: params.periodEnd,
    sales: params.sales,
    purchaseRegister: params.purchaseRegister,
    expenses: params.expenses,
    gstAdjustments: params.gstAdjustments,
  });

  const s1 = wb.addWorksheet('Executive Summary');
  s1.addRow(['ZAIKORA KITCHENS — ACCOUNTING & GST WORKBOOK']);
  s1.addRow([`Proprietor: ${params.settings.proprietorName}`, `FSSAI: ${params.settings.fssaiNumber}`, `GSTIN: ${params.settings.gstin || 'Not Entered'}`]);
  s1.addRow([`Period: ${params.periodStart} to ${params.periodEnd} (${params.periodLabel})`]);
  s1.addRow([]);
  s1.addRow(['Metric', 'Value (INR)', 'Notes']);
  s1.addRow(['Gross Collections (Razorpay Verified)', metrics.periodGrossSalesCollected, 'Excludes pending/failed orders']);
  s1.addRow(['Refunds / Credit Notes', metrics.periodRefunds, 'Separate reversal records']);
  s1.addRow(['Net Sales Revenue (Ex-GST)', metrics.periodNetRevenueExGst, '']);
  s1.addRow(['Output GST', metrics.periodOutputGst, '']);
  s1.addRow(['Approved Purchases (Taxable)', metrics.periodPurchasesTaxable, '']);
  s1.addRow(['Approved Purchases (Total)', metrics.periodPurchasesTotal, '']);
  s1.addRow(['Input GST Total', metrics.periodInputGst, '']);
  s1.addRow(['Eligible ITC', metrics.periodEligibleItc, '']);
  s1.addRow(['Ineligible ITC', metrics.periodIneligibleItc, '']);
  s1.addRow(['Estimated GST Liability', metrics.periodEstimatedGstLiability, '']);
  s1.addRow(['Operating Expenses (Ex-GST)', metrics.periodExpensesTotal, '']);
  s1.addRow([metrics.isProfitEstimate ? 'Estimated Gross Profit (Estimate)' : 'Gross Profit', metrics.estimatedGrossProfit, '']);
  s1.addRow([metrics.isProfitEstimate ? 'Estimated Net Profit (Estimate)' : 'Net Profit', metrics.estimatedNetProfit, '']);

  const s2 = wb.addWorksheet('Sales Register');
  s2.addRow(['Order Date', 'Type', 'Invoice / CN No', 'Order ID', 'Customer', 'Fulfillment', 'Taxable Value', 'GST Rate %', 'CGST', 'SGST', 'IGST', 'Gross Amount', 'Payment Status', 'Order Status']);
  for (const r of params.sales.filter((x) => isDateInRange(x.orderDate, params.periodStart, params.periodEnd))) {
    s2.addRow([r.orderDate, r.recordType, r.invoiceNumber, r.orderId, r.customerSummary, r.fulfillmentType, r.taxableValue, r.gstRate, r.cgstAmount, r.sgstAmount, r.igstAmount, r.grossAmount, r.paymentStatus, r.orderStatus]);
  }

  const s3 = wb.addWorksheet('Purchase Register');
  s3.addRow(['Invoice Date', 'Invoice No', 'Supplier Name', 'Supplier GSTIN', 'State', 'Items', 'Taxable Value', 'CGST', 'SGST', 'IGST', 'Other Charges', 'Total Amount', 'Payment Status', 'ITC Status', 'Eligible ITC', 'Ineligible ITC']);
  for (const r of params.purchaseRegister.filter((x) => isDateInRange(x.invoiceDate, params.periodStart, params.periodEnd))) {
    s3.addRow([r.invoiceDate, r.invoiceNumber, r.supplierName, r.supplierGstin, r.supplierState, r.itemsSummary, r.taxableAmount, r.cgstAmount, r.sgstAmount, r.igstAmount, r.otherCharges, r.totalAmount, r.paymentStatus, r.itcStatus, r.itcEligibleAmount, r.itcIneligibleAmount]);
  }

  const s4 = wb.addWorksheet('Expenses');
  s4.addRow(['Date', 'Category', 'Vendor', 'Vendor GSTIN', 'Description', 'Amount Ex-GST', 'GST Rate %', 'CGST', 'SGST', 'IGST', 'Total Paid', 'ITC Eligible', 'Payment Status']);
  for (const e of params.expenses.filter((x) => isDateInRange(x.date, params.periodStart, params.periodEnd))) {
    s4.addRow([e.date, e.categoryName, e.vendorName, e.vendorGstin || '', e.description, e.amountBeforeGst, e.gstRate, e.cgstAmount, e.sgstAmount, e.igstAmount, e.totalAmount, e.itcEligible ? 'Yes' : 'No', e.paymentStatus]);
  }

  const s5 = wb.addWorksheet('GSTR Working (Not Filed)');
  s5.addRow([gstWorkings.disclaimer]);
  s5.addRow([]);
  s5.addRow(['GSTR-3B Section', 'Taxable / Base', 'CGST', 'SGST', 'IGST', 'Total']);
  s5.addRow(['3.1(a) Outward Taxable', gstWorkings.gstr3b.outwardTaxableSupplies, gstWorkings.gstr3b.outwardOutputCgst, gstWorkings.gstr3b.outwardOutputSgst, gstWorkings.gstr3b.outwardOutputIgst, round2(gstWorkings.gstr3b.outwardOutputCgst + gstWorkings.gstr3b.outwardOutputSgst + gstWorkings.gstr3b.outwardOutputIgst)]);
  s5.addRow(['4(A) Eligible ITC', 0, gstWorkings.gstr3b.eligibleItcCgst, gstWorkings.gstr3b.eligibleItcSgst, gstWorkings.gstr3b.eligibleItcIgst, round2(gstWorkings.gstr3b.eligibleItcCgst + gstWorkings.gstr3b.eligibleItcSgst + gstWorkings.gstr3b.eligibleItcIgst)]);
  s5.addRow(['6.1 Estimated Net Tax Payable', 0, gstWorkings.gstr3b.netCgstPayable, gstWorkings.gstr3b.netSgstPayable, gstWorkings.gstr3b.netIgstPayable, gstWorkings.gstr3b.netTotalGstLiability]);

  const s6 = wb.addWorksheet('Inventory & Suppliers');
  s6.addRow(['Raw Inventory ID', 'Name', 'Category', 'Unit', 'Opening', 'Purchased', 'Used', 'Wastage', 'Current Stock', 'Min Threshold', 'Avg Unit Cost']);
  for (const item of params.inventoryItems) {
    s6.addRow([item.itemId, item.name, item.category, item.unit, item.openingStock, item.purchasedQty, item.usedQty, item.wastageQty, item.currentStock, item.minStockThreshold, item.averageCostPerUnit ?? '']);
  }
  s6.addRow([]);
  s6.addRow(['Supplier ID', 'Name', 'GSTIN', 'State', 'Contact Phone', 'Category']);
  for (const sup of params.suppliers) {
    s6.addRow([sup.id, sup.name, sup.gstin, sup.stateName, sup.contactPhone, sup.category]);
  }

  const s7 = wb.addWorksheet('Audit Logs');
  s7.addRow(['Timestamp', 'Actor', 'Role', 'Module', 'Action', 'Entity Type', 'Entity ID', 'Reason']);
  for (const log of params.auditLogs.slice(0, 500)) {
    s7.addRow([log.timestamp, log.actorName, log.actorRole, log.module, log.action, log.entityType, log.entityId, log.reason || '']);
  }

  const buffer = await wb.xlsx.writeBuffer();
  return {
    blob: new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    fileName: `ZAIKORA_Accounting_Workbook_${params.periodStart}_to_${params.periodEnd}.xlsx`,
  };
}

export function exportCsvRows(headers: string[], rows: Array<Array<string | number>>, fileName: string): void {
  const escape = (val: string | number) => {
    const str = String(val ?? '');
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const lines = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, fileName);
}

export async function exportOriginalBillsZip(params: {
  bills: PurchaseBillRecord[];
  periodStart: string;
  periodEnd: string;
  getAdminApiAuthHeaders: () => Promise<Record<string, string>>;
  fetchDocumentBlob?: (
    docId: string,
    inline?: boolean
  ) => Promise<{ blob: Blob; fileName: string; mimeType: string }>;
}): Promise<{ includedCount: number; skippedCount: number; fileName: string }> {
  const { bills, periodStart, periodEnd, getAdminApiAuthHeaders, fetchDocumentBlob } = params;
  const targetBills = bills.filter(
    (b) =>
      b.status !== 'deleted' &&
      b.documentId &&
      (!b.invoiceDate || isDateInRange(b.invoiceDate, periodStart, periodEnd))
  );

  const zip = new JSZip();
  const manifestLines: string[] = [
    `ZAIKORA KITCHENS — ORIGINAL PURCHASE BILLS ARCHIVE`,
    `Period: ${periodStart} to ${periodEnd}`,
    `Generated: ${new Date().toISOString()}`,
    `FY Context: ${getFinancialYearForDate(periodStart)}`,
    `----------------------------------------------------------------`,
  ];

  const headers = fetchDocumentBlob ? {} : await getAdminApiAuthHeaders();
  let includedCount = 0;
  let skippedCount = 0;
  const usedNames = new Set<string>();

  for (const bill of targetBills) {
    try {
      let arrBuf: ArrayBuffer;
      if (fetchDocumentBlob) {
        const fetched = await fetchDocumentBlob(bill.documentId, false);
        arrBuf = await fetched.blob.arrayBuffer();
      } else {
        const res = await fetch(
          `/api/accounting/documents/${encodeURIComponent(bill.documentId)}/download`,
          {
            credentials: 'include',
            headers: {
              ...(headers.Authorization ? { Authorization: headers.Authorization } : {}),
              ...(headers['X-Firebase-Auth'] ? { 'X-Firebase-Auth': headers['X-Firebase-Auth'] } : {}),
              'X-Requested-With': 'XMLHttpRequest',
            },
          }
        );
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        if (!res.ok || contentType.includes('text/html')) {
          skippedCount += 1;
          manifestLines.push(`SKIPPED (${res.status}): ${bill.billId} | ${bill.fileName}`);
          continue;
        }
        arrBuf = await res.arrayBuffer();
      }
      const safeSupplier = (bill.supplierName || 'Unknown')
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .slice(0, 24);
      const safeInv = (bill.invoiceNumber || bill.billId)
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .slice(0, 24);
      const origName = bill.fileName || `${bill.billId}.pdf`;
      const ext = origName.includes('.') ? origName.slice(origName.lastIndexOf('.')) : '.pdf';
      let entryName = `${bill.invoiceDate || 'undated'}_${safeSupplier}_${safeInv}${ext}`;
      let suffix = 1;
      while (usedNames.has(entryName)) {
        entryName = `${bill.invoiceDate || 'undated'}_${safeSupplier}_${safeInv}_${suffix}${ext}`;
        suffix += 1;
      }
      usedNames.add(entryName);
      zip.file(entryName, arrBuf);
      includedCount += 1;
      manifestLines.push(
        `OK: ${entryName} | Status: ${bill.status} | Total: Rs. ${round2(bill.totalAmount).toFixed(2)} | Orig: ${bill.fileName}`
      );
    } catch {
      skippedCount += 1;
      manifestLines.push(`ERROR: ${bill.billId} | ${bill.fileName}`);
    }
  }

  zip.file('MANIFEST.txt', manifestLines.join('\n'));
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const fileName = `ZAIKORA_Purchase_Bills_${periodStart}_to_${periodEnd}.zip`;
  triggerBlobDownload(zipBlob, fileName);
  return { includedCount, skippedCount, fileName };
}
