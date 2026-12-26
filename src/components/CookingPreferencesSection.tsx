import { Flame, MessageSquareText } from 'lucide-react';
import { COOKING_INSTRUCTIONS_MAX_LENGTH } from '../lib/cookingPreferences';
import type { SpiceLevel } from '../types';

const SPICE_DROPDOWN_OPTIONS: ReadonlyArray<{ value: SpiceLevel; label: string }> = [
  { value: 'chefs_standard', label: "Chef's Standard – Default" },
  { value: 'non_spicy', label: 'Non-Spicy' },
  { value: 'mild_spicy', label: 'Mild Spicy' },
  { value: 'medium_spicy', label: 'Medium Spicy' },
  { value: 'extra_spicy', label: 'Extra Spicy' },
];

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
  const selectId = compact ? 'm-spice-level-select' : 'spice-level-select';
  const textareaId = compact ? 'm-cooking-instructions' : 'cooking-instructions';

  return (
    <section
      aria-label="Cooking Preferences"
      data-testid="cooking-preferences-section"
      className={`zk-cooking-prefs bg-white border border-zinc-200 rounded-xl ${
        compact ? 'p-3.5 space-y-2.5' : 'p-4 sm:p-5 space-y-3'
      }`}
    >
      <div className="space-y-0.5 border-b border-zinc-100 pb-2">
        <div className="flex items-center gap-2">
          <Flame className={`${compact ? 'w-4 h-4' : 'w-4.5 h-4.5'} text-[#D97706] shrink-0`} />
          <h2 className={`${compact ? 'text-sm' : 'text-base'} font-bold text-zinc-900`}>
            Cooking Preferences
          </h2>
        </div>
        <p className={`${compact ? 'text-[11px]' : 'text-xs'} text-zinc-600`}>
          Customize your meal according to your taste.
        </p>
      </div>

      {showSpiceLevels ? (
        <div className="space-y-1">
          <label
            htmlFor={selectId}
            className="block text-xs font-semibold text-zinc-800"
          >
            Spice Level (savoury food items only)
          </label>
          <select
            id={selectId}
            value={spiceLevel}
            disabled={disabled}
            onChange={(e) => onSpiceLevelChange(e.target.value as SpiceLevel)}
            data-testid="spice-level-dropdown"
            className="w-full min-h-[42px] px-3 py-2 bg-white border border-zinc-300 rounded-xl text-base sm:text-sm font-medium text-zinc-900 focus:outline-none focus:border-[#E88D14] disabled:bg-zinc-100 disabled:opacity-60"
          >
            {SPICE_DROPDOWN_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <div className="p-2.5 rounded-lg bg-zinc-50 border border-zinc-200 text-xs text-zinc-600">
          Spice level options apply only to savoury food items, not desserts, cakes, or sweet products.
        </div>
      )}

      <div className="space-y-1">
        <label
          htmlFor={textareaId}
          className="flex items-center gap-1.5 text-xs font-semibold text-zinc-800"
        >
          <MessageSquareText className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
          <span>Additional Cooking Instructions</span>
          <span className="text-[11px] font-normal text-zinc-500">(Optional)</span>
        </label>
        <textarea
          id={textareaId}
          rows={2}
          disabled={disabled}
          maxLength={COOKING_INSTRUCTIONS_MAX_LENGTH}
          value={cookingInstructions}
          onChange={(e) => onCookingInstructionsChange(e.target.value)}
          placeholder="E.g. Less oil, thin-crust pizza, no spicy chutney, less salt..."
          data-testid="cooking-instructions-input"
          className="w-full min-h-[72px] px-3 py-2 border border-zinc-300 rounded-xl text-base sm:text-sm leading-relaxed resize-y focus:outline-none focus:border-[#E88D14]"
        />
        <div className="flex items-start justify-between gap-2">
          <p className="text-[11px] text-zinc-500 leading-snug">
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
