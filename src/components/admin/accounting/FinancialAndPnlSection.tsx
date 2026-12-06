import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  TrendingUp,
} from 'lucide-react';
import { fetchVaultDocumentBlob, type HeadersProvider } from '../../../lib/accountingApi';
import { formatInr, isDateInRange, round2 } from '../../../lib/accountingEngine';
import {
  exportAccountingWorkbookXlsx,
  exportOriginalBillsZip,
  generateExpenseRegisterPdf,
  generatePurchaseRegisterPdf,
  generateSalesRegisterPdf,
  triggerBlobDownload,
} from '../../../lib/accountingExport';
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
} from '../../../types';

interface FinancialAndPnlSectionProps {
  mode: 'profit_loss' | 'financial_reports';
  metrics: DashboardMetricsSummary;
  periodStart: string;
  periodEnd: string;
  periodLabel: string;
  reconciliationWarnings: string[];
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
  getHeaders: HeadersProvider;
  onNotice: (msg: string) => void;
  onError?: (msg: string) => void;
}

export function FinancialAndPnlSection({
  mode,
  metrics,
  periodStart,
  periodEnd,
  periodLabel,
  reconciliationWarnings,
  settings,
  sales,
  purchaseBills,
  purchaseRegister,
  expenses,
  gstAdjustments,
  inventoryItems,
  inventoryLedger,
  suppliers,
  clarifications,
  auditLogs,
  getHeaders,
  onNotice,
  onError,
}: FinancialAndPnlSectionProps) {
  const reportError = onError ?? onNotice;
  const [busyExport, setBusyExport] = useState<string | null>(null);

  const expensesByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of expenses) {
      if (!isDateInRange(e.date, periodStart, periodEnd)) continue;
      map.set(e.categoryName, round2((map.get(e.categoryName) || 0) + e.amountBeforeGst));
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [expenses, periodStart, periodEnd]);

  const handleExportWorkbook = async () => {
    setBusyExport('xlsx');
    try {
      const res = await exportAccountingWorkbookXlsx({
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
        suppliers,
        clarifications,
        auditLogs,
      });
      triggerBlobDownload(res.blob, res.fileName);
      onNotice('Multi-sheet Excel workbook exported.');
    } catch (err) {
      reportError(err instanceof Error ? err.message : 'Excel export failed.');
    } finally {
      setBusyExport(null);
    }
  };

  const handleExportBillsZip = async () => {
    setBusyExport('zip');
    try {
      const res = await exportOriginalBillsZip({
        bills: purchaseBills,
        periodStart,
        periodEnd,
        getAdminApiAuthHeaders: getHeaders,
        fetchDocumentBlob: (docId, inline) => fetchVaultDocumentBlob(getHeaders, docId, inline),
      });
      onNotice(
        `Original bills archive downloaded (${res.includedCount} file(s) included${res.skippedCount ? `, ${res.skippedCount} skipped` : ''}).`
      );
    } catch (err) {
      reportError(err instanceof Error ? err.message : 'ZIP export failed.');
    } finally {
      setBusyExport(null);
    }
  };

  if (mode === 'profit_loss') {
    return (
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-zinc-900">
              Profit &amp; Loss Statement {metrics.isProfitEstimate ? '(ESTIMATE)' : ''}
            </h2>
            <p className="text-xs text-zinc-500">
              Period: {periodStart} to {periodEnd} ({periodLabel}). Separates Net Sales (Ex-GST), Inventory/COGS consumption, and Operating Expenses.
            </p>
          </div>
          {metrics.isProfitEstimate && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-100 text-amber-950 text-xs font-bold">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>ESTIMATE — Incomplete Costing / Unapproved Bills</span>
            </span>
          )}
        </div>

        <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
          <table className="w-full text-xs text-left">
            <thead className="bg-zinc-900 text-white">
              <tr>
                <th className="px-4 py-3 font-semibold">Statement Head</th>
                <th className="px-4 py-3 font-semibold">Basis / Accounting Notes</th>
                <th className="px-4 py-3 font-semibold text-right">Amount (INR)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200">
              <tr className="bg-zinc-50 font-semibold">
                <td className="px-4 py-3 text-zinc-900">Revenue from Operations (Net of Refunds, Ex-GST)</td>
                <td className="px-4 py-3 text-zinc-500">
                  Gross Razorpay collections {formatInr(metrics.periodGrossSalesCollected)} minus refunds {formatInr(metrics.periodRefunds)} &amp; Output GST {formatInr(metrics.periodOutputGst)}
                </td>
                <td className="px-4 py-3 text-right font-mono text-zinc-900">
                  {formatInr(metrics.periodNetRevenueExGst)}
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-medium text-zinc-800">
                  {metrics.hasReliableCogs
                    ? 'Less: Cost of Materials / Inventory Consumed (COGS)'
                    : 'Less: Approved Purchases Basis (Estimate COGS Fallback)'}
                </td>
                <td className="px-4 py-3 text-zinc-500">
                  {metrics.hasReliableCogs
                    ? 'Computed from inventory consumption & wastage ledger unit costs'
                    : 'Recipe / inventory consumption costing is partial; falling back to verified taxable purchases'}
                </td>
                <td className="px-4 py-3 text-right font-mono text-red-700">
                  -{formatInr(metrics.periodCogsCost)}
                </td>
              </tr>
              <tr className="bg-amber-50/50 font-bold">
                <td className="px-4 py-3 text-zinc-900">
                  Gross Profit {metrics.isProfitEstimate ? '(Estimate)' : ''}
                </td>
                <td className="px-4 py-3 text-zinc-600 font-normal">Revenue minus COGS</td>
                <td className="px-4 py-3 text-right font-mono text-zinc-900">
                  {formatInr(metrics.estimatedGrossProfit)}
                </td>
              </tr>

              {expensesByCategory.map(([cat, amt]) => (
                <tr key={cat}>
                  <td className="px-4 py-2.5 pl-8 text-zinc-700">Expense · {cat}</td>
                  <td className="px-4 py-2.5 text-zinc-400">Ex-GST operating expense</td>
                  <td className="px-4 py-2.5 text-right font-mono text-zinc-700">-{formatInr(amt)}</td>
                </tr>
              ))}

              <tr className="bg-zinc-50 font-semibold">
                <td className="px-4 py-3 text-zinc-900">Total Operating Expenses (Ex-GST)</td>
                <td className="px-4 py-3 text-zinc-500">{expensesByCategory.length} active expense category(ies)</td>
                <td className="px-4 py-3 text-right font-mono text-red-700">
                  -{formatInr(metrics.periodExpensesTotal)}
                </td>
              </tr>

              <tr className="bg-emerald-50 font-bold text-sm">
                <td className="px-4 py-4 text-zinc-900 flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-emerald-700" />
                  <span>
                    Net Profit / (Loss) {metrics.isProfitEstimate ? '(ESTIMATE)' : ''}
                  </span>
                </td>
                <td className="px-4 py-4 text-xs font-normal text-zinc-600">
                  {metrics.isProfitEstimate
                    ? 'ESTIMATE — Verify pending bills and inventory stock valuation before CA sign-off'
                    : 'Computed from verified registers & costed inventory ledger'}
                </td>
                <td
                  className={`px-4 py-4 text-right font-mono ${
                    metrics.estimatedNetProfit >= 0 ? 'text-emerald-800' : 'text-red-700'
                  }`}
                >
                  {formatInr(metrics.estimatedNetProfit)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // Financial Reports & Reconciliation Center
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-bold text-zinc-900">Financial Reports, Pre-Export Reconciliation &amp; Archives</h2>
        <p className="text-xs text-zinc-500">
          Review reconciliation checks before generating Excel workbooks, register PDFs, or downloading untouched original Purchase Bills ZIP bundles.
        </p>
      </div>

      {reconciliationWarnings.length > 0 ? (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 space-y-2">
          <p className="text-xs font-bold text-amber-950 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-700" />
            <span>Pre-Generation Reconciliation Warnings ({reconciliationWarnings.length})</span>
          </p>
          <ul className="list-disc pl-5 text-xs text-amber-900 space-y-1">
            {reconciliationWarnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex items-center gap-2 text-xs text-emerald-900 font-semibold">
          <CheckCircle2 className="w-4 h-4 text-emerald-700" />
          <span>Pre-export reconciliation check passed with zero warnings for {periodLabel}.</span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <button
          type="button"
          disabled={busyExport !== null}
          onClick={handleExportWorkbook}
          className="text-left p-5 bg-white border border-zinc-200 hover:border-[#E88D14] rounded-xl space-y-2 transition-colors"
        >
          <FileSpreadsheet className="w-6 h-6 text-emerald-700" />
          <p className="text-sm font-bold text-zinc-900">
            {busyExport === 'xlsx' ? 'Generating Excel...' : 'Export Complete Excel Workbook (.xlsx)'}
          </p>
          <p className="text-xs text-zinc-500">
            7 worksheets: Executive Summary, Sales Register, Purchase Register, Expenses, GSTR Working, Inventory/Suppliers, Audit Logs.
          </p>
        </button>

        <button
          type="button"
          disabled={busyExport !== null}
          onClick={handleExportBillsZip}
          className="text-left p-5 bg-white border border-zinc-200 hover:border-[#E88D14] rounded-xl space-y-2 transition-colors"
        >
          <Archive className="w-6 h-6 text-amber-700" />
          <p className="text-sm font-bold text-zinc-900">
            {busyExport === 'zip' ? 'Packing ZIP Archive...' : 'Download Original Purchase Bills (.zip)'}
          </p>
          <p className="text-xs text-zinc-500">
            Archives untouched PDF/JPG/PNG purchase bills for {periodStart} to {periodEnd} plus MANIFEST.txt.
          </p>
        </button>

        <button
          type="button"
          onClick={async () => {
            try {
              const res = await generateSalesRegisterPdf({ periodStart, periodEnd, settings, sales });
              triggerBlobDownload(res.blob, res.fileName);
            } catch (err) {
              reportError(err instanceof Error ? err.message : 'Sales Register PDF export failed.');
            }
          }}
          className="text-left p-5 bg-white border border-zinc-200 hover:border-[#E88D14] rounded-xl space-y-2 transition-colors"
        >
          <FileText className="w-6 h-6 text-zinc-800" />
          <p className="text-sm font-bold text-zinc-900">Sales Register PDF</p>
          <p className="text-xs text-zinc-500">
            Verified online orders &amp; Credit Notes with CGST/SGST splits for the selected period.
          </p>
        </button>

        <button
          type="button"
          onClick={async () => {
            try {
              const res = await generatePurchaseRegisterPdf({
                periodStart,
                periodEnd,
                settings,
                purchases: purchaseRegister,
              });
              triggerBlobDownload(res.blob, res.fileName);
            } catch (err) {
              reportError(err instanceof Error ? err.message : 'Purchase Register PDF export failed.');
            }
          }}
          className="text-left p-5 bg-white border border-zinc-200 hover:border-[#E88D14] rounded-xl space-y-2 transition-colors"
        >
          <FileText className="w-6 h-6 text-zinc-800" />
          <p className="text-sm font-bold text-zinc-900">Purchase Register PDF</p>
          <p className="text-xs text-zinc-500">
            Approved supplier bills, GSTIN, tax splits, payment &amp; ITC classification schedule.
          </p>
        </button>

        <button
          type="button"
          onClick={async () => {
            try {
              const res = await generateExpenseRegisterPdf({
                periodStart,
                periodEnd,
                settings,
                expenses,
              });
              triggerBlobDownload(res.blob, res.fileName);
            } catch (err) {
              reportError(err instanceof Error ? err.message : 'Expense Register PDF export failed.');
            }
          }}
          className="text-left p-5 bg-white border border-zinc-200 hover:border-[#E88D14] rounded-xl space-y-2 transition-colors"
        >
          <FileText className="w-6 h-6 text-zinc-800" />
          <p className="text-sm font-bold text-zinc-900">Expense Register PDF</p>
          <p className="text-xs text-zinc-500">
            Categorized business expenses with Ex-GST, GST, and ITC eligibility details.
          </p>
        </button>
      </div>
    </div>
  );
}
