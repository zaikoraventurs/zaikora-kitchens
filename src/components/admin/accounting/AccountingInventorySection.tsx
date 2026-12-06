import React, { useMemo, useState } from 'react';
import { AlertTriangle, BookOpen, Plus, Search, SlidersHorizontal, X } from 'lucide-react';
import {
  adjustRawInventory,
  saveProductRecipe,
  saveRawInventoryItem,
  type HeadersProvider,
} from '../../../lib/accountingApi';
import { formatInr } from '../../../lib/accountingEngine';
import type {
  AccountingSettingsRecord,
  CakeMenuItem,
  FoodMenuItem,
  ProductRecipe,
  ProductRecipeIngredient,
  RawInventoryAction,
  RawInventoryItem,
  RawInventoryLedgerEntry,
} from '../../../types';

interface AccountingInventorySectionProps {
  inventoryItems: RawInventoryItem[];
  inventoryLedger: RawInventoryLedgerEntry[];
  recipes: ProductRecipe[];
  foodMenu: FoodMenuItem[];
  cakeMenu: CakeMenuItem[];
  settings: AccountingSettingsRecord;
  isReadOnly: boolean;
  getHeaders: HeadersProvider;
  onRefresh: () => Promise<void>;
  onNotice: (msg: string) => void;
  onError?: (msg: string) => void;
}

export function AccountingInventorySection({
  inventoryItems,
  inventoryLedger,
  recipes,
  foodMenu,
  cakeMenu,
  settings,
  isReadOnly,
  getHeaders,
  onRefresh,
  onNotice,
  onError,
}: AccountingInventorySectionProps) {
  const reportError = onError ?? onNotice;
  const [subView, setSubView] = useState<'stock' | 'ledger' | 'recipes'>('stock');
  const [search, setSearch] = useState('');
  const [editingItem, setEditingItem] = useState<Partial<RawInventoryItem> | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<RawInventoryItem | null>(null);
  const [adjustAction, setAdjustAction] = useState<RawInventoryAction>('wastage');
  const [adjustQty, setAdjustQty] = useState(0);
  const [adjustReason, setAdjustReason] = useState('');
  const [saving, setSaving] = useState(false);

  // Recipe editor
  const allProducts = useMemo(
    () => [
      ...foodMenu.map((f) => ({ id: f.id, type: 'food' as const, name: f.name })),
      ...cakeMenu.map((c) => ({ id: c.id, type: 'cake' as const, name: c.name })),
    ],
    [foodMenu, cakeMenu]
  );
  const [recipeProductKey, setRecipeProductKey] = useState('');
  const [recipeIngredients, setRecipeIngredients] = useState<ProductRecipeIngredient[]>([]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inventoryItems.filter(
      (i) => !q || i.name.toLowerCase().includes(q) || i.category.toLowerCase().includes(q)
    );
  }, [inventoryItems, search]);

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem || !editingItem.name?.trim()) return;
    setSaving(true);
    try {
      await saveRawInventoryItem(getHeaders, editingItem);
      setEditingItem(null);
      await onRefresh();
      onNotice('Raw inventory item saved.');
    } catch (err) {
      reportError(err instanceof Error ? err.message : 'Unable to save inventory item.');
    } finally {
      setSaving(false);
    }
  };

  const handleAdjustStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget || adjustReason.trim().length < 3 || adjustQty === 0) return;
    setSaving(true);
    try {
      await adjustRawInventory(getHeaders, {
        itemId: adjustTarget.itemId,
        action: adjustAction,
        quantity: adjustQty,
        reason: adjustReason.trim(),
      });
      setAdjustTarget(null);
      setAdjustQty(0);
      setAdjustReason('');
      await onRefresh();
      onNotice('Inventory adjustment logged cleanly.');
    } catch (err) {
      reportError(err instanceof Error ? err.message : 'Unable to adjust inventory.');
    } finally {
      setSaving(false);
    }
  };

  const handleSelectRecipeProduct = (key: string) => {
    setRecipeProductKey(key);
    const [pType, pId] = key.split(':');
    const existing = recipes.find((r) => r.productType === pType && r.productId === pId);
    setRecipeIngredients(existing ? [...existing.ingredients] : []);
  };

  const handleSaveRecipe = async () => {
    if (!recipeProductKey) return;
    const [pType, pId] = recipeProductKey.split(':');
    const prod = allProducts.find((p) => p.type === pType && p.id === pId);
    if (!prod) return;
    setSaving(true);
    try {
      await saveProductRecipe(getHeaders, {
        productId: prod.id,
        productType: prod.type,
        productName: prod.name,
        ingredients: recipeIngredients,
      });
      await onRefresh();
      onNotice(`Recipe consumption mapping saved for "${prod.name}".`);
    } catch (err) {
      reportError(err instanceof Error ? err.message : 'Unable to save recipe.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-zinc-900">Raw Inventory, Wastage &amp; Recipes</h2>
          <p className="text-xs text-zinc-500">
            Track raw ingredients, packaging, and kitchen consumables. Automatically stocks in from approved Purchase Bills and deducts optional recipe consumption on confirmed orders.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSubView('stock')}
            className={`px-3 py-2 text-xs font-semibold rounded-lg ${
              subView === 'stock' ? 'bg-[#0A0A0B] text-white' : 'bg-white border border-zinc-300'
            }`}
          >
            Stock Balances ({inventoryItems.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('ledger')}
            className={`px-3 py-2 text-xs font-semibold rounded-lg ${
              subView === 'ledger' ? 'bg-[#0A0A0B] text-white' : 'bg-white border border-zinc-300'
            }`}
          >
            Movement Ledger ({inventoryLedger.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('recipes')}
            className={`px-3 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-1 ${
              subView === 'recipes' ? 'bg-[#0A0A0B] text-white' : 'bg-white border border-zinc-300'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Product Recipes ({recipes.length})</span>
          </button>
          {!isReadOnly && subView === 'stock' && (
            <button
              type="button"
              onClick={() =>
                setEditingItem({
                  name: '',
                  category: 'Ingredients',
                  unit: settings.inventoryUnits[0] || 'kg',
                  openingStock: 0,
                  minStockThreshold: 5,
                  lastCostPerUnit: 0,
                })
              }
              className="inline-flex items-center gap-1 px-3 py-2 bg-[#E88D14] text-black text-xs font-bold rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Raw Item</span>
            </button>
          )}
        </div>
      </div>

      {editingItem && (
        <form onSubmit={handleSaveItem} className="bg-zinc-50 border border-zinc-300 rounded-xl p-4 space-y-3">
          <div className="flex justify-between items-center">
            <h3 className="text-sm font-bold">{editingItem.itemId ? 'Edit Raw Inventory Item' : 'New Raw Inventory Item'}</h3>
            <button type="button" onClick={() => setEditingItem(null)}>
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 text-xs">
            <input
              type="text"
              required
              placeholder="Ingredient / Material Name *"
              value={editingItem.name || ''}
              onChange={(e) => setEditingItem({ ...editingItem, name: e.target.value })}
              className="px-3 py-2 border border-zinc-300 rounded-lg bg-white"
            />
            <input
              type="text"
              placeholder="Category (Dairy, Meat, Boxes)"
              value={editingItem.category || ''}
              onChange={(e) => setEditingItem({ ...editingItem, category: e.target.value })}
              className="px-3 py-2 border border-zinc-300 rounded-lg bg-white"
            />
            <select
              value={editingItem.unit || 'kg'}
              onChange={(e) => setEditingItem({ ...editingItem, unit: e.target.value })}
              className="px-3 py-2 border border-zinc-300 rounded-lg bg-white"
            >
              {settings.inventoryUnits.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
            <input
              type="number"
              step="0.01"
              placeholder="Opening Stock"
              disabled={Boolean(editingItem.itemId)}
              value={editingItem.openingStock ?? 0}
              onChange={(e) => setEditingItem({ ...editingItem, openingStock: Number(e.target.value) || 0 })}
              className="px-3 py-2 border border-zinc-300 rounded-lg bg-white font-mono"
            />
            <input
              type="number"
              step="0.01"
              placeholder="Unit Cost (INR, optional)"
              value={editingItem.lastCostPerUnit ?? ''}
              onChange={(e) => setEditingItem({ ...editingItem, lastCostPerUnit: Number(e.target.value) || 0 })}
              className="px-3 py-2 border border-zinc-300 rounded-lg bg-white font-mono"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="submit" disabled={saving} className="px-4 py-2 bg-[#0A0A0B] text-white rounded-lg text-xs font-semibold">
              {saving ? 'Saving...' : 'Save Item'}
            </button>
          </div>
        </form>
      )}

      {adjustTarget && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <form onSubmit={handleAdjustStock} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4">
            <div className="flex justify-between items-center">
              <h3 className="text-sm font-bold">Adjust Stock · {adjustTarget.name} ({adjustTarget.unit})</h3>
              <button type="button" onClick={() => setAdjustTarget(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <p className="text-zinc-600">Current Stock: <strong className="font-mono">{adjustTarget.currentStock} {adjustTarget.unit}</strong></p>
              <select
                value={adjustAction}
                onChange={(e) => setAdjustAction(e.target.value as RawInventoryAction)}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
              >
                <option value="wastage">Wastage / Spoilage (-)</option>
                <option value="manual_usage">Manual Kitchen Consumption (-)</option>
                <option value="purchase_in">Manual Purchase Restock (+)</option>
                <option value="stock_adjustment">Physical Count Reconciliation (+/-)</option>
              </select>
              <input
                type="number"
                step="0.01"
                required
                value={adjustQty}
                onChange={(e) => setAdjustQty(Number(e.target.value) || 0)}
                placeholder={`Quantity in ${adjustTarget.unit}`}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg font-mono"
              />
              <input
                type="text"
                required
                minLength={3}
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder="Mandatory adjustment reason..."
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAdjustTarget(null)} className="px-4 py-2 border border-zinc-300 rounded-lg text-xs">
                Cancel
              </button>
              <button type="submit" disabled={saving || adjustReason.trim().length < 3} className="px-4 py-2 bg-[#E88D14] text-black rounded-lg text-xs font-bold">
                Save Adjustment
              </button>
            </div>
          </form>
        </div>
      )}

      {subView === 'stock' && (
        <>
          <div className="relative max-w-md">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search raw ingredient, packaging, category..."
              className="w-full pl-9 pr-3 py-2 border border-zinc-300 rounded-lg text-xs"
            />
          </div>
          <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-600">
                  <tr>
                    <th className="px-3 py-3 font-semibold">Item &amp; Category</th>
                    <th className="px-3 py-3 font-semibold text-right">Opening</th>
                    <th className="px-3 py-3 font-semibold text-right">Purchased</th>
                    <th className="px-3 py-3 font-semibold text-right">Used</th>
                    <th className="px-3 py-3 font-semibold text-right">Wastage</th>
                    <th className="px-3 py-3 font-semibold text-right">Current Stock</th>
                    <th className="px-3 py-3 font-semibold text-right">Avg Unit Cost</th>
                    {!isReadOnly && <th className="px-3 py-3 font-semibold text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {filteredItems.length === 0 ? (
                    <tr>
                      <td colSpan={isReadOnly ? 7 : 8} className="px-4 py-8 text-center text-zinc-500">
                        No raw inventory items tracked yet. Add items or approve a Purchase Bill with stock-in checked.
                      </td>
                    </tr>
                  ) : (
                    filteredItems.map((it) => {
                      const isLow = it.currentStock <= it.minStockThreshold;
                      return (
                        <tr key={it.itemId} className={isLow ? 'bg-amber-50/50' : 'hover:bg-zinc-50/70'}>
                          <td className="px-3 py-2.5">
                            <p className="font-semibold text-zinc-900 flex items-center gap-1.5">
                              <span>{it.name}</span>
                              {isLow && <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />}
                            </p>
                            <p className="text-[11px] text-zinc-500">{it.category} · Min {it.minStockThreshold} {it.unit}</p>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono">{it.openingStock} {it.unit}</td>
                          <td className="px-3 py-2.5 text-right font-mono text-emerald-700">+{it.purchasedQty}</td>
                          <td className="px-3 py-2.5 text-right font-mono">-{it.usedQty}</td>
                          <td className="px-3 py-2.5 text-right font-mono text-red-700">-{it.wastageQty}</td>
                          <td className="px-3 py-2.5 text-right font-mono font-bold text-zinc-900">
                            {it.currentStock} {it.unit}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono">
                            {it.hasReliableCost && it.averageCostPerUnit
                              ? `${formatInr(it.averageCostPerUnit)}/${it.unit}`
                              : <span className="text-zinc-400">Uncosted</span>}
                          </td>
                          {!isReadOnly && (
                            <td className="px-3 py-2.5 text-right">
                              <button
                                type="button"
                                onClick={() => {
                                  setAdjustTarget(it);
                                  setAdjustAction('wastage');
                                  setAdjustQty(0);
                                  setAdjustReason('');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 border border-zinc-300 rounded text-[11px] font-semibold hover:bg-zinc-100"
                              >
                                <SlidersHorizontal className="w-3 h-3" />
                                <span>Adjust</span>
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
        </>
      )}

      {subView === 'ledger' && (
        <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-600">
                <tr>
                  <th className="px-3 py-3 font-semibold">Timestamp</th>
                  <th className="px-3 py-3 font-semibold">Item</th>
                  <th className="px-3 py-3 font-semibold">Action</th>
                  <th className="px-3 py-3 font-semibold text-right">Delta</th>
                  <th className="px-3 py-3 font-semibold text-right">Stock After</th>
                  <th className="px-3 py-3 font-semibold">Reason / Reference</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {inventoryLedger.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-zinc-500">
                      No stock movement ledger entries yet.
                    </td>
                  </tr>
                ) : (
                  inventoryLedger.map((l) => (
                    <tr key={l.ledgerId}>
                      <td className="px-3 py-2 font-mono text-[11px] text-zinc-500">
                        {new Date(l.createdAt).toLocaleString('en-IN')}
                      </td>
                      <td className="px-3 py-2 font-semibold text-zinc-900">{l.itemName}</td>
                      <td className="px-3 py-2 uppercase text-[10px] font-bold">{l.action.replace('_', ' ')}</td>
                      <td className={`px-3 py-2 text-right font-mono font-bold ${l.deltaQty >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                        {l.deltaQty >= 0 ? `+${l.deltaQty}` : l.deltaQty} {l.unit}
                      </td>
                      <td className="px-3 py-2 text-right font-mono">{l.newStock} {l.unit}</td>
                      <td className="px-3 py-2 text-zinc-600">{l.reason}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subView === 'recipes' && (
        <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-zinc-900">Optional Product-to-Ingredient Recipe Consumption Mapping</h3>
            <p className="text-xs text-zinc-500">
              When configured for a dish/cake, accepting an order automatically deducts ingredient quantities from Raw Inventory and computes COGS where unit cost exists.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-3">
            <select
              value={recipeProductKey}
              onChange={(e) => handleSelectRecipeProduct(e.target.value)}
              className="flex-1 px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
            >
              <option value="">Select Food or Cake product...</option>
              {allProducts.map((p) => (
                <option key={`${p.type}:${p.id}`} value={`${p.type}:${p.id}`}>
                  [{p.type.toUpperCase()}] {p.name}
                </option>
              ))}
            </select>
            {recipeProductKey && !isReadOnly && (
              <button
                type="button"
                onClick={() => {
                  const firstInv = inventoryItems[0];
                  if (!firstInv) {
                    reportError('Add a Raw Inventory item first before mapping recipes.');
                    return;
                  }
                  setRecipeIngredients([
                    ...recipeIngredients,
                    {
                      inventoryItemId: firstInv.itemId,
                      inventoryItemName: firstInv.name,
                      unit: firstInv.unit,
                      quantityPerOrderUnit: 0.1,
                    },
                  ]);
                }}
                className="px-3 py-2 bg-zinc-900 text-white rounded-lg text-xs font-semibold"
              >
                + Add Ingredient
              </button>
            )}
          </div>

          {recipeProductKey && (
            <div className="space-y-2.5">
              {recipeIngredients.length === 0 ? (
                <p className="text-xs text-zinc-500">No ingredients mapped to this product yet.</p>
              ) : (
                recipeIngredients.map((ing, idx) => (
                  <div key={idx} className="flex flex-wrap items-center gap-2 text-xs">
                    <select
                      disabled={isReadOnly}
                      value={ing.inventoryItemId}
                      onChange={(e) => {
                        const chosen = inventoryItems.find((i) => i.itemId === e.target.value);
                        if (!chosen) return;
                        const next = [...recipeIngredients];
                        next[idx] = {
                          inventoryItemId: chosen.itemId,
                          inventoryItemName: chosen.name,
                          unit: chosen.unit,
                          quantityPerOrderUnit: ing.quantityPerOrderUnit,
                        };
                        setRecipeIngredients(next);
                      }}
                      className="flex-1 px-3 py-1.5 border border-zinc-300 rounded-lg bg-white"
                    >
                      {inventoryItems.map((i) => (
                        <option key={i.itemId} value={i.itemId}>
                          {i.name} ({i.unit})
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      step="0.001"
                      disabled={isReadOnly}
                      value={ing.quantityPerOrderUnit}
                      onChange={(e) => {
                        const next = [...recipeIngredients];
                        next[idx] = { ...ing, quantityPerOrderUnit: Number(e.target.value) || 0 };
                        setRecipeIngredients(next);
                      }}
                      className="w-28 px-2.5 py-1.5 border border-zinc-300 rounded-lg font-mono"
                    />
                    <span className="text-zinc-500">{ing.unit} / unit</span>
                    {!isReadOnly && (
                      <button
                        type="button"
                        onClick={() => setRecipeIngredients(recipeIngredients.filter((_, i) => i !== idx))}
                        className="text-red-600 text-xs font-semibold"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))
              )}
              {!isReadOnly && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveRecipe}
                  className="px-4 py-2 bg-[#E88D14] text-black rounded-lg text-xs font-bold"
                >
                  {saving ? 'Saving...' : 'Save Product Recipe'}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
