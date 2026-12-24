import { useEffect, useState } from 'react';
import { CheckCircle2, Gift, Sparkles } from 'lucide-react';
import { evaluateAutomaticOffer, formatRupees, getOfferNextBoundaryMs } from '../lib/pricing';
import type { AutomaticOfferConfig } from '../types';

interface FestiveOfferProgressBarProps {
  effectiveSubtotal: number;
  offer: AutomaticOfferConfig;
  compact?: boolean;
  className?: string;
}

const MAX_TIMEOUT_MS = 2_147_000_000;

export function FestiveOfferProgressBar({
  effectiveSubtotal,
  offer,
  compact = false,
  className = '',
}: FestiveOfferProgressBarProps) {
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

  const evaluation = evaluateAutomaticOffer(effectiveSubtotal, offer, nowMs);
  const showOffer = evaluation.isActive && evaluation.sortedTiers.length > 0;

  if (!showOffer) {
    return null;
  }

  const maxTarget = Math.max(
    evaluation.sortedTiers[evaluation.sortedTiers.length - 1].minSubtotal,
    1
  );

  const progressPct = Math.min(100, Math.max(0, (effectiveSubtotal / maxTarget) * 100));
  const isTopUnlocked = Boolean(evaluation.activeTier && !evaluation.nextTier);

  return (
    <div
      className={`rounded-2xl border ${
        isTopUnlocked
          ? 'border-emerald-200 bg-emerald-50/75'
          : 'border-amber-200/80 bg-gradient-to-br from-amber-50/90 via-white to-emerald-50/50'
      } ${compact ? 'p-3.5' : 'p-4 sm:p-5'} shadow-sm ${className}`}
    >
      {/* Top Status & Dynamic Nudge */}
      <div className="flex items-start gap-2.5">
        <div
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
            evaluation.discountAmount > 0
              ? 'bg-emerald-600 text-white'
              : 'bg-amber-500 text-white'
          }`}
        >
          {isTopUnlocked ? (
            <Sparkles className="h-4 w-4" />
          ) : evaluation.discountAmount > 0 ? (
            <CheckCircle2 className="h-4 w-4" />
          ) : (
            <Gift className="h-4 w-4" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-amber-800">
              {evaluation.offerName}
            </p>
            {evaluation.discountAmount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                Saving {formatRupees(evaluation.discountAmount)} ({evaluation.discountPercent}% OFF)
              </span>
            )}
          </div>
          <p className="mt-0.5 text-sm font-semibold leading-snug text-stone-900">
            {evaluation.message}
          </p>
        </div>
      </div>

      {/* Progress Track */}
      <div className="mt-3.5">
        <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-stone-200/80">
          <div
            className={`h-full rounded-full transition-all duration-500 ease-out ${
              evaluation.discountAmount > 0
                ? 'bg-gradient-to-r from-emerald-500 to-emerald-600'
                : 'bg-gradient-to-r from-amber-500 to-orange-500'
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {/* Milestones */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          {evaluation.sortedTiers.map((tier) => {
            const unlocked = effectiveSubtotal >= tier.minSubtotal;
            return (
              <div
                key={tier.id}
                className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${
                  unlocked ? 'text-emerald-700' : 'text-stone-500'
                }`}
              >
                <CheckCircle2
                  className={`h-3.5 w-3.5 shrink-0 ${
                    unlocked ? 'text-emerald-600' : 'text-stone-300'
                  }`}
                />
                <span>
                  {formatRupees(tier.minSubtotal)} –{' '}
                  {unlocked
                    ? `${tier.discountPercent}% OFF Unlocked`
                    : `Unlock ${tier.discountPercent}% OFF`}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
