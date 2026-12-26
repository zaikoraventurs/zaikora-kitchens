import { useState } from 'react';
import { ChefHat, ChevronDown, ChevronUp } from 'lucide-react';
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
  const [expanded, setExpanded] = useState(false);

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

  const previewText = paragraphs[0] || rawBody;
  const hasMoreContent = paragraphs.length > 1 || previewText.length > 120;
  const shortPreview =
    previewText.length > 120 ? `${previewText.slice(0, 118).trim()}...` : previewText;

  return (
    <div
      data-testid="fresh-prep-notice"
      className={`rounded-xl border border-amber-200/90 bg-gradient-to-br from-amber-50/90 via-orange-50/40 to-white ${
        compact ? 'p-3 space-y-1.5' : 'p-3.5 sm:p-4 space-y-2'
      }`}
    >
      <div className="flex items-start gap-2.5">
        <div className="p-1.5 rounded-lg bg-[#E88D14]/15 text-[#B45309] shrink-0 mt-0.5">
          <ChefHat className="w-4 h-4" />
        </div>
        <div className="space-y-1.5 min-w-0 flex-1">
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
            className={`space-y-1.5 text-zinc-700 leading-relaxed ${
              compact ? 'text-[11px]' : 'text-xs'
            }`}
          >
            {expanded || !hasMoreContent ? (
              paragraphs.map((para, idx) => {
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
              })
            ) : (
              <p>{shortPreview}</p>
            )}
          </div>
          {hasMoreContent && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              aria-expanded={expanded}
              data-testid="fresh-prep-toggle"
              className="inline-flex items-center gap-1 text-[11px] font-bold text-[#B45309] hover:text-[#92400E] transition-colors pt-0.5"
            >
              <span>{expanded ? 'Read Less' : 'Read More'}</span>
              {expanded ? (
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
