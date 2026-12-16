import React from 'react';
import { ChefHat } from 'lucide-react';
import {
  DEFAULT_CHECKOUT_NOTICE_BODY,
  DEFAULT_CHECKOUT_NOTICE_HEADING,
} from '../data/catalog';
import type { RestaurantSettings } from '../types';

interface FreshPrepNoticeProps {
  settings: RestaurantSettings;
  compact?: boolean;
}

export function FreshPrepNotice({ settings, compact = false }: FreshPrepNoticeProps) {
  if (settings.checkoutNoticeEnabled === false) {
    return null;
  }

  const heading = (settings.checkoutNoticeHeading || DEFAULT_CHECKOUT_NOTICE_HEADING).trim();
  const rawBody = (settings.checkoutNoticeBody || DEFAULT_CHECKOUT_NOTICE_BODY).trim();
  if (!heading && !rawBody) {
    return null;
  }

  const paragraphs = rawBody
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  return (
    <div
      className={`rounded-xl border border-amber-200/90 bg-gradient-to-br from-amber-50/90 via-orange-50/40 to-white ${
        compact ? 'p-3.5 space-y-2' : 'p-4 sm:p-5 space-y-2.5'
      }`}
    >
      <div className="flex items-start gap-2.5">
        <div className="p-2 rounded-lg bg-[#E88D14]/15 text-[#B45309] shrink-0 mt-0.5">
          <ChefHat className={compact ? 'w-4 h-4' : 'w-4.5 h-4.5'} />
        </div>
        <div className="space-y-2 min-w-0">
          {heading && (
            <h4
              className={`font-bold text-zinc-900 leading-snug ${
                compact ? 'text-xs' : 'text-sm'
              }`}
            >
              {heading}
            </h4>
          )}
          <div
            className={`space-y-2 text-zinc-700 leading-relaxed ${
              compact ? 'text-[11px]' : 'text-xs'
            }`}
          >
            {paragraphs.map((para, idx) => {
              const isClosingTagline =
                idx === paragraphs.length - 1 &&
                paragraphs.length > 1 &&
                para.length <= 80;
              if (isClosingTagline) {
                return (
                  <p key={idx} className="font-bold text-[#92400E] pt-0.5">
                    {para}
                  </p>
                );
              }
              return <p key={idx}>{para}</p>;
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
