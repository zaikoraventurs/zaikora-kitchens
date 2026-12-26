import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { signInAnonymously } from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  Bell,
  BellRing,
  Boxes,
  Cake,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  Download,
  Eye,
  EyeOff,
  Flame,
  Gift,
  Image as ImageIcon,
  KeyRound,
  Landmark,
  Lock,
  LogOut,
  Megaphone,
  Pencil,
  Plus,
  Power,
  Receipt,
  RefreshCw,
  RotateCcw,
  Settings,
  Shield,
  Tag,
  Trash2,
  Truck,
  Upload,
  Users,
  UtensilsCrossed,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { BrandLogo, FoodImage } from '../components/BrandLogo';
import { VegBadge } from '../components/VegBadge';
import { AdminWakeLockControl } from '../components/admin/AdminWakeLockControl';
import { AdvertisementManagementTab } from '../components/admin/AdvertisementManagementTab';
import { AutomaticOffersManager } from '../components/admin/AutomaticOffersManager';
import { CheckoutChargesManager } from '../components/admin/CheckoutChargesManager';
import { DeliveryManagementTab } from '../components/admin/DeliveryManagementTab';
import { InventoryManagerTab } from '../components/admin/InventoryManagerTab';
import { MediaManagerTab } from '../components/admin/MediaManagerTab';
import { BusinessAccountsModule } from '../components/admin/accounting/BusinessAccountsModule';
import { useApp } from '../context/AppContext';
import { formatDeliveryModeLabel } from '../lib/deliveryLocations';
import {
  BRAND_NAME,
  BRAND_TAGLINE,
  COLLECTION_READY_MESSAGE,
  DEFAULT_CHECKOUT_NOTICE_BODY,
  DEFAULT_CHECKOUT_NOTICE_HEADING,
  DELIVERY_TRANSIT_MESSAGE,
  FOOD_CATEGORIES,
  INITIAL_CAKE_MENU,
  INITIAL_FOOD_MENU,
  LEGACY_ORDER_STATUS_SEQUENCE,
  getProductCategories,
  isOrderCompletedOrClosed,
  isOrderPendingAdminApproval,
} from '../data/catalog';
import { useAdminScreenWakeLock } from '../hooks/useAdminScreenWakeLock';
import { useNewOrderAlert } from '../hooks/useNewOrderAlert';
import { buildUnexpectedApiResponseError, parseApiResponse } from '../lib/api';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { getInventoryStatusMeta, stripUndefinedFields } from '../lib/inventory';
import { uploadMediaToFirebaseStorage } from '../lib/mediaStorage';
import { suspendAlertAudio } from '../lib/orderAlertAudio';
import {
  PREP_TIME_PRESETS,
  formatPrepTimeLabel,
  validatePrepTimeMinutes,
} from '../lib/prepTime';
import {
  formatDateTime,
  formatDeliveryDateDisplay,
  formatRupees,
  sanitizeCouponCode,
  toDateSafe,
} from '../lib/pricing';
import type {
  AdminUserRecord,
  CakeType,
  CakeWeightOption,
  CakeMenuItem,
  CouponRecord,
  CustomerAddress,
  CustomerHistoryArchiveRecord,
  CustomerProfile,
  FoodMenuItem,
  MediaCategory,
  OrderItemRecord,
  OrderRecord,
  OrderStatus,
  PaymentRecord,
  PhoneAccountRecord,
} from '../types';

type AdminTab =
  | 'overview'
  | 'orders'
  | 'inventory'
  | 'food'
  | 'cakes'
  | 'media'
  | 'advertisements'
  | 'offers'
  | 'coupons'
  | 'charges'
  | 'delivery'
  | 'customers'
  | 'reports'
  | 'accounts';

function toLocalDateInputValue(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function AdminDashboardPage() {
  const {
    user,
    setAdminSessionToken,
    lockAdminSession,
    isAdmin,
    adminRole,
    isOperationalAdmin,
    adminRecord,
    foodMenu,
    foodMenuSynced,
    cakeMenu,
    cakeMenuSynced,
    mediaLibrary,
    settings,
    checkoutCharges,
    checkoutChargesSynced,
    deliveryLocations,
    rawFirestoreDeliveryLocations,
    deliveryLocationsSeeded,
    deliverySettings,
    automaticOffer,
    serverConfig,
    getApiAuthHeaders,
    getAdminApiAuthHeaders,
  } = useApp();

  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [allPayments, setAllPayments] = useState<PaymentRecord[]>([]);
  const [allCoupons, setAllCoupons] = useState<CouponRecord[]>([]);
  const [allCustomers, setAllCustomers] = useState<CustomerProfile[]>([]);
  const [allPhoneAccounts, setAllPhoneAccounts] = useState<PhoneAccountRecord[]>([]);
  const [allOrderArchives, setAllOrderArchives] = useState<CustomerHistoryArchiveRecord[]>([]);
  const [allAdmins, setAllAdmins] = useState<AdminUserRecord[]>([]);

  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [ordersViewMode, setOrdersViewMode] = useState<'active' | 'deleted'>('active');
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [softDeleteModalTarget, setSoftDeleteModalTarget] = useState<OrderRecord[] | null>(null);
  const [softDeleteError, setSoftDeleteError] = useState<string>('');
  const [locallyArchivedDocIds, setLocallyArchivedDocIds] = useState<Record<string, boolean>>({});
  const [permanentDeleteTarget, setPermanentDeleteTarget] = useState<OrderRecord | null>(null);
  const [orderDeleteBusy, setOrderDeleteBusy] = useState(false);
  const [restoringOrderId, setRestoringOrderId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState('');
  const [copiedCouponCode, setCopiedCouponCode] = useState('');
  const [authMode, setAuthMode] = useState<'owner' | 'team'>('owner');
  const [teamEmail, setTeamEmail] = useState('');
  const [teamPassword, setTeamPassword] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [showAdminPassword, setShowAdminPassword] = useState(false);
  const [unlockingAdmin, setUnlockingAdmin] = useState(false);
  const [adminAuthError, setAdminAuthError] = useState('');
  const [adminCybercrimeWarning, setAdminCybercrimeWarning] = useState('');
  const [unreadSecurityAlerts, setUnreadSecurityAlerts] = useState(0);
  const [couponError, setCouponError] = useState('');

  const [rejectTargetOrderId, setRejectTargetOrderId] = useState<string | null>(null);
  const [rejectReasonInput, setRejectReasonInput] = useState('');
  const [orderItemsCache, setOrderItemsCache] = useState<Record<string, OrderItemRecord[]>>({});
  const [togglingRestaurantStatus, setTogglingRestaurantStatus] = useState(false);
  const [updatingStatusOrderIds, setUpdatingStatusOrderIds] = useState<Record<string, string | null>>({});
  const [orderStatusError, setOrderStatusError] = useState<{ orderId: string; message: string } | null>(null);

  const userUid = user?.uid ?? null;
  const getAdminApiAuthHeadersRef = useRef(getAdminApiAuthHeaders);
  getAdminApiAuthHeadersRef.current = getAdminApiAuthHeaders;

  const requestedOrderItemsRef = useRef<Set<string>>(new Set());
  const timersRef = useRef<Set<number>>(new Set());

  const scheduleTimeout = (fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timersRef.current.delete(id);
      fn();
    }, ms);
    timersRef.current.add(id);
    return id;
  };

  useEffect(() => {
    const activeTimers = timersRef.current;
    return () => {
      for (const id of activeTimers) {
        window.clearTimeout(id);
      }
      activeTimers.clear();
    };
  }, []);

  const wakeLock = useAdminScreenWakeLock(isAdmin);

  const handleAdminLogout = async () => {
    await wakeLock.releaseWakeLock('');
    await suspendAlertAudio();
    await lockAdminSession();
  };

  const {
    allOrders,
    unacceptedOrders,
    unacknowledgedOrders,
    acknowledgedOrderIds,
    unacceptedOrderItems,
    acceptingOrderIds,
    rejectingOrderIds,
    syncingRefundIds,
    reconcilingOrderIds,
    orderActionError,
    clearOrderActionError,
    soundState,
    notifPermission,
    connectionState,
    missedOrdersFoundCount,
    enableSound: handleEnableSound,
    requestNotifications: handleRequestNotifications,
    acknowledgeOrder,
    acknowledgeAllOrders,
    checkMissedOrdersNow,
    acceptOrder: handleAcceptOrder,
    rejectOrder: handleRejectOrder,
    syncRefundStatus: handleSyncRefundStatus,
    reconcileOrderPayment,
  } = useNewOrderAlert({
    user,
    isAdmin: isOperationalAdmin,
    getAdminApiAuthHeaders,
    onOrderAccepted: (orderId) => {
      setActionMsg(`Order ${orderId} confirmed and customer notified.`);
      scheduleTimeout(() => setActionMsg(''), 5000);
    },
    onOrderRejected: (orderId, result) => {
      setRejectTargetOrderId(null);
      setRejectReasonInput('');
      setActionMsg(
        result.refundId
          ? `Order ${orderId} rejected. Razorpay refund ${result.refundId} status: ${result.refundStatus || result.status}.`
          : `Order ${orderId} rejected.`
      );
      scheduleTimeout(() => setActionMsg(''), 6000);
    },
  });

  const handleAdminUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminAuthError('');
    setAdminCybercrimeWarning('');
    const cleaned = adminPassword.trim();
    if (!cleaned) {
      setAdminAuthError('Please enter an admin password.');
      return;
    }

    setUnlockingAdmin(true);
    try {
      let fbUser = auth.currentUser;
      if (!fbUser) {
        fbUser = (await signInAnonymously(auth)).user;
      }
      const idToken = await fbUser.getIdToken();
      const res = await fetch('/api/admin/unlock', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ password: cleaned }),
      });
      const parsed = await parseApiResponse<{
        unlocked?: boolean;
        sessionToken?: string;
        error?: string;
        cybercrimeWarning?: string;
      }>(res);
      const data = parsed.data;
      if (!parsed.isJson || !data) {
        setAdminAuthError(
          buildUnexpectedApiResponseError(res, 'Admin authentication server is unreachable')
        );
        return;
      }
      if (!res.ok || !data.unlocked || !data.sessionToken) {
        setAdminAuthError(data.error || 'Invalid admin password. Please try again.');
        if (data.cybercrimeWarning) {
          setAdminCybercrimeWarning(data.cybercrimeWarning);
        }
        return;
      }
      setAdminSessionToken(data.sessionToken);
      setAdminPassword('');
      await handleEnableSound();
    } catch (err) {
      setAdminAuthError(
        err instanceof Error ? err.message : 'Unable to unlock Admin Dashboard.'
      );
    } finally {
      setUnlockingAdmin(false);
    }
  };

  const handleAccountingTeamUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminAuthError('');
    setAdminCybercrimeWarning('');
    const cleanEmail = teamEmail.trim().toLowerCase();
    if (!cleanEmail || !teamPassword) {
      setAdminAuthError('Please enter your team email/username and password.');
      return;
    }

    setUnlockingAdmin(true);
    try {
      let fbUser = auth.currentUser;
      if (!fbUser) {
        fbUser = (await signInAnonymously(auth)).user;
      }
      const idToken = await fbUser.getIdToken();
      const res = await fetch('/api/accounting/auth/unlock', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ email: cleanEmail, password: teamPassword }),
      });
      const parsed = await parseApiResponse<{
        unlocked?: boolean;
        sessionToken?: string;
        error?: string;
        cybercrimeWarning?: string;
      }>(res);
      const data = parsed.data;
      if (!parsed.isJson || !data) {
        setAdminAuthError(
          buildUnexpectedApiResponseError(res, 'Accounting authentication server is unreachable')
        );
        return;
      }
      if (!res.ok || !data.unlocked || !data.sessionToken) {
        setAdminAuthError(data.error || 'Invalid team credentials. Please check and retry.');
        if (data.cybercrimeWarning) {
          setAdminCybercrimeWarning(data.cybercrimeWarning);
        }
        return;
      }
      setAdminSessionToken(data.sessionToken);
      setTeamPassword('');
    } catch (err) {
      setAdminAuthError(
        err instanceof Error ? err.message : 'Unable to unlock Accounting / CA Portal.'
      );
    } finally {
      setUnlockingAdmin(false);
    }
  };

  // Order Prep / Status editing
  const [prepEdits, setPrepEdits] = useState<Record<string, { minutes: number; note: string }>>({});

  // Food Menu Management & Timing Controls
  const foodFormRef = useRef<HTMLDivElement | null>(null);
  const [foodFormError, setFoodFormError] = useState('');
  const [foodListError, setFoodListError] = useState('');
  const [busyFoodId, setBusyFoodId] = useState<string | null>(null);
  const [foodCategoryFilter, setFoodCategoryFilter] = useState<string>('All');
  const [foodSearch, setFoodSearch] = useState('');
  const [inlineFoodPrepInputs, setInlineFoodPrepInputs] = useState<Record<string, string>>({});
  const [bulkPrepCategory, setBulkPrepCategory] = useState<string>('Desserts');
  const [bulkPrepMinutes, setBulkPrepMinutes] = useState<string>('10');
  const [bulkTimingSaving, setBulkTimingSaving] = useState(false);
  const [lastDeletedFood, setLastDeletedFood] = useState<{
    item: FoodMenuItem;
    prevDeletedIds: string[];
  } | null>(null);

  const createEmptyFoodForm = () => ({
    id: '',
    name: '',
    category: 'Starters',
    categoriesCsv: '',
    quantityLabel: '1 serving',
    originalPrice: 100,
    prepTimeMinutes: '30',
    description: '',
    imageUrl: '',
    imageDerivativeUrl: '',
    mediaId: '',
    available: true,
    sortOrder: 100,
  });

  const [foodForm, setFoodForm] = useState(createEmptyFoodForm);

  // Cake Management & Timing Controls
  const cakeFormRef = useRef<HTMLDivElement | null>(null);
  const [cakeFormError, setCakeFormError] = useState('');
  const [cakeListError, setCakeListError] = useState('');
  const [busyCakeId, setBusyCakeId] = useState<string | null>(null);
  const [inlineCakePrepInputs, setInlineCakePrepInputs] = useState<Record<string, string>>({});
  const [lastDeletedCake, setLastDeletedCake] = useState<{
    cake: CakeMenuItem;
    prevDeletedIds: string[];
  } | null>(null);

  const createEmptyCakeForm = () => ({
    id: '',
    name: '',
    cakeType: 'bento' as CakeType,
    categoriesCsv: 'Cakes',
    quantityLabel: '250 grams',
    originalPrice: 130,
    prepTimeMinutes: '60',
    priceUnit: '',
    flavoursCsv: 'Red Velvet, Chocolate, Pineapple, Vanilla',
    notice: '',
    isPreOrderOnly: false,
    minAdvanceDays: 1,
    weightOptions: undefined as CakeWeightOption[] | undefined,
    orderableOnline: true,
    eligibleForAutoDiscount: true,
    description: '',
    imageUrl: '',
    imageDerivativeUrl: '',
    mediaId: '',
    available: true,
    sortOrder: 10,
  });

  const [cakeForm, setCakeForm] = useState(createEmptyCakeForm);

  // Customer Password (4-Digit PIN) Reset inside Customers tab
  const [resetPinTarget, setResetPinTarget] = useState<{ phone: string; name: string } | null>(
    null
  );
  const [adminCustomerPinInput, setAdminCustomerPinInput] = useState('');
  const [adminCustomerPinError, setAdminCustomerPinError] = useState('');
  const [adminCustomerPinMsg, setAdminCustomerPinMsg] = useState('');
  const [resettingCustomerPin, setResettingCustomerPin] = useState(false);

  // Coupon Form (using local calendar dates)
  const [couponForm, setCouponForm] = useState(() => ({
    code: '',
    discountType: 'fixed' as 'percentage' | 'fixed',
    discountValue: 20,
    minOrderAmount: 0,
    validFrom: toLocalDateInputValue(new Date()),
    validUntil: toLocalDateInputValue(new Date(Date.now() + 30 * 86400000)),
    usageLimit: 100,
    active: true,
  }));

  // Settings Form
  const [settingsForm, setSettingsForm] = useState({
    whatsappNumber: settings.whatsappNumber,
    contactPhone: settings.contactPhone,
    contactEmail: settings.contactEmail,
    defaultPrepMinutes: settings.defaultPrepMinutes,
    prepCalculationMethod: (settings.prepCalculationMethod || 'max') as 'max' | 'sum' | 'max_plus_buffer',
    prepBufferMinutes: Number(settings.prepBufferMinutes ?? 10),
    deliveryCharge: settings.deliveryCharge,
    handlingCharge: settings.handlingCharge,
    autoDiscountPerItem: settings.autoDiscountPerItem,
    isAcceptingOrders: settings.isAcceptingOrders,
    checkoutNoticeEnabled: settings.checkoutNoticeEnabled !== false,
    checkoutNoticeHeading: settings.checkoutNoticeHeading || DEFAULT_CHECKOUT_NOTICE_HEADING,
    checkoutNoticeBody: settings.checkoutNoticeBody || DEFAULT_CHECKOUT_NOTICE_BODY,
    collectionNotice: settings.collectionNotice,
    studioPhone: settings.studioPhone || '+91 7483000209',
    studioEmail: settings.studioEmail || 'pixelcraftstudio039@gmail.com',
    studioInstagram: settings.studioInstagram || 'https://www.instagram.com/pixel_craft1studio/',
  });

  // Team Admin Add Form
  const [newAdminUid, setNewAdminUid] = useState('');
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminPhone, setNewAdminPhone] = useState('');
  const [newAdminRole, setNewAdminRole] = useState<'super_admin' | 'manager'>('manager');

  // Reports Date Filter
  const [reportStart, setReportStart] = useState('');
  const [reportEnd, setReportEnd] = useState('');

  // Customer Detail Inspection
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [selectedCustomerAddresses, setSelectedCustomerAddresses] = useState<CustomerAddress[]>([]);

  const handleInspectCustomer = async (uid: string) => {
    if (selectedCustomerId === uid) {
      setSelectedCustomerId(null);
      setSelectedCustomerAddresses([]);
      return;
    }
    setSelectedCustomerId(uid);
    try {
      const snap = await getDocs(collection(db, 'customers', uid, 'addresses'));
      setSelectedCustomerAddresses(snap.docs.map((d) => d.data() as CustomerAddress));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, `customers/${uid}/addresses`);
    }
  };

  useEffect(() => {
    setSettingsForm({
      whatsappNumber: settings.whatsappNumber || '',
      contactPhone: settings.contactPhone || '',
      contactEmail: settings.contactEmail || '',
      defaultPrepMinutes: settings.defaultPrepMinutes,
      prepCalculationMethod: settings.prepCalculationMethod || 'max',
      prepBufferMinutes: Number(settings.prepBufferMinutes ?? 10),
      deliveryCharge: settings.deliveryCharge,
      handlingCharge: settings.handlingCharge,
      autoDiscountPerItem: settings.autoDiscountPerItem,
      isAcceptingOrders: settings.isAcceptingOrders,
      checkoutNoticeEnabled: settings.checkoutNoticeEnabled !== false,
      checkoutNoticeHeading: settings.checkoutNoticeHeading || DEFAULT_CHECKOUT_NOTICE_HEADING,
      checkoutNoticeBody: settings.checkoutNoticeBody || DEFAULT_CHECKOUT_NOTICE_BODY,
      collectionNotice: settings.collectionNotice || '',
      studioPhone: settings.studioPhone || '+91 7483000209',
      studioEmail: settings.studioEmail || 'pixelcraftstudio039@gmail.com',
      studioInstagram: settings.studioInstagram || 'https://www.instagram.com/pixel_craft1studio/',
    });
  }, [settings]);

  useEffect(() => {
    if (!userUid || !isOperationalAdmin) {
      setAllPayments([]);
      setAllCoupons([]);
      setAllCustomers([]);
      setAllPhoneAccounts([]);
      setAllAdmins([]);
      setAllOrderArchives([]);
      requestedOrderItemsRef.current.clear();
      return;
    }

    let cancelled = false;
    getAdminApiAuthHeadersRef
      .current()
      .then((headers) =>
        fetch('/api/security/overview', { credentials: 'include', headers })
      )
      .then(async (res) => {
        if (!res.ok) return null;
        const parsed = await parseApiResponse<{ notifications?: Array<{ read?: boolean }> }>(res);
        return parsed.isJson ? parsed.data : null;
      })
      .then((data) => {
        if (!cancelled && data?.notifications) {
          setUnreadSecurityAlerts(data.notifications.filter((n) => !n.read).length);
        }
      })
      .catch(() => {
        // Non-blocking badge fetch
      });

    const unsubPayments = onSnapshot(
      query(collection(db, 'payments'), orderBy('createdAt', 'desc'), limit(250)),
      (snap) => setAllPayments(snap.docs.map((d) => d.data() as PaymentRecord)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'payments')
    );

    const unsubCoupons = onSnapshot(
      query(collection(db, 'coupons'), limit(100)),
      (snap) => setAllCoupons(snap.docs.map((d) => d.data() as CouponRecord)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'coupons')
    );

    const unsubCustomers = onSnapshot(
      query(collection(db, 'customers'), limit(250)),
      (snap) => setAllCustomers(snap.docs.map((d) => d.data() as CustomerProfile)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'customers')
    );

    const unsubPhoneAccounts = onSnapshot(
      query(collection(db, 'phone_accounts'), limit(250)),
      (snap) => setAllPhoneAccounts(snap.docs.map((d) => d.data() as PhoneAccountRecord)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'phone_accounts')
    );

    const unsubAdmins = onSnapshot(
      query(collection(db, 'admins'), limit(50)),
      (snap) => setAllAdmins(snap.docs.map((d) => d.data() as AdminUserRecord)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'admins')
    );

    const unsubArchives = onSnapshot(
      query(collection(db, 'customer_history_archives'), limit(200)),
      (snap) => setAllOrderArchives(snap.docs.map((d) => d.data() as CustomerHistoryArchiveRecord)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'customer_history_archives')
    );

    return () => {
      cancelled = true;
      unsubPayments();
      unsubCoupons();
      unsubCustomers();
      unsubPhoneAccounts();
      unsubAdmins();
      unsubArchives();
    };
  }, [userUid, isOperationalAdmin]);

  // Fetch itemized order lines once per order when inspecting Orders tab (prevents O(N^2) re-fetch storms)
  useEffect(() => {
    if (!userUid || !isOperationalAdmin || activeTab !== 'orders' || allOrders.length === 0) return;

    const toFetch = allOrders
      .slice(0, 40)
      .filter(
        (o) =>
          !requestedOrderItemsRef.current.has(o.orderId) &&
          !unacceptedOrderItems[o.orderId]
      )
      .slice(0, 20);

    if (toFetch.length === 0) return;
    for (const o of toFetch) {
      requestedOrderItemsRef.current.add(o.orderId);
    }

    let cancelled = false;
    Promise.allSettled(
      toFetch.map(async (o) => {
        const snap = await getDocs(collection(db, 'orders', o.orderId, 'items'));
        return {
          orderId: o.orderId,
          rows: snap.docs.map((d) => d.data() as OrderItemRecord),
        };
      })
    ).then((results) => {
      if (cancelled) return;
      const updates: Record<string, OrderItemRecord[]> = {};
      let count = 0;
      for (const r of results) {
        if (r.status === 'fulfilled') {
          updates[r.value.orderId] = r.value.rows;
          count += 1;
        }
      }
      if (count > 0) {
        setOrderItemsCache((prev) => ({ ...prev, ...updates }));
      }
    });

    return () => {
      cancelled = true;
    };
    // Intentionally exclude cache state so resolving items never retriggers or cancels sibling reads
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userUid, isOperationalAdmin, activeTab, allOrders]);

  const activeOrders = useMemo(
    () =>
      allOrders.filter((o) => {
        const docKey = o.firestoreDocId || o.orderId;
        return o.adminArchived !== true && o.isDeleted !== true && !locallyArchivedDocIds[docKey];
      }),
    [allOrders, locallyArchivedDocIds]
  );

  const deletedOrders = useMemo(
    () =>
      allOrders.filter((o) => {
        const docKey = o.firestoreDocId || o.orderId;
        return o.adminArchived === true || o.isDeleted === true || Boolean(locallyArchivedDocIds[docKey]);
      }),
    [allOrders, locallyArchivedDocIds]
  );

  useEffect(() => {
    const activeSet = new Set(activeOrders.map((o) => o.orderId));
    setSelectedOrderIds((prev) => {
      const filtered = prev.filter((id) => activeSet.has(id));
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [activeOrders]);

  // Overview KPIs (active non-deleted orders only)
  const metrics = useMemo(() => {
    const todayStr = new Date().toDateString();
    let todayOrders = 0;
    let pendingOrders = 0;
    let completedOrders = 0;
    let cancelledOrders = 0;
    let totalRevenue = 0;
    let todayRevenue = 0;

    for (const o of activeOrders) {
      const created = toDateSafe(o.createdAt);
      const isToday = created ? created.toDateString() === todayStr : false;
      if (isToday) todayOrders += 1;

      if (
        o.status === 'DELIVERED' ||
        o.status === 'COLLECTED' ||
        o.status === 'Delivered / Collected'
      ) {
        completedOrders += 1;
      } else if (
        o.status === 'REJECTED' ||
        o.status === 'REFUND PROCESSING' ||
        o.status === 'REFUNDED' ||
        o.status === 'Cancelled' ||
        o.status === 'PAYMENT FAILED'
      ) {
        cancelledOrders += 1;
      } else if (o.status !== 'PAYMENT PENDING') {
        pendingOrders += 1;
      }

      if (o.paymentStatus === 'successful' || o.paymentStatus === 'verified') {
        totalRevenue += o.finalAmount;
        if (isToday) todayRevenue += o.finalAmount;
      }
    }

    const successfulPayments = allPayments.filter(
      (p) => p.status === 'successful' || p.status === 'verified'
    ).length;
    const pendingPayments = allPayments.filter((p) => p.status === 'pending').length;
    const failedPayments = allPayments.filter((p) => p.status === 'failed').length;

    return {
      totalOrders: activeOrders.length,
      todayOrders,
      pendingOrders,
      completedOrders,
      cancelledOrders,
      totalRevenue,
      todayRevenue,
      successfulPayments,
      pendingPayments,
      failedPayments,
    };
  }, [activeOrders, allPayments]);

  const filteredReportsOrders = useMemo(() => {
    return activeOrders.filter((o) => {
      const d = toDateSafe(o.createdAt);
      if (!d) return true;
      if (reportStart && d < new Date(reportStart)) return false;
      if (reportEnd) {
        const endD = new Date(reportEnd);
        endD.setHours(23, 59, 59, 999);
        if (d > endD) return false;
      }
      return true;
    });
  }, [activeOrders, reportStart, reportEnd]);

  const showNotice = (msg: string) => {
    setActionMsg(msg);
    scheduleTimeout(() => setActionMsg(''), 4000);
  };

  const recordAdminAudit = async (action: string, target: string, details: string) => {
    try {
      const headers = await getAdminApiAuthHeaders();
      await fetch('/api/security/audit-action', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({ action, target, details }),
      });
    } catch {
      // Non-blocking audit log
    }
  };

  const handleReconcileOrderPayment = async (order: OrderRecord) => {
    const res = await reconcileOrderPayment(order);
    if (res.ok) {
      showNotice(
        res.reconciled
          ? `Order ${order.orderId} payment verified with Razorpay (${res.status || 'PENDING ADMIN APPROVAL'}).`
          : res.message || `No completed payment found yet for ${order.orderId} (${res.status || order.status}).`
      );
    } else if (res.error) {
      showNotice(res.error);
    }
  };

  const handleUpdateOrderStatus = async (order: OrderRecord, newStatus: OrderStatus) => {
    if (!user) {
      showNotice('Admin session not ready. Please sign in again.');
      return;
    }
    if (updatingStatusOrderIds[order.orderId]) return;
    if (
      order.adminAccepted !== true ||
      (order.paymentStatus !== 'successful' && order.paymentStatus !== 'verified')
    ) {
      showNotice('Only paid and Admin-accepted orders can advance through kitchen stages.');
      return;
    }

    setOrderStatusError((prev) => (prev?.orderId === order.orderId ? null : prev));
    setUpdatingStatusOrderIds((prev) => ({ ...prev, [order.orderId]: newStatus }));

    try {
      const prepEdit = prepEdits[order.orderId];
      const rawMinutes = Number(prepEdit?.minutes ?? order.estimatedPrepMinutes ?? 30);
      const prepMinutes = Number.isFinite(rawMinutes) && rawMinutes >= 1
        ? Math.min(1440, Math.max(1, Math.round(rawMinutes)))
        : 30;
      const readySoonerNotice = (prepEdit?.note?.trim() || order.readySoonerNotice || '').slice(0, 200);

      const payload = {
        status: newStatus,
        estimatedPrepMinutes: prepMinutes,
        readySoonerNotice: readySoonerNotice || undefined,
      };

      const callStatusEndpoint = async (forceRefresh: boolean) => {
        const headers = await getAdminApiAuthHeaders(forceRefresh);
        return fetch(`/api/admin/orders/${encodeURIComponent(order.orderId)}/status`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            ...headers,
          },
          body: JSON.stringify(payload),
        });
      };

      let res = await callStatusEndpoint(false);
      if (res.status === 401) {
        res = await callStatusEndpoint(true);
      }

      const data = await res.json().catch(() => ({} as { ok?: boolean; error?: string; status?: string }));
      if (!res.ok || data.ok === false) {
        const errMsg =
          (typeof data.error === 'string' && data.error.trim()) ||
          `Unable to update order status (HTTP ${res.status}).`;
        setOrderStatusError({ orderId: order.orderId, message: errMsg });
        showNotice(`Failed to update ${order.orderId}: ${errMsg}`);
        return;
      }

      setOrderStatusError((prev) => (prev?.orderId === order.orderId ? null : prev));
      showNotice(`Order ${order.orderId} updated to "${newStatus}".`);

      try {
        await recordAdminAudit('UPDATE_ORDER_STATUS', `orders/${order.orderId}`, `Status changed to ${newStatus}`);
      } catch (auditErr) {
        console.warn('[ZAIKORA Admin] Audit log write skipped:', auditErr);
      }
    } catch (err) {
      const errMsg = extractFriendlyError(err, 'Network error while updating order status. Please try again.');
      setOrderStatusError({ orderId: order.orderId, message: errMsg });
      showNotice(`Failed to update ${order.orderId}: ${errMsg}`);
    } finally {
      setUpdatingStatusOrderIds((prev) => {
        const next = { ...prev };
        delete next[order.orderId];
        return next;
      });
    }
  };

  const extractFriendlyError = (err: unknown, fallback: string): string => {
    if (err instanceof Error && err.message) {
      return err.message;
    }
    return fallback;
  };

  const ensureOrderArchived = async (order: OrderRecord, adminUid: string) => {
    const archiveRef = doc(db, 'customer_history_archives', order.orderId);
    const existingSnap = await getDoc(archiveRef);
    if (existingSnap.exists()) return;

    const validPaymentStatuses = [
      'pending',
      'verified',
      'successful',
      'failed',
      'refund_processing',
      'refunded',
    ] as const;
    const safePaymentStatus = validPaymentStatuses.includes(
      order.paymentStatus as (typeof validPaymentStatuses)[number]
    )
      ? order.paymentStatus
      : 'pending';

    const rawCustomerId = String(order.customerId || '').trim();
    const safeCustomerId = /^[a-zA-Z0-9_-]{1,128}$/.test(rawCustomerId)
      ? rawCustomerId
      : 'customer_unknown';

    const payload: Record<string, unknown> = {
      orderId: order.orderId,
      customerId: safeCustomerId,
      customerPhone: String(order.customerPhone || '').slice(0, 20),
      customerName: String(order.customerName || 'Customer').slice(0, 100),
      finalAmount: Math.max(0, Math.min(500000, Math.round(Number(order.finalAmount || 0)))),
      paymentStatus: safePaymentStatus,
      orderStatus: String(order.status || 'Order').slice(0, 80) || 'Order',
      totalItemCount: Math.max(0, Math.min(200, Math.round(Number(order.totalItemCount || 0)))),
      archivedAt: serverTimestamp(),
      archivedBy: adminUid,
    };

    const preview = String(order.itemsPreview || '').trim().slice(0, 300);
    if (preview) {
      payload.itemsPreview = preview;
    }
    const createdIso = toDateSafe(order.createdAt)?.toISOString().slice(0, 60);
    if (createdIso) {
      payload.orderCreatedAt = createdIso;
    }

    await setDoc(archiveRef, payload);
  };

  const handleConfirmSoftDelete = async () => {
    if (!user || !softDeleteModalTarget || softDeleteModalTarget.length === 0 || orderDeleteBusy) {
      return;
    }
    setSoftDeleteError('');
    setOrderDeleteBusy(true);
    try {
      const targets = softDeleteModalTarget;
      const archivedDocIds: string[] = [];
      const archivedOrderIds: string[] = [];

      const callArchiveEndpoint = async (docId: string, forceRefresh: boolean) => {
        const headers = await getAdminApiAuthHeaders(forceRefresh);
        return fetch(`/api/admin/orders/${encodeURIComponent(docId)}/archive`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            ...headers,
          },
          body: JSON.stringify({}),
        });
      };

      for (const order of targets) {
        const docId = order.firestoreDocId || order.orderId;
        let res = await callArchiveEndpoint(docId, false);
        if (res.status === 401) {
          res = await callArchiveEndpoint(docId, true);
        }
        const data = await res.json().catch(() => ({} as { ok?: boolean; error?: string }));
        if (!res.ok || data.ok === false) {
          const errMsg =
            (typeof data.error === 'string' && data.error.trim()) ||
            `Unable to remove order ${order.orderId} (HTTP ${res.status}).`;
          setSoftDeleteError(errMsg);
          showNotice(errMsg);
          return;
        }
        archivedDocIds.push(docId);
        archivedOrderIds.push(order.orderId);
      }

      setLocallyArchivedDocIds((prev) => {
        const next = { ...prev };
        for (const id of archivedDocIds) {
          next[id] = true;
        }
        return next;
      });
      const deletedSet = new Set(archivedOrderIds);
      setSelectedOrderIds((prev) => prev.filter((id) => !deletedSet.has(id)));
      setSoftDeleteError('');
      setSoftDeleteModalTarget(null);

      showNotice(
        targets.length === 1
          ? 'Order removed successfully.'
          : `${targets.length} orders removed successfully.`
      );

      try {
        await recordAdminAudit(
          'ARCHIVE_ORDERS',
          targets.length === 1 ? `orders/${archivedDocIds[0]}` : 'orders/bulk',
          `Soft-archived ${targets.length} order(s) via adminArchived=true (${archivedOrderIds
            .slice(0, 10)
            .join(', ')}${archivedOrderIds.length > 10 ? '...' : ''})`
        );
      } catch {
        // Non-fatal: order archive already committed in Firestore
      }
    } catch (err) {
      const errMsg = extractFriendlyError(err, 'Unable to remove order. Please try again.');
      setSoftDeleteError(errMsg);
      showNotice(errMsg);
    } finally {
      setOrderDeleteBusy(false);
    }
  };

  const handleRestoreOrder = async (order: OrderRecord) => {
    if (!user || restoringOrderId) return;
    const docId = order.firestoreDocId || order.orderId;
    setRestoringOrderId(order.orderId);
    try {
      const callRestoreEndpoint = async (forceRefresh: boolean) => {
        const headers = await getAdminApiAuthHeaders(forceRefresh);
        return fetch(`/api/admin/orders/${encodeURIComponent(docId)}/restore`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            ...headers,
          },
          body: JSON.stringify({}),
        });
      };
      let res = await callRestoreEndpoint(false);
      if (res.status === 401) {
        res = await callRestoreEndpoint(true);
      }
      const data = await res.json().catch(() => ({} as { ok?: boolean; error?: string }));
      if (!res.ok || data.ok === false) {
        const errMsg =
          (typeof data.error === 'string' && data.error.trim()) ||
          `Unable to restore order ${order.orderId} (HTTP ${res.status}).`;
        showNotice(errMsg);
        return;
      }

      setLocallyArchivedDocIds((prev) => {
        const next = { ...prev };
        delete next[docId];
        return next;
      });
      showNotice(`Order ${order.orderId} restored to Active Orders.`);

      try {
        await recordAdminAudit(
          'RESTORE_ORDER',
          `orders/${docId}`,
          `Restored archived order ${order.orderId} back to Active Orders`
        );
      } catch {
        // Non-fatal
      }
    } catch (err) {
      showNotice(extractFriendlyError(err, `Unable to restore order ${order.orderId}.`));
    } finally {
      setRestoringOrderId(null);
    }
  };

  const handleConfirmPermanentDelete = async () => {
    if (!user || !permanentDeleteTarget || orderDeleteBusy) return;
    if (permanentDeleteTarget.adminArchived !== true && permanentDeleteTarget.isDeleted !== true) {
      showNotice('Only orders in Deleted Orders can be permanently deleted.');
      setPermanentDeleteTarget(null);
      return;
    }

    const target = permanentDeleteTarget;
    setOrderDeleteBusy(true);
    try {
      await ensureOrderArchived(target, user.uid);

      const [itemsSnap, historySnap] = await Promise.all([
        getDocs(collection(db, 'orders', target.orderId, 'items')),
        getDocs(collection(db, 'orders', target.orderId, 'status_history')),
      ]);

      const childRefs = [...itemsSnap.docs.map((d) => d.ref), ...historySnap.docs.map((d) => d.ref)];
      for (let i = 0; i < childRefs.length; i += 400) {
        const batch = writeBatch(db);
        for (const ref of childRefs.slice(i, i + 400)) {
          batch.delete(ref);
        }
        await batch.commit();
      }

      await deleteDoc(doc(db, 'orders', target.orderId));

      setPermanentDeleteTarget(null);
      await recordAdminAudit(
        'PERMANENT_DELETE_ORDER',
        `orders/${target.orderId}`,
        `Permanently deleted order ${target.orderId} (archive preserved in customer_history_archives)`
      );
      showNotice(
        `Order ${target.orderId} permanently deleted. Customer history archive and payment records remain intact.`
      );
    } catch (err) {
      showNotice(
        extractFriendlyError(err, `Unable to permanently delete order ${target.orderId}.`)
      );
    } finally {
      setOrderDeleteBusy(false);
    }
  };

  const persistRestaurantSettings = async (patch: {
    whatsappNumber?: string;
    contactPhone?: string;
    contactEmail?: string;
    defaultPrepMinutes?: number;
    prepCalculationMethod?: 'max' | 'sum' | 'max_plus_buffer';
    prepBufferMinutes?: number;
    deliveryCharge?: number;
    handlingCharge?: number;
    autoDiscountPerItem?: number;
    isAcceptingOrders?: boolean;
    checkoutNoticeEnabled?: boolean;
    checkoutNoticeHeading?: string;
    checkoutNoticeBody?: string;
    collectionNotice?: string;
    studioPhone?: string;
    studioEmail?: string;
    studioInstagram?: string;
    deletedFoodIds?: string[];
    deletedCakeIds?: string[];
  }) => {
    const deliveryRow = checkoutCharges.find((c) => c.id === 'delivery');
    const handlingRow = checkoutCharges.find((c) => c.id === 'handling');
    const syncedDelivery = checkoutChargesSynced
      ? deliveryRow && deliveryRow.enabled && deliveryRow.type === 'fixed'
        ? Math.max(0, Math.round(deliveryRow.amount))
        : 0
      : Math.max(0, Math.round(Number(patch.deliveryCharge ?? settings.deliveryCharge ?? 30)));
    const syncedHandling = checkoutChargesSynced
      ? handlingRow && handlingRow.enabled && handlingRow.type === 'fixed'
        ? Math.max(0, Math.round(handlingRow.amount))
        : 0
      : Math.max(0, Math.round(Number(patch.handlingCharge ?? settings.handlingCharge ?? 10)));

    const deletedFoodIds = Array.from(
      new Set((patch.deletedFoodIds ?? settings.deletedFoodIds ?? []).filter(Boolean))
    ).slice(0, 200);
    const deletedCakeIds = Array.from(
      new Set((patch.deletedCakeIds ?? settings.deletedCakeIds ?? []).filter(Boolean))
    ).slice(0, 200);

    await setDoc(
      doc(db, 'restaurant_settings', 'config'),
      stripUndefinedFields({
        brandName: (settings.brandName || BRAND_NAME).slice(0, 60),
        tagline: (settings.tagline || BRAND_TAGLINE).slice(0, 80),
        whatsappNumber: (patch.whatsappNumber ?? settings.whatsappNumber ?? '').trim().slice(0, 20),
        contactPhone: (patch.contactPhone ?? settings.contactPhone ?? '').trim().slice(0, 20),
        contactEmail: (patch.contactEmail ?? settings.contactEmail ?? '').trim().slice(0, 120),
        defaultPrepMinutes: Math.min(
          1440,
          Math.max(1, Math.round(Number(patch.defaultPrepMinutes ?? settings.defaultPrepMinutes ?? 30)))
        ),
        prepCalculationMethod:
          patch.prepCalculationMethod ?? settings.prepCalculationMethod ?? 'max',
        prepBufferMinutes: Math.min(
          240,
          Math.max(0, Math.round(Number(patch.prepBufferMinutes ?? settings.prepBufferMinutes ?? 10)))
        ),
        deliveryCharge: syncedDelivery,
        handlingCharge: syncedHandling,
        autoDiscountPerItem: Math.min(
          100,
          Math.max(0, Math.round(Number(patch.autoDiscountPerItem ?? settings.autoDiscountPerItem ?? 0)))
        ),
        isAcceptingOrders: patch.isAcceptingOrders ?? settings.isAcceptingOrders,
        ...(settings.checkoutChargesConfigured ? { checkoutChargesConfigured: true } : {}),
        ...(typeof settings.feldsparFreeDeliveryEnabled === 'boolean'
          ? { feldsparFreeDeliveryEnabled: settings.feldsparFreeDeliveryEnabled }
          : {}),
        checkoutNoticeEnabled:
          patch.checkoutNoticeEnabled ?? settings.checkoutNoticeEnabled !== false,
        checkoutNoticeHeading: (
          patch.checkoutNoticeHeading ??
          settings.checkoutNoticeHeading ??
          DEFAULT_CHECKOUT_NOTICE_HEADING
        )
          .trim()
          .slice(0, 120),
        checkoutNoticeBody: (
          patch.checkoutNoticeBody ??
          settings.checkoutNoticeBody ??
          DEFAULT_CHECKOUT_NOTICE_BODY
        )
          .trim()
          .slice(0, 1500),
        collectionNotice: (patch.collectionNotice ?? settings.collectionNotice ?? '')
          .trim()
          .slice(0, 240),
        studioPhone: (patch.studioPhone ?? settings.studioPhone ?? '+91 7483000209')
          .trim()
          .slice(0, 20),
        studioEmail: (patch.studioEmail ?? settings.studioEmail ?? 'pixelcraftstudio039@gmail.com')
          .trim()
          .slice(0, 120),
        studioInstagram: (
          patch.studioInstagram ??
          settings.studioInstagram ??
          'https://www.instagram.com/pixel_craft1studio/'
        )
          .trim()
          .slice(0, 200),
        deletedFoodIds,
        deletedCakeIds,
        updatedAt: serverTimestamp(),
      })
    );
  };

  const buildSanitizedFoodDocPayload = (
    item: FoodMenuItem,
    overrides: Partial<FoodMenuItem> = {}
  ): Record<string, unknown> => {
    const merged: FoodMenuItem = { ...item, ...overrides };
    const cleanCats = Array.isArray(merged.categories)
      ? Array.from(
          new Set(merged.categories.map((c) => String(c || '').trim()).filter(Boolean))
        ).slice(0, 6)
      : undefined;
    const prepMinutes = Math.min(
      1440,
      Math.max(
        1,
        Math.round(Number(merged.prepTimeMinutes ?? settings.defaultPrepMinutes ?? 30))
      )
    );
    const payload: Record<string, unknown> = {
      id: merged.id.trim().slice(0, 120),
      name: (merged.name || 'Menu Item').trim().slice(0, 100),
      category: (merged.category || 'Starters').trim().slice(0, 80),
      ...(cleanCats && cleanCats.length > 0 ? { categories: cleanCats } : {}),
      quantityLabel: (merged.quantityLabel || '1 serving').trim().slice(0, 60),
      originalPrice: Math.min(50000, Math.max(1, Math.round(Number(merged.originalPrice || 100)))),
      prepTimeMinutes: prepMinutes,
      ...(typeof merged.isVeg === 'boolean' ? { isVeg: merged.isVeg } : {}),
      ...(typeof merged.isPreOrderOnly === 'boolean'
        ? { isPreOrderOnly: merged.isPreOrderOnly }
        : {}),
      ...(merged.minAdvanceDays !== undefined
        ? { minAdvanceDays: Math.min(60, Math.max(0, Math.round(Number(merged.minAdvanceDays || 0)))) }
        : {}),
      ...(merged.description ? { description: String(merged.description).trim().slice(0, 300) } : {}),
      ...(merged.imageUrl ? { imageUrl: String(merged.imageUrl).trim().slice(0, 1000) } : {}),
      ...(merged.imageDerivativeUrl
        ? { imageDerivativeUrl: String(merged.imageDerivativeUrl).trim().slice(0, 1000) }
        : {}),
      ...(merged.mediaId ? { mediaId: String(merged.mediaId).trim().slice(0, 128) } : {}),
      available: Boolean(merged.available),
      sortOrder: Math.min(10000, Math.max(0, Math.round(Number(merged.sortOrder ?? 100)))),
      updatedAt: serverTimestamp(),
    };
    if (merged.stockMode === 'unlimited' || merged.stockMode === 'limited') {
      payload.stockMode = merged.stockMode;
    }
    if (typeof merged.stockQuantity === 'number' && Number.isFinite(merged.stockQuantity)) {
      payload.stockQuantity = Math.min(100000, Math.max(0, Math.round(merged.stockQuantity)));
    }
    if (merged.stockUnit && String(merged.stockUnit).trim()) {
      payload.stockUnit = String(merged.stockUnit).trim().slice(0, 40);
    }
    if (
      typeof merged.lowStockThreshold === 'number' &&
      Number.isFinite(merged.lowStockThreshold)
    ) {
      payload.lowStockThreshold = Math.min(
        10000,
        Math.max(0, Math.round(merged.lowStockThreshold))
      );
    }
    if (typeof merged.soldOut === 'boolean') {
      payload.soldOut = merged.soldOut;
    }
    if (merged.lastStockUpdatedAt instanceof Timestamp) {
      payload.lastStockUpdatedAt = merged.lastStockUpdatedAt;
    }
    if (merged.lastStockUpdatedBy) {
      payload.lastStockUpdatedBy = String(merged.lastStockUpdatedBy).trim().slice(0, 128);
    }
    if (merged.lastStockOrderId) {
      payload.lastStockOrderId = String(merged.lastStockOrderId).trim().slice(0, 128);
    }
    return stripUndefinedFields(payload);
  };

  const buildSanitizedCakeDocPayload = (
    cake: CakeMenuItem,
    overrides: Partial<CakeMenuItem> = {}
  ): Record<string, unknown> => {
    const merged: CakeMenuItem = { ...cake, ...overrides };
    const cleanCats = Array.isArray(merged.categories)
      ? Array.from(
          new Set(merged.categories.map((c) => String(c || '').trim()).filter(Boolean))
        ).slice(0, 6)
      : undefined;
    const cleanFlavours = Array.isArray(merged.flavours)
      ? merged.flavours.map((f) => String(f || '').trim()).filter(Boolean).slice(0, 12)
      : undefined;
    const cleanWeightOpts = Array.isArray(merged.weightOptions)
      ? merged.weightOptions
          .filter(
            (w) =>
              w &&
              typeof w.label === 'string' &&
              w.label.trim().length > 0 &&
              Number.isFinite(Number(w.grams)) &&
              Number(w.grams) >= 50 &&
              Number.isFinite(Number(w.multiplier)) &&
              Number(w.multiplier) > 0
          )
          .slice(0, 8)
          .map((w) => ({
            label: w.label.trim().slice(0, 40),
            grams: Math.min(20000, Math.max(50, Math.round(Number(w.grams)))),
            multiplier: Math.min(20, Math.max(0.01, Number(w.multiplier))),
          }))
      : undefined;

    const prepMinutes = Math.min(
      1440,
      Math.max(1, Math.round(Number(merged.prepTimeMinutes ?? 60)))
    );

    const payload: Record<string, unknown> = {
      id: merged.id.trim().slice(0, 120),
      name: (merged.name || 'Cake Item').trim().slice(0, 100),
      cakeType: merged.cakeType,
      ...(cleanCats && cleanCats.length > 0 ? { categories: cleanCats } : {}),
      quantityLabel: (merged.quantityLabel || '1 unit').trim().slice(0, 60),
      originalPrice: Math.min(100000, Math.max(1, Math.round(Number(merged.originalPrice || 130)))),
      ...(merged.priceUnit ? { priceUnit: String(merged.priceUnit).trim().slice(0, 40) } : {}),
      ...(cleanWeightOpts && cleanWeightOpts.length > 0 ? { weightOptions: cleanWeightOpts } : {}),
      prepTimeMinutes: prepMinutes,
      ...(typeof merged.isPreOrderOnly === 'boolean'
        ? { isPreOrderOnly: merged.isPreOrderOnly }
        : {}),
      ...(merged.minAdvanceDays !== undefined
        ? { minAdvanceDays: Math.min(60, Math.max(0, Math.round(Number(merged.minAdvanceDays || 0)))) }
        : {}),
      ...(cleanFlavours ? { flavours: cleanFlavours } : {}),
      ...(merged.notice ? { notice: String(merged.notice).trim().slice(0, 200) } : {}),
      orderableOnline: Boolean(merged.orderableOnline),
      eligibleForAutoDiscount: Boolean(merged.eligibleForAutoDiscount),
      ...(merged.description ? { description: String(merged.description).trim().slice(0, 400) } : {}),
      ...(merged.imageUrl ? { imageUrl: String(merged.imageUrl).trim().slice(0, 1000) } : {}),
      ...(merged.imageDerivativeUrl
        ? { imageDerivativeUrl: String(merged.imageDerivativeUrl).trim().slice(0, 1000) }
        : {}),
      ...(merged.mediaId ? { mediaId: String(merged.mediaId).trim().slice(0, 128) } : {}),
      available: Boolean(merged.available),
      sortOrder: Math.min(10000, Math.max(0, Math.round(Number(merged.sortOrder ?? 10)))),
      updatedAt: serverTimestamp(),
    };
    if (merged.stockMode === 'unlimited' || merged.stockMode === 'limited') {
      payload.stockMode = merged.stockMode;
    }
    if (typeof merged.stockQuantity === 'number' && Number.isFinite(merged.stockQuantity)) {
      payload.stockQuantity = Math.min(100000, Math.max(0, Math.round(merged.stockQuantity)));
    }
    if (merged.stockUnit && String(merged.stockUnit).trim()) {
      payload.stockUnit = String(merged.stockUnit).trim().slice(0, 40);
    }
    if (
      typeof merged.lowStockThreshold === 'number' &&
      Number.isFinite(merged.lowStockThreshold)
    ) {
      payload.lowStockThreshold = Math.min(
        10000,
        Math.max(0, Math.round(merged.lowStockThreshold))
      );
    }
    if (typeof merged.soldOut === 'boolean') {
      payload.soldOut = merged.soldOut;
    }
    if (merged.lastStockUpdatedAt instanceof Timestamp) {
      payload.lastStockUpdatedAt = merged.lastStockUpdatedAt;
    }
    if (merged.lastStockUpdatedBy) {
      payload.lastStockUpdatedBy = String(merged.lastStockUpdatedBy).trim().slice(0, 128);
    }
    if (merged.lastStockOrderId) {
      payload.lastStockOrderId = String(merged.lastStockOrderId).trim().slice(0, 128);
    }
    return stripUndefinedFields(payload);
  };

  const handleSeedOfficialFoodMenu = async () => {
    setFoodListError('');
    try {
      const batch = writeBatch(db);
      for (const item of INITIAL_FOOD_MENU) {
        batch.set(
          doc(db, 'food_menu', item.id),
          buildSanitizedFoodDocPayload(item),
          { merge: true }
        );
      }
      await batch.commit();
      if ((settings.deletedFoodIds || []).length > 0) {
        await persistRestaurantSettings({ deletedFoodIds: [] });
      }
      setLastDeletedFood(null);
      await recordAdminAudit(
        'SYNC_OFFICIAL_FOOD_MENU',
        'food_menu',
        `Synced ${INITIAL_FOOD_MENU.length} official dishes to Firestore`
      );
      showNotice(`Official ${INITIAL_FOOD_MENU.length}-item Food Menu synced to Firestore.`);
    } catch (err) {
      const msg = extractFriendlyError(err, 'Failed to sync official food menu.');
      setFoodListError(msg);
      showNotice(msg);
    }
  };

  const handleSeedOfficialCakeMenu = async () => {
    setCakeListError('');
    try {
      const batch = writeBatch(db);
      for (const cake of INITIAL_CAKE_MENU) {
        batch.set(
          doc(db, 'cake_menu', cake.id),
          buildSanitizedCakeDocPayload(cake),
          { merge: true }
        );
      }
      await batch.commit();
      if ((settings.deletedCakeIds || []).length > 0) {
        await persistRestaurantSettings({ deletedCakeIds: [] });
      }
      setLastDeletedCake(null);
      await recordAdminAudit(
        'SYNC_OFFICIAL_CAKE_MENU',
        'cake_menu',
        `Synced ${INITIAL_CAKE_MENU.length} official cakes to Firestore`
      );
      showNotice('Official Cakes catalog synced to Firestore.');
    } catch (err) {
      const msg = extractFriendlyError(err, 'Failed to sync official cakes catalog.');
      setCakeListError(msg);
      showNotice(msg);
    }
  };

  const handleStartEditFoodItem = (item: FoodMenuItem) => {
    setFoodFormError('');
    setFoodListError('');
    setFoodForm({
      id: item.id,
      name: item.name,
      category: item.category,
      categoriesCsv: getProductCategories(item).join(', '),
      quantityLabel: item.quantityLabel,
      originalPrice: item.originalPrice,
      prepTimeMinutes: item.prepTimeMinutes ? String(item.prepTimeMinutes) : '30',
      description: item.description || '',
      imageUrl: item.imageUrl || '',
      imageDerivativeUrl: item.imageDerivativeUrl || '',
      mediaId: item.mediaId || '',
      available: item.available,
      sortOrder: item.sortOrder,
    });
    requestAnimationFrame(() => {
      foodFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const handleCancelEditFoodItem = () => {
    setFoodFormError('');
    setFoodForm(createEmptyFoodForm());
  };

  const handleSaveFoodItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setFoodFormError('');
    setFoodListError('');
    const id =
      foodForm.id.trim() ||
      foodForm.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 100);
    if (!id || !foodForm.name.trim()) {
      setFoodFormError('Please enter a valid item name.');
      return;
    }
    const prepCheck = validatePrepTimeMinutes(foodForm.prepTimeMinutes);
    if (!prepCheck.valid) {
      setFoodFormError(prepCheck.error || 'Enter a valid preparation time in minutes (1–1440).');
      return;
    }
    const priceNum = Math.round(Number(foodForm.originalPrice));
    if (!Number.isFinite(priceNum) || priceNum < 1 || priceNum > 50000) {
      setFoodFormError('Original price must be between ₹1 and ₹50,000.');
      return;
    }

    setBusyFoodId(id);
    try {
      const parsedCats = foodForm.categoriesCsv
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);
      const uniqueCats = Array.from(new Set([foodForm.category, ...parsedCats])).slice(0, 6);
      const existing = foodMenu.find((f) => f.id === id);

      const payload = buildSanitizedFoodDocPayload(
        existing || {
          id,
          name: foodForm.name.trim(),
          category: foodForm.category,
          quantityLabel: foodForm.quantityLabel.trim() || '1 serving',
          originalPrice: priceNum,
          available: foodForm.available,
          sortOrder: foodForm.sortOrder,
        },
        {
          id,
          name: foodForm.name.trim().slice(0, 100),
          category: foodForm.category.trim().slice(0, 80),
          categories: uniqueCats.length > 0 ? uniqueCats : [foodForm.category],
          quantityLabel: (foodForm.quantityLabel.trim() || '1 serving').slice(0, 60),
          originalPrice: priceNum,
          prepTimeMinutes: prepCheck.minutes,
          description: foodForm.description.trim().slice(0, 300),
          imageUrl: foodForm.imageUrl.trim().slice(0, 1000),
          imageDerivativeUrl: foodForm.imageDerivativeUrl.trim().slice(0, 1000) || undefined,
          mediaId: foodForm.mediaId.trim().slice(0, 128) || undefined,
          available: Boolean(foodForm.available),
          sortOrder: Math.min(10000, Math.max(0, Math.round(Number(foodForm.sortOrder) || 0))),
        }
      );

      await setDoc(doc(db, 'food_menu', id), payload, { merge: true });

      const currentDeleted = settings.deletedFoodIds || [];
      if (currentDeleted.includes(id)) {
        await persistRestaurantSettings({
          deletedFoodIds: currentDeleted.filter((dId) => dId !== id),
        });
      }

      const savedName = foodForm.name.trim();
      setFoodForm(createEmptyFoodForm());
      await recordAdminAudit(
        existing ? 'UPDATE_FOOD_ITEM' : 'CREATE_FOOD_ITEM',
        `food_menu/${id}`,
        `${existing ? 'Updated' : 'Created'} ${savedName} (${formatPrepTimeLabel(prepCheck.minutes)}, ₹${priceNum})`
      );
      showNotice(
        `Food item "${savedName}" saved (${formatPrepTimeLabel(prepCheck.minutes)} prep time).`
      );
    } catch (err) {
      const msg = extractFriendlyError(err, `Failed to save food item "${foodForm.name}".`);
      setFoodFormError(msg);
      showNotice(msg);
    } finally {
      setBusyFoodId(null);
    }
  };

  const handleToggleFoodAvailability = async (item: FoodMenuItem) => {
    setFoodListError('');
    if (Boolean(item.pricePending) && !(Number(item.originalPrice) > 0)) {
      const msg = `Confirm a price for "${item.name}" using Edit before enabling ordering.`;
      setFoodListError(msg);
      showNotice(msg);
      return;
    }
    setBusyFoodId(item.id);
    const isCurrentlyOrderable = item.available !== false && item.soldOut !== true && !(item.stockMode === 'limited' && (item.stockQuantity ?? 0) <= 0);
    const nextAvailable = !isCurrentlyOrderable;
    const nextSoldOut = !nextAvailable;
    try {
      const ref = doc(db, 'food_menu', item.id);
      const snap = await getDoc(ref);
      const stockFix: Record<string, unknown> =
        nextAvailable && item.stockMode === 'limited' && (item.stockQuantity ?? 0) <= 0
          ? { stockMode: 'unlimited' }
          : {};
      if (snap.exists()) {
        await updateDoc(ref, {
          available: nextAvailable,
          soldOut: nextSoldOut,
          ...stockFix,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(
          ref,
          {
            ...buildSanitizedFoodDocPayload(item, { available: nextAvailable }),
            soldOut: nextSoldOut,
            ...stockFix,
          },
          { merge: true }
        );
      }
      await recordAdminAudit(
        'TOGGLE_FOOD_STOCK',
        `food_menu/${item.id}`,
        `Set ${item.name} status to ${nextAvailable ? 'Available' : 'Sold Out'}`
      );
      showNotice(`"${item.name}" is now ${nextAvailable ? 'AVAILABLE (customers can order)' : 'SOLD OUT (ordering blocked)'}.`);
    } catch (err) {
      const msg = extractFriendlyError(err, `Unable to update stock status for "${item.name}".`);
      setFoodListError(msg);
      showNotice(msg);
    } finally {
      setBusyFoodId(null);
    }
  };

  const handleQuickUpdateFoodPrepTime = async (item: FoodMenuItem, rawMinutes: string | number) => {
    setFoodListError('');
    const prepCheck = validatePrepTimeMinutes(rawMinutes);
    if (!prepCheck.valid) {
      const errMsg = prepCheck.error || 'Preparation time must be between 1 and 1440 minutes.';
      setFoodListError(`${item.name}: ${errMsg}`);
      showNotice(`${item.name}: ${errMsg}`);
      return;
    }
    setBusyFoodId(item.id);
    try {
      const ref = doc(db, 'food_menu', item.id);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        await updateDoc(ref, {
          prepTimeMinutes: prepCheck.minutes,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(
          ref,
          buildSanitizedFoodDocPayload(item, { prepTimeMinutes: prepCheck.minutes }),
          { merge: true }
        );
      }
      setInlineFoodPrepInputs((prev) => ({
        ...prev,
        [item.id]: String(prepCheck.minutes),
      }));
      await recordAdminAudit(
        'UPDATE_FOOD_PREP_TIME',
        `food_menu/${item.id}`,
        `Set ${item.name} prep time to ${prepCheck.minutes} min (${formatPrepTimeLabel(prepCheck.minutes)})`
      );
      showNotice(
        `"${item.name}" prep timing set to ${formatPrepTimeLabel(prepCheck.minutes)}.`
      );
    } catch (err) {
      const msg = extractFriendlyError(err, `Failed to update timing for "${item.name}".`);
      setFoodListError(msg);
      showNotice(msg);
    } finally {
      setBusyFoodId(null);
    }
  };

  const handleBulkApplyFoodPrepTime = async (targetCategory: string, rawMinutes: string | number) => {
    setFoodListError('');
    const prepCheck = validatePrepTimeMinutes(rawMinutes);
    if (!prepCheck.valid) {
      const msg = prepCheck.error || 'Enter a valid timing between 1 and 1440 minutes.';
      setFoodListError(msg);
      showNotice(msg);
      return;
    }
    const matchingItems = foodMenu.filter((item) => {
      if (targetCategory === 'ALL') return true;
      return getProductCategories(item).includes(targetCategory);
    });
    if (matchingItems.length === 0) {
      showNotice(`No active food items found under "${targetCategory}".`);
      return;
    }

    setBulkTimingSaving(true);
    try {
      const existingSnap = await getDocs(collection(db, 'food_menu'));
      const existingIds = new Set(existingSnap.docs.map((d) => d.id));
      const batch = writeBatch(db);
      for (const item of matchingItems) {
        const ref = doc(db, 'food_menu', item.id);
        if (existingIds.has(item.id)) {
          batch.update(ref, {
            prepTimeMinutes: prepCheck.minutes,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(
            ref,
            buildSanitizedFoodDocPayload(item, { prepTimeMinutes: prepCheck.minutes }),
            { merge: true }
          );
        }
      }
      await batch.commit();
      setInlineFoodPrepInputs((prev) => {
        const next = { ...prev };
        for (const item of matchingItems) {
          next[item.id] = String(prepCheck.minutes);
        }
        return next;
      });
      await recordAdminAudit(
        'BULK_FOOD_PREP_TIME',
        'food_menu',
        `Set ${matchingItems.length} item(s) in ${targetCategory} to ${prepCheck.minutes} min`
      );
      showNotice(
        `Updated ${matchingItems.length} ${targetCategory === 'ALL' ? 'food' : targetCategory} item(s) to ${formatPrepTimeLabel(prepCheck.minutes)}.`
      );
    } catch (err) {
      const msg = extractFriendlyError(err, 'Unable to apply category timing update.');
      setFoodListError(msg);
      showNotice(msg);
    } finally {
      setBulkTimingSaving(false);
    }
  };

  const handleDeleteFoodItem = async (item: FoodMenuItem) => {
    setFoodListError('');
    setBusyFoodId(item.id);
    const prevDeletedIds = settings.deletedFoodIds || [];
    try {
      await deleteDoc(doc(db, 'food_menu', item.id));
      const nextDeletedIds = Array.from(new Set([...prevDeletedIds, item.id])).slice(0, 200);
      await persistRestaurantSettings({ deletedFoodIds: nextDeletedIds });
      if (foodForm.id === item.id) {
        setFoodForm(createEmptyFoodForm());
      }
      setLastDeletedFood({ item, prevDeletedIds });
      await recordAdminAudit('DELETE_FOOD_ITEM', `food_menu/${item.id}`, `Deleted ${item.name}`);
      showNotice(`"${item.name}" deleted from the live website menu.`);
    } catch (err) {
      const msg = extractFriendlyError(err, `Unable to delete "${item.name}".`);
      setFoodListError(msg);
      showNotice(msg);
    } finally {
      setBusyFoodId(null);
    }
  };

  const handleUndoDeleteFood = async () => {
    if (!lastDeletedFood) return;
    const { item, prevDeletedIds } = lastDeletedFood;
    setFoodListError('');
    setBusyFoodId(item.id);
    try {
      await setDoc(doc(db, 'food_menu', item.id), buildSanitizedFoodDocPayload(item), {
        merge: true,
      });
      await persistRestaurantSettings({ deletedFoodIds: prevDeletedIds });
      setLastDeletedFood(null);
      await recordAdminAudit('RESTORE_FOOD_ITEM', `food_menu/${item.id}`, `Restored ${item.name}`);
      showNotice(`"${item.name}" restored to the live menu.`);
    } catch (err) {
      const msg = extractFriendlyError(err, `Unable to restore "${item.name}".`);
      setFoodListError(msg);
      showNotice(msg);
    } finally {
      setBusyFoodId(null);
    }
  };

  const handleStartEditCakeItem = (cake: CakeMenuItem) => {
    setCakeFormError('');
    setCakeListError('');
    setCakeForm({
      id: cake.id,
      name: cake.name,
      cakeType: cake.cakeType,
      categoriesCsv: getProductCategories(cake).join(', '),
      quantityLabel: cake.quantityLabel,
      originalPrice: cake.originalPrice,
      prepTimeMinutes: cake.prepTimeMinutes ? String(cake.prepTimeMinutes) : '60',
      priceUnit: cake.priceUnit || '',
      flavoursCsv: (cake.flavours || []).join(', '),
      notice: cake.notice || '',
      isPreOrderOnly: Boolean(cake.isPreOrderOnly),
      minAdvanceDays: cake.minAdvanceDays || 1,
      weightOptions: cake.weightOptions,
      orderableOnline: cake.orderableOnline,
      eligibleForAutoDiscount: cake.eligibleForAutoDiscount,
      description: cake.description || '',
      imageUrl: cake.imageUrl || '',
      imageDerivativeUrl: cake.imageDerivativeUrl || '',
      mediaId: cake.mediaId || '',
      available: cake.available,
      sortOrder: cake.sortOrder,
    });
    requestAnimationFrame(() => {
      cakeFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const handleCancelEditCakeItem = () => {
    setCakeFormError('');
    setCakeForm(createEmptyCakeForm());
  };

  const handleSaveCakeItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setCakeFormError('');
    setCakeListError('');
    const id =
      cakeForm.id.trim() ||
      cakeForm.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 100);
    if (!id || !cakeForm.name.trim()) {
      setCakeFormError('Please enter a valid cake name.');
      return;
    }
    const prepCheck = validatePrepTimeMinutes(cakeForm.prepTimeMinutes);
    if (!prepCheck.valid) {
      setCakeFormError(
        prepCheck.error || 'Enter a valid cake preparation time in minutes (1–1440).'
      );
      return;
    }
    const priceNum = Math.round(Number(cakeForm.originalPrice));
    if (!Number.isFinite(priceNum) || priceNum < 1 || priceNum > 100000) {
      setCakeFormError('Original price must be between ₹1 and ₹1,00,000.');
      return;
    }

    const flavours = cakeForm.flavoursCsv
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 12);
    const parsedCategories = cakeForm.categoriesCsv
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 6);

    setBusyCakeId(id);
    try {
      const existing = cakeMenu.find((c) => c.id === id);
      const payload = buildSanitizedCakeDocPayload(
        existing || {
          id,
          name: cakeForm.name.trim(),
          cakeType: cakeForm.cakeType,
          quantityLabel: cakeForm.quantityLabel.trim() || '1 cake',
          originalPrice: priceNum,
          orderableOnline: cakeForm.orderableOnline,
          eligibleForAutoDiscount: cakeForm.eligibleForAutoDiscount,
          available: cakeForm.available,
          sortOrder: cakeForm.sortOrder,
        },
        {
          id,
          name: cakeForm.name.trim().slice(0, 100),
          cakeType: cakeForm.cakeType,
          categories: parsedCategories.length > 0 ? parsedCategories : ['Cakes'],
          quantityLabel: (cakeForm.quantityLabel.trim() || '1 cake').slice(0, 60),
          originalPrice: priceNum,
          prepTimeMinutes: prepCheck.minutes,
          priceUnit: cakeForm.priceUnit.trim().slice(0, 40) || undefined,
          flavours,
          notice: cakeForm.notice.trim().slice(0, 200) || undefined,
          isPreOrderOnly: Boolean(cakeForm.isPreOrderOnly),
          minAdvanceDays: cakeForm.isPreOrderOnly
            ? Math.max(1, Math.min(30, Math.round(Number(cakeForm.minAdvanceDays) || 1)))
            : undefined,
          weightOptions: cakeForm.weightOptions,
          orderableOnline: Boolean(cakeForm.orderableOnline),
          eligibleForAutoDiscount: Boolean(cakeForm.eligibleForAutoDiscount),
          description: cakeForm.description.trim().slice(0, 400) || undefined,
          imageUrl: cakeForm.imageUrl.trim().slice(0, 1000) || undefined,
          imageDerivativeUrl: cakeForm.imageDerivativeUrl.trim().slice(0, 1000) || undefined,
          mediaId: cakeForm.mediaId.trim().slice(0, 128) || undefined,
          available: Boolean(cakeForm.available),
          sortOrder: Math.min(10000, Math.max(0, Math.round(Number(cakeForm.sortOrder) || 0))),
        }
      );

      await setDoc(doc(db, 'cake_menu', id), payload, { merge: true });

      const currentDeletedCakes = settings.deletedCakeIds || [];
      if (currentDeletedCakes.includes(id)) {
        await persistRestaurantSettings({
          deletedCakeIds: currentDeletedCakes.filter((dId) => dId !== id),
        });
      }

      const savedName = cakeForm.name.trim();
      setCakeForm(createEmptyCakeForm());
      await recordAdminAudit(
        existing ? 'UPDATE_CAKE_ITEM' : 'CREATE_CAKE_ITEM',
        `cake_menu/${id}`,
        `${existing ? 'Updated' : 'Created'} ${savedName} (${formatPrepTimeLabel(prepCheck.minutes)})`
      );
      showNotice(
        `Cake "${savedName}" saved (${formatPrepTimeLabel(prepCheck.minutes)} prep time).`
      );
    } catch (err) {
      const msg = extractFriendlyError(err, `Failed to save cake "${cakeForm.name}".`);
      setCakeFormError(msg);
      showNotice(msg);
    } finally {
      setBusyCakeId(null);
    }
  };

  const handleToggleCakeAvailability = async (cake: CakeMenuItem) => {
    setCakeListError('');
    setBusyCakeId(cake.id);
    const isCurrentlyOrderable = cake.available !== false && cake.soldOut !== true && !(cake.stockMode === 'limited' && (cake.stockQuantity ?? 0) <= 0);
    const nextAvailable = !isCurrentlyOrderable;
    const nextSoldOut = !nextAvailable;
    try {
      const ref = doc(db, 'cake_menu', cake.id);
      const snap = await getDoc(ref);
      const stockFix: Record<string, unknown> =
        nextAvailable && cake.stockMode === 'limited' && (cake.stockQuantity ?? 0) <= 0
          ? { stockMode: 'unlimited' }
          : {};
      if (snap.exists()) {
        await updateDoc(ref, {
          available: nextAvailable,
          soldOut: nextSoldOut,
          ...stockFix,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(
          ref,
          {
            ...buildSanitizedCakeDocPayload(cake, { available: nextAvailable }),
            soldOut: nextSoldOut,
            ...stockFix,
          },
          { merge: true }
        );
      }
      await recordAdminAudit(
        'TOGGLE_CAKE_STOCK',
        `cake_menu/${cake.id}`,
        `Set ${cake.name} status to ${nextAvailable ? 'Available' : 'Sold Out'}`
      );
      showNotice(`Cake "${cake.name}" is now ${nextAvailable ? 'AVAILABLE (customers can order)' : 'SOLD OUT (ordering blocked)'}.`);
    } catch (err) {
      const msg = extractFriendlyError(err, `Unable to update "${cake.name}".`);
      setCakeListError(msg);
      showNotice(msg);
    } finally {
      setBusyCakeId(null);
    }
  };

  const handleQuickUpdateCakePrepTime = async (cake: CakeMenuItem, rawMinutes: string | number) => {
    setCakeListError('');
    const prepCheck = validatePrepTimeMinutes(rawMinutes);
    if (!prepCheck.valid) {
      const msg = prepCheck.error || 'Preparation time must be between 1 and 1440 minutes.';
      setCakeListError(`${cake.name}: ${msg}`);
      showNotice(`${cake.name}: ${msg}`);
      return;
    }
    setBusyCakeId(cake.id);
    try {
      const ref = doc(db, 'cake_menu', cake.id);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        await updateDoc(ref, {
          prepTimeMinutes: prepCheck.minutes,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(
          ref,
          buildSanitizedCakeDocPayload(cake, { prepTimeMinutes: prepCheck.minutes }),
          { merge: true }
        );
      }
      setInlineCakePrepInputs((prev) => ({
        ...prev,
        [cake.id]: String(prepCheck.minutes),
      }));
      await recordAdminAudit(
        'UPDATE_CAKE_PREP_TIME',
        `cake_menu/${cake.id}`,
        `Set ${cake.name} prep time to ${prepCheck.minutes} min`
      );
      showNotice(`"${cake.name}" prep timing set to ${formatPrepTimeLabel(prepCheck.minutes)}.`);
    } catch (err) {
      const msg = extractFriendlyError(err, `Unable to update timing for "${cake.name}".`);
      setCakeListError(msg);
      showNotice(msg);
    } finally {
      setBusyCakeId(null);
    }
  };

  const handleDeleteCakeItem = async (cake: CakeMenuItem) => {
    setCakeListError('');
    setBusyCakeId(cake.id);
    const prevDeletedIds = settings.deletedCakeIds || [];
    try {
      await deleteDoc(doc(db, 'cake_menu', cake.id));
      const nextDeletedIds = Array.from(new Set([...prevDeletedIds, cake.id])).slice(0, 200);
      await persistRestaurantSettings({ deletedCakeIds: nextDeletedIds });
      if (cakeForm.id === cake.id) {
        setCakeForm(createEmptyCakeForm());
      }
      setLastDeletedCake({ cake, prevDeletedIds });
      await recordAdminAudit('DELETE_CAKE_ITEM', `cake_menu/${cake.id}`, `Deleted ${cake.name}`);
      showNotice(`Cake "${cake.name}" deleted from the live website catalog.`);
    } catch (err) {
      const msg = extractFriendlyError(err, `Unable to delete cake "${cake.name}".`);
      setCakeListError(msg);
      showNotice(msg);
    } finally {
      setBusyCakeId(null);
    }
  };

  const handleUndoDeleteCake = async () => {
    if (!lastDeletedCake) return;
    const { cake, prevDeletedIds } = lastDeletedCake;
    setCakeListError('');
    setBusyCakeId(cake.id);
    try {
      await setDoc(doc(db, 'cake_menu', cake.id), buildSanitizedCakeDocPayload(cake), {
        merge: true,
      });
      await persistRestaurantSettings({ deletedCakeIds: prevDeletedIds });
      setLastDeletedCake(null);
      await recordAdminAudit('RESTORE_CAKE_ITEM', `cake_menu/${cake.id}`, `Restored ${cake.name}`);
      showNotice(`Cake "${cake.name}" restored to the catalog.`);
    } catch (err) {
      const msg = extractFriendlyError(err, `Unable to restore cake "${cake.name}".`);
      setCakeListError(msg);
      showNotice(msg);
    } finally {
      setBusyCakeId(null);
    }
  };

  const handleAdminResetCustomerPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetPinTarget) return;
    setAdminCustomerPinError('');
    setAdminCustomerPinMsg('');
    const digits = adminCustomerPinInput.replace(/\D/g, '');
    if (digits.length !== 4) {
      setAdminCustomerPinError('Please enter a 4-digit password (0–9).');
      return;
    }
    setResettingCustomerPin(true);
    try {
      const headers = await getAdminApiAuthHeaders();
      const res = await fetch('/api/admin/customers/reset-pin', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          phone: resetPinTarget.phone,
          newPin: digits,
        }),
      });
      const parsed = await parseApiResponse<{
        reset?: boolean;
        phone?: string;
        name?: string;
        error?: string;
      }>(res);
      if (!parsed.isJson || !parsed.data || !res.ok || !parsed.data.reset) {
        setAdminCustomerPinError(
          parsed.data?.error ||
            buildUnexpectedApiResponseError(res, 'Unable to reset customer 4-digit password.')
        );
        return;
      }
      const confirmation = `4-digit password for ${resetPinTarget.name} (${resetPinTarget.phone}) updated to ${digits}. Share this temporary PIN with the customer.`;
      setAdminCustomerPinMsg(confirmation);
      setAdminCustomerPinInput('');
      setResetPinTarget(null);
      showNotice(`Password reset saved for ${resetPinTarget.name}.`);
    } catch (err) {
      setAdminCustomerPinError(
        extractFriendlyError(err, 'Unable to reset customer 4-digit password.')
      );
    } finally {
      setResettingCustomerPin(false);
    }
  };

  const handleCreateCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    setCouponError('');
    const code = sanitizeCouponCode(couponForm.code);
    if (code.length < 2) {
      setCouponError('Coupon code must be at least 2 letters or digits (A–Z, 0–9, _, -).');
      return;
    }
    const discountValue = Math.min(50000, Math.max(1, Math.round(Number(couponForm.discountValue) || 0)));
    if (couponForm.discountType === 'percentage' && discountValue > 100) {
      setCouponError('Percentage discount cannot exceed 100%.');
      return;
    }
    const minOrderAmount = Math.min(
      50000,
      Math.max(0, Math.round(Number(couponForm.minOrderAmount) || 0))
    );
    const usageLimit = Math.min(
      1000000,
      Math.max(0, Math.round(Number(couponForm.usageLimit) || 0))
    );

    const fromDate = couponForm.validFrom
      ? new Date(`${couponForm.validFrom}T00:00:00`)
      : new Date(Date.now() - 60000);
    const untilDate = couponForm.validUntil
      ? new Date(`${couponForm.validUntil}T23:59:59`)
      : new Date(Date.now() + 30 * 86400000);

    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(untilDate.getTime())) {
      setCouponError('Please select valid start and end dates for the coupon.');
      return;
    }
    if (untilDate < fromDate) {
      setCouponError('Valid Until date must be on or after Valid From date.');
      return;
    }

    const existing = allCoupons.find((c) => c.code === code);
    try {
      if (existing) {
        await updateDoc(doc(db, 'coupons', code), {
          discountType: couponForm.discountType,
          discountValue,
          minOrderAmount,
          validFrom: Timestamp.fromDate(fromDate),
          validUntil: Timestamp.fromDate(untilDate),
          usageLimit,
          active: couponForm.active,
          updatedAt: serverTimestamp(),
        });
        showNotice(`Coupon ${code} updated.`);
      } else {
        await setDoc(doc(db, 'coupons', code), {
          code,
          discountType: couponForm.discountType,
          discountValue,
          minOrderAmount,
          validFrom: Timestamp.fromDate(fromDate),
          validUntil: Timestamp.fromDate(untilDate),
          usageLimit,
          usedCount: 0,
          active: couponForm.active,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        showNotice(`Coupon ${code} created and ready for customers.`);
      }
      setCouponForm((prev) => ({ ...prev, code: '' }));
    } catch (err) {
      setCouponError(
        err instanceof Error ? err.message : `Unable to save coupon ${code}.`
      );
    }
  };

  const handleToggleCoupon = async (coupon: CouponRecord) => {
    try {
      await updateDoc(doc(db, 'coupons', coupon.code), {
        active: !coupon.active,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `coupons/${coupon.code}`);
    }
  };

  const handleDeleteCoupon = async (code: string) => {
    try {
      await deleteDoc(doc(db, 'coupons', code));
      showNotice(`Coupon ${code} deleted.`);
      await recordAdminAudit('DELETE_COUPON', `coupons/${code}`, `Deleted coupon ${code}`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `coupons/${code}`);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await persistRestaurantSettings({
        whatsappNumber: settingsForm.whatsappNumber,
        contactPhone: settingsForm.contactPhone,
        contactEmail: settingsForm.contactEmail,
        defaultPrepMinutes: settingsForm.defaultPrepMinutes,
        prepCalculationMethod: settingsForm.prepCalculationMethod,
        prepBufferMinutes: settingsForm.prepBufferMinutes,
        deliveryCharge: settingsForm.deliveryCharge,
        handlingCharge: settingsForm.handlingCharge,
        autoDiscountPerItem: settingsForm.autoDiscountPerItem,
        isAcceptingOrders: settingsForm.isAcceptingOrders,
        checkoutNoticeEnabled: settingsForm.checkoutNoticeEnabled,
        checkoutNoticeHeading: settingsForm.checkoutNoticeHeading,
        checkoutNoticeBody: settingsForm.checkoutNoticeBody,
        collectionNotice: settingsForm.collectionNotice,
        studioPhone: settingsForm.studioPhone,
        studioEmail: settingsForm.studioEmail,
        studioInstagram: settingsForm.studioInstagram,
      });
      await recordAdminAudit(
        'UPDATE_SETTINGS',
        'restaurant_settings/config',
        'Updated restaurant operational & Pixel Craft Studio contact settings'
      );
      showNotice('Restaurant settings saved.');
    } catch (err) {
      const msg = extractFriendlyError(err, 'Unable to save restaurant settings.');
      showNotice(msg);
    }
  };

  const handleMasterToggleRestaurantStatus = async (nextOpen: boolean) => {
    if (togglingRestaurantStatus || !user || !isAdmin) return;
    setTogglingRestaurantStatus(true);
    try {
      await persistRestaurantSettings({ isAcceptingOrders: nextOpen });
      setSettingsForm((prev) => ({ ...prev, isAcceptingOrders: nextOpen }));
      await recordAdminAudit(
        nextOpen ? 'MASTER_RESTAURANT_OPEN' : 'MASTER_RESTAURANT_CLOSE',
        'restaurant_settings/config',
        nextOpen
          ? 'Master switch opened ZAIKORA KITCHENS globally across all devices'
          : 'Master switch closed ZAIKORA KITCHENS globally across all devices'
      );
      showNotice(
        nextOpen
          ? 'Restaurant is now OPEN — ordering is live across all customer devices.'
          : 'Restaurant is now CLOSED — all ordering and payments are blocked globally.'
      );
    } catch (err) {
      const msg = extractFriendlyError(err, 'Unable to toggle restaurant status.');
      showNotice(msg);
    } finally {
      setTogglingRestaurantStatus(false);
    }
  };

  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    const uid = newAdminUid.trim();
    if (!uid || !newAdminName.trim()) return;
    try {
      const adminRef = doc(db, 'admins', uid);
      const existingSnap = await getDoc(adminRef);
      if (existingSnap.exists()) {
        await updateDoc(adminRef, {
          name: newAdminName.trim().slice(0, 100),
          phone: newAdminPhone.trim().slice(0, 20),
          role: newAdminRole,
          active: true,
        });
      } else {
        await setDoc(adminRef, {
          uid,
          name: newAdminName.trim().slice(0, 100),
          phone: newAdminPhone.trim().slice(0, 20),
          role: newAdminRole,
          active: true,
          createdAt: serverTimestamp(),
        });
      }
      setNewAdminUid('');
      setNewAdminName('');
      setNewAdminPhone('');
      showNotice(`Admin access granted to ${uid}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `admins/${uid}`);
    }
  };

  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  const handlePhotoUpload = async (
    file: File,
    category: MediaCategory,
    displayLabel: string,
    onResult: (result: { imageUrl: string; imageDerivativeUrl: string; mediaId: string }) => void
  ) => {
    if (!user) return;
    setUploadingPhoto(true);
    setUploadProgress(2);
    try {
      const asset = await uploadMediaToFirebaseStorage({
        file,
        displayLabel: displayLabel.trim() || file.name.replace(/\.[^.]+$/, ''),
        mediaCategory: category,
        uploadedByUid: user.uid,
        getAdminApiAuthHeaders,
        onProgress: (pct) => setUploadProgress(pct),
      });
      onResult({
        imageUrl: asset.downloadUrl,
        imageDerivativeUrl: asset.derivativeUrl || '',
        mediaId: asset.mediaId,
      });
      await recordAdminAudit(
        'UPLOAD_IMAGE',
        `media_library/${asset.mediaId}`,
        `Uploaded ${asset.fileFormat} (${file.size} bytes) to Firebase Storage`
      );
      showNotice('Photograph verified & saved permanently to Firebase Storage and Media Library.');
    } catch (err) {
      showNotice(
        err instanceof Error
          ? `Photo upload failed: ${err.message}`
          : 'Photo upload failed.'
      );
    } finally {
      setUploadingPhoto(false);
      setUploadProgress(0);
    }
  };

  const exportCsvReport = () => {
    const header = ['OrderID', 'Date', 'Customer', 'Phone', 'Fulfillment', 'Status', 'PaymentStatus', 'FinalAmount'];
    const rows = filteredReportsOrders.map((o) => [
      o.orderId,
      formatDateTime(o.createdAt).replace(/,/g, ''),
      o.customerName.replace(/,/g, ' '),
      o.customerPhone,
      o.fulfillmentType,
      o.status,
      o.paymentStatus,
      String(o.finalAmount),
    ]);
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `zaikora_orders_report_${Date.now()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  // Backend-Verified Admin Authentication Gate (No Email / Google / Plaintext Passwords in Browser)
  if (!isAdmin) {
    return (
      <div className="min-h-[75vh] flex items-center justify-center px-4 py-12 bg-[#FAFAFA]">
        <div className="max-w-md w-full bg-white border border-zinc-200 rounded-2xl overflow-hidden shadow-sm">
          <div className="bg-[#0A0A0B] text-white p-7 text-center border-b border-zinc-800">
            <BrandLogo className="h-20 w-auto mx-auto mb-3" />
            <h1 className="text-xl font-bold tracking-tight">{BRAND_NAME} Admin Panel</h1>
            <p className="text-xs tracking-widest text-[#E88D14] mt-1">
              {authMode === 'owner' ? 'AUTHORISED ADMIN ACCESS' : 'ACCOUNTS & CA PORTAL ACCESS'}
            </p>
          </div>

          <div className="px-7 pt-5">
            <div className="grid grid-cols-2 gap-1.5 bg-zinc-100 p-1 rounded-lg text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('owner');
                  setAdminAuthError('');
                  setAdminCybercrimeWarning('');
                }}
                className={`py-2 rounded-md transition-colors ${
                  authMode === 'owner'
                    ? 'bg-white text-zinc-900 shadow-sm'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                Owner / Admin Key
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('team');
                  setAdminAuthError('');
                  setAdminCybercrimeWarning('');
                }}
                className={`py-2 rounded-md transition-colors ${
                  authMode === 'team'
                    ? 'bg-white text-zinc-900 shadow-sm'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                Staff / CA Sign-In
              </button>
            </div>
          </div>

          {authMode === 'owner' ? (
            <form onSubmit={handleAdminUnlock} className="p-7 space-y-4">
              {adminAuthError && (
                <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 space-y-1.5">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span className="font-medium">{adminAuthError}</span>
                  </div>
                  {adminCybercrimeWarning && (
                    <p className="pl-6 text-[11px] font-semibold text-red-900">
                      {adminCybercrimeWarning}
                    </p>
                  )}
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="admin-password" className="block text-xs font-semibold text-zinc-700">
                    Admin Password *
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowAdminPassword((p) => !p)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#D97706] hover:underline"
                  >
                    {showAdminPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    <span>{showAdminPassword ? 'Hide' : 'Show'}</span>
                  </button>
                </div>
                <div className="flex items-center border border-zinc-300 rounded-lg overflow-hidden focus-within:border-[#E88D14]">
                  <span className="pl-3.5 text-zinc-400">
                    <Lock className="w-4 h-4" />
                  </span>
                  <input
                    id="admin-password"
                    type={showAdminPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="Enter admin password"
                    className="flex-1 px-3 py-2.5 text-sm bg-white text-zinc-900 placeholder:text-zinc-400 focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={unlockingAdmin}
                className="w-full py-3 px-4 bg-[#E88D14] text-black font-semibold text-sm rounded-lg hover:bg-[#f39c25] transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
              >
                <Lock className="w-4 h-4" />
                <span>{unlockingAdmin ? 'Verifying...' : 'Open Admin Dashboard'}</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleAccountingTeamUnlock} className="p-7 space-y-4">
              {adminAuthError && (
                <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 space-y-1.5">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span className="font-medium">{adminAuthError}</span>
                  </div>
                  {adminCybercrimeWarning && (
                    <p className="pl-6 text-[11px] font-semibold text-red-900">
                      {adminCybercrimeWarning}
                    </p>
                  )}
                </div>
              )}

              <div>
                <label htmlFor="team-email" className="block text-xs font-semibold text-zinc-700 mb-1.5">
                  Staff / CA Login Email or Username *
                </label>
                <input
                  id="team-email"
                  type="text"
                  autoComplete="username"
                  required
                  value={teamEmail}
                  onChange={(e) => setTeamEmail(e.target.value)}
                  placeholder="ca@firm.in or accounts@zaikora.in"
                  className="w-full px-3 py-2.5 border border-zinc-300 rounded-lg text-sm bg-white text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-[#E88D14]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="team-password" className="block text-xs font-semibold text-zinc-700">
                    Portal Password *
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowAdminPassword((p) => !p)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#D97706] hover:underline"
                  >
                    {showAdminPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    <span>{showAdminPassword ? 'Hide' : 'Show'}</span>
                  </button>
                </div>
                <div className="flex items-center border border-zinc-300 rounded-lg overflow-hidden focus-within:border-[#E88D14]">
                  <span className="pl-3.5 text-zinc-400">
                    <Lock className="w-4 h-4" />
                  </span>
                  <input
                    id="team-password"
                    type={showAdminPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={teamPassword}
                    onChange={(e) => setTeamPassword(e.target.value)}
                    placeholder="Enter portal password"
                    className="flex-1 px-3 py-2.5 text-sm bg-white text-zinc-900 placeholder:text-zinc-400 focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={unlockingAdmin}
                className="w-full py-3 px-4 bg-[#E88D14] text-black font-semibold text-sm rounded-lg hover:bg-[#f39c25] transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
              >
                <Landmark className="w-4 h-4" />
                <span>{unlockingAdmin ? 'Signing In...' : 'Open Business Accounts & CA Portal'}</span>
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  // Scoped Accounting Staff & Chartered Accountant Reviewer Portal
  // Strictly isolated from customer PII, orders, menu edits, coupons, and Store Open/Close control.
  if (!isOperationalAdmin) {
    const portalLabel =
      adminRole === 'ca_reviewer'
        ? 'CHARTERED ACCOUNTANT REVIEW PORTAL (READ-ONLY + VERIFICATION)'
        : 'ACCOUNTING STAFF PORTAL';

    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="bg-[#0A0A0B] text-white rounded-2xl border border-zinc-800 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <BrandLogo className="h-14 w-auto" />
            <div>
              <p className="text-xs font-medium tracking-widest text-[#E88D14]">
                {BRAND_NAME} · {portalLabel}
              </p>
              <h1 className="text-xl sm:text-2xl font-bold">Business Accounts & GST</h1>
              <p className="text-xs text-zinc-400 mt-0.5">
                Signed in as {adminRecord?.name || 'Accounting User'} · Role: {adminRole}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            <AdminWakeLockControl
              enabled={wakeLock.enabled}
              status={wakeLock.status}
              statusLabel={wakeLock.statusLabel}
              reason={wakeLock.reason}
              onToggle={wakeLock.toggleEnabled}
            />
            <button
              type="button"
              onClick={handleAdminLogout}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-red-400 hover:text-red-300 transition-colors text-xs font-semibold"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Logout</span>
            </button>
          </div>
        </div>

        <BusinessAccountsModule
          role={adminRole || 'ca_reviewer'}
          foodMenu={foodMenu}
          cakeMenu={cakeMenu}
          getAdminApiAuthHeaders={getAdminApiAuthHeaders}
        />
      </div>
    );
  }

  const displayedOrders =
    ordersViewMode === 'deleted'
      ? deletedOrders
      : statusFilter === 'All'
        ? activeOrders
        : activeOrders.filter((o) => o.status === statusFilter);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      {/* Admin Header */}
      <div className="bg-[#0A0A0B] text-white rounded-2xl border border-zinc-800 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <BrandLogo className="h-14 w-auto" />
          <div>
            <p className="text-xs font-medium tracking-widest text-[#E88D14]">
              {BRAND_NAME} · ADMIN DASHBOARD
            </p>
            <h1 className="text-xl sm:text-2xl font-bold">Kitchen & Store Operations</h1>
            <p className="text-xs text-zinc-400 mt-0.5">
              Authorised Session ({adminRecord?.name || 'ZAIKORA Admin'})
            </p>
          </div>
        </div>

        <div className="flex flex-col items-start lg:items-end gap-2.5 text-xs">
          <AdminWakeLockControl
            enabled={wakeLock.enabled}
            status={wakeLock.status}
            statusLabel={wakeLock.statusLabel}
            reason={wakeLock.reason}
            onToggle={wakeLock.toggleEnabled}
          />

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={handleEnableSound}
              data-testid="admin-enable-sound-btn"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-semibold transition-colors ${
                soundState === 'running'
                  ? 'border-emerald-700 bg-emerald-950/60 text-emerald-300'
                  : soundState === 'blocked'
                  ? 'border-red-500 bg-red-950 text-red-200 hover:bg-red-900'
                  : soundState === 'unsupported'
                  ? 'border-zinc-700 bg-zinc-900 text-zinc-400'
                  : 'border-amber-600 bg-amber-950/60 text-amber-200 hover:bg-amber-900/70'
              }`}
            >
              {soundState === 'running' ? (
                <Volume2 className="w-3.5 h-3.5" />
              ) : (
                <VolumeX className="w-3.5 h-3.5" />
              )}
              <span>
                {soundState === 'running'
                  ? 'Notification Sound Active'
                  : soundState === 'blocked'
                  ? 'Sound Blocked — Enable Notification Sound'
                  : soundState === 'unsupported'
                  ? 'Sound Not Supported'
                  : 'Enable Notification Sound'}
              </span>
            </button>

            {connectionState !== 'online' && (
              <span
                data-testid="admin-connection-status"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-semibold ${
                  connectionState === 'offline'
                    ? 'border-red-600 bg-red-950/80 text-red-200'
                    : 'border-amber-600 bg-amber-950/70 text-amber-200'
                }`}
              >
                {connectionState === 'offline' ? (
                  <WifiOff className="w-3.5 h-3.5" />
                ) : (
                  <Wifi className="w-3.5 h-3.5 animate-pulse" />
                )}
                <span>
                  {connectionState === 'offline'
                    ? 'Offline — Will Auto-Reconnect'
                    : 'Reconnecting & Checking Orders...'}
                </span>
              </span>
            )}

            {notifPermission === 'default' && (
              <button
                type="button"
                onClick={handleRequestNotifications}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-[#E88D14] hover:text-[#E88D14] transition-colors font-semibold"
              >
                <Bell className="w-3.5 h-3.5" />
                <span>Enable Browser Alerts</span>
              </button>
            )}

            <Link
              to="/admin/security"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-[#E88D14] hover:text-[#E88D14] transition-colors font-semibold"
            >
              <Shield className="w-3.5 h-3.5 text-[#E88D14]" />
              <span>Security Centre</span>
              {unreadSecurityAlerts > 0 && (
                <span className="ml-0.5 px-1.5 py-0.2 rounded bg-red-600 text-white text-[10px] font-mono tabular-nums">
                  {unreadSecurityAlerts}
                </span>
              )}
            </Link>

            <span
              className={`px-3 py-1.5 rounded-lg border ${
                serverConfig.razorpayConfigured
                  ? 'border-emerald-700 bg-emerald-950/60 text-emerald-300'
                  : 'border-amber-700 bg-amber-950/60 text-amber-300'
              }`}
            >
              Razorpay:{' '}
              {serverConfig.razorpayConfigured
                ? serverConfig.razorpayMode === 'live'
                  ? 'Live Ready'
                  : serverConfig.razorpayMode === 'test'
                  ? 'Test Mode'
                  : 'Configured'
                : serverConfig.razorpayMode === 'test' && serverConfig.isProductionEnv
                ? 'Test Blocked in Prod'
                : 'Keys Needed'}
            </span>
            <button
              type="button"
              onClick={handleAdminLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-red-400 hover:text-red-300 transition-colors font-semibold"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Logout</span>
            </button>
          </div>
        </div>
      </div>

      {/* Central Master Restaurant Open/Close Switch */}
      <section
        aria-label="Master Restaurant Control"
        data-testid="master-restaurant-control"
        className={`rounded-2xl border-2 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
          settings.isAcceptingOrders
            ? 'bg-emerald-50/80 border-emerald-500/70 text-zinc-900'
            : 'bg-red-50 border-red-500 text-zinc-900'
        }`}
      >
        <div className="flex items-start sm:items-center gap-3.5">
          <div
            className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
              settings.isAcceptingOrders
                ? 'bg-emerald-600 text-white'
                : 'bg-red-600 text-white'
            }`}
          >
            <Power className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold tracking-widest uppercase text-zinc-600">
                Master Restaurant Control
              </span>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-xs font-bold tracking-wide uppercase ${
                  settings.isAcceptingOrders
                    ? 'bg-emerald-600 text-white'
                    : 'bg-red-600 text-white'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-white" />
                <span>{settings.isAcceptingOrders ? 'OPEN · ACCEPTING ORDERS' : 'CLOSED · ORDERING DISABLED'}</span>
              </span>
            </div>
            <p className="text-xs sm:text-sm text-zinc-700">
              {settings.isAcceptingOrders
                ? 'Customers on desktop & mobile can browse menus, add items, and place paid orders. Existing orders remain active.'
                : 'Menu remains browsable, but Add to Cart, quantity controls, Checkout, new orders, and Razorpay payments are locked globally. Existing active orders continue normally.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={togglingRestaurantStatus}
            onClick={() => handleMasterToggleRestaurantStatus(!settings.isAcceptingOrders)}
            data-testid="master-restaurant-toggle-btn"
            className={`min-h-[44px] px-5 py-2.5 rounded-xl font-bold text-xs sm:text-sm transition-colors disabled:opacity-60 inline-flex items-center gap-2 whitespace-nowrap ${
              settings.isAcceptingOrders
                ? 'bg-red-600 text-white hover:bg-red-700'
                : 'bg-emerald-600 text-white hover:bg-emerald-700'
            }`}
          >
            <Power className="w-4 h-4" />
            <span>
              {togglingRestaurantStatus
                ? 'Updating Status...'
                : settings.isAcceptingOrders
                ? 'Close Restaurant'
                : 'Open Restaurant'}
            </span>
          </button>
        </div>
      </section>

      {/* Prominent Continuous Incoming Paid-Order Verification Panel */}
      {unacceptedOrders.length > 0 && (
        <section
          aria-live="assertive"
          className="bg-amber-50 border-2 border-[#E88D14] rounded-2xl p-5 sm:p-6 space-y-4 shadow-lg"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-amber-200">
            <div className="flex items-center gap-3">
              <div
                className={`w-10 h-10 rounded-full bg-[#E88D14] text-black flex items-center justify-center shrink-0 ${
                  unacknowledgedOrders.length > 0 ? 'animate-pulse' : ''
                }`}
              >
                <BellRing className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-bold text-zinc-900">
                  {unacceptedOrders.length} Paid{' '}
                  {unacceptedOrders.length === 1 ? 'Order' : 'Orders'} — Pending Admin Approval
                </h2>
                <p className="text-xs text-zinc-700">
                  {unacknowledgedOrders.length === 0
                    ? 'Bell silenced (acknowledged). Please Accept or Reject pending orders above.'
                    : soundState === 'running'
                    ? 'Bell alert repeats every 15 seconds until acknowledged, accepted, or rejected.'
                    : 'Your browser paused automatic audio playback. Click Enable Notification Sound to start ringing.'}
                  {missedOrdersFoundCount > 0
                    ? ` · ${missedOrdersFoundCount} missed order(s) found after reconnecting.`
                    : ''}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {unacknowledgedOrders.length > 1 && (
                <button
                  type="button"
                  onClick={() => acknowledgeAllOrders(unacknowledgedOrders.map((o) => o.orderId))}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-white border border-amber-400 text-amber-950 text-xs font-bold rounded-lg hover:bg-amber-100 transition-colors"
                >
                  <Bell className="w-3.5 h-3.5" />
                  <span>Acknowledge All ({unacknowledgedOrders.length})</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void checkMissedOrdersNow()}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-white border border-zinc-300 text-zinc-800 text-xs font-semibold rounded-lg hover:bg-zinc-50 transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Check Missed</span>
              </button>

              {soundState !== 'running' && (
                <button
                  type="button"
                  onClick={handleEnableSound}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-red-600 text-white text-xs font-bold rounded-lg hover:bg-red-700 transition-colors"
                >
                  <Volume2 className="w-4 h-4" />
                  <span>Enable Notification Sound</span>
                </button>
              )}
            </div>
          </div>

          <div className="space-y-3">
            {unacceptedOrders.map((order) => {
              const fetchedItems = unacceptedOrderItems[order.orderId] || orderItemsCache[order.orderId];
              const isRejectingOpen = rejectTargetOrderId === order.orderId;
              const isBusy =
                Boolean(acceptingOrderIds[order.orderId]) ||
                Boolean(rejectingOrderIds[order.orderId]);

              return (
                <div
                  key={order.orderId}
                  className="bg-white border border-amber-300 rounded-xl p-4 sm:p-5 space-y-3 shadow-xs"
                >
                  {order.reviewFlagged && (
                    <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-900 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-bold">
                          Review Warning — Flagged for Manual Kitchen Verification
                          {typeof order.suspiciousScore === 'number'
                            ? ` (Risk Score: ${order.suspiciousScore}/100)`
                            : ''}
                        </p>
                        {order.reviewFlagReason && (
                          <p className="mt-0.5 text-red-800">{order.reviewFlagReason}</p>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                    <div className="space-y-2 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-bold text-zinc-900 bg-zinc-100 px-2 py-0.5 rounded">
                          {order.orderId}
                        </span>
                        <span className="font-semibold text-zinc-900">{order.customerName}</span>
                        <span className="font-mono text-zinc-600">{order.customerPhone}</span>
                        {order.customerEmail && (
                          <span className="text-zinc-500">{order.customerEmail}</span>
                        )}
                        <span className="px-2 py-0.5 rounded font-semibold uppercase text-[11px] bg-emerald-100 text-emerald-900">
                          Payment: {order.paymentStatus}
                        </span>
                        {order.razorpayPaymentId && (
                          <span className="font-mono text-[11px] text-zinc-600">
                            Txn: {order.razorpayPaymentId}
                          </span>
                        )}
                        <span className="text-[11px] text-zinc-500">
                          {formatDateTime(order.createdAt)}
                        </span>
                      </div>

                      <div className="text-xs text-zinc-700">
                        <div className="flex flex-wrap items-center gap-2 mb-1">
                          <p className="font-semibold text-zinc-900">Items &amp; Quantities:</p>
                          {order.hasPreOrderItems && order.preOrderDatesSummary && (
                            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-950 border border-amber-300 text-[11px] font-bold">
                              PRE-ORDER: {order.preOrderDatesSummary}
                            </span>
                          )}
                        </div>
                        {fetchedItems && fetchedItems.length > 0 ? (
                          <ul className="space-y-0.5 pl-1">
                            {fetchedItems.map((it) => (
                              <li key={it.id} className="flex items-center justify-between max-w-md gap-3">
                                <span>
                                  {it.quantity} × {it.name}
                                  {it.selectedWeightLabel ? ` (${it.selectedWeightLabel})` : ''}
                                  {it.selectedFlavour ? ` · ${it.selectedFlavour}` : ''}
                                  {it.scheduledDeliveryDate
                                    ? ` · Delivery: ${formatDeliveryDateDisplay(it.scheduledDeliveryDate)}`
                                    : ''}
                                </span>
                                <span className="font-mono tabular-nums text-zinc-900 shrink-0">
                                  {formatRupees(it.lineTotal)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <span>{order.itemsPreview || `${order.totalItemCount} item(s)`}</span>
                        )}
                      </div>

                      {(order.spiceLevelLabel || order.cookingInstructions) && (
                        <div className="p-2.5 bg-amber-50 border border-amber-300 rounded-lg text-xs space-y-1">
                          <p className="font-bold text-amber-950 flex items-center gap-1.5">
                            <Flame className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                            <span>Cooking Preferences</span>
                          </p>
                          {order.spiceLevelLabel && (
                            <p className="text-amber-900">
                              <span className="font-semibold">Spice Level:</span>{' '}
                              <span className="inline-block px-1.5 py-0.5 bg-amber-200/80 text-amber-950 font-bold rounded text-[11px]">
                                {order.spiceLevelLabel}
                              </span>
                            </p>
                          )}
                          {order.cookingInstructions && (
                            <p className="text-amber-950 font-medium break-words">
                              <span className="font-bold">Special Instructions:</span>{' '}
                              {order.cookingInstructions}
                            </p>
                          )}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-600">
                        <span>
                          Total Paid:{' '}
                          <strong className="text-sm font-mono tabular-nums text-zinc-900">
                            {formatRupees(order.finalAmount)}
                          </strong>{' '}
                          {Array.isArray(order.appliedCharges) && order.appliedCharges.length > 0
                            ? `(${order.appliedCharges
                                .map((c) =>
                                  `${c.name}: ${c.isFree ? 'FREE' : formatRupees(c.calculatedAmount)}`
                                )
                                .join(', ')})`
                            : `(Delivery ${formatRupees(order.deliveryCharge)}, Packaging ${formatRupees(order.handlingCharge)})`}
                        </span>
                        <span>
                          <strong>
                            {order.fulfillmentType === 'delivery' ? 'Delivery' : 'Self-Collection'}
                            {order.deliveryLocationName ? ` · ${order.deliveryLocationName}` : ''}
                            {order.deliveryMode
                              ? ` (${formatDeliveryModeLabel(order.deliveryMode)})`
                              : ''}
                            :
                          </strong>{' '}
                          {order.deliveryAddressSummary}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {!acknowledgedOrderIds.has(order.orderId) ? (
                        <button
                          type="button"
                          onClick={() => acknowledgeOrder(order.orderId)}
                          data-testid={`acknowledge-order-${order.orderId}`}
                          className="px-3.5 py-2.5 bg-amber-100 border border-amber-400 text-amber-950 font-bold text-xs sm:text-sm rounded-xl hover:bg-amber-200 transition-colors whitespace-nowrap flex items-center justify-center gap-1.5"
                        >
                          <Bell className="w-4 h-4" />
                          <span>Acknowledge</span>
                        </button>
                      ) : (
                        <span className="px-3 py-2 bg-zinc-100 border border-zinc-200 text-zinc-600 font-semibold text-xs rounded-xl whitespace-nowrap">
                          Acknowledged
                        </span>
                      )}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleAcceptOrder(order)}
                        className="px-5 py-2.5 bg-emerald-600 text-white font-bold text-xs sm:text-sm rounded-xl hover:bg-emerald-700 transition-colors whitespace-nowrap disabled:opacity-60 flex items-center justify-center gap-2 shadow-sm"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>
                          {acceptingOrderIds[order.orderId] ? 'Accepting...' : 'ACCEPT ORDER'}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          clearOrderActionError();
                          if (isRejectingOpen) {
                            setRejectTargetOrderId(null);
                          } else {
                            setRejectTargetOrderId(order.orderId);
                            setRejectReasonInput('');
                          }
                        }}
                        className="px-4 py-2.5 bg-white border border-red-300 text-red-700 font-bold text-xs sm:text-sm rounded-xl hover:bg-red-50 transition-colors whitespace-nowrap disabled:opacity-60 flex items-center justify-center gap-1.5"
                      >
                        <XCircle className="w-4 h-4" />
                        <span>{isRejectingOpen ? 'Cancel' : 'REJECT ORDER'}</span>
                      </button>
                    </div>
                  </div>

                  {isRejectingOpen && (
                    <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl space-y-2.5">
                      <p className="text-xs font-bold text-red-950">
                        Reject Order &amp; Initiate Full Razorpay Refund ({formatRupees(order.finalAmount)})
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          'Item currently out of stock',
                          'Kitchen unable to fulfil right now',
                          'Duplicate or suspicious order flagged on review',
                          'Delivery location currently not serviceable',
                        ].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setRejectReasonInput(preset)}
                            className="px-2.5 py-1 bg-white border border-red-200 rounded-md text-[11px] font-medium text-red-900 hover:bg-red-100"
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={rejectReasonInput}
                          onChange={(e) => setRejectReasonInput(e.target.value)}
                          placeholder="Enter mandatory rejection reason (shown to customer)..."
                          maxLength={290}
                          className="flex-1 px-3 py-2 bg-white border border-red-300 rounded-lg text-xs"
                        />
                        <button
                          type="button"
                          disabled={isBusy || rejectReasonInput.trim().length < 3}
                          onClick={() => handleRejectOrder(order, rejectReasonInput)}
                          className="px-4 py-2 bg-red-700 text-white text-xs font-bold rounded-lg hover:bg-red-800 disabled:opacity-50 whitespace-nowrap"
                        >
                          {rejectingOrderIds[order.orderId]
                            ? 'Processing Refund...'
                            : 'Confirm Reject & Refund'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {orderActionError && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-xs sm:text-sm text-red-900 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <span>
              <strong className="font-mono">{orderActionError.orderId}:</strong>{' '}
              {orderActionError.message}
            </span>
          </div>
          <button
            type="button"
            onClick={clearOrderActionError}
            className="text-xs font-semibold text-red-800 underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {actionMsg && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>{actionMsg}</span>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-2 border-b border-zinc-200">
        {(() => {
          const alertStockCount = [...foodMenu, ...cakeMenu].filter((item) => {
            const c = getInventoryStatusMeta(item).code;
            return c === 'LOW_STOCK' || c === 'SOLD_OUT';
          }).length;
          return [
            { id: 'overview', label: 'Overview', icon: BarChart3, badge: 0 },
            { id: 'orders', label: `Orders (${activeOrders.length})`, icon: ClipboardList, badge: 0 },
            { id: 'accounts', label: 'Business Accounts & GST', icon: Landmark, badge: 0 },
            { id: 'inventory', label: 'Inventory / Stock', icon: Boxes, badge: alertStockCount },
            { id: 'food', label: 'Food Menu', icon: UtensilsCrossed, badge: 0 },
            { id: 'cakes', label: 'Cakes', icon: Cake, badge: 0 },
            { id: 'media', label: `Media Library (${mediaLibrary.length})`, icon: ImageIcon, badge: 0 },
            { id: 'advertisements', label: 'Advertisement Management', icon: Megaphone, badge: 0 },
            { id: 'offers', label: 'Automatic Offers', icon: Gift, badge: 0 },
            { id: 'coupons', label: 'Coupons', icon: Tag, badge: 0 },
            { id: 'charges', label: 'Charges & Fees', icon: Receipt, badge: 0 },
            { id: 'delivery', label: 'Delivery Management', icon: Truck, badge: 0 },
            { id: 'customers', label: 'Customers', icon: Users, badge: 0 },
            { id: 'reports', label: 'Reports & Settings', icon: Settings, badge: 0 },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as AdminTab)}
                className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-[#0A0A0B] text-white'
                    : 'bg-white border border-zinc-200 text-zinc-700 hover:border-zinc-400'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
                {tab.badge > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-500 text-black text-[10px] font-mono font-bold">
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          });
        })()}
      </div>

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
            {[
              { label: 'Total Orders', value: metrics.totalOrders },
              { label: "Today's Orders", value: metrics.todayOrders },
              { label: 'Pending Orders', value: metrics.pendingOrders },
              { label: 'Completed Orders', value: metrics.completedOrders },
              { label: 'Cancelled Orders', value: metrics.cancelledOrders },
              { label: 'Total Revenue', value: formatRupees(metrics.totalRevenue) },
              { label: "Today's Revenue", value: formatRupees(metrics.todayRevenue) },
              { label: 'Successful Payments', value: metrics.successfulPayments },
              { label: 'Pending Payments', value: metrics.pendingPayments },
              { label: 'Failed Payments', value: metrics.failedPayments },
            ].map((kpi) => (
              <div
                key={kpi.label}
                className="bg-white border border-zinc-200 rounded-xl p-5 space-y-1.5"
              >
                <p className="text-xs text-zinc-500 font-medium">{kpi.label}</p>
                <p className="text-2xl font-bold font-mono tabular-nums text-zinc-900">
                  {kpi.value}
                </p>
              </div>
            ))}
          </div>

          <div className="bg-white border border-zinc-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#D97706]" />
                <p className="text-sm font-bold text-zinc-900">
                  Kitchen Prep &amp; High-Demand Delivery Timings
                </p>
              </div>
              <p className="text-xs text-zinc-600">
                Change preparation time per dish (10 min for Dessert Corner, 1 hr for Chicken Biryani, or 2–5 hrs during high demand) in Food Menu &amp; Orders.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setFoodCategoryFilter('Desserts');
                  setActiveTab('food');
                }}
                className="px-3.5 py-2 bg-[#0A0A0B] text-white text-xs font-semibold rounded-lg hover:bg-zinc-800"
              >
                Dessert Corner Timings (10 min)
              </button>
              <button
                type="button"
                onClick={() => {
                  setFoodCategoryFilter('All');
                  setActiveTab('food');
                }}
                className="px-3.5 py-2 bg-[#E88D14] text-black text-xs font-semibold rounded-lg"
              >
                Manage Food Menu &amp; Timings
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('orders')}
                className="px-3.5 py-2 bg-white border border-zinc-300 text-zinc-800 text-xs font-semibold rounded-lg hover:bg-zinc-50"
              >
                Active Order Timings
              </button>
            </div>
          </div>

          {(!foodMenuSynced || !cakeMenuSynced) && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="text-sm text-amber-950">
                <p className="font-semibold">Initialize Firestore Menu Catalog</p>
                <p className="text-xs mt-0.5">
                  Sync the official {INITIAL_FOOD_MENU.length} Food Menu items and {INITIAL_CAKE_MENU.length} Cakes into Firestore so edits reflect live.
                </p>
              </div>
              <div className="flex gap-2">
                {!foodMenuSynced && (
                  <button
                    type="button"
                    onClick={handleSeedOfficialFoodMenu}
                    className="px-4 py-2 bg-[#0A0A0B] text-white text-xs font-semibold rounded-lg"
                  >
                    Sync Food Menu
                  </button>
                )}
                {!cakeMenuSynced && (
                  <button
                    type="button"
                    onClick={handleSeedOfficialCakeMenu}
                    className="px-4 py-2 bg-[#E88D14] text-black text-xs font-semibold rounded-lg"
                  >
                    Sync Cakes
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: ORDER MANAGEMENT */}
      {activeTab === 'orders' && (
        <div className="space-y-5">
          {/* Active vs Deleted Orders Toggle + Bulk Delete Controls */}
          <div className="bg-white border border-zinc-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setOrdersViewMode('active')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors ${
                  ordersViewMode === 'active'
                    ? 'bg-[#0A0A0B] text-white'
                    : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'
                }`}
              >
                Active Orders ({activeOrders.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setOrdersViewMode('deleted');
                  setSelectedOrderIds([]);
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-colors ${
                  ordersViewMode === 'deleted'
                    ? 'bg-red-700 text-white'
                    : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Deleted Orders ({deletedOrders.length})</span>
              </button>
            </div>

            {ordersViewMode === 'active' && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={displayedOrders.length === 0}
                  onClick={() => {
                    const visibleIds = displayedOrders.map((o) => o.orderId);
                    setSelectedOrderIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
                  }}
                  className="px-3 py-1.5 rounded-lg border border-zinc-300 bg-white text-xs font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
                >
                  Select All Visible ({displayedOrders.length})
                </button>
                {selectedOrderIds.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setSelectedOrderIds([])}
                      className="px-3 py-1.5 rounded-lg border border-zinc-300 bg-white text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                    >
                      Clear Selection ({selectedOrderIds.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const selectedSet = new Set(selectedOrderIds);
                        const targets = activeOrders.filter((o) => selectedSet.has(o.orderId));
                        if (targets.length > 0) {
                          setSoftDeleteModalTarget(targets);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-700"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete Selected Orders ({selectedOrderIds.length})</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {ordersViewMode === 'active' ? (
            <div className="flex flex-wrap items-center gap-2">
              {[
                'All',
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
                'PAYMENT PENDING',
                'PAYMENT FAILED',
                ...(activeOrders.some((o) =>
                  [...LEGACY_ORDER_STATUS_SEQUENCE, 'Cancelled'].includes(o.status)
                )
                  ? [...LEGACY_ORDER_STATUS_SEQUENCE, 'Cancelled']
                  : []),
              ].map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${
                    statusFilter === st
                      ? 'bg-[#0A0A0B] text-white border-[#0A0A0B]'
                      : 'bg-white text-zinc-700 border-zinc-200'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          ) : (
            <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-950 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <p>
                Deleted orders are hidden from Overview KPIs, sales reports, active kitchen alerts, and active customer order lists. Customer profiles, spend history, and Razorpay payment records remain permanently preserved.
              </p>
            </div>
          )}

          {displayedOrders.length === 0 ? (
            <div className="bg-white border border-zinc-200 rounded-xl p-10 text-center text-sm text-zinc-500">
              {ordersViewMode === 'deleted'
                ? 'No deleted orders.'
                : 'No orders in this filter.'}
            </div>
          ) : (
            <div className="space-y-4">
              {displayedOrders.map((order) => {
                const edit = prepEdits[order.orderId] || {
                  minutes: order.estimatedPrepMinutes,
                  note: order.readySoonerNotice || '',
                };
                const orderItems = unacceptedOrderItems[order.orderId] || orderItemsCache[order.orderId];
                const awaitingApproval = isOrderPendingAdminApproval(order);
                const isRejectingHere = rejectTargetOrderId === `tab_${order.orderId}`;
                const isBusy =
                  Boolean(acceptingOrderIds[order.orderId]) ||
                  Boolean(rejectingOrderIds[order.orderId]);
                const isSelected = selectedOrderIds.includes(order.orderId);
                const nextStages: OrderStatus[] = [
                  'PREPARING',
                  'READY',
                  order.fulfillmentType === 'delivery'
                    ? 'OUT FOR DELIVERY'
                    : 'READY FOR COLLECTION',
                  order.fulfillmentType === 'delivery' ? 'DELIVERED' : 'COLLECTED',
                ];

                return (
                  <div
                    key={order.orderId}
                    className={`bg-white border rounded-xl p-6 space-y-4 ${
                      ordersViewMode === 'deleted'
                        ? 'border-red-200 bg-red-50/20'
                        : isSelected
                          ? 'border-red-400 ring-1 ring-red-200'
                          : order.reviewFlagged
                            ? 'border-red-300'
                            : awaitingApproval
                              ? 'border-[#E88D14]'
                              : 'border-zinc-200'
                    }`}
                  >
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-zinc-100 pb-3">
                      <div className="flex items-start gap-3">
                        {ordersViewMode === 'active' && (
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={(e) => {
                              setSelectedOrderIds((prev) =>
                                e.target.checked
                                  ? Array.from(new Set([...prev, order.orderId]))
                                  : prev.filter((id) => id !== order.orderId)
                              );
                            }}
                            aria-label={`Select order ${order.orderId}`}
                            className="mt-1 h-4 w-4 rounded border-zinc-300 text-red-600 focus:ring-red-500"
                          />
                        )}
                        <div>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                            <span className="font-mono font-bold text-zinc-900">{order.orderId}</span>
                            <span>·</span>
                            <span>{formatDateTime(order.createdAt)}</span>
                            <span>·</span>
                            <span className="uppercase font-semibold">
                              Payment: {order.paymentStatus}
                            </span>
                            {order.razorpayOrderId && (
                              <>
                                <span>·</span>
                                <span className="font-mono text-[11px]">
                                  Rzp Order: {order.razorpayOrderId}
                                </span>
                              </>
                            )}
                            {order.razorpayPaymentId && (
                              <>
                                <span>·</span>
                                <span className="font-mono text-[11px]">
                                  Pay ID: {order.razorpayPaymentId}
                                </span>
                              </>
                            )}
                          </div>
                          <p className="text-sm font-semibold text-zinc-900 mt-1">
                            {order.customerName} ({order.customerPhone})
                            {order.customerEmail ? ` · ${order.customerEmail}` : ''} —{' '}
                            <span className="font-mono">{formatRupees(order.finalAmount)}</span>
                          </p>
                          {ordersViewMode === 'deleted' && Boolean(order.deletedAt) && (
                            <p className="text-[11px] text-red-700 mt-0.5">
                              Deleted on {formatDateTime(order.deletedAt)}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {order.reviewFlagged && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-red-100 text-red-800 rounded-md text-[11px] font-bold">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Review Flagged
                          </span>
                        )}
                        <span
                          className={`px-2.5 py-1 rounded-md text-xs font-bold ${
                            order.status === 'REJECTED' || order.status === 'PAYMENT FAILED'
                              ? 'bg-red-50 text-red-700'
                              : order.status === 'REFUNDED' ||
                                order.status === 'DELIVERED' ||
                                order.status === 'COLLECTED'
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'bg-amber-50 text-[#B45309]'
                          }`}
                        >
                          {order.status}
                        </span>
                        {ordersViewMode === 'active' ? (
                          <button
                            type="button"
                            onClick={() => {
                              setSoftDeleteError('');
                              setSoftDeleteModalTarget([order]);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-red-200 bg-white text-red-700 text-xs font-semibold hover:bg-red-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete Order</span>
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={restoringOrderId === order.orderId}
                              onClick={() => handleRestoreOrder(order)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-emerald-300 bg-emerald-50 text-emerald-800 text-xs font-bold hover:bg-emerald-100 disabled:opacity-50"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>
                                {restoringOrderId === order.orderId ? 'Restoring...' : 'Restore Order'}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setPermanentDeleteTarget(order)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-red-700 text-white text-xs font-bold hover:bg-red-800"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Permanently Delete</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {order.reviewFlagged && order.reviewFlagReason && (
                      <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-900">
                        <strong>Review Warning:</strong> {order.reviewFlagReason}
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-zinc-600">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold text-zinc-900">Ordered Items</p>
                          {order.hasPreOrderItems && order.preOrderDatesSummary && (
                            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-950 border border-amber-300 text-[10px] font-bold">
                              PRE-ORDER: {order.preOrderDatesSummary}
                            </span>
                          )}
                        </div>
                        {orderItems && orderItems.length > 0 ? (
                          <ul className="space-y-0.5">
                            {orderItems.map((it) => (
                              <li key={it.id} className="flex justify-between gap-2 max-w-md">
                                <span>
                                  {it.quantity} × {it.name}
                                  {it.selectedWeightLabel ? ` (${it.selectedWeightLabel})` : ''}
                                  {it.selectedFlavour ? ` · ${it.selectedFlavour}` : ''}
                                  {it.scheduledDeliveryDate
                                    ? ` · Delivery: ${formatDeliveryDateDisplay(it.scheduledDeliveryDate)}`
                                    : ''}
                                </span>
                                <span className="font-mono text-zinc-900 shrink-0">
                                  {formatRupees(it.lineTotal)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p>{order.itemsPreview || `${order.totalItemCount} item(s)`}</p>
                        )}
                        <p className="text-[11px] text-zinc-500 pt-1">
                          {Array.isArray(order.appliedCharges) && order.appliedCharges.length > 0
                            ? order.appliedCharges
                                .map((c) =>
                                  `${c.name}: ${c.isFree ? 'FREE (₹0)' : formatRupees(c.calculatedAmount)}`
                                )
                                .join(' · ')
                            : `Delivery: ${formatRupees(order.deliveryCharge)} · Packaging: ${formatRupees(order.handlingCharge)}`}
                          {(order.festiveDiscountAmount || 0) > 0
                            ? ` · ${order.festiveOfferName || 'Festive Offer'} (${order.festiveDiscountPercent || 0}%): −${formatRupees(order.festiveDiscountAmount || 0)}`
                            : ''}
                          {order.couponCode
                            ? ` · Coupon ${order.couponCode}: −${formatRupees(order.couponDiscount)}`
                            : ''}
                        </p>
                      </div>
                      <div className="space-y-1">
                        <p className="font-semibold text-zinc-900">
                          {order.fulfillmentType === 'delivery'
                            ? 'Delivery Location'
                            : 'Self-Collection Location'}
                          {order.deliveryLocationName ? ` · ${order.deliveryLocationName}` : ''}
                        </p>
                        {order.deliveryMode && (
                          <p className="text-[11px] font-medium text-[#D97706]">
                            Handoff: {formatDeliveryModeLabel(order.deliveryMode)}
                            {order.estimatedDeliveryTimeText
                              ? ` · Est. ${order.estimatedDeliveryTimeText}`
                              : ''}
                          </p>
                        )}
                        <p>{order.deliveryAddressSummary}</p>
                        {order.completeAddress && (
                          <p className="text-[11px] text-zinc-500">{order.completeAddress}</p>
                        )}
                        {order.deliveryInstructions && (
                          <p className="text-[11px] text-amber-800">
                            Delivery Instructions: {order.deliveryInstructions}
                          </p>
                        )}
                      </div>
                    </div>

                    {(order.spiceLevelLabel || order.cookingInstructions) && (
                      <div className="p-3 bg-amber-50 border border-amber-300 rounded-lg text-xs space-y-1">
                        <p className="font-bold text-amber-950 flex items-center gap-1.5">
                          <Flame className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          <span>Cooking Preferences</span>
                        </p>
                        {order.spiceLevelLabel && (
                          <p className="text-amber-900">
                            <span className="font-semibold">Spice Level:</span>{' '}
                            <span className="inline-block px-2 py-0.5 bg-amber-200/80 text-amber-950 font-bold rounded text-[11px]">
                              {order.spiceLevelLabel}
                            </span>
                          </p>
                        )}
                        {order.cookingInstructions && (
                          <p className="text-amber-950 font-semibold break-words">
                            <span className="font-bold">Special Instructions:</span>{' '}
                            {order.cookingInstructions}
                          </p>
                        )}
                      </div>
                    )}

                    {(order.rejectionReason || order.refundId || order.refundStatus) && (
                      <div className="p-3.5 bg-zinc-50 border border-zinc-200 rounded-lg text-xs space-y-1.5">
                        {order.rejectionReason && (
                          <p className="text-red-800">
                            <strong>Rejection Reason:</strong> {order.rejectionReason}
                          </p>
                        )}
                        {(order.refundId || order.refundStatus) && (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-zinc-700">
                              <strong>Refund Status:</strong> {order.refundStatus || 'Initiated'}
                              {order.refundId ? ` · Ref: ${order.refundId}` : ''}
                              {order.refundAmount ? ` · Amount: ${formatRupees(order.refundAmount)}` : ''}
                            </p>
                            {order.refundId && order.refundStatus === 'Refund Processing' && (
                              <button
                                type="button"
                                disabled={Boolean(syncingRefundIds[order.orderId])}
                                onClick={() => handleSyncRefundStatus(order)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-zinc-300 rounded-md text-[11px] font-semibold text-zinc-900 hover:bg-zinc-100"
                              >
                                <RefreshCw className="w-3 h-3" />
                                <span>
                                  {syncingRefundIds[order.orderId]
                                    ? 'Checking Razorpay...'
                                    : 'Sync Refund Status'}
                                </span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {ordersViewMode === 'deleted' ? null : awaitingApproval ? (
                      <div className="pt-3 border-t border-zinc-100 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <p className="text-xs font-medium text-amber-900">
                            Verified paid order awaiting kitchen acceptance or rejection.
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                handleAcceptOrder(order, {
                                  estimatedPrepMinutes: edit.minutes,
                                  note: edit.note.trim() || undefined,
                                })
                              }
                              className="px-4 py-2 bg-emerald-600 text-white text-xs font-bold rounded-lg hover:bg-emerald-700 disabled:opacity-60 inline-flex items-center gap-1.5"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>
                                {acceptingOrderIds[order.orderId] ? 'Accepting...' : 'ACCEPT ORDER'}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                clearOrderActionError();
                                if (isRejectingHere) {
                                  setRejectTargetOrderId(null);
                                } else {
                                  setRejectTargetOrderId(`tab_${order.orderId}`);
                                  setRejectReasonInput('');
                                }
                              }}
                              className="px-4 py-2 bg-white border border-red-300 text-red-700 text-xs font-bold rounded-lg hover:bg-red-50 disabled:opacity-60 inline-flex items-center gap-1.5"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>{isRejectingHere ? 'Cancel' : 'REJECT ORDER'}</span>
                            </button>
                          </div>
                        </div>

                        {isRejectingHere && (
                          <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg space-y-2">
                            <div className="flex flex-col sm:flex-row gap-2">
                              <input
                                type="text"
                                value={rejectReasonInput}
                                onChange={(e) => setRejectReasonInput(e.target.value)}
                                placeholder="Enter mandatory rejection reason (initiates 100% Razorpay refund)..."
                                maxLength={290}
                                className="flex-1 px-3 py-2 bg-white border border-red-300 rounded-lg text-xs"
                              />
                              <button
                                type="button"
                                disabled={isBusy || rejectReasonInput.trim().length < 3}
                                onClick={() => handleRejectOrder(order, rejectReasonInput)}
                                className="px-4 py-2 bg-red-700 text-white text-xs font-bold rounded-lg hover:bg-red-800 disabled:opacity-50"
                              >
                                {rejectingOrderIds[order.orderId]
                                  ? 'Refunding...'
                                  : 'Confirm Reject & Refund'}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    ) : order.adminAccepted === true && !isOrderCompletedOrClosed(order.status) ? (
                      <div className="pt-3 border-t border-zinc-100 space-y-3">
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
                          <div className="lg:col-span-3">
                            <label className="block text-[11px] font-semibold text-zinc-600 mb-1">
                              Order Prep / Delivery Time ({formatPrepTimeLabel(edit.minutes || 30)})
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={1440}
                              value={edit.minutes}
                              onChange={(e) =>
                                setPrepEdits((prev) => ({
                                  ...prev,
                                  [order.orderId]: { ...edit, minutes: Number(e.target.value) },
                                }))
                              }
                              className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs font-mono"
                            />
                            <div className="flex flex-wrap gap-1 mt-1.5">
                              {[10, 30, 60, 120, 180, 300].map((m) => (
                                <button
                                  key={m}
                                  type="button"
                                  onClick={() =>
                                    setPrepEdits((prev) => ({
                                      ...prev,
                                      [order.orderId]: { ...edit, minutes: m },
                                    }))
                                  }
                                  className={`px-2 py-0.5 text-[10px] font-semibold rounded border ${
                                    Number(edit.minutes) === m
                                      ? 'bg-[#0A0A0B] text-white border-[#0A0A0B]'
                                      : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                                  }`}
                                >
                                  {m >= 60 ? `${m / 60}h` : `${m}m`}
                                </button>
                              ))}
                            </div>
                          </div>
                          <div className="lg:col-span-4">
                            <label className="block text-[11px] font-semibold text-zinc-600 mb-1">
                              Customer Timing / High-Demand Kitchen Note
                            </label>
                            <input
                              type="text"
                              maxLength={200}
                              value={edit.note}
                              onChange={(e) =>
                                setPrepEdits((prev) => ({
                                  ...prev,
                                  [order.orderId]: { ...edit, note: e.target.value },
                                }))
                              }
                              placeholder="e.g. High demand · ready in 2 hrs"
                              className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                            />
                          </div>
                          <div className="lg:col-span-5 flex flex-wrap gap-2">
                            {nextStages.map((nextStatus) => {
                              const activeTarget = updatingStatusOrderIds[order.orderId];
                              const isUpdatingThis = activeTarget === nextStatus;
                              const isUpdatingOrder = Boolean(activeTarget);
                              return (
                                <button
                                  key={nextStatus}
                                  type="button"
                                  disabled={isUpdatingOrder}
                                  onClick={() => handleUpdateOrderStatus(order, nextStatus)}
                                  className={`px-3 py-2 text-xs font-semibold rounded-lg border transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
                                    order.status === nextStatus
                                      ? 'bg-[#E88D14] text-black border-[#E88D14]'
                                      : 'bg-zinc-50 text-zinc-800 border-zinc-300 hover:bg-zinc-100'
                                  }`}
                                >
                                  {isUpdatingThis ? 'Updating...' : nextStatus}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                        {orderStatusError?.orderId === order.orderId && (
                          <div className="px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 font-medium">
                            {orderStatusError.message}
                          </div>
                        )}
                      </div>
                    ) : order.status === 'PAYMENT PENDING' ||
                      order.status === 'PAYMENT FAILED' ||
                      order.status === 'PAYMENT VERIFIED – ORDER UPDATE PENDING' ? (
                      <div className="pt-3 border-t border-zinc-100 flex flex-wrap items-center justify-between gap-3">
                        <p className="text-xs text-zinc-600">
                          {order.status === 'PAYMENT VERIFIED – ORDER UPDATE PENDING'
                            ? 'Razorpay payment verified — complete Firestore order sync before kitchen approval.'
                            : 'Awaiting verified Razorpay capture before kitchen confirmation.'}
                        </p>
                        <button
                          type="button"
                          disabled={Boolean(reconcilingOrderIds[order.orderId])}
                          onClick={() => handleReconcileOrderPayment(order)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-zinc-900 text-white text-xs font-semibold rounded-lg hover:bg-[#E88D14] hover:text-black transition-colors disabled:opacity-60"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${
                              reconcilingOrderIds[order.orderId] ? 'animate-spin' : ''
                            }`}
                          />
                          <span>
                            {reconcilingOrderIds[order.orderId]
                              ? 'Syncing with Razorpay...'
                              : order.status === 'PAYMENT VERIFIED – ORDER UPDATE PENDING'
                                ? 'Complete Order Sync'
                                : 'Reconcile with Razorpay'}
                          </span>
                        </button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: FOOD MENU MANAGEMENT */}
      {activeTab === 'food' && (() => {
        const filteredFoodMenu = foodMenu.filter((item) => {
          const itemCats = getProductCategories(item);
          if (foodCategoryFilter !== 'All' && !itemCats.includes(foodCategoryFilter)) {
            return false;
          }
          const q = foodSearch.trim().toLowerCase();
          if (q) {
            return (
              item.name.toLowerCase().includes(q) ||
              item.category.toLowerCase().includes(q) ||
              itemCats.some((c) => c.toLowerCase().includes(q))
            );
          }
          return true;
        });

        const parsedFormPrep = Number(foodForm.prepTimeMinutes);

        return (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div
              ref={foodFormRef}
              className="lg:col-span-5 bg-white border border-zinc-200 rounded-xl p-6 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-bold text-zinc-900">
                    {foodForm.id ? 'Edit Food Item' : 'Add Food Item'}
                  </h2>
                  {foodForm.id && (
                    <p className="text-[11px] font-semibold text-[#D97706] mt-0.5">
                      Editing: {foodForm.name || foodForm.id}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {foodForm.id && (
                    <button
                      type="button"
                      onClick={handleCancelEditFoodItem}
                      className="px-2.5 py-1 text-xs font-semibold border border-zinc-300 text-zinc-700 rounded-md hover:bg-zinc-50"
                    >
                      Cancel Edit
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleSeedOfficialFoodMenu}
                    className="text-xs font-semibold text-[#D97706] hover:underline"
                  >
                    Sync {INITIAL_FOOD_MENU.length} Official Items
                  </button>
                </div>
              </div>
              <form onSubmit={handleSaveFoodItem} className="space-y-3">
                {foodFormError && (
                  <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 font-medium">
                    {foodFormError}
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">Item Name *</label>
                  <input
                    type="text"
                    required
                    value={foodForm.name}
                    onChange={(e) => setFoodForm((p) => ({ ...p, name: e.target.value }))}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">Primary Category</label>
                    <select
                      value={foodForm.category}
                      onChange={(e) => setFoodForm((p) => ({ ...p, category: e.target.value }))}
                      className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                    >
                      {FOOD_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c === 'Desserts' ? 'Desserts (Dessert Corner)' : c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">Quantity</label>
                    <input
                      type="text"
                      required
                      value={foodForm.quantityLabel}
                      onChange={(e) => setFoodForm((p) => ({ ...p, quantityLabel: e.target.value }))}
                      className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Also Display Under (comma-sep)
                  </label>
                  <input
                    type="text"
                    value={foodForm.categoriesCsv}
                    onChange={(e) => setFoodForm((p) => ({ ...p, categoriesCsv: e.target.value }))}
                    placeholder="e.g. Desserts, Cakes"
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                  />
                </div>

                <div className="p-3 bg-zinc-50 border border-zinc-200 rounded-lg space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-zinc-800">
                      Preparation / Delivery Time (Minutes) *
                    </label>
                    {Number.isFinite(parsedFormPrep) && parsedFormPrep >= 1 && (
                      <span className="text-[11px] font-bold text-[#D97706]">
                        {formatPrepTimeLabel(parsedFormPrep)}
                      </span>
                    )}
                  </div>
                  <input
                    type="number"
                    min={1}
                    max={1440}
                    required
                    value={foodForm.prepTimeMinutes}
                    onChange={(e) => setFoodForm((p) => ({ ...p, prepTimeMinutes: e.target.value }))}
                    placeholder="e.g. 10, 60, 120, 300"
                    className="w-full px-3 py-2 bg-white border border-zinc-300 rounded-lg text-xs font-mono"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {PREP_TIME_PRESETS.map((preset) => (
                      <button
                        key={preset.minutes}
                        type="button"
                        onClick={() =>
                          setFoodForm((p) => ({ ...p, prepTimeMinutes: String(preset.minutes) }))
                        }
                        className={`px-2 py-1 text-[11px] font-semibold rounded border ${
                          Number(foodForm.prepTimeMinutes) === preset.minutes
                            ? 'bg-[#0A0A0B] text-white border-[#0A0A0B]'
                            : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-100'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-zinc-500">
                    Use 10 min for Dessert Corner, 60 min (1 hr) for Biryani, or 120–300 min (2–5 hrs) for high demand.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      Original Price (₹)
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={foodForm.originalPrice}
                      onChange={(e) =>
                        setFoodForm((p) => ({ ...p, originalPrice: Number(e.target.value) }))
                      }
                      className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">Sort Order</label>
                    <input
                      type="number"
                      min={0}
                      value={foodForm.sortOrder}
                      onChange={(e) =>
                        setFoodForm((p) => ({ ...p, sortOrder: Number(e.target.value) }))
                      }
                      className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm font-mono"
                    />
                  </div>
                </div>
                <div className="space-y-2.5">
                  <label className="block text-xs font-semibold text-zinc-700">
                    Dish Photograph (Phone Gallery / Media Library)
                  </label>

                  {foodForm.imageUrl && (
                    <div className="w-full h-36 rounded-xl overflow-hidden border border-zinc-200 bg-zinc-100">
                      <FoodImage
                        src={foodForm.imageUrl}
                        derivativeSrc={foodForm.imageDerivativeUrl || undefined}
                        alt={foodForm.name || 'Food item preview'}
                        className="w-full h-full object-contain"
                      />
                    </div>
                  )}

                  <label className="w-full py-2.5 px-3 bg-zinc-900 text-white text-xs font-semibold rounded-lg hover:bg-zinc-800 cursor-pointer flex items-center justify-center gap-2">
                    <Upload className="w-3.5 h-3.5 text-[#E88D14]" />
                    <span>
                      {uploadingPhoto
                        ? `Uploading (${uploadProgress}%)...`
                        : 'Upload Photo from Phone Gallery'}
                    </span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/*"
                      disabled={uploadingPhoto}
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          handlePhotoUpload(
                            file,
                            'food',
                            foodForm.name || file.name,
                            (res) =>
                              setFoodForm((p) => ({
                                ...p,
                                imageUrl: res.imageUrl,
                                imageDerivativeUrl: res.imageDerivativeUrl,
                                mediaId: res.mediaId,
                              }))
                          );
                        }
                        e.target.value = '';
                      }}
                    />
                  </label>

                  {mediaLibrary.some((m) => m.mediaType === 'image') && (
                    <select
                      value={foodForm.mediaId}
                      onChange={(e) => {
                        const selected = mediaLibrary.find((m) => m.mediaId === e.target.value);
                        if (selected) {
                          setFoodForm((p) => ({
                            ...p,
                            imageUrl: selected.downloadUrl,
                            imageDerivativeUrl: selected.derivativeUrl || '',
                            mediaId: selected.mediaId,
                          }));
                        }
                      }}
                      className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
                    >
                      <option value="">Or pick saved photo from Media Library...</option>
                      {mediaLibrary
                        .filter((m) => m.mediaType === 'image')
                        .map((m) => (
                          <option key={m.mediaId} value={m.mediaId}>
                            {m.displayLabel} ({m.fileFormat})
                          </option>
                        ))}
                    </select>
                  )}

                  <input
                    type="text"
                    value={foodForm.imageUrl}
                    onChange={(e) =>
                      setFoodForm((p) => ({
                        ...p,
                        imageUrl: e.target.value,
                        imageDerivativeUrl: '',
                        mediaId: '',
                      }))
                    }
                    placeholder="Stored image URL (auto-filled on upload)"
                    className="w-full px-3 py-1.5 border border-zinc-200 rounded-lg text-[11px] text-zinc-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">Description</label>
                  <textarea
                    rows={2}
                    value={foodForm.description}
                    onChange={(e) => setFoodForm((p) => ({ ...p, description: e.target.value }))}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs font-medium text-zinc-800">
                  <input
                    type="checkbox"
                    checked={foodForm.available}
                    onChange={(e) => setFoodForm((p) => ({ ...p, available: e.target.checked }))}
                  />
                  <span>In Stock &amp; Visible to Customers</span>
                </label>
                <button
                  type="submit"
                  disabled={busyFoodId !== null}
                  className="w-full py-2.5 bg-[#E88D14] text-black text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                >
                  <Plus className="w-4 h-4" />
                  <span>{foodForm.id ? 'Update Food Item' : 'Save Food Item'}</span>
                </button>
              </form>
            </div>

            <div className="lg:col-span-7 bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-bold text-zinc-900">
                  Current Food Menu ({filteredFoodMenu.length}
                  {foodCategoryFilter !== 'All' || foodSearch ? ` of ${foodMenu.length}` : ''})
                </h2>
                <input
                  type="search"
                  value={foodSearch}
                  onChange={(e) => setFoodSearch(e.target.value)}
                  placeholder="Search dish or category..."
                  className="px-3 py-1.5 border border-zinc-300 rounded-lg text-xs w-full sm:w-56"
                />
              </div>

              {/* Bulk Timing & Dessert Corner Control */}
              <div className="p-3.5 bg-amber-50/70 border border-amber-200 rounded-xl space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-bold text-amber-950 inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#D97706]" />
                    <span>Quick Kitchen &amp; High-Demand Category Timing</span>
                  </p>
                  <button
                    type="button"
                    disabled={bulkTimingSaving}
                    onClick={() => {
                      setBulkPrepCategory('Desserts');
                      setBulkPrepMinutes('10');
                      handleBulkApplyFoodPrepTime('Desserts', 10);
                    }}
                    className="px-2.5 py-1 bg-[#0A0A0B] text-white text-[11px] font-semibold rounded-md hover:bg-zinc-800 disabled:opacity-60"
                  >
                    Set Dessert Corner to 10 min
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={bulkPrepCategory}
                    onChange={(e) => setBulkPrepCategory(e.target.value)}
                    className="px-2.5 py-1.5 bg-white border border-zinc-300 rounded-lg text-xs font-medium"
                  >
                    {FOOD_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c === 'Desserts' ? 'Dessert Corner (Desserts)' : c}
                      </option>
                    ))}
                    <option value="ALL">All Food Categories</option>
                  </select>
                  <input
                    type="number"
                    min={1}
                    max={1440}
                    value={bulkPrepMinutes}
                    onChange={(e) => setBulkPrepMinutes(e.target.value)}
                    className="w-24 px-2.5 py-1.5 bg-white border border-zinc-300 rounded-lg text-xs font-mono"
                    aria-label="Category preparation minutes"
                  />
                  <div className="flex flex-wrap gap-1">
                    {PREP_TIME_PRESETS.map((preset) => (
                      <button
                        key={preset.minutes}
                        type="button"
                        onClick={() => setBulkPrepMinutes(String(preset.minutes))}
                        className={`px-2 py-1 text-[11px] font-semibold rounded border ${
                          Number(bulkPrepMinutes) === preset.minutes
                            ? 'bg-[#0A0A0B] text-white border-[#0A0A0B]'
                            : 'bg-white text-zinc-700 border-zinc-300'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={bulkTimingSaving}
                    onClick={() => handleBulkApplyFoodPrepTime(bulkPrepCategory, bulkPrepMinutes)}
                    className="px-3 py-1.5 bg-[#E88D14] text-black text-xs font-bold rounded-lg disabled:opacity-60"
                  >
                    {bulkTimingSaving ? 'Applying...' : 'Apply Timing'}
                  </button>
                </div>
              </div>

              {/* Category Filter Chips */}
              <div className="flex flex-wrap gap-1.5">
                {['All', ...FOOD_CATEGORIES].map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setFoodCategoryFilter(cat)}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border ${
                      foodCategoryFilter === cat
                        ? 'bg-[#0A0A0B] text-white border-[#0A0A0B]'
                        : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50'
                    }`}
                  >
                    {cat === 'Desserts' ? 'Dessert Corner (Desserts)' : cat}
                  </button>
                ))}
              </div>

              {foodListError && (
                <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 font-medium">
                  {foodListError}
                </div>
              )}

              {lastDeletedFood && (
                <div className="p-3 bg-zinc-900 text-white rounded-lg text-xs flex items-center justify-between gap-3">
                  <span>Deleted &ldquo;{lastDeletedFood.item.name}&rdquo; from live menu.</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleUndoDeleteFood}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#E88D14] text-black font-bold rounded"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Undo Delete</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setLastDeletedFood(null)}
                      className="text-zinc-400 hover:text-white"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}

              <div className="divide-y divide-zinc-100 max-h-[680px] overflow-y-auto">
                {filteredFoodMenu.map((item) => {
                  const currentPrep = item.prepTimeMinutes || settings.defaultPrepMinutes || 30;
                  const draftPrep = inlineFoodPrepInputs[item.id] ?? String(currentPrep);
                  const rowBusy = busyFoodId === item.id;
                  const isEditingThis = foodForm.id === item.id;

                  return (
                    <div
                      key={item.id}
                      className={`py-3.5 space-y-2.5 ${isEditingThis ? 'bg-amber-50/40 px-2 rounded-lg' : ''}`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-0.5">
                          <p className="text-sm font-semibold text-zinc-900 flex items-center gap-1.5 flex-wrap">
                            {item.isVeg && <VegBadge size="sm" />}
                            <span>{item.name}</span>
                            <span className="text-xs font-normal text-zinc-500">
                              ({item.quantityLabel})
                            </span>
                            {item.isNewArrival && (
                              <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide rounded bg-amber-100 text-amber-900 border border-amber-300">
                                New Arrival
                              </span>
                            )}
                            {Boolean(item.pricePending) && !(Number(item.originalPrice) > 0) && (
                              <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide rounded bg-red-50 text-red-700 border border-red-200">
                                Price Pending
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-zinc-500">
                            {getProductCategories(item).join(' · ')} ·{' '}
                            {Boolean(item.pricePending) && !(Number(item.originalPrice) > 0)
                              ? 'Price to be confirmed'
                              : `Original ₹${item.originalPrice}`}{' '}
                            ·{' '}
                            <span className="font-semibold text-zinc-800">
                              Prep: {formatPrepTimeLabel(currentPrep)}
                            </span>
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() => handleStartEditFoodItem(item)}
                            className={`px-2.5 py-1.5 text-xs font-semibold border rounded-md inline-flex items-center gap-1 disabled:opacity-50 ${
                              isEditingThis
                                ? 'bg-[#0A0A0B] text-white border-[#0A0A0B]'
                                : 'border-zinc-300 text-zinc-800 hover:bg-zinc-50'
                            }`}
                          >
                            <Pencil className="w-3 h-3" />
                            <span>{isEditingThis ? 'Editing' : 'Edit'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() => handleToggleFoodAvailability(item)}
                            className={`px-2.5 py-1.5 text-xs font-semibold rounded-md disabled:opacity-50 ${
                              item.available !== false &&
                              item.soldOut !== true &&
                              !(item.stockMode === 'limited' && (item.stockQuantity ?? 0) <= 0)
                                ? 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100'
                                : 'bg-emerald-600 text-white border border-emerald-600 hover:bg-emerald-700'
                            }`}
                          >
                            {rowBusy
                              ? 'Saving...'
                              : item.available !== false &&
                                item.soldOut !== true &&
                                !(item.stockMode === 'limited' && (item.stockQuantity ?? 0) <= 0)
                              ? 'Mark Sold Out'
                              : 'Mark Available'}
                          </button>
                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() => handleDeleteFoodItem(item)}
                            className="px-2 py-1.5 text-xs text-red-600 border border-red-200 rounded-md hover:bg-red-50 inline-flex items-center gap-1 disabled:opacity-50"
                            aria-label={`Delete ${item.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </div>

                      {/* Per-item fast timing controls (10 min up to 5 hrs or custom) */}
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="text-zinc-500 font-medium mr-1">Set Prep Time:</span>
                        {[10, 30, 60, 120, 180, 300].map((m) => (
                          <button
                            key={m}
                            type="button"
                            disabled={rowBusy}
                            onClick={() => handleQuickUpdateFoodPrepTime(item, m)}
                            className={`px-2 py-0.5 rounded border font-semibold disabled:opacity-50 ${
                              currentPrep === m
                                ? 'bg-[#E88D14] text-black border-[#E88D14]'
                                : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                            }`}
                          >
                            {m >= 60 ? `${m / 60}h` : `${m}m`}
                          </button>
                        ))}
                        <div className="inline-flex items-center gap-1 ml-1">
                          <input
                            type="number"
                            min={1}
                            max={1440}
                            value={draftPrep}
                            onChange={(e) =>
                              setInlineFoodPrepInputs((prev) => ({
                                ...prev,
                                [item.id]: e.target.value,
                              }))
                            }
                            className="w-16 px-2 py-0.5 border border-zinc-300 rounded font-mono text-[11px]"
                            aria-label={`Custom prep minutes for ${item.name}`}
                          />
                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() => handleQuickUpdateFoodPrepTime(item, draftPrep)}
                            className="px-2 py-0.5 bg-zinc-900 text-white rounded font-semibold hover:bg-zinc-800 disabled:opacity-50"
                          >
                            Save Min
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
                {filteredFoodMenu.length === 0 && (
                  <p className="py-8 text-center text-xs text-zinc-500">
                    No matching dishes found.
                  </p>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* TAB 4: CAKES MANAGEMENT */}
      {activeTab === 'cakes' && (() => {
        const parsedCakePrep = Number(cakeForm.prepTimeMinutes);
        return (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div
              ref={cakeFormRef}
              className="lg:col-span-5 bg-white border border-zinc-200 rounded-xl p-6 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-bold text-zinc-900">
                    {cakeForm.id ? 'Edit Cake Item' : 'Manage Cake Item'}
                  </h2>
                  {cakeForm.id && (
                    <p className="text-[11px] font-semibold text-[#D97706] mt-0.5">
                      Editing: {cakeForm.name || cakeForm.id}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {cakeForm.id && (
                    <button
                      type="button"
                      onClick={handleCancelEditCakeItem}
                      className="px-2.5 py-1 text-xs font-semibold border border-zinc-300 text-zinc-700 rounded-md hover:bg-zinc-50"
                    >
                      Cancel Edit
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleSeedOfficialCakeMenu}
                    className="text-xs font-semibold text-[#D97706] hover:underline"
                  >
                    Sync Official Cakes
                  </button>
                </div>
              </div>
              <form onSubmit={handleSaveCakeItem} className="space-y-3">
                {cakeFormError && (
                  <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 font-medium">
                    {cakeFormError}
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">Cake Name *</label>
                  <input
                    type="text"
                    required
                    value={cakeForm.name}
                    onChange={(e) => setCakeForm((p) => ({ ...p, name: e.target.value }))}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">Type</label>
                    <select
                      value={cakeForm.cakeType}
                      onChange={(e) =>
                        setCakeForm((p) => ({
                          ...p,
                          cakeType: e.target.value as CakeType,
                        }))
                      }
                      className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                    >
                      <option value="bento">Bento Cake</option>
                      <option value="sicle">Cake Sicles</option>
                      <option value="truffle">Chocolate Truffle Cake (Pre-Order)</option>
                      <option value="party">Party Cake (WhatsApp)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      Original Price (₹)
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={cakeForm.originalPrice}
                      onChange={(e) =>
                        setCakeForm((p) => ({ ...p, originalPrice: Number(e.target.value) }))
                      }
                      className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm font-mono"
                    />
                  </div>
                </div>
                <div className="p-3 bg-zinc-50 border border-zinc-200 rounded-lg space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-zinc-800">
                      Cake Preparation Time (Minutes) *
                    </label>
                    {Number.isFinite(parsedCakePrep) && parsedCakePrep >= 1 && (
                      <span className="text-[11px] font-bold text-[#D97706]">
                        {formatPrepTimeLabel(parsedCakePrep)}
                      </span>
                    )}
                  </div>
                  <input
                    type="number"
                    min={1}
                    max={1440}
                    required
                    value={cakeForm.prepTimeMinutes}
                    onChange={(e) =>
                      setCakeForm((p) => ({ ...p, prepTimeMinutes: e.target.value }))
                    }
                    placeholder="e.g. 60"
                    className="w-full px-3 py-2 bg-white border border-zinc-300 rounded-lg text-xs font-mono"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {PREP_TIME_PRESETS.map((preset) => (
                      <button
                        key={preset.minutes}
                        type="button"
                        onClick={() =>
                          setCakeForm((p) => ({ ...p, prepTimeMinutes: String(preset.minutes) }))
                        }
                        className={`px-2 py-1 text-[11px] font-semibold rounded border ${
                          Number(cakeForm.prepTimeMinutes) === preset.minutes
                            ? 'bg-[#0A0A0B] text-white border-[#0A0A0B]'
                            : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-100'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      Categories (comma-sep)
                    </label>
                    <input
                      type="text"
                      value={cakeForm.categoriesCsv}
                      onChange={(e) => setCakeForm((p) => ({ ...p, categoriesCsv: e.target.value }))}
                      placeholder="Cakes, Desserts"
                      className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      Price Unit (optional)
                    </label>
                    <input
                      type="text"
                      value={cakeForm.priceUnit}
                      onChange={(e) => setCakeForm((p) => ({ ...p, priceUnit: e.target.value }))}
                      placeholder="e.g. per kg"
                      className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Flavours (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={cakeForm.flavoursCsv}
                    onChange={(e) => setCakeForm((p) => ({ ...p, flavoursCsv: e.target.value }))}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Ordering Notice
                  </label>
                  <input
                    type="text"
                    value={cakeForm.notice}
                    onChange={(e) => setCakeForm((p) => ({ ...p, notice: e.target.value }))}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                  />
                </div>
                <div className="space-y-2.5">
                  <label className="block text-xs font-semibold text-zinc-700">
                    Cake Photograph (Phone Gallery / Media Library)
                  </label>

                  {cakeForm.imageUrl && (
                    <div className="w-full h-36 rounded-xl overflow-hidden border border-zinc-200 bg-zinc-100">
                      <FoodImage
                        src={cakeForm.imageUrl}
                        derivativeSrc={cakeForm.imageDerivativeUrl || undefined}
                        alt={cakeForm.name || 'Cake preview'}
                        className="w-full h-full object-contain"
                      />
                    </div>
                  )}

                  <label className="w-full py-2.5 px-3 bg-zinc-900 text-white text-xs font-semibold rounded-lg hover:bg-zinc-800 cursor-pointer flex items-center justify-center gap-2">
                    <Upload className="w-3.5 h-3.5 text-[#E88D14]" />
                    <span>
                      {uploadingPhoto
                        ? `Uploading (${uploadProgress}%)...`
                        : 'Upload Cake Photo from Phone Gallery'}
                    </span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/*"
                      disabled={uploadingPhoto}
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          handlePhotoUpload(
                            file,
                            'cake',
                            cakeForm.name || file.name,
                            (res) =>
                              setCakeForm((p) => ({
                                ...p,
                                imageUrl: res.imageUrl,
                                imageDerivativeUrl: res.imageDerivativeUrl,
                                mediaId: res.mediaId,
                              }))
                          );
                        }
                        e.target.value = '';
                      }}
                    />
                  </label>

                  {mediaLibrary.some((m) => m.mediaType === 'image') && (
                    <select
                      value={cakeForm.mediaId}
                      onChange={(e) => {
                        const selected = mediaLibrary.find((m) => m.mediaId === e.target.value);
                        if (selected) {
                          setCakeForm((p) => ({
                            ...p,
                            imageUrl: selected.downloadUrl,
                            imageDerivativeUrl: selected.derivativeUrl || '',
                            mediaId: selected.mediaId,
                          }));
                        }
                      }}
                      className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
                    >
                      <option value="">Or pick saved photo from Media Library...</option>
                      {mediaLibrary
                        .filter((m) => m.mediaType === 'image')
                        .map((m) => (
                          <option key={m.mediaId} value={m.mediaId}>
                            {m.displayLabel} ({m.fileFormat})
                          </option>
                        ))}
                    </select>
                  )}

                  <input
                    type="text"
                    value={cakeForm.imageUrl}
                    onChange={(e) =>
                      setCakeForm((p) => ({
                        ...p,
                        imageUrl: e.target.value,
                        imageDerivativeUrl: '',
                        mediaId: '',
                      }))
                    }
                    placeholder="Stored image URL (auto-filled on upload)"
                    className="w-full px-3 py-1.5 border border-zinc-200 rounded-lg text-[11px] text-zinc-600"
                  />
                </div>
                <div className="flex flex-wrap gap-4 text-xs">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={cakeForm.orderableOnline}
                      onChange={(e) =>
                        setCakeForm((p) => ({ ...p, orderableOnline: e.target.checked }))
                      }
                    />
                    <span>Orderable Online</span>
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={cakeForm.isPreOrderOnly}
                      onChange={(e) =>
                        setCakeForm((p) => ({ ...p, isPreOrderOnly: e.target.checked }))
                      }
                    />
                    <span>Pre-Order Only (Min 1 Day Notice)</span>
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={cakeForm.eligibleForAutoDiscount}
                      onChange={(e) =>
                        setCakeForm((p) => ({ ...p, eligibleForAutoDiscount: e.target.checked }))
                      }
                    />
                    <span>₹10 Auto Discount</span>
                  </label>
                </div>
                <button
                  type="submit"
                  disabled={busyCakeId !== null}
                  className="w-full py-2.5 bg-[#E88D14] text-black text-xs font-semibold rounded-lg disabled:opacity-60"
                >
                  {cakeForm.id ? 'Update Cake Item' : 'Save Cake Item'}
                </button>
              </form>
            </div>

            <div className="lg:col-span-7 bg-white border border-zinc-200 rounded-xl p-6 space-y-3">
              <h2 className="text-lg font-bold text-zinc-900">Cakes Catalog ({cakeMenu.length})</h2>
              {cakeListError && (
                <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 font-medium">
                  {cakeListError}
                </div>
              )}
              {lastDeletedCake && (
                <div className="p-3 bg-zinc-900 text-white rounded-lg text-xs flex items-center justify-between gap-3">
                  <span>Deleted &ldquo;{lastDeletedCake.cake.name}&rdquo; from cakes catalog.</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleUndoDeleteCake}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#E88D14] text-black font-bold rounded"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Undo Delete</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setLastDeletedCake(null)}
                      className="text-zinc-400 hover:text-white"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}
              <div className="divide-y divide-zinc-100">
                {cakeMenu.map((cake) => {
                  const currentPrep = cake.prepTimeMinutes || 60;
                  const draftPrep = inlineCakePrepInputs[cake.id] ?? String(currentPrep);
                  const rowBusy = busyCakeId === cake.id;
                  const isEditingThis = cakeForm.id === cake.id;
                  return (
                    <div
                      key={cake.id}
                      className={`py-3.5 space-y-2 ${isEditingThis ? 'bg-amber-50/40 px-2 rounded-lg' : ''}`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="text-sm font-semibold text-zinc-900">
                            {cake.name} — ₹{cake.originalPrice} {cake.priceUnit || ''}
                          </p>
                          <p className="text-xs text-zinc-500">
                            {cake.isPreOrderOnly
                              ? 'Pre-Order Only (Min 1 Day Notice)'
                              : cake.orderableOnline
                              ? 'Online Checkout'
                              : 'WhatsApp Enquiry Only'}{' '}
                            · <span className="font-semibold text-zinc-800">{formatPrepTimeLabel(currentPrep)} prep</span>
                            {cake.notice ? ` · ${cake.notice}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() => handleStartEditCakeItem(cake)}
                            className={`px-2.5 py-1.5 text-xs font-semibold border rounded-md inline-flex items-center gap-1 disabled:opacity-50 ${
                              isEditingThis
                                ? 'bg-[#0A0A0B] text-white border-[#0A0A0B]'
                                : 'border-zinc-300 text-zinc-800 hover:bg-zinc-50'
                            }`}
                          >
                            <Pencil className="w-3 h-3" />
                            <span>{isEditingThis ? 'Editing' : 'Edit'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() => handleToggleCakeAvailability(cake)}
                            className={`px-2.5 py-1.5 text-xs font-semibold rounded-md disabled:opacity-50 ${
                              cake.available !== false &&
                              cake.soldOut !== true &&
                              !(cake.stockMode === 'limited' && (cake.stockQuantity ?? 0) <= 0)
                                ? 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100'
                                : 'bg-emerald-600 text-white border border-emerald-600 hover:bg-emerald-700'
                            }`}
                          >
                            {rowBusy
                              ? 'Saving...'
                              : cake.available !== false &&
                                cake.soldOut !== true &&
                                !(cake.stockMode === 'limited' && (cake.stockQuantity ?? 0) <= 0)
                              ? 'Mark Sold Out'
                              : 'Mark Available'}
                          </button>
                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() => handleDeleteCakeItem(cake)}
                            className="px-2 py-1.5 text-xs text-red-600 border border-red-200 rounded-md hover:bg-red-50 inline-flex items-center gap-1 disabled:opacity-50"
                            aria-label={`Delete ${cake.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="text-zinc-500 font-medium mr-1">Set Prep Time:</span>
                        {[30, 60, 120, 180, 300].map((m) => (
                          <button
                            key={m}
                            type="button"
                            disabled={rowBusy}
                            onClick={() => handleQuickUpdateCakePrepTime(cake, m)}
                            className={`px-2 py-0.5 rounded border font-semibold disabled:opacity-50 ${
                              currentPrep === m
                                ? 'bg-[#E88D14] text-black border-[#E88D14]'
                                : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                            }`}
                          >
                            {m >= 60 ? `${m / 60}h` : `${m}m`}
                          </button>
                        ))}
                        <div className="inline-flex items-center gap-1 ml-1">
                          <input
                            type="number"
                            min={1}
                            max={1440}
                            value={draftPrep}
                            onChange={(e) =>
                              setInlineCakePrepInputs((prev) => ({
                                ...prev,
                                [cake.id]: e.target.value,
                              }))
                            }
                            className="w-16 px-2 py-0.5 border border-zinc-300 rounded font-mono text-[11px]"
                            aria-label={`Custom prep minutes for ${cake.name}`}
                          />
                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() => handleQuickUpdateCakePrepTime(cake, draftPrep)}
                            className="px-2 py-0.5 bg-zinc-900 text-white rounded font-semibold hover:bg-zinc-800 disabled:opacity-50"
                          >
                            Save Min
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}

      {/* TAB 2B: INVENTORY / LIMITED STOCK MANAGEMENT */}
      {activeTab === 'inventory' && (
        <InventoryManagerTab onAudit={recordAdminAudit} onNotify={showNotice} />
      )}

      {/* TAB 4B: MEDIA LIBRARY & PHONE GALLERY UPLOADS */}
      {activeTab === 'media' && (
        <MediaManagerTab onAudit={recordAdminAudit} onNotify={showNotice} />
      )}

      {/* TAB 5: COUPONS */}
      {activeTab === 'coupons' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-5 bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
            <h2 className="text-lg font-bold text-zinc-900">Create Coupon</h2>
            <p className="text-xs text-zinc-500">
              Create a coupon code here and share it with customers. Customers can type it in the small coupon box in Cart or Checkout to get the discount.
            </p>
            {couponError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                {couponError}
              </div>
            )}
            <form onSubmit={handleCreateCoupon} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  Coupon Code (A–Z, 0–9) *
                </label>
                <input
                  type="text"
                  required
                  value={couponForm.code}
                  onChange={(e) =>
                    setCouponForm((p) => ({
                      ...p,
                      code: sanitizeCouponCode(e.target.value),
                    }))
                  }
                  placeholder="e.g. ZAIKORA25"
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm font-mono uppercase"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">Type</label>
                  <select
                    value={couponForm.discountType}
                    onChange={(e) =>
                      setCouponForm((p) => ({
                        ...p,
                        discountType: e.target.value as 'percentage' | 'fixed',
                      }))
                    }
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                  >
                    <option value="fixed">Fixed (₹)</option>
                    <option value="percentage">Percentage (%)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">Value</label>
                  <input
                    type="number"
                    min={1}
                    max={couponForm.discountType === 'percentage' ? 100 : 50000}
                    required
                    value={couponForm.discountValue}
                    onChange={(e) =>
                      setCouponForm((p) => ({ ...p, discountValue: Number(e.target.value) }))
                    }
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">Valid From</label>
                  <input
                    type="date"
                    value={couponForm.validFrom}
                    onChange={(e) => setCouponForm((p) => ({ ...p, validFrom: e.target.value }))}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">Valid Until</label>
                  <input
                    type="date"
                    value={couponForm.validUntil}
                    onChange={(e) => setCouponForm((p) => ({ ...p, validUntil: e.target.value }))}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Max Times Usable (0 = unlimited)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={couponForm.usageLimit}
                    onChange={(e) =>
                      setCouponForm((p) => ({ ...p, usageLimit: Number(e.target.value) }))
                    }
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Min Order (₹, optional)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={couponForm.minOrderAmount}
                    onChange={(e) =>
                      setCouponForm((p) => ({ ...p, minOrderAmount: Number(e.target.value) }))
                    }
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs font-mono"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="w-full py-2.5 bg-[#E88D14] text-black text-xs font-semibold rounded-lg"
              >
                Create / Update Coupon
              </button>
            </form>
          </div>

          <div className="lg:col-span-7 bg-white border border-zinc-200 rounded-xl p-6 space-y-3">
            <h2 className="text-lg font-bold text-zinc-900">Coupons ({allCoupons.length})</h2>
            {allCoupons.length === 0 ? (
              <p className="text-xs text-zinc-500">No coupons created yet.</p>
            ) : (
              <div className="divide-y divide-zinc-100">
                {allCoupons.map((c) => {
                  const remainingText =
                    c.usageLimit === 0
                      ? 'Unlimited times left'
                      : `${Math.max(0, c.usageLimit - c.usedCount)} times remaining`;
                  const fromD = toDateSafe(c.validFrom);
                  const untilD = toDateSafe(c.validUntil);
                  return (
                    <div key={c.code} className="py-3.5 flex flex-wrap items-center justify-between gap-3">
                      <div className="text-xs space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-sm text-zinc-900">{c.code}</span>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(c.code);
                              setCopiedCouponCode(c.code);
                              scheduleTimeout(() => setCopiedCouponCode(''), 2000);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-0.5 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 rounded text-[11px] font-medium"
                          >
                            <Copy className="w-3 h-3" />
                            <span>{copiedCouponCode === c.code ? 'Copied' : 'Copy'}</span>
                          </button>
                        </div>
                        <p className="text-zinc-700 font-medium">
                          {c.discountType === 'percentage'
                            ? `${c.discountValue}% off`
                            : `${formatRupees(c.discountValue)} off`}
                          {c.minOrderAmount > 0 ? ` · Min order ${formatRupees(c.minOrderAmount)}` : ''}
                        </p>
                        <p className="text-zinc-600">
                          Used <strong>{c.usedCount} {c.usedCount === 1 ? 'time' : 'times'}</strong>
                          {c.usageLimit > 0 ? ` out of ${c.usageLimit} times` : ''} ·{' '}
                          <span className="text-[#D97706] font-semibold">{remainingText}</span>
                        </p>
                        {fromD && untilD && (
                          <p className="text-[11px] text-zinc-500">
                            Valid: {fromD.toLocaleDateString('en-IN')} → {untilD.toLocaleDateString('en-IN')}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleToggleCoupon(c)}
                          className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${
                            c.active
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-zinc-100 text-zinc-600 border-zinc-200'
                          }`}
                        >
                          {c.active ? 'Active' : 'Inactive'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteCoupon(c.code)}
                          className="p-1.5 text-zinc-400 hover:text-red-600"
                          aria-label={`Delete coupon ${c.code}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5A: AUTOMATIC OFFERS MANAGEMENT */}
      {activeTab === 'offers' && (
        <AutomaticOffersManager
          currentOffer={automaticOffer}
          allOrders={allOrders}
          actorUid={user?.uid}
        />
      )}

      {/* TAB 5B: CHECKOUT CHARGES & FEES MANAGEMENT */}
      {activeTab === 'charges' && (
        <CheckoutChargesManager
          checkoutCharges={checkoutCharges}
          checkoutChargesSynced={checkoutChargesSynced}
          settings={settings}
          onNotice={showNotice}
          onAudit={recordAdminAudit}
        />
      )}

      {/* TAB 5C: DELIVERY LOCATION MANAGEMENT */}
      {activeTab === 'delivery' && (
        <DeliveryManagementTab
          deliveryLocations={deliveryLocations}
          rawFirestoreDeliveryLocations={rawFirestoreDeliveryLocations}
          deliveryLocationsSeeded={deliveryLocationsSeeded}
          deliverySettings={deliverySettings}
          onNotice={showNotice}
          onAudit={recordAdminAudit}
        />
      )}

      {/* TAB 6: CUSTOMERS */}
      {activeTab === 'customers' && (() => {
        const mergedCustomers = new Map<
          string,
          {
            key: string;
            uid: string;
            name: string;
            phone: string;
            email?: string;
            loginCount: number;
            orderCount: number;
          }
        >();

        for (const pa of allPhoneAccounts) {
          mergedCustomers.set(pa.phone, {
            key: pa.phone,
            uid: pa.lastUid,
            name: pa.name,
            phone: pa.phone,
            email: pa.email,
            loginCount: pa.loginCount,
            orderCount: pa.orderCount,
          });
        }

        for (const c of allCustomers) {
          const key = c.phone || c.uid;
          if (!mergedCustomers.has(key)) {
            mergedCustomers.set(key, {
              key,
              uid: c.uid,
              name: c.name,
              phone: c.phone,
              email: c.email,
              loginCount: 1,
              orderCount: 0,
            });
          } else if (c.email && !mergedCustomers.get(key)?.email) {
            const existing = mergedCustomers.get(key)!;
            mergedCustomers.set(key, { ...existing, email: c.email });
          }
        }

        const customerRows = Array.from(mergedCustomers.values());

        return (
          <div className="bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-zinc-900">
                Registered Customers ({customerRows.length})
              </h2>
              <p className="text-xs text-zinc-500">
                If a customer forgets their 4-digit password, they can self-reset on Sign In or you can issue a new PIN here.
              </p>
            </div>
            {adminCustomerPinMsg && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900 flex items-center justify-between gap-3">
                <span className="font-semibold">{adminCustomerPinMsg}</span>
                <button
                  type="button"
                  onClick={() => setAdminCustomerPinMsg('')}
                  className="text-emerald-700 hover:underline font-medium"
                >
                  Dismiss
                </button>
              </div>
            )}
            {customerRows.length === 0 ? (
              <p className="text-xs text-zinc-500">No registered customers yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="border-b border-zinc-200 text-zinc-500">
                    <tr>
                      <th className="py-2 pr-4 font-medium">Customer Name</th>
                      <th className="py-2 pr-4 font-medium">Mobile Number</th>
                      <th className="py-2 pr-4 font-medium">Ordered (How Many Times)</th>
                      <th className="py-2 pr-4 font-medium">Signed In</th>
                      <th className="py-2 pr-4 font-medium">Total Spend</th>
                      <th className="py-2 font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {(() => {
                      const ordersByUid = new Map<string, OrderRecord[]>();
                      const ordersByPhone = new Map<string, OrderRecord[]>();
                      for (const o of allOrders) {
                        if (o.customerId) {
                          const list = ordersByUid.get(o.customerId);
                          if (list) list.push(o);
                          else ordersByUid.set(o.customerId, [o]);
                        }
                        if (o.customerPhone) {
                          const list = ordersByPhone.get(o.customerPhone);
                          if (list) list.push(o);
                          else ordersByPhone.set(o.customerPhone, [o]);
                        }
                      }
                      const archivesByUid = new Map<string, CustomerHistoryArchiveRecord[]>();
                      const archivesByPhone = new Map<string, CustomerHistoryArchiveRecord[]>();
                      for (const arch of allOrderArchives) {
                        if (arch.customerId) {
                          const list = archivesByUid.get(arch.customerId);
                          if (list) list.push(arch);
                          else archivesByUid.set(arch.customerId, [arch]);
                        }
                        if (arch.customerPhone) {
                          const list = archivesByPhone.get(arch.customerPhone);
                          if (list) list.push(arch);
                          else archivesByPhone.set(arch.customerPhone, [arch]);
                        }
                      }
                      return customerRows.map((c) => {
                      const directMap = new Map<string, OrderRecord>();
                      for (const o of ordersByUid.get(c.uid) ?? []) directMap.set(o.orderId, o);
                      if (c.phone) {
                        for (const o of ordersByPhone.get(c.phone) ?? []) directMap.set(o.orderId, o);
                      }
                      const directOrders = Array.from(directMap.values());
                      const seenOrderIds = new Set(directMap.keys());
                      const archiveMap = new Map<string, CustomerHistoryArchiveRecord>();
                      for (const arch of archivesByUid.get(c.uid) ?? []) {
                        if (!seenOrderIds.has(arch.orderId)) archiveMap.set(arch.orderId, arch);
                      }
                      if (c.phone) {
                        for (const arch of archivesByPhone.get(c.phone) ?? []) {
                          if (!seenOrderIds.has(arch.orderId)) archiveMap.set(arch.orderId, arch);
                        }
                      }
                      const matchingArchives = Array.from(archiveMap.values());
                      const combinedHistory = [
                        ...directOrders.map((o) => ({
                          orderId: o.orderId,
                          finalAmount: o.finalAmount,
                          status: o.status,
                          paymentStatus: o.paymentStatus,
                          archived: o.adminArchived === true || o.isDeleted === true,
                        })),
                        ...matchingArchives.map((arch) => ({
                          orderId: arch.orderId,
                          finalAmount: arch.finalAmount,
                          status: arch.orderStatus,
                          paymentStatus: arch.paymentStatus,
                          archived: true,
                        })),
                      ];
                      const timesOrdered = Math.max(combinedHistory.length, c.orderCount);
                      const totalSpend = combinedHistory
                        .filter((o) => o.paymentStatus === 'successful' || o.paymentStatus === 'verified')
                        .reduce((s, o) => s + o.finalAmount, 0);
                      const isExpanded = selectedCustomerId === c.uid;
                      const isResettingThis = Boolean(c.phone && resetPinTarget?.phone === c.phone);
                      return (
                        <React.Fragment key={c.key}>
                          <tr>
                            <td className="py-2.5 pr-4">
                              <p className="font-semibold text-zinc-900">{c.name}</p>
                              {c.email && (
                                <p className="text-[11px] text-zinc-500">{c.email}</p>
                              )}
                            </td>
                            <td className="py-2.5 pr-4 font-mono">{c.phone}</td>
                            <td className="py-2.5 pr-4 font-mono tabular-nums font-semibold text-zinc-900">
                              {timesOrdered} {timesOrdered === 1 ? 'time' : 'times'}
                            </td>
                            <td className="py-2.5 pr-4 font-mono tabular-nums text-zinc-600">
                              {c.loginCount} {c.loginCount === 1 ? 'time' : 'times'}
                            </td>
                            <td className="py-2.5 pr-4 font-mono tabular-nums font-semibold">
                              {formatRupees(totalSpend)}
                            </td>
                            <td className="py-2.5">
                              <div className="flex flex-wrap items-center gap-3">
                                <button
                                  type="button"
                                  onClick={() => handleInspectCustomer(c.uid)}
                                  className="text-xs font-semibold text-[#D97706] hover:underline"
                                >
                                  {isExpanded ? 'Hide Details' : 'Addresses & Orders'}
                                </button>
                                {c.phone && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAdminCustomerPinError('');
                                      setAdminCustomerPinInput('');
                                      setResetPinTarget(
                                        isResettingThis
                                          ? null
                                          : { phone: c.phone, name: c.name }
                                      );
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 border border-zinc-300 rounded-md text-[11px] font-semibold text-zinc-800 hover:bg-zinc-50"
                                  >
                                    <KeyRound className="w-3 h-3 text-[#D97706]" />
                                    <span>{isResettingThis ? 'Cancel PIN Reset' : 'Reset PIN'}</span>
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                          {isResettingThis && (
                            <tr>
                              <td colSpan={6} className="bg-amber-50/70 p-4 border-y border-amber-200">
                                <form
                                  onSubmit={handleAdminResetCustomerPin}
                                  className="flex flex-wrap items-center gap-3"
                                >
                                  <div className="text-xs text-amber-950 font-semibold">
                                    Set Temporary 4-Digit Password for {c.name} ({c.phone}):
                                  </div>
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    maxLength={4}
                                    required
                                    value={adminCustomerPinInput}
                                    onChange={(e) =>
                                      setAdminCustomerPinInput(
                                        e.target.value.replace(/\D/g, '').slice(0, 4)
                                      )
                                    }
                                    placeholder="e.g. 2468"
                                    className="w-28 px-3 py-1.5 bg-white border border-amber-300 rounded-lg text-xs font-mono tracking-[0.25em]"
                                  />
                                  <button
                                    type="submit"
                                    disabled={resettingCustomerPin}
                                    className="px-3.5 py-1.5 bg-[#0A0A0B] text-white text-xs font-semibold rounded-lg disabled:opacity-60"
                                  >
                                    {resettingCustomerPin ? 'Updating...' : 'Save New 4-Digit PIN'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setResetPinTarget(null);
                                      setAdminCustomerPinError('');
                                    }}
                                    className="px-3 py-1.5 bg-white border border-zinc-300 text-zinc-700 text-xs font-semibold rounded-lg"
                                  >
                                    Cancel
                                  </button>
                                  {adminCustomerPinError && (
                                    <span className="text-xs font-medium text-red-700">
                                      {adminCustomerPinError}
                                    </span>
                                  )}
                                </form>
                              </td>
                            </tr>
                          )}
                          {isExpanded && (
                            <tr>
                              <td colSpan={6} className="bg-zinc-50 p-4 space-y-3">
                                <div>
                                  <p className="font-semibold text-zinc-900 mb-1">
                                    Saved Addresses ({selectedCustomerAddresses.length})
                                  </p>
                                  {selectedCustomerAddresses.length === 0 ? (
                                    <p className="text-zinc-500">No saved addresses.</p>
                                  ) : (
                                    <ul className="space-y-1 text-zinc-700">
                                      {selectedCustomerAddresses.map((addr) => (
                                        <li key={addr.id}>
                                          • {addr.label}: {addr.apartmentName}
                                          {addr.blockOrTower ? `, ${addr.blockOrTower}` : ''}
                                          {addr.floorNumber ? `, Floor ${addr.floorNumber}` : ''}
                                          {addr.flatNumber ? `, Flat ${addr.flatNumber}` : ''} (
                                          {addr.deliveryLocationName ||
                                            (addr.community === 'brigade_eldorado'
                                              ? 'Brigade Eldorado'
                                              : 'Nearby Community')}
                                          )
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                                <div>
                                  <p className="font-semibold text-zinc-900 mb-1">
                                    Order History ({combinedHistory.length} {combinedHistory.length === 1 ? 'time' : 'times'})
                                  </p>
                                  {combinedHistory.length === 0 ? (
                                    <p className="text-zinc-500">No orders placed yet.</p>
                                  ) : (
                                    <ul className="space-y-1 text-zinc-700">
                                      {combinedHistory.map((o) => (
                                        <li key={o.orderId}>
                                          • <span className="font-mono">{o.orderId}</span> —{' '}
                                          {formatRupees(o.finalAmount)} ({o.status} · Payment:{' '}
                                          {o.paymentStatus})
                                          {'festiveDiscountAmount' in o && Number(o.festiveDiscountAmount || 0) > 0 && (
                                            <span className="ml-1.5 text-emerald-700 font-semibold">
                                              · Offer −{formatRupees(Number(o.festiveDiscountAmount || 0))}
                                            </span>
                                          )}
                                          {o.archived && (
                                            <span className="ml-1.5 px-1.5 py-0.5 rounded bg-zinc-200 text-zinc-700 text-[10px] font-semibold">
                                              Archived
                                            </span>
                                          )}
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    });
                    })()}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })()}

      {/* TAB 7: REPORTS & SETTINGS */}
      {activeTab === 'reports' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Restaurant Settings */}
          <div className="lg:col-span-6 bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
            <h2 className="text-lg font-bold text-zinc-900">Restaurant Settings</h2>
            <form onSubmit={handleSaveSettings} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  WhatsApp Number for Party Cakes (e.g. 9198XXXXXXXX)
                </label>
                <input
                  type="tel"
                  value={settingsForm.whatsappNumber}
                  onChange={(e) =>
                    setSettingsForm((p) => ({ ...p, whatsappNumber: e.target.value }))
                  }
                  placeholder="Enter official WhatsApp number"
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Contact Phone
                  </label>
                  <input
                    type="text"
                    value={settingsForm.contactPhone}
                    onChange={(e) =>
                      setSettingsForm((p) => ({ ...p, contactPhone: e.target.value }))
                    }
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Contact Email
                  </label>
                  <input
                    type="email"
                    value={settingsForm.contactEmail}
                    onChange={(e) =>
                      setSettingsForm((p) => ({ ...p, contactEmail: e.target.value }))
                    }
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-start">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Default Prep Mins
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={1440}
                    value={settingsForm.defaultPrepMinutes}
                    onChange={(e) =>
                      setSettingsForm((p) => ({
                        ...p,
                        defaultPrepMinutes: Number(e.target.value),
                      }))
                    }
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Auto Off (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={settingsForm.autoDiscountPerItem}
                    onChange={(e) =>
                      setSettingsForm((p) => ({
                        ...p,
                        autoDiscountPerItem: Number(e.target.value),
                      }))
                    }
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs font-mono"
                  />
                </div>
                <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-2.5 space-y-1">
                  <p className="text-[11px] font-semibold text-zinc-700">
                    Checkout Charges &amp; Fees
                  </p>
                  <p className="text-[11px] text-zinc-500">
                    {checkoutCharges.filter((c) => c.enabled).length} active charge(s)
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('charges')}
                    className="text-[11px] font-bold text-[#D97706] underline"
                  >
                    Manage Charges &amp; Fees &rarr;
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Multi-Item Prep Time Formula
                  </label>
                  <select
                    value={settingsForm.prepCalculationMethod}
                    onChange={(e) =>
                      setSettingsForm((p) => ({
                        ...p,
                        prepCalculationMethod: e.target.value as 'max' | 'sum' | 'max_plus_buffer',
                      }))
                    }
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
                  >
                    <option value="max">Parallel Kitchen (Highest item time)</option>
                    <option value="max_plus_buffer">Highest item time + Buffer</option>
                    <option value="sum">Sequential Kitchen (Sum of item times)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Extra Buffer Mins (if Highest + Buffer)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={240}
                    value={settingsForm.prepBufferMinutes}
                    onChange={(e) =>
                      setSettingsForm((p) => ({
                        ...p,
                        prepBufferMinutes: Number(e.target.value),
                      }))
                    }
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs font-mono"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs font-medium text-zinc-800 pt-1">
                <input
                  type="checkbox"
                  checked={settingsForm.isAcceptingOrders}
                  onChange={(e) =>
                    setSettingsForm((p) => ({ ...p, isAcceptingOrders: e.target.checked }))
                  }
                />
                <span>Accepting New Online Orders (Synced with Master Switch above)</span>
              </label>

              <div className="pt-4 mt-2 border-t border-zinc-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-zinc-900 uppercase tracking-wider">
                      Checkout Notice (Fresh Food Preparation)
                    </p>
                    <p className="text-[11px] text-zinc-500 mt-0.5">
                      Displayed above the final payment button on desktop &amp; mobile checkout.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settingsForm.checkoutNoticeEnabled}
                      onChange={(e) =>
                        setSettingsForm((p) => ({
                          ...p,
                          checkoutNoticeEnabled: e.target.checked,
                        }))
                      }
                    />
                    <span>{settingsForm.checkoutNoticeEnabled ? 'Enabled' : 'Disabled'}</span>
                  </label>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Notice Heading
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={settingsForm.checkoutNoticeHeading}
                    onChange={(e) =>
                      setSettingsForm((p) => ({
                        ...p,
                        checkoutNoticeHeading: e.target.value,
                      }))
                    }
                    placeholder={DEFAULT_CHECKOUT_NOTICE_HEADING}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Notice Description
                  </label>
                  <textarea
                    rows={6}
                    maxLength={1500}
                    value={settingsForm.checkoutNoticeBody}
                    onChange={(e) =>
                      setSettingsForm((p) => ({
                        ...p,
                        checkoutNoticeBody: e.target.value,
                      }))
                    }
                    placeholder={DEFAULT_CHECKOUT_NOTICE_BODY}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs leading-relaxed"
                  />
                  <p className="text-[10px] text-zinc-500 mt-1">
                    Leave a blank line between paragraphs. Saved changes appear immediately on checkout.
                  </p>
                </div>
              </div>

              <div className="pt-4 mt-2 border-t border-zinc-200 space-y-3">
                <p className="text-xs font-bold text-zinc-900 uppercase tracking-wider">
                  Pixel Craft Studio Credit Contact (Editable)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      Studio Mobile Number
                    </label>
                    <input
                      type="text"
                      value={settingsForm.studioPhone}
                      onChange={(e) =>
                        setSettingsForm((p) => ({ ...p, studioPhone: e.target.value }))
                      }
                      placeholder="+91 7483000209"
                      className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      Studio Email
                    </label>
                    <input
                      type="email"
                      value={settingsForm.studioEmail}
                      onChange={(e) =>
                        setSettingsForm((p) => ({ ...p, studioEmail: e.target.value }))
                      }
                      placeholder="pixelcraftstudio039@gmail.com"
                      className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Studio Instagram Link
                  </label>
                  <input
                    type="url"
                    value={settingsForm.studioInstagram}
                    onChange={(e) =>
                      setSettingsForm((p) => ({ ...p, studioInstagram: e.target.value }))
                    }
                    placeholder="https://www.instagram.com/pixel_craft1studio/"
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs font-mono"
                  />
                </div>
              </div>

              <button
                type="submit"
                className="px-5 py-2.5 bg-[#E88D14] text-black text-xs font-semibold rounded-lg"
              >
                Save Settings
              </button>
            </form>

            {/* Admin Team Management */}
            <div className="pt-6 border-t border-zinc-200 space-y-3">
              <h3 className="text-sm font-bold text-zinc-900">
                Admin Team ({allAdmins.length})
              </h3>
              <form onSubmit={handleAddAdmin} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  value={newAdminUid}
                  onChange={(e) => setNewAdminUid(e.target.value)}
                  placeholder="Firebase Auth UID"
                  className="px-3 py-2 border border-zinc-300 rounded-lg text-xs font-mono"
                />
                <input
                  type="text"
                  required
                  value={newAdminName}
                  onChange={(e) => setNewAdminName(e.target.value)}
                  placeholder="Admin Name"
                  className="px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                />
                <input
                  type="text"
                  value={newAdminPhone}
                  onChange={(e) => setNewAdminPhone(e.target.value)}
                  placeholder="Phone (+91...)"
                  className="px-3 py-2 border border-zinc-300 rounded-lg text-xs font-mono"
                />
                <select
                  value={newAdminRole}
                  onChange={(e) => setNewAdminRole(e.target.value as 'super_admin' | 'manager')}
                  className="px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                >
                  <option value="manager">Manager</option>
                  <option value="super_admin">Super Admin</option>
                </select>
                <button
                  type="submit"
                  className="sm:col-span-2 py-2 bg-[#0A0A0B] text-white text-xs font-semibold rounded-lg"
                >
                  Grant Admin Access
                </button>
              </form>
            </div>
          </div>

          {/* Date-Filtered Sales, Order & Payment Reports */}
          <div className="lg:col-span-6 bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-zinc-900">Sales & Payment Reports</h2>
              <button
                type="button"
                onClick={exportCsvReport}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-zinc-100 text-zinc-900 text-xs font-semibold rounded-lg hover:bg-zinc-200"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export CSV</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">From Date</label>
                <input
                  type="date"
                  value={reportStart}
                  onChange={(e) => setReportStart(e.target.value)}
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">To Date</label>
                <input
                  type="date"
                  value={reportEnd}
                  onChange={(e) => setReportEnd(e.target.value)}
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3 p-4 bg-zinc-50 border border-zinc-200 rounded-xl text-center">
              <div>
                <p className="text-[11px] text-zinc-500">Filtered Orders</p>
                <p className="text-lg font-bold font-mono tabular-nums">
                  {filteredReportsOrders.length}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-zinc-500">Paid Orders</p>
                <p className="text-lg font-bold font-mono tabular-nums">
                  {filteredReportsOrders.filter((o) => o.paymentStatus === 'successful' || o.paymentStatus === 'verified').length}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-zinc-500">Paid Revenue</p>
                <p className="text-lg font-bold font-mono tabular-nums">
                  {formatRupees(
                    filteredReportsOrders
                      .filter((o) => o.paymentStatus === 'successful' || o.paymentStatus === 'verified')
                      .reduce((s, o) => s + o.finalAmount, 0)
                  )}
                </p>
              </div>
            </div>

            <div className="max-h-72 overflow-y-auto divide-y divide-zinc-100 text-xs">
              {filteredReportsOrders.map((o) => (
                <div key={o.orderId} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-mono font-semibold text-zinc-900">{o.orderId}</p>
                    <p className="text-zinc-500">
                      {o.customerName} · {o.status}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono font-bold text-zinc-900">{formatRupees(o.finalAmount)}</p>
                    <p className="uppercase text-[10px] text-zinc-500">{o.paymentStatus}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 10B: ADVERTISEMENT MANAGEMENT */}
      {activeTab === 'advertisements' && (
        <AdvertisementManagementTab
          adminUid={user?.uid || ''}
          getAdminApiAuthHeaders={getAdminApiAuthHeaders}
          onNotice={showNotice}
          onAudit={recordAdminAudit}
        />
      )}

      {/* TAB 11: BUSINESS ACCOUNTS & GST */}
      {activeTab === 'accounts' && (
        <BusinessAccountsModule
          role={adminRole || 'super_admin'}
          foodMenu={foodMenu}
          cakeMenu={cakeMenu}
          getAdminApiAuthHeaders={getAdminApiAuthHeaders}
        />
      )}

      {/* SOFT DELETE ORDER CONFIRMATION MODAL */}
      {softDeleteModalTarget && softDeleteModalTarget.length > 0 && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-zinc-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-red-50 text-red-700 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-zinc-900">
                  {softDeleteModalTarget.length === 1
                    ? `Delete Order ${softDeleteModalTarget[0].orderId}?`
                    : `Delete ${softDeleteModalTarget.length} Selected Orders?`}
                </h3>
                <p className="text-xs text-zinc-600 mt-1">
                  This removes the selected order{softDeleteModalTarget.length === 1 ? '' : 's'} from the Active Orders panel and archives them under Deleted Orders.
                </p>
                <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 mt-2.5">
                  Customer order history, payment records, invoices, GST records, sales reports, and accounting data remain permanently preserved. You can restore anytime from Deleted Orders.
                </p>
              </div>
            </div>

            {softDeleteModalTarget.length > 1 && (
              <div className="max-h-32 overflow-y-auto bg-zinc-50 border border-zinc-200 rounded-lg p-2.5 text-xs space-y-1">
                {softDeleteModalTarget.map((o) => (
                  <div key={o.firestoreDocId || o.orderId} className="flex justify-between gap-2">
                    <span className="font-mono font-semibold text-zinc-900">{o.orderId}</span>
                    <span className="text-zinc-600 truncate">
                      {o.customerName} · {formatRupees(o.finalAmount)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {softDeleteError && (
              <div className="px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 font-medium">
                {softDeleteError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={orderDeleteBusy}
                onClick={() => {
                  setSoftDeleteError('');
                  setSoftDeleteModalTarget(null);
                }}
                className="px-4 py-2 rounded-lg border border-zinc-300 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={orderDeleteBusy}
                onClick={handleConfirmSoftDelete}
                className="px-4 py-2 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-700 disabled:opacity-60"
              >
                {orderDeleteBusy
                  ? 'Removing...'
                  : softDeleteModalTarget.length === 1
                    ? 'Confirm Delete Order'
                    : `Confirm Delete (${softDeleteModalTarget.length})`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PERMANENT DELETE ORDER CONFIRMATION MODAL */}
      {permanentDeleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-red-300 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-red-100 text-red-700 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-red-900">
                  Permanently Delete Order {permanentDeleteTarget.orderId}?
                </h3>
                <p className="text-xs text-zinc-700 mt-1">
                  This permanently removes order <strong className="font-mono">{permanentDeleteTarget.orderId}</strong> and its subcollection records from Firestore. <strong>This action cannot be undone.</strong>
                </p>
                <p className="text-xs text-zinc-600 bg-zinc-50 border border-zinc-200 rounded-lg px-3 py-2 mt-2.5">
                  Customer history archive (<span className="font-mono">customer_history_archives</span>), customer profile, and Razorpay payment records will remain intact.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={orderDeleteBusy}
                onClick={() => setPermanentDeleteTarget(null)}
                className="px-4 py-2 rounded-lg border border-zinc-300 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={orderDeleteBusy}
                onClick={handleConfirmPermanentDelete}
                className="px-4 py-2 rounded-lg bg-red-700 text-white text-xs font-bold hover:bg-red-800 disabled:opacity-60"
              >
                {orderDeleteBusy ? 'Deleting Permanently...' : 'Permanently Delete Forever'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
