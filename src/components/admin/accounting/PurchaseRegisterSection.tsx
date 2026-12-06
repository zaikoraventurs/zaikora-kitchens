import React, { useMemo, useState } from 'react';
import {
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  Search,
  X,
} from 'lucide-react';
import { correctPurchaseRegisterEntry, type HeadersProvider } from '../../../lib/accountingApi';
import { formatInr, isDateInRange, round2 } from '../../../lib/accountingEngine';
import {
  exportCsvRows,
  generatePurchaseRegisterPdf,
  triggerBlobDownload,
} from '../../../lib/accountingExport';
import type {
  AccountingSettingsRecord,
  ItcEligibilityStatus,
  PurchaseRegisterEntry,
} from '../../../types';

interface PurchaseRegisterSectionProps {
  purchaseRegister: PurchaseRegisterEntry[];
  settings: AccountingSettingsRecord;
  periodStart: string;
  periodEnd: string;
  isReadOnly: boolean;
  getHeaders: HeadersProvider;
  onRefresh: () => Promise<void>;
  onPreviewDocument: (docId: string, fileName: string) => void;
  onDownloadDocument: (docId: string, fileName: string) => void;
  onNotice: (msg: string) => void;
  onError?: (msg: string) => void;
}

export function PurchaseRegisterSection({
  purchaseRegister,
  settings,
  periodStart,
  periodEnd,
  isReadOnly,
  getHeaders,
  onRefresh,
  onPreviewDocument,
  onDownloadDocument,
  onNotice,
  onError,
}: PurchaseRegisterSectionProps) {
  const reportError = onError ?? onNotice;
  const [search, setSearch] = useState('');
  const [itcFilter, setItcFilter] = useState<'all' | ItcEligibilityStatus>('all');
  const [sortBy, setSortBy] = useState<'date_desc' | 'amount_desc'>('date_desc');
  const [correcting, setCorrecting] = useState<PurchaseRegisterEntry | null>(null);
  const [corrPaymentStatus, setCorrPaymentStatus] = useState<PurchaseRegisterEntry['paymentStatus']>('paid');
  const [corrAmountPaid, setCorrAmountPaid] = useState(0);
  const [corrItcStatus, setCorrItcStatus] = useState<ItcEligibilityStatus>('eligible');
  const [corrCaVerified, setCorrCaVerified] = useState(false);
  const [corrReason, setCorrReason] = useState('');
  const [savingCorr, setSavingCorr] = useState(false);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = purchaseRegister.filter((p) => {
      if (!isDateInRange(p.invoiceDate, periodStart, periodEnd)) return false;
      if (itcFilter !== 'all' && p.itcStatus !== itcFilter) return false;
      if (!q) return true;
      return (
        p.supplierName.toLowerCase().includes(q) ||
        p.supplierGstin.toLowerCase().includes(q) ||
        p.invoiceNumber.toLowerCase().includes(q) ||
        p.itemsSummary.toLowerCase().includes(q)
      );
    });
    if (sortBy === 'amount_desc') {
      return [...list].sort((a, b) => b.totalAmount - a.totalAmount);
    }
    return [...list].sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate));
  }, [purchaseRegister, periodStart, periodEnd, itcFilter, search, sortBy]);

  const supplierTotals = useMemo(() => {
    const map = new Map<string, { supplier: string; count: number; taxable: number; gst: number; total: number }>();
    for (const r of rows) {
      const prev = map.get(r.supplierName) || {
        supplier: r.supplierName,
        count: 0,
        taxable: 0,
        gst: 0,
        total: 0,
      };
      prev.count += 1;
      prev.taxable = round2(prev.taxable + r.taxableAmount);
      prev.gst = round2(prev.gst + r.totalGst);
      prev.total = round2(prev.total + r.totalAmount);
      map.set(r.supplierName, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [rows]);

  const monthlyTotals = useMemo(() => {
    const map = new Map<string, { month: string; count: number; taxable: number; gst: number; total: number }>();
    for (const r of rows) {
      const m = r.monthKey || r.invoiceDate.slice(0, 7);
      const prev = map.get(m) || { month: m, count: 0, taxable: 0, gst: 0, total: 0 };
      prev.count += 1;
      prev.taxable = round2(prev.taxable + r.taxableAmount);
      prev.gst = round2(prev.gst + r.totalGst);
      prev.total = round2(prev.total + r.totalAmount);
      map.set(m, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.month.localeCompare(a.month));
  }, [rows]);

  const handleSaveCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correcting || corrReason.trim().length < 3) return;
    setSavingCorr(true);
    try {
      await correctPurchaseRegisterEntry(getHeaders, correcting.registerId, {
        paymentStatus: corrPaymentStatus,
        amountPaid: corrAmountPaid,
        itcStatus: corrItcStatus,
        itcVerifiedByCa: corrCaVerified,
        reason: corrReason.trim(),
      });
      setCorrecting(null);
      setCorrReason('');
      await onRefresh();
      onNotice('Purchase Register correction recorded in immutable audit history.');
    } catch (err) {
      reportError(err instanceof Error ? err.message : 'Unable to save correction.');
    } finally {
      setSavingCorr(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-zinc-900">Approved Purchase Register</h2>
          <p className="text-xs text-zinc-500">
            Automatically populated upon Purchase Bill approval. Permitted corrections always write to the immutable Audit Log.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              try {
                const res = await generatePurchaseRegisterPdf({
                  periodStart,
                  periodEnd,
                  settings,
                  purchases: rows,
                });
                triggerBlobDownload(res.blob, res.fileName);
              } catch (err) {
                reportError(
                  err instanceof Error ? err.message : 'Unable to export Purchase Register PDF.'
                );
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-zinc-300 bg-white text-zinc-800 text-xs font-semibold rounded-lg hover:bg-zinc-50"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Export PDF</span>
          </button>
          <button
            type="button"
            onClick={() =>
              exportCsvRows(
                [
                  'Invoice Date',
                  'Invoice No',
                  'Supplier',
                  'GSTIN',
                  'Items',
                  'Taxable',
                  'CGST',
                  'SGST',
                  'IGST',
                  'Other',
                  'Total',
                  'Payment Status',
                  'ITC Status',
                ],
                rows.map((r) => [
                  r.invoiceDate,
                  r.invoiceNumber,
                  r.supplierName,
                  r.supplierGstin,
                  r.itemsSummary,
                  r.taxableAmount,
                  r.cgstAmount,
                  r.sgstAmount,
                  r.igstAmount,
                  r.otherCharges,
                  r.totalAmount,
                  r.paymentStatus,
                  r.itcStatus,
                ]),
                `ZAIKORA_Purchase_Register_${periodStart}_to_${periodEnd}.csv`
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-zinc-300 bg-white text-zinc-800 text-xs font-semibold rounded-lg hover:bg-zinc-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* Correction Modal */}
      {correcting && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <form onSubmit={handleSaveCorrection} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-zinc-900">
                Audited Correction · {correcting.invoiceNumber}
              </h3>
              <button type="button" onClick={() => setCorrecting(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-zinc-700 mb-1">Payment Status</label>
                <select
                  value={corrPaymentStatus}
                  onChange={(e) =>
                    setCorrPaymentStatus(e.target.value as PurchaseRegisterEntry['paymentStatus'])
                  }
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
                >
                  <option value="paid">Paid</option>
                  <option value="partial">Partial</option>
                  <option value="unpaid">Unpaid</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-zinc-700 mb-1">Amount Paid (INR)</label>
                <input
                  type="number"
                  step="0.01"
                  value={corrAmountPaid}
                  onChange={(e) => setCorrAmountPaid(Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-zinc-700 mb-1">ITC Status</label>
                <select
                  value={corrItcStatus}
                  onChange={(e) => setCorrItcStatus(e.target.value as ItcEligibilityStatus)}
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
                >
                  <option value="eligible">Eligible</option>
                  <option value="needs_review">Needs CA Review</option>
                  <option value="ineligible">Ineligible / Blocked</option>
                </select>
              </div>
              <label className="inline-flex items-center gap-2 font-medium text-zinc-800">
                <input
                  type="checkbox"
                  checked={corrCaVerified}
                  onChange={(e) => setCorrCaVerified(e.target.checked)}
                />
                <span>Mark ITC classification verified after CA review</span>
              </label>
              <div>
                <label className="block font-semibold text-zinc-700 mb-1">Mandatory Audit Reason *</label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={corrReason}
                  onChange={(e) => setCorrReason(e.target.value)}
                  placeholder="Why is this entry being corrected?"
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCorrecting(null)}
                className="px-4 py-2 border border-zinc-300 rounded-lg text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingCorr || corrReason.trim().length < 3}
                className="px-4 py-2 bg-[#E88D14] text-black rounded-lg text-xs font-bold disabled:opacity-50"
              >
                {savingCorr ? 'Saving...' : 'Save Audited Correction'}
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search supplier, GSTIN, invoice number, item..."
            className="w-full pl-9 pr-3 py-2 border border-zinc-300 rounded-lg text-xs"
          />
        </div>
        <select
          value={itcFilter}
          onChange={(e) => setItcFilter(e.target.value as 'all' | ItcEligibilityStatus)}
          className="px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
        >
          <option value="all">All ITC Statuses</option>
          <option value="eligible">Eligible ITC</option>
          <option value="needs_review">Needs Review</option>
          <option value="ineligible">Ineligible ITC</option>
        </select>
        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as 'date_desc' | 'amount_desc')}
          className="px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
        >
          <option value="date_desc">Newest Invoice Date</option>
          <option value="amount_desc">Highest Amount</option>
        </select>
      </div>

      <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-600">
              <tr>
                <th className="px-3 py-3 font-semibold">Inv Date / No</th>
                <th className="px-3 py-3 font-semibold">Supplier &amp; GSTIN</th>
                <th className="px-3 py-3 font-semibold">Items Summary</th>
                <th className="px-3 py-3 font-semibold text-right">Taxable</th>
                <th className="px-3 py-3 font-semibold text-right">GST (C/S/I)</th>
                <th className="px-3 py-3 font-semibold text-right">Total</th>
                <th className="px-3 py-3 font-semibold">Payment &amp; ITC</th>
                <th className="px-3 py-3 font-semibold text-right">Original / Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-zinc-500">
                    No approved purchase entries in {periodStart} to {periodEnd}. Approve uploaded bills in Purchase Bills first.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.registerId} className="hover:bg-zinc-50/70">
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <p className="font-mono font-semibold text-zinc-900">{r.invoiceNumber}</p>
                      <p className="text-[11px] text-zinc-500">{r.invoiceDate}</p>
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-semibold text-zinc-900">{r.supplierName}</p>
                      <p className="font-mono text-[11px] text-zinc-500">{r.supplierGstin || 'No GSTIN'}</p>
                    </td>
                    <td className="px-3 py-2.5 max-w-[220px]">
                      <p className="truncate text-zinc-700" title={r.itemsSummary}>
                        {r.itemsSummary}
                      </p>
                      <p className="text-[10px] text-zinc-500">
                        {r.items.length} item(s) · {r.verificationStatus}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono">{formatInr(r.taxableAmount)}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-[11px]">
                      <p>{formatInr(r.totalGst)}</p>
                      <p className="text-zinc-500">
                        {r.igstAmount > 0 ? `IGST ${r.igstAmount}` : `C:${r.cgstAmount} S:${r.sgstAmount}`}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-bold text-zinc-900">
                      {formatInr(r.totalAmount)}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="space-y-1">
                        <span className="inline-block px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-800 text-[10px] font-bold uppercase">
                          {r.paymentStatus}
                        </span>{' '}
                        <span
                          className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                            r.itcStatus === 'eligible'
                              ? 'bg-emerald-100 text-emerald-900'
                              : r.itcStatus === 'needs_review'
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-red-100 text-red-900'
                          }`}
                        >
                          ITC: {r.itcStatus}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onPreviewDocument(r.documentId, r.fileName)}
                          className="p-1.5 border border-zinc-200 rounded hover:bg-zinc-100"
                          title="View Original Invoice"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDownloadDocument(r.documentId, r.fileName)}
                          className="p-1.5 border border-zinc-200 rounded hover:bg-zinc-100"
                          title="Download Invoice"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        {!isReadOnly && (
                          <button
                            type="button"
                            onClick={() => {
                              setCorrecting(r);
                              setCorrPaymentStatus(r.paymentStatus);
                              setCorrAmountPaid(r.amountPaid);
                              setCorrItcStatus(r.itcStatus);
                              setCorrCaVerified(r.itcVerifiedByCa);
                              setCorrReason('');
                            }}
                            className="p-1.5 border border-zinc-200 rounded hover:bg-zinc-100"
                            title="Audited Correction"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Monthly & Supplier Totals Summaries */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-zinc-200 rounded-xl p-4 space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-600">
            Monthly Purchase Totals
          </h3>
          <div className="divide-y divide-zinc-100 text-xs">
            {monthlyTotals.length === 0 ? (
              <p className="text-zinc-500 py-2">No monthly totals in range.</p>
            ) : (
              monthlyTotals.map((m) => (
                <div key={m.month} className="py-2 flex items-center justify-between">
                  <span className="font-mono font-semibold text-zinc-900">
                    {m.month} ({m.count} bills)
                  </span>
                  <span className="font-mono text-zinc-700">
                    Taxable {formatInr(m.taxable)} · GST {formatInr(m.gst)} ·{' '}
                    <strong className="text-zinc-900">{formatInr(m.total)}</strong>
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-white border border-zinc-200 rounded-xl p-4 space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-600">
            Supplier-Wise Purchase Totals
          </h3>
          <div className="divide-y divide-zinc-100 text-xs max-h-56 overflow-y-auto">
            {supplierTotals.length === 0 ? (
              <p className="text-zinc-500 py-2">No supplier totals in range.</p>
            ) : (
              supplierTotals.map((s) => (
                <div key={s.supplier} className="py-2 flex items-center justify-between gap-2">
                  <span className="font-semibold text-zinc-900 truncate">
                    {s.supplier} ({s.count})
                  </span>
                  <span className="font-mono text-zinc-700 shrink-0">
                    <strong className="text-zinc-900">{formatInr(s.total)}</strong>
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
