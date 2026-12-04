import type { PrepCalculationMethod } from '../types/index.ts';

export const MIN_PREP_MINUTES = 1;
export const MAX_PREP_MINUTES = 1440;
export const DEFAULT_PREP_BUFFER_MINUTES = 10;

export const PREP_TIME_PRESETS: ReadonlyArray<{ minutes: number; shortLabel: string; label: string }> = [
  { minutes: 10, shortLabel: '10m', label: '10 min (Fast)' },
  { minutes: 15, shortLabel: '15m', label: '15 min' },
  { minutes: 30, shortLabel: '30m', label: '30 min' },
  { minutes: 45, shortLabel: '45m', label: '45 min' },
  { minutes: 60, shortLabel: '1 hr', label: '60 min (1 hr)' },
  { minutes: 120, shortLabel: '2 hrs', label: '120 min (2 hrs)' },
  { minutes: 180, shortLabel: '3 hrs', label: '180 min (3 hrs)' },
  { minutes: 300, shortLabel: '5 hrs', label: '300 min (5 hrs)' },
];

export type PrepValidationResult =
  | { valid: true; minutes: number }
  | { valid: false; error: string };

export function validatePrepTimeMinutes(value: unknown): PrepValidationResult {
  if (value === null || value === undefined || String(value).trim() === '') {
    return { valid: false, error: 'Preparation time (in minutes) is required.' };
  }
  const num = Number(value);
  if (!Number.isFinite(num) || !Number.isInteger(num)) {
    return { valid: false, error: 'Preparation time must be a whole number of minutes.' };
  }
  if (num < MIN_PREP_MINUTES) {
    return { valid: false, error: `Preparation time must be at least ${MIN_PREP_MINUTES} minute.` };
  }
  if (num > MAX_PREP_MINUTES) {
    return { valid: false, error: `Preparation time cannot exceed ${MAX_PREP_MINUTES} minutes (24 hours).` };
  }
  return { valid: true, minutes: num };
}

export function sanitizePrepMinutes(value: unknown, fallback = 30): number {
  const num = Math.round(Number(value));
  if (!Number.isFinite(num) || num < MIN_PREP_MINUTES) {
    return Math.max(MIN_PREP_MINUTES, Math.min(MAX_PREP_MINUTES, Math.round(fallback) || 30));
  }
  return Math.min(MAX_PREP_MINUTES, num);
}

export function formatPrepTimeLabel(minutes: number): string {
  const mins = sanitizePrepMinutes(minutes, 30);
  if (mins < 60) {
    return `${mins} min`;
  }
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  if (rem === 0) {
    return `${mins} min (${hrs} ${hrs === 1 ? 'hr' : 'hrs'})`;
  }
  return `${mins} min (${hrs}h ${rem}m)`;
}

export function normalizePrepCalculationMethod(value: unknown): PrepCalculationMethod {
  if (value === 'sum' || value === 'max_plus_buffer') return value;
  return 'max';
}

export function calculateCartPrepTime(
  items: Array<{ prepTimeMinutes?: number; quantity?: number }>,
  options?: {
    method?: PrepCalculationMethod;
    bufferMinutes?: number;
    fallbackMinutes?: number;
  }
): {
  estimatedMinutes: number;
  method: PrepCalculationMethod;
  itemPrepTimes: number[];
  breakdownNote: string;
} {
  const method = normalizePrepCalculationMethod(options?.method);
  const fallback = sanitizePrepMinutes(options?.fallbackMinutes, 30);
  const buffer = Math.max(0, Math.min(240, Math.round(Number(options?.bufferMinutes ?? DEFAULT_PREP_BUFFER_MINUTES) || 0)));

  if (!items || items.length === 0) {
    return {
      estimatedMinutes: fallback,
      method,
      itemPrepTimes: [],
      breakdownNote: `Kitchen preparation estimate: ${formatPrepTimeLabel(fallback)}`,
    };
  }

  const itemPrepTimes = items.map((item) => sanitizePrepMinutes(item.prepTimeMinutes, fallback));
  const maxItemPrep = Math.max(...itemPrepTimes);

  let estimatedMinutes = maxItemPrep;
  let breakdownNote = '';

  if (method === 'sum') {
    const summed = items.reduce((acc, item, idx) => {
      const qty = Math.max(1, Math.min(100, Math.round(Number(item.quantity ?? 1) || 1)));
      return acc + itemPrepTimes[idx] * qty;
    }, 0);
    estimatedMinutes = Math.max(MIN_PREP_MINUTES, Math.min(MAX_PREP_MINUTES, summed));
    breakdownNote = `Combined item preparation estimate: ${formatPrepTimeLabel(estimatedMinutes)} (delivery time separate)`;
  } else if (method === 'max_plus_buffer') {
    const totalLineUnits = items.reduce(
      (sum, item) => sum + Math.max(1, Math.round(Number(item.quantity ?? 1) || 1)),
      0
    );
    const appliedBuffer = totalLineUnits > 1 ? buffer : 0;
    estimatedMinutes = Math.max(MIN_PREP_MINUTES, Math.min(MAX_PREP_MINUTES, maxItemPrep + appliedBuffer));
    breakdownNote =
      appliedBuffer > 0
        ? `Estimated kitchen prep: ${formatPrepTimeLabel(estimatedMinutes)} (longest item ${maxItemPrep} min + ${appliedBuffer} min multi-item buffer; delivery time separate)`
        : `Estimated kitchen prep: ${formatPrepTimeLabel(estimatedMinutes)} (delivery time separate)`;
  } else {
    estimatedMinutes = maxItemPrep;
    breakdownNote = `Estimated kitchen prep: ${formatPrepTimeLabel(estimatedMinutes)} based on items in cart (delivery time separate)`;
  }

  return {
    estimatedMinutes,
    method,
    itemPrepTimes,
    breakdownNote,
  };
}
