import type { CartItem, FoodMenuItem, SpiceLevel } from '../types/index.ts';

export const DEFAULT_SPICE_LEVEL: SpiceLevel = 'chefs_standard';
export const COOKING_INSTRUCTIONS_MAX_LENGTH = 400;

export interface SpiceLevelOption {
  value: SpiceLevel;
  label: string;
  shortLabel: string;
  description: string;
}

export const SPICE_LEVEL_OPTIONS: readonly SpiceLevelOption[] = [
  {
    value: 'non_spicy',
    label: 'Non-Spicy — No added heat',
    shortLabel: 'Non-Spicy',
    description: 'Zero added chilli heat',
  },
  {
    value: 'mild_spicy',
    label: '🌶️ Mild Spicy',
    shortLabel: '🌶️ Mild Spicy',
    description: 'Gentle warmth',
  },
  {
    value: 'medium_spicy',
    label: '🌶️🌶️ Medium Spicy',
    shortLabel: '🌶️🌶️ Medium Spicy',
    description: 'Balanced kick',
  },
  {
    value: 'extra_spicy',
    label: '🌶️🌶️🌶️ Extra Spicy',
    shortLabel: '🌶️🌶️🌶️ Extra Spicy',
    description: 'Bold fiery heat',
  },
  {
    value: 'chefs_standard',
    label: "Chef's Standard (Regular Taste)",
    shortLabel: "Chef's Standard",
    description: 'Original kitchen recipe',
  },
];

const SPICE_LEVEL_MAP = new Map<string, string>(
  SPICE_LEVEL_OPTIONS.map((opt) => [opt.value, opt.label])
);

export function isValidSpiceLevel(value: unknown): value is SpiceLevel {
  return typeof value === 'string' && SPICE_LEVEL_MAP.has(value);
}

export function getSpiceLevelLabel(value?: string | null): string {
  if (!value) return '';
  return SPICE_LEVEL_MAP.get(value) || '';
}

const SWEET_KEYWORDS = [
  'dessert',
  'cake',
  'sweet',
  'halwa',
  'firni',
  'mithai',
  'brownie',
  'bento',
  'truffle',
  'lava',
  'sicle',
];

export function isSpiceEligibleItem(item: {
  productType?: string;
  category?: string;
  categories?: string[];
  name?: string;
}): boolean {
  if (item.productType === 'cake') return false;
  const haystacks = [
    item.category || '',
    ...(Array.isArray(item.categories) ? item.categories : []),
    item.name || '',
  ]
    .join(' ')
    .toLowerCase();
  return !SWEET_KEYWORDS.some((kw) => haystacks.includes(kw));
}

export function hasSpiceEligibleItems(cart: CartItem[], foodMenu: FoodMenuItem[]): boolean {
  if (!Array.isArray(cart) || cart.length === 0) return false;
  const foodById = new Map(foodMenu.map((item) => [item.id, item]));
  return cart.some((cartItem) => {
    if (cartItem.productType === 'cake') return false;
    const live = foodById.get(cartItem.productId);
    return isSpiceEligibleItem({
      productType: cartItem.productType,
      category: live?.category,
      categories: live?.categories,
      name: live?.name || cartItem.name,
    });
  });
}
