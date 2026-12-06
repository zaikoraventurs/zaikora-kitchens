import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Plus, ShieldAlert, X } from 'lucide-react';
import { saveGstAdjustment, type HeadersProvider } from '../../../lib/accountingApi';
import {
  formatInr,
  isDateInRange,
  round2,
  toIstDateStr,
  type GstWorkingSummaries,
} from '../../../lib/accountingEngine';
import type {
  AccountingSettingsRecord,
  ExpenseRecord,
  GstAdjustmentRecord,
  PurchaseRegisterEntry,
  SalesRegisterEntry,
} from '../../../types';

interface GstAndItcSectionProps {
  mode: 'gst_management' | 'itc' | 'gst_reports';
  gstSummary: GstWorkingSummaries;
  salesRegister: SalesRegisterEntry[];
  purchaseRegister: PurchaseRegisterEntry[];
  expenses: ExpenseRecord[];
  gstAdjustments: GstAdjustmentRecord[];
  settings: AccountingSettingsRecord;
  periodStart: string;
  periodEnd: string;
  isReadOnly: boolean;
  getHeaders: HeadersProvider;
  onRefresh: () => Promise<void>;
  onNotice: (msg: string) => void;
  onError?: (msg: string) => void;
}

export function GstAndItcSection({
  mode,
  gstSummary,
  salesRegister,
  purchaseRegister,
  expenses,
  gstAdjustments,
  settings,
  periodStart,
  periodEnd,
  isReadOnly,
  getHeaders,
  onRefresh,
  onNotice,
  onError,
}: GstAndItcSectionProps) {
  const reportError = onError ?? onNotice;
  const [showAdjForm, setShowAdjForm] = useState(false);
  const [adjForm, setAdjForm] = useState<Partial<GstAdjustmentRecord>>({
    date: toIstDateStr(),
    type: 'input_itc_reversal',
    description: '',
    referenceNumber: '',
    taxableImpact: 0,
    cgstImpact: 0,
    sgstImpact: 0,
    igstImpact: 0,
  });
  const [savingAdj, setSavingAdj] = useState(false);

  const periodPurchases = useMemo(
    () => purchaseRegister.filter((p) => isDateInRange(p.invoiceDate, periodStart, periodEnd)),
    [purchaseRegister, periodStart, periodEnd]
  );
  const periodSales = useMemo(
    () => salesRegister.filter((s) => isDateInRange(s.orderDate, periodStart, periodEnd)),
    [salesRegister, periodStart, periodEnd]
  );
  const periodExpenses = useMemo(
    () => expenses.filter((e) => isDateInRange(e.date, periodStart, periodEnd)),
    [expenses, periodStart, periodEnd]
  );
  const periodAdj = useMemo(
    () => gstAdjustments.filter((a) => isDateInRange(a.date, periodStart, periodEnd)),
    [gstAdjustments, periodStart, periodEnd]
  );

  const itcBreakdown = useMemo(() => {
    const eligible = periodPurchases.filter((p) => p.itcStatus === 'eligible');
    const ineligible = periodPurchases.filter((p) => p.itcStatus === 'ineligible');
    const review = periodPurchases.filter((p) => p.itcStatus === 'needs_review');
    const caVerifiedAmt = round2(
      periodPurchases
        .filter((p) => p.itcVerifiedByCa && p.itcStatus === 'eligible')
        .reduce((s, p) => s + p.totalGst, 0)
    );
    return {
      eligibleCount: eligible.length,
      eligibleAmt: round2(eligible.reduce((s, p) => s + p.itcEligibleAmount, 0)),
      ineligibleCount: ineligible.length,
      ineligibleAmt: round2(ineligible.reduce((s, p) => s + p.totalGst, 0)),
      reviewCount: review.length,
      reviewAmt: round2(review.reduce((s, p) => s + p.totalGst, 0)),
      caVerifiedAmt,
      expenseEligibleItc: round2(
        periodExpenses
          .filter((e) => e.itcEligible)
          .reduce((s, e) => s + e.cgstAmount + e.sgstAmount + e.igstAmount, 0)
      ),
    };
  }, [periodPurchases, periodExpenses]);

  const handleSaveAdj = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjForm.description?.trim()) return;
    setSavingAdj(true);
    try {
      await saveGstAdjustment(getHeaders, adjForm);
      setShowAdjForm(false);
      await onRefresh();
      onNotice('GST adjustment / debit-credit note recorded.');
    } catch (err) {
      reportError(err instanceof Error ? err.message : 'Unable to save GST adjustment.');
    } finally {
      setSavingAdj(false);
    }
  };

  if (mode === 'itc') {
    return (
      <div className="space-y-5">
        <div>
          <h2 className="text-lg font-bold text-zinc-900">Input Tax Credit (ITC) Auditor</h2>
          <p className="text-xs text-zinc-500">
            Automated GSTIN, invoice completeness, intra/inter-state match, duplicate risk, and Section 17(5) blocked food/personal credit checks.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4">
            <p className="text-[11px] text-emerald-800 font-semibold">Calculated Eligible ITC (Bills)</p>
            <p className="text-lg font-bold font-mono text-emerald-950">{formatInr(itcBreakdown.eligibleAmt)}</p>
            <p className="text-[11px] text-emerald-700">{itcBreakdown.eligibleCount} invoice(s) passed</p>
          </div>
          <div className="bg-amber-50 border border-amber-300 rounded-xl p-4">
            <p className="text-[11px] text-amber-900 font-semibold">Needs CA Review (Section 17(5) / Warnings)</p>
            <p className="text-lg font-bold font-mono text-amber-950">{formatInr(itcBreakdown.reviewAmt)}</p>
            <p className="text-[11px] text-amber-800">{itcBreakdown.reviewCount} invoice(s) flagged</p>
          </div>
          <div className="bg-red-50 border border-red-200 rounded-xl p-4">
            <p className="text-[11px] text-red-800 font-semibold">Ineligible / Blocked ITC</p>
            <p className="text-lg font-bold font-mono text-red-950">{formatInr(itcBreakdown.ineligibleAmt)}</p>
            <p className="text-[11px] text-red-700">{itcBreakdown.ineligibleCount} invoice(s) ineligible</p>
          </div>
          <div className="bg-white border border-zinc-200 rounded-xl p-4">
            <p className="text-[11px] text-zinc-500 font-semibold">CA-Verified ITC vs Expenses</p>
            <p className="text-lg font-bold font-mono text-zinc-900">{formatInr(itcBreakdown.caVerifiedAmt)}</p>
            <p className="text-[11px] text-zinc-500">+ Expenses ITC: {formatInr(itcBreakdown.expenseEligibleItc)}</p>
          </div>
        </div>

        <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-600">
                <tr>
                  <th className="px-3 py-3 font-semibold">Invoice &amp; Date</th>
                  <th className="px-3 py-3 font-semibold">Supplier &amp; GSTIN</th>
                  <th className="px-3 py-3 font-semibold text-right">Total GST</th>
                  <th className="px-3 py-3 font-semibold">ITC Classification</th>
                  <th className="px-3 py-3 font-semibold">Automated Audit Flags</th>
                  <th className="px-3 py-3 font-semibold">CA Confirmed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {periodPurchases.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-zinc-500">
                      No approved purchase entries in this period.
                    </td>
                  </tr>
                ) : (
                  periodPurchases.map((p) => (
                    <tr key={p.registerId}>
                      <td className="px-3 py-2.5">
                        <p className="font-mono font-semibold">{p.invoiceNumber}</p>
                        <p className="text-[11px] text-zinc-500">{p.invoiceDate}</p>
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="font-medium text-zinc-900">{p.supplierName}</p>
                        <p className="font-mono text-[11px] text-zinc-500">{p.supplierGstin || 'Missing GSTIN'}</p>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-bold">{formatInr(p.totalGst)}</td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            p.itcStatus === 'eligible'
                              ? 'bg-emerald-100 text-emerald-900'
                              : p.itcStatus === 'needs_review'
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-red-100 text-red-900'
                          }`}
                        >
                          {p.itcStatus}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        {p.itcFlags.length === 0 ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Passed all automated rules</span>
                          </span>
                        ) : (
                          <ul className="space-y-0.5 text-[11px]">
                            {p.itcFlags.map((f, idx) => (
                              <li
                                key={idx}
                                className={
                                  f.severity === 'error'
                                    ? 'text-red-700 font-medium'
                                    : 'text-amber-800'
                                }
                              >
                                • {f.message}
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-xs">
                        {p.itcVerifiedByCa ? (
                          <span className="text-emerald-700 font-bold">CA Verified</span>
                        ) : (
                          <span className="text-zinc-500">Pending CA</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  if (mode === 'gst_reports') {
    return (
      <div className="space-y-5">
        <div className="bg-amber-50 border-2 border-amber-400 rounded-xl p-4 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-bold text-amber-950">{gstSummary.disclaimer}</p>
            <p className="text-xs text-amber-900 mt-0.5">
              Generated strictly from saved Sales Register, Approved Purchase Register, Recorded Expenses, and GST Adjustments for {periodStart} to {periodEnd}.
            </p>
          </div>
        </div>

        {/* GSTR-1 Working Summary */}
        <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-zinc-900">
              GSTR-1 Working Summary (Outward Supplies &amp; Credit Notes) — Not Officially Filed
            </h3>
            <span className="text-xs text-zinc-500 font-mono">
              B2C Invoices: {gstSummary.gstr1.b2cCount} · Credit Notes: {gstSummary.gstr1.creditNotesCount}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-zinc-50 border-b border-zinc-200">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">GST Rate</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Records</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Taxable Value</th>
                  <th className="px-3 py-2.5 font-semibold text-right">CGST</th>
                  <th className="px-3 py-2.5 font-semibold text-right">SGST</th>
                  <th className="px-3 py-2.5 font-semibold text-right">IGST</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Total Output GST</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {gstSummary.gstr1.rateWise.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-6 text-center text-zinc-500">
                      No outward taxable or exempt sales in this period.
                    </td>
                  </tr>
                ) : (
                  gstSummary.gstr1.rateWise.map((b) => (
                    <tr key={b.rate}>
                      <td className="px-3 py-2 font-mono font-semibold">{b.rate}%</td>
                      <td className="px-3 py-2 text-right font-mono">{b.count}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatInr(b.taxableValue)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatInr(b.cgst)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatInr(b.sgst)}</td>
                      <td className="px-3 py-2 text-right font-mono">{formatInr(b.igst)}</td>
                      <td className="px-3 py-2 text-right font-mono font-bold">{formatInr(b.totalTax)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* GSTR-3B Working Summary */}
        <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-bold text-zinc-900">
            GSTR-3B Working Summary (Outward Tax vs Eligible ITC vs Net Liability) — Not Officially Filed
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-zinc-50 border-b border-zinc-200">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">Table / Description</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Taxable Value</th>
                  <th className="px-3 py-2.5 font-semibold text-right">CGST</th>
                  <th className="px-3 py-2.5 font-semibold text-right">SGST</th>
                  <th className="px-3 py-2.5 font-semibold text-right">IGST</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                <tr>
                  <td className="px-3 py-2.5 font-medium">3.1(a) Outward Taxable Supplies</td>
                  <td className="px-3 py-2.5 text-right font-mono">{formatInr(gstSummary.gstr3b.outwardTaxableSupplies)}</td>
                  <td className="px-3 py-2.5 text-right font-mono">{formatInr(gstSummary.gstr3b.outwardOutputCgst)}</td>
                  <td className="px-3 py-2.5 text-right font-mono">{formatInr(gstSummary.gstr3b.outwardOutputSgst)}</td>
                  <td className="px-3 py-2.5 text-right font-mono">{formatInr(gstSummary.gstr3b.outwardOutputIgst)}</td>
                  <td className="px-3 py-2.5 text-right font-mono font-bold">
                    {formatInr(
                      gstSummary.gstr3b.outwardOutputCgst +
                        gstSummary.gstr3b.outwardOutputSgst +
                        gstSummary.gstr3b.outwardOutputIgst
                    )}
                  </td>
                </tr>
                <tr>
                  <td className="px-3 py-2.5 font-medium">3.1(c) Exempt / Nil / Non-GST Outward</td>
                  <td className="px-3 py-2.5 text-right font-mono">{formatInr(gstSummary.gstr3b.outwardExemptNilSupplies)}</td>
                  <td className="px-3 py-2.5 text-right font-mono">{formatInr(0)}</td>
                  <td className="px-3 py-2.5 text-right font-mono">{formatInr(0)}</td>
                  <td className="px-3 py-2.5 text-right font-mono">{formatInr(0)}</td>
                  <td className="px-3 py-2.5 text-right font-mono">{formatInr(0)}</td>
                </tr>
                <tr className="bg-emerald-50/50">
                  <td className="px-3 py-2.5 font-medium text-emerald-900">4(A) Eligible Input Tax Credit (ITC)</td>
                  <td className="px-3 py-2.5 text-right font-mono">—</td>
                  <td className="px-3 py-2.5 text-right font-mono">{formatInr(gstSummary.gstr3b.eligibleItcCgst)}</td>
                  <td className="px-3 py-2.5 text-right font-mono">{formatInr(gstSummary.gstr3b.eligibleItcSgst)}</td>
                  <td className="px-3 py-2.5 text-right font-mono">{formatInr(gstSummary.gstr3b.eligibleItcIgst)}</td>
                  <td className="px-3 py-2.5 text-right font-mono font-bold text-emerald-900">
                    {formatInr(
                      gstSummary.gstr3b.eligibleItcCgst +
                        gstSummary.gstr3b.eligibleItcSgst +
                        gstSummary.gstr3b.eligibleItcIgst
                    )}
                  </td>
                </tr>
                <tr className="bg-red-50/40">
                  <td className="px-3 py-2.5 font-medium text-red-900">4(D) Ineligible / Reversed ITC</td>
                  <td className="px-3 py-2.5 text-right font-mono">—</td>
                  <td className="px-3 py-2.5 text-right font-mono">—</td>
                  <td className="px-3 py-2.5 text-right font-mono">—</td>
                  <td className="px-3 py-2.5 text-right font-mono">—</td>
                  <td className="px-3 py-2.5 text-right font-mono font-bold text-red-800">
                    {formatInr(gstSummary.gstr3b.ineligibleItcTotal)}
                  </td>
                </tr>
                <tr className="bg-amber-50 font-bold">
                  <td className="px-3 py-3 text-amber-950">6.1 Estimated Net GST Liability Payable</td>
                  <td className="px-3 py-3 text-right font-mono">—</td>
                  <td className="px-3 py-3 text-right font-mono">{formatInr(gstSummary.gstr3b.netCgstPayable)}</td>
                  <td className="px-3 py-3 text-right font-mono">{formatInr(gstSummary.gstr3b.netSgstPayable)}</td>
                  <td className="px-3 py-3 text-right font-mono">{formatInr(gstSummary.gstr3b.netIgstPayable)}</td>
                  <td className="px-3 py-3 text-right font-mono text-amber-950">
                    {formatInr(gstSummary.gstr3b.netTotalGstLiability)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // Default: GST Management
  const intraCount = periodPurchases.filter((p) => p.supplyType === 'intra_state').length;
  const interCount = periodPurchases.filter((p) => p.supplyType === 'inter_state').length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-zinc-900">GST Management, Supply Classification &amp; Adjustments</h2>
          <p className="text-xs text-zinc-500">
            Home State: <strong>{settings.stateName} ({settings.stateCode})</strong> · Food Default Rate: {settings.defaultFoodGstRate}% · Cake Default Rate: {settings.defaultCakeGstRate}% · Pricing Mode: {settings.pricesIncludeGst ? 'Tax-Inclusive' : 'Tax-Exclusive'}.
          </p>
        </div>
        {!isReadOnly && (
          <button
            type="button"
            onClick={() => setShowAdjForm(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0A0A0B] text-white text-xs font-semibold rounded-lg hover:bg-zinc-800"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add GST Adjustment / Credit-Debit Note</span>
          </button>
        )}
      </div>

      {!settings.gstin?.trim() && (
        <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl flex items-center gap-2 text-xs text-amber-950">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
          <span>
            Business GSTIN is currently blank in Accounting Settings. Set your GSTIN or update registration status before CA GSTR reconciliation.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-zinc-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-semibold text-zinc-500">Intra-State Supplies (CGST + SGST)</p>
          <p className="text-base font-bold font-mono text-zinc-900">
            {periodSales.filter((s) => s.supplyType === 'intra_state').length} sales · {intraCount} purchases
          </p>
          <p className="text-[11px] text-zinc-500">Place of supply inside State {settings.stateCode || '29'}</p>
        </div>
        <div className="bg-white border border-zinc-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-semibold text-zinc-500">Inter-State Purchases (IGST)</p>
          <p className="text-base font-bold font-mono text-zinc-900">{interCount} purchases</p>
          <p className="text-[11px] text-zinc-500">Suppliers outside Karnataka (State Code != 29)</p>
        </div>
        <div className="bg-white border border-zinc-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-semibold text-zinc-500">Configured Active GST Slabs</p>
          <p className="text-base font-bold font-mono text-zinc-900">
            {settings.gstRates.filter((r) => r.active).map((r) => `${r.rate}%`).join(' · ')}
          </p>
          <p className="text-[11px] text-zinc-500">Editable in Accounting Settings</p>
        </div>
      </div>

      {showAdjForm && (
        <form onSubmit={handleSaveAdj} className="bg-zinc-50 border border-zinc-300 rounded-xl p-4 space-y-3">
          <div className="flex justify-between items-center">
            <h3 className="text-sm font-bold">Record GST Adjustment / Credit Note / Debit Note</h3>
            <button type="button" onClick={() => setShowAdjForm(false)}>
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <input
              type="date"
              required
              value={adjForm.date || toIstDateStr()}
              onChange={(e) => setAdjForm({ ...adjForm, date: e.target.value })}
              className="px-3 py-2 border border-zinc-300 rounded-lg bg-white"
            />
            <select
              value={adjForm.type || 'input_itc_reversal'}
              onChange={(e) =>
                setAdjForm({ ...adjForm, type: e.target.value as GstAdjustmentRecord['type'] })
              }
              className="px-3 py-2 border border-zinc-300 rounded-lg bg-white"
            >
              <option value="input_itc_reversal">Input ITC Reversal (Rule 42/43 / CA Note)</option>
              <option value="output_gst_adjustment">Output GST Manual Adjustment</option>
              <option value="credit_note">Manual Credit Note (- Output GST)</option>
              <option value="debit_note">Manual Debit Note (+ Output GST)</option>
            </select>
            <input
              type="text"
              placeholder="Reference / Note No"
              value={adjForm.referenceNumber || ''}
              onChange={(e) => setAdjForm({ ...adjForm, referenceNumber: e.target.value })}
              className="px-3 py-2 border border-zinc-300 rounded-lg bg-white"
            />
            <input
              type="text"
              required
              placeholder="Adjustment Description *"
              value={adjForm.description || ''}
              onChange={(e) => setAdjForm({ ...adjForm, description: e.target.value })}
              className="sm:col-span-3 px-3 py-2 border border-zinc-300 rounded-lg bg-white"
            />
            <input
              type="number"
              step="0.01"
              placeholder="Taxable Impact (INR)"
              value={adjForm.taxableImpact ?? 0}
              onChange={(e) => setAdjForm({ ...adjForm, taxableImpact: Number(e.target.value) || 0 })}
              className="px-3 py-2 border border-zinc-300 rounded-lg bg-white font-mono"
            />
            <input
              type="number"
              step="0.01"
              placeholder="CGST Impact"
              value={adjForm.cgstImpact ?? 0}
              onChange={(e) => setAdjForm({ ...adjForm, cgstImpact: Number(e.target.value) || 0 })}
              className="px-3 py-2 border border-zinc-300 rounded-lg bg-white font-mono"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                step="0.01"
                placeholder="SGST"
                value={adjForm.sgstImpact ?? 0}
                onChange={(e) => setAdjForm({ ...adjForm, sgstImpact: Number(e.target.value) || 0 })}
                className="px-3 py-2 border border-zinc-300 rounded-lg bg-white font-mono"
              />
              <input
                type="number"
                step="0.01"
                placeholder="IGST"
                value={adjForm.igstImpact ?? 0}
                onChange={(e) => setAdjForm({ ...adjForm, igstImpact: Number(e.target.value) || 0 })}
                className="px-3 py-2 border border-zinc-300 rounded-lg bg-white font-mono"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <button type="submit" disabled={savingAdj} className="px-4 py-2 bg-[#E88D14] text-black rounded-lg text-xs font-bold">
              {savingAdj ? 'Saving...' : 'Save Adjustment'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-200 bg-zinc-50 text-xs font-bold text-zinc-700">
          GST Adjustments &amp; Credit / Debit Notes ({periodAdj.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="border-b border-zinc-200 text-zinc-500">
              <tr>
                <th className="px-3 py-2.5">Date</th>
                <th className="px-3 py-2.5">Type</th>
                <th className="px-3 py-2.5">Reference &amp; Description</th>
                <th className="px-3 py-2.5 text-right">CGST</th>
                <th className="px-3 py-2.5 text-right">SGST</th>
                <th className="px-3 py-2.5 text-right">IGST</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {periodAdj.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-zinc-500">
                    No manual GST adjustments recorded in this period.
                  </td>
                </tr>
              ) : (
                periodAdj.map((a) => (
                  <tr key={a.adjustmentId}>
                    <td className="px-3 py-2.5 font-mono">{a.date}</td>
                    <td className="px-3 py-2.5 uppercase text-[10px] font-bold">{a.type.replace(/_/g, ' ')}</td>
                    <td className="px-3 py-2.5">
                      <span className="font-mono text-zinc-600">{a.referenceNumber ? `${a.referenceNumber} · ` : ''}</span>
                      {a.description}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono">{formatInr(a.cgstImpact)}</td>
                    <td className="px-3 py-2.5 text-right font-mono">{formatInr(a.sgstImpact)}</td>
                    <td className="px-3 py-2.5 text-right font-mono">{formatInr(a.igstImpact)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
