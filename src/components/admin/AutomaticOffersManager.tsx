import React, { useEffect, useMemo, useState } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  CheckCircle2,
  Gift,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { DEFAULT_AUTOMATIC_OFFER } from '../../data/catalog';
import { db } from '../../lib/firebase';
import { formatRupees, isOfferActiveInIST } from '../../lib/pricing';
import type { AutomaticOfferConfig, AutomaticOfferTier, OrderRecord } from '../../types';

interface AutomaticOffersManagerProps {
  currentOffer: AutomaticOfferConfig;
  allOrders: OrderRecord[];
  actorUid?: string;
}

export function AutomaticOffersManager({
  currentOffer,
  allOrders,
  actorUid,
}: AutomaticOffersManagerProps) {
  const [form, setForm] = useState<AutomaticOfferConfig>(() => ({
    ...currentOffer,
    tiers: currentOffer.tiers.map((t) => ({ ...t })),
  }));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setForm({
      ...currentOffer,
      tiers: currentOffer.tiers.map((t) => ({ ...t })),
    });
  }, [currentOffer]);

  const stats = useMemo(() => {
    let ordersCount = 0;
    let totalDiscountGiven = 0;
    for (const order of allOrders) {
      if (order.isDeleted || order.adminArchived) continue;
      if (order.paymentStatus === 'failed') continue;
      const discountAmt = Math.max(0, Math.round(Number(order.festiveDiscountAmount || 0)));
      if (discountAmt > 0) {
        ordersCount += 1;
        totalDiscountGiven += discountAmt;
      }
    }
    return { ordersCount, totalDiscountGiven };
  }, [allOrders]);

  const currentlyActive = isOfferActiveInIST(form);

  const handleAddTier = () => {
    const highestMin = form.tiers.reduce((m, t) => Math.max(m, t.minSubtotal), 0);
    const nextMin = highestMin > 0 ? highestMin + 1000 : 1000;
    setForm((prev) => ({
      ...prev,
      tiers: [
        ...prev.tiers,
        {
          id: `tier_${Date.now().toString(36)}`,
          minSubtotal: nextMin,
          discountPercent: 10,
          label: `Unlock 10% OFF`,
        },
      ],
    }));
  };

  const handleUpdateTier = (index: number, patch: Partial<AutomaticOfferTier>) => {
    setForm((prev) => ({
      ...prev,
      tiers: prev.tiers.map((t, i) => (i === index ? { ...t, ...patch } : t)),
    }));
  };

  const handleRemoveTier = (index: number) => {
    setForm((prev) => ({
      ...prev,
      tiers: prev.tiers.filter((_, i) => i !== index),
    }));
  };

  const handleResetDefaults = () => {
    setForm({
      ...DEFAULT_AUTOMATIC_OFFER,
      tiers: DEFAULT_AUTOMATIC_OFFER.tiers.map((t) => ({ ...t })),
    });
    setMessage('Loaded default Festive Savings Offer settings. Click Save to apply.');
    setError(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);

    const name = form.name.trim().slice(0, 80);
    if (!name) {
      setError('Offer name is required.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(form.endDate)) {
      setError('Please enter valid start and end dates (YYYY-MM-DD).');
      return;
    }
    if (form.endDate < form.startDate) {
      setError('End date cannot be earlier than start date.');
      return;
    }
    const cleanTiers = form.tiers
      .map((t, i) => ({
        id: (t.id || `tier_${i}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || `tier_${i}`,
        minSubtotal: Math.round(Number(t.minSubtotal)),
        discountPercent: Math.round(Number(t.discountPercent) * 100) / 100,
        label: (t.label || `Unlock ${Number(t.discountPercent)}% OFF`).trim().slice(0, 60),
      }))
      .filter(
        (t) =>
          Number.isFinite(t.minSubtotal) &&
          t.minSubtotal >= 1 &&
          t.minSubtotal <= 500000 &&
          Number.isFinite(t.discountPercent) &&
          t.discountPercent > 0 &&
          t.discountPercent <= 50
      )
      .sort((a, b) => a.minSubtotal - b.minSubtotal);

    if (cleanTiers.length === 0) {
      setError('Add at least one valid discount tier (min subtotal >= ₹1 and discount 0.1%–50%).');
      return;
    }

    const freeThreshold = Math.max(
      1,
      Math.min(100000, Math.round(Number(form.freeChargesThreshold) || 1000))
    );

    setSaving(true);
    try {
      await setDoc(doc(db, 'automatic_offers', 'festive_savings'), {
        id: 'festive_savings',
        name,
        enabled: Boolean(form.enabled),
        startDate: form.startDate,
        endDate: form.endDate,
        allowCouponStacking: Boolean(form.allowCouponStacking),
        freeChargesEnabled: Boolean(form.freeChargesEnabled),
        freeChargesThreshold: freeThreshold,
        bannerMessage: form.bannerMessage.trim().slice(0, 240),
        unlockedTopMessage: form.unlockedTopMessage.trim().slice(0, 240),
        tiers: cleanTiers,
        updatedAt: serverTimestamp(),
        ...(actorUid ? { updatedBy: actorUid.slice(0, 128) } : {}),
      });
      setMessage('Automatic offer saved permanently to Firebase. Cart, checkout & Razorpay updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save automatic offer.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Live Stats */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-[#EADBC8] bg-white p-4 shadow-sm">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#7A6151]">
            Offer Status
          </p>
          <p
            className={`mt-1.5 inline-flex items-center gap-1.5 text-sm font-bold ${
              currentlyActive ? 'text-emerald-700' : 'text-stone-600'
            }`}
          >
            <CheckCircle2 className="h-4 w-4" />
            {currentlyActive ? 'Active (Live)' : form.enabled ? 'Scheduled / Expired' : 'Disabled'}
          </p>
        </div>
        <div className="rounded-2xl border border-[#EADBC8] bg-white p-4 shadow-sm">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#7A6151]">
            Orders Using Offer
          </p>
          <p className="mt-1 flex items-center gap-2 text-2xl font-bold text-[#2D1A12]">
            <TrendingUp className="h-5 w-5 text-emerald-600" />
            {stats.ordersCount}
          </p>
        </div>
        <div className="rounded-2xl border border-[#EADBC8] bg-white p-4 shadow-sm">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#7A6151]">
            Total Discount Given
          </p>
          <p className="mt-1 text-2xl font-bold text-emerald-700">
            {formatRupees(stats.totalDiscountGiven)}
          </p>
        </div>
      </div>

      {/* Form */}
      <form
        onSubmit={handleSave}
        className="space-y-6 rounded-2xl border border-[#EADBC8] bg-white p-5 sm:p-6 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F1E6D6] pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
              <Gift className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-serif text-xl font-bold text-[#2D1A12]">
                Automatic Offers Management
              </h2>
              <p className="text-xs text-[#7A6151]">
                Configure Festive Savings tiers, validity dates (IST), and free delivery/charges threshold.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleResetDefaults}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#DEC9AF] px-3 py-1.5 text-xs font-semibold text-[#6F4E37] hover:bg-[#FAF4EC]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Defaults
          </button>
        </div>

        {message && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">
            {message}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-700">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="text-xs font-semibold text-[#5C4435]">Offer Name</label>
            <input
              type="text"
              value={form.name}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
              maxLength={80}
              className="mt-1 w-full rounded-xl border border-[#DEC9AF] px-3 py-2 text-sm text-[#2D1A12] outline-none focus:border-[#8B5E3C]"
            />
          </div>
          <div className="flex flex-col justify-end gap-2">
            <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-[#EADBC8] bg-[#FFFBF5] px-3 py-2.5 text-sm font-medium text-[#2D1A12]">
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={(e) => setForm((p) => ({ ...p, enabled: e.target.checked }))}
                className="h-4 w-4 rounded border-[#C8A889] text-emerald-600 focus:ring-emerald-500"
              />
              Enable Automatic Offer Campaign
            </label>
          </div>
          <div>
            <label className="text-xs font-semibold text-[#5C4435]">Start Date (IST 00:00)</label>
            <input
              type="date"
              value={form.startDate}
              onChange={(e) => setForm((p) => ({ ...p, startDate: e.target.value }))}
              className="mt-1 w-full rounded-xl border border-[#DEC9AF] px-3 py-2 text-sm text-[#2D1A12] outline-none focus:border-[#8B5E3C]"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-[#5C4435]">End Date (IST 11:59 PM)</label>
            <input
              type="date"
              value={form.endDate}
              onChange={(e) => setForm((p) => ({ ...p, endDate: e.target.value }))}
              className="mt-1 w-full rounded-xl border border-[#DEC9AF] px-3 py-2 text-sm text-[#2D1A12] outline-none focus:border-[#8B5E3C]"
            />
          </div>
        </div>

        {/* Free Delivery & All Charges Free Settings */}
        <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-emerald-950">
              <input
                type="checkbox"
                checked={form.freeChargesEnabled}
                onChange={(e) => setForm((p) => ({ ...p, freeChargesEnabled: e.target.checked }))}
                className="h-4 w-4 rounded border-emerald-400 text-emerald-600 focus:ring-emerald-500"
              />
              Make Delivery &amp; All Charges FREE Above Order Threshold
            </label>
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-emerald-900">Threshold (₹):</span>
              <input
                type="number"
                min={1}
                max={100000}
                value={form.freeChargesThreshold}
                onChange={(e) =>
                  setForm((p) => ({ ...p, freeChargesThreshold: Number(e.target.value) }))
                }
                className="w-28 rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-sm font-semibold text-[#2D1A12] outline-none"
              />
            </div>
          </div>
          <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-stone-700">
            <input
              type="checkbox"
              checked={form.allowCouponStacking}
              onChange={(e) => setForm((p) => ({ ...p, allowCouponStacking: e.target.checked }))}
              className="h-4 w-4 rounded border-stone-300 text-[#8B5E3C]"
            />
            Allow combining this automatic offer with coupon codes (unchecked prevents duplicate discounts)
          </label>
        </div>

        {/* Discount Tiers */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#2D1A12]">Discount Tiers (Non-stacking, highest match applies)</h3>
            <button
              type="button"
              onClick={handleAddTier}
              className="inline-flex items-center gap-1 rounded-xl bg-[#2D1A12] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#46291D]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Tier
            </button>
          </div>
          <div className="space-y-2.5">
            {form.tiers.map((tier, idx) => (
              <div
                key={tier.id}
                className="grid grid-cols-1 gap-2 rounded-xl border border-[#EADBC8] bg-[#FFFBF5] p-3 sm:grid-cols-12 sm:items-center"
              >
                <div className="sm:col-span-3">
                  <label className="text-[11px] font-semibold text-[#7A6151]">Min Subtotal (₹)</label>
                  <input
                    type="number"
                    min={1}
                    max={500000}
                    value={tier.minSubtotal}
                    onChange={(e) =>
                      handleUpdateTier(idx, { minSubtotal: Number(e.target.value) })
                    }
                    className="mt-0.5 w-full rounded-lg border border-[#DEC9AF] bg-white px-2.5 py-1.5 text-sm font-semibold text-[#2D1A12]"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="text-[11px] font-semibold text-[#7A6151]">Discount (%)</label>
                  <input
                    type="number"
                    min={0.1}
                    max={50}
                    step={0.1}
                    value={tier.discountPercent}
                    onChange={(e) =>
                      handleUpdateTier(idx, { discountPercent: Number(e.target.value) })
                    }
                    className="mt-0.5 w-full rounded-lg border border-[#DEC9AF] bg-white px-2.5 py-1.5 text-sm font-semibold text-emerald-700"
                  />
                </div>
                <div className="sm:col-span-5">
                  <label className="text-[11px] font-semibold text-[#7A6151]">Milestone Label</label>
                  <input
                    type="text"
                    value={tier.label || ''}
                    onChange={(e) => handleUpdateTier(idx, { label: e.target.value })}
                    placeholder={`Unlock ${tier.discountPercent}% OFF`}
                    className="mt-0.5 w-full rounded-lg border border-[#DEC9AF] bg-white px-2.5 py-1.5 text-sm text-[#2D1A12]"
                  />
                </div>
                <div className="flex justify-end sm:col-span-1 sm:pt-4">
                  <button
                    type="button"
                    onClick={() => handleRemoveTier(idx)}
                    disabled={form.tiers.length <= 1}
                    className="rounded-lg p-2 text-red-600 hover:bg-red-50 disabled:opacity-40"
                    title="Remove tier"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Promotional Messages */}
        <div className="grid grid-cols-1 gap-4">
          <div>
            <label className="text-xs font-semibold text-[#5C4435]">Banner Promotional Message</label>
            <input
              type="text"
              value={form.bannerMessage}
              onChange={(e) => setForm((p) => ({ ...p, bannerMessage: e.target.value }))}
              maxLength={240}
              className="mt-1 w-full rounded-xl border border-[#DEC9AF] px-3 py-2 text-sm text-[#2D1A12]"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-[#5C4435]">Top Tier Unlocked Message</label>
            <input
              type="text"
              value={form.unlockedTopMessage}
              onChange={(e) => setForm((p) => ({ ...p, unlockedTopMessage: e.target.value }))}
              maxLength={240}
              className="mt-1 w-full rounded-xl border border-[#DEC9AF] px-3 py-2 text-sm text-[#2D1A12]"
            />
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
          >
            <Save className="h-4 w-4" />
            {saving ? 'Saving...' : 'Save Automatic Offer'}
          </button>
        </div>
      </form>
    </div>
  );
}
