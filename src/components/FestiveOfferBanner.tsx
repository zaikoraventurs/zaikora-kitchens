import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import {
  formatOfferExpiryShort,
  formatRupees,
  getOfferNextBoundaryMs,
  isOfferActiveInIST,
} from '../lib/pricing';
import type { AutomaticOfferConfig } from '../types';

interface FestiveOfferBannerProps {
  offer: AutomaticOfferConfig;
  compact?: boolean;
  className?: string;
}

const MAX_TIMEOUT_MS = 2_147_000_000;

export function FestiveOfferBanner({
  offer,
  compact = false,
  className = '',
}: FestiveOfferBannerProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const nextBoundary = getOfferNextBoundaryMs(offer, Date.now());
    if (nextBoundary === null) return;
    const delay = Math.max(0, nextBoundary - Date.now());
    if (delay > MAX_TIMEOUT_MS) return;
    const timer = window.setTimeout(() => {
      setNowMs(Date.now());
    }, delay + 50);
    return () => window.clearTimeout(timer);
  }, [offer, nowMs]);

  if (!isOfferActiveInIST(offer, nowMs)) {
    return null;
  }

  const sortedTiers = [...(offer.tiers || [])]
    .filter((t) => t.minSubtotal > 0 && t.discountPercent > 0)
    .sort((a, b) => a.minSubtotal - b.minSubtotal);

  if (sortedTiers.length === 0) {
    return null;
  }

  const headline = offer.name.replace(/\s+offer$/i, '').trim().toUpperCase();
  const validUntilShort = formatOfferExpiryShort(offer.endDate);
  const singleTier = sortedTiers.length === 1 ? sortedTiers[0] : null;
  const thresholdLabel = (minSubtotal: number) =>
    minSubtotal > 1 ? `above ${formatRupees(minSubtotal - 1)}` : `of ${formatRupees(minSubtotal)} or more`;

  return (
    <div
      className={`overflow-hidden rounded-2xl border border-sky-200/35 bg-gradient-to-r from-[#07162b]/95 via-[#0d2747]/95 to-[#07162b]/95 text-white shadow-[0_10px_30px_rgba(3,12,28,0.35)] backdrop-blur-md ${
        compact ? 'px-4 py-3.5' : 'px-6 py-5 sm:px-8 sm:py-6'
      } ${className}`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-sky-300/35 bg-sky-300/15 text-sky-200 shadow-inner">
            <Sparkles className="h-5 w-5" />
          </div>
          <div className="min-w-0 space-y-1">
            <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-sky-200">
              {headline}
            </p>
            {singleTier ? (
              <>
                <p
                  className={`font-extrabold tracking-tight text-white ${
                    compact ? 'text-xl' : 'text-2xl sm:text-3xl'
                  }`}
                >
                  FLAT {singleTier.discountPercent}% OFF
                </p>
                <p className="text-xs sm:text-sm font-medium text-sky-50">
                  On food orders {thresholdLabel(singleTier.minSubtotal)}
                </p>
              </>
            ) : (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm font-semibold text-white">
                {sortedTiers.map((tier) => (
                  <span key={tier.id}>
                    <strong className="text-sky-200">FLAT {tier.discountPercent}% OFF</strong> on food
                    orders {thresholdLabel(tier.minSubtotal)}
                  </span>
                ))}
              </div>
            )}
            <p className="text-[11px] sm:text-xs text-sky-100/85">
              {offer.bannerMessage || 'No coupon required. Discount applied automatically.'}
            </p>
            {validUntilShort && (
              <p className="text-[11px] font-semibold text-sky-200/95">
                Valid until {validUntilShort}.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
