import { useMemo, useState } from 'react';
import { Calendar, Clock, Minus, Plus } from 'lucide-react';
import { FoodImage } from './BrandLogo';
import { useApp } from '../context/AppContext';
import { CHOCOLATE_TRUFFLE_CAKE_IMAGE_URL } from '../data/catalog';
import { getInventoryStatusMeta, getRemainingAddableQuantity } from '../lib/inventory';
import { formatPrepTimeLabel } from '../lib/prepTime';
import {
  computeCakeWeightPrice,
  formatDeliveryDateDisplay,
  formatRupees,
  getISTDateString,
  validatePreOrderDeliveryDate,
} from '../lib/pricing';
import type { CakeMenuItem, CakeWeightOption } from '../types';

const DEFAULT_TRUFFLE_WEIGHTS: CakeWeightOption[] = [
  { label: '500 grams', grams: 500, multiplier: 0.5 },
  { label: '1 kilogram', grams: 1000, multiplier: 1 },
  { label: '1.5 kilograms', grams: 1500, multiplier: 1.5 },
  { label: '2 kilograms', grams: 2000, multiplier: 2 },
];

interface ChocolateTruffleCakeCardProps {
  cake: CakeMenuItem;
  variant?: 'desktop' | 'mobile';
  priority?: 'high' | 'normal';
}

export function ChocolateTruffleCakeCard({
  cake,
  variant = 'desktop',
  priority = 'normal',
}: ChocolateTruffleCakeCardProps) {
  const { cart, addToCart, updateCartQuantity, settings } = useApp();

  const weightOptions = useMemo(
    () => (cake.weightOptions && cake.weightOptions.length > 0 ? cake.weightOptions : DEFAULT_TRUFFLE_WEIGHTS),
    [cake.weightOptions]
  );

  const defaultWeight = useMemo(
    () => weightOptions.find((w) => w.grams === 1000) || weightOptions[0],
    [weightOptions]
  );

  const [selectedGrams, setSelectedGrams] = useState<number>(defaultWeight.grams);
  const [deliveryDate, setDeliveryDate] = useState<string>('');
  const [dateError, setDateError] = useState<string>('');

  const activeWeight =
    weightOptions.find((w) => w.grams === selectedGrams) || weightOptions[0];

  const minAdvanceDays = Math.max(1, Number(cake.minAdvanceDays ?? 1) || 1);
  const minSelectableDate = getISTDateString(minAdvanceDays);
  const maxSelectableDate = getISTDateString(180);

  const dateValidation = validatePreOrderDeliveryDate(deliveryDate, minAdvanceDays);
  const hasValidDate = dateValidation.valid;
  const activePrice = computeCakeWeightPrice(cake.originalPrice, activeWeight.multiplier);

  const cartKey = hasValidDate
    ? `cake:${cake.id}:${activeWeight.grams}g:${dateValidation.normalizedDate}`
    : '';
  const qty = cartKey ? cart.find((c) => c.cartKey === cartKey)?.quantity ?? 0 : 0;

  const stockMeta = getInventoryStatusMeta(cake, { isCake: true });
  const remainingForSelected = getRemainingAddableQuantity(
    cart,
    cake,
    'cake',
    cartKey || undefined
  );
  const canOrder = stockMeta.orderable && settings.isAcceptingOrders;

  const handleDateChange = (nextDate: string) => {
    setDeliveryDate(nextDate);
    if (!nextDate) {
      setDateError('');
      return;
    }
    const res = validatePreOrderDeliveryDate(nextDate, minAdvanceDays);
    if (!res.valid) {
      setDateError(res.reason);
    } else {
      setDateError('');
    }
  };

  const handleAdd = () => {
    const check = validatePreOrderDeliveryDate(deliveryDate, minAdvanceDays);
    if (!check.valid) {
      setDateError(check.reason);
      return;
    }
    setDateError('');
    addToCart({
      cartKey: `cake:${cake.id}:${activeWeight.grams}g:${check.normalizedDate}`,
      productId: cake.id,
      productType: 'cake',
      name: cake.name,
      quantityLabel: activeWeight.label,
      selectedWeightLabel: activeWeight.label,
      selectedWeightGrams: activeWeight.grams,
      scheduledDeliveryDate: check.normalizedDate,
      isPreOrderOnly: true,
      minAdvanceDays,
      ...(typeof cake.prepTimeMinutes === 'number' ? { prepTimeMinutes: cake.prepTimeMinutes } : {}),
      originalPrice: activePrice,
      eligibleForAutoDiscount: cake.eligibleForAutoDiscount,
      imageUrl: cake.imageUrl || CHOCOLATE_TRUFFLE_CAKE_IMAGE_URL,
    });
  };

  if (variant === 'mobile') {
    return (
      <div className="bg-white border border-zinc-200 rounded-xl p-3.5 space-y-3">
        <div className="flex items-start gap-3">
          <div className="w-24 h-24 rounded-lg overflow-hidden bg-zinc-100 shrink-0 relative">
            <FoodImage
              src={cake.imageUrl || CHOCOLATE_TRUFFLE_CAKE_IMAGE_URL}
              derivativeSrc={cake.imageDerivativeUrl}
              fallbackSrc={CHOCOLATE_TRUFFLE_CAKE_IMAGE_URL}
              alt={cake.name}
              priority={priority}
              loading={priority === 'high' ? 'eager' : 'lazy'}
              className="w-full h-full object-contain"
            />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="px-2 py-0.5 bg-amber-100 text-amber-950 font-bold rounded">
                Pre-order only
              </span>
              <span className="text-zinc-500">Min 1 day advance</span>
            </div>
            <h3 className="text-base font-bold text-zinc-900 mt-1">{cake.name}</h3>
            {stockMeta.code !== 'AVAILABLE' && (
              <p
                className={`text-[11px] font-bold mt-0.5 ${
                  stockMeta.code === 'SOLD_OUT'
                    ? 'text-red-600'
                    : stockMeta.code === 'LOW_STOCK'
                    ? 'text-amber-700'
                    : 'text-zinc-500'
                }`}
              >
                {stockMeta.customerWarning || stockMeta.customerBadge}
              </p>
            )}
            {cake.description && (
              <p className="text-xs text-zinc-600 mt-0.5 line-clamp-2">{cake.description}</p>
            )}
            {typeof cake.prepTimeMinutes === 'number' && cake.prepTimeMinutes > 0 && (
              <p className="inline-flex items-center gap-1 mt-1 text-[11px] font-semibold text-amber-800">
                <Clock className="w-3 h-3 text-[#D97706]" />
                <span>Bake prep: {formatPrepTimeLabel(cake.prepTimeMinutes)} (1-day advance order required)</span>
              </p>
            )}
            <p className="text-xs text-zinc-500 mt-1 font-mono tabular-nums">
              {formatRupees(cake.originalPrice)} {cake.priceUnit || 'per kg'}
            </p>
          </div>
        </div>

        {/* Weight Options */}
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-zinc-800">Select Weight:</p>
          <div className="grid grid-cols-2 gap-1.5">
            {weightOptions.map((opt) => {
              const optPrice = computeCakeWeightPrice(cake.originalPrice, opt.multiplier);
              const selected = activeWeight.grams === opt.grams;
              return (
                <button
                  key={opt.grams}
                  type="button"
                  onClick={() => setSelectedGrams(opt.grams)}
                  className={`min-h-[42px] px-2 py-1.5 text-center rounded-lg border transition-colors ${
                    selected
                      ? 'bg-[#0A0A0B] text-white border-[#0A0A0B]'
                      : 'bg-zinc-50 text-zinc-800 border-zinc-200'
                  }`}
                >
                  <span className="block text-[11px] font-semibold leading-tight">{opt.label}</span>
                  <span
                    className={`block text-[11px] font-mono tabular-nums mt-0.5 ${
                      selected ? 'text-[#E88D14] font-bold' : 'text-zinc-600'
                    }`}
                  >
                    {formatRupees(optPrice)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Required Delivery Date */}
        <div className="space-y-1">
          <label className="flex items-center gap-1.5 text-xs font-semibold text-zinc-800">
            <Calendar className="w-3.5 h-3.5 text-[#D97706]" />
            <span>Required Delivery Date *</span>
          </label>
          <input
            type="date"
            value={deliveryDate}
            min={minSelectableDate}
            max={maxSelectableDate}
            onChange={(e) => handleDateChange(e.target.value)}
            aria-label={`Required delivery date for ${cake.name}`}
            className="w-full min-h-[40px] px-3 py-1.5 border border-zinc-300 rounded-lg text-xs text-zinc-900 bg-white focus:outline-none focus:border-[#E88D14]"
          />
          <p className="text-[11px] text-amber-800 flex items-center gap-1">
            <Clock className="w-3 h-3 shrink-0" />
            <span>Order at least 1 day in advance (earliest: {formatDeliveryDateDisplay(minSelectableDate)})</span>
          </p>
          {dateError && (
            <p className="text-[11px] font-semibold text-red-600">{dateError}</p>
          )}
        </div>

        {/* Footer Price + Action */}
        <div className="pt-2 border-t border-zinc-100 flex items-center justify-between gap-3">
          <div>
            <span className="text-base font-bold font-mono tabular-nums text-zinc-900">
              {formatRupees(activePrice)}
            </span>
            <p className="text-[11px] text-zinc-500">{activeWeight.label}</p>
          </div>

          {!canOrder ? (
            <button
              type="button"
              disabled
              className={`min-h-[38px] px-3 text-xs font-bold rounded-lg border cursor-not-allowed ${
                stockMeta.code === 'SOLD_OUT'
                  ? 'bg-red-50 text-red-700 border-red-200'
                  : 'bg-zinc-200 text-zinc-600 border-zinc-300'
              }`}
            >
              {!settings.isAcceptingOrders ? 'CLOSED' : stockMeta.customerBadge}
            </button>
          ) : qty === 0 ? (
            remainingForSelected <= 0 ? (
              <span className="text-xs font-semibold text-amber-800">Max stock in cart</span>
            ) : (
              <button
                type="button"
                onClick={handleAdd}
                className="min-h-[40px] px-4 bg-[#E88D14] text-black text-xs font-bold rounded-lg active:bg-[#f39c25] whitespace-nowrap"
              >
                Pre-order {activeWeight.label}
              </button>
            )
          ) : (
            <div className="inline-flex items-center border border-zinc-300 rounded-lg bg-zinc-50">
              <button
                type="button"
                onClick={() => updateCartQuantity(cartKey, qty - 1)}
                className="min-w-[38px] min-h-[38px] flex items-center justify-center text-zinc-800"
                aria-label={`Decrease ${cake.name}`}
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="px-2.5 text-xs font-mono tabular-nums font-bold">{qty}</span>
              <button
                type="button"
                disabled={qty >= remainingForSelected}
                onClick={() => updateCartQuantity(cartKey, qty + 1)}
                className="min-w-[38px] min-h-[38px] flex items-center justify-center text-zinc-800 disabled:opacity-35"
                aria-label={`Increase ${cake.name}`}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden flex flex-col justify-between">
      <div>
        <div className="aspect-[4/3] bg-zinc-100 relative overflow-hidden">
          <FoodImage
            src={cake.imageUrl || CHOCOLATE_TRUFFLE_CAKE_IMAGE_URL}
            derivativeSrc={cake.imageDerivativeUrl}
            fallbackSrc={CHOCOLATE_TRUFFLE_CAKE_IMAGE_URL}
            alt={cake.name}
            priority={priority}
            loading={priority === 'high' ? 'eager' : 'lazy'}
            className="w-full h-full object-contain"
          />
          <span className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded-md text-[11px] font-bold bg-[#0A0A0B] text-[#E88D14] shadow-xs">
            Pre-order only · Min 1 day notice
          </span>
          {stockMeta.code !== 'AVAILABLE' && (
            <span
              className={`absolute top-2.5 left-2.5 px-2.5 py-1 rounded-md text-[11px] font-bold shadow-xs ${
                stockMeta.code === 'SOLD_OUT'
                  ? 'bg-red-600 text-white'
                  : stockMeta.code === 'UNAVAILABLE'
                  ? 'bg-zinc-900 text-white'
                  : 'bg-amber-400 text-black'
              }`}
            >
              {stockMeta.customerWarning || stockMeta.customerBadge}
            </span>
          )}
        </div>

        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span className="font-mono tabular-nums">
              {formatRupees(cake.originalPrice)} {cake.priceUnit || 'per kg'}
            </span>
            <span
              className={`font-semibold ${
                stockMeta.code === 'SOLD_OUT'
                  ? 'text-red-600'
                  : stockMeta.code === 'LOW_STOCK'
                  ? 'text-amber-700'
                  : stockMeta.code === 'UNAVAILABLE'
                  ? 'text-zinc-500'
                  : 'text-amber-800'
              }`}
            >
              {stockMeta.code === 'AVAILABLE' ? 'Pre-order · 1 day advance' : stockMeta.customerBadge}
            </span>
          </div>

          <div>
            <h3 className="text-lg sm:text-xl font-bold text-zinc-900">{cake.name}</h3>
            {typeof cake.prepTimeMinutes === 'number' && cake.prepTimeMinutes > 0 && (
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 mt-1">
                <Clock className="w-3.5 h-3.5 text-[#D97706]" />
                <span>Bake prep: {formatPrepTimeLabel(cake.prepTimeMinutes)} · Pre-order min 1 day advance</span>
              </p>
            )}
            {cake.description && (
              <p className="text-sm text-zinc-600 mt-1">{cake.description}</p>
            )}
          </div>

          {/* Weight Selector */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-zinc-800">Select Weight:</label>
            <div className="grid grid-cols-2 gap-2">
              {weightOptions.map((opt) => {
                const optPrice = computeCakeWeightPrice(cake.originalPrice, opt.multiplier);
                const selected = activeWeight.grams === opt.grams;
                return (
                  <button
                    key={opt.grams}
                    type="button"
                    onClick={() => setSelectedGrams(opt.grams)}
                    className={`px-2.5 py-2 text-center rounded-lg border transition-colors ${
                      selected
                        ? 'bg-[#0A0A0B] text-white border-[#0A0A0B]'
                        : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:border-zinc-400'
                    }`}
                  >
                    <span className="block text-xs font-semibold">{opt.label}</span>
                    <span
                      className={`block text-xs font-mono tabular-nums mt-0.5 ${
                        selected ? 'text-[#E88D14] font-bold' : 'text-zinc-600'
                      }`}
                    >
                      {formatRupees(optPrice)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Delivery Date Picker */}
          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 text-xs font-semibold text-zinc-800">
              <Calendar className="w-3.5 h-3.5 text-[#D97706]" />
              <span>Required Delivery Date *</span>
            </label>
            <input
              type="date"
              value={deliveryDate}
              min={minSelectableDate}
              max={maxSelectableDate}
              onChange={(e) => handleDateChange(e.target.value)}
              aria-label={`Required delivery date for ${cake.name}`}
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs text-zinc-900 bg-white focus:outline-none focus:border-[#E88D14]"
            />
            <p className="text-[11px] text-amber-800 flex items-center gap-1">
              <Clock className="w-3 h-3 shrink-0" />
              <span>
                Made fresh upon advance order — minimum 1 day advance notice (earliest:{' '}
                {formatDeliveryDateDisplay(minSelectableDate)})
              </span>
            </p>
            {dateError && <p className="text-xs font-semibold text-red-600">{dateError}</p>}
          </div>
        </div>
      </div>

      <div className="px-5 sm:px-6 py-4 bg-zinc-50 border-t border-zinc-200 flex items-center justify-between gap-4">
        <div>
          <span className="text-lg sm:text-xl font-bold font-mono tabular-nums text-zinc-900">
            {formatRupees(activePrice)}
          </span>
          <p className="text-xs text-zinc-500">{activeWeight.label}</p>
        </div>

        {!canOrder ? (
          <button
            type="button"
            disabled
            className={`px-4 py-2.5 text-xs font-bold rounded-lg border cursor-not-allowed whitespace-nowrap ${
              stockMeta.code === 'SOLD_OUT'
                ? 'bg-red-50 text-red-700 border-red-200'
                : 'bg-zinc-200 text-zinc-600 border-zinc-300'
            }`}
          >
            {!settings.isAcceptingOrders ? 'CLOSED' : stockMeta.customerBadge}
          </button>
        ) : qty === 0 ? (
          remainingForSelected <= 0 ? (
            <span className="text-xs font-semibold text-amber-800">Max stock in cart</span>
          ) : (
            <button
              type="button"
              onClick={handleAdd}
              className="px-4 py-2.5 bg-[#E88D14] text-black text-xs sm:text-sm font-semibold rounded-lg hover:bg-[#f39c25] transition-colors whitespace-nowrap"
            >
              Add ({activeWeight.label})
            </button>
          )
        ) : (
          <div className="inline-flex items-center border border-zinc-300 rounded-lg bg-white">
            <button
              type="button"
              onClick={() => updateCartQuantity(cartKey, qty - 1)}
              className="p-2 text-zinc-700 hover:text-black"
              aria-label={`Decrease ${cake.name}`}
            >
              <Minus className="w-4 h-4" />
            </button>
            <span className="px-3 text-sm font-mono tabular-nums font-semibold">{qty}</span>
            <button
              type="button"
              disabled={qty >= remainingForSelected}
              onClick={() => updateCartQuantity(cartKey, qty + 1)}
              className="p-2 text-zinc-700 hover:text-black disabled:opacity-35 disabled:cursor-not-allowed"
              aria-label={`Increase ${cake.name}`}
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
