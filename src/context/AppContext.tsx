import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  CHICKEN_TANDOORI_MASALA_IMAGE_URL,
  DEFAULT_AUTOMATIC_OFFER,
  DEFAULT_SETTINGS,
  INITIAL_CAKE_MENU,
  INITIAL_FOOD_MENU,
  buildFallbackCheckoutCharges,
  getCategoryImage,
  getFoodPortionOptions,
  isDiscontinuedCakeItem,
  isDiscontinuedFoodItem,
  normalizeAutomaticOffer,
  normalizeCheckoutCharge,
  resolveCakeItemImage,
  resolveFoodItemImage,
} from '../data/catalog';
import { auth, db, handleFirestoreError, OperationType, testConnection } from '../lib/firebase';
import { triggerAddToCartFirework } from '../lib/fireworkEvents';
import {
  clampCartToInventory,
  getRemainingAddableQuantity,
  isItemOrderable,
  normalizeInventoryFields,
} from '../lib/inventory';
import {
  DEFAULT_DELIVERY_SETTINGS,
  normalizeDeliveryLocation,
  normalizeDeliverySettings,
  resolveEffectiveDeliveryLocations,
} from '../lib/deliveryLocations';
import { CATEGORY_TO_SECTION_ID } from '../lib/mediaStorage';
import { normalizePrepCalculationMethod } from '../lib/prepTime';
import type {
  AdminRole,
  AdminUserRecord,
  AutomaticOfferConfig,
  CakeMenuItem,
  CartItem,
  CheckoutChargeRecord,
  CouponRecord,
  CustomerAddress,
  CustomerHistoryArchiveRecord,
  CustomerNotification,
  CustomerProfile,
  DeliveryLocationRecord,
  DeliverySettingsRecord,
  FoodMenuItem,
  MediaAssetRecord,
  OrderRecord,
  PaymentRecord,
  PhoneAccountRecord,
  RestaurantSettings,
  ServerConfigStatus,
  SiteMediaSectionRecord,
} from '../types';

const CART_STORAGE_KEY = 'zaikora_kitchens_cart_v1';

export interface DltPhoneSession {
  phone: string;
  name?: string;
  email?: string;
  marketingConsent?: boolean;
  sessionToken: string;
}

interface AppContextValue {
  user: User | null;
  authReady: boolean;
  initialLoading: boolean;
  dltPhoneSession: DltPhoneSession | null;
  setDltPhoneSession: (session: DltPhoneSession | null) => void;
  verifiedPhone: string;
  customerName: string;
  customerEmail: string;
  customerMarketingConsent: boolean;
  phoneAccount: PhoneAccountRecord | null;
  isCustomerAuthenticated: boolean;
  customerProfile: CustomerProfile | null;
  addresses: CustomerAddress[];
  addressesLoading: boolean;
  refreshAddresses: () => Promise<void>;
  saveCustomerAddress: (
    payload: Omit<CustomerAddress, 'id' | 'customerId' | 'createdAt' | 'updatedAt'> & { id?: string }
  ) => Promise<{ ok: boolean; address?: CustomerAddress; error?: string }>;
  updateCustomerAddress: (
    addressId: string,
    payload: Partial<Omit<CustomerAddress, 'id' | 'customerId' | 'createdAt' | 'updatedAt'>>
  ) => Promise<{ ok: boolean; error?: string }>;
  setDefaultCustomerAddress: (addressId: string) => Promise<{ ok: boolean; error?: string }>;
  deleteCustomerAddress: (addressId: string) => Promise<{ ok: boolean; error?: string }>;
  notifications: CustomerNotification[];
  orders: OrderRecord[];
  archivedOrders: CustomerHistoryArchiveRecord[];
  payments: PaymentRecord[];
  adminRecord: AdminUserRecord | null;
  adminRole: AdminRole | null;
  adminSessionToken: string | null;
  setAdminSessionToken: (token: string | null) => void;
  lockAdminSession: () => Promise<void>;
  isAdmin: boolean;
  isOperationalAdmin: boolean;
  isAccountingAccess: boolean;
  isCaReviewer: boolean;
  foodMenu: FoodMenuItem[];
  foodMenuSynced: boolean;
  cakeMenu: CakeMenuItem[];
  cakeMenuSynced: boolean;
  siteMedia: Record<string, SiteMediaSectionRecord>;
  mediaLibrary: MediaAssetRecord[];
  resolveSectionMedia: (
    sectionId: string,
    fallbackImageUrl: string
  ) => {
    mediaUrl: string;
    derivativeUrl?: string;
    mediaType: 'image' | 'video';
    label?: string;
  };
  resolveCategoryImage: (categoryName: string) => { src: string; derivativeSrc?: string };
  settings: RestaurantSettings;
  isRestaurantOpen: boolean;
  checkoutCharges: CheckoutChargeRecord[];
  checkoutChargesSynced: boolean;
  deliveryLocations: DeliveryLocationRecord[];
  rawFirestoreDeliveryLocations: DeliveryLocationRecord[];
  deliveryLocationsSeeded: boolean;
  deliverySettings: DeliverySettingsRecord;
  automaticOffer: AutomaticOfferConfig;
  serverConfig: ServerConfigStatus;
  cart: CartItem[];
  totalCartItems: number;
  stockNotice: string | null;
  dismissStockNotice: () => void;
  appliedCoupon: CouponRecord | null;
  setAppliedCoupon: (coupon: CouponRecord | null) => void;
  addToCart: (item: Omit<CartItem, 'quantity'> & { quantity?: number }) => void;
  updateCartQuantity: (cartKey: string, quantity: number) => void;
  updateCartDeliveryDate: (cartKey: string, scheduledDeliveryDate: string) => void;
  removeFromCart: (cartKey: string) => void;
  clearCart: () => void;
  logout: () => Promise<void>;
  refreshServerConfig: () => Promise<void>;
  getApiAuthHeaders: (forceRefresh?: boolean) => Promise<Record<string, string>>;
  getAdminApiAuthHeaders: (forceRefresh?: boolean) => Promise<Record<string, string>>;
  ensureCustomerProfile: (
    u: User,
    explicitName?: string,
    explicitPhone?: string,
    explicitEmail?: string,
    explicitMarketingConsent?: boolean
  ) => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

function sanitizeCartItems(raw: unknown): CartItem[] {
  if (!Array.isArray(raw)) return [];
  const merged = new Map<string, CartItem>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Partial<CartItem>;
    const cartKey = typeof item.cartKey === 'string' ? item.cartKey.trim() : '';
    const productId = typeof item.productId === 'string' ? item.productId.trim() : '';
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    const qty = Math.round(Number(item.quantity));
    const price = Number(item.originalPrice);
    if (!cartKey || !productId || !name || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price < 0) {
      continue;
    }
    const clampedQty = Math.min(100, qty);
    const existing = merged.get(cartKey);
    if (existing) {
      existing.quantity = Math.min(100, existing.quantity + clampedQty);
    } else {
      merged.set(cartKey, {
        cartKey,
        productId,
        productType: item.productType === 'cake' ? 'cake' : 'food',
        name,
        quantityLabel: typeof item.quantityLabel === 'string' ? item.quantityLabel : '',
        originalPrice: Math.round(price),
        eligibleForAutoDiscount: Boolean(item.eligibleForAutoDiscount),
        selectedFlavour: typeof item.selectedFlavour === 'string' ? item.selectedFlavour : undefined,
        selectedWeightLabel:
          typeof item.selectedWeightLabel === 'string' ? item.selectedWeightLabel : undefined,
        selectedWeightGrams:
          typeof item.selectedWeightGrams === 'number' && Number.isFinite(item.selectedWeightGrams)
            ? Math.round(item.selectedWeightGrams)
            : undefined,
        scheduledDeliveryDate:
          typeof item.scheduledDeliveryDate === 'string'
            ? item.scheduledDeliveryDate
            : undefined,
        prepTimeMinutes:
          typeof item.prepTimeMinutes === 'number' && Number.isFinite(item.prepTimeMinutes)
            ? Math.round(item.prepTimeMinutes)
            : undefined,
        isPreOrderOnly:
          typeof item.isPreOrderOnly === 'boolean' ? item.isPreOrderOnly : undefined,
        minAdvanceDays:
          typeof item.minAdvanceDays === 'number' && Number.isFinite(item.minAdvanceDays)
            ? Math.round(item.minAdvanceDays)
            : undefined,
        imageUrl: typeof item.imageUrl === 'string' ? item.imageUrl : undefined,
        quantity: clampedQty,
      });
    }
  }
  return Array.from(merged.values());
}

function loadInitialCart(): CartItem[] {
  try {
    const raw = localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return [];
    return sanitizeCartItems(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [dltSessionReady, setDltSessionReady] = useState(false);
  const [dltPhoneSession, setDltPhoneSession] = useState<DltPhoneSession | null>(null);
  const [adminSessionReady, setAdminSessionReady] = useState(false);
  const [adminSessionToken, setAdminSessionToken] = useState<string | null>(null);
  const [catalogLoaded, setCatalogLoaded] = useState(false);

  const [customerProfile, setCustomerProfile] = useState<CustomerProfile | null>(null);
  const [phoneAccount, setPhoneAccount] = useState<PhoneAccountRecord | null>(null);
  const [addresses, setAddresses] = useState<CustomerAddress[]>([]);
  const [addressesLoading, setAddressesLoading] = useState(false);
  const [notifications, setNotifications] = useState<CustomerNotification[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [archivedOrders, setArchivedOrders] = useState<CustomerHistoryArchiveRecord[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [adminRecord, setAdminRecord] = useState<AdminUserRecord | null>(null);

  const [firestoreFoodMenu, setFirestoreFoodMenu] = useState<FoodMenuItem[]>([]);
  const [firestoreCakeMenu, setFirestoreCakeMenu] = useState<CakeMenuItem[]>([]);
  const [siteMedia, setSiteMedia] = useState<Record<string, SiteMediaSectionRecord>>({});
  const [mediaLibrary, setMediaLibrary] = useState<MediaAssetRecord[]>([]);
  const [settings, setSettings] = useState<RestaurantSettings>(DEFAULT_SETTINGS);
  const [firestoreCheckoutCharges, setFirestoreCheckoutCharges] = useState<CheckoutChargeRecord[]>([]);
  const [rawFirestoreDeliveryLocations, setRawFirestoreDeliveryLocations] = useState<DeliveryLocationRecord[]>([]);
  const [deliverySettings, setDeliverySettings] = useState<DeliverySettingsRecord>(DEFAULT_DELIVERY_SETTINGS);
  const [automaticOffer, setAutomaticOffer] = useState<AutomaticOfferConfig>(DEFAULT_AUTOMATIC_OFFER);

  const [cart, setCart] = useState<CartItem[]>(loadInitialCart);
  const [stockNotice, setStockNotice] = useState<string | null>(null);
  const [appliedCoupon, setAppliedCoupon] = useState<CouponRecord | null>(null);
  const dismissStockNotice = () => setStockNotice(null);
  const [serverConfig, setServerConfig] = useState<ServerConfigStatus>({
    razorpayConfigured: false,
    razorpayWebhookConfigured: false,
    razorpayMode: 'unconfigured',
  });

  const refreshServerConfig = async () => {
    try {
      const res = await fetch('/api/config/status', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as ServerConfigStatus;
        setServerConfig(data);
      }
    } catch {
      // Non-fatal network check
    }
  };

  const persistCartToStorage = (items: CartItem[]) => {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
    } catch {
      // Ignore storage quota errors
    }
  };

  useEffect(() => {
    persistCartToStorage(cart);
  }, [cart]);

  useEffect(() => {
    const syncFromStorage = () => {
      const latest = loadInitialCart();
      setCart((prev) => {
        const prevJson = JSON.stringify(prev);
        const nextJson = JSON.stringify(latest);
        return prevJson === nextJson ? prev : latest;
      });
    };

    const handleStorage = (e: StorageEvent) => {
      if (!e.key || e.key === CART_STORAGE_KEY) {
        syncFromStorage();
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncFromStorage();
      }
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener('pageshow', syncFromStorage);
    window.addEventListener('focus', syncFromStorage);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('pageshow', syncFromStorage);
      window.removeEventListener('focus', syncFromStorage);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  useEffect(() => {
    testConnection();
    refreshServerConfig();

    let cancelled = false;
    fetch('/api/auth/session', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { authenticated?: boolean; phone?: string; name?: string | null; email?: string | null; sessionToken?: string } | null) => {
        if (!cancelled && data?.authenticated && data.phone && data.sessionToken) {
          setDltPhoneSession({
            phone: data.phone,
            name: data.name || undefined,
            email: data.email || undefined,
            sessionToken: data.sessionToken,
          });
        }
      })
      .catch(() => {
        // Non-fatal session hydration check
      })
      .finally(() => {
        if (!cancelled) setDltSessionReady(true);
      });

    fetch('/api/admin/session', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { unlocked?: boolean; sessionToken?: string | null } | null) => {
        if (!cancelled && data?.unlocked && data.sessionToken) {
          setAdminSessionToken(data.sessionToken);
        }
      })
      .catch(() => {
        // Non-fatal admin session check
      })
      .finally(() => {
        if (!cancelled) setAdminSessionReady(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  const isPermissionError = (err: unknown): boolean => {
    const code = (err as { code?: string } | null)?.code;
    const msg = err instanceof Error ? err.message : String(err ?? '');
    return (
      code === 'permission-denied' ||
      msg.toLowerCase().includes('missing or insufficient permissions')
    );
  };

  // Public catalog & settings listeners
  useEffect(() => {
    const catalogFallbackTimer = window.setTimeout(() => {
      setCatalogLoaded(true);
    }, 2500);

    const foodQuery = query(collection(db, 'food_menu'), orderBy('sortOrder', 'asc'));
    const unsubFood = onSnapshot(
      foodQuery,
      (snap) => {
        window.clearTimeout(catalogFallbackTimer);
        const items = snap.docs.map((d) => d.data() as FoodMenuItem);
        setFirestoreFoodMenu(items);
        setCatalogLoaded(true);
      },
      (err) => {
        window.clearTimeout(catalogFallbackTimer);
        setCatalogLoaded(true);
        if (isPermissionError(err)) {
          handleFirestoreError(err, OperationType.LIST, 'food_menu');
        }
      }
    );

    const cakeQuery = query(collection(db, 'cake_menu'), orderBy('sortOrder', 'asc'));
    const unsubCakes = onSnapshot(
      cakeQuery,
      (snap) => {
        const items = snap.docs.map((d) => d.data() as CakeMenuItem);
        setFirestoreCakeMenu(items);
      },
      (err) => {
        if (isPermissionError(err)) {
          handleFirestoreError(err, OperationType.LIST, 'cake_menu');
        }
      }
    );

    const unsubSettings = onSnapshot(
      doc(db, 'restaurant_settings', 'config'),
      (snap) => {
        if (snap.exists()) {
          const raw = snap.data() as Partial<RestaurantSettings>;
          setSettings({
            ...DEFAULT_SETTINGS,
            ...raw,
            prepCalculationMethod: normalizePrepCalculationMethod(raw.prepCalculationMethod),
            prepBufferMinutes:
              typeof raw.prepBufferMinutes === 'number' && Number.isFinite(raw.prepBufferMinutes)
                ? Math.max(0, Math.min(240, Math.round(raw.prepBufferMinutes)))
                : DEFAULT_SETTINGS.prepBufferMinutes ?? 10,
            isAcceptingOrders: raw.isAcceptingOrders !== false,
            whatsappNumber: raw.whatsappNumber?.trim() || DEFAULT_SETTINGS.whatsappNumber,
            contactPhone: raw.contactPhone?.trim() || DEFAULT_SETTINGS.contactPhone,
            contactEmail: raw.contactEmail?.trim() || DEFAULT_SETTINGS.contactEmail,
            studioPhone: raw.studioPhone?.trim() || DEFAULT_SETTINGS.studioPhone,
            studioEmail: raw.studioEmail?.trim() || DEFAULT_SETTINGS.studioEmail,
            studioInstagram: raw.studioInstagram?.trim() || DEFAULT_SETTINGS.studioInstagram,
            deletedFoodIds: Array.isArray(raw.deletedFoodIds)
              ? raw.deletedFoodIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
              : [],
            deletedCakeIds: Array.isArray(raw.deletedCakeIds)
              ? raw.deletedCakeIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
              : [],
          });
        } else {
          setSettings(DEFAULT_SETTINGS);
        }
      },
      (err) => {
        if (isPermissionError(err)) {
          handleFirestoreError(err, OperationType.GET, 'restaurant_settings/config');
        }
      }
    );

    const unsubSiteMedia = onSnapshot(
      collection(db, 'site_media'),
      (snap) => {
        const next: Record<string, SiteMediaSectionRecord> = {};
        for (const d of snap.docs) {
          const data = d.data() as SiteMediaSectionRecord;
          if (data?.sectionId && data?.mediaUrl) {
            next[data.sectionId] = data;
          }
        }
        setSiteMedia(next);
      },
      () => {
        // Public site_media fallback remains active if rules/connection temporarily unavailable
      }
    );

    const chargesQuery = query(
      collection(db, 'checkout_charges'),
      orderBy('displayOrder', 'asc')
    );
    const unsubCharges = onSnapshot(
      chargesQuery,
      (snap) => {
        const list = snap.docs
          .map((d, idx) =>
            normalizeCheckoutCharge({ ...(d.data() as Record<string, unknown>), id: d.id }, idx + 1)
          )
          .filter((c): c is CheckoutChargeRecord => c !== null)
          .sort((a, b) => a.displayOrder - b.displayOrder);
        setFirestoreCheckoutCharges(list);
      },
      (err) => {
        if (isPermissionError(err)) {
          handleFirestoreError(err, OperationType.LIST, 'checkout_charges');
        }
      }
    );

    const deliveryLocQuery = query(
      collection(db, 'delivery_locations'),
      orderBy('displayOrder', 'asc')
    );
    const unsubDeliveryLocs = onSnapshot(
      deliveryLocQuery,
      (snap) => {
        const list = snap.docs
          .map((d, idx) =>
            normalizeDeliveryLocation({ ...(d.data() as Record<string, unknown>), id: d.id }, idx + 1)
          )
          .filter((item): item is DeliveryLocationRecord => item !== null)
          .sort((a, b) => a.displayOrder - b.displayOrder);
        setRawFirestoreDeliveryLocations(list);
      },
      (err) => {
        if (isPermissionError(err)) {
          handleFirestoreError(err, OperationType.LIST, 'delivery_locations');
        }
      }
    );

    const unsubDeliverySettings = onSnapshot(
      doc(db, 'delivery_settings', 'config'),
      (snap) => {
        if (snap.exists()) {
          setDeliverySettings(normalizeDeliverySettings(snap.data() as Record<string, unknown>));
        } else {
          setDeliverySettings(DEFAULT_DELIVERY_SETTINGS);
        }
      },
      (err) => {
        if (isPermissionError(err)) {
          handleFirestoreError(err, OperationType.GET, 'delivery_settings/config');
        }
      }
    );

    const unsubAutomaticOffer = onSnapshot(
      doc(db, 'automatic_offers', 'festive_savings'),
      (snap) => {
        if (snap.exists()) {
          setAutomaticOffer(normalizeAutomaticOffer(snap.data() as Record<string, unknown>));
        } else {
          setAutomaticOffer(DEFAULT_AUTOMATIC_OFFER);
        }
      },
      () => {
        setAutomaticOffer(DEFAULT_AUTOMATIC_OFFER);
      }
    );

    return () => {
      window.clearTimeout(catalogFallbackTimer);
      unsubFood();
      unsubCakes();
      unsubSettings();
      unsubSiteMedia();
      unsubCharges();
      unsubDeliveryLocs();
      unsubDeliverySettings();
      unsubAutomaticOffer();
    };
  }, []);

  // User-scoped listeners (only attached when authenticated)
  useEffect(() => {
    if (!authReady || !user) {
      setCustomerProfile(null);
      setAddresses([]);
      setNotifications([]);
      setOrders([]);
      setArchivedOrders([]);
      setPayments([]);
      setAdminRecord(null);
      return;
    }

    const uid = user.uid;

    const unsubCustomer = onSnapshot(
      doc(db, 'customers', uid),
      (snap) => {
        setCustomerProfile(snap.exists() ? (snap.data() as CustomerProfile) : null);
      },
      (err) => {
        if (isPermissionError(err)) {
          handleFirestoreError(err, OperationType.GET, `customers/${uid}`);
        }
      }
    );

    const unsubAddresses = onSnapshot(
      collection(db, 'customers', uid, 'addresses'),
      (snap) => {
        // Fallback only when phone session vault isn't active yet
        if (!dltPhoneSession?.sessionToken) {
          setAddresses(snap.docs.map((d) => d.data() as CustomerAddress));
        }
      },
      (err) => {
        if (isPermissionError(err)) {
          handleFirestoreError(err, OperationType.LIST, `customers/${uid}/addresses`);
        }
      }
    );

    const notifQuery = query(
      collection(db, 'customers', uid, 'notifications'),
      orderBy('createdAt', 'desc')
    );
    const unsubNotifs = onSnapshot(
      notifQuery,
      (snap) => {
        setNotifications(snap.docs.map((d) => d.data() as CustomerNotification));
      },
      (err) => {
        if (isPermissionError(err)) {
          handleFirestoreError(err, OperationType.LIST, `customers/${uid}/notifications`);
        }
      }
    );

    const ordersQuery = query(
      collection(db, 'orders'),
      where('customerId', '==', uid),
      orderBy('createdAt', 'desc')
    );
    const unsubOrders = onSnapshot(
      ordersQuery,
      (snap) => {
        setOrders(
          snap.docs
            .map((d) => d.data() as OrderRecord)
            .filter((o) => o.isDeleted !== true)
        );
      },
      (err) => {
        if (isPermissionError(err)) {
          handleFirestoreError(err, OperationType.LIST, 'orders');
        }
      }
    );

    const archivedOrdersQuery = query(
      collection(db, 'customer_history_archives'),
      where('customerId', '==', uid)
    );
    const unsubArchivedOrders = onSnapshot(
      archivedOrdersQuery,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as CustomerHistoryArchiveRecord);
        list.sort((a, b) => (b.orderCreatedAt || '').localeCompare(a.orderCreatedAt || ''));
        setArchivedOrders(list);
      },
      () => {
        setArchivedOrders([]);
      }
    );

    const paymentsQuery = query(
      collection(db, 'payments'),
      where('customerId', '==', uid),
      orderBy('createdAt', 'desc')
    );
    const unsubPayments = onSnapshot(
      paymentsQuery,
      (snap) => {
        setPayments(snap.docs.map((d) => d.data() as PaymentRecord));
      },
      (err) => {
        if (isPermissionError(err)) {
          handleFirestoreError(err, OperationType.LIST, 'payments');
        }
      }
    );

    const unsubAdmin = onSnapshot(
      doc(db, 'admins', uid),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as AdminUserRecord;
          setAdminRecord(data.active ? data : null);
        } else {
          setAdminRecord(null);
        }
      },
      () => {
        setAdminRecord(null);
      }
    );

    return () => {
      unsubCustomer();
      unsubAddresses();
      unsubNotifs();
      unsubOrders();
      unsubArchivedOrders();
      unsubPayments();
      unsubAdmin();
    };
  }, [authReady, user, dltPhoneSession?.sessionToken]);

  const verifiedPhone =
    dltPhoneSession?.phone || customerProfile?.phone || user?.phoneNumber || '';

  const customerName =
    customerProfile?.name || phoneAccount?.name || dltPhoneSession?.name || '';

  const customerEmail =
    customerProfile?.email || phoneAccount?.email || dltPhoneSession?.email || '';

  const customerMarketingConsent =
    typeof customerProfile?.marketingConsent === 'boolean'
      ? customerProfile.marketingConsent
      : Boolean(phoneAccount?.marketingConsent);

  useEffect(() => {
    if (!authReady || !user || !verifiedPhone) {
      setPhoneAccount(null);
      return;
    }
    const phoneId = verifiedPhone.replace(/\D/g, '');
    if (!/^91[6-9]\d{9}$/.test(phoneId)) {
      setPhoneAccount(null);
      return;
    }
    const unsubPhoneAccount = onSnapshot(
      doc(db, 'phone_accounts', phoneId),
      (snap) => {
        setPhoneAccount(snap.exists() ? (snap.data() as PhoneAccountRecord) : null);
      },
      () => {
        setPhoneAccount(null);
      }
    );
    return () => unsubPhoneAccount();
  }, [authReady, user, verifiedPhone]);

  const isCustomerAuthenticated = Boolean(user && verifiedPhone);

  const getApiAuthHeaders = async (forceRefresh = false): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    };
    const activeUser = auth.currentUser || user;
    if (activeUser) {
      const idToken = await activeUser.getIdToken(Boolean(forceRefresh));
      headers['X-Firebase-Auth'] = idToken;
      if (!dltPhoneSession?.sessionToken) {
        headers.Authorization = `Bearer ${idToken}`;
      }
    }
    if (dltPhoneSession?.sessionToken) {
      headers.Authorization = `Bearer ${dltPhoneSession.sessionToken}`;
    }
    return headers;
  };

  const getVaultApiAuthHeaders = useCallback(
    async (forceRefresh = false): Promise<Record<string, string>> => {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      };
      const activeUser = auth.currentUser || user;
      if (activeUser) {
        const idToken = await activeUser.getIdToken(Boolean(forceRefresh));
        headers.Authorization = `Bearer ${idToken}`;
      }
      if (dltPhoneSession?.sessionToken) {
        headers['X-Zaikora-Session'] = dltPhoneSession.sessionToken;
      }
      return headers;
    },
    [user, dltPhoneSession?.sessionToken]
  );

  const refreshAddresses = useCallback(async () => {
    if (!authReady || !user || !dltPhoneSession?.sessionToken) {
      return;
    }
    setAddressesLoading(true);
    try {
      const headers = await getVaultApiAuthHeaders();
      const res = await fetch('/api/customer/addresses', {
        method: 'GET',
        credentials: 'include',
        headers,
        cache: 'no-store',
      });
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as {
          addresses?: CustomerAddress[];
        } | null;
        if (Array.isArray(data?.addresses)) {
          setAddresses(data.addresses);
        }
      }
    } catch {
      // Keep current addresses state on transient network failure
    } finally {
      setAddressesLoading(false);
    }
  }, [authReady, user, dltPhoneSession?.sessionToken, getVaultApiAuthHeaders]);

  useEffect(() => {
    if (!authReady || !user || !dltPhoneSession?.sessionToken) {
      return;
    }
    void refreshAddresses();
  }, [authReady, user, dltPhoneSession?.sessionToken, refreshAddresses]);

  const mirrorAddressToLegacySubcollection = useCallback(
    async (addr: CustomerAddress) => {
      if (!user) return;
      try {
        await setDoc(doc(db, 'customers', user.uid, 'addresses', addr.id), {
          id: addr.id,
          customerId: user.uid,
          label: addr.label || 'Home',
          recipientName: addr.recipientName || customerName || 'Customer',
          phone: addr.phone || verifiedPhone || '',
          community: addr.community || addr.deliveryLocationName || addr.apartmentName || 'Delivery',
          deliveryLocationId: addr.deliveryLocationId || '',
          deliveryLocationName: addr.deliveryLocationName || addr.community || '',
          apartmentName: addr.apartmentName || addr.community || '',
          blockOrTower: addr.blockOrTower || '',
          floorNumber: addr.floorNumber || '',
          flatNumber: addr.flatNumber || '',
          landmark: addr.landmark || '',
          completeAddress: addr.completeAddress || '',
          deliveryInstructions: addr.deliveryInstructions || '',
          preferredDeliveryMode: addr.preferredDeliveryMode || 'Standard Delivery',
          isDefault: Boolean(addr.isDefault),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Best-effort mirror for admin drawer; encrypted vault is source of truth
      }
    },
    [user, customerName, verifiedPhone]
  );

  const saveCustomerAddress = useCallback(
    async (
      payload: Omit<CustomerAddress, 'id' | 'customerId' | 'createdAt' | 'updatedAt'> & {
        id?: string;
      }
    ): Promise<{ ok: boolean; address?: CustomerAddress; error?: string }> => {
      if (!user) {
        return { ok: false, error: 'Please log in to save delivery addresses.' };
      }
      if (dltPhoneSession?.sessionToken) {
        try {
          const headers = await getVaultApiAuthHeaders();
          const res = await fetch('/api/customer/addresses', {
            method: 'POST',
            credentials: 'include',
            headers,
            body: JSON.stringify(payload),
          });
          const data = (await res.json().catch(() => null)) as {
            ok?: boolean;
            address?: CustomerAddress;
            addresses?: CustomerAddress[];
            error?: string;
          } | null;
          if (!res.ok) {
            return { ok: false, error: data?.error || 'Could not save address right now.' };
          }
          if (Array.isArray(data?.addresses)) {
            setAddresses(data.addresses);
          }
          if (data?.address) {
            void mirrorAddressToLegacySubcollection(data.address);
          }
          return { ok: true, address: data?.address };
        } catch {
          return { ok: false, error: 'Network error while saving address. Please try again.' };
        }
      }
      try {
        const id = payload.id || `addr_${Date.now()}`;
        const localAddr: CustomerAddress = {
          ...payload,
          id,
          customerId: user.uid,
        };
        await mirrorAddressToLegacySubcollection(localAddr);
        return { ok: true, address: localAddr };
      } catch {
        return { ok: false, error: 'Could not save address right now.' };
      }
    },
    [user, dltPhoneSession?.sessionToken, getVaultApiAuthHeaders, mirrorAddressToLegacySubcollection]
  );

  const updateCustomerAddress = useCallback(
    async (
      addressId: string,
      payload: Partial<Omit<CustomerAddress, 'id' | 'customerId' | 'createdAt' | 'updatedAt'>>
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!user) return { ok: false, error: 'Please log in to update addresses.' };
      if (dltPhoneSession?.sessionToken) {
        try {
          const headers = await getVaultApiAuthHeaders();
          const res = await fetch(`/api/customer/addresses/${encodeURIComponent(addressId)}`, {
            method: 'PUT',
            credentials: 'include',
            headers,
            body: JSON.stringify(payload),
          });
          const data = (await res.json().catch(() => null)) as {
            addresses?: CustomerAddress[];
            error?: string;
          } | null;
          if (!res.ok) {
            return { ok: false, error: data?.error || 'Could not update address right now.' };
          }
          if (Array.isArray(data?.addresses)) {
            setAddresses(data.addresses);
            const updated = data.addresses.find((a) => a.id === addressId);
            if (updated) void mirrorAddressToLegacySubcollection(updated);
          }
          return { ok: true };
        } catch {
          return { ok: false, error: 'Network error while updating address.' };
        }
      }
      try {
        await updateDoc(doc(db, 'customers', user.uid, 'addresses', addressId), {
          ...payload,
          updatedAt: serverTimestamp(),
        });
        return { ok: true };
      } catch {
        return { ok: false, error: 'Could not update address right now.' };
      }
    },
    [user, dltPhoneSession?.sessionToken, getVaultApiAuthHeaders, mirrorAddressToLegacySubcollection]
  );

  const setDefaultCustomerAddress = useCallback(
    async (addressId: string): Promise<{ ok: boolean; error?: string }> => {
      if (!user) return { ok: false, error: 'Please log in to update default address.' };
      if (dltPhoneSession?.sessionToken) {
        try {
          const headers = await getVaultApiAuthHeaders();
          const res = await fetch(
            `/api/customer/addresses/${encodeURIComponent(addressId)}/default`,
            {
              method: 'POST',
              credentials: 'include',
              headers,
            }
          );
          const data = (await res.json().catch(() => null)) as {
            addresses?: CustomerAddress[];
            error?: string;
          } | null;
          if (!res.ok) {
            return { ok: false, error: data?.error || 'Could not set default address.' };
          }
          if (Array.isArray(data?.addresses)) {
            setAddresses(data.addresses);
          }
          return { ok: true };
        } catch {
          return { ok: false, error: 'Network error while updating default address.' };
        }
      }
      try {
        await Promise.all(
          addresses.map((a) =>
            updateDoc(doc(db, 'customers', user.uid, 'addresses', a.id), {
              isDefault: a.id === addressId,
              updatedAt: serverTimestamp(),
            })
          )
        );
        return { ok: true };
      } catch {
        return { ok: false, error: 'Could not set default address.' };
      }
    },
    [user, dltPhoneSession?.sessionToken, getVaultApiAuthHeaders, addresses]
  );

  const deleteCustomerAddress = useCallback(
    async (addressId: string): Promise<{ ok: boolean; error?: string }> => {
      if (!user) return { ok: false, error: 'Please log in to delete addresses.' };
      if (dltPhoneSession?.sessionToken) {
        try {
          const headers = await getVaultApiAuthHeaders();
          const res = await fetch(`/api/customer/addresses/${encodeURIComponent(addressId)}`, {
            method: 'DELETE',
            credentials: 'include',
            headers,
          });
          const data = (await res.json().catch(() => null)) as {
            addresses?: CustomerAddress[];
            error?: string;
          } | null;
          if (!res.ok) {
            return { ok: false, error: data?.error || 'Could not delete address.' };
          }
          if (Array.isArray(data?.addresses)) {
            setAddresses(data.addresses);
          }
          try {
            await deleteDoc(doc(db, 'customers', user.uid, 'addresses', addressId));
          } catch {
            // Non-fatal mirror cleanup
          }
          return { ok: true };
        } catch {
          return { ok: false, error: 'Network error while deleting address.' };
        }
      }
      try {
        await deleteDoc(doc(db, 'customers', user.uid, 'addresses', addressId));
        return { ok: true };
      } catch {
        return { ok: false, error: 'Could not delete address.' };
      }
    },
    [user, dltPhoneSession?.sessionToken, getVaultApiAuthHeaders]
  );

  const currentUid = user?.uid ?? null;
  const getAdminApiAuthHeaders = useCallback(
    async (forceRefresh = false): Promise<Record<string, string>> => {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      };
      if (adminSessionToken) {
        headers.Authorization = `Bearer ${adminSessionToken}`;
      }
      const activeUser = auth.currentUser;
      if (activeUser && (!currentUid || activeUser.uid === currentUid)) {
        const idToken = await activeUser.getIdToken(Boolean(forceRefresh));
        headers['X-Firebase-Auth'] = idToken;
      } else if (activeUser) {
        const idToken = await activeUser.getIdToken(Boolean(forceRefresh));
        headers['X-Firebase-Auth'] = idToken;
      }
      return headers;
    },
    [adminSessionToken, currentUid]
  );

  const ensureCustomerProfile = async (
    u: User,
    explicitName?: string,
    explicitPhone?: string,
    explicitEmail?: string,
    explicitMarketingConsent?: boolean
  ) => {
    const ref = doc(db, 'customers', u.uid);
    const cleanPhone = (
      explicitPhone ||
      dltPhoneSession?.phone ||
      customerProfile?.phone ||
      u.phoneNumber ||
      ''
    )
      .trim()
      .slice(0, 20);
    const cleanName = (explicitName || customerProfile?.name || phoneAccount?.name || dltPhoneSession?.name || 'ZAIKORA Customer')
      .trim()
      .slice(0, 100);
    const cleanEmail = (explicitEmail || customerProfile?.email || phoneAccount?.email || dltPhoneSession?.email || '')
      .trim()
      .toLowerCase()
      .slice(0, 160);
    const consentValue =
      typeof explicitMarketingConsent === 'boolean'
        ? explicitMarketingConsent
        : typeof customerProfile?.marketingConsent === 'boolean'
          ? customerProfile.marketingConsent
          : Boolean(phoneAccount?.marketingConsent);
    try {
      const existingSnap = await getDoc(ref);
      if (existingSnap.exists()) {
        const updatePayload: Record<string, unknown> = {
          name: cleanName || 'ZAIKORA Customer',
          marketingConsent: consentValue,
          updatedAt: serverTimestamp(),
        };
        if (cleanPhone.length >= 10) {
          updatePayload.phone = cleanPhone;
        }
        if (cleanEmail) {
          updatePayload.email = cleanEmail;
        }
        await updateDoc(ref, updatePayload);
      } else {
        if (cleanPhone.length < 10) {
          return;
        }
        const createPayload: Record<string, unknown> = {
          uid: u.uid,
          phone: cleanPhone,
          name: cleanName || 'ZAIKORA Customer',
          marketingConsent: consentValue,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (cleanEmail) {
          createPayload.email = cleanEmail;
        }
        await setDoc(ref, createPayload);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `customers/${u.uid}`);
    }
  };

  const foodMenu = useMemo(() => {
    const deletedSet = new Set(settings.deletedFoodIds || []);
    const menuOrderOverrides = new Map<string, number>([
      ['broasted-chicken', 1],
      ['full-tandoori-chicken-combo', 2],
      ['chicken-kebab', 3],
      ['chicken-peri-peri-strips', 4],
      ['chicken-popcorn', 5],
      ['chicken-tandoori-strips', 6],
      ['chicken-hariyali-strips', 7],
      ['chicken-shami-kebab', 8],
      ['chicken-biryani', 10],
      ['chicken-tikka-biryani', 11],
      ['veg-biryani', 12],
      ['chicken-tandoori-masala', 13],
      ['butter-chicken-masala', 14],
      ['paneer-butter-masala', 15],
      ['chapati', 16],
      ['zaikora-special-parotta', 17],
      ['white-rice-main', 18],
    ]);
    const getSortKey = (item: FoodMenuItem) =>
      menuOrderOverrides.get(item.id) ?? item.sortOrder;

    const baseList = (
      firestoreFoodMenu.length > 0
        ? [
            ...firestoreFoodMenu,
            ...INITIAL_FOOD_MENU.filter(
              (canonical) => !firestoreFoodMenu.some((item) => item.id === canonical.id)
            ),
          ].sort((a, b) => getSortKey(a) - getSortKey(b))
        : INITIAL_FOOD_MENU
    ).filter((item) => !deletedSet.has(item.id) && !isDiscontinuedFoodItem(item));

    return baseList.map((rawItem) => {
      let item = rawItem;
      const canonical = INITIAL_FOOD_MENU.find((c) => c.id === item.id);
      if (canonical) {
        const hasConfirmedPrice = Number(item.originalPrice) > 0;
        const isPendingPrice = Boolean(canonical.pricePending) && !hasConfirmedPrice;
        item = {
          ...item,
          ...(item.categories === undefined && canonical.categories
            ? { categories: canonical.categories }
            : {}),
          ...(item.prepTimeMinutes === undefined && canonical.prepTimeMinutes
            ? { prepTimeMinutes: canonical.prepTimeMinutes }
            : {}),
          ...(item.isVeg === undefined && canonical.isVeg !== undefined
            ? { isVeg: canonical.isVeg }
            : {}),
          ...(canonical.isNewArrival ? { isNewArrival: true } : {}),
          ...(isPendingPrice ? { pricePending: true, available: false } : { pricePending: false }),
        };
      }
      const canonicalPortions = getFoodPortionOptions(item.id);
      if (canonicalPortions && canonicalPortions.length > 0) {
        item = {
          ...item,
          portionOptions: canonicalPortions,
        };
      }
      if (
        item.id === 'chicken-biryani' &&
        item.description?.toLowerCase().includes('basmati')
      ) {
        item = {
          ...item,
          description:
            'Fragrant short-grain jeera samba rice layered with slow-cooked spiced chicken and caramelized onions.',
        };
      } else if (item.id === 'chicken-tandoori-masala') {
        const hasLegacyQty =
          !item.quantityLabel || item.quantityLabel.trim().toLowerCase() === '3 pieces';
        const hasLegacyDesc =
          !item.description ||
          item.description.includes('Char-kissed tandoori chicken simmered');
        const hasLegacyImg =
          !item.imageUrl || item.imageUrl.includes('chicken_tandoori_masala_1795667456366');
        item = {
          ...item,
          ...(hasLegacyQty ? { quantityLabel: '3 boneless pieces' } : {}),
          ...(hasLegacyDesc
            ? {
                description:
                  'Three tender boneless tandoori chicken pieces cooked in a flavorful masala gravy, freshly prepared to order.',
              }
            : {}),
          ...(hasLegacyImg
            ? {
                imageUrl: CHICKEN_TANDOORI_MASALA_IMAGE_URL,
                imageDerivativeUrl: undefined,
              }
            : {}),
        };
      } else if (item.id === 'chicken-popcorn') {
        const hasStaleQty =
          !item.quantityLabel || /medium/i.test(item.quantityLabel);
        const hasStaleDesc =
          !item.description ||
          /medium/i.test(item.description) ||
          /per plate/i.test(item.description);
        item = {
          ...item,
          ...(hasStaleQty ? { quantityLabel: canonical?.quantityLabel || '12–13 pieces' } : {}),
          ...(hasStaleDesc
            ? {
                description:
                  canonical?.description ||
                  'Crispy golden fried small, regular popcorn-sized boneless chicken bites seasoned with house spices. Intact, bite-sized pieces — 12 to 13 pieces per bowl.',
              }
            : {}),
        };
      }
      return resolveFoodItemImage(item);
    });
  }, [firestoreFoodMenu, settings.deletedFoodIds]);

  const cakeMenu = useMemo(() => {
    const deletedCakeSet = new Set(settings.deletedCakeIds || []);
    const baseList = (
      firestoreCakeMenu.length > 0
        ? [
            ...firestoreCakeMenu,
            ...INITIAL_CAKE_MENU.filter(
              (canonical) => !firestoreCakeMenu.some((item) => item.id === canonical.id)
            ),
          ].sort((a, b) => a.sortOrder - b.sortOrder)
        : INITIAL_CAKE_MENU
    ).filter((cake) => !deletedCakeSet.has(cake.id) && !isDiscontinuedCakeItem(cake));

    return baseList.map((rawCake) => {
      const canonical = INITIAL_CAKE_MENU.find((c) => c.id === rawCake.id);
      const isLegacyBento =
        rawCake.id === 'bento-cake' &&
        (rawCake.originalPrice === 130 ||
          (rawCake.flavours || []).some((f) => f.toLowerCase() === 'red velvet'));
      const isLegacyTruffle =
        rawCake.id === 'chocolate-truffle-cake' && rawCake.originalPrice === 800;
      const mergedCake = canonical
        ? {
            ...rawCake,
            ...(isLegacyBento
              ? {
                  originalPrice: canonical.originalPrice,
                  quantityLabel: canonical.quantityLabel,
                  priceUnit: canonical.priceUnit,
                  flavours: canonical.flavours,
                  description: canonical.description,
                  imageUrl: canonical.imageUrl,
                }
              : {}),
            ...(isLegacyTruffle
              ? {
                  originalPrice: canonical.originalPrice,
                  weightOptions: canonical.weightOptions,
                }
              : {}),
            ...(rawCake.id === 'chocolate-truffle-cake' && canonical.weightOptions
              ? { weightOptions: canonical.weightOptions }
              : {}),
            ...(rawCake.categories === undefined && canonical.categories
              ? { categories: canonical.categories }
              : {}),
            ...(rawCake.prepTimeMinutes === undefined && canonical.prepTimeMinutes
              ? { prepTimeMinutes: canonical.prepTimeMinutes }
              : {}),
            ...(rawCake.weightOptions === undefined && canonical.weightOptions
              ? { weightOptions: canonical.weightOptions }
              : {}),
            ...(rawCake.isPreOrderOnly === undefined && canonical.isPreOrderOnly !== undefined
              ? { isPreOrderOnly: canonical.isPreOrderOnly }
              : {}),
            ...(rawCake.minAdvanceDays === undefined && canonical.minAdvanceDays !== undefined
              ? { minAdvanceDays: canonical.minAdvanceDays }
              : {}),
          }
        : rawCake;
      return resolveCakeItemImage(mergedCake);
    });
  }, [firestoreCakeMenu, settings.deletedCakeIds]);

  const checkoutCharges = useMemo(() => {
    if (firestoreCheckoutCharges.length > 0 || settings.checkoutChargesConfigured) {
      return [...firestoreCheckoutCharges].sort((a, b) => a.displayOrder - b.displayOrder);
    }
    return buildFallbackCheckoutCharges(settings);
  }, [firestoreCheckoutCharges, settings]);

  const checkoutChargesSynced =
    firestoreCheckoutCharges.length > 0 || Boolean(settings.checkoutChargesConfigured);

  const deliveryLocations = useMemo(
    () => resolveEffectiveDeliveryLocations(rawFirestoreDeliveryLocations),
    [rawFirestoreDeliveryLocations]
  );

  const deliveryLocationsSeeded = rawFirestoreDeliveryLocations.length > 0;

  useEffect(() => {
    if (!catalogLoaded) return;
    setCart((prev) => {
      if (prev.length === 0) return prev;
      const result = clampCartToInventory(prev, foodMenu, cakeMenu);
      if (!result.changed) return prev;
      persistCartToStorage(result.nextCart);
      if (result.notices.length > 0) {
        setStockNotice(result.notices[0]);
      }
      return result.nextCart;
    });
  }, [catalogLoaded, foodMenu, cakeMenu]);

  const updateCartState = (updater: (prev: CartItem[]) => CartItem[]) => {
    setCart((prev) => {
      const next = sanitizeCartItems(updater(prev));
      persistCartToStorage(next);
      return next;
    });
  };

  const addToCart = (item: Omit<CartItem, 'quantity'> & { quantity?: number }) => {
    if (!settings.isAcceptingOrders) {
      setStockNotice('ZAIKORA KITCHENS is currently CLOSED and not accepting new orders.');
      return;
    }
    if (
      item.productType !== 'cake' &&
      isDiscontinuedFoodItem({ id: item.productId, name: item.name })
    ) {
      setStockNotice(`"${item.name}" is no longer available on our menu.`);
      return;
    }
    if (
      item.productType === 'cake' &&
      isDiscontinuedCakeItem({ id: item.productId, name: item.name })
    ) {
      setStockNotice(`"${item.name}" is no longer available on our cake menu.`);
      return;
    }
    const qtyToAdd = Math.max(1, Math.round(Number(item.quantity ?? 1) || 1));
    const catalogItem =
      item.productType === 'cake'
        ? cakeMenu.find((c) => c.id === item.productId)
        : foodMenu.find((f) => f.id === item.productId);

    if (catalogItem) {
      if (!isItemOrderable(catalogItem, { isCake: item.productType === 'cake' })) {
        setStockNotice(`"${catalogItem.name}" is currently sold out or unavailable.`);
        return;
      }
      const remaining = getRemainingAddableQuantity(cart, catalogItem, item.productType);
      if (remaining <= 0) {
        const norm = normalizeInventoryFields(catalogItem, {
          isCake: item.productType === 'cake',
        });
        setStockNotice(
          norm.stockMode === 'limited'
            ? `Only ${norm.stockQuantity} ${norm.stockUnit.toLowerCase()} available for "${catalogItem.name}".`
            : `Maximum order quantity reached for "${catalogItem.name}".`
        );
        return;
      }
      const allowedAdd = Math.min(qtyToAdd, remaining);
      if (allowedAdd < qtyToAdd) {
        const norm = normalizeInventoryFields(catalogItem, {
          isCake: item.productType === 'cake',
        });
        setStockNotice(
          `Adjusted "${catalogItem.name}" to available stock (${norm.stockQuantity} ${norm.stockUnit.toLowerCase()} remaining).`
        );
      } else {
        setStockNotice(null);
      }
      updateCartState((prev) => {
        const existingIndex = prev.findIndex((c) => c.cartKey === item.cartKey);
        if (existingIndex >= 0) {
          const updated = [...prev];
          updated[existingIndex] = {
            ...updated[existingIndex],
            quantity: Math.min(100, updated[existingIndex].quantity + allowedAdd),
          };
          return updated;
        }
        return [...prev, { ...item, quantity: allowedAdd }];
      });
      triggerAddToCartFirework();
      return;
    }

    updateCartState((prev) => {
      const existingIndex = prev.findIndex((c) => c.cartKey === item.cartKey);
      if (existingIndex >= 0) {
        const updated = [...prev];
        updated[existingIndex] = {
          ...updated[existingIndex],
          quantity: Math.min(100, updated[existingIndex].quantity + qtyToAdd),
        };
        return updated;
      }
      return [...prev, { ...item, quantity: qtyToAdd }];
    });
    triggerAddToCartFirework();
  };

  const updateCartQuantity = (cartKey: string, quantity: number) => {
    if (!settings.isAcceptingOrders) {
      setStockNotice('ZAIKORA KITCHENS is currently CLOSED. Ordering and quantity changes are disabled.');
      return;
    }
    const rounded = Math.round(Number(quantity));
    if (!Number.isFinite(rounded) || rounded <= 0) {
      removeFromCart(cartKey);
      return;
    }

    const currentLine = cart.find((c) => c.cartKey === cartKey);
    if (currentLine) {
      const catalogItem =
        currentLine.productType === 'cake'
          ? cakeMenu.find((c) => c.id === currentLine.productId)
          : foodMenu.find((f) => f.id === currentLine.productId);
      if (catalogItem) {
        if (!isItemOrderable(catalogItem, { isCake: currentLine.productType === 'cake' })) {
          setStockNotice(`"${catalogItem.name}" is currently sold out or unavailable.`);
          removeFromCart(cartKey);
          return;
        }
        const norm = normalizeInventoryFields(catalogItem, {
          isCake: currentLine.productType === 'cake',
        });
        if (norm.stockMode === 'limited') {
          const otherLinesQty = cart
            .filter(
              (c) =>
                c.cartKey !== cartKey &&
                c.productType === currentLine.productType &&
                c.productId === currentLine.productId
            )
            .reduce((sum, c) => sum + Math.max(0, Math.round(Number(c.quantity) || 0)), 0);
          const maxForLine = Math.max(0, norm.stockQuantity - otherLinesQty);
          if (rounded > maxForLine) {
            setStockNotice(
              `Only ${norm.stockQuantity} ${norm.stockUnit.toLowerCase()} remaining for "${catalogItem.name}".`
            );
            if (maxForLine <= 0) {
              removeFromCart(cartKey);
              return;
            }
            updateCartState((prev) =>
              prev.map((item) =>
                item.cartKey === cartKey ? { ...item, quantity: maxForLine } : item
              )
            );
            return;
          }
        }
      }
    }

    setStockNotice(null);
    updateCartState((prev) =>
      prev.map((item) =>
        item.cartKey === cartKey ? { ...item, quantity: Math.min(100, rounded) } : item
      )
    );
  };

  const updateCartDeliveryDate = (cartKey: string, scheduledDeliveryDate: string) => {
    if (!settings.isAcceptingOrders) {
      setStockNotice('ZAIKORA KITCHENS is currently CLOSED. Ordering and edits are disabled.');
      return;
    }
    const trimmedDate = scheduledDeliveryDate.trim();
    updateCartState((prev) =>
      prev.map((item) => {
        if (item.cartKey !== cartKey) return item;
        const gramsPart = item.selectedWeightGrams ? `${item.selectedWeightGrams}g` : 'std';
        const nextKey =
          item.productType === 'cake'
            ? `cake:${item.productId}:${gramsPart}:${trimmedDate}`
            : item.cartKey;
        return {
          ...item,
          cartKey: nextKey,
          scheduledDeliveryDate: trimmedDate,
        };
      })
    );
  };

  const removeFromCart = (cartKey: string) => {
    updateCartState((prev) => prev.filter((item) => item.cartKey !== cartKey));
  };

  const clearCart = () => {
    updateCartState(() => []);
    setAppliedCoupon(null);
    setStockNotice(null);
  };

  const totalCartItems = useMemo(
    () => cart.reduce((sum, item) => sum + Math.max(1, Math.round(Number(item.quantity) || 1)), 0),
    [cart]
  );

  const lockAdminSession = async () => {
    if (user && adminRecord?.active) {
      try {
        await updateDoc(doc(db, 'admins', user.uid), { active: false });
      } catch {
        // Non-fatal if already inactive or signed out
      }
    }
    setAdminSessionToken(null);
    setAdminRecord(null);
    try {
      await fetch('/api/admin/lock', {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
      });
    } catch {
      // Non-fatal admin lock cleanup
    }
  };

  const logout = async () => {
    setDltPhoneSession(null);
    setAdminSessionToken(null);
    setAddresses([]);
    try {
      await Promise.all([
        fetch('/api/auth/logout', {
          method: 'POST',
          credentials: 'include',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
        }),
        fetch('/api/admin/lock', {
          method: 'POST',
          credentials: 'include',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
        }),
      ]);
    } catch {
      // Non-fatal logout cleanup
    }
    await signOut(auth);
  };

  const isAdminUnlocked = Boolean(adminSessionToken && adminRecord?.active);
  const adminRole: AdminRole | null = isAdminUnlocked ? adminRecord?.role || 'admin' : null;
  const isOperationalAdmin = Boolean(
    isAdminUnlocked &&
      (adminRole === 'super_admin' || adminRole === 'admin' || adminRole === 'manager')
  );
  const isAccountingAccess = Boolean(
    isAdminUnlocked &&
      (adminRole === 'super_admin' ||
        adminRole === 'admin' ||
        adminRole === 'manager' ||
        adminRole === 'accounting_staff' ||
        adminRole === 'ca_reviewer')
  );
  const isCaReviewer = Boolean(isAdminUnlocked && adminRole === 'ca_reviewer');

  // Operational-admin-only permanent Media Library listener (blocked from ca_reviewer/accounting_staff)
  useEffect(() => {
    if (!authReady || !user || !isOperationalAdmin) {
      setMediaLibrary([]);
      return;
    }

    const mediaQuery = query(collection(db, 'media_library'), orderBy('createdAt', 'desc'));
    const unsubMedia = onSnapshot(
      mediaQuery,
      (snap) => {
        setMediaLibrary(snap.docs.map((d) => d.data() as MediaAssetRecord));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'media_library')
    );

    return () => unsubMedia();
  }, [authReady, user, isOperationalAdmin]);

  const resolveSectionMedia = (
    sectionId: string,
    fallbackImageUrl: string
  ): {
    mediaUrl: string;
    derivativeUrl?: string;
    mediaType: 'image' | 'video';
    label?: string;
  } => {
    const custom = siteMedia[sectionId];
    if (custom && custom.mediaUrl) {
      return {
        mediaUrl: custom.mediaUrl,
        derivativeUrl: custom.derivativeUrl,
        mediaType: custom.mediaType === 'video' ? 'video' : 'image',
        label: custom.label,
      };
    }
    return {
      mediaUrl: fallbackImageUrl,
      mediaType: 'image',
    };
  };

  const resolveCategoryImage = (
    categoryName: string
  ): { src: string; derivativeSrc?: string } => {
    const sectionId = CATEGORY_TO_SECTION_ID[categoryName];
    const custom = sectionId ? siteMedia[sectionId] : undefined;
    if (custom && custom.mediaUrl && custom.mediaType === 'image') {
      return {
        src: custom.mediaUrl,
        derivativeSrc: custom.derivativeUrl,
      };
    }
    return { src: getCategoryImage(categoryName) };
  };

  const value: AppContextValue = {
    user,
    authReady: authReady && dltSessionReady && adminSessionReady,
    initialLoading: !authReady || !dltSessionReady || !adminSessionReady || !catalogLoaded,
    dltPhoneSession,
    setDltPhoneSession,
    verifiedPhone,
    customerName,
    customerEmail,
    customerMarketingConsent,
    phoneAccount,
    isCustomerAuthenticated,
    customerProfile,
    addresses,
    addressesLoading,
    refreshAddresses,
    saveCustomerAddress,
    updateCustomerAddress,
    setDefaultCustomerAddress,
    deleteCustomerAddress,
    notifications,
    orders,
    archivedOrders,
    payments,
    adminRecord: adminRecord?.active ? adminRecord : null,
    adminRole,
    adminSessionToken,
    setAdminSessionToken,
    lockAdminSession,
    isAdmin: isAdminUnlocked,
    isOperationalAdmin,
    isAccountingAccess,
    isCaReviewer,
    foodMenu,
    foodMenuSynced: firestoreFoodMenu.length > 0,
    cakeMenu,
    cakeMenuSynced: firestoreCakeMenu.length > 0,
    siteMedia,
    mediaLibrary,
    resolveSectionMedia,
    resolveCategoryImage,
    settings,
    isRestaurantOpen: settings.isAcceptingOrders,
    checkoutCharges,
    checkoutChargesSynced,
    deliveryLocations,
    rawFirestoreDeliveryLocations,
    deliveryLocationsSeeded,
    deliverySettings,
    automaticOffer,
    serverConfig,
    cart,
    totalCartItems,
    stockNotice,
    dismissStockNotice,
    appliedCoupon,
    setAppliedCoupon,
    addToCart,
    updateCartQuantity,
    updateCartDeliveryDate,
    removeFromCart,
    clearCart,
    logout,
    refreshServerConfig,
    getApiAuthHeaders,
    getAdminApiAuthHeaders,
    ensureCustomerProfile,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used inside AppProvider');
  }
  return ctx;
}
