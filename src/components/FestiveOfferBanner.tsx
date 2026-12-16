import { Sparkles, Truck } from 'lucide-react';
import { formatDeliveryDateDisplay, formatRupees, isOfferActiveInIST } from '../lib/pricing';
import type { AutomaticOfferConfig } from '../types';

interface FestiveOfferBannerProps {
  offer: AutomaticOfferConfig;
  compact?: boolean;
  className?: string;
}

export function FestiveOfferBanner({
  offer,
  compact = false,
  className = '',
}: FestiveOfferBannerProps) {
  if (!isOfferActiveInIST(offer)) {
    return null;
  }

  const sortedTiers = [...(offer.tiers || [])]
    .filter((t) => t.minSubtotal > 0 && t.discountPercent > 0)
    .sort((a, b) => a.minSubtotal - b.minSubtotal);

  if (sortedTiers.length === 0) {
    return null;
  }

  const validUntilText = formatDeliveryDateDisplay(offer.endDate);

  return (
    <div
      className={`overflow-hidden rounded-2xl border border-amber-200/80 bg-gradient-to-r from-[#2D1A12] via-[#4A2616] to-[#2D1A12] text-amber-50 shadow-sm ${
        compact ? 'px-3.5 py-3' : 'px-5 py-4'
      } ${className}`}
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-400/20 text-amber-300 ring-1 ring-amber-300/30">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-amber-300">
              {offer.name.toUpperCase()}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm font-medium text-white">
              {sortedTiers.map((tier) => (
                <span key={tier.id}>
                  Get <strong className="text-amber-300">{tier.discountPercent}% OFF</strong> on orders of{' '}
                  {formatRupees(tier.minSubtotal)} and above.
                </span>
              ))}
            </div>
            {offer.freeChargesEnabled && (
              <p className="mt-1 inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                <Truck className="h-3.5 w-3.5 shrink-0" />
                Orders above {formatRupees(offer.freeChargesThreshold)} also get FREE delivery &amp; ₹0 packaging charges.
              </p>
            )}
            <p className="mt-1 text-[11px] text-amber-100/80">
              {offer.bannerMessage || 'No coupon required. Automatic savings on every eligible order.'}
              {validUntilText ? ` Valid until ${validUntilText}.` : ''}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
