import React, { useMemo, useState } from 'react';
import { Building2, Edit3, Plus, Search, X } from 'lucide-react';
import { saveSupplierRecord, type HeadersProvider } from '../../../lib/accountingApi';
import {
  INDIAN_STATE_CODES,
  formatInr,
  getGstinStateCode,
  isValidGstin,
  normalizeGstin,
  round2,
} from '../../../lib/accountingEngine';
import type { PurchaseRegisterEntry, SupplierRecord } from '../../../types';

interface SuppliersSectionProps {
  suppliers: SupplierRecord[];
  purchaseRegister: PurchaseRegisterEntry[];
  isReadOnly: boolean;
  getHeaders: HeadersProvider;
  onRefresh: () => Promise<void>;
  onNotice: (msg: string) => void;
  onError?: (msg: string) => void;
}

export function SuppliersSection({
  suppliers,
  purchaseRegister,
  isReadOnly,
  getHeaders,
  onRefresh,
  onNotice,
  onError,
}: SuppliersSectionProps) {
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Partial<SupplierRecord> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const totalsBySupplier = useMemo(() => {
    const map = new Map<string, { count: number; total: number; paid: number; outstanding: number }>();
    for (const p of purchaseRegister) {
      const key = p.supplierId || p.supplierName.toLowerCase();
      const prev = map.get(key) || { count: 0, total: 0, paid: 0, outstanding: 0 };
      prev.count += 1;
      prev.total = round2(prev.total + p.totalAmount);
      prev.paid = round2(prev.paid + p.amountPaid);
      prev.outstanding = round2(prev.outstanding + p.outstandingAmount);
      map.set(key, prev);
    }
    return map;
  }, [purchaseRegister]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return suppliers;
    return suppliers.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.gstin || '').toLowerCase().includes(q) ||
        (s.category || '').toLowerCase().includes(q) ||
        (s.stateName || '').toLowerCase().includes(q)
    );
  }, [suppliers, search]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !editing.name?.trim()) return;
    setError('');
    setSaving(true);
    try {
      await saveSupplierRecord(getHeaders, editing);
      setEditing(null);
      await onRefresh();
      onNotice(`Supplier "${editing.name}" saved.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save supplier.';
      setError(msg);
      onError?.(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-zinc-900">Suppliers Directory</h2>
          <p className="text-xs text-zinc-500">
            Vendor GSTIN validation, state code tracking, and cumulative Purchase Register totals.
          </p>
        </div>
        {!isReadOnly && (
          <button
            type="button"
            onClick={() =>
              setEditing({
                name: '',
                gstin: '',
                address: '',
                stateName: 'Karnataka',
                stateCode: '29',
                contactPhone: '',
                contactEmail: '',
                category: 'Raw Ingredients',
                active: true,
              })
            }
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0A0A0B] text-white text-xs font-semibold rounded-lg hover:bg-zinc-800"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Supplier</span>
          </button>
        )}
      </div>

      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-2.5" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search supplier name, GSTIN, state, category..."
          className="w-full pl-9 pr-3 py-2 border border-zinc-300 rounded-lg text-xs"
        />
      </div>

      {editing && (
        <form onSubmit={handleSave} className="bg-zinc-50 border border-zinc-300 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-zinc-900">
              {editing.id ? 'Edit Supplier' : 'New Supplier'}
            </h3>
            <button type="button" onClick={() => setEditing(null)} className="text-zinc-500 hover:text-zinc-900">
              <X className="w-4 h-4" />
            </button>
          </div>
          {error && <p className="text-xs text-red-700 font-medium">{error}</p>}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Supplier Name *</label>
              <input
                type="text"
                required
                value={editing.name || ''}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Supplier GSTIN</label>
              <input
                type="text"
                maxLength={15}
                value={editing.gstin || ''}
                onChange={(e) => {
                  const g = normalizeGstin(e.target.value);
                  const sc = getGstinStateCode(g);
                  const matched = sc ? INDIAN_STATE_CODES.find((st) => st.code === sc) : undefined;
                  setEditing({
                    ...editing,
                    gstin: g,
                    ...(matched ? { stateCode: matched.code, stateName: matched.name } : {}),
                  });
                }}
                placeholder="15-char GSTIN"
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white font-mono uppercase"
              />
              {editing.gstin && !isValidGstin(editing.gstin) && (
                <p className="text-[11px] text-amber-700 mt-0.5">Verify 15-character GSTIN format.</p>
              )}
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">State &amp; Code</label>
              <select
                value={editing.stateCode || '29'}
                onChange={(e) => {
                  const st = INDIAN_STATE_CODES.find((x) => x.code === e.target.value);
                  setEditing({
                    ...editing,
                    stateCode: e.target.value,
                    stateName: st?.name || editing.stateName || 'Karnataka',
                  });
                }}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
              >
                {INDIAN_STATE_CODES.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.code} - {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Category</label>
              <input
                type="text"
                value={editing.category || ''}
                onChange={(e) => setEditing({ ...editing, category: e.target.value })}
                placeholder="Raw Ingredients, Packaging, Dairy..."
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Contact Phone</label>
              <input
                type="text"
                value={editing.contactPhone || ''}
                onChange={(e) => setEditing({ ...editing, contactPhone: e.target.value })}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Contact Email</label>
              <input
                type="email"
                value={editing.contactEmail || ''}
                onChange={(e) => setEditing({ ...editing, contactEmail: e.target.value })}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block font-semibold text-zinc-700 mb-1">Address</label>
              <input
                type="text"
                value={editing.address || ''}
                onChange={(e) => setEditing({ ...editing, address: e.target.value })}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
              />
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
              disabled={saving}
              className="px-4 py-2 bg-[#E88D14] text-black rounded-lg text-xs font-bold hover:bg-[#f39c25] disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Supplier'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-600">
              <tr>
                <th className="px-4 py-3 font-semibold">Supplier</th>
                <th className="px-4 py-3 font-semibold">GSTIN &amp; State</th>
                <th className="px-4 py-3 font-semibold">Contact</th>
                <th className="px-4 py-3 font-semibold text-right">Bills</th>
                <th className="px-4 py-3 font-semibold text-right">Purchases</th>
                <th className="px-4 py-3 font-semibold text-right">Outstanding</th>
                {!isReadOnly && <th className="px-4 py-3 font-semibold text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={isReadOnly ? 6 : 7} className="px-4 py-8 text-center text-zinc-500">
                    No suppliers found. Suppliers are automatically added when you approve Purchase Bills or via Add Supplier.
                  </td>
                </tr>
              ) : (
                filtered.map((s) => {
                  const rollup = totalsBySupplier.get(s.id) ||
                    totalsBySupplier.get(s.name.toLowerCase()) || {
                      count: 0,
                      total: 0,
                      paid: 0,
                      outstanding: 0,
                    };
                  return (
                    <tr key={s.id} className="hover:bg-zinc-50/70">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <Building2 className="w-4 h-4 text-zinc-400 shrink-0" />
                          <div>
                            <p className="font-semibold text-zinc-900">{s.name}</p>
                            <p className="text-[11px] text-zinc-500">{s.category || 'General'}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-mono text-zinc-900">{s.gstin || 'No GSTIN'}</p>
                        <p className="text-[11px] text-zinc-500">
                          {s.stateName} ({s.stateCode || '29'})
                        </p>
                      </td>
                      <td className="px-4 py-3 text-zinc-600">
                        <p>{s.contactPhone || '—'}</p>
                        <p className="text-[11px] text-zinc-500">{s.contactEmail || ''}</p>
                      </td>
                      <td className="px-4 py-3 text-right font-mono">{rollup.count}</td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-zinc-900">
                        {formatInr(rollup.total)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-amber-800">
                        {formatInr(rollup.outstanding)}
                      </td>
                      {!isReadOnly && (
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => setEditing({ ...s })}
                            className="inline-flex items-center gap-1 px-2.5 py-1 border border-zinc-300 rounded-md text-[11px] font-semibold hover:bg-zinc-100"
                          >
                            <Edit3 className="w-3 h-3" />
                            <span>Edit</span>
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
