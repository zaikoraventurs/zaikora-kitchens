import { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { getInventoryStatusMeta, getRemainingAddableQuantity } from '../lib/inventory';
import { formatRupees } from '../lib/pricing';
import type { FoodMenuItem, FoodPortionOption } from '../types';

interface FoodPortionCardControlsProps {
  item: FoodMenuItem;
  resolvedImageUrl: string;
  compact?: boolean;
}

export function FoodPortionCardControls({
  item,
  resolvedImageUrl,
  compact = false,
}: FoodPortionCardControlsProps) {
  const { cart, addToCart, updateCartQuantity, settings } = useApp();
  const options: FoodPortionOption[] = item.portionOptions || [];
  const [selectedId, setSelectedId] = useState<string>(() => options[0]?.id || '');

  if (options.length === 0) return null;

  const selectedOpt = options.find((o) => o.id === selectedId) || options[0];
  const cartKey = `food:${item.id}:${selectedOpt.id}`;
  const qty = cart.find((c) => c.cartKey === cartKey)?.quantity ?? 0;
  const stockMeta = getInventoryStatusMeta(item);
  const remainingAddable = getRemainingAddableQuantity(cart, item, 'food', cartKey);
  const canOrder = stockMeta.orderable && settings.isAcceptingOrders;
  const pricePerPiece =
    selectedOpt.pieces >= 4
      ? Math.round(selectedOpt.price / selectedOpt.pieces)
      : null;

  return (
    <div className={compact ? 'space-y-2' : 'space-y-3'}>
      {/* Portion / Combo selector */}
      <div
        role="radiogroup"
        aria-label={`Select portion for ${item.name}`}
        className={`grid gap-1.5 ${options.length >= 4 ? 'grid-cols-2' : 'grid-cols-2'}`}
      >
        {options.map((opt) => {
          const active = opt.id === selectedOpt.id;
          const optQty = cart.find((c) => c.cartKey === `food:${item.id}:${opt.id}`)?.quantity ?? 0;
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setSelectedId(opt.id)}
              data-testid={`portion-${item.id}-${opt.id}`}
              className={`text-left rounded-lg border transition-colors px-2.5 ${
                compact ? 'py-1.5 min-h-[38px]' : 'py-2 min-h-[42px]'
              } ${
                active
                  ? 'border-[#0A0A0B] bg-[#0A0A0B] text-white'
                  : 'border-zinc-200 bg-zinc-50 text-zinc-800 hover:border-[#E88D14]'
              }`}
            >
              <span className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-bold leading-tight truncate">
                  {opt.label}
                </span>
                {optQty > 0 && (
                  <span
                    className={`text-[10px] font-mono font-bold px-1 rounded shrink-0 ${
                      active ? 'bg-[#E88D14] text-black' : 'bg-[#0A0A0B] text-white'
                    }`}
                  >
                    {optQty}
                  </span>
                )}
              </span>
              <span
                className={`block text-[11px] font-mono tabular-nums font-semibold mt-0.5 ${
                  active ? 'text-[#E88D14]' : 'text-zinc-600'
                }`}
              >
                {formatRupees(opt.price)}
                {opt.pieces >= 10 && (
                  <span className="ml-1 text-[10px] font-sans font-normal opacity-90">
                    (₹{Math.round(opt.price / opt.pieces)}/pc)
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>

      {/* Selected Price + ADD / Stepper */}
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <div className="min-w-0">
          <span
            data-testid={`price-${item.id}`}
            className={`${
              compact ? 'text-sm' : 'text-lg'
            } font-bold font-mono tabular-nums text-zinc-900`}
          >
            {formatRupees(selectedOpt.price)}
          </span>
          <p className="text-[11px] text-zinc-500 truncate">
            {selectedOpt.label}
            {pricePerPiece && selectedOpt.pieces >= 10 ? ` · ₹${pricePerPiece}/pc` : ''}
          </p>
        </div>

        {!canOrder ? (
          <span
            className={`text-xs font-bold whitespace-nowrap shrink-0 ${
              !settings.isAcceptingOrders || stockMeta.code === 'SOLD_OUT'
                ? 'text-red-600'
                : 'text-zinc-500'
            }`}
          >
            {!settings.isAcceptingOrders ? 'Closed' : stockMeta.customerBadge}
          </span>
        ) : qty === 0 ? (
          <button
            type="button"
            data-testid={`add-${item.id}`}
            onClick={() =>
              addToCart({
                cartKey,
                productId: item.id,
                productType: 'food',
                name: item.name,
                quantityLabel: selectedOpt.label,
                selectedWeightLabel: selectedOpt.label,
                ...(typeof item.prepTimeMinutes === 'number'
                  ? { prepTimeMinutes: item.prepTimeMinutes }
                  : {}),
                originalPrice: selectedOpt.price,
                eligibleForAutoDiscount: true,
                imageUrl: resolvedImageUrl,
              })
            }
            className={`${
              compact ? 'min-h-[38px] px-4 text-xs' : 'px-5 py-2.5 text-sm'
            } bg-[#0A0A0B] text-white font-bold rounded-lg hover:bg-[#E88D14] hover:text-black active:bg-[#E88D14] active:text-black transition-colors whitespace-nowrap shrink-0`}
          >
            ADD
          </button>
        ) : (
          <div className="inline-flex items-center border border-zinc-300 rounded-lg bg-zinc-50 shrink-0">
            <button
              type="button"
              onClick={() => updateCartQuantity(cartKey, qty - 1)}
              aria-label={`Decrease ${item.name} ${selectedOpt.label}`}
              className={`${
                compact ? 'min-w-[34px] min-h-[34px]' : 'p-2'
              } flex items-center justify-center text-zinc-800`}
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 text-xs sm:text-sm font-mono tabular-nums font-bold">
              {qty}
            </span>
            <button
              type="button"
              disabled={qty >= remainingAddable}
              onClick={() => updateCartQuantity(cartKey, qty + 1)}
              aria-label={`Increase ${item.name} ${selectedOpt.label}`}
              className={`${
                compact ? 'min-w-[34px] min-h-[34px]' : 'p-2'
              } flex items-center justify-center text-zinc-800 disabled:opacity-35 disabled:cursor-not-allowed`}
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
