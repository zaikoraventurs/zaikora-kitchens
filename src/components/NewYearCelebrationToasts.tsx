import { useEffect, useRef, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  FIREWORK_EVENT_NAME,
  hasCelebratedCurrentDiscount,
  setCelebratedCurrentDiscount,
  triggerDiscountUnlockedFirework,
  type FireworkEventDetail,
} from '../lib/fireworkEvents';
import { calculatePriceBreakdown, formatRupees, isOfferActiveInIST } from '../lib/pricing';
import { isSeasonalNewYearActive } from '../lib/seasonalWinter';

interface CelebrationNotice {
  id: number;
  kind: 'discount-unlocked' | 'order-confirmed';
  savedAmount?: number;
  orderId?: string;
}

/**
 * Lightweight, non-blocking floating celebration notices for New Year 2027.
 * - Watches existing calculatePriceBreakdown() discount eligibility and triggers
 *   the "Congratulations! You've unlocked 10% OFF!" celebration ONCE when the
 *   existing automatic offer becomes newly applicable (never on refresh).
 * - Displays "Happy New Year 2027! / Thank you for choosing ZAIKORA KITCHENS!"
 *   strictly after server payment verification confirms an order.
 * - Outer overlay is pointer-events-none so buttons, cart totals, forms, and
 *   payments are never obstructed.
 */
export function NewYearCelebrationToasts() {
  const { cart, appliedCoupon, settings, checkoutCharges, automaticOffer } = useApp();
  const [notice, setNotice] = useState<CelebrationNotice | null>(null);
  const dismissTimerRef = useRef<number | null>(null);
  const prevDiscountRef = useRef<number | null>(null);

  const showNotice = (next: Omit<CelebrationNotice, 'id'>, durationMs: number) => {
    if (dismissTimerRef.current !== null) {
      window.clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
    setNotice({ ...next, id: Date.now() });
    dismissTimerRef.current = window.setTimeout(() => {
      setNotice(null);
      dismissTimerRef.current = null;
    }, durationMs);
  };

  useEffect(() => {
    return () => {
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
      }
    };
  }, []);

  // Listen for confirmed order celebrations dispatched strictly after server payment verification
  useEffect(() => {
    const onFirework = (ev: Event) => {
      const detail = (ev as CustomEvent<FireworkEventDetail>).detail;
      if (!detail || !isSeasonalNewYearActive()) return;
      if (detail.kind === 'order-confirmed') {
        showNotice(
          {
            kind: 'order-confirmed',
            orderId: detail.orderId,
          },
          6500
        );
      }
    };
    window.addEventListener(FIREWORK_EVENT_NAME, onFirework);
    return () => window.removeEventListener(FIREWORK_EVENT_NAME, onFirework);
  }, []);

  // Detect newly unlocked existing automatic 10% offer (never loops on refresh; auto-stops after 1 Jan 2027)
  const breakdown = calculatePriceBreakdown(
    cart,
    appliedCoupon,
    'delivery',
    settings,
    checkoutCharges,
    undefined,
    automaticOffer
  );
  const offerActiveNow = isSeasonalNewYearActive() && isOfferActiveInIST(automaticOffer);
  const autoDiscount = offerActiveNow && breakdown.festiveDiscountPercent > 0
    ? breakdown.festiveDiscountAmount
    : 0;

  useEffect(() => {
    if (!offerActiveNow) {
      prevDiscountRef.current = 0;
      setCelebratedCurrentDiscount(false);
      return;
    }

    const prev = prevDiscountRef.current;
    prevDiscountRef.current = autoDiscount;

    if (autoDiscount <= 0) {
      // Customer dropped below minimum order or emptied cart — clear flag so future re-unlock celebrates once
      setCelebratedCurrentDiscount(false);
      return;
    }

    // Only celebrate when transitioning from ineligible (0) -> eligible (>0), OR fresh unlock not yet celebrated in session
    const newlyUnlocked = prev === 0 || (prev === null && !hasCelebratedCurrentDiscount());
    if (newlyUnlocked && !hasCelebratedCurrentDiscount()) {
      setCelebratedCurrentDiscount(true);
      triggerDiscountUnlockedFirework(autoDiscount);
      showNotice(
        {
          kind: 'discount-unlocked',
          savedAmount: autoDiscount,
        },
        5200
      );
    }
  }, [autoDiscount, offerActiveNow]);

  if (!notice || !isSeasonalNewYearActive()) return null;

  return (
    <div
      aria-live="polite"
      data-testid={`ny-celebration-toast-${notice.kind}`}
      className="fixed inset-x-0 top-20 md:top-20 z-[48] flex justify-center px-3 pointer-events-none select-none"
    >
      <div className="pointer-events-auto w-full max-w-md rounded-2xl border border-[#E8C87A]/55 bg-[#05142b]/95 px-4 py-3.5 text-white shadow-[0_14px_40px_rgba(0,8,24,0.58)] backdrop-blur-md">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E8C87A]/45 bg-[#E8C87A]/15 text-[#F5DCA0]">
            <Sparkles className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0 flex-1 space-y-0.5">
            {notice.kind === 'discount-unlocked' ? (
              <>
                <p className="text-sm font-bold leading-snug text-[#F5DCA0]">
                  Congratulations! You&apos;ve unlocked 10% OFF!
                </p>
                <p className="text-xs text-sky-100/90">
                  You saved{' '}
                  <strong className="font-bold text-white">
                    {formatRupees(notice.savedAmount ?? 0)}
                  </strong>{' '}
                  on your eligible order.
                </p>
              </>
            ) : (
              <>
                <p className="text-sm font-bold leading-snug text-[#F5DCA0]">
                  Happy New Year 2027!
                </p>
                <p className="text-xs font-medium text-white">
                  Thank you for choosing ZAIKORA KITCHENS!
                </p>
                {notice.orderId && (
                  <p className="text-[11px] font-mono text-sky-200/85">
                    Order confirmed: {notice.orderId}
                  </p>
                )}
              </>
            )}
          </div>
          <button
            type="button"
            aria-label="Dismiss message"
            onClick={() => setNotice(null)}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-sky-200/80 hover:bg-white/10 hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
