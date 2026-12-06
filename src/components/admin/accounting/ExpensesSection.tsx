import React, { useMemo, useState } from 'react';
import {
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  Plus,
  Search,
  Upload,
  X,
} from 'lucide-react';
import {
  fileToBase64,
  saveExpenseRecord,
  uploadVaultDocument,
  type HeadersProvider,
} from '../../../lib/accountingApi';
import {
  determineSupplyType,
  formatInr,
  getGstinStateCode,
  isDateInRange,
  normalizeGstin,
  round2,
  toIstDateStr,
} from '../../../lib/accountingEngine';
import {
  exportCsvRows,
  generateExpenseRegisterPdf,
  triggerBlobDownload,
} from '../../../lib/accountingExport';
import type { AccountingSettingsRecord, ExpenseRecord } from '../../../types';

interface ExpensesSectionProps {
  expenses: ExpenseRecord[];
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

export function ExpensesSection({
  expenses,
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
}: ExpensesSectionProps) {
  const reportError = onError ?? onNotice;
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [editing, setEditing] = useState<Partial<ExpenseRecord> | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [error, setError] = useState('');

  const recomputeExpenseTaxes = (draft: Partial<ExpenseRecord>): Partial<ExpenseRecord> => {
    const amountBeforeGst = round2(draft.amountBeforeGst);
    const gstApplicable = Boolean(draft.gstApplicable) && round2(draft.gstRate) > 0;
    const gstRate = gstApplicable ? round2(draft.gstRate) : 0;
    const gstClassification = gstApplicable ? (draft.gstClassification || 'taxable') : 'non_gst';
    const vendorStateCode = getGstinStateCode(draft.vendorGstin) || settings.stateCode || '29';
    const supplyType = determineSupplyType(settings.stateCode || '29', vendorStateCode, gstClassification);
    let cgstAmount = 0;
    let sgstAmount = 0;
    let igstAmount = 0;
    if (gstApplicable && gstRate > 0) {
      const expectedTax = round2((amountBeforeGst * gstRate) / 100);
      if (supplyType === 'inter_state') {
        igstAmount = expectedTax;
      } else {
        cgstAmount = round2(expectedTax / 2);
        sgstAmount = round2(expectedTax - cgstAmount);
      }
    }
    const totalAmount = round2(amountBeforeGst + cgstAmount + sgstAmount + igstAmount);
    return {
      ...draft,
      amountBeforeGst,
      gstApplicable,
      gstRate,
      gstClassification,
      cgstAmount,
      sgstAmount,
      igstAmount,
      totalAmount,
    };
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return expenses.filter((e) => {
      if (!isDateInRange(e.date, periodStart, periodEnd)) return false;
      if (catFilter !== 'all' && e.categoryId !== catFilter) return false;
      if (!q) return true;
      return (
        e.vendorName.toLowerCase().includes(q) ||
        e.categoryName.toLowerCase().includes(q) ||
        (e.description || '').toLowerCase().includes(q) ||
        (e.vendorGstin || '').toLowerCase().includes(q)
      );
    });
  }, [expenses, periodStart, periodEnd, catFilter, search]);

  const totals = useMemo(() => {
    return filtered.reduce(
      (acc, e) => ({
        exGst: round2(acc.exGst + e.amountBeforeGst),
        gst: round2(acc.gst + e.cgstAmount + e.sgstAmount + e.igstAmount),
        total: round2(acc.total + e.totalAmount),
        itc: round2(acc.itc + (e.itcEligible ? e.cgstAmount + e.sgstAmount + e.igstAmount : 0)),
      }),
      { exGst: 0, gst: 0, total: 0, itc: 0 }
    );
  }, [filtered]);

  const handleUploadReceipt = async (file: File) => {
    setUploadingReceipt(true);
    setError('');
    try {
      const base64Data = await fileToBase64(file);
      const uploaded = await uploadVaultDocument(getHeaders, {
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        base64Data,
        category: 'expense_receipt',
      });
      setEditing((prev) =>
        prev
          ? {
              ...prev,
              documentId: uploaded.document.docId,
              documentFileName: uploaded.document.fileName,
            }
          : prev
      );
      onNotice(`Receipt "${file.name}" attached securely.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Receipt upload failed.');
    } finally {
      setUploadingReceipt(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setError('');
    setSaving(true);
    try {
      await saveExpenseRecord(getHeaders, editing);
      setEditing(null);
      await onRefresh();
      onNotice('Expense saved to ledger.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save expense.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-zinc-900">Expense Management</h2>
          <p className="text-xs text-zinc-500">
            Track Rent, Gas &amp; Fuel, Electricity, Packaging, Salaries, Delivery, Repairs, Razorpay Fees &amp; custom expenses with receipt evidence.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!isReadOnly && (
            <button
              type="button"
              onClick={() => {
                const firstCat = settings.expenseCategories[0];
                setEditing({
                  date: toIstDateStr(),
                  categoryId: firstCat?.id || 'gas_fuel',
                  categoryName: firstCat?.name || 'Gas & Fuel',
                  vendorName: '',
                  vendorGstin: '',
                  description: '',
                  paymentMethod: 'UPI',
                  paymentStatus: 'paid',
                  amountBeforeGst: 0,
                  gstApplicable: (firstCat?.defaultGstRate ?? 0) > 0,
                  gstClassification: (firstCat?.defaultGstRate ?? 0) > 0 ? 'taxable' : 'non_gst',
                  gstRate: firstCat?.defaultGstRate ?? 0,
                  cgstAmount: 0,
                  sgstAmount: 0,
                  igstAmount: 0,
                  itcEligible: Boolean(firstCat?.itcEligibleDefault),
                });
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0A0A0B] text-white text-xs font-semibold rounded-lg hover:bg-zinc-800"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Record Expense</span>
            </button>
          )}
          <button
            type="button"
            onClick={async () => {
              try {
                const res = await generateExpenseRegisterPdf({
                  periodStart,
                  periodEnd,
                  settings,
                  expenses: filtered,
                });
                triggerBlobDownload(res.blob, res.fileName);
              } catch (err) {
                reportError(err instanceof Error ? err.message : 'Unable to export expense PDF.');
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
                ['Date', 'Category', 'Vendor', 'Vendor GSTIN', 'Description', 'Ex-GST', 'GST', 'Total', 'ITC Eligible', 'Payment'],
                filtered.map((x) => [
                  x.date,
                  x.categoryName,
                  x.vendorName,
                  x.vendorGstin || '',
                  x.description,
                  x.amountBeforeGst,
                  round2(x.cgstAmount + x.sgstAmount + x.igstAmount),
                  x.totalAmount,
                  x.itcEligible ? 'Yes' : 'No',
                  x.paymentStatus,
                ]),
                `ZAIKORA_Expenses_${periodStart}_to_${periodEnd}.csv`
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-zinc-300 bg-white text-zinc-800 text-xs font-semibold rounded-lg hover:bg-zinc-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white border border-zinc-200 rounded-xl p-3">
          <p className="text-[11px] text-zinc-500">Entries</p>
          <p className="text-base font-bold font-mono">{filtered.length}</p>
        </div>
        <div className="bg-white border border-zinc-200 rounded-xl p-3">
          <p className="text-[11px] text-zinc-500">Expense (Ex-GST)</p>
          <p className="text-base font-bold font-mono">{formatInr(totals.exGst)}</p>
        </div>
        <div className="bg-white border border-zinc-200 rounded-xl p-3">
          <p className="text-[11px] text-zinc-500">Expense GST (ITC: {formatInr(totals.itc)})</p>
          <p className="text-base font-bold font-mono">{formatInr(totals.gst)}</p>
        </div>
        <div className="bg-white border border-zinc-200 rounded-xl p-3">
          <p className="text-[11px] text-zinc-500">Total Paid / Accrued</p>
          <p className="text-base font-bold font-mono text-zinc-900">{formatInr(totals.total)}</p>
        </div>
      </div>

      {editing && (
        <form onSubmit={handleSave} className="bg-zinc-50 border border-zinc-300 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-zinc-900">
              {editing.expenseId ? 'Edit Expense' : 'Record New Expense'}
            </h3>
            <button type="button" onClick={() => setEditing(null)} className="text-zinc-500">
              <X className="w-4 h-4" />
            </button>
          </div>
          {error && <p className="text-xs text-red-700 font-medium">{error}</p>}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Expense Date *</label>
              <input
                type="date"
                required
                value={editing.date || toIstDateStr()}
                onChange={(e) => setEditing({ ...editing, date: e.target.value })}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Category *</label>
              <select
                value={editing.categoryId || ''}
                onChange={(e) => {
                  const cat = settings.expenseCategories.find((c) => c.id === e.target.value);
                  const nextRate = cat?.defaultGstRate ?? editing.gstRate ?? 0;
                  setEditing(
                    recomputeExpenseTaxes({
                      ...editing,
                      categoryId: e.target.value,
                      categoryName: cat?.name || e.target.value,
                      gstRate: nextRate,
                      gstApplicable: nextRate > 0,
                      itcEligible: Boolean(cat?.itcEligibleDefault),
                    })
                  );
                }}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
              >
                {settings.expenseCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Vendor / Payee Name *</label>
              <input
                type="text"
                required
                value={editing.vendorName || ''}
                onChange={(e) => setEditing({ ...editing, vendorName: e.target.value })}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Vendor GSTIN (Required for ITC)</label>
              <input
                type="text"
                maxLength={15}
                value={editing.vendorGstin || ''}
                onChange={(e) =>
                  setEditing(
                    recomputeExpenseTaxes({
                      ...editing,
                      vendorGstin: normalizeGstin(e.target.value),
                    })
                  )
                }
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white font-mono uppercase"
              />
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Amount Before GST (INR) *</label>
              <input
                type="number"
                min={0}
                step="0.01"
                required
                value={editing.amountBeforeGst ?? 0}
                onChange={(e) =>
                  setEditing(
                    recomputeExpenseTaxes({
                      ...editing,
                      amountBeforeGst: Number(e.target.value) || 0,
                    })
                  )
                }
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">GST % &amp; Eligibility</label>
              <div className="flex items-center gap-2">
                <select
                  value={editing.gstApplicable ? editing.gstRate || 0 : 0}
                  onChange={(e) => {
                    const rate = Number(e.target.value);
                    setEditing(
                      recomputeExpenseTaxes({
                        ...editing,
                        gstApplicable: rate > 0,
                        gstRate: rate,
                        gstClassification: rate > 0 ? 'taxable' : 'non_gst',
                      })
                    );
                  }}
                  className="flex-1 px-2.5 py-2 border border-zinc-300 rounded-lg bg-white"
                >
                  <option value={0}>No GST (0%)</option>
                  {settings.gstRates
                    .filter((r) => r.rate > 0)
                    .map((r) => (
                      <option key={r.id} value={r.rate}>
                        {r.rate}% GST
                      </option>
                    ))}
                </select>
                <label className="inline-flex items-center gap-1.5 font-medium text-zinc-700">
                  <input
                    type="checkbox"
                    checked={Boolean(editing.itcEligible)}
                    onChange={(e) => setEditing({ ...editing, itcEligible: e.target.checked })}
                  />
                  <span>ITC Eligible</span>
                </label>
              </div>
              <p className="text-[11px] text-zinc-500 mt-1 font-mono">
                GST: {formatInr(round2((editing.cgstAmount || 0) + (editing.sgstAmount || 0) + (editing.igstAmount || 0)))} · Total:{' '}
                <strong className="text-zinc-900">
                  {formatInr(
                    round2(
                      (editing.amountBeforeGst || 0) +
                        (editing.cgstAmount || 0) +
                        (editing.sgstAmount || 0) +
                        (editing.igstAmount || 0)
                    )
                  )}
                </strong>
              </p>
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Payment Method &amp; Status</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={editing.paymentMethod || 'UPI'}
                  onChange={(e) => setEditing({ ...editing, paymentMethod: e.target.value })}
                  className="flex-1 px-2.5 py-2 border border-zinc-300 rounded-lg bg-white"
                />
                <select
                  value={editing.paymentStatus || 'paid'}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      paymentStatus: e.target.value as ExpenseRecord['paymentStatus'],
                    })
                  }
                  className="px-2.5 py-2 border border-zinc-300 rounded-lg bg-white"
                >
                  <option value="paid">Paid</option>
                  <option value="unpaid">Unpaid</option>
                  <option value="partial">Partial</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Description / Notes</label>
              <input
                type="text"
                value={editing.description || ''}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Receipt / Invoice File (PDF/JPG/PNG/WEBP)</label>
              <label className="inline-flex items-center gap-1.5 px-3 py-2 border border-zinc-300 rounded-lg bg-white cursor-pointer hover:bg-zinc-100">
                <Upload className="w-3.5 h-3.5" />
                <span>
                  {uploadingReceipt
                    ? 'Uploading...'
                    : editing.documentFileName
                      ? editing.documentFileName
                      : 'Attach Receipt'}
                </span>
                <input
                  type="file"
                  accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) handleUploadReceipt(f);
                  }}
                />
              </label>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="px-4 py-2 border border-zinc-300 bg-white rounded-lg text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || uploadingReceipt}
              className="px-4 py-2 bg-[#E88D14] text-black rounded-lg text-xs font-bold hover:bg-[#f39c25] disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Expense'}
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search vendor, GSTIN, category, description..."
            className="w-full pl-9 pr-3 py-2 border border-zinc-300 rounded-lg text-xs"
          />
        </div>
        <select
          value={catFilter}
          onChange={(e) => setCatFilter(e.target.value)}
          className="px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
        >
          <option value="all">All Categories</option>
          {settings.expenseCategories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>

      <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-600">
              <tr>
                <th className="px-3 py-3 font-semibold">Date</th>
                <th className="px-3 py-3 font-semibold">Category</th>
                <th className="px-3 py-3 font-semibold">Vendor &amp; Description</th>
                <th className="px-3 py-3 font-semibold text-right">Ex-GST</th>
                <th className="px-3 py-3 font-semibold text-right">GST</th>
                <th className="px-3 py-3 font-semibold text-right">Total</th>
                <th className="px-3 py-3 font-semibold">ITC / Receipt</th>
                {!isReadOnly && <th className="px-3 py-3 font-semibold text-right">Edit</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={isReadOnly ? 7 : 8} className="px-4 py-8 text-center text-zinc-500">
                    No expenses recorded in {periodStart} to {periodEnd}.
                  </td>
                </tr>
              ) : (
                filtered.map((exp) => (
                  <tr key={exp.expenseId} className="hover:bg-zinc-50/70">
                    <td className="px-3 py-2.5 font-mono whitespace-nowrap">{exp.date}</td>
                    <td className="px-3 py-2.5 font-semibold text-zinc-900">{exp.categoryName}</td>
                    <td className="px-3 py-2.5">
                      <p className="font-medium text-zinc-900">{exp.vendorName}</p>
                      <p className="text-[11px] text-zinc-500">
                        {exp.vendorGstin ? `${exp.vendorGstin} · ` : ''}
                        {exp.description || exp.paymentMethod}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono">{formatInr(exp.amountBeforeGst)}</td>
                    <td className="px-3 py-2.5 text-right font-mono">
                      {formatInr(round2(exp.cgstAmount + exp.sgstAmount + exp.igstAmount))}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold text-zinc-900">
                      {formatInr(exp.totalAmount)}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            exp.itcEligible
                              ? 'bg-emerald-100 text-emerald-900'
                              : 'bg-zinc-100 text-zinc-600'
                          }`}
                        >
                          {exp.itcEligible ? 'ITC' : 'No ITC'}
                        </span>
                        {exp.documentId && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                onPreviewDocument(
                                  exp.documentId!,
                                  exp.documentFileName || 'expense_receipt.pdf'
                                )
                              }
                              className="p-1 border border-zinc-200 rounded hover:bg-zinc-100"
                              title="View receipt"
                            >
                              <Eye className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onDownloadDocument(
                                  exp.documentId!,
                                  exp.documentFileName || 'expense_receipt.pdf'
                                )
                              }
                              className="p-1 border border-zinc-200 rounded hover:bg-zinc-100"
                              title="Download receipt"
                            >
                              <Download className="w-3 h-3" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                    {!isReadOnly && (
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => setEditing({ ...exp })}
                          className="inline-flex items-center gap-1 px-2 py-1 border border-zinc-300 rounded text-[11px] font-semibold hover:bg-zinc-100"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>Edit</span>
                        </button>
                      </td>
                    )}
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
