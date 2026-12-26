import { useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, getDocs } from 'firebase/firestore';
import { ArrowRight, CheckCircle2, Package, RotateCcw, ShoppingBag } from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { useApp } from '../context/AppContext';
import {
  BRAND_NAME,
  getFoodPortionOptions,
  isDiscontinuedFoodItem,
  isOrderCompletedOrClosed,
} from '../data/catalog';
import { formatDeliveryModeLabel } from '../lib/deliveryLocations';
import { db } from '../lib/firebase';
import { isItemOrderable } from '../lib/inventory';
import { formatPrepTimeLabel } from '../lib/prepTime';
import { formatDateTime, formatRupees } from '../lib/pricing';
import type { OrderItemRecord } from '../types';

export function OrdersPage() {
  const {
    isCustomerAuthenticated,
    orders,
    archivedOrders,
    customerName,
    verifiedPhone,
    phoneAccount,
    foodMenu,
    cakeMenu,
    addToCart,
    settings,
  } = useApp();
  const [reorderingOrderId, setReorderingOrderId] = useState<string | null>(null);
  const [reorderFeedback, setReorderFeedback] = useState<{
    orderId: string;
    addedNames: string[];
    unavailableNames: string[];
    message: string;
  } | null>(null);

  const handleOrderAgain = async (orderId: string) => {
    if (!settings.isAcceptingOrders) {
      setReorderFeedback({
        orderId,
        addedNames: [],
        unavailableNames: [],
        message: 'ZAIKORA KITCHENS is currently closed. Please try again when we reopen.',
      });
      return;
    }
    setReorderingOrderId(orderId);
    setReorderFeedback(null);
    try {
      const snap = await getDocs(collection(db, 'orders', orderId, 'items'));
      const orderItems = snap.docs.map((d) => d.data() as OrderItemRecord);
      if (orderItems.length === 0) {
        setReorderFeedback({
          orderId,
          addedNames: [],
          unavailableNames: [],
          message: 'No items found in this order to reorder.',
        });
        return;
      }
      const addedNames: string[] = [];
      const unavailableNames: string[] = [];

      for (const oldItem of orderItems) {
        const qty = Math.max(1, Math.min(20, Math.round(Number(oldItem.quantity) || 1)));
        if (oldItem.productType === 'cake') {
          const liveCake = cakeMenu.find((c) => c.id === oldItem.productId);
          if (!liveCake || !isItemOrderable(liveCake, { isCake: true })) {
            unavailableNames.push(oldItem.name);
            continue;
          }
          const matchedWeight = liveCake.weightOptions?.find(
            (w) =>
              (oldItem.selectedWeightGrams && w.grams === oldItem.selectedWeightGrams) ||
              (oldItem.selectedWeightLabel && w.label === oldItem.selectedWeightLabel)
          );
          const unitPrice = Math.round(
            liveCake.originalPrice * (matchedWeight?.multiplier ?? 1)
          );
          const weightLabel = matchedWeight?.label ?? oldItem.selectedWeightLabel;
          const weightGrams = matchedWeight?.grams ?? oldItem.selectedWeightGrams;
          addToCart({
            cartKey: `cake:${liveCake.id}:${weightGrams ? `${weightGrams}g` : 'std'}`,
            productId: liveCake.id,
            productType: 'cake',
            name: liveCake.name,
            quantityLabel: weightLabel || oldItem.quantityLabel || liveCake.quantityLabel,
            originalPrice: unitPrice,
            eligibleForAutoDiscount: true,
            selectedFlavour: oldItem.selectedFlavour,
            selectedWeightLabel: weightLabel,
            selectedWeightGrams: weightGrams,
            prepTimeMinutes: liveCake.prepTimeMinutes,
            isPreOrderOnly: liveCake.isPreOrderOnly,
            minAdvanceDays: liveCake.minAdvanceDays,
            imageUrl: liveCake.imageUrl,
            quantity: qty,
          });
          addedNames.push(liveCake.name);
        } else {
          if (isDiscontinuedFoodItem({ id: oldItem.productId, name: oldItem.name })) {
            unavailableNames.push(oldItem.name);
            continue;
          }
          const liveFood = foodMenu.find((f) => f.id === oldItem.productId);
          if (!liveFood || !isItemOrderable(liveFood, { isCake: false })) {
            unavailableNames.push(oldItem.name);
            continue;
          }
          const portionOptions = liveFood.portionOptions || getFoodPortionOptions(liveFood.id);
          if (portionOptions && portionOptions.length > 0) {
            const targetLabel = (oldItem.selectedWeightLabel || oldItem.quantityLabel || '')
              .trim()
              .toLowerCase();
            const matchedOpt =
              portionOptions.find((o) => o.label.trim().toLowerCase() === targetLabel) ||
              portionOptions[0];
            addToCart({
              cartKey: `food:${liveFood.id}:${matchedOpt.id}`,
              productId: liveFood.id,
              productType: 'food',
              name: liveFood.name,
              quantityLabel: matchedOpt.label,
              selectedWeightLabel: matchedOpt.label,
              originalPrice: matchedOpt.price,
              eligibleForAutoDiscount: true,
              prepTimeMinutes: liveFood.prepTimeMinutes,
              imageUrl: liveFood.imageUrl,
              quantity: qty,
            });
            addedNames.push(`${liveFood.name} (${matchedOpt.label})`);
            continue;
          }
          addToCart({
            cartKey: `food:${liveFood.id}`,
            productId: liveFood.id,
            productType: 'food',
            name: liveFood.name,
            quantityLabel: liveFood.quantityLabel,
            originalPrice: liveFood.originalPrice,
            eligibleForAutoDiscount: true,
            prepTimeMinutes: liveFood.prepTimeMinutes,
            imageUrl: liveFood.imageUrl,
            quantity: qty,
          });
          addedNames.push(liveFood.name);
        }
      }

      setReorderFeedback({
        orderId,
        addedNames,
        unavailableNames,
        message:
          addedNames.length > 0
            ? 'Items from your previous order have been added to your cart.'
            : 'None of the items from this order are currently available.',
      });
    } catch {
      setReorderFeedback({
        orderId,
        addedNames: [],
        unavailableNames: [],
        message: 'No items found in this order to reorder.',
      });
    } finally {
      setReorderingOrderId(null);
    }
  };

  const currentOrders = orders.filter((o) => !isOrderCompletedOrClosed(o.status));
  const pastOrders = orders.filter((o) => isOrderCompletedOrClosed(o.status));
  const activeOrderIdSet = new Set(orders.map((o) => o.orderId));
  const archivedOnlyOrders = archivedOrders.filter((a) => !activeOrderIdSet.has(a.orderId));
  const totalTimesOrdered = Math.max(
    orders.length + archivedOnlyOrders.length,
    phoneAccount?.orderCount ?? 0
  );

  return (
    <>
      {/* Mobile Orders View (< 768px) */}
      <div className="md:hidden px-3.5 pt-4 pb-8 space-y-5">
        <div className="border-b border-zinc-200 pb-3">
          <h1 className="text-xl font-bold tracking-tight text-zinc-900">My Orders</h1>
          {isCustomerAuthenticated ? (
            <p className="text-xs text-zinc-500 mt-0.5 truncate">
              {customerName || 'Customer'} · {verifiedPhone} ·{' '}
              <strong className="text-zinc-900">
                {totalTimesOrdered} {totalTimesOrdered === 1 ? 'order' : 'orders'}
              </strong>
            </p>
          ) : (
            <p className="text-xs text-zinc-500 mt-0.5">Active &amp; past kitchen orders</p>
          )}
        </div>

        {!isCustomerAuthenticated ? (
          <div className="bg-white border border-zinc-200 rounded-2xl p-6 text-center space-y-3.5">
            <Package className="w-9 h-9 text-[#D97706] mx-auto" />
            <h2 className="text-base font-bold text-zinc-900">Sign In to View Your Orders</h2>
            <p className="text-xs text-zinc-600">
              Sign in with your +91 mobile number and 4-digit PIN to check live and past orders.
            </p>
            <Link
              to="/login?redirect=/orders"
              className="w-full min-h-[46px] inline-flex items-center justify-center px-5 bg-[#E88D14] text-black font-bold text-sm rounded-xl"
            >
              Login with Mobile &amp; PIN
            </Link>
          </div>
        ) : orders.length === 0 && archivedOnlyOrders.length === 0 ? (
          <div className="bg-white border border-zinc-200 rounded-2xl p-8 text-center space-y-3.5">
            <Package className="w-9 h-9 text-zinc-400 mx-auto" />
            <h2 className="text-base font-bold text-zinc-900">No orders placed yet</h2>
            <Link
              to="/menu"
              className="w-full min-h-[46px] inline-flex items-center justify-center px-5 bg-[#0A0A0B] text-white text-sm font-bold rounded-xl"
            >
              Explore Food Menu
            </Link>
          </div>
        ) : (
          <div className="space-y-6">
            <section className="space-y-3">
              <h2 className="text-sm font-bold text-zinc-900">
                Active Orders ({currentOrders.length})
              </h2>
              {currentOrders.length === 0 ? (
                <p className="text-xs text-zinc-500">No active orders in progress.</p>
              ) : (
                <div className="space-y-3">
                  {currentOrders.map((order) => (
                    <div
                      key={order.orderId}
                      className="bg-white border border-zinc-200 rounded-xl p-4 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-500">
                        <span className="font-mono font-semibold text-zinc-900 truncate">
                          {order.orderId}
                        </span>
                        <span className="shrink-0">{formatDateTime(order.createdAt)}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-bold text-[#D97706]">{order.status}</p>
                        {order.status === 'PENDING ADMIN APPROVAL' && (
                          <span className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                            Awaiting Kitchen Approval
                          </span>
                        )}
                        {order.refundStatus && (
                          <span className="text-[11px] font-medium text-red-800 bg-red-50 border border-red-200 px-2 py-0.5 rounded">
                            {order.refundStatus}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-600 line-clamp-2">{order.itemsPreview}</p>
                      {(order.spiceLevelLabel || order.cookingInstructions) && (
                        <div className="p-2 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-950 space-y-0.5">
                          {order.spiceLevelLabel && (
                            <p>
                              <span className="font-semibold">Spice:</span> {order.spiceLevelLabel}
                            </p>
                          )}
                          {order.cookingInstructions && (
                            <p className="break-words">
                              <span className="font-semibold">Cooking Note:</span>{' '}
                              {order.cookingInstructions}
                            </p>
                          )}
                        </div>
                      )}
                      <p className="text-[11px] text-zinc-500 truncate">
                        {order.fulfillmentType === 'collection'
                          ? 'Self-Collection'
                          : `${order.deliveryLocationName || 'Delivery'} · ${formatDeliveryModeLabel(order.deliveryMode)}`}
                      </p>
                      {typeof order.estimatedPrepMinutes === 'number' &&
                        order.estimatedPrepMinutes > 0 &&
                        order.status !== 'PAYMENT PENDING' &&
                        order.status !== 'PAYMENT FAILED' && (
                          <p className="text-[11px] font-medium text-amber-800">
                            Est. kitchen prep: {formatPrepTimeLabel(order.estimatedPrepMinutes)} (delivery separate)
                          </p>
                        )}
                      {order.hasPreOrderItems && order.preOrderDatesSummary && (
                        <p className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5 inline-block">
                          Pre-order Delivery: {order.preOrderDatesSummary}
                        </p>
                      )}
                      {order.rejectionReason && (
                        <p className="text-[11px] text-red-700">Reason: {order.rejectionReason}</p>
                      )}
                      <div className="pt-2.5 border-t border-zinc-100 flex items-center justify-between gap-2">
                        <div className="text-xs">
                          <span className="font-mono font-bold text-sm text-zinc-900 tabular-nums">
                            {formatRupees(order.finalAmount)}
                          </span>
                          <span className="text-zinc-500 ml-2 uppercase text-[11px]">
                            {order.paymentStatus}
                          </span>
                        </div>
                        <Link
                          to={`/track/${order.orderId}`}
                          className={`min-h-[36px] px-3 rounded-lg inline-flex items-center gap-1 text-xs font-semibold ${
                            order.status === 'PAYMENT PENDING' ||
                            order.status === 'PAYMENT FAILED' ||
                            order.status === 'PAYMENT VERIFIED – ORDER UPDATE PENDING'
                              ? 'bg-[#E88D14] text-black'
                              : 'bg-[#0A0A0B] text-white'
                          }`}
                        >
                          <span>
                            {order.status === 'PAYMENT VERIFIED – ORDER UPDATE PENDING'
                              ? 'Complete Sync'
                              : order.status === 'PAYMENT PENDING' || order.status === 'PAYMENT FAILED'
                                ? 'Verify / Retry Payment'
                                : 'Track Live'}
                          </span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="space-y-3">
              <h2 className="text-sm font-bold text-zinc-900">
                Past Orders ({pastOrders.length})
              </h2>
              {pastOrders.length === 0 ? (
                <p className="text-xs text-zinc-500">No completed orders yet.</p>
              ) : (
                <div className="space-y-3">
                  {pastOrders.map((order) => (
                    <div
                      key={order.orderId}
                      className="bg-white border border-zinc-200 rounded-xl p-4 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-500">
                        <span className="font-mono font-semibold text-zinc-900 truncate">
                          {order.orderId}
                        </span>
                        <span className="shrink-0">{formatDateTime(order.createdAt)}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-zinc-900">{order.status}</p>
                        {order.refundStatus && (
                          <span className="text-[11px] font-medium text-red-800 bg-red-50 border border-red-200 px-2 py-0.5 rounded">
                            {order.refundStatus}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-600 line-clamp-2">{order.itemsPreview}</p>
                      {(order.spiceLevelLabel || order.cookingInstructions) && (
                        <div className="p-2 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-950 space-y-0.5">
                          {order.spiceLevelLabel && (
                            <p>
                              <span className="font-semibold">Spice:</span> {order.spiceLevelLabel}
                            </p>
                          )}
                          {order.cookingInstructions && (
                            <p className="break-words">
                              <span className="font-semibold">Cooking Note:</span>{' '}
                              {order.cookingInstructions}
                            </p>
                          )}
                        </div>
                      )}
                      {(order.festiveDiscountAmount || 0) > 0 && (
                        <p className="text-[11px] font-semibold text-emerald-700">
                          {order.festiveOfferName || 'Christmas & New Year Offer'} ({order.festiveDiscountPercent || 0}% OFF): −{formatRupees(order.festiveDiscountAmount || 0)}
                        </p>
                      )}
                      {order.hasPreOrderItems && order.preOrderDatesSummary && (
                        <p className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5 inline-block">
                          Pre-order Delivery: {order.preOrderDatesSummary}
                        </p>
                      )}
                      {order.rejectionReason && (
                        <p className="text-[11px] text-red-700">
                          Reason: {order.rejectionReason}{' '}
                          <Link to="/refund-policy" className="underline font-semibold text-[#D97706] ml-1">
                            Refund Policy
                          </Link>
                        </p>
                      )}
                      <div className="pt-2.5 border-t border-zinc-100 flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-bold text-sm text-zinc-900 tabular-nums">
                          {formatRupees(order.finalAmount)}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={reorderingOrderId === order.orderId}
                            onClick={() => void handleOrderAgain(order.orderId)}
                            className="min-h-[38px] px-3.5 bg-[#E88D14] text-black rounded-lg inline-flex items-center gap-1.5 text-xs font-bold active:bg-[#d97706] disabled:opacity-60"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>
                              {reorderingOrderId === order.orderId
                                ? 'Adding...'
                                : 'Order Again'}
                            </span>
                          </button>
                          <Link
                            to={`/track/${order.orderId}`}
                            className="min-h-[38px] px-3 bg-zinc-100 text-zinc-900 rounded-lg inline-flex items-center gap-1 text-xs font-semibold"
                          >
                            <span>View</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </Link>
                        </div>
                      </div>
                      {reorderFeedback?.orderId === order.orderId && (
                        <div
                          className={`mt-2 p-2.5 rounded-lg border text-xs space-y-1.5 ${
                            reorderFeedback.addedNames.length > 0
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                              : 'bg-amber-50 border-amber-200 text-amber-950'
                          }`}
                        >
                          <p className="font-semibold flex items-center gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>{reorderFeedback.message}</span>
                          </p>
                          {reorderFeedback.unavailableNames.length > 0 && (
                            <p className="text-[11px]">
                              Currently unavailable:{' '}
                              <strong>{reorderFeedback.unavailableNames.join(', ')}</strong>
                            </p>
                          )}
                          {reorderFeedback.addedNames.length > 0 && (
                            <Link
                              to="/cart"
                              className="inline-flex items-center gap-1.5 font-bold text-[#065f46] underline"
                            >
                              <ShoppingBag className="w-3.5 h-3.5" />
                              <span>View Cart</span>
                            </Link>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {archivedOnlyOrders.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-sm font-bold text-zinc-900">
                  Archived Order History ({archivedOnlyOrders.length})
                </h2>
                <div className="space-y-2.5">
                  {archivedOnlyOrders.map((arch) => (
                    <div
                      key={arch.orderId}
                      className="bg-zinc-50 border border-zinc-200 rounded-xl p-3.5 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-500">
                        <span className="font-mono font-semibold text-zinc-900">{arch.orderId}</span>
                        <span>{arch.orderCreatedAt ? formatDateTime(arch.orderCreatedAt) : '—'}</span>
                      </div>
                      <p className="text-zinc-700 font-medium">{arch.orderStatus}</p>
                      {arch.itemsPreview && (
                        <p className="text-zinc-500 line-clamp-2">{arch.itemsPreview}</p>
                      )}
                      <div className="pt-1 flex items-center justify-between text-zinc-900 font-mono font-bold">
                        <span>{formatRupees(arch.finalAmount)}</span>
                        <span className="uppercase text-[10px] text-zinc-500">
                          {arch.paymentStatus}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>

      {/* Desktop Orders View (>= 768px — untouched) */}
      <div className="hidden md:block max-w-6xl mx-auto px-4 sm:px-6 py-10 space-y-8">
      <div className="flex items-center gap-4 pb-6 border-b border-zinc-200">
        <BrandLogo className="h-14 w-auto rounded-lg" />
        <div>
          <p className="text-xs font-medium tracking-widest text-[#D97706]">{BRAND_NAME}</p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-zinc-900">
            My Orders
          </h1>
          {isCustomerAuthenticated && (
            <p className="text-xs text-zinc-600 mt-0.5">
              Customer: <strong className="text-zinc-900">{customerName || 'Customer'}</strong> ·{' '}
              <span className="font-mono">{verifiedPhone}</span> · Ordered{' '}
              <strong>{totalTimesOrdered} {totalTimesOrdered === 1 ? 'time' : 'times'}</strong>
            </p>
          )}
        </div>
      </div>

      {!isCustomerAuthenticated ? (
        <div className="bg-white border border-zinc-200 rounded-2xl p-10 text-center space-y-4">
          <Package className="w-10 h-10 text-[#D97706] mx-auto" />
          <h2 className="text-xl font-bold text-zinc-900">Sign In to View Your Orders</h2>
          <Link
            to="/login?redirect=/orders"
            className="inline-block px-6 py-3 bg-[#E88D14] text-black font-semibold text-sm rounded-lg"
          >
            Login with Mobile &amp; 4-Digit PIN
          </Link>
        </div>
      ) : orders.length === 0 && archivedOnlyOrders.length === 0 ? (
        <div className="bg-white border border-zinc-200 rounded-2xl p-12 text-center space-y-4">
          <Package className="w-10 h-10 text-zinc-400 mx-auto" />
          <h2 className="text-xl font-semibold text-zinc-900">No orders placed yet</h2>
          <Link
            to="/menu"
            className="inline-block px-5 py-2.5 bg-[#0A0A0B] text-white text-sm font-semibold rounded-lg"
          >
            Order from Menu
          </Link>
        </div>
      ) : (
        <div className="space-y-10">
          <section className="space-y-4">
            <h2 className="text-lg font-bold text-zinc-900">
              Current Orders ({currentOrders.length})
            </h2>
            {currentOrders.length === 0 ? (
              <p className="text-sm text-zinc-500">No active orders in progress.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {currentOrders.map((order) => (
                  <div
                    key={order.orderId}
                    className="bg-white border border-zinc-200 rounded-xl p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs text-zinc-500">
                        <span className="font-mono font-semibold text-zinc-900">{order.orderId}</span>
                        <span>{formatDateTime(order.createdAt)}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-bold text-[#D97706]">{order.status}</p>
                        {order.status === 'PENDING ADMIN APPROVAL' && (
                          <span className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                            Awaiting Kitchen Approval
                          </span>
                        )}
                        {order.refundStatus && (
                          <span className="text-[11px] font-medium text-red-800 bg-red-50 border border-red-200 px-2 py-0.5 rounded">
                            {order.refundStatus}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-600 line-clamp-2">{order.itemsPreview}</p>
                      {(order.spiceLevelLabel || order.cookingInstructions) && (
                        <div className="p-2 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-950 space-y-0.5">
                          {order.spiceLevelLabel && (
                            <p>
                              <span className="font-semibold">Spice:</span> {order.spiceLevelLabel}
                            </p>
                          )}
                          {order.cookingInstructions && (
                            <p className="break-words">
                              <span className="font-semibold">Cooking Note:</span>{' '}
                              {order.cookingInstructions}
                            </p>
                          )}
                        </div>
                      )}
                      <p className="text-[11px] text-zinc-500 truncate">
                        {order.fulfillmentType === 'collection'
                          ? 'Self-Collection'
                          : `${order.deliveryLocationName || 'Delivery'} · ${formatDeliveryModeLabel(order.deliveryMode)}`}
                      </p>
                      {typeof order.estimatedPrepMinutes === 'number' &&
                        order.estimatedPrepMinutes > 0 &&
                        order.status !== 'PAYMENT PENDING' &&
                        order.status !== 'PAYMENT FAILED' && (
                          <p className="text-[11px] font-medium text-amber-800">
                            Est. kitchen prep: {formatPrepTimeLabel(order.estimatedPrepMinutes)} (delivery separate)
                          </p>
                        )}
                      {order.hasPreOrderItems && order.preOrderDatesSummary && (
                        <p className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5 inline-block">
                          Pre-order Delivery: {order.preOrderDatesSummary}
                        </p>
                      )}
                      {order.rejectionReason && (
                        <p className="text-[11px] text-red-700">Reason: {order.rejectionReason}</p>
                      )}
                    </div>
                    <div className="pt-3 border-t border-zinc-100 flex items-center justify-between">
                      <div className="text-xs">
                        <span className="font-mono font-bold text-sm text-zinc-900">
                          {formatRupees(order.finalAmount)}
                        </span>
                        <span className="text-zinc-500 ml-2 uppercase">
                          Payment: {order.paymentStatus}
                        </span>
                      </div>
                      <Link
                        to={`/track/${order.orderId}`}
                        className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                          order.status === 'PAYMENT PENDING' ||
                          order.status === 'PAYMENT FAILED' ||
                          order.status === 'PAYMENT VERIFIED – ORDER UPDATE PENDING'
                            ? 'text-[#D97706] hover:text-zinc-900'
                            : 'text-zinc-900 hover:text-[#D97706]'
                        }`}
                      >
                        <span>
                          {order.status === 'PAYMENT VERIFIED – ORDER UPDATE PENDING'
                            ? 'Complete Order Sync'
                            : order.status === 'PAYMENT PENDING' || order.status === 'PAYMENT FAILED'
                              ? 'Verify / Retry Payment'
                              : 'Track Live'}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-4">
            <h2 className="text-lg font-bold text-zinc-900">
              Previous Orders ({pastOrders.length})
            </h2>
            {pastOrders.length === 0 ? (
              <p className="text-sm text-zinc-500">No completed orders yet.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {pastOrders.map((order) => (
                  <div
                    key={order.orderId}
                    className="bg-white border border-zinc-200 rounded-xl p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs text-zinc-500">
                        <span className="font-mono font-semibold text-zinc-900">{order.orderId}</span>
                        <span>{formatDateTime(order.createdAt)}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-zinc-900">{order.status}</p>
                        {order.refundStatus && (
                          <span className="text-[11px] font-medium text-red-800 bg-red-50 border border-red-200 px-2 py-0.5 rounded">
                            {order.refundStatus}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-600 line-clamp-2">{order.itemsPreview}</p>
                      {(order.spiceLevelLabel || order.cookingInstructions) && (
                        <div className="p-2 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-950 space-y-0.5">
                          {order.spiceLevelLabel && (
                            <p>
                              <span className="font-semibold">Spice:</span> {order.spiceLevelLabel}
                            </p>
                          )}
                          {order.cookingInstructions && (
                            <p className="break-words">
                              <span className="font-semibold">Cooking Note:</span>{' '}
                              {order.cookingInstructions}
                            </p>
                          )}
                        </div>
                      )}
                      {(order.festiveDiscountAmount || 0) > 0 && (
                        <p className="text-[11px] font-semibold text-emerald-700">
                          {order.festiveOfferName || 'Christmas & New Year Offer'} ({order.festiveDiscountPercent || 0}% OFF): −{formatRupees(order.festiveDiscountAmount || 0)}
                        </p>
                      )}
                      {order.hasPreOrderItems && order.preOrderDatesSummary && (
                        <p className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5 inline-block">
                          Pre-order Delivery: {order.preOrderDatesSummary}
                        </p>
                      )}
                      {order.rejectionReason && (
                        <p className="text-[11px] text-red-700">
                          Reason: {order.rejectionReason}{' '}
                          <Link to="/refund-policy" className="underline font-semibold text-[#D97706] ml-1">
                            Refund Policy
                          </Link>
                        </p>
                      )}
                    </div>
                    <div className="pt-3 border-t border-zinc-100 flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-bold text-sm text-zinc-900">
                        {formatRupees(order.finalAmount)}
                      </span>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          disabled={reorderingOrderId === order.orderId}
                          onClick={() => void handleOrderAgain(order.orderId)}
                          className="px-3.5 py-2 bg-[#E88D14] text-black rounded-lg inline-flex items-center gap-1.5 text-xs font-bold hover:bg-[#f39c25] transition-colors disabled:opacity-60"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>
                            {reorderingOrderId === order.orderId
                              ? 'Adding...'
                              : 'Order Again'}
                          </span>
                        </button>
                        <Link
                          to={`/track/${order.orderId}`}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-700 hover:text-[#D97706]"
                        >
                          <span>View Receipt</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </Link>
                      </div>
                    </div>
                    {reorderFeedback?.orderId === order.orderId && (
                      <div
                        className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                          reorderFeedback.addedNames.length > 0
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                            : 'bg-amber-50 border-amber-200 text-amber-950'
                        }`}
                      >
                        <p className="font-semibold flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>{reorderFeedback.message}</span>
                        </p>
                        {reorderFeedback.unavailableNames.length > 0 && (
                          <p className="text-[11px]">
                            Currently unavailable:{' '}
                            <strong>{reorderFeedback.unavailableNames.join(', ')}</strong>
                          </p>
                        )}
                        {reorderFeedback.addedNames.length > 0 && (
                          <Link
                            to="/cart"
                            className="inline-flex items-center gap-1.5 font-bold text-[#065f46] underline"
                          >
                            <ShoppingBag className="w-3.5 h-3.5" />
                            <span>View Cart</span>
                          </Link>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {archivedOnlyOrders.length > 0 && (
            <section className="space-y-4">
              <h2 className="text-lg font-bold text-zinc-900">
                Archived Order History ({archivedOnlyOrders.length})
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {archivedOnlyOrders.map((arch) => (
                  <div
                    key={arch.orderId}
                    className="bg-zinc-50 border border-zinc-200 rounded-xl p-5 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs text-zinc-500">
                        <span className="font-mono font-semibold text-zinc-900">{arch.orderId}</span>
                        <span>{arch.orderCreatedAt ? formatDateTime(arch.orderCreatedAt) : '—'}</span>
                      </div>
                      <p className="text-sm font-semibold text-zinc-900">{arch.orderStatus}</p>
                      {arch.itemsPreview && (
                        <p className="text-xs text-zinc-600 line-clamp-2">{arch.itemsPreview}</p>
                      )}
                    </div>
                    <div className="pt-3 border-t border-zinc-200 flex items-center justify-between text-xs">
                      <span className="font-mono font-bold text-sm text-zinc-900">
                        {formatRupees(arch.finalAmount)}
                      </span>
                      <span className="uppercase text-zinc-500 font-semibold">
                        Payment: {arch.paymentStatus}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
      </div>
    </>
  );
}
