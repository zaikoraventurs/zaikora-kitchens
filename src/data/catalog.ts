import type {
  AutomaticOfferConfig,
  AutomaticOfferTier,
  CakeMenuItem,
  CheckoutChargeRecord,
  FoodCategory,
  FoodMenuItem,
  FoodPortionOption,
  OrderRecord,
  OrderStatus,
  RefundStatus,
  RestaurantSettings,
} from '../types/index.ts';

export const BRAND_NAME = 'ZAIKORA KITCHENS';
export const BRAND_TAGLINE = 'TASTE. TRUST. REPEAT.';
export const OFFICIAL_LOGO_URL = '/assets/aistudio/zarik_3ef177e8.jpeg';

export const HERO_IMAGE_URL = '/src/assets/images/hero_zaikora_spread_1795258915804.jpg';
export const BIRYANI_TANDOORI_IMAGE_URL = '/src/assets/images/chicken_jeera_samba_biryani_1795700222756.jpg';
export const CHICKEN_TIKKA_BIRYANI_IMAGE_URL = '/src/assets/images/chicken_tikka_biryani_boneless_1797144141921.jpg';
export const VEG_BIRYANI_IMAGE_URL = '/src/assets/images/veg_biryani_no_paneer_1797403267638.jpg';
export const TANDOORI_STRIPS_IMAGE_URL = '/src/assets/images/food_tandoori_strips_1795631353640.jpg';
export const PERI_PERI_STRIPS_IMAGE_URL = '/src/assets/images/chicken_periperi_strips_1795667455294.jpg';
export const CHICKEN_HARIYALI_STRIPS_IMAGE_URL = '/src/assets/images/chicken_hariyali_strips_1797144926914.jpg';
export const CHICKEN_SHAMI_KEBAB_IMAGE_URL = '/src/assets/images/chicken_shami_kebab_onion_only_1797421515698.jpg';
export const CHICKEN_POPCORN_IMAGE_URL = '/src/assets/images/chicken_popcorn_bowl_exact13_1798827171240.jpg';
export const BROASTED_CHICKEN_IMAGE_URL = '/src/assets/images/broasted_chicken_mayo_1798291277220.jpg';
export const FULL_TANDOORI_CHICKEN_COMBO_IMAGE_URL = '/src/assets/images/tandoori_8pcs_combo_final_1798291605609.jpg';
export const CHICKEN_KEBAB_IMAGE_URL = '/src/assets/images/bangalore_chicken_kebab_1798290601931.jpg';
export const WHITE_RICE_IMAGE_URL = '/src/assets/images/plain_white_rice_1795667454574.jpg';
export const CHICKEN_TANDOORI_MASALA_IMAGE_URL = '/src/assets/images/chicken_tandoori_masala_boneless_1798138379006.jpg';
export const BUTTER_CHICKEN_MASALA_IMAGE_URL = '/src/assets/images/butter_chicken_masala_3pcs_1798348499001.jpg';
export const PANEER_BUTTER_MASALA_IMAGE_URL = '/src/assets/images/paneer_butter_masala_1798138378069.jpg';
export const CHAPATI_IMAGE_URL = '/src/assets/images/plain_wheat_chapati_1795667456286.jpg';
export const ZAIKORA_SPECIAL_PAROTTA_IMAGE_URL = '/src/assets/images/zaikora_parotta_exact_square_1798348521879.jpg';
export const RICE_ROTI_IMAGE_URL = '/src/assets/images/rice_roti_akki_roti_1797318533761.jpg';
export const PLAIN_RICE_ROTI_IMAGE_URL = '/src/assets/images/plain_white_rice_roti_1797318689968.jpg';
export const SEAFOOD_COASTAL_IMAGE_URL = '/src/assets/images/food_seafood_coastal_1795258915801.jpg';
export const BANGUDE_FISH_TAWA_FRY_IMAGE_URL = '/src/assets/images/bangude_tawa_fry_1795667453803.jpg';
export const FISH_PULI_MUNCHI_IMAGE_URL = '/src/assets/images/bangda_fish_pulimunchu_1795700221595.jpg';
export const NEER_DOSA_IMAGE_URL = '/src/assets/images/plain_neer_dosa_1795667454378.jpg';
export const PIZZA_SNACKS_IMAGE_URL = '/src/assets/images/food_pizza_snacks_1795258915214.jpg';
export const CHICKEN_PIZZA_IMAGE_URL = '/src/assets/images/chicken_cheese_pizza_1795667457413.jpg';
export const VEG_PIZZA_IMAGE_URL = '/src/assets/images/veg_garden_pizza_1795667457424.jpg';
export const PANEER_PIZZA_IMAGE_URL = '/src/assets/images/paneer_tikka_pizza_1795667457184.jpg';
export const MINI_CHICKEN_PIZZA_IMAGE_URL = '/src/assets/images/mini_chicken_pizzas_1795667458220.jpg';
export const MINI_VEG_PIZZA_IMAGE_URL = '/src/assets/images/mini_veg_pizzas_1795667459092.jpg';
export const MINI_CHICKEN_BURGER_IMAGE_URL = '/src/assets/images/mini_chicken_sliders_1795667459911.jpg';
export const MINI_VEG_BURGER_IMAGE_URL = '/src/assets/images/mini_veg_sliders_1795667553387.jpg';
export const SALTED_FRIES_IMAGE_URL = '/src/assets/images/classic_salted_fries_1795667553544.jpg';
export const PERI_PERI_FRIES_IMAGE_URL = '/src/assets/images/peri_peri_fries_1795667527024.jpg';
export const LOADED_FRIES_IMAGE_URL = '/src/assets/images/food_loaded_fries_1795631354344.jpg';
export const CHICKEN_PASTA_IMAGE_URL = '/src/assets/images/chicken_alfredo_pasta_1795667553448.jpg';
export const VEG_PASTA_IMAGE_URL = '/src/assets/images/veg_alfredo_pasta_1795667554583.jpg';
export const VADA_PAV_IMAGE_URL = '/src/assets/images/mumbai_vada_pav_1795667461922.jpg';
export const GAJAR_HALWA_IMAGE_URL = '/src/assets/images/food_gajar_halwa_1795631354490.jpg';
export const SHAHI_FIRNI_IMAGE_URL = '/src/assets/images/shahi_firni_bowl_1795667527453.jpg';
export const ANDE_KI_MITHAI_IMAGE_URL = '/src/assets/images/ande_ki_mithai_1795667554561.jpg';
export const BROWNIE_IMAGE_URL = '/src/assets/images/food_chocolate_brownie_1795631356094.jpg';
export const CAKES_CELEBRATION_IMAGE_URL = '/src/assets/images/cakes_bento_celebration_1795258915347.jpg';
export const BENTO_CAKE_IMAGE_URL = '/src/assets/images/bento_cake_frosting_1798207154823.jpg';
export const CHOCOLATE_TRUFFLE_BENTO_CAKE_IMAGE_URL = '/src/assets/images/chocolate_truffle_bento_cake_1798207152106.jpg';
export const CAKE_SICLES_IMAGE_URL = '/src/assets/images/chocolate_cake_sicles_1795667555228.jpg';
export const CUSTOM_PARTY_CAKE_IMAGE_URL = '/src/assets/images/bespoke_party_cake_1795667583679.jpg';
export const BROWNIE_BITES_DIP_IMAGE_URL = '/src/assets/images/brownie_bites_dip_1796117671453.jpg';
export const CHOCO_LAVA_CAKE_IMAGE_URL = '/src/assets/images/choco_lava_cake_1797165199282.jpg';
export const CHOCOLATE_TRUFFLE_CAKE_IMAGE_URL = '/src/assets/images/chocolate_truffle_cake_1796117671116.jpg';

const LEGACY_SEED_IMAGE_URLS = new Set([
  HERO_IMAGE_URL,
  BIRYANI_TANDOORI_IMAGE_URL,
  '/src/assets/images/food_biryani_tandoori_1795258915858.jpg',
  '/src/assets/images/chicken_jeera_samba_biryani_1795690079529.jpg',
  '/src/assets/images/chicken_basmati_biryani_1795696274757.jpg',
  '/src/assets/images/fish_puli_munchi_1795667454116.jpg',
  TANDOORI_STRIPS_IMAGE_URL,
  SEAFOOD_COASTAL_IMAGE_URL,
  PIZZA_SNACKS_IMAGE_URL,
  LOADED_FRIES_IMAGE_URL,
  GAJAR_HALWA_IMAGE_URL,
  CAKES_CELEBRATION_IMAGE_URL,
  '/src/assets/images/chicken_kebab_platter_1798289563036.jpg',
  '/src/assets/images/broasted_chicken_crispy_1798289564051.jpg',
  '/src/assets/images/full_tandoori_chicken_combo_1798291277430.jpg',
  '/src/assets/images/full_tandoori_four_khubz_1798291294622.jpg',
  '/src/assets/images/chicken_popcorn_no_mayo_1797421515715.jpg',
  '/src/assets/images/chicken_popcorn_13pcs_1798826987931.jpg',
  '/src/assets/images/chicken_popcorn_bowl_13pcs_1798827110351.jpg',
]);

const NO_THUMB_IMAGES = new Set([
  'hero_zaikora_spread_1795258915804',
  'brownie_bites_dip_1796117671453',
  'chocolate_truffle_cake_1796117671116',
  'chicken_tikka_biryani_boneless_1797144141921',
  'chicken_hariyali_strips_1797144926914',
  'choco_lava_cake_1797165199282',
  'rice_roti_akki_roti_1797318533761',
  'plain_white_rice_roti_1797318689968',
  'veg_biryani_no_paneer_1797403267638',
  'chicken_shami_kebab_onion_only_1797421515698',
  'chicken_popcorn_no_mayo_1797421515715',
  'chicken_popcorn_13pcs_1798826987931',
  'chicken_popcorn_bowl_13pcs_1798827110351',
  'chicken_popcorn_bowl_exact13_1798827171240',
  'chicken_tandoori_masala_boneless_1798138379006',
  'paneer_butter_masala_1798138378069',
  'bento_cake_frosting_1798207154823',
  'chocolate_truffle_bento_cake_1798207152106',
  'broasted_chicken_mayo_1798291277220',
  'tandoori_8pcs_combo_final_1798291605609',
  'bangalore_chicken_kebab_1798290601931',
  'butter_chicken_masala_3pcs_1798348499001',
  'zaikora_parotta_exact_square_1798348521879',
]);

export function getLocalThumbUrl(rawUrl?: string): string | undefined {
  if (!rawUrl) return undefined;
  const trimmed = rawUrl.trim();
  const match = trimmed.match(/^\/src\/assets\/images\/([^/]+)\.jpg$/i);
  if (!match) return undefined;
  if (NO_THUMB_IMAGES.has(match[1])) return undefined;
  return `/src/assets/images/thumbs/${match[1]}.webp`;
}

function isUsableUrlString(raw?: string): raw is string {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('blob:')) return false;
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/assets/') ||
    trimmed.startsWith('/src/') ||
    trimmed.startsWith('data:image/')
  ) {
    return true;
  }
  return /^\/[^/].*\.[a-z0-9]{2,6}(\?.*)?$/i.test(trimmed);
}

export function getDishAuthenticDefaultImage(
  id: string,
  name: string,
  category: string
): string | null {
  const lowerId = (id || '').toLowerCase();
  const lowerName = (name || '').toLowerCase();

  // Starters
  if (lowerId === 'broasted-chicken' || lowerName.includes('broasted chicken')) {
    return BROASTED_CHICKEN_IMAGE_URL;
  }
  if (
    lowerId === 'full-tandoori-chicken-combo' ||
    lowerName.includes('full tandoori chicken')
  ) {
    return FULL_TANDOORI_CHICKEN_COMBO_IMAGE_URL;
  }
  if (lowerId === 'chicken-tandoori-strips' || lowerName.includes('tandoori strip')) {
    return TANDOORI_STRIPS_IMAGE_URL;
  }
  if (lowerId === 'chicken-peri-peri-strips' || lowerName.includes('peri peri strip')) {
    return PERI_PERI_STRIPS_IMAGE_URL;
  }
  if (lowerId === 'chicken-shami-kebab' || lowerName.includes('shami kebab')) {
    return CHICKEN_SHAMI_KEBAB_IMAGE_URL;
  }
  if (
    lowerId === 'chicken-kebab' ||
    (lowerName.includes('chicken kebab') && !lowerName.includes('shami'))
  ) {
    return CHICKEN_KEBAB_IMAGE_URL;
  }
  if (lowerId === 'chicken-popcorn' || lowerName.includes('chicken popcorn')) {
    return CHICKEN_POPCORN_IMAGE_URL;
  }
  if (lowerId === 'chicken-hariyali-strips' || lowerName.includes('hariyali strip')) {
    return CHICKEN_HARIYALI_STRIPS_IMAGE_URL;
  }

  // Main Course
  if (lowerId === 'veg-biryani' || lowerName.includes('veg biryani')) {
    return VEG_BIRYANI_IMAGE_URL;
  }
  if (lowerId === 'chicken-tikka-biryani' || lowerName.includes('tikka biryani')) {
    return CHICKEN_TIKKA_BIRYANI_IMAGE_URL;
  }
  if (lowerId === 'chicken-biryani' || lowerName.includes('biryani')) {
    return BIRYANI_TANDOORI_IMAGE_URL;
  }
  if (lowerId === 'white-rice-main' || lowerName.includes('white rice')) {
    return WHITE_RICE_IMAGE_URL;
  }
  if (lowerId === 'chicken-tandoori-masala' || lowerName.includes('tandoori masala')) {
    return CHICKEN_TANDOORI_MASALA_IMAGE_URL;
  }
  if (lowerId === 'butter-chicken-masala' || lowerName.includes('butter chicken')) {
    return BUTTER_CHICKEN_MASALA_IMAGE_URL;
  }
  if (lowerId === 'paneer-butter-masala' || lowerName.includes('paneer butter masala')) {
    return PANEER_BUTTER_MASALA_IMAGE_URL;
  }
  if (lowerId === 'zaikora-special-parotta' || lowerName.includes('parotta')) {
    return ZAIKORA_SPECIAL_PAROTTA_IMAGE_URL;
  }
  if (lowerId === 'chapati' || lowerName.includes('chapati')) {
    return CHAPATI_IMAGE_URL;
  }

  // Pizza Corner (check mini variants before full-size variants)
  if (lowerId === 'mini-chicken-pizza' || lowerName.includes('mini chicken pizza')) {
    return MINI_CHICKEN_PIZZA_IMAGE_URL;
  }
  if (lowerId === 'mini-veg-pizza' || lowerName.includes('mini veg pizza')) {
    return MINI_VEG_PIZZA_IMAGE_URL;
  }
  if (lowerId === 'paneer-pizza' || lowerName.includes('paneer pizza')) {
    return PANEER_PIZZA_IMAGE_URL;
  }
  if (lowerId === 'chicken-pizza' || lowerName.includes('chicken pizza')) {
    return CHICKEN_PIZZA_IMAGE_URL;
  }
  if (lowerId === 'veg-pizza' || lowerName.includes('veg pizza')) {
    return VEG_PIZZA_IMAGE_URL;
  }

  // Burger Corner
  if (lowerId === 'mini-chicken-burger' || lowerName.includes('mini chicken burger')) {
    return MINI_CHICKEN_BURGER_IMAGE_URL;
  }
  if (lowerId === 'mini-veg-burger' || lowerName.includes('mini veg burger')) {
    return MINI_VEG_BURGER_IMAGE_URL;
  }

  // Fries Corner
  if (lowerId === 'loaded-chicken-fries' || lowerName.includes('loaded chicken fries')) {
    return LOADED_FRIES_IMAGE_URL;
  }
  if (lowerId === 'peri-peri-fries' || lowerName.includes('peri peri fries')) {
    return PERI_PERI_FRIES_IMAGE_URL;
  }
  if (lowerId === 'salted-fries' || lowerName.includes('salted fries')) {
    return SALTED_FRIES_IMAGE_URL;
  }

  // Pasta Corner
  if (lowerId === 'chicken-white-sauce-pasta' || lowerName.includes('chicken white sauce pasta')) {
    return CHICKEN_PASTA_IMAGE_URL;
  }
  if (lowerId === 'veg-white-sauce-pasta' || lowerName.includes('veg white sauce pasta')) {
    return VEG_PASTA_IMAGE_URL;
  }

  // Additional Snacks
  if (lowerId === 'vada-pav' || lowerName.includes('vada pav')) {
    return VADA_PAV_IMAGE_URL;
  }

  // Desserts
  if (lowerId === 'choco-lava-cake' || lowerName.includes('lava cake') || lowerName.includes('chocolava')) {
    return CHOCO_LAVA_CAKE_IMAGE_URL;
  }
  if (lowerId === 'brownie-bites-with-chocolate-dip' || lowerName.includes('brownie bites')) {
    return BROWNIE_BITES_DIP_IMAGE_URL;
  }
  if (lowerId.includes('brownie') || lowerName.includes('brownie')) {
    return BROWNIE_IMAGE_URL;
  }
  if (lowerId === 'gajar-ka-halwa' || lowerName.includes('gajar')) {
    return GAJAR_HALWA_IMAGE_URL;
  }
  if (lowerId === 'shahi-firni' || lowerName.includes('firni')) {
    return SHAHI_FIRNI_IMAGE_URL;
  }
  if (lowerId === 'ande-ki-mithai' || lowerName.includes('ande ki mithai')) {
    return ANDE_KI_MITHAI_IMAGE_URL;
  }

  // Category-level fallbacks for any custom admin items
  if (category === 'Starters') return TANDOORI_STRIPS_IMAGE_URL;
  if (category === 'Fries Corner') return SALTED_FRIES_IMAGE_URL;
  if (category === 'Burger Corner') return MINI_CHICKEN_BURGER_IMAGE_URL;
  if (category === 'Pasta Corner') return CHICKEN_PASTA_IMAGE_URL;
  if (category === 'Additional Snacks') return VADA_PAV_IMAGE_URL;
  if (category === 'Evening Snacks – Pizza Corner') return CHICKEN_PIZZA_IMAGE_URL;
  if (category === 'Desserts') return GAJAR_HALWA_IMAGE_URL;
  if (category === 'Cakes') return CHOCOLATE_TRUFFLE_CAKE_IMAGE_URL;

  return null;
}

export function getCakeAuthenticDefaultImage(
  id: string,
  name: string,
  cakeType?: string
): string {
  const lowerId = (id || '').toLowerCase();
  const lowerName = (name || '').toLowerCase();

  if (cakeType === 'truffle' || lowerId.includes('truffle') || lowerName.includes('truffle')) {
    return CHOCOLATE_TRUFFLE_CAKE_IMAGE_URL;
  }
  if (cakeType === 'bento' || lowerId.includes('bento') || lowerName.includes('bento')) {
    return BENTO_CAKE_IMAGE_URL;
  }
  if (cakeType === 'sicle' || lowerId.includes('sicle') || lowerName.includes('sicle')) {
    return CAKE_SICLES_IMAGE_URL;
  }
  if (cakeType === 'party' || lowerId.includes('party') || lowerName.includes('party')) {
    return CUSTOM_PARTY_CAKE_IMAGE_URL;
  }
  return BENTO_CAKE_IMAGE_URL;
}

export function resolveFoodItemImage<
  T extends Pick<FoodMenuItem, 'id' | 'name' | 'category' | 'imageUrl' | 'imageDerivativeUrl' | 'mediaId'>,
>(item: T): T {
  const authenticDefault = getDishAuthenticDefaultImage(item.id, item.name, item.category);
  const categoryFallback = getCategoryImage(item.category);
  const rawUrl = item.imageUrl?.trim() || '';

  if (!isUsableUrlString(rawUrl)) {
    const { imageDerivativeUrl: _omitDeriv, ...rest } = item;
    return {
      ...(rest as T),
      imageUrl: authenticDefault || categoryFallback,
    };
  }

  if (
    !item.mediaId &&
    authenticDefault &&
    LEGACY_SEED_IMAGE_URLS.has(rawUrl) &&
    rawUrl !== authenticDefault
  ) {
    const { imageDerivativeUrl: _omitDeriv, ...rest } = item;
    return {
      ...(rest as T),
      imageUrl: authenticDefault,
    };
  }

  if ('imageDerivativeUrl' in item && item.imageDerivativeUrl === undefined) {
    const { imageDerivativeUrl: _omitDeriv, ...rest } = item;
    return rest as T;
  }

  return item;
}

export function resolveCakeItemImage<
  T extends Pick<CakeMenuItem, 'id' | 'name' | 'cakeType' | 'imageUrl' | 'imageDerivativeUrl' | 'mediaId'>,
>(cake: T): T {
  const authenticDefault = getCakeAuthenticDefaultImage(cake.id, cake.name, cake.cakeType);
  const rawUrl = cake.imageUrl?.trim() || '';

  if (!isUsableUrlString(rawUrl)) {
    const { imageDerivativeUrl: _omitDeriv, ...rest } = cake;
    return {
      ...(rest as T),
      imageUrl: authenticDefault,
    };
  }

  if (
    !cake.mediaId &&
    LEGACY_SEED_IMAGE_URLS.has(rawUrl) &&
    rawUrl !== authenticDefault
  ) {
    const { imageDerivativeUrl: _omitDeriv, ...rest } = cake;
    return {
      ...(rest as T),
      imageUrl: authenticDefault,
    };
  }

  if ('imageDerivativeUrl' in cake && cake.imageDerivativeUrl === undefined) {
    const { imageDerivativeUrl: _omitDeriv, ...rest } = cake;
    return rest as T;
  }

  return cake;
}

export const AUTO_DISCOUNT_PER_ITEM = 10;
export const DEFAULT_DELIVERY_CHARGE = 10;
export const DEFAULT_HANDLING_CHARGE = 20;
export const DEFAULT_PREP_MINUTES = 60;

export const COLLECTION_NOTICE =
  'Self-collection is available at ₹0 delivery charge. Pickup details are shared directly once your order is ready.';

export const DELIVERY_RULES = [
  'Delivery is available across Brigade Eldorado, Prestige Finsbury Park, Godrej Ananda, and nearby residential communities and surrounding serviceable areas near Bagalur, Bengaluru.',
  'Doorstep delivery or main-gate collection depends on the selected location, residential society access regulations, and active delivery settings displayed before payment.',
  'Customers must provide accurate apartment names, tower numbers, flat numbers, and contact details before payment confirmation.',
  'Self-collection orders carry ₹0 delivery fee (standard packaging charges apply).',
];

export const PENDING_APPROVAL_CUSTOMER_MESSAGE =
  'Your order request has been received successfully. Our kitchen team will review your order and confirm it shortly. Please wait for confirmation.';

export const PAYMENT_VERIFIED_UPDATE_PENDING_MESSAGE =
  'Your Razorpay payment has been verified! Order status synchronization is finalizing — please do not pay again.';

export const ORDER_ACCEPTED_NOTIFICATION_MESSAGE =
  'Your order has been accepted by ZAIKORA KITCHENS and preparation will begin shortly.';

export const ORDER_REJECTED_NOTIFICATION_MESSAGE =
  'Unfortunately, ZAIKORA KITCHENS could not accept your order. Your refund has been initiated through the original payment method. You can check the refund status on our website.';

export const ORDER_STATUS_SEQUENCE: OrderStatus[] = [
  'PAYMENT PENDING',
  'PAYMENT VERIFIED',
  'PENDING ADMIN APPROVAL',
  'CONFIRMED',
  'PREPARING',
  'READY',
  'OUT FOR DELIVERY',
  'READY FOR COLLECTION',
  'DELIVERED',
  'COLLECTED',
];

export const LEGACY_ORDER_STATUS_SEQUENCE: OrderStatus[] = [
  'Order Placed Successfully',
  'Payment Successful / Confirmed',
  'Preparing Your Order',
  'Order Ready',
  'Out for Delivery',
  'Ready for Collection',
  'Delivered / Collected',
];

export const ALL_VALID_ORDER_STATUSES: OrderStatus[] = [
  'PAYMENT PENDING',
  'PAYMENT FAILED',
  'PAYMENT VERIFIED',
  'PAYMENT VERIFIED – ORDER UPDATE PENDING',
  'PENDING ADMIN APPROVAL',
  'CONFIRMED',
  'PREPARING',
  'READY',
  'OUT FOR DELIVERY',
  'READY FOR COLLECTION',
  'DELIVERED',
  'COLLECTED',
  'REJECTED',
  'REFUND PROCESSING',
  'REFUNDED',
  ...LEGACY_ORDER_STATUS_SEQUENCE,
  'Cancelled',
];

export const REFUND_STATUS_SEQUENCE: RefundStatus[] = [
  'Refund Requested',
  'Under Investigation',
  'Refund Approved',
  'Refund Processing',
  'Refund Completed',
  'Refund Rejected',
];

export function isOrderCompletedOrClosed(status: string | undefined): boolean {
  return (
    status === 'DELIVERED' ||
    status === 'COLLECTED' ||
    status === 'Delivered / Collected' ||
    status === 'REJECTED' ||
    status === 'REFUNDED' ||
    status === 'Cancelled' ||
    status === 'PAYMENT FAILED'
  );
}

export function isOrderPendingAdminApproval(order: Pick<OrderRecord, 'status' | 'paymentStatus' | 'adminAccepted' | 'adminRejected'>): boolean {
  if (order.adminAccepted === true || order.adminRejected === true) {
    return false;
  }
  if (
    isOrderCompletedOrClosed(order.status) ||
    order.status === 'REFUND PROCESSING' ||
    order.status === 'PAYMENT VERIFIED – ORDER UPDATE PENDING'
  ) {
    return false;
  }
  if (order.status === 'PENDING ADMIN APPROVAL' || order.status === 'PAYMENT VERIFIED') {
    return true;
  }
  return order.paymentStatus === 'successful';
}

export const DELIVERY_TRANSIT_MESSAGE =
  'Your order is out for delivery. Our delivery partner is on the way to your doorstep or society main gate.';

export const COLLECTION_READY_MESSAGE =
  'Your order is ready for self-collection. Please check our call/WhatsApp or notification for the pickup point.';

export const PARTY_CAKE_WHATSAPP_MESSAGE = `Hello ZAIKORA KITCHENS, I would like to enquire about a customizable party cake.

Required weight:
Flavour:
Design:
Occasion:
Required date:
Delivery or collection:

I will share my cake reference pictures and other requirements here.`;

export const DISCONTINUED_FOOD_IDS = new Set<string>([
  'rice-roti-akki-roti',
  'plain-rice-roti-akki-roti',
  'bangude-fish-tawa-fry',
  'fish-puli-munchi',
  'neer-dosa',
  'white-rice-seafood',
]);

export function isDiscontinuedFoodItem(item: {
  id?: string;
  productId?: string;
  name?: string;
  category?: string;
  categories?: string[];
}): boolean {
  const id = String(item.id || item.productId || '').trim().toLowerCase();
  if (id && DISCONTINUED_FOOD_IDS.has(id)) return true;

  const name = String(item.name || '').trim().toLowerCase();
  if (
    name.includes('rice roti') ||
    name.includes('akki roti') ||
    name.includes('bangda') ||
    name.includes('bangude') ||
    name.includes('pulimunchi') ||
    name.includes('pulimunchu') ||
    name.includes('puli munchi') ||
    name.includes('neer dosa')
  ) {
    return true;
  }

  const primaryCat = String(item.category || '').trim().toLowerCase();
  if (primaryCat === 'seafood specials') return true;
  if (Array.isArray(item.categories)) {
    for (const c of item.categories) {
      if (String(c || '').trim().toLowerCase() === 'seafood specials') return true;
    }
  }
  return false;
}

export const ACTIVE_CAKE_IDS = new Set<string>([
  'bento-cake',
  'chocolate-truffle-bento-cake',
  'chocolate-truffle-cake',
]);

export const DISCONTINUED_CAKE_IDS = new Set<string>([
  'cake-sicles',
  'customizable-party-cakes',
]);

export function isDiscontinuedCakeItem(item: {
  id?: string;
  productId?: string;
  name?: string;
  cakeType?: string;
}): boolean {
  const id = String(item.id || item.productId || '').trim().toLowerCase();
  if (id && ACTIVE_CAKE_IDS.has(id)) return false;
  if (id && DISCONTINUED_CAKE_IDS.has(id)) return true;

  const cakeType = String(item.cakeType || '').trim().toLowerCase();
  if (cakeType === 'sicle' || cakeType === 'party') return true;

  const name = String(item.name || '').trim().toLowerCase();
  if (
    name.includes('cake sicle') ||
    name.includes('cakesicle') ||
    name.includes('party cake') ||
    name.includes('customizable party')
  ) {
    return true;
  }
  return false;
}

export const FOOD_CATEGORIES: FoodCategory[] = [
  'Starters',
  'Main Course – Lunch & Dinner',
  'Evening Snacks – Pizza Corner',
  'Burger Corner',
  'Fries Corner',
  'Pasta Corner',
  'Additional Snacks',
  'Desserts',
  'Cakes',
];

export function getProductCategories(item: { category?: string; categories?: string[] }): string[] {
  const result: string[] = [];
  if (typeof item.category === 'string' && item.category.trim()) {
    result.push(item.category.trim());
  }
  if (Array.isArray(item.categories)) {
    for (const entry of item.categories) {
      if (typeof entry === 'string' && entry.trim() && !result.includes(entry.trim())) {
        result.push(entry.trim());
      }
    }
  }
  return result;
}

export function productBelongsToCategory(
  item: { category?: string; categories?: string[] },
  targetCategory: string
): boolean {
  return getProductCategories(item).includes(targetCategory);
}

export const DEFAULT_CHECKOUT_NOTICE_HEADING = 'Freshly Prepared, Worth the Wait!';

export const DEFAULT_CHECKOUT_NOTICE_BODY = [
  'At ZAIKORA KITCHENS, we do not keep food pre-cooked or ready for dispatch. Every dish is freshly prepared only after receiving your order to ensure exceptional taste, freshness and quality.',
  'Approximately 90% of our orders are delivered ahead of the estimated delivery time. However, during periods of exceptionally high demand, some orders may take slightly longer than expected.',
  'We sincerely apologise for any inconvenience and kindly request your patience and understanding. We never compromise on quality, quantity, freshness or taste simply to speed up delivery.',
  'Our commitment is to deliver hot, delicious and freshly prepared food that makes every minute of your wait worthwhile.',
  'Thank you for your patience, trust and continued support.',
  'Freshly Made. Never Pre-Cooked. Worth the Wait.',
].join('\n\n');

export const DEFAULT_SETTINGS: RestaurantSettings = {
  brandName: BRAND_NAME,
  tagline: BRAND_TAGLINE,
  whatsappNumber: '918970007665',
  contactPhone: '+91 8970007665',
  contactEmail: 'contact.zaikoraventures@gmail.com',
  defaultPrepMinutes: DEFAULT_PREP_MINUTES,
  prepCalculationMethod: 'max',
  prepBufferMinutes: 10,
  deliveryCharge: DEFAULT_DELIVERY_CHARGE,
  handlingCharge: DEFAULT_HANDLING_CHARGE,
  autoDiscountPerItem: AUTO_DISCOUNT_PER_ITEM,
  isAcceptingOrders: true,
  feldsparFreeDeliveryEnabled: true,
  checkoutNoticeEnabled: true,
  checkoutNoticeHeading: DEFAULT_CHECKOUT_NOTICE_HEADING,
  checkoutNoticeBody: DEFAULT_CHECKOUT_NOTICE_BODY,
  collectionNotice: COLLECTION_NOTICE,
  studioPhone: '+91 7483000209',
  studioEmail: 'pixelcraftstudio039@gmail.com',
  studioInstagram: 'https://www.instagram.com/pixel_craft1studio/',
};

export const DEFAULT_AUTOMATIC_OFFER: AutomaticOfferConfig = {
  id: 'festive_savings',
  name: 'Christmas & New Year Offer',
  enabled: true,
  startDate: '2026-12-23',
  endDate: '2027-01-01',
  allowCouponStacking: false,
  freeChargesEnabled: false,
  freeChargesThreshold: 1000,
  bannerMessage: 'No coupon required. Discount applied automatically.',
  unlockedTopMessage:
    'Congratulations! Flat 10% OFF applied automatically to your food subtotal.',
  tiers: [
    { id: 'tier_300', minSubtotal: 300, discountPercent: 10, label: 'Unlock 10% OFF' },
  ],
};

export function normalizeAutomaticOffer(
  raw?: Partial<AutomaticOfferConfig> | Record<string, unknown> | null
): AutomaticOfferConfig {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_AUTOMATIC_OFFER,
      tiers: DEFAULT_AUTOMATIC_OFFER.tiers.map((t) => ({ ...t })),
    };
  }
  const src = raw as Partial<AutomaticOfferConfig>;
  const id =
    typeof src.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(src.id.trim())
      ? src.id.trim()
      : DEFAULT_AUTOMATIC_OFFER.id;
  const name =
    typeof src.name === 'string' && src.name.trim()
      ? src.name.trim().slice(0, 80)
      : DEFAULT_AUTOMATIC_OFFER.name;
  const enabled = typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_AUTOMATIC_OFFER.enabled;
  const startDate =
    typeof src.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(src.startDate.trim())
      ? src.startDate.trim()
      : DEFAULT_AUTOMATIC_OFFER.startDate;
  const endDate =
    typeof src.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(src.endDate.trim())
      ? src.endDate.trim()
      : DEFAULT_AUTOMATIC_OFFER.endDate;
  const allowCouponStacking =
    typeof src.allowCouponStacking === 'boolean'
      ? src.allowCouponStacking
      : DEFAULT_AUTOMATIC_OFFER.allowCouponStacking;
  const freeChargesEnabled = false;
  const freeChargesThreshold = DEFAULT_AUTOMATIC_OFFER.freeChargesThreshold;
  const bannerMessage =
    typeof src.bannerMessage === 'string' && src.bannerMessage.trim()
      ? src.bannerMessage.trim().slice(0, 240)
      : DEFAULT_AUTOMATIC_OFFER.bannerMessage;
  const unlockedTopMessage =
    typeof src.unlockedTopMessage === 'string' && src.unlockedTopMessage.trim()
      ? src.unlockedTopMessage.trim().slice(0, 240)
      : DEFAULT_AUTOMATIC_OFFER.unlockedTopMessage;

  let tiers: AutomaticOfferTier[] = [];
  if (Array.isArray(src.tiers)) {
    for (let i = 0; i < src.tiers.length; i++) {
      const t = src.tiers[i] as Partial<AutomaticOfferTier> | undefined;
      if (!t || typeof t !== 'object') continue;
      const minSubtotal = Math.round(Number(t.minSubtotal));
      const discountPercent = Math.round(Number(t.discountPercent) * 100) / 100;
      if (
        !Number.isFinite(minSubtotal) ||
        minSubtotal <= 0 ||
        minSubtotal > 500000 ||
        !Number.isFinite(discountPercent) ||
        discountPercent <= 0 ||
        discountPercent > 50
      ) {
        continue;
      }
      const tierId =
        typeof t.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(t.id.trim())
          ? t.id.trim()
          : `tier_${minSubtotal}_${i}`;
      if (tierId === 'tier_1000' && minSubtotal === 1000 && discountPercent === 1) {
        continue;
      }
      const label =
        typeof t.label === 'string' && t.label.trim()
          ? t.label.trim().slice(0, 60)
          : `Unlock ${discountPercent}% OFF`;
      tiers.push({ id: tierId, minSubtotal, discountPercent, label });
    }
  }
  tiers.sort((a, b) => a.minSubtotal - b.minSubtotal);
  if (tiers.length === 0) {
    tiers = DEFAULT_AUTOMATIC_OFFER.tiers.map((t) => ({ ...t }));
  }

  return {
    id,
    name,
    enabled,
    startDate,
    endDate,
    allowCouponStacking,
    freeChargesEnabled,
    freeChargesThreshold,
    bannerMessage,
    unlockedTopMessage,
    tiers,
    ...(src.updatedAt !== undefined ? { updatedAt: src.updatedAt } : {}),
    ...(typeof src.updatedBy === 'string' ? { updatedBy: src.updatedBy } : {}),
  };
}

export const DEFAULT_CHECKOUT_CHARGES: CheckoutChargeRecord[] = [
  {
    id: 'delivery',
    name: 'Delivery Charge',
    description: 'Doorstep / Main Gate delivery fee (₹0 on self-collection & eligible free delivery)',
    amount: DEFAULT_DELIVERY_CHARGE,
    type: 'fixed',
    appliesOn: 'delivery_only',
    enabled: true,
    displayOrder: 1,
  },
  {
    id: 'handling',
    name: 'Packaging Charges',
    description: 'Hygienic food packaging fee',
    amount: DEFAULT_HANDLING_CHARGE,
    type: 'fixed',
    appliesOn: 'all',
    enabled: true,
    displayOrder: 2,
  },
];

export function buildFallbackCheckoutCharges(
  settings?: Partial<RestaurantSettings>
): CheckoutChargeRecord[] {
  const deliveryAmt =
    typeof settings?.deliveryCharge === 'number' && Number.isFinite(settings.deliveryCharge)
      ? Math.max(0, Math.round(settings.deliveryCharge))
      : DEFAULT_DELIVERY_CHARGE;
  const handlingAmt =
    typeof settings?.handlingCharge === 'number' && Number.isFinite(settings.handlingCharge)
      ? Math.max(0, Math.round(settings.handlingCharge))
      : DEFAULT_HANDLING_CHARGE;
  return [
    {
      ...DEFAULT_CHECKOUT_CHARGES[0],
      amount: deliveryAmt,
    },
    {
      ...DEFAULT_CHECKOUT_CHARGES[1],
      amount: handlingAmt,
    },
  ];
}

export function normalizeCheckoutCharge(
  raw: Partial<CheckoutChargeRecord>,
  fallbackOrder = 10
): CheckoutChargeRecord | null {
  const id = typeof raw.id === 'string' ? raw.id.trim().slice(0, 64) : '';
  const rawName = typeof raw.name === 'string' ? raw.name.trim().slice(0, 80) : '';
  const name =
    id === 'handling' && /^handling\s+charges?$/i.test(rawName)
      ? 'Packaging Charges'
      : rawName;
  if (!id || !/^[a-zA-Z0-9_-]+$/.test(id) || !name) {
    return null;
  }
  const type = raw.type === 'percentage' ? 'percentage' : 'fixed';
  const appliesOn = raw.appliesOn === 'delivery_only' ? 'delivery_only' : 'all';
  const numAmount = Number(raw.amount);
  const safeRawAmount = Number.isFinite(numAmount) && numAmount >= 0 ? numAmount : 0;
  const amount =
    type === 'percentage'
      ? Math.min(100, Math.round(safeRawAmount * 100) / 100)
      : Math.min(100000, Math.round(safeRawAmount));
  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : true;
  const orderNum = Number(raw.displayOrder);
  const displayOrder =
    Number.isFinite(orderNum) && orderNum >= 0
      ? Math.min(10000, Math.round(orderNum))
      : fallbackOrder;
  const description =
    typeof raw.description === 'string' && raw.description.trim()
      ? raw.description.trim().slice(0, 240)
      : undefined;

  return {
    id,
    name,
    ...(description ? { description } : {}),
    amount,
    type,
    appliesOn,
    enabled,
    displayOrder,
    ...(raw.createdAt !== undefined ? { createdAt: raw.createdAt } : {}),
    ...(raw.updatedAt !== undefined ? { updatedAt: raw.updatedAt } : {}),
  };
}

export function getCategoryImage(category: string): string {
  switch (category) {
    case 'Starters':
      return TANDOORI_STRIPS_IMAGE_URL;
    case 'Fries Corner':
      return SALTED_FRIES_IMAGE_URL;
    case 'Evening Snacks – Pizza Corner':
      return CHICKEN_PIZZA_IMAGE_URL;
    case 'Burger Corner':
      return MINI_CHICKEN_BURGER_IMAGE_URL;
    case 'Pasta Corner':
      return CHICKEN_PASTA_IMAGE_URL;
    case 'Additional Snacks':
      return VADA_PAV_IMAGE_URL;
    case 'Desserts':
      return GAJAR_HALWA_IMAGE_URL;
    case 'Cakes':
      return CHOCOLATE_TRUFFLE_CAKE_IMAGE_URL;
    default:
      return BIRYANI_TANDOORI_IMAGE_URL;
  }
}

export const BROASTED_CHICKEN_OPTIONS: FoodPortionOption[] = [
  { id: '1pc', label: '1 Piece', shortLabel: '1 Piece', pieces: 1, price: 100 },
  { id: '2pc', label: '2 Pieces Combo', shortLabel: '2 Pieces Combo', pieces: 2, price: 200 },
  { id: '4pc', label: '4 Pieces Combo', shortLabel: '4 Pieces Combo', pieces: 4, price: 360 },
  {
    id: '10pc',
    label: '10 Pieces Combo',
    shortLabel: '10 Pieces Combo (₹85/pc)',
    pieces: 10,
    price: 850,
  },
];

export const CHICKEN_KEBAB_OPTIONS: FoodPortionOption[] = [
  { id: 'half', label: 'Half (5 Pieces)', shortLabel: 'Half · 5 Pieces', pieces: 5, price: 160 },
  { id: 'full', label: 'Full (10 Pieces)', shortLabel: 'Full · 10 Pieces', pieces: 10, price: 320 },
];

export function getFoodPortionOptions(productId: string): FoodPortionOption[] | undefined {
  if (productId === 'broasted-chicken') {
    return BROASTED_CHICKEN_OPTIONS.map((o) => ({ ...o }));
  }
  if (productId === 'chicken-kebab') {
    return CHICKEN_KEBAB_OPTIONS.map((o) => ({ ...o }));
  }
  return undefined;
}

export const POPULAR_FOOD_PRIORITY_IDS: readonly string[] = [
  'chicken-biryani',
  'broasted-chicken',
  'chicken-popcorn',
  'loaded-chicken-fries',
  'chicken-pizza',
  'paneer-butter-masala',
];

export const NEW_ARRIVAL_FOOD_IDS = new Set<string>([
  'broasted-chicken',
  'full-tandoori-chicken-combo',
  'chicken-kebab',
  'butter-chicken-masala',
  'zaikora-special-parotta',
]);

export const INITIAL_FOOD_MENU: FoodMenuItem[] = [
  // Starters (exact display order)
  {
    id: 'broasted-chicken',
    name: 'Broasted Chicken',
    category: 'Starters',
    quantityLabel: '1 Piece',
    originalPrice: 100,
    portionOptions: BROASTED_CHICKEN_OPTIONS,
    isNewArrival: true,
    prepTimeMinutes: 60,
    description:
      'Golden-brown crispy broasted chicken with juicy seasoned meat inside. Served with Mayonnaise. Choose 1 piece or value combos (10 pieces at ₹85/piece).',
    imageUrl: BROASTED_CHICKEN_IMAGE_URL,
    available: true,
    isVeg: false,
    sortOrder: 1,
  },
  {
    id: 'full-tandoori-chicken-combo',
    name: 'Full Tandoori Chicken Combo',
    category: 'Starters',
    quantityLabel: '1 Full (8 pcs) + 4 Khubz + Green Chutney',
    originalPrice: 500,
    isNewArrival: true,
    prepTimeMinutes: 60,
    description:
      'A whole tandoori chicken (cut into 8 pieces) marinated in aromatic spices and roasted to perfection, served with four soft khubz and flavorful green chutney.',
    imageUrl: FULL_TANDOORI_CHICKEN_COMBO_IMAGE_URL,
    available: true,
    isVeg: false,
    sortOrder: 2,
  },
  {
    id: 'chicken-kebab',
    name: 'Chicken Kebab',
    category: 'Starters',
    quantityLabel: 'Half (5 Pieces)',
    originalPrice: 160,
    portionOptions: CHICKEN_KEBAB_OPTIONS,
    isNewArrival: true,
    prepTimeMinutes: 60,
    description:
      'Bangalore-style crispy oil-fried spiced chicken kebab served with mint chutney, onions, and lemon. Available in Half (5 pieces) and Full (10 pieces).',
    imageUrl: CHICKEN_KEBAB_IMAGE_URL,
    available: true,
    isVeg: false,
    sortOrder: 3,
  },
  {
    id: 'chicken-peri-peri-strips',
    name: 'Chicken Peri Peri Strips',
    category: 'Starters',
    quantityLabel: '6 pieces',
    originalPrice: 270,
    prepTimeMinutes: 25,
    description: 'Crispy spiced chicken strips dusted with house peri peri seasoning.',
    imageUrl: PERI_PERI_STRIPS_IMAGE_URL,
    available: true,
    sortOrder: 4,
  },
  {
    id: 'chicken-popcorn',
    name: 'Chicken Popcorn',
    category: 'Starters',
    quantityLabel: '12–13 pieces',
    originalPrice: 100,
    prepTimeMinutes: 20,
    description:
      'Crispy golden fried small, regular popcorn-sized boneless chicken bites seasoned with house spices. Intact, bite-sized pieces — 12 to 13 pieces per bowl.',
    imageUrl: CHICKEN_POPCORN_IMAGE_URL,
    available: true,
    sortOrder: 5,
  },
  {
    id: 'chicken-tandoori-strips',
    name: 'Chicken Tandoori Strips',
    category: 'Starters',
    quantityLabel: '6 pieces',
    originalPrice: 240,
    prepTimeMinutes: 25,
    description: 'Tender chicken strips marinated in traditional tandoori spices and seared golden.',
    imageUrl: TANDOORI_STRIPS_IMAGE_URL,
    available: true,
    sortOrder: 6,
  },
  {
    id: 'chicken-hariyali-strips',
    name: 'Chicken Hariyali Strips',
    category: 'Starters',
    quantityLabel: '6 pieces',
    originalPrice: 240,
    prepTimeMinutes: 25,
    description: 'Tender chicken strips marinated in fresh mint, coriander, and green chilli hariyali spices, seared golden with smoky char marks.',
    imageUrl: CHICKEN_HARIYALI_STRIPS_IMAGE_URL,
    available: true,
    sortOrder: 7,
  },
  {
    id: 'chicken-shami-kebab',
    name: 'Chicken Shami Kebab',
    category: 'Starters',
    quantityLabel: '2 pieces',
    originalPrice: 120,
    prepTimeMinutes: 25,
    description:
      'Tender pan-seared minced chicken and spiced lentil kebabs, crisp on the outside and juicy inside. One plate includes 2 pieces.',
    imageUrl: CHICKEN_SHAMI_KEBAB_IMAGE_URL,
    available: true,
    sortOrder: 8,
  },

  // Main Course – Lunch & Dinner
  {
    id: 'chicken-biryani',
    name: 'Chicken Biryani',
    category: 'Main Course – Lunch & Dinner',
    quantityLabel: '2 chicken pieces',
    originalPrice: 150,
    prepTimeMinutes: 60,
    description: 'Fragrant short-grain jeera samba rice layered with slow-cooked spiced chicken and caramelized onions.',
    imageUrl: BIRYANI_TANDOORI_IMAGE_URL,
    available: true,
    sortOrder: 3,
  },
  {
    id: 'chicken-tikka-biryani',
    name: 'Chicken Tikka Biryani',
    category: 'Main Course – Lunch & Dinner',
    quantityLabel: '3 boneless pieces',
    originalPrice: 180,
    prepTimeMinutes: 60,
    description: 'Fragrant short-grain jeera samba rice layered with 3 smoky, flame-charred boneless chicken tikka pieces and caramelized onions.',
    imageUrl: CHICKEN_TIKKA_BIRYANI_IMAGE_URL,
    available: true,
    sortOrder: 4,
  },
  {
    id: 'veg-biryani',
    name: 'Veg Biryani',
    category: 'Main Course – Lunch & Dinner',
    quantityLabel: '1 plate',
    originalPrice: 130,
    prepTimeMinutes: 45,
    description:
      'Fragrant spiced biryani rice layered with fresh seasonal vegetables, caramelized onions, and aromatic herbs.',
    imageUrl: VEG_BIRYANI_IMAGE_URL,
    available: true,
    sortOrder: 4.5,
  },
  {
    id: 'chicken-tandoori-masala',
    name: 'Chicken Tandoori Masala',
    category: 'Main Course – Lunch & Dinner',
    quantityLabel: '3 boneless pieces',
    originalPrice: 170,
    prepTimeMinutes: 35,
    description:
      'Three tender boneless tandoori chicken pieces cooked in a flavorful masala gravy, freshly prepared to order.',
    imageUrl: CHICKEN_TANDOORI_MASALA_IMAGE_URL,
    available: true,
    sortOrder: 5,
  },
  {
    id: 'butter-chicken-masala',
    name: 'Butter Chicken Masala',
    category: 'Main Course – Lunch & Dinner',
    quantityLabel: '3 medium pieces with gravy',
    originalPrice: 220,
    isNewArrival: true,
    prepTimeMinutes: 35,
    isVeg: false,
    description:
      'Tender chicken cooked in a rich, creamy and buttery tomato gravy, delicately seasoned with aromatic spices. Served with three medium-sized chicken pieces.',
    imageUrl: BUTTER_CHICKEN_MASALA_IMAGE_URL,
    available: true,
    sortOrder: 5.1,
  },
  {
    id: 'paneer-butter-masala',
    name: 'Paneer Butter Masala',
    category: 'Main Course – Lunch & Dinner',
    categories: ['Main Course – Lunch & Dinner', 'Vegetarian'],
    quantityLabel: '1 bowl',
    originalPrice: 170,
    prepTimeMinutes: 30,
    isVeg: true,
    description:
      'Soft paneer cubes cooked in a rich, creamy tomato and butter gravy, freshly prepared to order.',
    imageUrl: PANEER_BUTTER_MASALA_IMAGE_URL,
    available: true,
    sortOrder: 5.2,
  },
  {
    id: 'chapati',
    name: 'Chapati',
    category: 'Main Course – Lunch & Dinner',
    quantityLabel: '1 piece',
    originalPrice: 15,
    prepTimeMinutes: 15,
    description: 'Soft whole-wheat homestyle chapati cooked fresh on the tawa.',
    imageUrl: CHAPATI_IMAGE_URL,
    available: true,
    sortOrder: 6,
  },
  {
    id: 'zaikora-special-parotta',
    name: 'Zaikora Special Parotta',
    category: 'Main Course – Lunch & Dinner',
    categories: ['Main Course – Lunch & Dinner', 'Vegetarian'],
    quantityLabel: '1 Piece',
    originalPrice: 25,
    isNewArrival: true,
    prepTimeMinutes: 20,
    isVeg: true,
    description:
      'Introducing our signature square-shaped parotta, inspired by traditional Kerala-style parotta. Made with maida, featuring irresistibly soft, buttery and flaky layers. Freshly prepared and served hot, making it the perfect accompaniment to our delicious curries.',
    imageUrl: ZAIKORA_SPECIAL_PAROTTA_IMAGE_URL,
    available: true,
    sortOrder: 6.1,
  },
  {
    id: 'white-rice-main',
    name: 'White Rice',
    category: 'Main Course – Lunch & Dinner',
    quantityLabel: '1 plate',
    originalPrice: 60,
    prepTimeMinutes: 20,
    description: 'Steamed fluffy white rice prepared fresh to order.',
    imageUrl: WHITE_RICE_IMAGE_URL,
    available: true,
    sortOrder: 7,
  },

  // Evening Snacks – Pizza Corner
  {
    id: 'chicken-pizza',
    name: 'Chicken Pizza',
    category: 'Evening Snacks – Pizza Corner',
    quantityLabel: '8 inches',
    originalPrice: 220,
    prepTimeMinutes: 30,
    description: 'Hand-stretched 8-inch crust topped with spiced roasted chicken and melted mozzarella.',
    imageUrl: CHICKEN_PIZZA_IMAGE_URL,
    available: true,
    sortOrder: 11,
  },
  {
    id: 'veg-pizza',
    name: 'Veg Pizza',
    category: 'Evening Snacks – Pizza Corner',
    quantityLabel: '8 inches',
    originalPrice: 180,
    prepTimeMinutes: 25,
    description: '8-inch crisp pizza topped with fresh garden vegetables and rich tomato sauce.',
    imageUrl: VEG_PIZZA_IMAGE_URL,
    available: true,
    sortOrder: 12,
  },
  {
    id: 'paneer-pizza',
    name: 'Paneer Pizza',
    category: 'Evening Snacks – Pizza Corner',
    quantityLabel: '8 inches',
    originalPrice: 220,
    prepTimeMinutes: 30,
    description: '8-inch pizza loaded with marinated cottage cheese cubes and mozzarella.',
    imageUrl: PANEER_PIZZA_IMAGE_URL,
    available: true,
    sortOrder: 13,
  },
  {
    id: 'mini-chicken-pizza',
    name: 'Mini Chicken Pizza',
    category: 'Evening Snacks – Pizza Corner',
    quantityLabel: '3 pieces',
    originalPrice: 220,
    prepTimeMinutes: 25,
    description: 'Trio of bite-sized chicken pizzas baked golden for evening cravings.',
    imageUrl: MINI_CHICKEN_PIZZA_IMAGE_URL,
    available: true,
    sortOrder: 14,
  },
  {
    id: 'mini-veg-pizza',
    name: 'Mini Veg Pizza',
    category: 'Evening Snacks – Pizza Corner',
    quantityLabel: '3 pieces',
    originalPrice: 200,
    prepTimeMinutes: 25,
    description: 'Three crisp mini vegetable pizzas topped with melted cheese.',
    imageUrl: MINI_VEG_PIZZA_IMAGE_URL,
    available: true,
    sortOrder: 15,
  },

  // Burger Corner
  {
    id: 'mini-chicken-burger',
    name: 'Mini Chicken Burger',
    category: 'Burger Corner',
    quantityLabel: '3 pieces/plate',
    originalPrice: 120,
    prepTimeMinutes: 25,
    description: 'Three slider-sized crispy chicken burgers in toasted brioche buns.',
    imageUrl: MINI_CHICKEN_BURGER_IMAGE_URL,
    available: true,
    sortOrder: 16,
  },
  {
    id: 'mini-veg-burger',
    name: 'Mini Veg Burger',
    category: 'Burger Corner',
    quantityLabel: '3 pieces/plate',
    originalPrice: 100,
    prepTimeMinutes: 25,
    description: 'Three golden vegetable patty sliders served with signature sauce.',
    imageUrl: MINI_VEG_BURGER_IMAGE_URL,
    available: true,
    sortOrder: 17,
  },

  // Fries Corner
  {
    id: 'salted-fries',
    name: 'Salted Fries',
    category: 'Fries Corner',
    quantityLabel: '1 serving',
    originalPrice: 70,
    prepTimeMinutes: 15,
    description: 'Crisp golden potato fries lightly finished with sea salt.',
    imageUrl: SALTED_FRIES_IMAGE_URL,
    available: true,
    sortOrder: 18,
  },
  {
    id: 'peri-peri-fries',
    name: 'Peri Peri Fries',
    category: 'Fries Corner',
    quantityLabel: '1 serving',
    originalPrice: 80,
    prepTimeMinutes: 15,
    description: 'Crispy fries tossed in tangy, smoky peri peri spice blend.',
    imageUrl: PERI_PERI_FRIES_IMAGE_URL,
    available: true,
    sortOrder: 19,
  },
  {
    id: 'loaded-chicken-fries',
    name: 'Loaded Chicken Fries',
    category: 'Fries Corner',
    quantityLabel: '1 serving',
    originalPrice: 160,
    prepTimeMinutes: 25,
    description: 'Golden fries topped with seasoned chicken, creamy sauce, and melted cheese.',
    imageUrl: LOADED_FRIES_IMAGE_URL,
    available: true,
    sortOrder: 20,
  },

  // Pasta Corner
  {
    id: 'chicken-white-sauce-pasta',
    name: 'Chicken White Sauce Pasta',
    category: 'Pasta Corner',
    quantityLabel: '1 serving',
    originalPrice: 150,
    prepTimeMinutes: 25,
    description: 'Penne tossed with tender chicken in a velvety garlic herb cream sauce.',
    imageUrl: CHICKEN_PASTA_IMAGE_URL,
    available: true,
    sortOrder: 21,
  },
  {
    id: 'veg-white-sauce-pasta',
    name: 'Veg White Sauce Pasta',
    category: 'Pasta Corner',
    quantityLabel: '1 serving',
    originalPrice: 120,
    prepTimeMinutes: 25,
    description: 'Creamy white sauce pasta folded with sautéed seasonal vegetables.',
    imageUrl: VEG_PASTA_IMAGE_URL,
    available: true,
    sortOrder: 22,
  },

  // Additional Snacks
  {
    id: 'vada-pav',
    name: 'Vada Pav',
    category: 'Additional Snacks',
    quantityLabel: '1 piece',
    originalPrice: 40,
    prepTimeMinutes: 15,
    description: 'Classic spiced potato fritter tucked inside soft pav with garlic chutney.',
    imageUrl: VADA_PAV_IMAGE_URL,
    available: true,
    sortOrder: 23,
  },

  // Desserts
  {
    id: 'gajar-ka-halwa',
    name: 'Gajar Ka Halwa',
    category: 'Desserts',
    quantityLabel: '100 grams',
    originalPrice: 100,
    prepTimeMinutes: 10,
    description: 'Slow-simmered red carrot pudding enriched with khoya, ghee, and nuts.',
    imageUrl: GAJAR_HALWA_IMAGE_URL,
    available: true,
    sortOrder: 24,
  },
  {
    id: 'shahi-firni',
    name: 'Shahi Firni',
    category: 'Desserts',
    quantityLabel: '100 grams',
    originalPrice: 60,
    prepTimeMinutes: 10,
    description: 'Silky saffron-cardamom rice pudding chilled in traditional style.',
    imageUrl: SHAHI_FIRNI_IMAGE_URL,
    available: true,
    sortOrder: 25,
  },
  {
    id: 'ande-ki-mithai',
    name: 'Ande Ki Mithai',
    category: 'Desserts',
    quantityLabel: '1 piece',
    originalPrice: 70,
    prepTimeMinutes: 10,
    description: 'Rich baked Nawabi sweet crafted with slow-cooked milk solids and cardamom.',
    imageUrl: ANDE_KI_MITHAI_IMAGE_URL,
    available: true,
    sortOrder: 26,
  },
  {
    id: 'brownie-bites-with-chocolate-dip',
    name: 'Brownie Bites with Chocolate Dip',
    category: 'Desserts',
    categories: ['Desserts', 'Cakes'],
    quantityLabel: '1 plate',
    originalPrice: 170,
    prepTimeMinutes: 60,
    description:
      'Small, soft, rich brownie-style cake pieces cut into bite-sized cubes, served with a separate container of smooth melted chocolate dip. Customers can dip the brownie bites into the chocolate sauce and enjoy.',
    imageUrl: BROWNIE_BITES_DIP_IMAGE_URL,
    available: true,
    sortOrder: 27,
  },
  {
    id: 'choco-lava-cake',
    name: 'Choco Lava Cake',
    category: 'Desserts',
    categories: ['Desserts', 'Cakes'],
    quantityLabel: '1 piece',
    originalPrice: 60,
    prepTimeMinutes: 20,
    description: 'Warm, rich dark chocolate cake baked fresh with a glossy molten chocolate ganache center.',
    imageUrl: CHOCO_LAVA_CAKE_IMAGE_URL,
    available: true,
    sortOrder: 28,
  },
];

export const INITIAL_CAKE_MENU: CakeMenuItem[] = [
  {
    id: 'bento-cake',
    name: 'Bento Cake',
    cakeType: 'bento',
    quantityLabel: '1 cake',
    originalPrice: 250,
    priceUnit: 'per cake',
    prepTimeMinutes: 60,
    flavours: ['Vanilla', 'Chocolate', 'Pineapple'],
    notice: 'Minimum ordering notice: one hour before.',
    orderableOnline: true,
    eligibleForAutoDiscount: true,
    description:
      'A freshly prepared mini celebration cake with smooth frosting, available in vanilla, chocolate and pineapple flavors.',
    imageUrl: BENTO_CAKE_IMAGE_URL,
    available: true,
    sortOrder: 1,
  },
  {
    id: 'chocolate-truffle-bento-cake',
    name: 'Chocolate Truffle Bento Cake',
    cakeType: 'bento',
    quantityLabel: '1 cake',
    originalPrice: 350,
    priceUnit: 'per cake',
    prepTimeMinutes: 60,
    flavours: ['Chocolate Truffle'],
    notice: 'Minimum ordering notice: one hour before.',
    orderableOnline: true,
    eligibleForAutoDiscount: true,
    description:
      'A rich chocolate bento cake layered with smooth chocolate truffle and finished with chocolate ganache.',
    imageUrl: CHOCOLATE_TRUFFLE_BENTO_CAKE_IMAGE_URL,
    available: true,
    sortOrder: 2,
  },
  {
    id: 'chocolate-truffle-cake',
    name: 'Chocolate Truffle Cake',
    cakeType: 'truffle',
    categories: ['Cakes', 'Desserts'],
    quantityLabel: 'per kg',
    originalPrice: 1200,
    priceUnit: 'per kg',
    prepTimeMinutes: 180,
    weightOptions: [
      { label: '500 grams', grams: 500, multiplier: 0.5 },
      { label: '1 kilogram', grams: 1000, multiplier: 1 },
      { label: '1.5 kilograms', grams: 1500, multiplier: 1.5 },
      { label: '2 kilograms', grams: 2000, multiplier: 2 },
    ],
    isPreOrderOnly: true,
    minAdvanceDays: 1,
    flavours: [],
    notice: 'Pre-order only — Order at least 1 day in advance.',
    orderableOnline: true,
    eligibleForAutoDiscount: false,
    description:
      'A rich, smooth chocolate truffle cake with chocolate ganache and a luxurious chocolate flavour. Made fresh upon advance order.',
    imageUrl: CHOCOLATE_TRUFFLE_CAKE_IMAGE_URL,
    available: true,
    sortOrder: 3,
  },
];
