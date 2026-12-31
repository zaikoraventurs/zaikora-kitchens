import { isSeasonalNewYearActive } from './seasonalWinter';

export type FireworkEventKind =
  | 'add-to-cart'
  | 'cart-open'
  | 'discount-unlocked'
  | 'order-confirmed';

export interface FireworkEventDetail {
  kind: FireworkEventKind;
  x?: number;
  y?: number;
  savedAmount?: number;
  orderId?: string;
}

export const FIREWORK_EVENT_NAME = 'zk:ny-firework';
const DISCOUNT_CELEBRATED_KEY = 'zk_ny2027_discount_celebrated';

function dispatchFirework(detail: FireworkEventDetail): void {
  if (typeof window === 'undefined') return;
  if (!isSeasonalNewYearActive()) return;
  window.dispatchEvent(new CustomEvent<FireworkEventDetail>(FIREWORK_EVENT_NAME, { detail }));
}

export function triggerAddToCartFirework(x?: number, y?: number): void {
  dispatchFirework({ kind: 'add-to-cart', x, y });
}

export function triggerCartOpenFirework(): void {
  dispatchFirework({ kind: 'cart-open' });
}

export function triggerDiscountUnlockedFirework(savedAmount: number): void {
  if (!(savedAmount > 0)) return;
  dispatchFirework({ kind: 'discount-unlocked', savedAmount });
}

export function hasCelebratedCurrentDiscount(): boolean {
  try {
    return window.sessionStorage.getItem(DISCOUNT_CELEBRATED_KEY) === '1';
  } catch {
    return false;
  }
}

export function setCelebratedCurrentDiscount(value: boolean): void {
  try {
    if (value) {
      window.sessionStorage.setItem(DISCOUNT_CELEBRATED_KEY, '1');
    } else {
      window.sessionStorage.removeItem(DISCOUNT_CELEBRATED_KEY);
    }
  } catch {
    // Ignore storage access errors
  }
}

export function triggerOrderConfirmedFirework(orderId: string): void {
  if (!orderId) return;
  const storageKey = `zk_ny2027_order_celebrated_${orderId}`;
  try {
    if (window.sessionStorage.getItem(storageKey) === '1') return;
    window.sessionStorage.setItem(storageKey, '1');
  } catch {
    // Ignore storage access errors
  }
  dispatchFirework({ kind: 'order-confirmed', orderId });
}
