import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  CheckCircle2,
  FileWarning,
  IndianRupee,
  MessageSquareWarning,
  Receipt,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { formatInr } from '../../../lib/accountingEngine';
import type { AccountingSectionId, DashboardMetricsSummary } from '../../../types';

interface AccountsDashboardSectionProps {
  metrics: DashboardMetricsSummary;
  periodLabel: string;
  reconciliationWarnings: string[];
  onNavigate: (section: AccountingSectionId) => void;
}

export function AccountsDashboardSection({
  metrics,
  periodLabel,
  reconciliationWarnings,
  onNavigate,
}: AccountsDashboardSectionProps) {
  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-zinc-900">Accounts &amp; GST Dashboard</h2>
          <p className="text-xs text-zinc-500">
            Selected Period: <span className="font-semibold text-zinc-800">{periodLabel}</span> · Financial Year{' '}
            <span className="font-mono font-semibold text-zinc-800">{metrics.financialYear}</span> · All figures computed strictly from saved records.
          </p>
        </div>
        {metrics.isProfitEstimate && (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold">
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>Profit figures marked as Estimate (incomplete costing / unverified bills)</span>
          </span>
        )}
      </div>

      {/* Today / Monthly / FY Rolling Totals */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-zinc-200 rounded-xl p-4 space-y-2.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Today (IST)</p>
          <div className="grid grid-cols-3 gap-2 text-xs">
            <div>
              <p className="text-zinc-500">Sales (Ex-GST)</p>
              <p className="font-mono font-bold text-zinc-900">{formatInr(metrics.todaySalesRevenue)}</p>
            </div>
            <div>
              <p className="text-zinc-500">Purchases</p>
              <p className="font-mono font-bold text-zinc-900">{formatInr(metrics.todayPurchases)}</p>
            </div>
            <div>
              <p className="text-zinc-500">Expenses</p>
              <p className="font-mono font-bold text-zinc-900">{formatInr(metrics.todayExpenses)}</p>
            </div>
          </div>
        </div>

        <div className="bg-white border border-zinc-200 rounded-xl p-4 space-y-2.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Current Month</p>
          <div className="grid grid-cols-3 gap-2 text-xs">
            <div>
              <p className="text-zinc-500">Sales (Ex-GST)</p>
              <p className="font-mono font-bold text-zinc-900">{formatInr(metrics.monthSalesRevenue)}</p>
            </div>
            <div>
              <p className="text-zinc-500">Purchases</p>
              <p className="font-mono font-bold text-zinc-900">{formatInr(metrics.monthPurchases)}</p>
            </div>
            <div>
              <p className="text-zinc-500">Expenses</p>
              <p className="font-mono font-bold text-zinc-900">{formatInr(metrics.monthExpenses)}</p>
            </div>
          </div>
        </div>

        <div className="bg-white border border-zinc-200 rounded-xl p-4 space-y-2.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
            Financial Year ({metrics.financialYear})
          </p>
          <div className="grid grid-cols-3 gap-2 text-xs">
            <div>
              <p className="text-zinc-500">Sales (Ex-GST)</p>
              <p className="font-mono font-bold text-zinc-900">{formatInr(metrics.fySalesRevenue)}</p>
            </div>
            <div>
              <p className="text-zinc-500">Purchases</p>
              <p className="font-mono font-bold text-zinc-900">{formatInr(metrics.fyPurchases)}</p>
            </div>
            <div>
              <p className="text-zinc-500">Expenses</p>
              <p className="font-mono font-bold text-zinc-900">{formatInr(metrics.fyExpenses)}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Period Revenue, Collections, Refunds & Profit Separation */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-zinc-200 rounded-xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>Gross Collections (Razorpay)</span>
            <IndianRupee className="w-3.5 h-3.5 text-emerald-600" />
          </div>
          <p className="text-xl font-bold font-mono tabular-nums text-zinc-900">
            {formatInr(metrics.periodGrossSalesCollected)}
          </p>
          <p className="text-[11px] text-zinc-500">
            Refunds issued: <span className="font-mono font-semibold text-red-700">{formatInr(metrics.periodRefunds)}</span>
          </p>
        </div>

        <div className="bg-white border border-zinc-200 rounded-xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>Net Sales Revenue (Ex-GST)</span>
            <TrendingUp className="w-3.5 h-3.5 text-zinc-700" />
          </div>
          <p className="text-xl font-bold font-mono tabular-nums text-zinc-900">
            {formatInr(metrics.periodNetRevenueExGst)}
          </p>
          <p className="text-[11px] text-zinc-500">
            Output GST: <span className="font-mono font-semibold text-zinc-800">{formatInr(metrics.periodOutputGst)}</span>
          </p>
        </div>

        <div className="bg-white border border-zinc-200 rounded-xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>
              Gross Profit {metrics.isProfitEstimate ? '(Estimate)' : ''}
            </span>
            <Receipt className="w-3.5 h-3.5 text-amber-600" />
          </div>
          <p
            className={`text-xl font-bold font-mono tabular-nums ${
              metrics.estimatedGrossProfit >= 0 ? 'text-emerald-700' : 'text-red-700'
            }`}
          >
            {formatInr(metrics.estimatedGrossProfit)}
          </p>
          <p className="text-[11px] text-zinc-500">
            {metrics.hasReliableCogs ? 'COGS from inventory ledger:' : 'Est. Purchase Basis:'}{' '}
            <span className="font-mono font-semibold">{formatInr(metrics.periodCogsCost)}</span>
          </p>
        </div>

        <div className="bg-white border border-zinc-200 rounded-xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>
              Net Profit {metrics.isProfitEstimate ? '(Estimate)' : ''}
            </span>
            <TrendingUp className="w-3.5 h-3.5 text-emerald-700" />
          </div>
          <p
            className={`text-xl font-bold font-mono tabular-nums ${
              metrics.estimatedNetProfit >= 0 ? 'text-emerald-700' : 'text-red-700'
            }`}
          >
            {formatInr(metrics.estimatedNetProfit)}
          </p>
          <p className="text-[11px] text-zinc-500">
            Expenses (Ex-GST): <span className="font-mono font-semibold">{formatInr(metrics.periodExpensesTotal)}</span>
          </p>
        </div>
      </div>

      {/* GST & Input Tax Credit Position */}
      <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-zinc-900">GST &amp; Input Tax Credit (ITC) Position — {periodLabel}</h3>
          <button
            type="button"
            onClick={() => onNavigate('gst_reports')}
            className="text-xs font-semibold text-[#D97706] hover:underline inline-flex items-center gap-1"
          >
            <span>View Working Returns</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="p-3 rounded-lg bg-zinc-50 border border-zinc-200">
            <p className="text-[11px] text-zinc-500">Output GST</p>
            <p className="text-base font-bold font-mono text-zinc-900">{formatInr(metrics.periodOutputGst)}</p>
          </div>
          <div className="p-3 rounded-lg bg-zinc-50 border border-zinc-200">
            <p className="text-[11px] text-zinc-500">Total Input GST</p>
            <p className="text-base font-bold font-mono text-zinc-900">{formatInr(metrics.periodInputGst)}</p>
          </div>
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
            <p className="text-[11px] text-emerald-800">Eligible ITC</p>
            <p className="text-base font-bold font-mono text-emerald-900">{formatInr(metrics.periodEligibleItc)}</p>
          </div>
          <div className="p-3 rounded-lg bg-red-50 border border-red-200">
            <p className="text-[11px] text-red-800">Ineligible ITC</p>
            <p className="text-base font-bold font-mono text-red-900">{formatInr(metrics.periodIneligibleItc)}</p>
          </div>
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 col-span-2 sm:col-span-1">
            <p className="text-[11px] text-amber-900 font-semibold">Est. Net GST Payable</p>
            <p className="text-base font-bold font-mono text-amber-950">{formatInr(metrics.periodEstimatedGstLiability)}</p>
          </div>
        </div>
      </div>

      {/* Action Queues & Compliance Health */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('purchase_bills')}
          className="text-left bg-white border border-zinc-200 hover:border-[#E88D14] rounded-xl p-4 space-y-1 transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-600">Pending Bills &amp; Verification</span>
            <FileWarning className="w-4 h-4 text-amber-600" />
          </div>
          <p className="text-xl font-bold font-mono text-zinc-900">
            {metrics.pendingPurchaseBillsCount} uploaded · {metrics.pendingInvoiceVerificationCount} awaiting approval
          </p>
          <p className="text-[11px] text-zinc-500">
            Missing invoice file/number/date: <span className="font-mono font-semibold">{metrics.missingPurchaseInvoicesCount}</span>
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('ca_clarifications')}
          className="text-left bg-white border border-zinc-200 hover:border-[#E88D14] rounded-xl p-4 space-y-1 transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-600">Pending CA Clarifications</span>
            <MessageSquareWarning className="w-4 h-4 text-red-600" />
          </div>
          <p className="text-xl font-bold font-mono text-zinc-900">{metrics.pendingCaClarificationsCount}</p>
          <p className="text-[11px] text-zinc-500">Open, Admin-responded, or Under CA Review</p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('inventory')}
          className="text-left bg-white border border-zinc-200 hover:border-[#E88D14] rounded-xl p-4 space-y-1 transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-600">Inventory &amp; Stock Alerts</span>
            <Boxes className="w-4 h-4 text-zinc-700" />
          </div>
          <p className="text-xl font-bold font-mono text-zinc-900">
            {metrics.inventoryValue !== null ? formatInr(metrics.inventoryValue) : 'Unvalued'}
          </p>
          <p className="text-[11px] text-zinc-500">
            Low-stock: {metrics.lowStockInventoryCount} raw items · {metrics.lowStockProductsCount} menu items. {metrics.inventoryValuationCoverageNote}
          </p>
        </button>
      </div>

      {/* Reconciliation Warnings */}
      {reconciliationWarnings.length > 0 ? (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-950">
            <ShieldAlert className="w-4 h-4 text-amber-700" />
            <span>Pre-Audit Reconciliation Checklist ({reconciliationWarnings.length} notice(s))</span>
          </div>
          <ul className="space-y-1 text-xs text-amber-900 list-disc pl-5">
            {reconciliationWarnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex items-center gap-2.5 text-xs text-emerald-900 font-medium">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>No unresolved purchase verifications, missing bill evidence, or open CA clarifications in this period.</span>
        </div>
      )}
    </div>
  );
}
