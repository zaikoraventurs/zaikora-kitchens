import {
  AUTO_DISCOUNT_PER_ITEM,
  PARTY_CAKE_WHATSAPP_MESSAGE,
  buildFallbackCheckoutCharges,
  normalizeCheckoutCharge,
} from '../data/catalog.ts';
import type {
  AppliedOrderCharge,
  AutomaticOfferConfig,
  AutomaticOfferTier,
  CartItem,
  CheckoutChargeRecord,
  CouponRecord,
  FulfillmentType,
  RestaurantSettings,
} from '../types/index.ts';

export function getDisplayedPrice(originalPrice: number, eligibleForAutoDiscount: boolean): number {
  const base = Math.round(originalPrice);
  return eligibleForAutoDiscount ? base + AUTO_DISCOUNT_PER_ITEM : base;
}

export interface CheckoutChargesSummary {
  appliedCharges: AppliedOrderCharge[];
  deliveryCharge: number;
  handlingCharge: number;
  additionalChargesTotal: number;
  chargesTotal: number;
}

export interface AutomaticOfferEvaluation {
  isActive: boolean;
  offerId: string;
  offerName: string;
  discountPercent: number;
  discountAmount: number;
  activeTier: AutomaticOfferTier | null;
  nextTier: AutomaticOfferTier | null;
  remainingToNextTier: number;
  freeChargesEnabled: boolean;
  freeChargesThreshold: number;
  freeChargesUnlocked: boolean;
  remainingForFreeCharges: number;
  allowCouponStacking: boolean;
  sortedTiers: AutomaticOfferTier[];
  message: string;
}

export interface PriceBreakdown {
  displayedSubtotal: number;
  autoDiscountTotal: number;
  effectiveSubtotal: number;
  couponDiscount: number;
  festiveOfferId?: string;
  festiveOfferName?: string;
  festiveDiscountPercent: number;
  festiveDiscountAmount: number;
  freeChargesUnlocked: boolean;
  couponBlockedByOffer: boolean;
  deliveryCharge: number;
  handlingCharge: number;
  additionalChargesTotal: number;
  chargesTotal: number;
  appliedCharges: AppliedOrderCharge[];
  finalAmount: number;
  totalEligibleUnits: number;
  totalItemsCount: number;
}

export function sanitizeCouponCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
}

export function formatRupees(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

export function toDateSafe(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (
    typeof value === 'object' &&
    value !== null &&
    'toDate' in value &&
    typeof (value as { toDate: () => Date }).toDate === 'function'
  ) {
    const parsed = (value as { toDate: () => Date }).toDate();
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    'seconds' in value &&
    typeof (value as { seconds: unknown }).seconds === 'number'
  ) {
    const parsed = new Date((value as { seconds: number }).seconds * 1000);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

export type CouponValidationResult =
  | { valid: true }
  | { valid: false; reason: string };

export function validateCouponForSubtotal(
  coupon: CouponRecord | null,
  effectiveSubtotal: number,
  now: Date = new Date()
): CouponValidationResult {
  if (!coupon) {
    return { valid: false, reason: 'No coupon selected.' };
  }
  if (!coupon.active) {
    return { valid: false, reason: 'This coupon is currently inactive.' };
  }
  if (!Number.isFinite(coupon.discountValue) || coupon.discountValue <= 0) {
    return { valid: false, reason: 'This coupon has an invalid discount value.' };
  }
  if (coupon.discountType === 'percentage' && coupon.discountValue > 100) {
    return { valid: false, reason: 'This percentage coupon exceeds 100%.' };
  }
  const from = toDateSafe(coupon.validFrom);
  const until = toDateSafe(coupon.validUntil);
  if (from && now < from) {
    return { valid: false, reason: 'This coupon is not valid yet.' };
  }
  if (until && now > until) {
    return { valid: false, reason: 'This coupon has expired.' };
  }
  if (coupon.usageLimit > 0 && coupon.usedCount >= coupon.usageLimit) {
    return {
      valid: false,
      reason: `This coupon has already been used ${coupon.usedCount} of ${coupon.usageLimit} times.`,
    };
  }
  if (coupon.minOrderAmount > 0 && effectiveSubtotal < coupon.minOrderAmount) {
    return {
      valid: false,
      reason: `Minimum order value for this coupon is ${formatRupees(coupon.minOrderAmount)} (current menu subtotal: ${formatRupees(effectiveSubtotal)}).`,
    };
  }
  return { valid: true };
}

export function computeCouponDiscount(
  effectiveSubtotal: number,
  coupon: CouponRecord | null,
  now: Date = new Date()
): number {
  if (!coupon || effectiveSubtotal <= 0) {
    return 0;
  }
  const check = validateCouponForSubtotal(coupon, effectiveSubtotal, now);
  if (!check.valid) {
    return 0;
  }
  let discount = 0;
  if (coupon.discountType === 'percentage') {
    const pct = Math.min(100, Math.max(0, coupon.discountValue));
    discount = Math.round((effectiveSubtotal * pct) / 100);
  } else {
    discount = Math.round(coupon.discountValue);
  }
  return Math.max(0, Math.min(discount, effectiveSubtotal));
}

export function isOfferActiveInIST(
  offer?: AutomaticOfferConfig | null,
  nowMs: number = Date.now()
): boolean {
  if (!offer || !offer.enabled) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(offer.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(offer.endDate)) {
    return false;
  }
  const startMs = Date.parse(`${offer.startDate}T00:00:00.000+05:30`);
  const endMs = Date.parse(`${offer.endDate}T23:59:59.999+05:30`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return false;
  }
  return nowMs >= startMs && nowMs <= endMs;
}

export function getOfferNextBoundaryMs(
  offer?: AutomaticOfferConfig | null,
  nowMs: number = Date.now()
): number | null {
  if (!offer || !offer.enabled) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(offer.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(offer.endDate)) {
    return null;
  }
  const startMs = Date.parse(`${offer.startDate}T00:00:00.000+05:30`);
  const endMs = Date.parse(`${offer.endDate}T23:59:59.999+05:30`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return null;
  }
  if (nowMs < startMs) return startMs;
  if (nowMs <= endMs) return endMs + 1;
  return null;
}

function getOrdinalDay(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
}

export function formatOfferExpiryShort(dateStr?: string): string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) {
    return '';
  }
  const [y, m, d] = dateStr.trim().split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return '';
  }
  const monthName = dt.toLocaleDateString('en-IN', { timeZone: 'UTC', month: 'long' });
  return `${getOrdinalDay(d)} ${monthName}`;
}

export function evaluateAutomaticOffer(
  effectiveSubtotal: number,
  offer?: AutomaticOfferConfig | null,
  nowMs: number = Date.now()
): AutomaticOfferEvaluation {
  const safeSubtotal = Math.max(0, Math.round(Number(effectiveSubtotal) || 0));
  if (!offer) {
    return {
      isActive: false,
      offerId: '',
      offerName: '',
      discountPercent: 0,
      discountAmount: 0,
      activeTier: null,
      nextTier: null,
      remainingToNextTier: 0,
      freeChargesEnabled: false,
      freeChargesThreshold: 1000,
      freeChargesUnlocked: false,
      remainingForFreeCharges: 0,
      allowCouponStacking: true,
      sortedTiers: [],
      message: '',
    };
  }

  const isActive = isOfferActiveInIST(offer, nowMs);
  const sortedTiers = [...(offer.tiers || [])]
    .filter((t) => t.minSubtotal > 0 && t.discountPercent > 0)
    .sort((a, b) => a.minSubtotal - b.minSubtotal);

  const freeChargesEnabled = false;
  const freeChargesThreshold = Math.max(1, Math.round(offer.freeChargesThreshold || 1000));
  const freeChargesUnlocked = false;
  const remainingForFreeCharges = 0;

  if (!isActive || sortedTiers.length === 0) {
    return {
      isActive: false,
      offerId: offer.id,
      offerName: offer.name,
      discountPercent: 0,
      discountAmount: 0,
      activeTier: null,
      nextTier: null,
      remainingToNextTier: 0,
      freeChargesEnabled: false,
      freeChargesThreshold,
      freeChargesUnlocked: false,
      remainingForFreeCharges: 0,
      allowCouponStacking: true,
      sortedTiers,
      message: '',
    };
  }

  let activeTier: AutomaticOfferTier | null = null;
  let nextTier: AutomaticOfferTier | null = null;

  for (const tier of sortedTiers) {
    if (safeSubtotal >= tier.minSubtotal) {
      activeTier = tier;
    } else if (!nextTier) {
      nextTier = tier;
    }
  }

  const discountPercent = activeTier ? activeTier.discountPercent : 0;
  const discountAmount =
    activeTier && safeSubtotal > 0
      ? Math.max(0, Math.min(safeSubtotal, Math.round((safeSubtotal * discountPercent) / 100)))
      : 0;
  const remainingToNextTier = nextTier ? Math.max(0, nextTier.minSubtotal - safeSubtotal) : 0;

  let message = '';
  if (!activeTier && nextTier) {
    const thresholdText =
      nextTier.minSubtotal > 1
        ? `on food orders above ${formatRupees(nextTier.minSubtotal - 1)}`
        : '';
    message = `Add items worth ${formatRupees(remainingToNextTier)} more to unlock ${nextTier.discountPercent}% OFF${thresholdText ? ` ${thresholdText}` : ''}!`;
  } else if (activeTier && nextTier) {
    const just = remainingToNextTier <= 300 ? 'just ' : '';
    message =
      remainingToNextTier <= 300
        ? `Add items worth ${just}${formatRupees(remainingToNextTier)} more to unlock ${nextTier.discountPercent}% OFF!`
        : `You've unlocked ${activeTier.discountPercent}% OFF! Add ${formatRupees(remainingToNextTier)} more to unlock ${nextTier.discountPercent}% OFF.`;
  } else if (activeTier && !nextTier) {
    message =
      offer.unlockedTopMessage ||
      `Congratulations! You've unlocked ${activeTier.discountPercent}% OFF on your food subtotal.`;
  }

  return {
    isActive: true,
    offerId: offer.id,
    offerName: offer.name,
    discountPercent,
    discountAmount,
    activeTier,
    nextTier,
    remainingToNextTier,
    freeChargesEnabled,
    freeChargesThreshold,
    freeChargesUnlocked,
    remainingForFreeCharges,
    allowCouponStacking: Boolean(offer.allowCouponStacking),
    sortedTiers,
    message,
  };
}

export function computeCheckoutChargesSummary(params: {
  effectiveSubtotal: number;
  couponDiscount: number;
  fulfillmentType: FulfillmentType;
  checkoutCharges?: CheckoutChargeRecord[] | null;
  settings?: Partial<RestaurantSettings>;
  chargesConfigured?: boolean;
  locationDeliveryFee?: number | null;
  freeChargesUnlocked?: boolean;
}): CheckoutChargesSummary {
  const {
    effectiveSubtotal,
    couponDiscount,
    fulfillmentType,
    checkoutCharges,
    settings,
    chargesConfigured,
    locationDeliveryFee,
    freeChargesUnlocked = false,
  } = params;

  const isConfigured =
    Boolean(chargesConfigured) || Boolean(settings?.checkoutChargesConfigured);

  const normalizedInput = Array.isArray(checkoutCharges)
    ? checkoutCharges
        .map((c, idx) => normalizeCheckoutCharge(c, idx + 1))
        .filter((c): c is CheckoutChargeRecord => c !== null)
    : [];

  const sourceList =
    normalizedInput.length > 0 || isConfigured
      ? normalizedInput
      : buildFallbackCheckoutCharges(settings);

  const sortedCharges = [...sourceList].sort((a, b) => a.displayOrder - b.displayOrder);
  const netOrderSubtotal = Math.max(0, Math.round(effectiveSubtotal) - Math.round(couponDiscount));

  const hasLocationFeeOverride =
    fulfillmentType === 'delivery' &&
    typeof locationDeliveryFee === 'number' &&
    Number.isFinite(locationDeliveryFee) &&
    locationDeliveryFee >= 0;
  const normalizedLocationFee = hasLocationFeeOverride
    ? Math.max(0, Math.round(locationDeliveryFee as number))
    : null;

  const appliedCharges: AppliedOrderCharge[] = [];
  let deliveryCharge = 0;
  let handlingCharge = 0;
  let additionalChargesTotal = 0;
  let deliveryOverrideApplied = false;

  for (const charge of sortedCharges) {
    if (!charge.enabled) continue;
    if (charge.appliesOn === 'delivery_only' && fulfillmentType !== 'delivery') {
      continue;
    }

    const shouldOverrideDelivery =
      normalizedLocationFee !== null &&
      charge.appliesOn === 'delivery_only' &&
      !deliveryOverrideApplied &&
      (charge.id === 'delivery' || charge.type === 'fixed');

    let calculatedAmount: number;
    let effectiveRate = charge.amount;
    if (freeChargesUnlocked) {
      calculatedAmount = 0;
    } else if (shouldOverrideDelivery) {
      deliveryOverrideApplied = true;
      calculatedAmount = normalizedLocationFee as number;
      effectiveRate = normalizedLocationFee as number;
    } else {
      calculatedAmount =
        charge.type === 'percentage'
          ? effectiveSubtotal > 0
            ? Math.max(0, Math.round((netOrderSubtotal * charge.amount) / 100))
            : 0
          : Math.max(0, Math.round(charge.amount));
    }

    const displayChargeName =
      charge.id === 'handling' && /^handling\s+charges?$/i.test(charge.name.trim())
        ? 'Packaging Charges'
        : charge.name;

    const entry: AppliedOrderCharge = {
      id: charge.id,
      name: displayChargeName,
      type: charge.type,
      appliesOn: charge.appliesOn,
      rate: effectiveRate,
      calculatedAmount,
      isFree: calculatedAmount === 0,
    };

    appliedCharges.push(entry);

    if (charge.id === 'delivery') {
      deliveryCharge += calculatedAmount;
    } else if (charge.id === 'handling') {
      handlingCharge += calculatedAmount;
    } else if (charge.appliesOn === 'delivery_only') {
      deliveryCharge += calculatedAmount;
    } else {
      additionalChargesTotal += calculatedAmount;
    }
  }

  if (
    !freeChargesUnlocked &&
    normalizedLocationFee !== null &&
    !deliveryOverrideApplied &&
    normalizedLocationFee > 0
  ) {
    deliveryCharge += normalizedLocationFee;
    appliedCharges.unshift({
      id: 'delivery',
      name: 'Delivery Charge',
      type: 'fixed',
      appliesOn: 'delivery_only',
      rate: normalizedLocationFee,
      calculatedAmount: normalizedLocationFee,
      isFree: false,
    });
  }

  return {
    appliedCharges,
    deliveryCharge,
    handlingCharge,
    additionalChargesTotal,
    chargesTotal: deliveryCharge + handlingCharge + additionalChargesTotal,
  };
}

export function calculatePriceBreakdown(
  items: CartItem[],
  coupon: CouponRecord | null,
  fulfillmentType: FulfillmentType,
  settings?: RestaurantSettings,
  checkoutCharges?: CheckoutChargeRecord[] | null,
  locationDeliveryFee?: number | null,
  automaticOffer?: AutomaticOfferConfig | null
): PriceBreakdown {
  const autoDiscountUnit = settings?.autoDiscountPerItem ?? AUTO_DISCOUNT_PER_ITEM;

  let displayedSubtotal = 0;
  let autoDiscountTotal = 0;
  let effectiveSubtotal = 0;
  let totalEligibleUnits = 0;
  let totalItemsCount = 0;

  for (const item of items) {
    const qty = Math.max(1, Math.round(item.quantity));
    const original = Math.round(item.originalPrice);
    const unitAutoDiscount = item.eligibleForAutoDiscount ? autoDiscountUnit : 0;
    const unitDisplayed = original + unitAutoDiscount;

    displayedSubtotal += unitDisplayed * qty;
    autoDiscountTotal += unitAutoDiscount * qty;
    effectiveSubtotal += original * qty;
    if (item.eligibleForAutoDiscount) {
      totalEligibleUnits += qty;
    }
    totalItemsCount += qty;
  }

  const offerEval = evaluateAutomaticOffer(effectiveSubtotal, automaticOffer);
  const festiveDiscountAmount = offerEval.isActive ? offerEval.discountAmount : 0;
  const festiveDiscountPercent = offerEval.isActive ? offerEval.discountPercent : 0;
  const rawCouponDiscount = computeCouponDiscount(effectiveSubtotal, coupon);
  const couponBlockedByOffer =
    festiveDiscountAmount > 0 && !offerEval.allowCouponStacking && rawCouponDiscount > 0;
  const couponDiscount = couponBlockedByOffer ? 0 : rawCouponDiscount;
  const freeChargesUnlocked = items.length > 0 && offerEval.freeChargesUnlocked;

  const chargeSummary =
    items.length > 0
      ? computeCheckoutChargesSummary({
          effectiveSubtotal,
          couponDiscount: couponDiscount + festiveDiscountAmount,
          fulfillmentType,
          checkoutCharges,
          settings,
          locationDeliveryFee,
          freeChargesUnlocked,
        })
      : {
          appliedCharges: [],
          deliveryCharge: 0,
          handlingCharge: 0,
          additionalChargesTotal: 0,
          chargesTotal: 0,
        };

  const finalAmount = Math.max(
    items.length > 0 ? 1 : 0,
    effectiveSubtotal - couponDiscount - festiveDiscountAmount + chargeSummary.chargesTotal
  );

  return {
    displayedSubtotal,
    autoDiscountTotal,
    effectiveSubtotal,
    couponDiscount,
    ...(offerEval.isActive && festiveDiscountAmount > 0
      ? {
          festiveOfferId: offerEval.offerId,
          festiveOfferName: offerEval.offerName,
        }
      : {}),
    festiveDiscountPercent,
    festiveDiscountAmount,
    freeChargesUnlocked,
    couponBlockedByOffer,
    deliveryCharge: chargeSummary.deliveryCharge,
    handlingCharge: chargeSummary.handlingCharge,
    additionalChargesTotal: chargeSummary.additionalChargesTotal,
    chargesTotal: chargeSummary.chargesTotal,
    appliedCharges: chargeSummary.appliedCharges,
    finalAmount,
    totalEligibleUnits,
    totalItemsCount,
  };
}

export function buildPartyCakeWhatsAppUrl(whatsappNumber: string): string | null {
  const digits = whatsappNumber.replace(/\D/g, '');
  if (digits.length < 10) {
    return null;
  }
  const formatted = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${formatted}?text=${encodeURIComponent(PARTY_CAKE_WHATSAPP_MESSAGE)}`;
}

export function formatDateTime(value: unknown): string {
  const date = toDateSafe(value);
  if (!date) return 'Just now';
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const IST_OFFSET_MS = 330 * 60 * 1000;

export function getISTDateString(offsetDays = 0, nowMs: number = Date.now()): string {
  const shifted = nowMs + IST_OFFSET_MS + Math.trunc(offsetDays) * 86400000;
  const d = new Date(shifted);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatDeliveryDateDisplay(dateStr?: string): string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) {
    return dateStr || '';
  }
  const [y, m, d] = dateStr.trim().split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return dateStr;
  }
  return dt.toLocaleDateString('en-IN', {
    timeZone: 'UTC',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export type PreOrderDateValidationResult =
  | { valid: true; normalizedDate: string; minDate: string }
  | { valid: false; reason: string; minDate: string };

export function validatePreOrderDeliveryDate(
  dateStr: string | undefined | null,
  minAdvanceDays = 1,
  nowMs: number = Date.now()
): PreOrderDateValidationResult {
  const requiredDays = Math.max(1, Math.trunc(Number(minAdvanceDays) || 1));
  const todayIST = getISTDateString(0, nowMs);
  const minDate = getISTDateString(requiredDays, nowMs);
  const maxDate = getISTDateString(180, nowMs);
  const raw = typeof dateStr === 'string' ? dateStr.trim() : '';

  if (!raw) {
    return {
      valid: false,
      minDate,
      reason: `Please select a delivery date at least ${requiredDays} day${requiredDays === 1 ? '' : 's'} in advance.`,
    };
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return {
      valid: false,
      minDate,
      reason: 'Please enter a valid delivery date (YYYY-MM-DD).',
    };
  }

  const [y, m, d] = raw.split('-').map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getUTCFullYear() !== y ||
    parsed.getUTCMonth() !== m - 1 ||
    parsed.getUTCDate() !== d
  ) {
    return {
      valid: false,
      minDate,
      reason: 'Selected delivery date is not a valid calendar date.',
    };
  }

  if (raw < todayIST) {
    return {
      valid: false,
      minDate,
      reason: 'Past delivery dates cannot be selected. Please choose tomorrow or a later date.',
    };
  }

  if (raw === todayIST) {
    return {
      valid: false,
      minDate,
      reason: `Same-day delivery is not available for pre-order items. Earliest delivery date is ${formatDeliveryDateDisplay(minDate)}.`,
    };
  }

  if (raw < minDate) {
    return {
      valid: false,
      minDate,
      reason: `Minimum ${requiredDays} day${requiredDays === 1 ? '' : 's'} advance notice required. Earliest delivery date is ${formatDeliveryDateDisplay(minDate)}.`,
    };
  }

  if (raw > maxDate) {
    return {
      valid: false,
      minDate,
      reason: 'Please choose a delivery date within the next 180 days.',
    };
  }

  return {
    valid: true,
    normalizedDate: raw,
    minDate,
  };
}

export function computeCakeWeightPrice(basePerKgPrice: number, multiplier: number): number {
  const base = Number(basePerKgPrice);
  const mult = Number(multiplier);
  if (!Number.isFinite(base) || base <= 0 || !Number.isFinite(mult) || mult <= 0) {
    return Math.max(0, Math.round(base || 0));
  }
  return Math.max(1, Math.round(base * mult));
}
