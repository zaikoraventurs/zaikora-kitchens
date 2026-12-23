import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  increment,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  Minus,
  Plus,
  RefreshCw,
  ShieldCheck,
  Tag,
  Trash2,
} from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { FestiveOfferProgressBar } from '../components/FestiveOfferProgressBar';
import { FreshPrepNotice } from '../components/FreshPrepNotice';
import { StockNoticeBanner } from '../components/StockNoticeBanner';
import { MobileCheckoutView } from '../components/mobile/MobileCheckoutView';
import { useApp } from '../context/AppContext';
import {
  BRAND_NAME,
  COLLECTION_NOTICE,
  DEFAULT_SETTINGS,
  normalizeCheckoutCharge,
} from '../data/catalog';
import { buildUnexpectedApiResponseError, parseApiResponse } from '../lib/api';
import { auth, db } from '../lib/firebase';
import {
  buildDeliveryAddressSummary,
  evaluateDeliverySelection,
  formatDeliveryModeLabel,
  OTHER_NEARBY_LOCATION_ID,
  normalizeDeliveryLocation,
  normalizeDeliverySettings,
} from '../lib/deliveryLocations';
import {
  getCartQuantityForProduct,
  getInventoryStatusMeta,
  getMaxOrderableForProduct,
  getRemainingAddableQuantity,
  normalizeInventoryFields,
} from '../lib/inventory';
import {
  calculatePriceBreakdown,
  formatDeliveryDateDisplay,
  formatRupees,
  getISTDateString,
  sanitizeCouponCode,
  validateCouponForSubtotal,
  validatePreOrderDeliveryDate,
} from '../lib/pricing';
import { calculateCartPrepTime, formatPrepTimeLabel } from '../lib/prepTime';
import {
  buildChromeIntentUrl,
  copyCheckoutUrlToClipboard,
  detectBrowserEnvironment,
  fetchWithTimeout,
  GATEWAY_TEMPORARY_ERROR_MESSAGE,
  isRazorpayDomMounted,
  loadRazorpayScript,
  logPaymentDiagnostic,
  PAYMENT_INIT_TIMEOUT_MS,
  RAZORPAY_MODAL_MOUNT_TIMEOUT_MS,
  RAZORPAY_SCRIPT_LOAD_TIMEOUT_MS,
  type BrowserEnvironmentInfo,
} from '../lib/razorpay';
import type {
  CheckoutChargeRecord,
  CommunityType,
  CouponRecord,
  DeliveryLocationRecord,
  DeliveryMode,
  DeliverySettingsRecord,
  FulfillmentType,
  OrderDeliveryCommunity,
  RestaurantSettings,
} from '../types';

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (
        event: string,
        cb: (res: {
          error?: { description?: string; metadata?: { order_id?: string; payment_id?: string } };
        }) => void
      ) => void;
    };
  }
}

function withShortTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(`Timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (val) => {
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

const CHECKOUT_IDEMPOTENCY_STORAGE_KEY = 'zaikora_checkout_idempotency_v1';
const PENDING_PAYMENT_RECOVERY_KEY = 'zaikora_pending_payment_recovery_v1';

interface PendingPaymentRecoveryRecord {
  orderId: string;
  razorpayOrderId: string;
  amount: number;
  createdAt: number;
}

function savePendingPaymentRecovery(record: PendingPaymentRecoveryRecord): void {
  try {
    window.sessionStorage.setItem(PENDING_PAYMENT_RECOVERY_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage write errors
  }
}

function readPendingPaymentRecovery(): PendingPaymentRecoveryRecord | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_PAYMENT_RECOVERY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingPaymentRecoveryRecord>;
    if (
      typeof parsed.orderId === 'string' &&
      /^[a-zA-Z0-9_-]{1,128}$/.test(parsed.orderId) &&
      typeof parsed.razorpayOrderId === 'string' &&
      parsed.razorpayOrderId &&
      typeof parsed.createdAt === 'number'
    ) {
      return {
        orderId: parsed.orderId,
        razorpayOrderId: parsed.razorpayOrderId,
        amount: Number(parsed.amount || 0),
        createdAt: parsed.createdAt,
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

function clearPendingPaymentRecovery(): void {
  try {
    window.sessionStorage.removeItem(PENDING_PAYMENT_RECOVERY_KEY);
  } catch {
    // Ignore storage remove errors
  }
}

function getOrCreateCheckoutIdempotencyKey(signature: string): string {
  try {
    const raw = window.sessionStorage.getItem(CHECKOUT_IDEMPOTENCY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { signature?: string; key?: string };
      if (parsed.signature === signature && parsed.key && /^[a-zA-Z0-9_-]{8,128}$/.test(parsed.key)) {
        return parsed.key;
      }
    }
  } catch {
    // Ignore storage read errors
  }
  const freshKey = `idk_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  try {
    window.sessionStorage.setItem(
      CHECKOUT_IDEMPOTENCY_STORAGE_KEY,
      JSON.stringify({ signature, key: freshKey })
    );
  } catch {
    // Ignore storage write errors
  }
  return freshKey;
}

function clearStoredCheckoutIdempotencyKey(): void {
  try {
    window.sessionStorage.removeItem(CHECKOUT_IDEMPOTENCY_STORAGE_KEY);
  } catch {
    // Ignore storage clear errors
  }
}

async function solveCheckoutChallenge(challenge: {
  challengeId: string;
  nonce: string;
  prefix: string;
}): Promise<string> {
  const encoder = new TextEncoder();
  const subtle = window.crypto?.subtle;
  if (!subtle) return '0';
  for (let i = 0; i < 200000; i += 1) {
    const sol = String(i);
    const digestBuf = await subtle.digest('SHA-256', encoder.encode(`${challenge.nonce}:${sol}`));
    const bytes = new Uint8Array(digestBuf);
    let hex = '';
    for (let j = 0; j < bytes.length; j += 1) {
      hex += bytes[j].toString(16).padStart(2, '0');
    }
    if (hex.startsWith(challenge.prefix)) {
      return sol;
    }
  }
  return '0';
}

export function CheckoutPage() {
  const navigate = useNavigate();
  const {
    user,
    authReady,
    verifiedPhone,
    isCustomerAuthenticated,
    customerProfile,
    addresses,
    cart,
    updateCartQuantity,
    updateCartDeliveryDate,
    removeFromCart,
    appliedCoupon,
    setAppliedCoupon,
    clearCart,
    settings,
    checkoutCharges,
    automaticOffer,
    deliveryLocations,
    deliverySettings,
    foodMenu,
    cakeMenu,
    serverConfig,
    refreshServerConfig,
    getApiAuthHeaders,
  } = useApp();

  const [fulfillmentType, setFulfillmentType] = useState<FulfillmentType>('delivery');
  const [selectedAddressId, setSelectedAddressId] = useState<string>('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [community, setCommunity] = useState<CommunityType>('brigade_eldorado');
  const [deliveryLocationId, setDeliveryLocationId] = useState<string>('brigade_eldorado');
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>('doorstep');
  const [apartmentName, setApartmentName] = useState('Brigade Eldorado');
  const [blockOrTower, setBlockOrTower] = useState('');
  const [floorNumber, setFloorNumber] = useState('');
  const [flatNumber, setFlatNumber] = useState('');
  const [landmark, setLandmark] = useState('');
  const [completeAddress, setCompleteAddress] = useState('');
  const [deliveryInstructions, setDeliveryInstructions] = useState('');
  const [saveAddressForFuture, setSaveAddressForFuture] = useState(true);

  const [couponInput, setCouponInput] = useState(appliedCoupon?.code || '');
  const [couponMessage, setCouponMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [checkingCoupon, setCheckingCoupon] = useState(false);

  useEffect(() => {
    if (appliedCoupon?.code && !couponInput) {
      setCouponInput(appliedCoupon.code);
    }
  }, [appliedCoupon?.code, couponInput]);

  useEffect(() => {
    void refreshServerConfig();
  }, []);

  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [gatewayFailureMeta, setGatewayFailureMeta] = useState<{
    isGatewayIssue: boolean;
    canRetry: boolean;
    pendingOrderId?: string;
    showBrowserFallback?: boolean;
  } | null>(null);
  const [paymentWarning, setPaymentWarning] = useState<{
    orderId: string;
    message: string;
    orderUpdatePending?: boolean;
  } | null>(null);

  const browserEnv: BrowserEnvironmentInfo = React.useMemo(() => detectBrowserEnvironment(), []);
  const paymentInFlightRef = useRef(false);
  const initAbortControllerRef = useRef<AbortController | null>(null);
  const initTimeoutTimerRef = useRef<number | null>(null);
  const modalWatchIntervalRef = useRef<number | null>(null);
  const modalWatchTimeoutRef = useRef<number | null>(null);

  const clearPaymentTimers = React.useCallback(() => {
    if (initTimeoutTimerRef.current !== null) {
      window.clearTimeout(initTimeoutTimerRef.current);
      initTimeoutTimerRef.current = null;
    }
    if (modalWatchIntervalRef.current !== null) {
      window.clearInterval(modalWatchIntervalRef.current);
      modalWatchIntervalRef.current = null;
    }
    if (modalWatchTimeoutRef.current !== null) {
      window.clearTimeout(modalWatchTimeoutRef.current);
      modalWatchTimeoutRef.current = null;
    }
    if (initAbortControllerRef.current) {
      initAbortControllerRef.current.abort();
      initAbortControllerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearPaymentTimers();
      paymentInFlightRef.current = false;
    };
  }, [clearPaymentTimers]);

  const lastSyncedNameRef = useRef('');
  const lastSyncedPhoneRef = useRef('');

  useEffect(() => {
    const profileName = customerProfile?.name || '';
    const profilePhone = verifiedPhone || customerProfile?.phone || '';
    if (profileName && (!customerName || customerName === lastSyncedNameRef.current)) {
      setCustomerName(profileName);
      lastSyncedNameRef.current = profileName;
    }
    if (profilePhone && (!customerPhone || customerPhone === lastSyncedPhoneRef.current)) {
      setCustomerPhone(profilePhone);
      lastSyncedPhoneRef.current = profilePhone;
    }
  }, [customerProfile, verifiedPhone, customerName, customerPhone]);

  useEffect(() => {
    if (addresses.length > 0 && !selectedAddressId) {
      const def = addresses.find((a) => a.isDefault) || addresses[0];
      setSelectedAddressId(def.id);
    }
  }, [addresses, selectedAddressId]);

  const activeSavedAddress = React.useMemo(
    () =>
      selectedAddressId && selectedAddressId !== 'new'
        ? addresses.find((a) => a.id === selectedAddressId) || null
        : null,
    [addresses, selectedAddressId]
  );

  // Sync deliveryLocationId & deliveryMode cleanly when selecting a saved address or switching locations
  useEffect(() => {
    if (activeSavedAddress) {
      const locId =
        activeSavedAddress.deliveryLocationId ||
        (activeSavedAddress.community === 'brigade_eldorado'
          ? 'brigade_eldorado'
          : OTHER_NEARBY_LOCATION_ID);
      setDeliveryLocationId(locId);
      setCommunity(activeSavedAddress.community);
      const matchedLoc = deliveryLocations.find((l) => l.id === locId);
      const allowDoorstep =
        locId === OTHER_NEARBY_LOCATION_ID
          ? deliverySettings.otherNearbyAllowDoorstep
          : matchedLoc?.allowDoorstep ?? false;
      const allowMainGate =
        locId === OTHER_NEARBY_LOCATION_ID
          ? deliverySettings.otherNearbyAllowMainGate
          : matchedLoc?.allowMainGate ?? true;
      if (
        activeSavedAddress.preferredDeliveryMode === 'doorstep' &&
        allowDoorstep
      ) {
        setDeliveryMode('doorstep');
      } else if (
        activeSavedAddress.preferredDeliveryMode === 'main_gate' &&
        allowMainGate
      ) {
        setDeliveryMode('main_gate');
      } else if (allowDoorstep) {
        setDeliveryMode('doorstep');
      } else {
        setDeliveryMode('main_gate');
      }
    }
  }, [activeSavedAddress, deliveryLocations, deliverySettings]);

  const selectDeliveryLocation = (locId: string) => {
    setDeliveryLocationId(locId);
    if (locId === OTHER_NEARBY_LOCATION_ID) {
      setCommunity('outside_eldorado');
      if (
        apartmentName === 'Brigade Eldorado' ||
        apartmentName === 'Prestige Finsbury Park' ||
        apartmentName === 'Godrej Ananda'
      ) {
        setApartmentName('');
      }
      setDeliveryMode(deliverySettings.otherNearbyAllowDoorstep ? 'doorstep' : 'main_gate');
      return;
    }
    const loc = deliveryLocations.find((l) => l.id === locId);
    if (!loc) return;
    setCommunity(loc.zoneType);
    if (loc.category === 'apartment_community') {
      setApartmentName(loc.name);
    } else if (
      apartmentName === 'Brigade Eldorado' ||
      apartmentName === 'Prestige Finsbury Park' ||
      apartmentName === 'Godrej Ananda'
    ) {
      setApartmentName('');
    }
    setDeliveryMode(loc.allowDoorstep ? 'doorstep' : 'main_gate');
  };

  const recoveryCheckedRef = useRef(false);
  useEffect(() => {
    if (!authReady || !user || !isCustomerAuthenticated || recoveryCheckedRef.current) {
      return;
    }
    const pending = readPendingPaymentRecovery();
    if (!pending) return;

    if (Date.now() - pending.createdAt > 30 * 60 * 1000) {
      clearPendingPaymentRecovery();
      return;
    }

    recoveryCheckedRef.current = true;
    let cancelled = false;
    (async () => {
      try {
        let headers = await getApiAuthHeaders();
        let res = await fetch('/api/payments/reconcile', {
          method: 'POST',
          credentials: 'include',
          headers,
          body: JSON.stringify({
            orderId: pending.orderId,
            razorpayOrderId: pending.razorpayOrderId,
          }),
        });
        if (res.status === 401) {
          headers = await getApiAuthHeaders(true);
          res = await fetch('/api/payments/reconcile', {
            method: 'POST',
            credentials: 'include',
            headers,
            body: JSON.stringify({
              orderId: pending.orderId,
              razorpayOrderId: pending.razorpayOrderId,
            }),
          });
        }
        const parsed = await parseApiResponse<{
          ok?: boolean;
          reconciled?: boolean;
          verified?: boolean;
          status?: string;
        }>(res);
        if (cancelled || !parsed.isJson || !parsed.data) return;

        if (res.ok && parsed.data.reconciled && parsed.data.verified) {
          clearPendingPaymentRecovery();
          clearStoredCheckoutIdempotencyKey();
          clearCart();
          navigate(`/track/${pending.orderId}`);
          return;
        }
        if (
          parsed.data.status === 'PAYMENT FAILED' ||
          parsed.data.status === 'REJECTED' ||
          parsed.data.status === 'REFUNDED' ||
          parsed.data.status === 'Cancelled'
        ) {
          clearPendingPaymentRecovery();
        }
      } catch {
        // Non-blocking auto-reconcile on mount
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authReady, user, isCustomerAuthenticated, getApiAuthHeaders, clearCart, navigate]);

  const baseCartBreakdown = calculatePriceBreakdown(
    cart,
    appliedCoupon,
    fulfillmentType,
    settings,
    checkoutCharges,
    undefined,
    automaticOffer
  );

  const activeBlockOrTower = activeSavedAddress ? activeSavedAddress.blockOrTower || '' : blockOrTower;

  const deliveryEvaluation = evaluateDeliverySelection({
    fulfillmentType,
    requestedLocationId: deliveryLocationId,
    legacyCommunity: activeSavedAddress ? activeSavedAddress.community : community,
    requestedMode: fulfillmentType === 'collection' ? 'collection' : deliveryMode,
    effectiveSubtotal: baseCartBreakdown.effectiveSubtotal,
    locations: deliveryLocations,
    deliverySettings,
    blockOrTower: activeBlockOrTower,
    feldsparFreeDeliveryEnabled: settings.feldsparFreeDeliveryEnabled !== false,
  });

  const breakdown = calculatePriceBreakdown(
    cart,
    appliedCoupon,
    fulfillmentType,
    settings,
    checkoutCharges,
    fulfillmentType === 'collection' ? 0 : deliveryEvaluation.deliveryCharge,
    automaticOffer
  );

  const prepEstimate = calculateCartPrepTime(
    cart.map((c) => {
      const live =
        c.productType === 'cake'
          ? cakeMenu.find((m) => m.id === c.productId)
          : foodMenu.find((m) => m.id === c.productId);
      return {
        name: c.name,
        quantity: c.quantity,
        prepTimeMinutes: live?.prepTimeMinutes ?? c.prepTimeMinutes,
      };
    }),
    {
      method: settings.prepCalculationMethod,
      bufferMinutes: settings.prepBufferMinutes,
      fallbackMinutes: settings.defaultPrepMinutes,
    }
  );

  const deliverySubtitle = deliveryEvaluation.isFreeDelivery
    ? `FREE delivery (₹0) · ${deliveryEvaluation.locationName}`
    : `${formatRupees(deliveryEvaluation.deliveryCharge)} delivery · ${deliveryEvaluation.locationName}`;

  const handleApplyCoupon = async () => {
    setCouponMessage(null);
    const code = sanitizeCouponCode(couponInput);
    if (code.length < 2) {
      setCouponMessage({ type: 'err', text: 'Enter a valid coupon code (at least 2 characters).' });
      return;
    }

    setCheckingCoupon(true);
    try {
      const couponRef = doc(db, 'coupons', code);
      let snap;
      try {
        snap = await getDocFromServer(couponRef);
      } catch {
        snap = await getDoc(couponRef);
      }
      if (!snap.exists()) {
        setCouponMessage({ type: 'err', text: `Coupon "${code}" was not found.` });
        return;
      }
      const coupon = snap.data() as CouponRecord;
      const check = validateCouponForSubtotal(coupon, breakdown.effectiveSubtotal);
      if (!check.valid) {
        setCouponMessage({ type: 'err', text: check.reason });
        return;
      }
      setAppliedCoupon(coupon);
      const usesText =
        coupon.usageLimit === 0
          ? `Used ${coupon.usedCount} times · Unlimited uses`
          : `Used ${coupon.usedCount} of ${coupon.usageLimit} times · ${Math.max(0, coupon.usageLimit - coupon.usedCount)} times left`;
      setCouponMessage({ type: 'ok', text: `Coupon ${coupon.code} applied. (${usesText})` });
    } catch (err) {
      setCouponMessage({
        type: 'err',
        text: err instanceof Error ? `Unable to check coupon: ${err.message}` : 'Unable to check coupon right now.',
      });
    } finally {
      setCheckingCoupon(false);
    }
  };

  const stockConflicts = React.useMemo(() => {
    const conflicts: string[] = [];
    if (!settings.isAcceptingOrders) {
      conflicts.push('ZAIKORA KITCHENS is currently closed and not accepting new orders.');
    }
    const seen = new Set<string>();
    for (const item of cart) {
      const isCake = item.productType === 'cake';
      const liveItem = isCake
        ? cakeMenu.find((c) => c.id === item.productId)
        : foodMenu.find((f) => f.id === item.productId);
      if (!liveItem) continue;
      const pKey = `${item.productType}:${item.productId}`;
      const meta = getInventoryStatusMeta(liveItem, { isCake });
      const norm = normalizeInventoryFields(liveItem, { isCake });
      if (!meta.orderable) {
        if (!seen.has(pKey)) {
          conflicts.push(
            `"${item.name}" is ${meta.code === 'SOLD_OUT' ? 'SOLD OUT' : 'currently unavailable'}.`
          );
          seen.add(pKey);
        }
        continue;
      }
      const maxAllowed = getMaxOrderableForProduct(liveItem, { isCake });
      const totalInCart = getCartQuantityForProduct(cart, item.productType, item.productId);
      if (Number.isFinite(maxAllowed) && totalInCart > maxAllowed) {
        if (!seen.has(pKey)) {
          conflicts.push(
            `Only ${maxAllowed} ${norm.stockUnit.toLowerCase()} remaining for "${item.name}" (you have ${totalInCart} in cart).`
          );
          seen.add(pKey);
        }
      }
      const isPreOrder = Boolean(
        item.isPreOrderOnly || (isCake && 'isPreOrderOnly' in liveItem && liveItem.isPreOrderOnly)
      );
      if (isPreOrder) {
        const minDays =
          item.minAdvanceDays ||
          (isCake && 'minAdvanceDays' in liveItem && liveItem.minAdvanceDays) ||
          1;
        const dateCheck = validatePreOrderDeliveryDate(item.scheduledDeliveryDate, minDays);
        if (!dateCheck.valid) {
          conflicts.push(
            `"${item.name}"${item.selectedWeightLabel ? ` (${item.selectedWeightLabel})` : ''}: ${dateCheck.reason}`
          );
        }
      }
    }
    return conflicts;
  }, [cart, cakeMenu, foodMenu, settings.isAcceptingOrders]);

  const hasStockConflict = stockConflicts.length > 0;

  const startCheckoutPayment = async () => {
    if (paymentInFlightRef.current || submitting) return;
    setCheckoutError('');
    setGatewayFailureMeta(null);
    setPaymentWarning(null);

    const activeUser = auth.currentUser || user;
    if (!activeUser || !isCustomerAuthenticated) {
      navigate('/login?redirect=/checkout');
      return;
    }
    if (cart.length === 0) {
      setCheckoutError('Your cart is empty.');
      return;
    }
    if (!settings.isAcceptingOrders) {
      setCheckoutError('ZAIKORA KITCHENS is currently not accepting new orders.');
      return;
    }
    if (hasStockConflict) {
      setCheckoutError(
        stockConflicts[0] ||
          'One or more items in your cart exceed available stock. Please update your cart.'
      );
      return;
    }

    const cleanName = customerName.trim();
    const cleanPhone = (customerPhone || verifiedPhone || '').trim();
    if (!cleanName || cleanPhone.length < 10) {
      setCheckoutError('Please provide your name and valid +91 mobile number.');
      return;
    }

    if (!deliveryEvaluation.eligible) {
      setCheckoutError(
        deliveryEvaluation.reason ||
          'Selected delivery location or delivery option is currently unavailable.'
      );
      return;
    }

    let resolvedLocationId = deliveryEvaluation.locationId;
    let resolvedCommunity: OrderDeliveryCommunity =
      fulfillmentType === 'collection' ? 'collection_gate' : deliveryEvaluation.zoneType;
    let resolvedMode: DeliveryMode =
      fulfillmentType === 'collection' ? 'collection' : deliveryEvaluation.deliveryMode;
    let snapApartmentName = '';
    let snapBlockOrTower = '';
    let snapFloorNumber = '';
    let snapFlatNumber = '';
    let snapLandmark = '';
    let snapCompleteAddress = '';
    let snapDeliveryInstructions = '';
    let deliveryAddressSummary =
      deliverySettings.selfCollectionNotice || COLLECTION_NOTICE;

    if (fulfillmentType === 'delivery') {
      if (selectedAddressId && selectedAddressId !== 'new') {
        const addr = addresses.find((a) => a.id === selectedAddressId);
        if (!addr) {
          setCheckoutError('Please select a valid saved address or enter a new address.');
          return;
        }
        resolvedLocationId =
          addr.deliveryLocationId ||
          (addr.community === 'brigade_eldorado'
            ? 'brigade_eldorado'
            : OTHER_NEARBY_LOCATION_ID);
        snapApartmentName = (addr.apartmentName || '').trim();
        snapBlockOrTower = (addr.blockOrTower || '').trim();
        snapFloorNumber = (addr.floorNumber || '').trim();
        snapFlatNumber = (addr.flatNumber || '').trim();
        snapLandmark = (addr.landmark || '').trim();
        snapCompleteAddress = (addr.completeAddress || '').trim();
        snapDeliveryInstructions = (addr.deliveryInstructions || '').trim();
        deliveryAddressSummary =
          buildDeliveryAddressSummary({
            label: addr.label,
            locationName: addr.deliveryLocationName || deliveryEvaluation.locationName,
            apartmentName: snapApartmentName,
            blockOrTower: snapBlockOrTower,
            floorNumber: snapFloorNumber,
            flatNumber: snapFlatNumber,
            landmark: snapLandmark,
            completeAddress: snapCompleteAddress,
            deliveryInstructions: snapDeliveryInstructions,
            deliveryMode: resolvedMode,
          }) || snapApartmentName || deliveryEvaluation.locationName;
      } else {
        if (!apartmentName.trim()) {
          setCheckoutError('Please enter your apartment, society, or building name.');
          return;
        }
        snapApartmentName = apartmentName.trim();
        snapBlockOrTower = blockOrTower.trim();
        snapFloorNumber = floorNumber.trim();
        snapFlatNumber = flatNumber.trim();
        snapLandmark = landmark.trim();
        snapCompleteAddress = completeAddress.trim();
        snapDeliveryInstructions = deliveryInstructions.trim();
        deliveryAddressSummary =
          buildDeliveryAddressSummary({
            locationName: deliveryEvaluation.locationName,
            apartmentName: snapApartmentName,
            blockOrTower: snapBlockOrTower,
            floorNumber: snapFloorNumber,
            flatNumber: snapFlatNumber,
            landmark: snapLandmark,
            completeAddress: snapCompleteAddress,
            deliveryInstructions: snapDeliveryInstructions,
            deliveryMode: resolvedMode,
          }) || snapApartmentName;
      }
    }

    clearPaymentTimers();
    paymentInFlightRef.current = true;
    setSubmitting(true);

    const initController = new AbortController();
    initAbortControllerRef.current = initController;
    const initTimeoutState = { timedOut: false, modalAttempted: false };
    let trackedOrderId: string | undefined = readPendingPaymentRecovery()?.orderId;

    const releaseSubmitting = () => {
      paymentInFlightRef.current = false;
      setSubmitting(false);
    };

    const stopInitTimerOnly = () => {
      if (initTimeoutTimerRef.current !== null) {
        window.clearTimeout(initTimeoutTimerRef.current);
        initTimeoutTimerRef.current = null;
      }
    };

    const clearModalWatchdogs = () => {
      if (modalWatchIntervalRef.current !== null) {
        window.clearInterval(modalWatchIntervalRef.current);
        modalWatchIntervalRef.current = null;
      }
      if (modalWatchTimeoutRef.current !== null) {
        window.clearTimeout(modalWatchTimeoutRef.current);
        modalWatchTimeoutRef.current = null;
      }
    };

    const failWithGatewayError = (
      stage: string,
      detail?: string,
      opts?: {
        message?: string;
        canRetry?: boolean;
        pendingOrderId?: string;
        showBrowserFallback?: boolean;
      }
    ) => {
      stopInitTimerOnly();
      clearModalWatchdogs();
      logPaymentDiagnostic(stage, {
        detail,
        orderId: opts?.pendingOrderId || trackedOrderId,
        browser: browserEnv.browserLabel,
        inAppBrowser: browserEnv.isInAppBrowser,
      });
      setGatewayFailureMeta({
        isGatewayIssue: true,
        canRetry: opts?.canRetry ?? true,
        pendingOrderId: opts?.pendingOrderId || trackedOrderId,
        showBrowserFallback: opts?.showBrowserFallback ?? browserEnv.isInAppBrowser,
      });
      setCheckoutError(opts?.message || GATEWAY_TEMPORARY_ERROR_MESSAGE);
      releaseSubmitting();
    };

    initTimeoutTimerRef.current = window.setTimeout(() => {
      if (initTimeoutState.modalAttempted) return;
      initTimeoutState.timedOut = true;
      initController.abort(new Error('PAYMENT_INIT_TIMEOUT'));
      failWithGatewayError('init_timeout_20s', 'Payment initialization exceeded 20 seconds', {
        canRetry: true,
        pendingOrderId: trackedOrderId,
        showBrowserFallback: true,
      });
    }, PAYMENT_INIT_TIMEOUT_MS);

    logPaymentDiagnostic('init_started', {
      browser: browserEnv.browserLabel,
      isIOS: browserEnv.isIOS,
      isAndroid: browserEnv.isAndroid,
      inAppBrowser: browserEnv.isInAppBrowser,
      itemCount: cart.length,
    });

    try {
      let activeAuthHeaders = await withShortTimeout(getApiAuthHeaders(), 4000);

      // 0. Before creating a new payment attempt, reconcile any recent pending recovery record
      const existingRecovery = readPendingPaymentRecovery();
      if (existingRecovery && Date.now() - existingRecovery.createdAt <= 30 * 60 * 1000) {
        trackedOrderId = existingRecovery.orderId;
        try {
          let recRes = await fetchWithTimeout(
            '/api/payments/reconcile',
            {
              method: 'POST',
              credentials: 'include',
              headers: activeAuthHeaders,
              body: JSON.stringify({
                orderId: existingRecovery.orderId,
                razorpayOrderId: existingRecovery.razorpayOrderId,
              }),
            },
            5000,
            initController.signal
          );
          if (recRes.status === 401) {
            activeAuthHeaders = await getApiAuthHeaders(true);
            recRes = await fetchWithTimeout(
              '/api/payments/reconcile',
              {
                method: 'POST',
                credentials: 'include',
                headers: activeAuthHeaders,
                body: JSON.stringify({
                  orderId: existingRecovery.orderId,
                  razorpayOrderId: existingRecovery.razorpayOrderId,
                }),
              },
              5000,
              initController.signal
            );
          }
          const recParsed = await parseApiResponse<{
            reconciled?: boolean;
            verified?: boolean;
            status?: string;
          }>(recRes);
          if (initTimeoutState.timedOut) return;
          if (recRes.ok && recParsed.isJson && recParsed.data?.reconciled && recParsed.data?.verified) {
            stopInitTimerOnly();
            clearPendingPaymentRecovery();
            clearStoredCheckoutIdempotencyKey();
            clearCart();
            releaseSubmitting();
            navigate(`/track/${existingRecovery.orderId}`);
            return;
          }
          if (
            recParsed.isJson &&
            (recParsed.data?.status === 'PAYMENT FAILED' ||
              recParsed.data?.status === 'REJECTED' ||
              recParsed.data?.status === 'Cancelled' ||
              recParsed.data?.status === 'REFUNDED')
          ) {
            clearPendingPaymentRecovery();
            trackedOrderId = undefined;
          }
        } catch {
          if (initTimeoutState.timedOut) return;
        }
      }

      // Start Razorpay SDK loading in parallel with Firestore preflight & API setup (deduplicated)
      const scriptPromise = loadRazorpayScript(
        RAZORPAY_SCRIPT_LOAD_TIMEOUT_MS,
        initController.signal
      );

      // 1. Parallelized Firestore preflight freshness checks (bounded to 3s with graceful cache/snapshot fallback)
      const [couponCheckResult, fetchedSettings, fetchedCharges, fetchedLocations, fetchedDeliverySettings] =
        await Promise.all([
          (async (): Promise<{ ok: true; coupon: CouponRecord | null } | { ok: false; reason: string }> => {
            if (!appliedCoupon) return { ok: true, coupon: null };
            const couponRef = doc(db, 'coupons', appliedCoupon.code);
            let freshSnap;
            try {
              freshSnap = await withShortTimeout(getDocFromServer(couponRef), 3000);
            } catch {
              freshSnap = await withShortTimeout(getDoc(couponRef), 2000);
            }
            if (!freshSnap.exists()) {
              setAppliedCoupon(null);
              return {
                ok: false,
                reason: `Coupon "${appliedCoupon.code}" is no longer available. Please review your order total.`,
              };
            }
            const fresh = freshSnap.data() as CouponRecord;
            const freshCheck = validateCouponForSubtotal(fresh, breakdown.effectiveSubtotal);
            if (!freshCheck.valid) {
              setAppliedCoupon(null);
              return {
                ok: false,
                reason: `Coupon "${appliedCoupon.code}" cannot be applied: ${freshCheck.reason}`,
              };
            }
            setAppliedCoupon(fresh);
            return { ok: true, coupon: fresh };
          })(),
          (async (): Promise<RestaurantSettings> => {
            try {
              const sRef = doc(db, 'restaurant_settings', 'config');
              let sSnap;
              try {
                sSnap = await withShortTimeout(getDocFromServer(sRef), 2800);
              } catch {
                sSnap = await withShortTimeout(getDoc(sRef), 1800);
              }
              if (sSnap.exists()) {
                return {
                  ...DEFAULT_SETTINGS,
                  ...(sSnap.data() as Partial<RestaurantSettings>),
                };
              }
            } catch {
              // Fallback cleanly to active snapshot settings
            }
            return settings;
          })(),
          (async (): Promise<CheckoutChargeRecord[] | undefined> => {
            try {
              const chargesRef = collection(db, 'checkout_charges');
              let chargesSnap;
              try {
                chargesSnap = await withShortTimeout(getDocsFromServer(chargesRef), 2800);
              } catch {
                chargesSnap = await withShortTimeout(getDocs(chargesRef), 1800);
              }
              if (chargesSnap.docs.length > 0) {
                return chargesSnap.docs
                  .map((d, idx) =>
                    normalizeCheckoutCharge(
                      { ...(d.data() as Record<string, unknown>), id: d.id },
                      idx + 1
                    )
                  )
                  .filter((c): c is CheckoutChargeRecord => c !== null)
                  .sort((a, b) => a.displayOrder - b.displayOrder);
              }
            } catch {
              // Fallback to active snapshot charges
            }
            return checkoutCharges;
          })(),
          (async (): Promise<DeliveryLocationRecord[]> => {
            try {
              const dlRef = collection(db, 'delivery_locations');
              let dlSnap;
              try {
                dlSnap = await withShortTimeout(getDocsFromServer(dlRef), 2800);
              } catch {
                dlSnap = await withShortTimeout(getDocs(dlRef), 1800);
              }
              const parsedLocs = dlSnap.docs
                .map((d, idx) =>
                  normalizeDeliveryLocation(
                    { ...(d.data() as Record<string, unknown>), id: d.id },
                    idx + 1
                  )
                )
                .filter((d): d is DeliveryLocationRecord => d !== null)
                .sort((a, b) => a.displayOrder - b.displayOrder);
              if (parsedLocs.length > 0) {
                return parsedLocs;
              }
            } catch {
              // Fallback cleanly to active snapshot delivery locations
            }
            return deliveryLocations;
          })(),
          (async (): Promise<DeliverySettingsRecord> => {
            try {
              const dsRef = doc(db, 'delivery_settings', 'config');
              let dsSnap;
              try {
                dsSnap = await withShortTimeout(getDocFromServer(dsRef), 2800);
              } catch {
                dsSnap = await withShortTimeout(getDoc(dsRef), 1800);
              }
              if (dsSnap.exists()) {
                return normalizeDeliverySettings(dsSnap.data() as Record<string, unknown>);
              }
            } catch {
              // Fallback to active snapshot delivery settings
            }
            return deliverySettings;
          })(),
        ]);

      if (initTimeoutState.timedOut || initController.signal.aborted) return;

      if (couponCheckResult.ok === false) {
        stopInitTimerOnly();
        setCheckoutError(couponCheckResult.reason);
        releaseSubmitting();
        return;
      }

      const verifiedCoupon = couponCheckResult.coupon;
      const latestSettings = fetchedSettings;
      const latestCharges =
        fetchedCharges && fetchedCharges.length > 0
          ? fetchedCharges
          : latestSettings.checkoutChargesConfigured
            ? []
            : undefined;
      const latestDeliveryLocations = fetchedLocations;
      const latestDeliverySettings = fetchedDeliverySettings;

      if (latestSettings.isAcceptingOrders === false) {
        stopInitTimerOnly();
        setCheckoutError('ZAIKORA KITCHENS is currently CLOSED and not accepting new orders.');
        releaseSubmitting();
        return;
      }

      const freshDeliveryEval = evaluateDeliverySelection({
        fulfillmentType,
        requestedLocationId: resolvedLocationId,
        legacyCommunity:
          resolvedCommunity === 'brigade_eldorado' || resolvedCommunity === 'outside_eldorado'
            ? resolvedCommunity
            : undefined,
        requestedMode: resolvedMode,
        effectiveSubtotal: breakdown.effectiveSubtotal,
        locations: latestDeliveryLocations,
        deliverySettings: latestDeliverySettings,
        blockOrTower: snapBlockOrTower,
        feldsparFreeDeliveryEnabled: latestSettings.feldsparFreeDeliveryEnabled !== false,
      });

      if (!freshDeliveryEval.eligible) {
        stopInitTimerOnly();
        setCheckoutError(
          freshDeliveryEval.reason ||
            'Selected delivery location or delivery option is currently unavailable.'
        );
        releaseSubmitting();
        return;
      }

      resolvedCommunity =
        fulfillmentType === 'collection' ? 'collection_gate' : freshDeliveryEval.zoneType;
      resolvedMode = freshDeliveryEval.deliveryMode;

      const finalBreakdown = calculatePriceBreakdown(
        cart,
        verifiedCoupon,
        fulfillmentType,
        latestSettings,
        latestCharges,
        fulfillmentType === 'collection' ? 0 : freshDeliveryEval.deliveryCharge,
        automaticOffer
      );

      const checkoutSignature = JSON.stringify({
        uid: activeUser.uid,
        fulfillmentType,
        deliveryLocationId: resolvedLocationId,
        deliveryMode: resolvedMode,
        deliveryAddressSummary,
        coupon: verifiedCoupon?.code || '',
        total: finalBreakdown.finalAmount,
        items: cart.map((c) => `${c.cartKey}:${c.quantity}`),
      });

      let idempotencyKey = getOrCreateCheckoutIdempotencyKey(checkoutSignature);
      const preparePayloadBase = {
        fulfillmentType,
        deliveryLocationId: resolvedLocationId,
        deliveryCommunity: resolvedCommunity,
        deliveryMode: resolvedMode,
        addressSummary: deliveryAddressSummary,
        totalItemCount: finalBreakdown.totalItemsCount,
        items: cart.map((c) => ({
          productId: c.productId,
          productType: c.productType,
          quantity: c.quantity,
          ...(c.selectedFlavour ? { selectedFlavour: c.selectedFlavour } : {}),
          ...(c.selectedWeightLabel ? { selectedWeightLabel: c.selectedWeightLabel } : {}),
          ...(typeof c.selectedWeightGrams === 'number'
            ? { selectedWeightGrams: c.selectedWeightGrams }
            : {}),
          ...(c.scheduledDeliveryDate ? { scheduledDeliveryDate: c.scheduledDeliveryDate } : {}),
        })),
      };

      // 2. Server-side idempotency, rate-limit / PoW challenge & suspicious-order review check
      const callPrepare = async (
        key: string,
        challengeArgs?: { challengeId: string; challengeSolution: string },
        headersOverride?: Record<string, string>
      ) => {
        const res = await fetchWithTimeout(
          '/api/orders/prepare',
          {
            method: 'POST',
            credentials: 'include',
            headers: headersOverride || activeAuthHeaders,
            body: JSON.stringify({
              idempotencyKey: key,
              ...preparePayloadBase,
              ...(challengeArgs || {}),
            }),
          },
          10_000,
          initController.signal
        );
        const parsed = await parseApiResponse<{
          ok?: boolean;
          idempotentReplay?: boolean;
          orderId?: string;
          paymentId?: string;
          status?: string;
          reviewFlagged?: boolean;
          reviewFlagReason?: string;
          suspiciousScore?: number;
          requiresChallenge?: boolean;
          challenge?: { challengeId: string; nonce: string; prefix: string };
          error?: string;
        }>(res);
        return { res, parsed };
      };

      let prep = await callPrepare(idempotencyKey);
      if (initTimeoutState.timedOut) return;

      if (prep.res.status === 401) {
        activeAuthHeaders = await getApiAuthHeaders(true);
        prep = await callPrepare(idempotencyKey, undefined, activeAuthHeaders);
        if (initTimeoutState.timedOut) return;
      }
      if (prep.res.status === 428 && prep.parsed.data?.requiresChallenge && prep.parsed.data?.challenge) {
        const solution = await solveCheckoutChallenge(prep.parsed.data.challenge);
        if (initTimeoutState.timedOut) return;
        prep = await callPrepare(idempotencyKey, {
          challengeId: prep.parsed.data.challenge.challengeId,
          challengeSolution: solution,
        });
        if (initTimeoutState.timedOut) return;
      }

      if (!prep.parsed.isJson || !prep.parsed.data) {
        failWithGatewayError(
          'prepare_unexpected_response',
          buildUnexpectedApiResponseError(prep.res, 'Order verification server is unreachable'),
          { canRetry: true }
        );
        return;
      }
      if (!prep.res.ok || !prep.parsed.data.ok || !prep.parsed.data.orderId || !prep.parsed.data.paymentId) {
        if (prep.res.status >= 500) {
          failWithGatewayError('prepare_server_error', prep.parsed.data.error, { canRetry: true });
        } else {
          stopInitTimerOnly();
          setCheckoutError(prep.parsed.data.error || 'Unable to prepare your order.');
          releaseSubmitting();
        }
        return;
      }

      let orderId = prep.parsed.data.orderId;
      let paymentId = prep.parsed.data.paymentId;
      trackedOrderId = orderId;
      let reviewMeta = {
        reviewFlagged: Boolean(prep.parsed.data.reviewFlagged),
        reviewFlagReason: prep.parsed.data.reviewFlagReason || '',
        suspiciousScore: Number(prep.parsed.data.suspiciousScore || 0),
      };

      // Check existing Firestore order if idempotent replay occurred
      let skipFirestoreCreate = false;
      if (prep.parsed.data.idempotentReplay) {
        try {
          const orderRef = doc(db, 'orders', orderId);
          let existingSnap;
          try {
            existingSnap = await withShortTimeout(getDocFromServer(orderRef), 2800);
          } catch {
            existingSnap = await withShortTimeout(getDoc(orderRef), 1800);
          }
          if (existingSnap.exists()) {
            const existingOrder = existingSnap.data() as {
              status?: string;
              paymentStatus?: string;
              paymentId?: string;
            };
            if (
              existingOrder.paymentStatus === 'successful' ||
              existingOrder.paymentStatus === 'verified'
            ) {
              stopInitTimerOnly();
              clearPendingPaymentRecovery();
              clearStoredCheckoutIdempotencyKey();
              clearCart();
              releaseSubmitting();
              navigate(`/track/${orderId}`);
              return;
            }
            if (
              existingOrder.paymentStatus === 'pending' &&
              existingOrder.status === 'PAYMENT PENDING'
            ) {
              let existingItemsSnap;
              try {
                existingItemsSnap = await withShortTimeout(
                  getDocsFromServer(collection(db, 'orders', orderId, 'items')),
                  2500
                );
              } catch {
                existingItemsSnap = await withShortTimeout(
                  getDocs(collection(db, 'orders', orderId, 'items')),
                  1800
                );
              }
              if (!existingItemsSnap.empty) {
                skipFirestoreCreate = true;
                if (existingOrder.paymentId) {
                  paymentId = existingOrder.paymentId;
                }
              } else {
                clearStoredCheckoutIdempotencyKey();
                idempotencyKey = getOrCreateCheckoutIdempotencyKey(`${checkoutSignature}:${Date.now()}`);
                const freshPrep = await callPrepare(idempotencyKey);
                if (
                  freshPrep.res.ok &&
                  freshPrep.parsed.data?.ok &&
                  freshPrep.parsed.data.orderId &&
                  freshPrep.parsed.data.paymentId
                ) {
                  orderId = freshPrep.parsed.data.orderId;
                  paymentId = freshPrep.parsed.data.paymentId;
                  trackedOrderId = orderId;
                  reviewMeta = {
                    reviewFlagged: Boolean(freshPrep.parsed.data.reviewFlagged),
                    reviewFlagReason: freshPrep.parsed.data.reviewFlagReason || '',
                    suspiciousScore: Number(freshPrep.parsed.data.suspiciousScore || 0),
                  };
                }
              }
            } else {
              clearStoredCheckoutIdempotencyKey();
              idempotencyKey = getOrCreateCheckoutIdempotencyKey(`${checkoutSignature}:${Date.now()}`);
              const freshPrep = await callPrepare(idempotencyKey);
              if (
                freshPrep.res.ok &&
                freshPrep.parsed.data?.ok &&
                freshPrep.parsed.data.orderId &&
                freshPrep.parsed.data.paymentId
              ) {
                orderId = freshPrep.parsed.data.orderId;
                paymentId = freshPrep.parsed.data.paymentId;
                trackedOrderId = orderId;
                reviewMeta = {
                  reviewFlagged: Boolean(freshPrep.parsed.data.reviewFlagged),
                  reviewFlagReason: freshPrep.parsed.data.reviewFlagReason || '',
                  suspiciousScore: Number(freshPrep.parsed.data.suspiciousScore || 0),
                };
              }
            }
          }
        } catch {
          // Proceed cleanly with server-side creation
        }
      }

      if (initTimeoutState.timedOut || initController.signal.aborted) return;

      const nowStamp = Date.now();
      const customerEmail = (customerProfile?.email || activeUser.email || '').trim().slice(0, 160);

      // 3. Server-side validation, Atomic Firestore Draft Commit, and Razorpay Order Creation
      const createOrderPayload = skipFirestoreCreate
        ? {
            orderId,
            amountInRupees: finalBreakdown.finalAmount,
            idempotencyKey,
          }
        : {
            orderId,
            paymentId,
            idempotencyKey,
            fulfillmentType,
            deliveryCommunity: resolvedCommunity,
            deliveryLocationId: resolvedLocationId,
            deliveryMode: resolvedMode,
            ...(snapApartmentName ? { apartmentName: snapApartmentName.slice(0, 120) } : {}),
            ...(snapBlockOrTower ? { blockOrTower: snapBlockOrTower.slice(0, 60) } : {}),
            ...(snapFloorNumber ? { floorNumber: snapFloorNumber.slice(0, 30) } : {}),
            ...(snapFlatNumber ? { flatNumber: snapFlatNumber.slice(0, 40) } : {}),
            ...(snapLandmark ? { landmark: snapLandmark.slice(0, 120) } : {}),
            ...(snapCompleteAddress ? { completeAddress: snapCompleteAddress.slice(0, 240) } : {}),
            ...(snapDeliveryInstructions
              ? { deliveryInstructions: snapDeliveryInstructions.slice(0, 240) }
              : {}),
            deliveryAddressSummary,
            customerName: cleanName.slice(0, 100),
            customerPhone: cleanPhone.slice(0, 20),
            ...(customerEmail ? { customerEmail } : {}),
            ...(verifiedCoupon && finalBreakdown.couponDiscount > 0
              ? { couponCode: verifiedCoupon.code }
              : {}),
            ...(reviewMeta.reviewFlagged
              ? {
                  reviewFlagged: true,
                  reviewFlagReason: reviewMeta.reviewFlagReason.slice(0, 300),
                  suspiciousScore: Math.min(100, Math.max(0, Math.round(reviewMeta.suspiciousScore))),
                }
              : {}),
            amountInRupees: finalBreakdown.finalAmount,
            items: cart.map((c) => {
              const live =
                c.productType === 'cake'
                  ? cakeMenu.find((m) => m.id === c.productId)
                  : foodMenu.find((m) => m.id === c.productId);
              const resolvedPrep = live?.prepTimeMinutes ?? c.prepTimeMinutes;
              return {
                productId: c.productId,
                productType: c.productType,
                quantity: c.quantity,
                ...(c.selectedFlavour ? { selectedFlavour: c.selectedFlavour } : {}),
                ...(c.selectedWeightLabel ? { selectedWeightLabel: c.selectedWeightLabel } : {}),
                ...(typeof c.selectedWeightGrams === 'number'
                  ? { selectedWeightGrams: c.selectedWeightGrams }
                  : {}),
                ...(c.scheduledDeliveryDate ? { scheduledDeliveryDate: c.scheduledDeliveryDate } : {}),
                ...(typeof resolvedPrep === 'number' && resolvedPrep > 0
                  ? { prepTimeMinutes: Math.round(resolvedPrep) }
                  : {}),
                originalPrice: c.originalPrice,
              };
            }),
          };

      const callCreateOrder = async (headersToUse: Record<string, string>) => {
        const res = await fetchWithTimeout(
          '/api/create-order',
          {
            method: 'POST',
            credentials: 'include',
            headers: headersToUse,
            body: JSON.stringify(createOrderPayload),
          },
          12_000,
          initController.signal
        );
        const parsed = await parseApiResponse<{
          ok?: boolean;
          configured?: boolean;
          alreadyPaid?: boolean;
          order_id?: string;
          razorpayOrderId?: string;
          zaikoraOrderId?: string;
          amount?: number;
          currency?: string;
          keyId?: string;
          draftSaved?: boolean;
          firestoreStatus?: number;
          stockConflict?: boolean;
          restaurantClosed?: boolean;
          error?: string;
        }>(res);
        return { res, parsed };
      };

      let { res: rzpOrderRes, parsed: rzpParsed } = await callCreateOrder(activeAuthHeaders);
      if (initTimeoutState.timedOut) return;

      if (rzpOrderRes.status === 401) {
        activeAuthHeaders = await getApiAuthHeaders(true);
        ({ res: rzpOrderRes, parsed: rzpParsed } = await callCreateOrder(activeAuthHeaders));
        if (initTimeoutState.timedOut) return;
      }
      const rzpOrderData = rzpParsed.data;

      if (rzpOrderData?.zaikoraOrderId) {
        orderId = rzpOrderData.zaikoraOrderId;
        trackedOrderId = orderId;
      }

      if (rzpOrderRes.status === 409 && rzpOrderData?.alreadyPaid && orderId) {
        // Reconcile already-paid Razorpay order instead of risking duplicate payment
        try {
          const recRes = await fetchWithTimeout(
            '/api/payments/reconcile',
            {
              method: 'POST',
              credentials: 'include',
              headers: activeAuthHeaders,
              body: JSON.stringify({
                orderId,
                razorpayOrderId: rzpOrderData.razorpayOrderId,
              }),
            },
            6000,
            initController.signal
          );
          const recJson = await parseApiResponse<{ reconciled?: boolean; verified?: boolean }>(recRes);
          if (recRes.ok && recJson.isJson && recJson.data?.reconciled && recJson.data?.verified) {
            stopInitTimerOnly();
            clearPendingPaymentRecovery();
            clearStoredCheckoutIdempotencyKey();
            clearCart();
            releaseSubmitting();
            navigate(`/track/${orderId}`);
            return;
          }
        } catch {
          // Fall through to status warning below
        }
        stopInitTimerOnly();
        setPaymentWarning({
          orderId,
          orderUpdatePending: true,
          message:
            'A payment for this order was already completed at Razorpay. Open Track Order Status below to view confirmation without paying again.',
        });
        releaseSubmitting();
        return;
      }

      if (!rzpParsed.isJson || !rzpOrderData) {
        if (!skipFirestoreCreate) {
          clearStoredCheckoutIdempotencyKey();
        }
        failWithGatewayError(
          'create_order_non_json',
          buildUnexpectedApiResponseError(rzpOrderRes, 'Payment server returned an unexpected response'),
          { canRetry: true, pendingOrderId: skipFirestoreCreate ? orderId : undefined }
        );
        return;
      }

      if (
        !rzpOrderRes.ok ||
        !rzpOrderData.razorpayOrderId ||
        !rzpOrderData.keyId ||
        !rzpOrderData.amount ||
        rzpOrderData.amount < 100
      ) {
        if (!skipFirestoreCreate && !rzpOrderData.draftSaved) {
          clearStoredCheckoutIdempotencyKey();
        }
        if (rzpOrderRes.status === 409 || rzpOrderData.stockConflict) {
          stopInitTimerOnly();
          setCheckoutError(
            rzpOrderData.error ||
              'One or more items in your order just ran out of stock. Please review your cart.'
          );
          releaseSubmitting();
          return;
        }
        if (
          rzpOrderData.restaurantClosed ||
          rzpOrderRes.status === 400 ||
          rzpOrderRes.status === 401 ||
          rzpOrderRes.status === 403
        ) {
          stopInitTimerOnly();
          setCheckoutError(
            rzpOrderData.error ||
              'Unable to initiate checkout right now. Please verify your cart and account.'
          );
          releaseSubmitting();
          return;
        }
        failWithGatewayError('create_order_gateway_error', rzpOrderData.error || `HTTP ${rzpOrderRes.status}`, {
          canRetry: true,
          pendingOrderId: skipFirestoreCreate || rzpOrderData.draftSaved ? orderId : undefined,
        });
        return;
      }

      // Best-effort non-blocking address bookmark & customer phone orderCount sync (never blocks Razorpay opening)
      if (!skipFirestoreCreate) {
        void (async () => {
          if (
            fulfillmentType === 'delivery' &&
            (selectedAddressId === 'new' || addresses.length === 0) &&
            saveAddressForFuture
          ) {
            const newAddrId = `addr_${nowStamp}`;
            try {
              const addrBatch = writeBatch(db);
              addrBatch.set(doc(db, 'customers', activeUser.uid, 'addresses', newAddrId), {
                id: newAddrId,
                customerId: activeUser.uid,
                label: (freshDeliveryEval.locationName || apartmentName.trim()).slice(0, 40),
                recipientName: cleanName.slice(0, 100),
                phone: cleanPhone.slice(0, 20),
                community:
                  resolvedCommunity === 'brigade_eldorado' ? 'brigade_eldorado' : 'outside_eldorado',
                deliveryLocationId: resolvedLocationId.slice(0, 128),
                deliveryLocationName: freshDeliveryEval.locationName.slice(0, 120),
                apartmentName: snapApartmentName.slice(0, 120),
                blockOrTower: snapBlockOrTower.slice(0, 60),
                ...(snapFloorNumber ? { floorNumber: snapFloorNumber.slice(0, 30) } : {}),
                flatNumber: snapFlatNumber.slice(0, 40),
                landmark: snapLandmark.slice(0, 120),
                ...(snapCompleteAddress ? { completeAddress: snapCompleteAddress.slice(0, 240) } : {}),
                ...(snapDeliveryInstructions
                  ? { deliveryInstructions: snapDeliveryInstructions.slice(0, 240) }
                  : {}),
                ...(resolvedMode === 'doorstep' || resolvedMode === 'main_gate'
                  ? { preferredDeliveryMode: resolvedMode }
                  : {}),
                isDefault: addresses.length === 0,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              await addrBatch.commit();
            } catch {
              // Non-blocking bookmark save
            }
          }

          const phoneId = cleanPhone.replace(/\D/g, '');
          if (/^91[6-9]\d{9}$/.test(phoneId)) {
            try {
              const phoneRef = doc(db, 'phone_accounts', phoneId);
              const phoneSnap = await getDoc(phoneRef);
              if (phoneSnap.exists()) {
                const paBatch = writeBatch(db);
                paBatch.update(phoneRef, {
                  name: cleanName.slice(0, 100),
                  lastUid: activeUser.uid,
                  orderCount: increment(1),
                  updatedAt: serverTimestamp(),
                });
                await paBatch.commit();
              }
            } catch {
              // Non-blocking counter update
            }
          }
        })();
      }

      // 4. Ensure Razorpay Standard Checkout SDK loaded cleanly
      const scriptResult = await scriptPromise;
      if (initTimeoutState.timedOut) return;
      if (!scriptResult.ok || !window.Razorpay) {
        failWithGatewayError('sdk_load_failed', scriptResult.reason || 'Razorpay global missing', {
          canRetry: true,
          pendingOrderId: orderId,
          showBrowserFallback: true,
        });
        return;
      }

      const markOrderPaymentFailed = async (
        reason: string,
        razorpayOrderIdVal?: string,
        razorpayPaymentIdVal?: string
      ) => {
        try {
          let markRes = await fetchWithTimeout(
            '/api/payments/mark-failed',
            {
              method: 'POST',
              credentials: 'include',
              headers: activeAuthHeaders,
              body: JSON.stringify({
                orderId,
                reason: reason.slice(0, 230),
                razorpayOrderId: razorpayOrderIdVal,
                razorpayPaymentId: razorpayPaymentIdVal,
              }),
            },
            6000
          );
          if (markRes.status === 401) {
            activeAuthHeaders = await getApiAuthHeaders(true);
            markRes = await fetchWithTimeout(
              '/api/payments/mark-failed',
              {
                method: 'POST',
                credentials: 'include',
                headers: activeAuthHeaders,
                body: JSON.stringify({
                  orderId,
                  reason: reason.slice(0, 230),
                  razorpayOrderId: razorpayOrderIdVal,
                  razorpayPaymentId: razorpayPaymentIdVal,
                }),
              },
              6000
            );
          }
        } catch {
          // Best-effort status sync
        }
        clearPendingPaymentRecovery();
        clearStoredCheckoutIdempotencyKey();
      };

      const verifyWithRetry = async (responsePayload: {
        razorpay_order_id: string;
        razorpay_payment_id: string;
        razorpay_signature: string;
      }) => {
        const backoffs = [0, 1000, 2000];
        let lastRes: Response | null = null;
        let lastParsed: ReturnType<typeof parseApiResponse<{
          verified?: boolean;
          orderUpdatePending?: boolean;
          fallbackPersisted?: boolean;
          status?: string;
          paymentStatus?: string;
          razorpayPaymentId?: string;
          stockConflict?: boolean;
          refundInitiated?: boolean;
          refundId?: string | null;
          message?: string;
          error?: string;
        }>> extends Promise<infer U>
          ? U | null
          : never = null;
        let lastNetError: unknown = null;
        let refreshedOn401 = false;

        for (let attempt = 0; attempt < backoffs.length; attempt++) {
          if (backoffs[attempt] > 0) {
            await new Promise((resolve) => setTimeout(resolve, backoffs[attempt]));
          }
          try {
            const res = await fetchWithTimeout(
              '/api/verify-payment',
              {
                method: 'POST',
                credentials: 'include',
                headers: activeAuthHeaders,
                body: JSON.stringify({
                  ...responsePayload,
                  orderId,
                }),
              },
              10_000
            );
            const parsed = await parseApiResponse<{
              verified?: boolean;
              orderUpdatePending?: boolean;
              fallbackPersisted?: boolean;
              status?: string;
              paymentStatus?: string;
              razorpayPaymentId?: string;
              stockConflict?: boolean;
              refundInitiated?: boolean;
              refundId?: string | null;
              message?: string;
              error?: string;
            }>(res);
            lastRes = res;
            lastParsed = parsed;
            lastNetError = null;

            if (res.status === 401 && !refreshedOn401) {
              refreshedOn401 = true;
              activeAuthHeaders = await getApiAuthHeaders(true);
              continue;
            }

            const isTransient = res.status >= 500 || !parsed.isJson;
            if (!isTransient) {
              return { res, parsed, networkError: null };
            }
          } catch (err) {
            lastNetError = err;
          }
        }
        return { res: lastRes, parsed: lastParsed, networkError: lastNetError };
      };

      let modalSettled = false;

      const rzp = new window.Razorpay({
        key: rzpOrderData.keyId,
        amount: rzpOrderData.amount,
        currency: rzpOrderData.currency || 'INR',
        name: BRAND_NAME,
        description: `Order ${orderId}`,
        order_id: rzpOrderData.razorpayOrderId,
        prefill: {
          name: cleanName,
          contact: cleanPhone,
          ...(customerEmail ? { email: customerEmail } : {}),
        },
        theme: {
          color: '#E88D14',
        },
        handler: async (response: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          modalSettled = true;
          clearModalWatchdogs();
          logPaymentDiagnostic('payment_handler_invoked', {
            orderId,
            razorpayOrderId: response.razorpay_order_id,
          });
          try {
            const { res: verifyRes, parsed: verifyParsed, networkError } = await verifyWithRetry(response);

            const verifyData = verifyParsed?.isJson ? verifyParsed.data : null;

            if (verifyData?.verified && verifyData?.orderUpdatePending) {
              clearPendingPaymentRecovery();
              clearStoredCheckoutIdempotencyKey();
              clearCart();
              setPaymentWarning({
                orderId,
                orderUpdatePending: true,
                message:
                  verifyData.message ||
                  `Your Razorpay payment (${response.razorpay_payment_id}) is verified! Your order status sync is completing — please do NOT pay again. Open Track Order below to view live progress.`,
              });
              releaseSubmitting();
              return;
            }

            if (networkError || !verifyRes || !verifyData || verifyRes.status >= 500) {
              // NEVER falsely mark captured payment as failed during transient 5xx/network hiccups!
              setPaymentWarning({
                orderId,
                message: `Payment was received by Razorpay (${response.razorpay_payment_id}), but confirmation timed out. Open Track Order below — our server will automatically verify and confirm your order without charging again.`,
              });
              releaseSubmitting();
              return;
            }

            if (!verifyRes.ok || !verifyData.verified) {
              const failReason = verifyData.error || 'Payment signature verification failed.';
              const alreadyVerifiedError =
                Boolean(verifyData.verified) || /payment verified with razorpay/i.test(failReason);
              if (alreadyVerifiedError) {
                clearPendingPaymentRecovery();
                clearStoredCheckoutIdempotencyKey();
                clearCart();
                setPaymentWarning({
                  orderId,
                  orderUpdatePending: true,
                  message: `Your Razorpay payment (${response.razorpay_payment_id}) is verified, and final order synchronization is pending. Do NOT pay again — open Track Order to complete sync.`,
                });
                releaseSubmitting();
                return;
              }
              if (verifyData.stockConflict || verifyRes.status === 409) {
                clearPendingPaymentRecovery();
                clearStoredCheckoutIdempotencyKey();
                setCheckoutError(failReason);
                releaseSubmitting();
                return;
              }
              if (verifyRes.status === 400 || verifyRes.status === 401 || verifyRes.status === 403) {
                await markOrderPaymentFailed(
                  failReason,
                  response.razorpay_order_id,
                  response.razorpay_payment_id
                );
                setCheckoutError(failReason);
                releaseSubmitting();
                return;
              }
              setPaymentWarning({
                orderId,
                message: `${failReason} If funds were debited (${response.razorpay_payment_id}), please check Track Order to reconcile payment status.`,
              });
              releaseSubmitting();
              return;
            }

            // Server verified payment & updated Firestore to PENDING ADMIN APPROVAL
            clearPendingPaymentRecovery();
            clearStoredCheckoutIdempotencyKey();
            clearCart();
            releaseSubmitting();
            navigate(`/track/${orderId}`);
          } catch {
            setPaymentWarning({
              orderId,
              message: `Payment was submitted to Razorpay (${response.razorpay_payment_id}). Please open Track Order to verify final confirmation.`,
            });
            releaseSubmitting();
          }
        },
        modal: {
          ondismiss: () => {
            modalSettled = true;
            clearModalWatchdogs();
            logPaymentDiagnostic('payment_modal_dismissed', { orderId });
            releaseSubmitting();
            setPaymentWarning({
              orderId,
              message:
                'Razorpay checkout was closed before confirmation completed. Your order remains in PAYMENT PENDING state — if you already completed payment (for example via UPI), click Track Order Status to verify automatically.',
            });
          },
        },
      });

      rzp.on('payment.failed', async (failRes) => {
        modalSettled = true;
        clearModalWatchdogs();
        const reason = failRes.error?.description || 'Payment failed at Razorpay gateway.';
        const failedOrderId = failRes.error?.metadata?.order_id || rzpOrderData.razorpayOrderId;
        const failedPaymentId = failRes.error?.metadata?.payment_id;
        logPaymentDiagnostic('payment_failed_event', {
          orderId,
          reason,
        });
        await markOrderPaymentFailed(reason, failedOrderId, failedPaymentId);
        setGatewayFailureMeta({
          isGatewayIssue: true,
          canRetry: true,
          pendingOrderId: orderId,
          showBrowserFallback: browserEnv.isInAppBrowser,
        });
        setCheckoutError(reason);
        releaseSubmitting();
      });

      savePendingPaymentRecovery({
        orderId,
        razorpayOrderId: rzpOrderData.razorpayOrderId,
        amount: finalBreakdown.finalAmount,
        createdAt: Date.now(),
      });

      initTimeoutState.modalAttempted = true;
      stopInitTimerOnly();

      // 5. Watchdog to detect silent modal open failures (e.g. iOS Safari / WhatsApp in-app browser / popup blockers)
      modalWatchIntervalRef.current = window.setInterval(() => {
        if (modalSettled || isRazorpayDomMounted()) {
          clearModalWatchdogs();
        }
      }, 250);

      modalWatchTimeoutRef.current = window.setTimeout(() => {
        clearModalWatchdogs();
        if (!modalSettled && !isRazorpayDomMounted()) {
          failWithGatewayError(
            'modal_mount_timeout',
            'Razorpay checkout modal did not appear in DOM within 6s',
            {
              canRetry: true,
              pendingOrderId: orderId,
              showBrowserFallback: true,
            }
          );
        }
      }, RAZORPAY_MODAL_MOUNT_TIMEOUT_MS);

      logPaymentDiagnostic('opening_razorpay_modal', {
        orderId,
        razorpayOrderId: rzpOrderData.razorpayOrderId,
        amountPaise: rzpOrderData.amount,
      });

      try {
        rzp.open();
      } catch (openErr) {
        modalSettled = true;
        failWithGatewayError(
          'razorpay_open_threw',
          openErr instanceof Error ? openErr.message : 'rzp.open() threw synchronously',
          {
            canRetry: true,
            pendingOrderId: orderId,
            showBrowserFallback: true,
          }
        );
      }
    } catch (err) {
      if (initTimeoutState.timedOut) return;
      const errMsg = err instanceof Error ? err.message : 'Unable to start checkout right now.';
      const isTimeoutOrNet = /timed out|timeout|network|abort|fetch/i.test(errMsg);
      if (isTimeoutOrNet) {
        failWithGatewayError('init_exception_network_or_timeout', errMsg, {
          canRetry: true,
          pendingOrderId: trackedOrderId,
          showBrowserFallback: browserEnv.isInAppBrowser,
        });
      } else {
        stopInitTimerOnly();
        clearModalWatchdogs();
        logPaymentDiagnostic('init_exception', { detail: errMsg, orderId: trackedOrderId });
        setGatewayFailureMeta({
          isGatewayIssue: true,
          canRetry: true,
          pendingOrderId: trackedOrderId,
          showBrowserFallback: browserEnv.isInAppBrowser,
        });
        setCheckoutError(GATEWAY_TEMPORARY_ERROR_MESSAGE);
        releaseSubmitting();
      }
    }
  };

  const handlePlaceAndPay = async (e: React.FormEvent) => {
    e.preventDefault();
    await startCheckoutPayment();
  };

  const handleRetryPayment = async () => {
    await startCheckoutPayment();
  };

  if (paymentWarning) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-12">
        <div className="bg-white border border-zinc-200 rounded-2xl p-8 space-y-5">
          <BrandLogo className="h-14 w-auto" />
          <div className="flex items-start gap-3 p-4 bg-amber-50 border border-amber-200 rounded-xl text-amber-900">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-amber-700" />
            <div className="space-y-1 text-sm">
              <p className="font-semibold">
                {paymentWarning.orderUpdatePending
                  ? `Order ${paymentWarning.orderId} — Payment Verified (Sync Pending)`
                  : `Order ${paymentWarning.orderId} Recorded (PAYMENT PENDING)`}
              </p>
              <p>{paymentWarning.message}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            {!paymentWarning.orderUpdatePending && (
              <button
                type="button"
                onClick={() => setPaymentWarning(null)}
                className="px-5 py-2.5 bg-[#E88D14] text-black text-sm font-semibold rounded-lg hover:bg-[#f39c25] transition-colors"
              >
                Return to Checkout &amp; Retry Payment
              </button>
            )}
            <Link
              to={`/track/${paymentWarning.orderId}`}
              className="px-5 py-2.5 bg-[#0A0A0B] text-white text-sm font-semibold rounded-lg hover:bg-zinc-800 transition-colors"
            >
              Track Order Status
            </Link>
            <Link
              to="/orders"
              className="px-5 py-2.5 border border-zinc-300 text-zinc-800 text-sm font-semibold rounded-lg hover:border-zinc-500"
            >
              View My Orders
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <MobileCheckoutView
        fulfillmentType={fulfillmentType}
        setFulfillmentType={setFulfillmentType}
        selectedAddressId={selectedAddressId}
        setSelectedAddressId={setSelectedAddressId}
        customerName={customerName}
        setCustomerName={setCustomerName}
        customerPhone={customerPhone}
        setCustomerPhone={setCustomerPhone}
        community={community}
        setCommunity={setCommunity}
        deliveryLocationId={deliveryLocationId}
        onSelectDeliveryLocation={selectDeliveryLocation}
        deliveryMode={deliveryMode}
        setDeliveryMode={setDeliveryMode}
        deliveryEvaluation={deliveryEvaluation}
        apartmentName={apartmentName}
        setApartmentName={setApartmentName}
        blockOrTower={blockOrTower}
        setBlockOrTower={setBlockOrTower}
        floorNumber={floorNumber}
        setFloorNumber={setFloorNumber}
        flatNumber={flatNumber}
        setFlatNumber={setFlatNumber}
        landmark={landmark}
        setLandmark={setLandmark}
        completeAddress={completeAddress}
        setCompleteAddress={setCompleteAddress}
        deliveryInstructions={deliveryInstructions}
        setDeliveryInstructions={setDeliveryInstructions}
        saveAddressForFuture={saveAddressForFuture}
        setSaveAddressForFuture={setSaveAddressForFuture}
        couponInput={couponInput}
        setCouponInput={setCouponInput}
        couponMessage={couponMessage}
        checkingCoupon={checkingCoupon}
        onApplyCoupon={handleApplyCoupon}
        onRemoveCoupon={() => {
          setAppliedCoupon(null);
          setCouponInput('');
          setCouponMessage(null);
        }}
        appliedCoupon={appliedCoupon}
        breakdown={breakdown}
        submitting={submitting}
        hasStockConflict={hasStockConflict}
        stockConflicts={stockConflicts}
        checkoutError={checkoutError}
        gatewayFailureMeta={gatewayFailureMeta}
        browserEnv={browserEnv}
        onRetryPayment={handleRetryPayment}
        onSubmitOrder={handlePlaceAndPay}
      />
      <div className="hidden md:block max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-8">
      <div className="flex items-center gap-4 pb-6 border-b border-zinc-200">
        <BrandLogo className="h-14 w-auto rounded-lg" />
        <div>
          <p className="text-xs font-medium tracking-widest text-[#D97706]">{BRAND_NAME}</p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-zinc-900">
            Checkout & Payment
          </h1>
        </div>
      </div>

      <StockNoticeBanner />

      {!authReady ? (
        <div className="bg-white border border-zinc-200 rounded-2xl p-8 max-w-xl mx-auto text-center space-y-3">
          <div className="w-8 h-8 border-2 border-[#E88D14] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-zinc-600">Checking your checkout session...</p>
        </div>
      ) : !isCustomerAuthenticated ? (
        <div className="bg-white border border-zinc-200 rounded-2xl p-8 max-w-xl mx-auto text-center space-y-4">
          <ShieldCheck className="w-10 h-10 text-[#D97706] mx-auto" />
          <h2 className="text-xl font-bold text-zinc-900">Customer Account Required</h2>
          <p className="text-sm text-zinc-600">
            Sign in or create an account with your name, +91 mobile number, email address, and 4-digit password to place orders, manage saved addresses, and track deliveries.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <Link
              to="/login?redirect=/checkout"
              className="inline-block px-6 py-3 bg-[#E88D14] text-black font-semibold text-sm rounded-lg hover:bg-[#f39c25] transition-colors"
            >
              Sign In
            </Link>
            <Link
              to="/login?mode=register&redirect=/checkout"
              className="inline-block px-6 py-3 border border-zinc-300 bg-white text-zinc-900 font-semibold text-sm rounded-lg hover:bg-zinc-50 transition-colors"
            >
              Create Account
            </Link>
          </div>
          <p className="text-xs text-zinc-500">
            Review our{' '}
            <Link to="/terms" className="text-[#D97706] font-medium underline">
              Terms &amp; Conditions
            </Link>{' '}
            and{' '}
            <Link to="/refund-policy" className="text-[#D97706] font-medium underline">
              Refund &amp; Cancellation Policy
            </Link>
            .
          </p>
        </div>
      ) : cart.length === 0 ? (
        <div className="bg-white border border-zinc-200 rounded-2xl p-10 text-center space-y-4">
          <h2 className="text-xl font-semibold text-zinc-900">Your cart is empty</h2>
          <Link
            to="/menu"
            className="inline-block px-5 py-2.5 bg-[#0A0A0B] text-white text-sm font-semibold rounded-lg"
          >
            Return to Food Menu
          </Link>
        </div>
      ) : (
        <form onSubmit={handlePlaceAndPay} className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left Column: Cart Review, Delivery/Collection, Customer Info */}
          <div className="lg:col-span-7 space-y-6">
            {checkoutError && (
              <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800 space-y-3">
                <div className="flex items-start gap-3">
                  <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{checkoutError}</span>
                </div>
                {(gatewayFailureMeta?.canRetry || gatewayFailureMeta?.pendingOrderId) && (
                  <div className="flex flex-wrap gap-2 pl-8">
                    {gatewayFailureMeta?.canRetry && (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={handleRetryPayment}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0A0A0B] text-white text-xs font-semibold hover:bg-zinc-800 disabled:opacity-50"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Try Again</span>
                      </button>
                    )}
                    {gatewayFailureMeta?.pendingOrderId && (
                      <Link
                        to={`/track/${gatewayFailureMeta.pendingOrderId}`}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-red-300 bg-white text-red-900 text-xs font-semibold hover:bg-red-100"
                      >
                        <span>Verify Payment Status</span>
                      </Link>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Cart Items Quick Review */}
            <section className="bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
              <h2 className="text-lg font-bold text-zinc-900">1. Cart Review</h2>
              <div className="divide-y divide-zinc-100">
                {cart.map((item) => {
                  const isCake = item.productType === 'cake';
                  const liveItem = isCake
                    ? cakeMenu.find((c) => c.id === item.productId)
                    : foodMenu.find((f) => f.id === item.productId);
                  const stockMeta = liveItem ? getInventoryStatusMeta(liveItem, { isCake }) : null;
                  const stockNorm = liveItem ? normalizeInventoryFields(liveItem, { isCake }) : null;
                  const remainingForKey = liveItem
                    ? getRemainingAddableQuantity(cart, liveItem, item.productType, item.cartKey)
                    : Number.POSITIVE_INFINITY;
                  const overStock =
                    Boolean(stockMeta && !stockMeta.orderable) ||
                    (Number.isFinite(remainingForKey) && item.quantity > remainingForKey);
                  const plusDisabled =
                    Boolean(stockMeta && !stockMeta.orderable) ||
                    (Number.isFinite(remainingForKey) && item.quantity >= remainingForKey);

                  return (
                    <div key={item.cartKey} className="py-3 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-semibold text-zinc-900">{item.name}</p>
                          {(item.isPreOrderOnly ||
                            (isCake && liveItem && 'isPreOrderOnly' in liveItem && liveItem.isPreOrderOnly)) && (
                            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200 text-[10px] font-bold uppercase tracking-wide">
                              Pre-Order
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-zinc-500">
                          {item.selectedWeightLabel || item.quantityLabel}
                          {item.selectedFlavour ? ` · Flavour: ${item.selectedFlavour}` : ''}
                        </p>
                        <p className="text-xs font-mono tabular-nums text-zinc-500">
                          {formatRupees(item.originalPrice)} / unit
                        </p>
                        {(() => {
                          const resolvedPrep = liveItem?.prepTimeMinutes ?? item.prepTimeMinutes;
                          return resolvedPrep ? (
                            <p className="text-[11px] font-medium text-amber-800 mt-0.5">
                              Preparation time: {formatPrepTimeLabel(resolvedPrep)}
                            </p>
                          ) : null;
                        })()}
                        {(() => {
                          const livePreOrder =
                            isCake && liveItem && 'isPreOrderOnly' in liveItem
                              ? liveItem
                              : undefined;
                          const isPreOrder = Boolean(
                            item.isPreOrderOnly || livePreOrder?.isPreOrderOnly
                          );
                          if (!isPreOrder) return null;
                          const minDays =
                            item.minAdvanceDays || livePreOrder?.minAdvanceDays || 1;
                          const minAllowedDate = getISTDateString(minDays);
                          const dateCheck = validatePreOrderDeliveryDate(
                            item.scheduledDeliveryDate,
                            minDays
                          );
                          return (
                            <div className="mt-1.5 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[11px] font-semibold text-zinc-700">
                                  Delivery Date:
                                </span>
                                <input
                                  type="date"
                                  min={minAllowedDate}
                                  disabled={!settings.isAcceptingOrders}
                                  value={item.scheduledDeliveryDate || ''}
                                  onChange={(e) =>
                                    updateCartDeliveryDate(item.cartKey, e.target.value)
                                  }
                                  aria-label={`Delivery date for ${item.name}`}
                                  className={`px-2 py-1 border rounded-md text-xs font-mono bg-white ${
                                    dateCheck.valid
                                      ? 'border-zinc-300 text-zinc-900'
                                      : 'border-red-400 text-red-700'
                                  }`}
                                />
                                {dateCheck.valid && item.scheduledDeliveryDate && (
                                  <span className="text-[11px] font-medium text-emerald-800">
                                    ({formatDeliveryDateDisplay(item.scheduledDeliveryDate)})
                                  </span>
                                )}
                              </div>
                              {!dateCheck.valid && (
                                <p className="text-[11px] font-semibold text-red-600">
                                  {dateCheck.reason}
                                </p>
                              )}
                            </div>
                          );
                        })()}
                        {overStock ? (
                          <p className="text-[11px] font-semibold text-red-700 mt-1">
                            {stockMeta && !stockMeta.orderable
                              ? stockMeta.code === 'SOLD_OUT'
                                ? 'SOLD OUT — Please remove this item.'
                                : 'Currently Unavailable — Please remove this item.'
                              : `Only ${stockNorm?.stockQuantity ?? 0} ${(stockNorm?.stockUnit || 'units').toLowerCase()} remaining. Reduce quantity.`}
                          </p>
                        ) : stockMeta?.code === 'LOW_STOCK' && stockMeta.customerWarning ? (
                          <p className="text-[11px] font-semibold text-amber-700 mt-1">
                            {stockMeta.customerWarning}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <div className="inline-flex items-center border border-zinc-300 rounded-lg">
                          <button
                            type="button"
                            disabled={!settings.isAcceptingOrders}
                            onClick={() => updateCartQuantity(item.cartKey, item.quantity - 1)}
                            className="p-1.5 text-zinc-700 hover:text-black disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="px-2.5 text-xs font-mono tabular-nums font-semibold">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            disabled={!settings.isAcceptingOrders || plusDisabled}
                            onClick={() => updateCartQuantity(item.cartKey, item.quantity + 1)}
                            className="p-1.5 text-zinc-700 hover:text-black disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <span className="text-sm font-mono tabular-nums font-semibold min-w-[56px] text-right">
                          {formatRupees(item.originalPrice * item.quantity)}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeFromCart(item.cartKey)}
                          className="text-zinc-400 hover:text-red-600"
                          aria-label={`Remove ${item.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Fulfillment Mode: Delivery or Collection */}
            <section className="bg-white border border-zinc-200 rounded-xl p-6 space-y-5">
              <h2 className="text-lg font-bold text-zinc-900">2. Delivery or Collection</h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setFulfillmentType('delivery')}
                  className={`p-4 rounded-xl border text-left transition-colors ${
                    fulfillmentType === 'delivery'
                      ? 'bg-[#0A0A0B] text-white border-[#0A0A0B]'
                      : 'bg-zinc-50 text-zinc-800 border-zinc-200 hover:border-zinc-400'
                  }`}
                >
                  <p className="text-sm font-semibold">Doorstep / Main Gate Delivery</p>
                  <p
                    className={`text-xs mt-1 ${
                      fulfillmentType === 'delivery' ? 'text-zinc-300' : 'text-zinc-500'
                    }`}
                  >
                    {deliverySubtitle}
                  </p>
                </button>

                <button
                  type="button"
                  disabled={!deliverySettings.selfCollectionEnabled}
                  onClick={() => setFulfillmentType('collection')}
                  className={`p-4 rounded-xl border text-left transition-colors ${
                    fulfillmentType === 'collection'
                      ? 'bg-[#0A0A0B] text-white border-[#0A0A0B]'
                      : 'bg-zinc-50 text-zinc-800 border-zinc-200 hover:border-zinc-400'
                  } disabled:opacity-50 disabled:cursor-not-allowed`}
                >
                  <p className="text-sm font-semibold">Takeaway / Self-Collection</p>
                  <p
                    className={`text-xs mt-1 ${
                      fulfillmentType === 'collection' ? 'text-zinc-300' : 'text-zinc-500'
                    }`}
                  >
                    {deliverySettings.selfCollectionEnabled
                      ? 'Pickup Point Collection (₹0 delivery)'
                      : 'Self-collection currently disabled'}
                  </p>
                </button>
              </div>

              {fulfillmentType === 'collection' ? (
                <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-950 font-medium">
                  {deliverySettings.selfCollectionNotice || COLLECTION_NOTICE}
                </div>
              ) : (
                <div className="space-y-4">
                  {addresses.length > 0 && (
                    <div className="space-y-2">
                      <label className="block text-xs font-semibold text-zinc-700">
                        Saved Addresses
                      </label>
                      <div className="space-y-2">
                        {addresses.map((addr) => {
                          const addrLocationLabel =
                            addr.deliveryLocationName ||
                            (addr.community === 'brigade_eldorado'
                              ? 'Brigade Eldorado'
                              : 'Nearby Location');
                          return (
                            <label
                              key={addr.id}
                              className={`flex items-start gap-3 p-3.5 rounded-lg border cursor-pointer ${
                                selectedAddressId === addr.id
                                  ? 'border-[#E88D14] bg-amber-50/40'
                                  : 'border-zinc-200'
                              }`}
                            >
                              <input
                                type="radio"
                                name="savedAddress"
                                checked={selectedAddressId === addr.id}
                                onChange={() => setSelectedAddressId(addr.id)}
                                className="mt-1"
                              />
                              <div className="text-sm">
                                <p className="font-semibold text-zinc-900">
                                  {addr.label} · {addrLocationLabel}
                                  {addr.preferredDeliveryMode
                                    ? ` (${formatDeliveryModeLabel(addr.preferredDeliveryMode)})`
                                    : ''}
                                </p>
                                <p className="text-xs text-zinc-600 mt-0.5">
                                  {addr.apartmentName}
                                  {addr.blockOrTower ? `, ${addr.blockOrTower}` : ''}
                                  {addr.floorNumber ? `, Floor ${addr.floorNumber}` : ''}
                                  {addr.flatNumber ? `, Flat ${addr.flatNumber}` : ''}
                                  {addr.landmark ? ` (${addr.landmark})` : ''}
                                </p>
                                {addr.completeAddress && (
                                  <p className="text-[11px] text-zinc-500 mt-0.5">
                                    {addr.completeAddress}
                                  </p>
                                )}
                              </div>
                            </label>
                          );
                        })}
                        <label
                          className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer ${
                            selectedAddressId === 'new'
                              ? 'border-[#E88D14] bg-amber-50/40'
                              : 'border-zinc-200'
                          }`}
                        >
                          <input
                            type="radio"
                            name="savedAddress"
                            checked={selectedAddressId === 'new'}
                            onChange={() => setSelectedAddressId('new')}
                          />
                          <span className="text-sm font-medium text-zinc-900">
                            Enter a new delivery address
                          </span>
                        </label>
                      </div>
                    </div>
                  )}

                  {(addresses.length === 0 || selectedAddressId === 'new') && (
                    <div className="space-y-4 pt-2">
                      <div>
                        <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                          Select Serviceable Delivery Location *
                        </label>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {deliveryLocations.map((loc) => {
                            const selected = deliveryLocationId === loc.id;
                            const unavailable = !loc.enabled || loc.temporarilySuspended;
                            return (
                              <button
                                key={loc.id}
                                type="button"
                                onClick={() => selectDeliveryLocation(loc.id)}
                                className={`p-3 rounded-xl border text-left transition-colors ${
                                  selected
                                    ? 'border-[#0A0A0B] bg-zinc-900 text-white'
                                    : unavailable
                                      ? 'border-zinc-200 bg-zinc-100 text-zinc-500'
                                      : 'border-zinc-300 bg-white text-zinc-800 hover:border-zinc-500'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <span className="text-xs font-bold leading-snug">{loc.name}</span>
                                  <span
                                    className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded shrink-0 ${
                                      unavailable
                                        ? 'bg-red-100 text-red-700'
                                        : loc.freeDelivery || loc.deliveryCharge === 0
                                          ? selected
                                            ? 'bg-emerald-500 text-black'
                                            : 'bg-emerald-50 text-emerald-700'
                                          : selected
                                            ? 'bg-[#E88D14] text-black'
                                            : 'bg-amber-50 text-amber-800'
                                    }`}
                                  >
                                    {unavailable
                                      ? loc.temporarilySuspended
                                        ? 'Suspended'
                                        : 'Disabled'
                                      : loc.freeDelivery || loc.deliveryCharge === 0
                                        ? 'FREE'
                                        : formatRupees(loc.deliveryCharge)}
                                  </span>
                                </div>
                                {loc.subtitle && (
                                  <p
                                    className={`text-[11px] mt-1 ${
                                      selected ? 'text-zinc-300' : 'text-zinc-500'
                                    }`}
                                  >
                                    {loc.subtitle}
                                  </p>
                                )}
                                <p
                                  className={`text-[10px] mt-1 ${
                                    selected ? 'text-zinc-400' : 'text-zinc-500'
                                  }`}
                                >
                                  {loc.estimatedDeliveryTime}
                                  {loc.minOrderAmount > 0
                                    ? ` · Min ${formatRupees(loc.minOrderAmount)}`
                                    : ''}
                                  {loc.allowDoorstep && loc.allowMainGate
                                    ? ' · Doorstep / Gate'
                                    : loc.allowDoorstep
                                      ? ' · Doorstep'
                                      : ' · Main Gate'}
                                </p>
                              </button>
                            );
                          })}

                          {/* Other Nearby Location Option */}
                          <button
                            type="button"
                            onClick={() => selectDeliveryLocation(OTHER_NEARBY_LOCATION_ID)}
                            className={`p-3 rounded-xl border text-left transition-colors ${
                              deliveryLocationId === OTHER_NEARBY_LOCATION_ID
                                ? 'border-[#0A0A0B] bg-zinc-900 text-white'
                                : !deliverySettings.otherNearbyEnabled ||
                                    deliverySettings.otherNearbySuspended
                                  ? 'border-zinc-200 bg-zinc-100 text-zinc-500'
                                  : 'border-zinc-300 bg-white text-zinc-800 hover:border-zinc-500'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-xs font-bold leading-snug">
                                Other Nearby Location
                              </span>
                              <span
                                className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded shrink-0 ${
                                  !deliverySettings.otherNearbyEnabled ||
                                  deliverySettings.otherNearbySuspended
                                    ? 'bg-red-100 text-red-700'
                                    : deliverySettings.otherNearbyFreeDelivery ||
                                        deliverySettings.otherNearbyDeliveryCharge === 0
                                      ? deliveryLocationId === OTHER_NEARBY_LOCATION_ID
                                        ? 'bg-emerald-500 text-black'
                                        : 'bg-emerald-50 text-emerald-700'
                                      : deliveryLocationId === OTHER_NEARBY_LOCATION_ID
                                        ? 'bg-[#E88D14] text-black'
                                        : 'bg-amber-50 text-amber-800'
                                }`}
                              >
                                {!deliverySettings.otherNearbyEnabled
                                  ? 'Disabled'
                                  : deliverySettings.otherNearbySuspended
                                    ? 'Suspended'
                                    : deliverySettings.otherNearbyFreeDelivery ||
                                        deliverySettings.otherNearbyDeliveryCharge === 0
                                      ? 'FREE'
                                      : formatRupees(deliverySettings.otherNearbyDeliveryCharge)}
                              </span>
                            </div>
                            <p
                              className={`text-[11px] mt-1 ${
                                deliveryLocationId === OTHER_NEARBY_LOCATION_ID
                                  ? 'text-zinc-300'
                                  : 'text-zinc-500'
                              }`}
                            >
                              {deliverySettings.otherNearbyLabel}
                            </p>
                            <p
                              className={`text-[10px] mt-1 ${
                                deliveryLocationId === OTHER_NEARBY_LOCATION_ID
                                  ? 'text-zinc-400'
                                  : 'text-zinc-500'
                              }`}
                            >
                              {deliverySettings.otherNearbyEstimatedTime}
                              {deliverySettings.otherNearbyMinOrderAmount > 0
                                ? ` · Min ${formatRupees(deliverySettings.otherNearbyMinOrderAmount)}`
                                : ''}
                            </p>
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="sm:col-span-2">
                          <label className="block text-xs font-semibold text-zinc-700 mb-1">
                            Apartment / Society Name *
                          </label>
                          <input
                            type="text"
                            required
                            maxLength={120}
                            value={apartmentName}
                            onChange={(e) => setApartmentName(e.target.value)}
                            placeholder="e.g. Brigade Eldorado / Prestige Finsbury Park / Godrej Ananda"
                            className="w-full px-3.5 py-2.5 border border-zinc-300 rounded-lg text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-zinc-700 mb-1">
                            Tower / Block Name
                          </label>
                          <input
                            type="text"
                            maxLength={60}
                            value={blockOrTower}
                            onChange={(e) => setBlockOrTower(e.target.value)}
                            placeholder="e.g. Feldspar Tower / Jasper Tower"
                            className="w-full px-3.5 py-2.5 border border-zinc-300 rounded-lg text-sm"
                          />
                          {deliveryEvaluation.isFreeDelivery &&
                            settings.feldsparFreeDeliveryEnabled !== false &&
                            blockOrTower.toLowerCase().includes('feldspar') && (
                              <p className="mt-1.5 text-[11px] font-semibold text-emerald-700">
                                FREE delivery applied for Brigade Eldorado – Feldspar Tower!
                              </p>
                            )}
                          {deliveryEvaluation.towers.length > 0 &&
                            !deliveryEvaluation.towers.every((t) =>
                              t.toLowerCase().includes('all towers')
                            ) && (
                              <div className="flex flex-wrap gap-1.5 mt-1.5">
                                {deliveryEvaluation.towers.slice(0, 8).map((tw) => (
                                  <button
                                    key={tw}
                                    type="button"
                                    onClick={() => setBlockOrTower(tw)}
                                    className="px-2 py-0.5 text-[10px] font-medium bg-zinc-100 border border-zinc-200 rounded hover:border-[#E88D14]"
                                  >
                                    {tw}
                                  </button>
                                ))}
                              </div>
                            )}
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-semibold text-zinc-700 mb-1">
                              Floor Number
                            </label>
                            <input
                              type="text"
                              maxLength={30}
                              value={floorNumber}
                              onChange={(e) => setFloorNumber(e.target.value)}
                              placeholder="e.g. 4th"
                              className="w-full px-3.5 py-2.5 border border-zinc-300 rounded-lg text-sm"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-zinc-700 mb-1">
                              Flat / House No.
                            </label>
                            <input
                              type="text"
                              maxLength={40}
                              value={flatNumber}
                              onChange={(e) => setFlatNumber(e.target.value)}
                              placeholder="e.g. 402"
                              className="w-full px-3.5 py-2.5 border border-zinc-300 rounded-lg text-sm"
                            />
                          </div>
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-xs font-semibold text-zinc-700 mb-1">
                            Nearby Landmark
                          </label>
                          <input
                            type="text"
                            maxLength={120}
                            value={landmark}
                            onChange={(e) => setLandmark(e.target.value)}
                            placeholder="e.g. Near Clubhouse / Main Entrance Gate / Bagalur Cross"
                            className="w-full px-3.5 py-2.5 border border-zinc-300 rounded-lg text-sm"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-xs font-semibold text-zinc-700 mb-1">
                            Complete Delivery Address
                          </label>
                          <input
                            type="text"
                            maxLength={240}
                            value={completeAddress}
                            onChange={(e) => setCompleteAddress(e.target.value)}
                            placeholder="Full street / community / sector details in Bagalur, Bengaluru"
                            className="w-full px-3.5 py-2.5 border border-zinc-300 rounded-lg text-sm"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-xs font-semibold text-zinc-700 mb-1">
                            Additional Delivery Instructions
                          </label>
                          <input
                            type="text"
                            maxLength={240}
                            value={deliveryInstructions}
                            onChange={(e) => setDeliveryInstructions(e.target.value)}
                            placeholder="e.g. Call upon arrival at main gate, leave with security, etc."
                            className="w-full px-3.5 py-2.5 border border-zinc-300 rounded-lg text-sm"
                          />
                        </div>
                      </div>

                      <label className="flex items-center gap-2 text-xs text-zinc-700">
                        <input
                          type="checkbox"
                          checked={saveAddressForFuture}
                          onChange={(e) => setSaveAddressForFuture(e.target.checked)}
                        />
                        <span>Save this address to my account</span>
                      </label>
                    </div>
                  )}

                  {/* Handoff Mode Selector: Doorstep vs Main Gate */}
                  {(deliveryEvaluation.allowDoorstep || deliveryEvaluation.allowMainGate) && (
                    <div className="p-3.5 bg-zinc-50 border border-zinc-200 rounded-xl space-y-2">
                      <p className="text-xs font-semibold text-zinc-800">
                        Delivery Handoff Option ({deliveryEvaluation.locationName})
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          disabled={!deliveryEvaluation.allowDoorstep}
                          onClick={() => setDeliveryMode('doorstep')}
                          className={`px-3 py-2.5 rounded-lg border text-xs font-semibold text-left ${
                            deliveryMode === 'doorstep' && deliveryEvaluation.allowDoorstep
                              ? 'border-[#0A0A0B] bg-zinc-900 text-white'
                              : 'border-zinc-300 bg-white text-zinc-700'
                          } disabled:opacity-45 disabled:cursor-not-allowed`}
                        >
                          <span>Doorstep Delivery</span>
                          {!deliveryEvaluation.allowDoorstep && (
                            <span className="block text-[10px] font-normal mt-0.5">
                              Not available for this location
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={!deliveryEvaluation.allowMainGate}
                          onClick={() => setDeliveryMode('main_gate')}
                          className={`px-3 py-2.5 rounded-lg border text-xs font-semibold text-left ${
                            deliveryMode === 'main_gate' && deliveryEvaluation.allowMainGate
                              ? 'border-[#0A0A0B] bg-zinc-900 text-white'
                              : 'border-zinc-300 bg-white text-zinc-700'
                          } disabled:opacity-45 disabled:cursor-not-allowed`}
                        >
                          <span>Main Gate Delivery</span>
                          {!deliveryEvaluation.allowMainGate && (
                            <span className="block text-[10px] font-normal mt-0.5">
                              Not enabled for this location
                            </span>
                          )}
                        </button>
                      </div>
                      {deliveryEvaluation.instructions && (
                        <p className="text-[11px] text-zinc-600">{deliveryEvaluation.instructions}</p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {!deliveryEvaluation.eligible && (
                <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span>{deliveryEvaluation.reason}</span>
                </div>
              )}

              {/* Customer Contact */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-zinc-100">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Customer Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Full Name"
                    className="w-full px-3.5 py-2.5 border border-zinc-300 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Mobile Number (+91) *
                  </label>
                  <input
                    type="tel"
                    required
                    maxLength={20}
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    className="w-full px-3.5 py-2.5 border border-zinc-300 rounded-lg text-sm font-mono tabular-nums"
                  />
                </div>
              </div>
            </section>
          </div>

          {/* Right Column: Coupon, Preparation Time, Full Price Breakdown, Razorpay */}
          <div className="lg:col-span-5 space-y-6">
            {/* Coupon Code */}
            <section className="bg-white border border-zinc-200 rounded-xl p-6 space-y-3">
              <div className="flex items-center gap-2">
                <Tag className="w-4 h-4 text-[#D97706]" />
                <h2 className="text-base font-bold text-zinc-900">Apply Coupon Code</h2>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  disabled={!settings.isAcceptingOrders}
                  value={couponInput}
                  onChange={(e) => setCouponInput(sanitizeCouponCode(e.target.value))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (settings.isAcceptingOrders) handleApplyCoupon();
                    }
                  }}
                  placeholder="Enter coupon code"
                  className="flex-1 px-3.5 py-2.5 border border-zinc-300 rounded-lg text-sm font-mono uppercase disabled:bg-zinc-100 disabled:opacity-60"
                />
                <button
                  type="button"
                  disabled={!settings.isAcceptingOrders || checkingCoupon}
                  onClick={handleApplyCoupon}
                  className="px-4 py-2.5 bg-[#0A0A0B] text-white text-xs font-semibold rounded-lg hover:bg-[#E88D14] hover:text-black transition-colors whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {checkingCoupon ? 'Checking...' : 'Apply'}
                </button>
              </div>
              {couponMessage && (
                <p
                  className={`text-xs font-medium ${
                    couponMessage.type === 'ok' ? 'text-emerald-700' : 'text-red-600'
                  }`}
                >
                  {couponMessage.text}
                </p>
              )}
              {appliedCoupon && (
                <div className="flex items-center justify-between gap-2 text-xs bg-emerald-50 border border-emerald-200 text-emerald-900 px-3 py-2 rounded-lg">
                  <div>
                    <p className="font-mono font-semibold">
                      Active: {appliedCoupon.code} (
                      {appliedCoupon.discountType === 'percentage'
                        ? `${appliedCoupon.discountValue}% off`
                        : `${formatRupees(appliedCoupon.discountValue)} off`}
                      )
                    </p>
                    <p className="text-[11px] text-emerald-800">
                      {appliedCoupon.usageLimit === 0
                        ? `Used ${appliedCoupon.usedCount} times · Unlimited uses`
                        : `Used ${appliedCoupon.usedCount} of ${appliedCoupon.usageLimit} times (${Math.max(0, appliedCoupon.usageLimit - appliedCoupon.usedCount)} times left)`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setAppliedCoupon(null);
                      setCouponInput('');
                      setCouponMessage(null);
                    }}
                    className="underline font-medium shrink-0"
                  >
                    Remove
                  </button>
                </div>
              )}
            </section>

            <FestiveOfferProgressBar
              effectiveSubtotal={breakdown.effectiveSubtotal}
              offer={automaticOffer}
            />

            {/* Full Price Breakdown & Pay */}
            <section className="bg-white border border-zinc-200 rounded-xl p-6 space-y-5">
              <h2 className="text-lg font-bold text-zinc-900 border-b border-zinc-100 pb-3">
                Price Breakdown
              </h2>

              <div className="space-y-3 text-sm">
                <div className="flex justify-between text-zinc-900 font-semibold">
                  <span>Item Subtotal ({breakdown.totalItemsCount} items)</span>
                  <span className="font-mono tabular-nums">
                    {formatRupees(breakdown.effectiveSubtotal)}
                  </span>
                </div>
                {breakdown.festiveDiscountAmount > 0 && (
                  <div className="flex justify-between text-emerald-700 font-semibold">
                    <span>
                      {breakdown.festiveOfferName || 'Festive Savings Offer'} ({breakdown.festiveDiscountPercent}% OFF)
                    </span>
                    <span className="font-mono tabular-nums">
                      −{formatRupees(breakdown.festiveDiscountAmount)}
                    </span>
                  </div>
                )}
                {appliedCoupon && (
                  <div className="flex justify-between text-emerald-700 font-medium">
                    <span>
                      Coupon Discount ({appliedCoupon.code})
                      {breakdown.couponBlockedByOffer
                        ? ' · Not combinable with offer'
                        : appliedCoupon.minOrderAmount > 0 && breakdown.couponDiscount === 0
                          ? ` · Min ${formatRupees(appliedCoupon.minOrderAmount)}`
                          : ''}
                    </span>
                    <span className="font-mono tabular-nums">
                      {breakdown.couponDiscount > 0
                        ? `−${formatRupees(breakdown.couponDiscount)}`
                        : '₹0'}
                    </span>
                  </div>
                )}
                {breakdown.appliedCharges.map((charge) => (
                  <div key={charge.id} className="flex justify-between text-zinc-600 gap-2">
                    <span>
                      {charge.name}
                      {charge.type === 'percentage' ? ` (${charge.rate}%)` : ''}
                    </span>
                    {charge.isFree ? (
                      <span className="font-mono font-bold text-emerald-700">FREE (₹0)</span>
                    ) : (
                      <span className="font-mono tabular-nums text-zinc-900">
                        {formatRupees(charge.calculatedAmount)}
                      </span>
                    )}
                  </div>
                ))}
              </div>

              <div className="pt-4 border-t border-zinc-200 flex items-center justify-between">
                <span className="text-base font-bold text-zinc-900">Final Payable Amount</span>
                <span className="text-2xl font-bold font-mono tabular-nums text-zinc-900">
                  {formatRupees(breakdown.finalAmount)}
                </span>
              </div>

              <div className="p-3.5 bg-zinc-50 border border-zinc-200 rounded-lg flex items-start gap-2.5 text-xs text-zinc-700">
                <Clock className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p>
                    Estimated kitchen preparation time:{' '}
                    <strong>{prepEstimate.estimatedMinutes} minutes</strong> (delivery transit separate).{' '}
                    <span className="text-zinc-500">{prepEstimate.breakdownNote}</span>
                  </p>
                  {cart.some((c) => c.scheduledDeliveryDate) && (
                    <p className="text-amber-900 font-medium">
                      Pre-order cake delivery date(s):{' '}
                      {Array.from(
                        new Set(
                          cart
                            .map((c) => c.scheduledDeliveryDate)
                            .filter((d): d is string => Boolean(d))
                            .map((d) => formatDeliveryDateDisplay(d))
                        )
                      ).join(', ')}
                    </p>
                  )}
                </div>
              </div>

              {!serverConfig.razorpayConfigured && (
                <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <span>
                    Online payment gateway credentials are not active on this server yet. Please contact support or try again shortly.
                  </span>
                </div>
              )}

              {!settings.isAcceptingOrders && (
                <div className="p-3.5 bg-red-50 border border-red-300 rounded-lg text-xs text-red-900 font-semibold">
                  ZAIKORA KITCHENS is currently CLOSED. New orders and payments are disabled until we reopen.
                </div>
              )}

              {hasStockConflict && settings.isAcceptingOrders && (
                <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 space-y-1">
                  <p className="font-semibold">Cart requires update before payment:</p>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {stockConflicts.map((msg) => (
                      <li key={msg}>{msg}</li>
                    ))}
                  </ul>
                </div>
              )}

              {!deliveryEvaluation.eligible && settings.isAcceptingOrders && (
                <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 font-semibold">
                  {deliveryEvaluation.reason}
                </div>
              )}

              <FreshPrepNotice settings={settings} />

              {browserEnv.isInAppBrowser && (
                <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-950 space-y-2">
                  <p className="font-medium leading-relaxed">
                    Opened inside {browserEnv.browserLabel}. If payment popup does not load, open this checkout in Chrome or Safari.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {typeof window !== 'undefined' &&
                      browserEnv.isAndroid &&
                      buildChromeIntentUrl(window.location.href) && (
                        <a
                          href={buildChromeIntentUrl(window.location.href) || window.location.href}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#0A0A0B] text-white text-xs font-semibold"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Open in Chrome</span>
                        </a>
                      )}
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await copyCheckoutUrlToClipboard();
                        if (ok) {
                          setCopiedLink(true);
                          window.setTimeout(() => setCopiedLink(false), 3000);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-amber-300 bg-white text-amber-950 text-xs font-semibold"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>{copiedLink ? 'Link Copied!' : 'Copy Link for Browser'}</span>
                    </button>
                  </div>
                </div>
              )}

              {checkoutError && (
                <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-900 space-y-2.5">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span className="leading-relaxed font-medium">{checkoutError}</span>
                  </div>
                  {(gatewayFailureMeta?.canRetry || gatewayFailureMeta?.pendingOrderId) && (
                    <div className="flex flex-wrap gap-2">
                      {gatewayFailureMeta?.canRetry && (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={handleRetryPayment}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#0A0A0B] text-white text-xs font-semibold disabled:opacity-50"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Try Again</span>
                        </button>
                      )}
                      {gatewayFailureMeta?.pendingOrderId && (
                        <Link
                          to={`/track/${gatewayFailureMeta.pendingOrderId}`}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-red-300 bg-white text-red-900 text-xs font-semibold"
                        >
                          <span>Verify Payment Status</span>
                        </Link>
                      )}
                    </div>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={
                  submitting ||
                  hasStockConflict ||
                  !settings.isAcceptingOrders ||
                  !deliveryEvaluation.eligible
                }
                className="w-full py-3.5 px-5 bg-[#E88D14] text-black font-semibold text-sm rounded-lg hover:bg-[#f39c25] transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                <CreditCard className="w-4 h-4" />
                <span>
                  {submitting
                    ? 'Opening Razorpay Gateway...'
                    : !settings.isAcceptingOrders
                      ? 'Restaurant Closed — Ordering Disabled'
                      : hasStockConflict
                        ? 'Update Cart Stock to Pay'
                        : !deliveryEvaluation.eligible
                          ? 'Delivery Selection Unavailable'
                          : `Place Order & Pay ${formatRupees(breakdown.finalAmount)}`}
                </span>
              </button>

              <div className="flex items-center justify-center gap-2 text-xs text-zinc-500">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                <span>Secured by Razorpay Server-Side Signature Verification</span>
              </div>
              <p className="text-xs text-zinc-500 text-center">
                By placing your order, you agree to the{' '}
                <Link to="/terms" className="text-[#D97706] font-medium underline">
                  Terms &amp; Conditions
                </Link>{' '}
                and{' '}
                <Link to="/refund-policy" className="text-[#D97706] font-medium underline">
                  Refund &amp; Cancellation Policy
                </Link>
                .
              </p>
            </section>
          </div>
        </form>
      )}
      </div>
    </>
  );
}
