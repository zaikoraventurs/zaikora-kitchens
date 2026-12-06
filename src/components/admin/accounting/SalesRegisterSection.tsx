import React, { useMemo, useState } from 'react';
import { Download, FileSpreadsheet, FileText, RefreshCw, Search } from 'lucide-react';
import { syncHistoricalSales, type HeadersProvider } from '../../../lib/accountingApi';
import { formatInr, isDateInRange, round2 } from '../../../lib/accountingEngine';
import {
  exportCsvRows,
  generateSalesRegisterPdf,
  triggerBlobDownload,
} from '../../../lib/accountingExport';
import type { AccountingSettingsRecord, SalesRegisterEntry } from '../../../types';

interface SalesRegisterSectionProps {
  salesRegister: SalesRegisterEntry[];
  settings: AccountingSettingsRecord;
  periodStart: string;
  periodEnd: string;
  isReadOnly: boolean;
  getHeaders: HeadersProvider;
  onRefresh: () => Promise<void>;
  onNotice: (msg: string) => void;
  onError?: (msg: string) => void;
}

export function SalesRegisterSection({
  salesRegister,
  settings,
  periodStart,
  periodEnd,
  isReadOnly,
  getHeaders,
  onRefresh,
  onNotice,
  onError,
}: SalesRegisterSectionProps) {
  const reportError = onError ?? onNotice;
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'sale' | 'credit_note'>('all');
  const [syncing, setSyncing] = useState(false);

  const periodRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return salesRegister.filter((s) => {
      if (!isDateInRange(s.orderDate, periodStart, periodEnd)) return false;
      if (typeFilter === 'sale' && s.recordType !== 'sale') return false;
      if (typeFilter === 'credit_note' && s.recordType === 'sale') return false;
      if (!q) return true;
      return (
        s.orderId.toLowerCase().includes(q) ||
        s.invoiceNumber.toLowerCase().includes(q) ||
        s.customerSummary.toLowerCase().includes(q) ||
        (s.razorpayPaymentId || '').toLowerCase().includes(q)
      );
    });
  }, [salesRegister, periodStart, periodEnd, typeFilter, search]);

  const totals = useMemo(() => {
    return periodRows.reduce(
      (acc, r) => ({
        taxable: round2(acc.taxable + r.taxableValue),
        cgst: round2(acc.cgst + r.cgstAmount),
        sgst: round2(acc.sgst + r.sgstAmount),
        igst: round2(acc.igst + r.igstAmount),
        gross: round2(acc.gross + r.grossAmount),
        refunds: round2(acc.refunds + (r.recordType !== 'sale' ? Math.abs(r.refundAmount || r.grossAmount) : 0)),
      }),
      { taxable: 0, cgst: 0, sgst: 0, igst: 0, gross: 0, refunds: 0 }
    );
  }, [periodRows]);

  const handleSyncHistorical = async () => {
    setSyncing(true);
    try {
      const res = await syncHistoricalSales(getHeaders);
      await onRefresh();
      onNotice(
        `Historical sync finished: ${res.newlySynced} verified sale(s) added, ${res.creditNotesCreated} refund credit note(s) created.`
      );
    } catch (err) {
      reportError(err instanceof Error ? err.message : 'Unable to sync historical orders.');
    } finally {
      setSyncing(false);
    }
  };

  const handleExportPdf = async () => {
    try {
      const res = await generateSalesRegisterPdf({
        periodStart,
        periodEnd,
        settings,
        sales: periodRows,
      });
      triggerBlobDownload(res.blob, res.fileName);
    } catch (err) {
      reportError(err instanceof Error ? err.message : 'Unable to export Sales Register PDF.');
    }
  };

  const handleExportCsv = () => {
    exportCsvRows(
      [
        'Order Date',
        'Record Type',
        'Invoice / CN No',
        'Order ID',
        'Customer',
        'Fulfillment',
        'Taxable Value',
        'GST Rate %',
        'CGST',
        'SGST',
        'IGST',
        'Gross Amount',
        'Order Status',
        'Payment Status',
        'Razorpay Txn',
      ],
      periodRows.map((r) => [
        r.orderDate,
        r.recordType,
        r.invoiceNumber,
        r.orderId,
        r.customerSummary,
        r.fulfillmentType,
        r.taxableValue,
        r.gstRate,
        r.cgstAmount,
        r.sgstAmount,
        r.igstAmount,
        r.grossAmount,
        r.orderStatus,
        r.paymentStatus,
        r.razorpayPaymentId || '',
      ]),
      `ZAIKORA_Sales_Register_${periodStart}_to_${periodEnd}.csv`
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-zinc-900">Automatic Sales Register &amp; Credit Notes</h2>
          <p className="text-xs text-zinc-500">
            Synced automatically on Razorpay verification. Pending &amp; failed orders are excluded; refunds generate separate Credit Note reversals.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!isReadOnly && (
            <button
              type="button"
              disabled={syncing}
              onClick={handleSyncHistorical}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#0A0A0B] text-white text-xs font-semibold rounded-lg hover:bg-zinc-800 disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? 'Syncing Orders...' : 'Backfill Verified Orders'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-zinc-300 bg-white text-zinc-800 text-xs font-semibold rounded-lg hover:bg-zinc-50"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Export PDF</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-zinc-300 bg-white text-zinc-800 text-xs font-semibold rounded-lg hover:bg-zinc-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="bg-white border border-zinc-200 rounded-xl p-3">
          <p className="text-[11px] text-zinc-500">Entries</p>
          <p className="text-base font-bold font-mono">{periodRows.length}</p>
        </div>
        <div className="bg-white border border-zinc-200 rounded-xl p-3">
          <p className="text-[11px] text-zinc-500">Net Taxable Sales</p>
          <p className="text-base font-bold font-mono">{formatInr(totals.taxable)}</p>
        </div>
        <div className="bg-white border border-zinc-200 rounded-xl p-3">
          <p className="text-[11px] text-zinc-500">Output CGST + SGST</p>
          <p className="text-base font-bold font-mono">{formatInr(totals.cgst + totals.sgst)}</p>
        </div>
        <div className="bg-white border border-zinc-200 rounded-xl p-3">
          <p className="text-[11px] text-zinc-500">Refund Reversals</p>
          <p className="text-base font-bold font-mono text-red-700">{formatInr(totals.refunds)}</p>
        </div>
        <div className="bg-white border border-zinc-200 rounded-xl p-3">
          <p className="text-[11px] text-zinc-500">Net Gross Value</p>
          <p className="text-base font-bold font-mono text-emerald-800">{formatInr(totals.gross)}</p>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search order ID, invoice no, Razorpay txn ID, customer..."
            className="w-full pl-9 pr-3 py-2 border border-zinc-300 rounded-lg text-xs"
          />
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as 'all' | 'sale' | 'credit_note')}
          className="px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
        >
          <option value="all">All Entries (Sales &amp; Credit Notes)</option>
          <option value="sale">Sales Invoices Only</option>
          <option value="credit_note">Refund Credit Notes Only</option>
        </select>
      </div>

      <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-600">
              <tr>
                <th className="px-3 py-3 font-semibold">Date</th>
                <th className="px-3 py-3 font-semibold">Invoice / CN</th>
                <th className="px-3 py-3 font-semibold">Type</th>
                <th className="px-3 py-3 font-semibold">Order / Customer</th>
                <th className="px-3 py-3 font-semibold text-right">Taxable</th>
                <th className="px-3 py-3 font-semibold text-right">CGST</th>
                <th className="px-3 py-3 font-semibold text-right">SGST</th>
                <th className="px-3 py-3 font-semibold text-right">Gross</th>
                <th className="px-3 py-3 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {periodRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-zinc-500">
                    No verified sales or credit notes in {periodStart} to {periodEnd}. Use "Backfill Verified Orders" to sync past paid orders.
                  </td>
                </tr>
              ) : (
                periodRows.map((row) => (
                  <tr
                    key={row.salesId}
                    className={row.recordType !== 'sale' ? 'bg-red-50/40' : 'hover:bg-zinc-50/60'}
                  >
                    <td className="px-3 py-2.5 font-mono whitespace-nowrap">{row.orderDate}</td>
                    <td className="px-3 py-2.5 font-mono font-semibold text-zinc-900">{row.invoiceNumber}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          row.recordType !== 'sale'
                            ? 'bg-red-100 text-red-900'
                            : 'bg-emerald-100 text-emerald-900'
                        }`}
                      >
                        {row.recordType === 'credit_note' ? 'Credit Note' : 'Sale'}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-mono text-zinc-800">{row.orderId}</p>
                      <p className="text-[11px] text-zinc-500">
                        {row.customerSummary} · {row.fulfillmentType}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono">{formatInr(row.taxableValue)}</td>
                    <td className="px-3 py-2.5 text-right font-mono">{formatInr(row.cgstAmount)}</td>
                    <td className="px-3 py-2.5 text-right font-mono">{formatInr(row.sgstAmount)}</td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold text-zinc-900">
                      {formatInr(row.grossAmount)}
                    </td>
                    <td className="px-3 py-2.5 text-[11px]">
                      <p className="font-semibold text-zinc-800">{row.orderStatus}</p>
                      <p className="text-zinc-500 uppercase">{row.paymentStatus}</p>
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
