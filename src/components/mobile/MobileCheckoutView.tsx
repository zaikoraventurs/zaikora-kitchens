import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { signInAnonymously } from 'firebase/auth';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  Minus,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  ShieldCheck,
  Tag,
  Trash2,
  User,
} from 'lucide-react';
import { CookingPreferencesSection } from '../CookingPreferencesSection';
import { OrderStepsBar } from '../OrderStepsBar';
import {
  buildChromeIntentUrl,
  copyCheckoutUrlToClipboard,
  type BrowserEnvironmentInfo,
} from '../../lib/razorpay';
import { FestiveOfferProgressBar } from '../FestiveOfferProgressBar';
import { FreshPrepNotice } from '../FreshPrepNotice';
import { StockNoticeBanner } from '../StockNoticeBanner';
import { useApp } from '../../context/AppContext';
import { COLLECTION_NOTICE } from '../../data/catalog';
import {
  formatDeliveryModeLabel,
  OTHER_NEARBY_LOCATION_ID,
  type DeliverySelectionEvaluation,
} from '../../lib/deliveryLocations';
import { auth, db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  getInventoryStatusMeta,
  getRemainingAddableQuantity,
  normalizeInventoryFields,
} from '../../lib/inventory';
import {
  formatDeliveryDateDisplay,
  formatRupees,
  getISTDateString,
  sanitizeCouponCode,
  validatePreOrderDeliveryDate,
} from '../../lib/pricing';
import type { PriceBreakdown } from '../../lib/pricing';
import { calculateCartPrepTime, formatPrepTimeLabel } from '../../lib/prepTime';
import type {
  CommunityType,
  CouponRecord,
  CustomerAddress,
  DeliveryMode,
  FulfillmentType,
} from '../../types';

interface MobileCheckoutViewProps {
  fulfillmentType: FulfillmentType;
  setFulfillmentType: (val: FulfillmentType) => void;
  selectedAddressId: string;
  setSelectedAddressId: (id: string) => void;
  customerName: string;
  setCustomerName: (val: string) => void;
  customerPhone: string;
  setCustomerPhone: (val: string) => void;
  community: CommunityType;
  setCommunity: (val: CommunityType) => void;
  deliveryLocationId: string;
  onSelectDeliveryLocation: (locationId: string) => void;
  deliveryMode: DeliveryMode;
  setDeliveryMode: (mode: DeliveryMode) => void;
  deliveryEvaluation: DeliverySelectionEvaluation;
  apartmentName: string;
  setApartmentName: (val: string) => void;
  blockOrTower: string;
  setBlockOrTower: (val: string) => void;
  floorNumber: string;
  setFloorNumber: (val: string) => void;
  flatNumber: string;
  setFlatNumber: (val: string) => void;
  landmark: string;
  setLandmark: (val: string) => void;
  completeAddress: string;
  setCompleteAddress: (val: string) => void;
  deliveryInstructions: string;
  setDeliveryInstructions: (val: string) => void;
  spiceLevel: import('../../types').SpiceLevel;
  setSpiceLevel: (val: import('../../types').SpiceLevel) => void;
  cookingInstructions: string;
  setCookingInstructions: (val: string) => void;
  showSpiceLevels: boolean;
  saveAddressForFuture: boolean;
  setSaveAddressForFuture: (val: boolean) => void;
  couponInput: string;
  setCouponInput: (val: string) => void;
  couponMessage: { type: 'ok' | 'err'; text: string } | null;
  checkingCoupon: boolean;
  onApplyCoupon: () => void;
  onRemoveCoupon: () => void;
  appliedCoupon: CouponRecord | null;
  breakdown: PriceBreakdown;
  submitting: boolean;
  hasStockConflict: boolean;
  stockConflicts: string[];
  checkoutError: string;
  gatewayFailureMeta?: {
    isGatewayIssue: boolean;
    canRetry: boolean;
    pendingOrderId?: string;
    showBrowserFallback?: boolean;
  } | null;
  browserEnv?: BrowserEnvironmentInfo;
  onRetryPayment?: () => void;
  onSubmitOrder: (e: React.FormEvent) => void;
}

export function MobileCheckoutView({
  fulfillmentType,
  setFulfillmentType,
  selectedAddressId,
  setSelectedAddressId,
  customerName,
  setCustomerName,
  customerPhone,
  setCustomerPhone,
  community,
  setCommunity,
  deliveryLocationId,
  onSelectDeliveryLocation,
  deliveryMode,
  setDeliveryMode,
  deliveryEvaluation,
  apartmentName,
  setApartmentName,
  blockOrTower,
  setBlockOrTower,
  floorNumber,
  setFloorNumber,
  flatNumber,
  setFlatNumber,
  landmark,
  setLandmark,
  completeAddress,
  setCompleteAddress,
  deliveryInstructions,
  setDeliveryInstructions,
  spiceLevel,
  setSpiceLevel,
  cookingInstructions,
  setCookingInstructions,
  showSpiceLevels,
  saveAddressForFuture,
  setSaveAddressForFuture,
  couponInput,
  setCouponInput,
  couponMessage,
  checkingCoupon,
  onApplyCoupon,
  onRemoveCoupon,
  appliedCoupon,
  breakdown,
  submitting,
  hasStockConflict,
  stockConflicts,
  checkoutError,
  gatewayFailureMeta,
  browserEnv,
  onRetryPayment,
  onSubmitOrder,
}: MobileCheckoutViewProps) {
  const [copiedLink, setCopiedLink] = useState(false);
  const {
    user,
    verifiedPhone,
    isCustomerAuthenticated,
    addresses,
    saveCustomerAddress,
    updateCustomerAddress,
    cart,
    updateCartQuantity,
    updateCartDeliveryDate,
    removeFromCart,
    settings,
    checkoutCharges,
    automaticOffer,
    deliveryLocations,
    deliverySettings,
    foodMenu,
    cakeMenu,
    serverConfig,
    setDltPhoneSession,
    ensureCustomerProfile,
  } = useApp();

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

  const deliveryOnlyActiveCharges = checkoutCharges.filter(
    (c) => c.enabled && c.appliesOn === 'delivery_only'
  );
  const deliverySubtitle =
    deliveryEvaluation.isFreeDelivery || deliveryEvaluation.deliveryCharge === 0
      ? 'FREE delivery (₹0)'
      : Number.isFinite(deliveryEvaluation.deliveryCharge) && deliveryEvaluation.deliveryCharge > 0
        ? formatRupees(deliveryEvaluation.deliveryCharge)
        : deliveryOnlyActiveCharges.length === 0
          ? 'No extra delivery fee'
          : deliveryOnlyActiveCharges.every((c) => Number(c.amount) === 0)
            ? 'FREE delivery (₹0)'
            : deliveryOnlyActiveCharges
                .map((c) =>
                  c.type === 'percentage' ? `${c.amount}%` : formatRupees(c.amount)
                )
                .join(' + ');

  // Inline Step 1 Sign-In / Create Account state
  const [authMode, setAuthMode] = useState<'login' | 'register' | 'reset'>('login');
  const [loginName, setLoginName] = useState('');
  const [loginMobile, setLoginMobile] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPin, setLoginPin] = useState('');
  const [marketingConsent, setMarketingConsent] = useState(false);
  const [showPin, setShowPin] = useState(true);
  const [signingIn, setSigningIn] = useState(false);
  const [loginError, setLoginError] = useState('');

  // Edit Saved Address state
  const [editingAddr, setEditingAddr] = useState<CustomerAddress | null>(null);
  const [editLabel, setEditLabel] = useState('Home');
  const [editLocationId, setEditLocationId] = useState<string>('brigade_eldorado');
  const [editCommunity, setEditCommunity] = useState<CommunityType>('brigade_eldorado');
  const [editApartment, setEditApartment] = useState('');
  const [editTower, setEditTower] = useState('');
  const [editFloor, setEditFloor] = useState('');
  const [editFlat, setEditFlat] = useState('');
  const [editLandmark, setEditLandmark] = useState('');
  const [editCompleteAddress, setEditCompleteAddress] = useState('');
  const [editInstructions, setEditInstructions] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Add Saved Address immediately helper
  const [addingInlineAddr, setAddingInlineAddr] = useState(false);
  const [newLabel, setNewLabel] = useState('Home');

  const startEditAddress = (addr: CustomerAddress) => {
    setEditingAddr(addr);
    setEditLabel(addr.label || 'Home');
    setEditLocationId(
      addr.deliveryLocationId ||
        (addr.community === 'brigade_eldorado' ? 'brigade_eldorado' : OTHER_NEARBY_LOCATION_ID)
    );
    setEditCommunity(addr.community);
    setEditApartment(addr.apartmentName || '');
    setEditTower(addr.blockOrTower || '');
    setEditFloor(addr.floorNumber || '');
    setEditFlat(addr.flatNumber || '');
    setEditLandmark(addr.landmark || '');
    setEditCompleteAddress(addr.completeAddress || '');
    setEditInstructions(addr.deliveryInstructions || '');
  };

  const resolveLocMeta = (locId: string) => {
    if (locId === OTHER_NEARBY_LOCATION_ID) {
      return {
        name: deliverySettings.otherNearbyLabel,
        zoneType: 'outside_eldorado' as CommunityType,
      };
    }
    const found = deliveryLocations.find((l) => l.id === locId);
    return {
      name: found?.name || 'Serviceable Location',
      zoneType: found?.zoneType || ('outside_eldorado' as CommunityType),
    };
  };

  const handleSaveEditedAddress = async () => {
    if (!user || !editingAddr || !editApartment.trim()) return;
    setSavingEdit(true);
    const locMeta = resolveLocMeta(editLocationId);
    try {
      const res = await updateCustomerAddress(editingAddr.id, {
        label: editLabel.trim().slice(0, 40) || 'Home',
        recipientName: (customerName || 'Customer').slice(0, 100),
        phone: (customerPhone || verifiedPhone || '').slice(0, 20),
        community: locMeta.zoneType === 'brigade_eldorado' ? 'brigade_eldorado' : editCommunity,
        deliveryLocationId: editLocationId.slice(0, 128),
        deliveryLocationName: locMeta.name.slice(0, 120),
        apartmentName: editApartment.trim().slice(0, 120),
        blockOrTower: editTower.trim().slice(0, 60),
        ...(editFloor.trim() ? { floorNumber: editFloor.trim().slice(0, 30) } : {}),
        flatNumber: editFlat.trim().slice(0, 40),
        landmark: editLandmark.trim().slice(0, 120),
        ...(editCompleteAddress.trim()
          ? { completeAddress: editCompleteAddress.trim().slice(0, 240) }
          : {}),
        ...(editInstructions.trim()
          ? { deliveryInstructions: editInstructions.trim().slice(0, 240) }
          : {}),
        isDefault: Boolean(editingAddr.isDefault),
      });
      if (res.ok) {
        setSelectedAddressId(editingAddr.id);
        setEditingAddr(null);
      }
    } finally {
      setSavingEdit(false);
    }
  };

  const handleSaveNewAddressNow = async () => {
    if (!user || !apartmentName.trim()) return;
    setAddingInlineAddr(true);
    const locMeta = resolveLocMeta(deliveryLocationId);
    try {
      const res = await saveCustomerAddress({
        label: newLabel.trim().slice(0, 40) || 'Home',
        recipientName: (customerName || 'Customer').slice(0, 100),
        phone: (customerPhone || verifiedPhone || '').slice(0, 20),
        community: locMeta.zoneType === 'brigade_eldorado' ? 'brigade_eldorado' : community,
        deliveryLocationId: deliveryLocationId.slice(0, 128),
        deliveryLocationName: locMeta.name.slice(0, 120),
        apartmentName: apartmentName.trim().slice(0, 120),
        blockOrTower: blockOrTower.trim().slice(0, 60),
        ...(floorNumber.trim() ? { floorNumber: floorNumber.trim().slice(0, 30) } : {}),
        flatNumber: flatNumber.trim().slice(0, 40),
        landmark: landmark.trim().slice(0, 120),
        ...(completeAddress.trim()
          ? { completeAddress: completeAddress.trim().slice(0, 240) }
          : {}),
        ...(deliveryInstructions.trim()
          ? { deliveryInstructions: deliveryInstructions.trim().slice(0, 240) }
          : {}),
        ...(deliveryMode === 'doorstep' || deliveryMode === 'main_gate'
          ? { preferredDeliveryMode: deliveryMode }
          : {}),
        isDefault: addresses.length === 0,
      });
      if (res.ok && res.address?.id) {
        setSelectedAddressId(res.address.id);
      }
    } finally {
      setAddingInlineAddr(false);
    }
  };

  const handleInlineSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    const cleanedName = loginName.trim();
    const cleanedMobile = loginMobile.replace(/\D/g, '');
    const cleanedEmail = loginEmail.trim().toLowerCase();
    const cleanedPin = loginPin.replace(/\D/g, '');

    if ((authMode === 'register' || authMode === 'reset') && !cleanedName) {
      setLoginError(
        authMode === 'reset' ? 'Enter your registered full name.' : 'Please enter your full name.'
      );
      return;
    }
    if (!/^[6-9]\d{9}$/.test(cleanedMobile)) {
      setLoginError('Enter a valid 10-digit Indian mobile number starting with 6–9.');
      return;
    }
    if ((authMode === 'register' || authMode === 'reset') && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanedEmail)) {
      setLoginError(
        authMode === 'reset'
          ? 'Enter your registered email address.'
          : 'Please enter a valid email address.'
      );
      return;
    }
    if (!/^\d{4}$/.test(cleanedPin)) {
      setLoginError(
        authMode === 'reset'
          ? 'Enter a new 4-digit numeric account password.'
          : 'Enter a 4-digit numeric account password.'
      );
      return;
    }

    setSigningIn(true);
    try {
      const fbUser = auth.currentUser || (await signInAnonymously(auth)).user;
      const idToken = await fbUser.getIdToken();
      const endpoint = authMode === 'reset' ? '/api/auth/reset-pin' : '/api/auth/pin-login';
      const bodyPayload =
        authMode === 'reset'
          ? {
              name: cleanedName,
              mobile: `+91${cleanedMobile}`,
              email: cleanedEmail,
              newPin: cleanedPin,
            }
          : {
              mode: authMode,
              name: cleanedName,
              mobile: `+91${cleanedMobile}`,
              email: cleanedEmail,
              marketingConsent: authMode === 'register' ? marketingConsent : undefined,
              pin: cleanedPin,
            };
      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(bodyPayload),
      });
      const raw = await res.text();
      let data: {
        verified?: boolean;
        phone?: string;
        name?: string;
        email?: string;
        marketingConsent?: boolean;
        sessionToken?: string;
        error?: string;
      } = {};
      if (raw) {
        try {
          data = JSON.parse(raw);
        } catch {
          setLoginError(`Unexpected server response (HTTP ${res.status}).`);
          return;
        }
      }
      if (!res.ok || !data.verified || !data.phone || !data.sessionToken) {
        setLoginError(data.error || 'Unable to sign in. Check your mobile and password.');
        return;
      }
      const resolvedName = data.name || cleanedName || 'Customer';
      const resolvedEmail = data.email ?? cleanedEmail;
      setDltPhoneSession({
        phone: data.phone,
        name: resolvedName,
        email: resolvedEmail || undefined,
        marketingConsent: data.marketingConsent,
        sessionToken: data.sessionToken,
      });
      setCustomerName(resolvedName);
      setCustomerPhone(data.phone);
      try {
        await ensureCustomerProfile(
          fbUser,
          resolvedName,
          data.phone,
          resolvedEmail,
          data.marketingConsent
        );
      } catch {
        // Non-blocking profile sync
      }
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Unable to reach login server.');
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="md:hidden px-3.5 pt-4 pb-8 space-y-5">
      <div className="border-b border-zinc-200 pb-3">
        <h1 className="text-xl font-bold tracking-tight text-zinc-900">Checkout &amp; Payment</h1>
        <p className="text-xs text-zinc-500 mt-0.5">
          Complete your delivery details and pay securely via Razorpay
        </p>
      </div>

      <OrderStepsBar currentStep={3} />

      <StockNoticeBanner compact />

      {cart.length === 0 ? (
        <div className="bg-white border border-zinc-200 rounded-2xl p-8 text-center space-y-3">
          <h2 className="text-base font-bold text-zinc-900">Your cart is empty</h2>
          <Link
            to="/menu"
            className="inline-flex items-center justify-center min-h-[44px] px-5 bg-[#0A0A0B] text-white text-xs font-bold rounded-xl"
          >
            Return to Food Menu
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Step 1: Inline Customer Sign-In / Create Account OR Signed-In Customer Badge */}
          {!isCustomerAuthenticated ? (
            <section className="bg-white border border-zinc-200 rounded-xl p-4 space-y-3.5">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#D97706] shrink-0" />
                <h2 className="text-sm font-bold text-zinc-900">
                  1.{' '}
                  {authMode === 'reset'
                    ? 'Reset 4-Digit Password'
                    : authMode === 'register'
                      ? 'Create Account to Order'
                      : 'Sign In to Order'}
                </h2>
              </div>

              <div className="grid grid-cols-2 gap-1.5 bg-zinc-100 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('login');
                    setLoginError('');
                  }}
                  className={`min-h-[38px] rounded-lg text-xs font-bold transition-colors ${
                    authMode === 'login' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('register');
                    setLoginError('');
                  }}
                  className={`min-h-[38px] rounded-lg text-xs font-bold transition-colors ${
                    authMode === 'register' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600'
                  }`}
                >
                  Create Account
                </button>
              </div>

              {authMode === 'reset' && (
                <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-950">
                  Verify your registered Full Name, Mobile Number, and Email Address to set a new 4-digit password — or contact{' '}
                  <a href="tel:+918970007665" className="font-bold underline">
                    +91 8970007665
                  </a>
                  .
                </div>
              )}

              {loginError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span>{loginError}</span>
                </div>
              )}

              <form onSubmit={handleInlineSignIn} className="space-y-3">
                {(authMode === 'register' || authMode === 'reset') && (
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      {authMode === 'reset' ? 'Registered Full Name *' : 'Full Name *'}
                    </label>
                    <div className="flex items-center border border-zinc-300 rounded-lg overflow-hidden focus-within:border-[#E88D14]">
                      <span className="pl-3 text-zinc-400">
                        <User className="w-4 h-4" />
                      </span>
                      <input
                        type="text"
                        required
                        maxLength={100}
                        value={loginName}
                        onChange={(e) => setLoginName(e.target.value)}
                        placeholder="Enter your registered full name"
                        className="flex-1 min-h-[44px] px-3 py-2 text-base focus:outline-none"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Mobile Number (+91) *
                  </label>
                  <div className="flex items-center border border-zinc-300 rounded-lg overflow-hidden focus-within:border-[#E88D14]">
                    <span className="px-3 min-h-[44px] bg-zinc-100 text-zinc-700 font-mono text-sm border-r border-zinc-300 inline-flex items-center gap-1">
                      <Phone className="w-3.5 h-3.5 text-zinc-500" />
                      +91
                    </span>
                    <input
                      type="tel"
                      inputMode="numeric"
                      maxLength={10}
                      required
                      value={loginMobile}
                      onChange={(e) => setLoginMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                      placeholder="98XXXXXXXX"
                      className="flex-1 min-h-[44px] px-3 py-2 text-base font-mono tabular-nums focus:outline-none"
                    />
                  </div>
                </div>

                {(authMode === 'register' || authMode === 'reset') && (
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      {authMode === 'reset' ? 'Registered Email Address *' : 'Email Address *'}
                    </label>
                    <div className="flex items-center border border-zinc-300 rounded-lg overflow-hidden focus-within:border-[#E88D14]">
                      <span className="pl-3 text-zinc-400">
                        <Mail className="w-4 h-4" />
                      </span>
                      <input
                        type="email"
                        required
                        maxLength={160}
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="flex-1 min-h-[44px] px-3 py-2 text-base focus:outline-none"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-zinc-700">
                      {authMode === 'reset' ? 'New 4-Digit Password *' : '4-Digit Account Password *'}
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowPin((p) => !p)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#D97706]"
                    >
                      {showPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      <span>{showPin ? 'Hide' : 'Show'}</span>
                    </button>
                  </div>
                  <div className="flex items-center border border-zinc-300 rounded-lg overflow-hidden focus-within:border-[#E88D14]">
                    <span className="pl-3 text-zinc-400">
                      <KeyRound className="w-4 h-4" />
                    </span>
                    <input
                      type={showPin ? 'text' : 'password'}
                      inputMode="numeric"
                      maxLength={4}
                      required
                      value={loginPin}
                      onChange={(e) => setLoginPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder={authMode === 'reset' ? 'New 4-digit password' : '4-digit password'}
                      className="flex-1 min-h-[44px] px-3 py-2 text-base font-mono tracking-[0.3em] tabular-nums focus:outline-none"
                    />
                  </div>
                  {authMode === 'login' && (
                    <div className="mt-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setAuthMode('reset');
                          setLoginError('');
                        }}
                        className="text-[11px] font-bold text-[#D97706] underline"
                      >
                        Forgot 4-digit password?
                      </button>
                    </div>
                  )}
                </div>

                {authMode === 'register' && (
                  <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-zinc-50 border border-zinc-200 text-[11px] text-zinc-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={marketingConsent}
                      onChange={(e) => setMarketingConsent(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-[#E88D14] shrink-0"
                    />
                    <span>
                      Optional: I agree to receive promotional offers and menu updates via WhatsApp, phone calls, or email.
                    </span>
                  </label>
                )}

                <button
                  type="submit"
                  disabled={signingIn}
                  className="w-full min-h-[46px] bg-[#E88D14] text-black text-sm font-bold rounded-xl disabled:opacity-60"
                >
                  {signingIn
                    ? authMode === 'reset'
                      ? 'Resetting Password...'
                      : authMode === 'register'
                        ? 'Creating Account...'
                        : 'Signing In...'
                    : authMode === 'reset'
                      ? 'Reset Password & Continue Checkout'
                      : authMode === 'register'
                        ? 'Create Account & Continue'
                        : 'Sign In & Continue Checkout'}
                </button>

                {authMode === 'reset' && (
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('login');
                      setLoginError('');
                    }}
                    className="w-full py-1.5 text-xs font-semibold text-zinc-700 underline"
                  >
                    &larr; Back to Sign In
                  </button>
                )}

                <p className="text-[11px] text-zinc-500 text-center">
                  By continuing, you agree to our{' '}
                  <Link to="/terms" className="text-[#D97706] font-semibold underline">
                    Terms &amp; Conditions
                  </Link>{' '}
                  and{' '}
                  <Link to="/refund-policy" className="text-[#D97706] font-semibold underline">
                    Refund &amp; Cancellation Policy
                  </Link>
                  .
                </p>
              </form>
            </section>
          ) : (
            <form onSubmit={onSubmitOrder} className="space-y-4">
              {checkoutError && (
                <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-900 space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span className="leading-relaxed font-medium">{checkoutError}</span>
                  </div>
                  {(gatewayFailureMeta?.canRetry ||
                    gatewayFailureMeta?.pendingOrderId ||
                    gatewayFailureMeta?.showBrowserFallback) && (
                    <div className="flex flex-wrap gap-2 pt-0.5">
                      {gatewayFailureMeta?.canRetry && onRetryPayment && (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={onRetryPayment}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0A0A0B] text-white text-[11px] font-bold disabled:opacity-50"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Try Again</span>
                        </button>
                      )}
                      {gatewayFailureMeta?.pendingOrderId && (
                        <Link
                          to={`/track/${gatewayFailureMeta.pendingOrderId}`}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-300 bg-white text-red-900 text-[11px] font-bold"
                        >
                          <span>Verify Payment Status</span>
                        </Link>
                      )}
                      {gatewayFailureMeta?.showBrowserFallback && typeof window !== 'undefined' && (
                        <>
                          {browserEnv?.isAndroid && buildChromeIntentUrl(window.location.href) && (
                            <a
                              href={buildChromeIntentUrl(window.location.href) || window.location.href}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-zinc-300 bg-white text-zinc-900 text-[11px] font-bold"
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
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-zinc-300 bg-white text-zinc-900 text-[11px] font-bold"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            <span>{copiedLink ? 'Link Copied!' : 'Copy Checkout Link'}</span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Signed-In Customer Contact */}
              <section className="bg-white border border-zinc-200 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-zinc-900">1. Customer Details</h2>
                  <span className="text-[11px] font-semibold text-emerald-700">Signed In</span>
                </div>
                <div className="space-y-2.5">
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      Full Name *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={100}
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="Full Name"
                      className="w-full min-h-[44px] px-3 py-2 border border-zinc-300 rounded-lg text-base"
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
                      className="w-full min-h-[44px] px-3 py-2 border border-zinc-300 rounded-lg text-base font-mono tabular-nums"
                    />
                  </div>
                </div>
              </section>

              {/* Step 2 & 3: Delivery vs Collection + Saved Addresses (Select / Add / Edit) */}
              <section className="bg-white border border-zinc-200 rounded-xl p-4 space-y-3.5">
                <h2 className="text-sm font-bold text-zinc-900">2. Delivery or Collection</h2>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setFulfillmentType('delivery')}
                    className={`min-h-[64px] p-3 rounded-xl border text-left transition-colors ${
                      fulfillmentType === 'delivery'
                        ? 'bg-[#0A0A0B] text-white border-[#0A0A0B]'
                        : 'bg-zinc-50 text-zinc-800 border-zinc-200'
                    }`}
                  >
                    <p className="text-xs font-bold">Delivery</p>
                    <p
                      className={`text-[11px] mt-0.5 line-clamp-2 ${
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
                    className={`min-h-[64px] p-3 rounded-xl border text-left transition-colors ${
                      fulfillmentType === 'collection'
                        ? 'bg-[#0A0A0B] text-white border-[#0A0A0B]'
                        : 'bg-zinc-50 text-zinc-800 border-zinc-200'
                    } disabled:opacity-50 disabled:cursor-not-allowed`}
                  >
                    <p className="text-xs font-bold">Self-Collection</p>
                    <p
                      className={`text-[11px] mt-0.5 ${
                        fulfillmentType === 'collection' ? 'text-zinc-300' : 'text-zinc-500'
                      }`}
                    >
                      {deliverySettings.selfCollectionEnabled ? '₹0 delivery' : 'Unavailable'}
                    </p>
                  </button>
                </div>

                {fulfillmentType === 'collection' ? (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-950 font-medium">
                    {deliverySettings.selfCollectionNotice || COLLECTION_NOTICE}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {addresses.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-zinc-700">Saved Addresses</p>
                        {addresses.map((addr) => {
                          const addrLocLabel =
                            addr.deliveryLocationName ||
                            (addr.community === 'brigade_eldorado'
                              ? 'Brigade Eldorado'
                              : 'Nearby Location');
                          return (
                            <div
                              key={addr.id}
                              className={`rounded-xl border p-3 ${
                                selectedAddressId === addr.id
                                  ? 'border-[#E88D14] bg-amber-50/40'
                                  : 'border-zinc-200'
                              }`}
                            >
                              {editingAddr?.id === addr.id ? (
                                <div className="space-y-2.5">
                                  <p className="text-xs font-bold text-zinc-900">Edit Address</p>
                                  <input
                                    type="text"
                                    value={editLabel}
                                    onChange={(e) => setEditLabel(e.target.value)}
                                    placeholder="Label (e.g. Home)"
                                    className="w-full min-h-[40px] px-3 py-1.5 bg-white border border-zinc-300 rounded-lg text-base"
                                  />
                                  <select
                                    value={editLocationId}
                                    onChange={(e) => {
                                      const v = e.target.value;
                                      setEditLocationId(v);
                                      const found = deliveryLocations.find((l) => l.id === v);
                                      if (found) {
                                        setEditCommunity(found.zoneType);
                                        if (found.category === 'apartment_community') {
                                          setEditApartment(found.name);
                                        }
                                      } else {
                                        setEditCommunity('outside_eldorado');
                                      }
                                    }}
                                    className="w-full min-h-[40px] px-3 py-1.5 bg-white border border-zinc-300 rounded-lg text-base"
                                  >
                                    {deliveryLocations.map((loc) => (
                                      <option key={loc.id} value={loc.id}>
                                        {loc.name}
                                      </option>
                                    ))}
                                    <option value={OTHER_NEARBY_LOCATION_ID}>
                                      Other Nearby Location
                                    </option>
                                  </select>
                                  <input
                                    type="text"
                                    value={editApartment}
                                    onChange={(e) => setEditApartment(e.target.value)}
                                    placeholder="Apartment / Society Name *"
                                    className="w-full min-h-[40px] px-3 py-1.5 bg-white border border-zinc-300 rounded-lg text-base"
                                  />
                                  <div className="grid grid-cols-3 gap-2">
                                    <input
                                      type="text"
                                      value={editTower}
                                      onChange={(e) => setEditTower(e.target.value)}
                                      placeholder="Tower"
                                      className="w-full min-h-[40px] px-2.5 py-1.5 bg-white border border-zinc-300 rounded-lg text-base"
                                    />
                                    <input
                                      type="text"
                                      value={editFloor}
                                      onChange={(e) => setEditFloor(e.target.value)}
                                      placeholder="Floor"
                                      className="w-full min-h-[40px] px-2.5 py-1.5 bg-white border border-zinc-300 rounded-lg text-base"
                                    />
                                    <input
                                      type="text"
                                      value={editFlat}
                                      onChange={(e) => setEditFlat(e.target.value)}
                                      placeholder="Flat No."
                                      className="w-full min-h-[40px] px-2.5 py-1.5 bg-white border border-zinc-300 rounded-lg text-base"
                                    />
                                  </div>
                                  <input
                                    type="text"
                                    value={editLandmark}
                                    onChange={(e) => setEditLandmark(e.target.value)}
                                    placeholder="Landmark"
                                    className="w-full min-h-[40px] px-3 py-1.5 bg-white border border-zinc-300 rounded-lg text-base"
                                  />
                                  <input
                                    type="text"
                                    value={editCompleteAddress}
                                    onChange={(e) => setEditCompleteAddress(e.target.value)}
                                    placeholder="Complete Address"
                                    className="w-full min-h-[40px] px-3 py-1.5 bg-white border border-zinc-300 rounded-lg text-base"
                                  />
                                  <input
                                    type="text"
                                    value={editInstructions}
                                    onChange={(e) => setEditInstructions(e.target.value)}
                                    placeholder="Delivery Instructions"
                                    className="w-full min-h-[40px] px-3 py-1.5 bg-white border border-zinc-300 rounded-lg text-base"
                                  />
                                  <div className="flex gap-2">
                                    <button
                                      type="button"
                                      disabled={savingEdit}
                                      onClick={handleSaveEditedAddress}
                                      className="min-h-[38px] px-3.5 bg-[#E88D14] text-black text-xs font-bold rounded-lg"
                                    >
                                      {savingEdit ? 'Saving...' : 'Save Changes'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingAddr(null)}
                                      className="min-h-[38px] px-3 text-xs text-zinc-600"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <div className="flex items-start justify-between gap-2">
                                  <label className="flex items-start gap-2.5 flex-1 cursor-pointer">
                                    <input
                                      type="radio"
                                      name="mobileSavedAddress"
                                      checked={selectedAddressId === addr.id}
                                      onChange={() => setSelectedAddressId(addr.id)}
                                      className="mt-1 shrink-0"
                                    />
                                    <div className="text-xs space-y-0.5">
                                      <p className="font-bold text-zinc-900">
                                        {addr.label} · {addrLocLabel}
                                        {addr.preferredDeliveryMode
                                          ? ` (${formatDeliveryModeLabel(addr.preferredDeliveryMode)})`
                                          : ''}
                                      </p>
                                      <p className="text-zinc-600">
                                        {addr.apartmentName}
                                        {addr.blockOrTower ? `, ${addr.blockOrTower}` : ''}
                                        {addr.floorNumber ? `, Floor ${addr.floorNumber}` : ''}
                                        {addr.flatNumber ? `, Flat ${addr.flatNumber}` : ''}
                                        {addr.landmark ? ` (${addr.landmark})` : ''}
                                      </p>
                                      {addr.completeAddress && (
                                        <p className="text-[11px] text-zinc-500">
                                          {addr.completeAddress}
                                        </p>
                                      )}
                                    </div>
                                  </label>
                                  <button
                                    type="button"
                                    onClick={() => startEditAddress(addr)}
                                    aria-label={`Edit address ${addr.label}`}
                                    className="min-w-[36px] min-h-[36px] flex items-center justify-center text-zinc-500 active:text-zinc-900 shrink-0"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}

                        <label
                          className={`flex items-center gap-2.5 p-3 rounded-xl border cursor-pointer ${
                            selectedAddressId === 'new'
                              ? 'border-[#E88D14] bg-amber-50/40'
                              : 'border-zinc-200'
                          }`}
                        >
                          <input
                            type="radio"
                            name="mobileSavedAddress"
                            checked={selectedAddressId === 'new'}
                            onChange={() => setSelectedAddressId('new')}
                          />
                          <span className="text-xs font-semibold text-zinc-900">
                            + Add / Enter a new delivery address
                          </span>
                        </label>
                      </div>
                    )}

                    {(addresses.length === 0 || selectedAddressId === 'new') && (
                      <div className="space-y-3 pt-1">
                        <div>
                          <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                            Select Serviceable Location *
                          </label>
                          <div className="space-y-2">
                            {deliveryLocations.map((loc) => {
                              const selected = deliveryLocationId === loc.id;
                              const unavailable = !loc.enabled || loc.temporarilySuspended;
                              return (
                                <button
                                  key={loc.id}
                                  type="button"
                                  onClick={() => onSelectDeliveryLocation(loc.id)}
                                  className={`w-full p-2.5 rounded-xl border text-left transition-colors ${
                                    selected
                                      ? 'border-[#0A0A0B] bg-zinc-900 text-white'
                                      : unavailable
                                        ? 'border-zinc-200 bg-zinc-100 text-zinc-500'
                                        : 'border-zinc-300 bg-white text-zinc-800'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-bold">{loc.name}</span>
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
                                  <p
                                    className={`text-[10px] mt-0.5 ${
                                      selected ? 'text-zinc-300' : 'text-zinc-500'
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
                            <button
                              type="button"
                              onClick={() => onSelectDeliveryLocation(OTHER_NEARBY_LOCATION_ID)}
                              className={`w-full p-2.5 rounded-xl border text-left transition-colors ${
                                deliveryLocationId === OTHER_NEARBY_LOCATION_ID
                                  ? 'border-[#0A0A0B] bg-zinc-900 text-white'
                                  : !deliverySettings.otherNearbyEnabled ||
                                      deliverySettings.otherNearbySuspended
                                    ? 'border-zinc-200 bg-zinc-100 text-zinc-500'
                                    : 'border-zinc-300 bg-white text-zinc-800'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold">Other Nearby Location</span>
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
                                className={`text-[10px] mt-0.5 ${
                                  deliveryLocationId === OTHER_NEARBY_LOCATION_ID
                                    ? 'text-zinc-300'
                                    : 'text-zinc-500'
                                }`}
                              >
                                {deliverySettings.otherNearbyLabel} ·{' '}
                                {deliverySettings.otherNearbyEstimatedTime}
                              </p>
                            </button>
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-zinc-700 mb-1">
                            Apartment / Society Name *
                          </label>
                          <input
                            type="text"
                            required
                            maxLength={120}
                            value={apartmentName}
                            onChange={(e) => setApartmentName(e.target.value)}
                            placeholder="e.g. Brigade Eldorado / Prestige Finsbury Park"
                            className="w-full min-h-[44px] px-3 py-2 border border-zinc-300 rounded-lg text-base"
                          />
                        </div>

                        <div className="grid grid-cols-3 gap-2">
                          <div>
                            <label className="block text-xs font-semibold text-zinc-700 mb-1">
                              Tower / Block
                            </label>
                            <input
                              type="text"
                              maxLength={60}
                              value={blockOrTower}
                              onChange={(e) => setBlockOrTower(e.target.value)}
                              placeholder="Feldspar"
                              className="w-full min-h-[44px] px-2.5 py-2 border border-zinc-300 rounded-lg text-base"
                            />
                            {deliveryEvaluation.isFreeDelivery &&
                              settings.feldsparFreeDeliveryEnabled !== false &&
                              blockOrTower.toLowerCase().includes('feldspar') && (
                                <p className="mt-1 text-[10px] font-semibold text-emerald-700">
                                  FREE delivery!
                                </p>
                              )}
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-zinc-700 mb-1">
                              Floor
                            </label>
                            <input
                              type="text"
                              maxLength={30}
                              value={floorNumber}
                              onChange={(e) => setFloorNumber(e.target.value)}
                              placeholder="4th"
                              className="w-full min-h-[44px] px-2.5 py-2 border border-zinc-300 rounded-lg text-base"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-zinc-700 mb-1">
                              Flat No.
                            </label>
                            <input
                              type="text"
                              maxLength={40}
                              value={flatNumber}
                              onChange={(e) => setFlatNumber(e.target.value)}
                              placeholder="402"
                              className="w-full min-h-[44px] px-2.5 py-2 border border-zinc-300 rounded-lg text-base"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-zinc-700 mb-1">
                            Nearby Landmark
                          </label>
                          <input
                            type="text"
                            maxLength={120}
                            value={landmark}
                            onChange={(e) => setLandmark(e.target.value)}
                            placeholder="Optional nearby landmark"
                            className="w-full min-h-[44px] px-3 py-2 border border-zinc-300 rounded-lg text-base"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-zinc-700 mb-1">
                            Complete Delivery Address
                          </label>
                          <input
                            type="text"
                            maxLength={240}
                            value={completeAddress}
                            onChange={(e) => setCompleteAddress(e.target.value)}
                            placeholder="Community / street details in Bagalur"
                            className="w-full min-h-[44px] px-3 py-2 border border-zinc-300 rounded-lg text-base"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-zinc-700 mb-1">
                            Additional Delivery Instructions
                          </label>
                          <input
                            type="text"
                            maxLength={240}
                            value={deliveryInstructions}
                            onChange={(e) => setDeliveryInstructions(e.target.value)}
                            placeholder="Optional call / gate instructions"
                            className="w-full min-h-[44px] px-3 py-2 border border-zinc-300 rounded-lg text-base"
                          />
                        </div>

                        <div className="space-y-2 pt-1">
                          <div className="flex items-center justify-between gap-2">
                            <label className="flex items-center gap-2 text-xs font-medium text-zinc-800">
                              <input
                                type="checkbox"
                                checked={saveAddressForFuture}
                                onChange={(e) => setSaveAddressForFuture(e.target.checked)}
                                className="h-4 w-4 accent-[#E88D14]"
                              />
                              <span>Save this address for future orders</span>
                            </label>
                            {addresses.length > 0 && apartmentName.trim() && (
                              <button
                                type="button"
                                disabled={addingInlineAddr}
                                onClick={() => {
                                  setNewLabel(newLabel || 'Home');
                                  handleSaveNewAddressNow();
                                }}
                                className="text-xs font-semibold text-[#D97706] underline shrink-0"
                              >
                                {addingInlineAddr ? 'Saving...' : 'Save'}
                              </button>
                            )}
                          </div>
                          {saveAddressForFuture && (
                            <div className="flex flex-wrap items-center gap-1.5 pl-6">
                              {(['Home', 'Work', 'Other'] as const).map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => setNewLabel(preset)}
                                  className={`zk-addr-chip min-h-[30px] px-2.5 rounded-full text-[11px] font-semibold border ${
                                    newLabel === preset
                                      ? 'bg-[#171210] text-white border-[#171210]'
                                      : 'bg-white text-zinc-700 border-zinc-300'
                                  }`}
                                >
                                  {preset}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {(deliveryEvaluation.allowDoorstep || deliveryEvaluation.allowMainGate) && (
                      <div className="p-3 bg-zinc-50 border border-zinc-200 rounded-xl space-y-2">
                        <p className="text-[11px] font-bold text-zinc-800">
                          Delivery Handoff ({deliveryEvaluation.locationName})
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={!deliveryEvaluation.allowDoorstep}
                            onClick={() => setDeliveryMode('doorstep')}
                            className={`min-h-[40px] px-2.5 py-2 rounded-lg border text-[11px] font-semibold ${
                              deliveryMode === 'doorstep' && deliveryEvaluation.allowDoorstep
                                ? 'border-[#0A0A0B] bg-zinc-900 text-white'
                                : 'border-zinc-300 bg-white text-zinc-700'
                            } disabled:opacity-45 disabled:cursor-not-allowed`}
                          >
                            Doorstep Delivery
                          </button>
                          <button
                            type="button"
                            disabled={!deliveryEvaluation.allowMainGate}
                            onClick={() => setDeliveryMode('main_gate')}
                            className={`min-h-[40px] px-2.5 py-2 rounded-lg border text-[11px] font-semibold ${
                              deliveryMode === 'main_gate' && deliveryEvaluation.allowMainGate
                                ? 'border-[#0A0A0B] bg-zinc-900 text-white'
                                : 'border-zinc-300 bg-white text-zinc-700'
                            } disabled:opacity-45 disabled:cursor-not-allowed`}
                          >
                            Main Gate Delivery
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
                  <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span>{deliveryEvaluation.reason}</span>
                  </div>
                )}
              </section>

              {/* Step 3: Compact Items Review */}
              <section className="bg-white border border-zinc-200 rounded-xl p-4 space-y-2.5">
                <h2 className="text-sm font-bold text-zinc-900">
                  3. Items Review ({breakdown.totalItemsCount})
                </h2>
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
                      <div key={item.cartKey} className="py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="text-xs font-bold text-zinc-900 truncate">{item.name}</p>
                            {(item.isPreOrderOnly ||
                              (isCake && liveItem && 'isPreOrderOnly' in liveItem && liveItem.isPreOrderOnly)) && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[9px] font-bold uppercase">
                                Pre-Order
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-zinc-500 truncate">
                            {item.selectedWeightLabel || item.quantityLabel}
                            {item.selectedFlavour ? ` · ${item.selectedFlavour}` : ''} ·{' '}
                            {formatRupees(item.originalPrice)}
                          </p>
                          {(() => {
                            const resolvedPrep = liveItem?.prepTimeMinutes ?? item.prepTimeMinutes;
                            return resolvedPrep ? (
                              <p className="text-[10px] font-medium text-amber-800 mt-0.5">
                                Prep time: {formatPrepTimeLabel(resolvedPrep)}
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
                              <div className="mt-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-[10px] font-semibold text-zinc-700">
                                    Delivery:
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
                                    className={`px-2 py-0.5 border rounded text-[11px] font-mono bg-white ${
                                      dateCheck.valid
                                        ? 'border-zinc-300 text-zinc-900'
                                        : 'border-red-400 text-red-700'
                                    }`}
                                  />
                                  {dateCheck.valid && item.scheduledDeliveryDate && (
                                    <span className="text-[10px] text-emerald-800 font-medium">
                                      {formatDeliveryDateDisplay(item.scheduledDeliveryDate)}
                                    </span>
                                  )}
                                </div>
                                {!dateCheck.valid && (
                                  <p className="text-[10px] font-semibold text-red-600">
                                    {dateCheck.reason}
                                  </p>
                                )}
                              </div>
                            );
                          })()}
                          {overStock ? (
                            <p className="text-[10px] font-semibold text-red-700 mt-0.5">
                              {stockMeta && !stockMeta.orderable
                                ? stockMeta.code === 'SOLD_OUT'
                                  ? 'SOLD OUT — Remove item'
                                  : 'Unavailable — Remove item'
                                : `Only ${stockNorm?.stockQuantity ?? 0} ${(stockNorm?.stockUnit || 'units').toLowerCase()} left`}
                            </p>
                          ) : stockMeta?.code === 'LOW_STOCK' && stockMeta.customerWarning ? (
                            <p className="text-[10px] font-semibold text-amber-700 mt-0.5">
                              {stockMeta.customerWarning}
                            </p>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <div className="inline-flex items-center border border-zinc-300 rounded-lg">
                            <button
                              type="button"
                              disabled={!settings.isAcceptingOrders}
                              onClick={() => updateCartQuantity(item.cartKey, item.quantity - 1)}
                              className="min-w-[30px] min-h-[30px] flex items-center justify-center text-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="px-2 text-xs font-mono tabular-nums font-bold">
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              disabled={!settings.isAcceptingOrders || plusDisabled}
                              onClick={() => updateCartQuantity(item.cartKey, item.quantity + 1)}
                              className="min-w-[30px] min-h-[30px] flex items-center justify-center text-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                          <span className="text-xs font-mono tabular-nums font-bold min-w-[48px] text-right">
                            {formatRupees(item.originalPrice * item.quantity)}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeFromCart(item.cartKey)}
                            className="p-1 text-zinc-400 active:text-red-600"
                            aria-label={`Remove ${item.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Step 4: Coupon Code */}
              <section className="bg-white border border-zinc-200 rounded-xl p-4 space-y-2.5">
                <div className="flex items-center gap-2">
                  <Tag className="w-4 h-4 text-[#D97706]" />
                  <h2 className="text-sm font-bold text-zinc-900">4. Apply Coupon Code</h2>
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
                        if (settings.isAcceptingOrders) onApplyCoupon();
                      }
                    }}
                    placeholder="Enter coupon code"
                    className="flex-1 min-h-[44px] px-3 py-2 border border-zinc-300 rounded-lg text-base font-mono uppercase disabled:bg-zinc-100 disabled:opacity-60"
                  />
                  <button
                    type="button"
                    disabled={!settings.isAcceptingOrders || checkingCoupon}
                    onClick={onApplyCoupon}
                    className="min-h-[44px] px-4 bg-[#0A0A0B] text-white text-xs font-bold rounded-lg whitespace-nowrap disabled:opacity-50"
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
                    <span className="font-mono font-semibold truncate">
                      Active: {appliedCoupon.code}
                    </span>
                    <button
                      type="button"
                      onClick={onRemoveCoupon}
                      className="underline font-semibold shrink-0"
                    >
                      Remove
                    </button>
                  </div>
                )}
              </section>

              <FestiveOfferProgressBar
                effectiveSubtotal={breakdown.effectiveSubtotal}
                offer={automaticOffer}
                compact
              />

              {/* Step 5 & 6: Order Summary & Razorpay Pay Button */}
              <section className="bg-white border border-zinc-200 rounded-xl p-4 space-y-4">
                <h2 className="text-sm font-bold text-zinc-900 border-b border-zinc-100 pb-2">
                  5. Order Summary &amp; Payment
                </h2>

                <div className="space-y-2 text-xs">
                  <div className="flex justify-between text-zinc-900 font-semibold">
                    <span>Item Subtotal</span>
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
                        Coupon ({appliedCoupon.code})
                        {breakdown.couponBlockedByOffer ? ' · Not combinable' : ''}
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

                <div className="pt-3 border-t border-zinc-200 flex items-center justify-between">
                  <span className="text-sm font-bold text-zinc-900">Final Payable Amount</span>
                  <span className="text-xl font-bold font-mono tabular-nums text-zinc-900">
                    {formatRupees(breakdown.finalAmount)}
                  </span>
                </div>

                {breakdown.festiveDiscountAmount + breakdown.couponDiscount > 0 && (
                  <div className="flex items-center justify-between rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs font-bold text-emerald-800">
                    <span>Total Savings</span>
                    <span className="font-mono tabular-nums">
                      {formatRupees(breakdown.festiveDiscountAmount + breakdown.couponDiscount)}
                    </span>
                  </div>
                )}

                <div className="p-3 bg-zinc-50 border border-zinc-200 rounded-lg flex items-start gap-2 text-[11px] text-zinc-700">
                  <Clock className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p>
                      Estimated preparation time:{' '}
                      <strong>{prepEstimate.estimatedMinutes} minutes</strong> (delivery transit separate).{' '}
                      <span className="text-zinc-500">{prepEstimate.breakdownNote}</span>
                    </p>
                    {cart.some((c) => c.scheduledDeliveryDate) && (
                      <p className="text-amber-900 font-medium">
                        Pre-order delivery:{' '}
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
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-900 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <span>
                      Online payment gateway credentials are not active on this server yet. Please contact support or try again shortly.
                    </span>
                  </div>
                )}

                {!settings.isAcceptingOrders && (
                  <div className="p-3 bg-red-50 border border-red-300 rounded-lg text-[11px] text-red-900 font-semibold">
                    ZAIKORA KITCHENS is currently CLOSED. New orders and payments are disabled until we reopen.
                  </div>
                )}

                {hasStockConflict && settings.isAcceptingOrders && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-[11px] text-red-800 space-y-1">
                    <p className="font-bold">Cart requires update before payment:</p>
                    <ul className="list-disc pl-4 space-y-0.5">
                      {stockConflicts.map((msg) => (
                        <li key={msg}>{msg}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {!deliveryEvaluation.eligible && settings.isAcceptingOrders && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-[11px] text-red-800 font-semibold">
                    {deliveryEvaluation.reason}
                  </div>
                )}

                <FreshPrepNotice settings={settings} compact />

                {browserEnv?.isInAppBrowser && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-950 space-y-2">
                    <p className="font-medium leading-relaxed">
                      Opened inside {browserEnv.browserLabel}. If payment popup does not load, open this checkout in Chrome or Safari.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {typeof window !== 'undefined' &&
                        browserEnv.isAndroid &&
                        buildChromeIntentUrl(window.location.href) && (
                          <a
                            href={buildChromeIntentUrl(window.location.href) || window.location.href}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0A0A0B] text-white text-[11px] font-semibold"
                          >
                            <ExternalLink className="w-3 h-3" />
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
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-amber-300 bg-white text-amber-950 text-[11px] font-semibold"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{copiedLink ? 'Link Copied!' : 'Copy Link for Browser'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {checkoutError && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-900 space-y-2">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                      <span className="leading-relaxed font-medium">{checkoutError}</span>
                    </div>
                    {(gatewayFailureMeta?.canRetry || gatewayFailureMeta?.pendingOrderId) && (
                      <div className="flex flex-wrap gap-2">
                        {gatewayFailureMeta?.canRetry && onRetryPayment && (
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={onRetryPayment}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0A0A0B] text-white text-[11px] font-bold disabled:opacity-50"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>Try Again</span>
                          </button>
                        )}
                        {gatewayFailureMeta?.pendingOrderId && (
                          <Link
                            to={`/track/${gatewayFailureMeta.pendingOrderId}`}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-300 bg-white text-red-900 text-[11px] font-bold"
                          >
                            <span>Verify Payment Status</span>
                          </Link>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <CookingPreferencesSection
                  spiceLevel={spiceLevel}
                  onSpiceLevelChange={setSpiceLevel}
                  cookingInstructions={cookingInstructions}
                  onCookingInstructionsChange={setCookingInstructions}
                  showSpiceLevels={showSpiceLevels}
                  disabled={submitting || !settings.isAcceptingOrders}
                  compact
                />

                <button
                  type="submit"
                  disabled={
                    submitting ||
                    hasStockConflict ||
                    !settings.isAcceptingOrders ||
                    !deliveryEvaluation.eligible
                  }
                  className="w-full min-h-[50px] py-3.5 px-4 bg-[#E88D14] text-black font-bold text-sm rounded-xl active:bg-[#f39c25] transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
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

                <div className="flex items-center justify-center gap-1.5 text-[11px] text-zinc-500">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Secured by Razorpay Signature Verification</span>
                </div>
                <p className="text-[11px] text-zinc-500 text-center">
                  Orders are subject to our{' '}
                  <Link to="/terms" className="text-[#D97706] font-semibold underline">
                    Terms &amp; Conditions
                  </Link>{' '}
                  and{' '}
                  <Link to="/refund-policy" className="text-[#D97706] font-semibold underline">
                    Refund &amp; Cancellation Policy
                  </Link>
                  .
                </p>
              </section>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
