import { Flame, MessageSquareText } from 'lucide-react';
import {
  COOKING_INSTRUCTIONS_MAX_LENGTH,
  SPICE_LEVEL_OPTIONS,
} from '../lib/cookingPreferences';
import type { SpiceLevel } from '../types';

interface CookingPreferencesSectionProps {
  spiceLevel: SpiceLevel;
  onSpiceLevelChange: (level: SpiceLevel) => void;
  cookingInstructions: string;
  onCookingInstructionsChange: (value: string) => void;
  showSpiceLevels: boolean;
  disabled?: boolean;
  compact?: boolean;
}

export function CookingPreferencesSection({
  spiceLevel,
  onSpiceLevelChange,
  cookingInstructions,
  onCookingInstructionsChange,
  showSpiceLevels,
  disabled = false,
  compact = false,
}: CookingPreferencesSectionProps) {
  return (
    <section
      aria-label="Cooking Preferences"
      data-testid="cooking-preferences-section"
      className={`zk-cooking-prefs bg-white border border-zinc-200 rounded-xl ${
        compact ? 'p-4 space-y-3.5' : 'p-5 sm:p-6 space-y-4'
      }`}
    >
      <div className="space-y-1 border-b border-zinc-100 pb-2.5">
        <div className="flex items-center gap-2">
          <Flame className={`${compact ? 'w-4 h-4' : 'w-5 h-5'} text-[#D97706] shrink-0`} />
          <h2 className={`${compact ? 'text-sm' : 'text-base sm:text-lg'} font-bold text-zinc-900`}>
            Cooking Preferences
          </h2>
        </div>
        <p className={`${compact ? 'text-[11px]' : 'text-xs sm:text-sm'} text-zinc-600`}>
          Customize your meal according to your taste.
        </p>
      </div>

      {showSpiceLevels ? (
        <div className="space-y-2">
          <p className={`${compact ? 'text-xs' : 'text-xs sm:text-sm'} font-semibold text-zinc-800`}>
            Spice Level (applies to savoury food items only)
          </p>
          <div
            role="radiogroup"
            aria-label="Select Spice Level"
            className={`grid gap-2 ${compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}
          >
            {SPICE_LEVEL_OPTIONS.map((opt) => {
              const selected = spiceLevel === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={disabled}
                  onClick={() => onSpiceLevelChange(opt.value)}
                  data-testid={`spice-option-${opt.value}`}
                  className={`zk-spice-option text-left rounded-xl border transition-all disabled:opacity-60 flex items-center gap-2.5 ${
                    compact ? 'min-h-[44px] px-3 py-2.5' : 'px-3.5 py-2.5'
                  } ${
                    selected
                      ? 'zk-spice-option-selected border-[#E88D14] bg-amber-50/70 ring-1 ring-[#E88D14]/40'
                      : 'border-zinc-200 bg-white hover:border-[#E88D14]/60'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                      selected ? 'border-[#E88D14]' : 'border-zinc-400'
                    }`}
                  >
                    {selected && <span className="w-2 h-2 rounded-full bg-[#E88D14]" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs sm:text-sm font-semibold text-zinc-900 leading-snug">
                      {opt.label}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="p-3 rounded-lg bg-zinc-50 border border-zinc-200 text-xs text-zinc-600">
          Spice level options apply only to savoury food items, not desserts, cakes, or sweet products.
        </div>
      )}

      <div className="space-y-1.5 pt-1">
        <label
          htmlFor={compact ? 'm-cooking-instructions' : 'cooking-instructions'}
          className={`flex items-center gap-1.5 ${
            compact ? 'text-xs' : 'text-xs sm:text-sm'
          } font-semibold text-zinc-800`}
        >
          <MessageSquareText className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
          <span>Additional Cooking Instructions</span>
          <span className="text-[11px] font-normal text-zinc-500">(Optional)</span>
        </label>
        <textarea
          id={compact ? 'm-cooking-instructions' : 'cooking-instructions'}
          rows={3}
          disabled={disabled}
          maxLength={COOKING_INSTRUCTIONS_MAX_LENGTH}
          value={cookingInstructions}
          onChange={(e) => onCookingInstructionsChange(e.target.value)}
          placeholder="E.g. Less oil, thin-crust pizza, no spicy chutney, less salt..."
          data-testid="cooking-instructions-input"
          className="w-full min-h-[96px] px-3.5 py-2.5 border border-zinc-300 rounded-xl text-base sm:text-sm leading-relaxed resize-y focus:outline-none focus:border-[#E88D14]"
        />
        <div className="flex items-start justify-between gap-3">
          <p className="text-[11px] sm:text-xs text-zinc-500 leading-snug">
            We will do our best to accommodate your cooking preferences.
          </p>
          <span className="text-[11px] font-mono tabular-nums text-zinc-500 shrink-0">
            {cookingInstructions.length}/{COOKING_INSTRUCTIONS_MAX_LENGTH}
          </span>
        </div>
      </div>
    </section>
  );
}
