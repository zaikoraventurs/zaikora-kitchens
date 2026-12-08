import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Copy,
  Download,
  Edit2,
  ExternalLink,
  Eye,
  Filter,
  Image as ImageIcon,
  IndianRupee,
  Megaphone,
  MessageCircle,
  Package,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
} from 'firebase/firestore';
import {
  AD_BUSINESS_CATEGORIES,
  DEFAULT_AD_PACKAGES,
  DEFAULT_AD_SETTINGS,
  addDaysToIstDateString,
  buildFairAdRotationQueue,
  deleteAdvertisementAndCleanupStorage,
  deriveEffectiveAdStatus,
  diffDaysBetweenYmd,
  formatAdDateDisplay,
  getTodayIstDateString,
  isAdvertisementEligibleForPublic,
  resolveAdDestination,
  sanitizeExternalAdUrl,
  saveAdPackageRecord,
  saveAdSettingsConfig,
  saveAdvertisementWithPublicMirror,
  uploadAdBannerFromGallery,
} from '../../lib/advertising';
import { parseApiResponse } from '../../lib/api';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { formatRupees } from '../../lib/pricing';
import type {
  AdAnalyticsSummary,
  AdPackageRecord,
  AdPaymentRecord,
  AdPaymentStatus,
  AdPrimaryLinkType,
  AdPriority,
  AdSettingsRecord,
  AdStatus,
  AdvertisementRecord,
} from '../../types';

interface AdvertisementManagementTabProps {
  adminUid: string;
  getAdminApiAuthHeaders: () => Promise<Record<string, string>>;
  onNotice: (msg: string) => void;
  onAudit: (action: string, target: string, details: string) => Promise<void>;
}

type AdSubTab = 'library' | 'packages' | 'payments' | 'rotation' | 'analytics';

interface AdFormState {
  advertisementId: string;
  isCreate: boolean;
  businessName: string;
  advertisementTitle: string;
  description: string;
  category: string;
  contactPerson: string;
  contactNumber: string;
  websiteUrl: string;
  whatsappUrl: string;
  instagramUrl: string;
  primaryLinkType: AdPrimaryLinkType;
  imageStoragePath: string;
  imageDownloadUrl: string;
  imageDerivativeStoragePath: string;
  imageDerivativeUrl: string;
  imageMimeType: string;
  imageFileSize: number;
  imageWidth: number;
  imageHeight: number;
  packageId: string;
  packageName: string;
  packageDurationDays: number;
  price: number;
  amountPaid: number;
  requiresPayment: boolean;
  startDate: string;
  expiryDate: string;
  priority: AdPriority;
  status: AdStatus;
  approvalStatus: 'approved' | 'pending' | 'rejected';
  paymentStatus: AdPaymentStatus;
  paymentHistory: AdPaymentRecord[];
  initialPaymentMethod: string;
  initialPaymentRef: string;
  initialPaymentDate: string;
  initialPaymentNotes: string;
  internalNotes: string;
  impressionsCount: number;
  clicksCount: number;
  brokenImageErrors: number;
  lastBrokenImageAt: string;
  createdBy: string;
}

const CUSTOM_PACKAGE_ID = '__custom__';

function createInitialAdForm(
  adminUid: string,
  packages: AdPackageRecord[]
): AdFormState {
  const todayIst = getTodayIstDateString();
  const activePkgs = packages.filter((p) => p.active);
  const firstPkg = activePkgs[0] || DEFAULT_AD_PACKAGES[0];
  const durationDays = firstPkg.durationDays || 7;
  return {
    advertisementId: `ad_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    isCreate: true,
    businessName: '',
    advertisementTitle: '',
    description: '',
    category: AD_BUSINESS_CATEGORIES[0],
    contactPerson: '',
    contactNumber: '',
    websiteUrl: '',
    whatsappUrl: '',
    instagramUrl: '',
    primaryLinkType: 'website',
    imageStoragePath: '',
    imageDownloadUrl: '',
    imageDerivativeStoragePath: '',
    imageDerivativeUrl: '',
    imageMimeType: '',
    imageFileSize: 0,
    imageWidth: 0,
    imageHeight: 0,
    packageId: firstPkg.packageId,
    packageName: firstPkg.name,
    packageDurationDays: durationDays,
    price: firstPkg.price,
    amountPaid: 0,
    requiresPayment: true,
    startDate: todayIst,
    expiryDate: addDaysToIstDateString(todayIst, durationDays),
    priority: firstPkg.defaultPriority,
    status: 'draft',
    approvalStatus: 'pending',
    paymentStatus: 'pending',
    paymentHistory: [],
    initialPaymentMethod: 'UPI',
    initialPaymentRef: '',
    initialPaymentDate: todayIst,
    initialPaymentNotes: '',
    internalNotes: '',
    impressionsCount: 0,
    clicksCount: 0,
    brokenImageErrors: 0,
    lastBrokenImageAt: '',
    createdBy: adminUid,
  };
}

function adToFormState(ad: AdvertisementRecord, adminUid: string): AdFormState {
  const todayIst = getTodayIstDateString();
  return {
    advertisementId: ad.advertisementId,
    isCreate: false,
    businessName: ad.businessName,
    advertisementTitle: ad.advertisementTitle,
    description: ad.description || '',
    category: ad.category || AD_BUSINESS_CATEGORIES[0],
    contactPerson: ad.contactPerson || '',
    contactNumber: ad.contactNumber || '',
    websiteUrl: ad.websiteUrl || '',
    whatsappUrl: ad.whatsappUrl || '',
    instagramUrl: ad.instagramUrl || '',
    primaryLinkType: ad.primaryLinkType || 'website',
    imageStoragePath: ad.imageStoragePath || '',
    imageDownloadUrl: ad.imageDownloadUrl || '',
    imageDerivativeStoragePath: ad.imageDerivativeStoragePath || '',
    imageDerivativeUrl: ad.imageDerivativeUrl || '',
    imageMimeType: ad.imageMimeType || '',
    imageFileSize: Number(ad.imageFileSize) || 0,
    imageWidth: Number(ad.imageWidth) || 0,
    imageHeight: Number(ad.imageHeight) || 0,
    packageId: ad.packageId || CUSTOM_PACKAGE_ID,
    packageName: ad.packageName || 'Custom Package',
    packageDurationDays: Number(ad.packageDurationDays) || 7,
    price: Number(ad.price) || 0,
    amountPaid: Number(ad.amountPaid) || 0,
    requiresPayment: ad.requiresPayment !== false,
    startDate: ad.startDate || todayIst,
    expiryDate: ad.expiryDate || todayIst,
    priority: ad.priority || 'standard',
    status: ad.status || 'draft',
    approvalStatus: ad.approvalStatus || 'pending',
    paymentStatus: ad.paymentStatus || 'pending',
    paymentHistory: Array.isArray(ad.paymentHistory) ? ad.paymentHistory : [],
    initialPaymentMethod: 'UPI',
    initialPaymentRef: '',
    initialPaymentDate: todayIst,
    initialPaymentNotes: '',
    internalNotes: ad.internalNotes || '',
    impressionsCount: Number(ad.impressionsCount) || 0,
    clicksCount: Number(ad.clicksCount) || 0,
    brokenImageErrors: Number(ad.brokenImageErrors) || 0,
    lastBrokenImageAt: ad.lastBrokenImageAt || '',
    createdBy: ad.createdBy || adminUid,
  };
}

export function AdvertisementManagementTab({
  adminUid,
  getAdminApiAuthHeaders,
  onNotice,
  onAudit,
}: AdvertisementManagementTabProps) {
  const [subTab, setSubTab] = useState<AdSubTab>('library');
  const [ads, setAds] = useState<AdvertisementRecord[]>([]);
  const [packages, setPackages] = useState<AdPackageRecord[]>([]);
  const [adSettings, setAdSettings] = useState<AdSettingsRecord>(DEFAULT_AD_SETTINGS);
  const [settingsForm, setSettingsForm] = useState<AdSettingsRecord>(DEFAULT_AD_SETTINGS);
  const [serverAnalytics, setServerAnalytics] = useState<Record<string, AdAnalyticsSummary>>({});
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);

  // Library search, filter, sort, pagination
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [paymentFilter, setPaymentFilter] = useState<string>('All');
  const [dateFromFilter, setDateFromFilter] = useState('');
  const [dateToFilter, setDateToFilter] = useState('');
  const [sortBy, setSortBy] = useState<'newest' | 'expiry' | 'priority'>('newest');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(12);

  // Create / Edit Ad Modal
  const [showAdFormModal, setShowAdFormModal] = useState(false);
  const [adForm, setAdForm] = useState<AdFormState>(() => createInitialAdForm(adminUid, []));
  const [pendingGalleryFile, setPendingGalleryFile] = useState<File | null>(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string>('');
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [savingAd, setSavingAd] = useState(false);
  const [adFormError, setAdFormError] = useState('');
  const [adFormSuccess, setAdFormSuccess] = useState('');
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  // Preview, Delete & Record Payment Modals
  const [previewAd, setPreviewAd] = useState<AdvertisementRecord | null>(null);
  const [deleteTargetAd, setDeleteTargetAd] = useState<AdvertisementRecord | null>(null);
  const [deletingAd, setDeletingAd] = useState(false);
  const [paymentTargetAd, setPaymentTargetAd] = useState<AdvertisementRecord | null>(null);
  const [payAmountInput, setPayAmountInput] = useState('');
  const [payDateInput, setPayDateInput] = useState(() => getTodayIstDateString());
  const [payMethodInput, setPayMethodInput] = useState('UPI');
  const [payTxnRefInput, setPayTxnRefInput] = useState('');
  const [payNotesInput, setPayNotesInput] = useState('');
  const [payStatusOverride, setPayStatusOverride] = useState<AdPaymentStatus | 'auto'>('auto');
  const [savingPayment, setSavingPayment] = useState(false);

  // Package Modal / Form
  const [editingPkg, setEditingPkg] = useState<Omit<AdPackageRecord, 'createdAt' | 'updatedAt'> | null>(null);
  const [isNewPkg, setIsNewPkg] = useState(false);
  const [savingPkg, setSavingPkg] = useState(false);

  // Rotation & Visibility save state
  const [savingSettings, setSavingSettings] = useState(false);

  const todayIst = getTodayIstDateString();

  // Firestore real-time listeners
  useEffect(() => {
    const unsubAds = onSnapshot(
      query(collection(db, 'advertisements'), orderBy('createdAt', 'desc')),
      (snap) => {
        setAds(snap.docs.map((d) => d.data() as AdvertisementRecord));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'advertisements')
    );

    const unsubPackages = onSnapshot(
      query(collection(db, 'ad_packages'), orderBy('sortOrder', 'asc')),
      (snap) => {
        setPackages(snap.docs.map((d) => d.data() as AdPackageRecord));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'ad_packages')
    );

    const unsubSettings = onSnapshot(
      doc(db, 'ad_settings', 'config'),
      (snap) => {
        if (snap.exists()) {
          const raw = snap.data() as Partial<AdSettingsRecord>;
          const merged: AdSettingsRecord = {
            ...DEFAULT_AD_SETTINGS,
            ...raw,
            id: 'config',
            sectionVisible: raw.sectionVisible !== false,
            rotationPaused: Boolean(raw.rotationPaused),
            displayDurationSeconds: Math.max(
              3,
              Math.min(60, Math.round(Number(raw.displayDurationSeconds) || 6))
            ),
            standardWeight: Math.max(1, Math.min(10, Math.round(Number(raw.standardWeight) || 1))),
            premiumWeight: Math.max(1, Math.min(15, Math.round(Number(raw.premiumWeight) || 2))),
            exclusiveWeight: Math.max(1, Math.min(20, Math.round(Number(raw.exclusiveWeight) || 3))),
            exclusiveSlotMode:
              raw.exclusiveSlotMode === 'weighted' ? 'weighted' : 'spotlight_first',
            maxImageUploadMb: Math.max(
              1,
              Math.min(10, Math.round(Number(raw.maxImageUploadMb) || 5))
            ),
          };
          setAdSettings(merged);
          setSettingsForm(merged);
        } else {
          setAdSettings(DEFAULT_AD_SETTINGS);
          setSettingsForm(DEFAULT_AD_SETTINGS);
        }
      },
      () => {
        // Non-fatal fallback
      }
    );

    return () => {
      unsubAds();
      unsubPackages();
      unsubSettings();
    };
  }, []);

  const refreshServerAnalytics = async () => {
    setLoadingAnalytics(true);
    try {
      const headers = await getAdminApiAuthHeaders();
      const res = await fetch('/api/admin/ads/analytics', {
        credentials: 'include',
        headers,
      });
      const parsed = await parseApiResponse<{
        ok?: boolean;
        summaries?: Record<string, AdAnalyticsSummary>;
      }>(res);
      if (res.ok && parsed.isJson && parsed.data?.summaries) {
        setServerAnalytics(parsed.data.summaries);
      }
    } catch {
      // Non-fatal analytics refresh
    } finally {
      setLoadingAnalytics(false);
    }
  };

  useEffect(() => {
    refreshServerAnalytics();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Revoke object URL when modal closes or pending file changes
  useEffect(() => {
    return () => {
      if (pendingPreviewUrl) {
        URL.revokeObjectURL(pendingPreviewUrl);
      }
    };
  }, [pendingPreviewUrl]);

  const effectivePackages = useMemo<AdPackageRecord[]>(() => {
    if (packages.length > 0) return packages;
    return DEFAULT_AD_PACKAGES.map((p) => ({ ...p }));
  }, [packages]);

  // Merge Firestore baseline + live server analytics summary
  const getAdStats = (ad: AdvertisementRecord) => {
    const srv = serverAnalytics[ad.advertisementId];
    const impressions = Math.max(Number(ad.impressionsCount) || 0, srv?.impressionsCount || 0);
    const clicks = Math.max(Number(ad.clicksCount) || 0, srv?.clicksCount || 0);
    const brokenCount = Math.max(Number(ad.brokenImageErrors) || 0, srv?.brokenImageCount || 0);
    const ctr = impressions > 0 ? ((clicks / impressions) * 100).toFixed(2) : '0.00';
    return {
      impressions,
      clicks,
      ctr,
      brokenCount,
      lastImpressionAt: srv?.lastImpressionAt,
      lastClickAt: srv?.lastClickAt,
      lastBrokenImageAt: srv?.lastBrokenImageAt || ad.lastBrokenImageAt,
      lastBrokenImageUrl: srv?.lastBrokenImageUrl,
    };
  };

  // KPI Metrics (Strictly separate from restaurant sales)
  const kpis = useMemo(() => {
    let activeAds = 0;
    let pausedAds = 0;
    let pendingApproval = 0;
    let expiredAds = 0;
    let paidAds = 0;
    let unpaidAds = 0;
    let totalImpressions = 0;
    let totalClicks = 0;
    let totalAdRevenue = 0;
    let totalOutstanding = 0;

    for (const ad of ads) {
      if (ad.status === 'deleted') continue;
      const eff = deriveEffectiveAdStatus(ad, todayIst);
      if (eff === 'active' && isAdvertisementEligibleForPublic(ad, todayIst)) {
        activeAds += 1;
      } else if (eff === 'active' && ad.requiresPayment && ad.paymentStatus !== 'paid') {
        unpaidAds += 1;
      }
      if (eff === 'paused') pausedAds += 1;
      if (eff === 'pending_approval') pendingApproval += 1;
      if (eff === 'expired') expiredAds += 1;

      if (ad.paymentStatus === 'paid') paidAds += 1;
      else if (ad.paymentStatus === 'pending' || ad.paymentStatus === 'partially_paid') {
        unpaidAds += 1;
      }

      const st = serverAnalytics[ad.advertisementId];
      totalImpressions += Math.max(Number(ad.impressionsCount) || 0, st?.impressionsCount || 0);
      totalClicks += Math.max(Number(ad.clicksCount) || 0, st?.clicksCount || 0);
      if (ad.paymentStatus !== 'refunded' && ad.paymentStatus !== 'cancelled') {
        totalAdRevenue += Number(ad.amountPaid) || 0;
        totalOutstanding += Number(ad.outstandingAmount) || 0;
      }
    }

    // Recompute unpaidAds accurately by paymentStatus
    const exactUnpaid = ads.filter(
      (a) =>
        a.status !== 'deleted' &&
        (a.paymentStatus === 'pending' || a.paymentStatus === 'partially_paid')
    ).length;

    return {
      totalAds: ads.filter((a) => a.status !== 'deleted').length,
      activeAds,
      pausedAds,
      pendingApproval,
      expiredAds,
      paidAds,
      unpaidAds: exactUnpaid,
      totalImpressions,
      totalClicks,
      totalAdRevenue,
      totalOutstanding,
    };
  }, [ads, serverAnalytics, todayIst]);

  // Filtered + Sorted Library
  const filteredAds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = ads.filter((ad) => {
      if (ad.status === 'deleted') return false;
      if (q) {
        const hay = `${ad.businessName} ${ad.advertisementTitle} ${ad.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (categoryFilter !== 'All' && ad.category !== categoryFilter) return false;
      const effStatus = deriveEffectiveAdStatus(ad, todayIst);
      if (statusFilter !== 'All') {
        if (statusFilter === 'active_public') {
          if (!isAdvertisementEligibleForPublic(ad, todayIst)) return false;
        } else if (effStatus !== statusFilter && ad.status !== statusFilter) {
          return false;
        }
      }
      if (paymentFilter !== 'All' && ad.paymentStatus !== paymentFilter) return false;
      if (dateFromFilter && ad.expiryDate < dateFromFilter) return false;
      if (dateToFilter && ad.startDate > dateToFilter) return false;
      return true;
    });

    const priorityRank: Record<AdPriority, number> = { exclusive: 0, premium: 1, standard: 2 };
    list.sort((a, b) => {
      if (sortBy === 'expiry') {
        return a.expiryDate.localeCompare(b.expiryDate);
      }
      if (sortBy === 'priority') {
        const r = priorityRank[a.priority] - priorityRank[b.priority];
        return r !== 0 ? r : a.businessName.localeCompare(b.businessName);
      }
      return b.advertisementId.localeCompare(a.advertisementId);
    });
    return list;
  }, [
    ads,
    searchQuery,
    categoryFilter,
    statusFilter,
    paymentFilter,
    dateFromFilter,
    dateToFilter,
    sortBy,
    todayIst,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredAds.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const pagedAds = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredAds.slice(start, start + pageSize);
  }, [filteredAds, safePage, pageSize]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, categoryFilter, statusFilter, paymentFilter, dateFromFilter, dateToFilter, sortBy, pageSize]);

  const openCreateAdModal = () => {
    if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl);
    setPendingGalleryFile(null);
    setPendingPreviewUrl('');
    setUploadProgress(0);
    setAdFormError('');
    setAdFormSuccess('');
    setAdForm(createInitialAdForm(adminUid, effectivePackages));
    setShowAdFormModal(true);
  };

  const openEditAdModal = (ad: AdvertisementRecord) => {
    if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl);
    setPendingGalleryFile(null);
    setPendingPreviewUrl('');
    setUploadProgress(0);
    setAdFormError('');
    setAdFormSuccess('');
    setAdForm(adToFormState(ad, adminUid));
    setShowAdFormModal(true);
  };

  const handleDuplicateAsDraft = (ad: AdvertisementRecord) => {
    if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl);
    setPendingGalleryFile(null);
    setPendingPreviewUrl('');
    setUploadProgress(0);
    setAdFormError('');
    setAdFormSuccess('');
    const cloned = adToFormState(ad, adminUid);
    const start = getTodayIstDateString();
    setAdForm({
      ...cloned,
      advertisementId: `ad_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      isCreate: true,
      advertisementTitle: `${cloned.advertisementTitle} (Copy)`.slice(0, 160),
      status: 'draft',
      approvalStatus: 'pending',
      paymentStatus: 'pending',
      amountPaid: 0,
      paymentHistory: [],
      startDate: start,
      expiryDate: addDaysToIstDateString(start, cloned.packageDurationDays || 7),
      impressionsCount: 0,
      clicksCount: 0,
      brokenImageErrors: 0,
      lastBrokenImageAt: '',
      createdBy: adminUid,
    });
    setShowAdFormModal(true);
  };

  const handleGalleryFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    setAdFormError('');
    setAdFormSuccess('');
    const file = e.target.files?.[0];
    if (!file) return;

    const maxMb = adSettings.maxImageUploadMb || 5;
    const ext = file.name.toLowerCase();
    const mime = (file.type || '').toLowerCase();
    const validType =
      ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(mime) ||
      /\.(jpg|jpeg|png|webp)$/.test(ext);

    if (!validType) {
      setAdFormError(`Unsupported format "${file.name}". Please select a JPG, JPEG, PNG, or WebP image.`);
      e.target.value = '';
      return;
    }
    if (file.size <= 0 || file.size > maxMb * 1024 * 1024) {
      setAdFormError(
        `File "${file.name}" exceeds the ${maxMb} MB banner limit (${(file.size / (1024 * 1024)).toFixed(2)} MB).`
      );
      e.target.value = '';
      return;
    }

    if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl);
    setPendingGalleryFile(file);
    setPendingPreviewUrl(URL.createObjectURL(file));
  };

  const handleClearSelectedGalleryFile = () => {
    if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl);
    setPendingGalleryFile(null);
    setPendingPreviewUrl('');
    setUploadProgress(0);
    if (galleryInputRef.current) galleryInputRef.current.value = '';
  };

  const handlePackageSelect = (pkgId: string) => {
    if (pkgId === CUSTOM_PACKAGE_ID) {
      setAdForm((prev) => ({
        ...prev,
        packageId: CUSTOM_PACKAGE_ID,
        packageName: 'Custom Package',
      }));
      return;
    }
    const found = effectivePackages.find((p) => p.packageId === pkgId);
    if (!found) return;
    setAdForm((prev) => ({
      ...prev,
      packageId: found.packageId,
      packageName: found.name,
      packageDurationDays: found.durationDays,
      price: found.price,
      priority: found.defaultPriority,
      expiryDate: addDaysToIstDateString(prev.startDate || todayIst, found.durationDays),
    }));
  };

  const handleSaveAdWorkflow = async (
    targetMode: 'draft' | 'pending_approval' | 'publish' | 'save_current'
  ) => {
    setAdFormError('');
    setAdFormSuccess('');

    if (!adForm.businessName.trim()) {
      setAdFormError('Business Name is required.');
      return;
    }
    if (!adForm.advertisementTitle.trim()) {
      setAdFormError('Advertisement Title is required.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(adForm.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(adForm.expiryDate)) {
      setAdFormError('Valid Start Date and Expiry Date (YYYY-MM-DD) are required.');
      return;
    }
    if (adForm.expiryDate < adForm.startDate) {
      setAdFormError('Expiry Date cannot be earlier than Start Date.');
      return;
    }

    // Validate external URLs cleanly before saving
    for (const [label, val, hint] of [
      ['Website URL', adForm.websiteUrl, 'website'],
      ['WhatsApp URL / Number', adForm.whatsappUrl, 'whatsapp'],
      ['Instagram URL / Handle', adForm.instagramUrl, 'instagram'],
    ] as const) {
      if (val.trim() && !sanitizeExternalAdUrl(val, hint)) {
        setAdFormError(`${label} is invalid or uses an unsafe link protocol.`);
        return;
      }
    }

    const willBeActive =
      targetMode === 'publish' || (targetMode === 'save_current' && adForm.status === 'active');
    const willBePending = targetMode === 'pending_approval';

    let nextStatus: AdStatus = adForm.status;
    let nextApproval: 'approved' | 'pending' | 'rejected' = adForm.approvalStatus;
    if (targetMode === 'draft') {
      nextStatus = 'draft';
      nextApproval = 'pending';
    } else if (willBePending) {
      nextStatus = 'pending_approval';
      nextApproval = 'pending';
    } else if (targetMode === 'publish') {
      nextStatus = 'active';
      nextApproval = 'approved';
    }

    // Require banner image when submitting for approval or publishing active
    const hasBannerImage = Boolean(pendingGalleryFile || adForm.imageDownloadUrl);
    if ((willBeActive || willBePending) && !hasBannerImage) {
      setAdFormError('Please upload an advertising banner image from Gallery before submitting or publishing.');
      return;
    }

    // Payment enforcement check before going public
    const finalPrice = Math.max(0, Math.round(Number(adForm.price) || 0));
    const finalPaid = Math.max(0, Math.round(Number(adForm.amountPaid) || 0));
    let finalPayStatus = adForm.paymentStatus;
    if (finalPaid >= finalPrice && finalPrice > 0 && finalPayStatus === 'pending') {
      finalPayStatus = 'paid';
    } else if (finalPaid > 0 && finalPaid < finalPrice && finalPayStatus === 'pending') {
      finalPayStatus = 'partially_paid';
    } else if (!adForm.requiresPayment && finalPrice === 0 && targetMode === 'publish') {
      // Complimentary/free partner ad allowed cleanly when requiresPayment is unchecked
    }

    if (willBeActive && adForm.requiresPayment && finalPayStatus !== 'paid') {
      setAdFormError(
        'This ad requires full payment before publishing live. Mark Payment Status as "Paid" (or disable "Requires Payment" for a complimentary slot), or save as Draft / Pending.'
      );
      return;
    }

    setSavingAd(true);
    try {
      let imageFields = {
        imageStoragePath: adForm.imageStoragePath,
        imageDownloadUrl: adForm.imageDownloadUrl,
        imageDerivativeStoragePath: adForm.imageDerivativeStoragePath || undefined,
        imageDerivativeUrl: adForm.imageDerivativeUrl || undefined,
        imageMimeType: adForm.imageMimeType || undefined,
        imageFileSize: adForm.imageFileSize || undefined,
        imageWidth: adForm.imageWidth || undefined,
        imageHeight: adForm.imageHeight || undefined,
      };

      if (pendingGalleryFile) {
        setUploadingImage(true);
        setUploadProgress(2);
        const uploaded = await uploadAdBannerFromGallery({
          file: pendingGalleryFile,
          advertisementId: adForm.advertisementId,
          maxImageMb: adSettings.maxImageUploadMb || 5,
          getAdminApiAuthHeaders,
          onProgress: (pct) => setUploadProgress(pct),
        });
        imageFields = {
          imageStoragePath: uploaded.imageStoragePath,
          imageDownloadUrl: uploaded.imageDownloadUrl,
          imageDerivativeStoragePath: uploaded.imageDerivativeStoragePath,
          imageDerivativeUrl: uploaded.imageDerivativeUrl,
          imageMimeType: uploaded.imageMimeType,
          imageFileSize: uploaded.imageFileSize,
          imageWidth: uploaded.imageWidth,
          imageHeight: uploaded.imageHeight,
        };
        setUploadingImage(false);
      }

      const nextPaymentHistory = [...adForm.paymentHistory];
      if (adForm.isCreate && finalPaid > 0 && nextPaymentHistory.length === 0) {
        nextPaymentHistory.push({
          paymentRecordId: `adpay_${Date.now()}`,
          amount: finalPaid,
          paidDate: adForm.initialPaymentDate || todayIst,
          method: adForm.initialPaymentMethod || 'UPI',
          transactionRef: adForm.initialPaymentRef.trim() || undefined,
          notes: adForm.initialPaymentNotes.trim() || 'Initial campaign payment',
          recordedBy: adminUid,
          recordedAt: new Date().toISOString(),
        });
      }

      const record: AdvertisementRecord = {
        advertisementId: adForm.advertisementId,
        businessName: adForm.businessName.trim(),
        advertisementTitle: adForm.advertisementTitle.trim(),
        description: adForm.description.trim() || undefined,
        category: adForm.category,
        contactPerson: adForm.contactPerson.trim() || undefined,
        contactNumber: adForm.contactNumber.trim() || undefined,
        websiteUrl: sanitizeExternalAdUrl(adForm.websiteUrl, 'website'),
        whatsappUrl: sanitizeExternalAdUrl(adForm.whatsappUrl, 'whatsapp'),
        instagramUrl: sanitizeExternalAdUrl(adForm.instagramUrl, 'instagram'),
        primaryLinkType: adForm.primaryLinkType,
        ...imageFields,
        packageId:
          adForm.packageId && adForm.packageId !== CUSTOM_PACKAGE_ID
            ? adForm.packageId
            : undefined,
        packageName: adForm.packageName.trim() || 'Custom Package',
        packageDurationDays: Math.max(1, Math.round(Number(adForm.packageDurationDays) || 7)),
        price: finalPrice,
        amountPaid: finalPaid,
        outstandingAmount:
          finalPayStatus === 'refunded' || finalPayStatus === 'cancelled'
            ? 0
            : Math.max(0, finalPrice - finalPaid),
        requiresPayment: adForm.requiresPayment,
        startDate: adForm.startDate,
        expiryDate: adForm.expiryDate,
        priority: adForm.priority,
        status: nextStatus,
        approvalStatus: nextApproval,
        paymentStatus: finalPayStatus,
        paymentHistory: nextPaymentHistory.length > 0 ? nextPaymentHistory : undefined,
        internalNotes: adForm.internalNotes.trim() || undefined,
        impressionsCount: adForm.impressionsCount,
        clicksCount: adForm.clicksCount,
        brokenImageErrors: adForm.brokenImageErrors || undefined,
        lastBrokenImageAt: adForm.lastBrokenImageAt || undefined,
        createdBy: adForm.createdBy || adminUid,
      };

      await saveAdvertisementWithPublicMirror({
        ad: record,
        isCreate: adForm.isCreate,
        adminUid,
      });

      await onAudit(
        adForm.isCreate ? 'CREATE_ADVERTISEMENT' : 'UPDATE_ADVERTISEMENT',
        `advertisements/${record.advertisementId}`,
        `${record.businessName} (${record.status}, payment=${record.paymentStatus})`
      );

      handleClearSelectedGalleryFile();
      setShowAdFormModal(false);
      onNotice(
        `Advertisement "${record.businessName}" saved (${record.status.replace('_', ' ')}).`
      );
    } catch (err) {
      setAdFormError(err instanceof Error ? err.message : 'Unable to save advertisement.');
    } finally {
      setUploadingImage(false);
      setSavingAd(false);
    }
  };

  const handleQuickAdStatusChange = async (
    ad: AdvertisementRecord,
    updates: Partial<Pick<AdvertisementRecord, 'status' | 'approvalStatus'>>
  ) => {
    const nextAd: AdvertisementRecord = {
      ...ad,
      ...updates,
    };
    if (
      nextAd.status === 'active' &&
      nextAd.approvalStatus === 'approved' &&
      nextAd.requiresPayment &&
      nextAd.paymentStatus !== 'paid'
    ) {
      onNotice(
        `Cannot publish "${ad.businessName}" live yet because payment status is "${ad.paymentStatus}". Record full payment first.`
      );
      return;
    }
    try {
      await saveAdvertisementWithPublicMirror({ ad: nextAd, isCreate: false, adminUid });
      await onAudit(
        'UPDATE_AD_STATUS',
        `advertisements/${ad.advertisementId}`,
        `${ad.businessName} -> status=${nextAd.status}, approval=${nextAd.approvalStatus}`
      );
      onNotice(`Updated "${ad.businessName}" to ${nextAd.status.replace('_', ' ')}.`);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Unable to update advertisement status.');
    }
  };

  const handleConfirmDeleteAd = async () => {
    if (!deleteTargetAd) return;
    setDeletingAd(true);
    try {
      await deleteAdvertisementAndCleanupStorage({
        ad: deleteTargetAd,
        allAds: ads,
        getAdminApiAuthHeaders,
      });
      await onAudit(
        'DELETE_ADVERTISEMENT',
        `advertisements/${deleteTargetAd.advertisementId}`,
        `Deleted ad "${deleteTargetAd.businessName}"`
      );
      onNotice(`Advertisement "${deleteTargetAd.businessName}" deleted.`);
      setDeleteTargetAd(null);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Failed to delete advertisement.');
    } finally {
      setDeletingAd(false);
    }
  };

  const openRecordPaymentModal = (ad: AdvertisementRecord) => {
    setPaymentTargetAd(ad);
    const remaining = Math.max(0, ad.price - ad.amountPaid);
    setPayAmountInput(remaining > 0 ? String(remaining) : '');
    setPayDateInput(todayIst);
    setPayMethodInput('UPI');
    setPayTxnRefInput('');
    setPayNotesInput('');
    setPayStatusOverride('auto');
  };

  const handleSavePaymentEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentTargetAd) return;
    const addAmount = Math.max(0, Math.round(Number(payAmountInput) || 0));
    if (addAmount <= 0 && payStatusOverride === 'auto') {
      onNotice('Enter a positive payment amount or select a payment status override.');
      return;
    }

    setSavingPayment(true);
    try {
      const nextHistory: AdPaymentRecord[] = [
        ...(Array.isArray(paymentTargetAd.paymentHistory) ? paymentTargetAd.paymentHistory : []),
      ];
      if (addAmount > 0) {
        nextHistory.push({
          paymentRecordId: `adpay_${Date.now()}`,
          amount: addAmount,
          paidDate: payDateInput || todayIst,
          method: payMethodInput.trim() || 'UPI',
          transactionRef: payTxnRefInput.trim() || undefined,
          notes: payNotesInput.trim() || undefined,
          recordedBy: adminUid,
          recordedAt: new Date().toISOString(),
        });
      }

      const nextAmountPaid = Math.max(0, (paymentTargetAd.amountPaid || 0) + addAmount);
      let nextPaymentStatus: AdPaymentStatus = paymentTargetAd.paymentStatus;
      if (payStatusOverride !== 'auto') {
        nextPaymentStatus = payStatusOverride;
      } else if (nextAmountPaid >= paymentTargetAd.price) {
        nextPaymentStatus = 'paid';
      } else if (nextAmountPaid > 0) {
        nextPaymentStatus = 'partially_paid';
      }

      const updated: AdvertisementRecord = {
        ...paymentTargetAd,
        amountPaid: nextAmountPaid,
        outstandingAmount:
          nextPaymentStatus === 'refunded' || nextPaymentStatus === 'cancelled'
            ? 0
            : Math.max(0, paymentTargetAd.price - nextAmountPaid),
        paymentStatus: nextPaymentStatus,
        paymentHistory: nextHistory,
      };

      await saveAdvertisementWithPublicMirror({ ad: updated, isCreate: false, adminUid });
      await onAudit(
        'RECORD_AD_PAYMENT',
        `advertisements/${updated.advertisementId}`,
        `Added ${formatRupees(addAmount)} (${nextPaymentStatus}) for ${updated.businessName}`
      );
      onNotice(`Payment recorded for "${updated.businessName}" (${nextPaymentStatus}).`);
      setPaymentTargetAd(null);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Unable to save payment record.');
    } finally {
      setSavingPayment(false);
    }
  };

  const handleSeedDefaultPackages = async () => {
    setSavingPkg(true);
    try {
      for (const pkg of DEFAULT_AD_PACKAGES) {
        await saveAdPackageRecord(pkg, true);
      }
      await onAudit('SEED_AD_PACKAGES', 'ad_packages', 'Loaded 4 initial advertising packages');
      onNotice('Loaded 4 editable advertising packages.');
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Unable to load default packages.');
    } finally {
      setSavingPkg(false);
    }
  };

  const handleSavePackageForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPkg || !editingPkg.name.trim()) return;
    setSavingPkg(true);
    try {
      await saveAdPackageRecord(editingPkg, isNewPkg);
      await onAudit(
        isNewPkg ? 'CREATE_AD_PACKAGE' : 'UPDATE_AD_PACKAGE',
        `ad_packages/${editingPkg.packageId}`,
        `${editingPkg.name} (${editingPkg.durationDays}d, ${formatRupees(editingPkg.price)})`
      );
      onNotice(`Package "${editingPkg.name}" saved.`);
      setEditingPkg(null);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Unable to save package.');
    } finally {
      setSavingPkg(false);
    }
  };

  const handleDeletePackage = async (pkg: AdPackageRecord) => {
    try {
      await deleteDoc(doc(db, 'ad_packages', pkg.packageId));
      await onAudit('DELETE_AD_PACKAGE', `ad_packages/${pkg.packageId}`, `Deleted package ${pkg.name}`);
      onNotice(`Package "${pkg.name}" deleted.`);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Unable to delete package.');
    }
  };

  const handleSaveRotationSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await saveAdSettingsConfig(settingsForm, adminUid);
      await onAudit(
        'UPDATE_AD_SETTINGS',
        'ad_settings/config',
        `visible=${settingsForm.sectionVisible}, paused=${settingsForm.rotationPaused}, duration=${settingsForm.displayDurationSeconds}s`
      );
      onNotice('Advertising rotation & visibility settings saved.');
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Unable to save advertising settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const eligibleActiveAds = useMemo(
    () => ads.filter((a) => isAdvertisementEligibleForPublic(a, todayIst)),
    [ads, todayIst]
  );

  const previewRotationSequence = useMemo(
    () => buildFairAdRotationQueue(eligibleActiveAds, settingsForm).slice(0, 20),
    [eligibleActiveAds, settingsForm]
  );

  const exportAdsRevenueCsv = () => {
    const header = [
      'Ad ID',
      'Business Name',
      'Title',
      'Category',
      'Package',
      'Priority',
      'Status',
      'Payment Status',
      'Price (INR)',
      'Amount Paid (INR)',
      'Outstanding (INR)',
      'Start Date',
      'Expiry Date',
      'Impressions',
      'Clicks',
      'CTR (%)',
    ];
    const rows = ads
      .filter((a) => a.status !== 'deleted')
      .map((a) => {
        const st = getAdStats(a);
        return [
          a.advertisementId,
          `"${a.businessName.replace(/"/g, '""')}"`,
          `"${a.advertisementTitle.replace(/"/g, '""')}"`,
          `"${a.category.replace(/"/g, '""')}"`,
          `"${a.packageName.replace(/"/g, '""')}"`,
          a.priority,
          deriveEffectiveAdStatus(a, todayIst),
          a.paymentStatus,
          a.price,
          a.amountPaid,
          a.outstandingAmount,
          a.startDate,
          a.expiryDate,
          st.impressions,
          st.clicks,
          st.ctr,
        ].join(',');
      });
    const csv = [header.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `zaikora-advertising-report-${todayIst}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white border border-zinc-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Megaphone className="w-5 h-5 text-[#D97706]" />
            <h2 className="text-lg font-bold text-zinc-900">ADVERTISEMENT MANAGEMENT</h2>
          </div>
          <p className="text-xs text-zinc-600 mt-0.5">
            Multi-brand advertising banners, editable packages, manual revenue tracking (separate from restaurant sales), fair rotation &amp; live analytics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openCreateAdModal}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-[#E88D14] text-black text-xs font-bold rounded-lg hover:bg-[#f39c25] transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Add Advertisement</span>
          </button>
        </div>
      </div>

      {/* KPI Dashboard Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: 'Total Ads', value: kpis.totalAds, tone: 'text-zinc-900' },
          { label: 'Active Live Ads', value: kpis.activeAds, tone: 'text-emerald-700' },
          { label: 'Paused Ads', value: kpis.pausedAds, tone: 'text-amber-700' },
          { label: 'Pending Approval', value: kpis.pendingApproval, tone: 'text-blue-700' },
          { label: 'Expired Ads', value: kpis.expiredAds, tone: 'text-zinc-500' },
          { label: 'Paid Ads', value: kpis.paidAds, tone: 'text-emerald-700' },
          { label: 'Unpaid / Partial', value: kpis.unpaidAds, tone: 'text-red-700' },
          { label: 'Total Impressions', value: kpis.totalImpressions.toLocaleString('en-IN'), tone: 'text-zinc-900' },
          { label: 'Total Clicks', value: kpis.totalClicks.toLocaleString('en-IN'), tone: 'text-zinc-900' },
          {
            label: 'Total Ad Revenue (Separate)',
            value: formatRupees(kpis.totalAdRevenue),
            tone: 'text-[#D97706]',
          },
        ].map((card) => (
          <div key={card.label} className="bg-white border border-zinc-200 rounded-xl p-4 space-y-1">
            <p className="text-[11px] font-medium text-zinc-500">{card.label}</p>
            <p className={`text-xl font-bold font-mono tabular-nums ${card.tone}`}>{card.value}</p>
          </div>
        ))}
      </div>

      {/* Sub-Navigation */}
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200 pb-3">
        {[
          { id: 'library', label: `Advertisement Library (${kpis.totalAds})`, icon: ImageIcon },
          { id: 'packages', label: `Packages & Pricing (${effectivePackages.length})`, icon: Package },
          { id: 'payments', label: 'Payments & Ad Revenue', icon: IndianRupee },
          { id: 'rotation', label: 'Rotation & Visibility', icon: Settings },
          { id: 'analytics', label: 'Analytics & Diagnostics', icon: BarChart3 },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id as AdSubTab)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                active
                  ? 'bg-[#0A0A0B] text-white border-[#0A0A0B]'
                  : 'bg-white text-zinc-700 border-zinc-200 hover:border-zinc-400'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* SUB-TAB 1: ADVERTISEMENT LIBRARY */}
      {subTab === 'library' && (
        <div className="space-y-4">
          {/* Search & Filters Bar */}
          <div className="bg-white border border-zinc-200 rounded-xl p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <div className="lg:col-span-2 relative">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search business name or ad title..."
                  className="w-full pl-9 pr-3 py-2 border border-zinc-300 rounded-lg text-xs"
                />
              </div>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
              >
                <option value="All">All Categories</option>
                {AD_BUSINESS_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
              >
                <option value="All">All Statuses</option>
                <option value="active_public">Live on Homepage</option>
                <option value="active">Active</option>
                <option value="scheduled">Scheduled (Upcoming)</option>
                <option value="paused">Paused</option>
                <option value="pending_approval">Pending Approval</option>
                <option value="draft">Draft</option>
                <option value="expired">Expired</option>
                <option value="rejected">Rejected</option>
              </select>
              <select
                value={paymentFilter}
                onChange={(e) => setPaymentFilter(e.target.value)}
                className="px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
              >
                <option value="All">All Payments</option>
                <option value="paid">Paid</option>
                <option value="pending">Pending</option>
                <option value="partially_paid">Partially Paid</option>
                <option value="refunded">Refunded</option>
                <option value="cancelled">Cancelled</option>
              </select>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'newest' | 'expiry' | 'priority')}
                className="px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
              >
                <option value="newest">Sort: Newest First</option>
                <option value="expiry">Sort: Expiry Date</option>
                <option value="priority">Sort: Priority Level</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-zinc-100 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Filter className="w-3.5 h-3.5 text-zinc-400" />
                <span className="text-zinc-500">Campaign Window:</span>
                <input
                  type="date"
                  value={dateFromFilter}
                  onChange={(e) => setDateFromFilter(e.target.value)}
                  className="px-2 py-1 border border-zinc-300 rounded text-xs"
                  aria-label="Filter from date"
                />
                <span className="text-zinc-400">to</span>
                <input
                  type="date"
                  value={dateToFilter}
                  onChange={(e) => setDateToFilter(e.target.value)}
                  className="px-2 py-1 border border-zinc-300 rounded text-xs"
                  aria-label="Filter to date"
                />
                {(searchQuery ||
                  categoryFilter !== 'All' ||
                  statusFilter !== 'All' ||
                  paymentFilter !== 'All' ||
                  dateFromFilter ||
                  dateToFilter) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setCategoryFilter('All');
                      setStatusFilter('All');
                      setPaymentFilter('All');
                      setDateFromFilter('');
                      setDateToFilter('');
                    }}
                    className="text-xs font-semibold text-[#D97706] hover:underline"
                  >
                    Clear Filters
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 text-zinc-600">
                <span>Showing {pagedAds.length} of {filteredAds.length}</span>
                <select
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  className="px-2 py-1 border border-zinc-300 rounded text-xs bg-white"
                  aria-label="Ads per page"
                >
                  <option value={12}>12 / page</option>
                  <option value={24}>24 / page</option>
                  <option value={48}>48 / page</option>
                </select>
              </div>
            </div>
          </div>

          {pagedAds.length === 0 ? (
            <div className="bg-white border border-zinc-200 rounded-xl p-10 text-center space-y-3">
              <Megaphone className="w-9 h-9 text-zinc-300 mx-auto" />
              <p className="text-sm font-semibold text-zinc-800">
                {ads.length === 0
                  ? 'No advertisements created yet.'
                  : 'No advertisements match your current search/filters.'}
              </p>
              <button
                type="button"
                onClick={openCreateAdModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0A0A0B] text-white text-xs font-semibold rounded-lg"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create First Advertisement</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {pagedAds.map((ad) => {
                const effStatus = deriveEffectiveAdStatus(ad, todayIst);
                const liveEligible = isAdvertisementEligibleForPublic(ad, todayIst);
                const stats = getAdStats(ad);
                const remainingDays = diffDaysBetweenYmd(todayIst, ad.expiryDate);

                return (
                  <div
                    key={ad.advertisementId}
                    className={`bg-white border rounded-xl overflow-hidden flex flex-col justify-between ${
                      liveEligible ? 'border-emerald-300' : 'border-zinc-200'
                    }`}
                  >
                    <div>
                      <div className="aspect-[16/9] bg-[#0A0A0B] relative overflow-hidden">
                        {ad.imageDownloadUrl ? (
                          <img
                            src={ad.imageDerivativeUrl || ad.imageDownloadUrl}
                            alt={ad.businessName}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-contain"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-zinc-500 text-xs">
                            No banner uploaded
                          </div>
                        )}
                        <div className="absolute top-2 left-2 flex flex-wrap gap-1">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                              effStatus === 'active' && liveEligible
                                ? 'bg-emerald-600 text-white'
                                : effStatus === 'scheduled'
                                  ? 'bg-blue-600 text-white'
                                  : effStatus === 'paused'
                                    ? 'bg-amber-500 text-black'
                                    : effStatus === 'pending_approval'
                                      ? 'bg-indigo-600 text-white'
                                      : effStatus === 'expired' || effStatus === 'rejected'
                                        ? 'bg-red-600 text-white'
                                        : 'bg-zinc-700 text-white'
                            }`}
                          >
                            {effStatus === 'active' && liveEligible
                              ? 'Live'
                              : effStatus.replace('_', ' ')}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-black/80 text-[#E88D14] text-[10px] font-bold uppercase">
                            {ad.priority}
                          </span>
                        </div>
                        <span
                          className={`absolute top-2 right-2 px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            ad.paymentStatus === 'paid'
                              ? 'bg-emerald-100 text-emerald-900'
                              : ad.paymentStatus === 'partially_paid'
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-red-100 text-red-900'
                          }`}
                        >
                          {ad.paymentStatus.replace('_', ' ')}
                        </span>
                      </div>

                      <div className="p-4 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-[11px] font-semibold text-zinc-500 truncate">
                              {ad.category} · {ad.packageName}
                            </p>
                            <h3 className="text-sm font-bold text-zinc-900 truncate">
                              {ad.businessName}
                            </h3>
                            <p className="text-xs font-medium text-[#D97706] truncate">
                              {ad.advertisementTitle}
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-[11px] bg-zinc-50 border border-zinc-100 rounded-lg p-2.5">
                          <div>
                            <span className="text-zinc-500 block">Schedule (IST)</span>
                            <span className="font-semibold text-zinc-900">
                              {formatAdDateDisplay(ad.startDate)} → {formatAdDateDisplay(ad.expiryDate)}
                            </span>
                            <span className="block text-[10px] text-zinc-500">
                              {remainingDays >= 0
                                ? `${remainingDays + 1} day(s) left`
                                : `Expired ${Math.abs(remainingDays)}d ago`}
                            </span>
                          </div>
                          <div>
                            <span className="text-zinc-500 block">Price / Paid</span>
                            <span className="font-mono font-bold text-zinc-900">
                              {formatRupees(ad.price)} / {formatRupees(ad.amountPaid)}
                            </span>
                            {ad.outstandingAmount > 0 && (
                              <span className="block text-[10px] font-semibold text-red-700">
                                Due: {formatRupees(ad.outstandingAmount)}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-zinc-600 pt-1">
                          <span>
                            Impr: <strong className="font-mono text-zinc-900">{stats.impressions}</strong> · Clicks:{' '}
                            <strong className="font-mono text-zinc-900">{stats.clicks}</strong> ({stats.ctr}%)
                          </span>
                          {stats.brokenCount > 0 && (
                            <span className="inline-flex items-center gap-1 text-red-700 font-semibold">
                              <AlertTriangle className="w-3 h-3" />
                              Img Err ({stats.brokenCount})
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="px-4 py-3 border-t border-zinc-100 bg-zinc-50/70 flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPreviewAd(ad)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-zinc-200 rounded text-[11px] font-semibold text-zinc-800 hover:border-zinc-400"
                      >
                        <Eye className="w-3 h-3" />
                        <span>Preview</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditAdModal(ad)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-zinc-200 rounded text-[11px] font-semibold text-zinc-800 hover:border-zinc-400"
                      >
                        <Edit2 className="w-3 h-3" />
                        <span>Edit</span>
                      </button>
                      {ad.approvalStatus === 'pending' && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              handleQuickAdStatusChange(ad, {
                                approvalStatus: 'approved',
                                status: 'active',
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 text-white rounded text-[11px] font-semibold"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Approve</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleQuickAdStatusChange(ad, {
                                approvalStatus: 'rejected',
                                status: 'rejected',
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-red-50 border border-red-200 text-red-700 rounded text-[11px] font-semibold"
                          >
                            <XCircle className="w-3 h-3" />
                            <span>Reject</span>
                          </button>
                        </>
                      )}
                      {ad.status === 'active' ? (
                        <button
                          type="button"
                          onClick={() => handleQuickAdStatusChange(ad, { status: 'paused' })}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-amber-50 border border-amber-200 text-amber-900 rounded text-[11px] font-semibold"
                        >
                          <PauseCircle className="w-3 h-3" />
                          <span>Pause</span>
                        </button>
                      ) : ad.status === 'paused' || ad.status === 'draft' ? (
                        <button
                          type="button"
                          onClick={() =>
                            handleQuickAdStatusChange(ad, {
                              status: 'active',
                              approvalStatus: 'approved',
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded text-[11px] font-semibold"
                        >
                          <PlayCircle className="w-3 h-3" />
                          <span>Resume</span>
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => openRecordPaymentModal(ad)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-zinc-200 rounded text-[11px] font-semibold text-zinc-800 hover:border-zinc-400"
                      >
                        <IndianRupee className="w-3 h-3" />
                        <span>Payment</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDuplicateAsDraft(ad)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-zinc-200 rounded text-[11px] font-semibold text-zinc-700 hover:border-zinc-400"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Duplicate</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTargetAd(ad)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-red-200 rounded text-[11px] font-semibold text-red-700 hover:bg-red-50 ml-auto"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination Controls */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between bg-white border border-zinc-200 rounded-xl px-4 py-3 text-xs">
              <span className="text-zinc-600">
                Page <strong>{safePage}</strong> of <strong>{totalPages}</strong> ({filteredAds.length} total)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 border border-zinc-300 rounded-lg font-semibold disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="px-3 py-1.5 border border-zinc-300 rounded-lg font-semibold disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: EDITABLE ADVERTISING PACKAGES */}
      {subTab === 'packages' && (
        <div className="space-y-4">
          <div className="bg-white border border-zinc-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-zinc-900">
                Advertising Packages &amp; Duration Pricing
              </h3>
              <p className="text-xs text-zinc-600 mt-0.5">
                All prices and durations are fully editable in INR (₹). Custom package pricing and durations are also supported per advertiser.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {packages.length === 0 && (
                <button
                  type="button"
                  disabled={savingPkg}
                  onClick={handleSeedDefaultPackages}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-zinc-900 text-white text-xs font-semibold rounded-lg"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Load Suggested 4 Packages</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setIsNewPkg(true);
                  setEditingPkg({
                    packageId: `pkg_${Date.now()}`,
                    name: '',
                    durationDays: 15,
                    price: 5000,
                    defaultPriority: 'standard',
                    description: '',
                    active: true,
                    sortOrder: effectivePackages.length + 1,
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#E88D14] text-black text-xs font-bold rounded-lg"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create Package</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {effectivePackages.map((pkg) => {
              const isPersisted = packages.some((p) => p.packageId === pkg.packageId);
              return (
                <div
                  key={pkg.packageId}
                  className={`bg-white border rounded-xl p-5 flex flex-col justify-between space-y-4 ${
                    pkg.active ? 'border-zinc-200' : 'border-zinc-200 opacity-65'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="px-2 py-0.5 rounded bg-zinc-100 text-zinc-800 text-[10px] font-bold uppercase">
                        {pkg.defaultPriority}
                      </span>
                      <span
                        className={`text-[10px] font-bold uppercase ${
                          pkg.active ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {pkg.active ? 'Enabled' : 'Disabled'}
                      </span>
                    </div>
                    <h4 className="text-base font-bold text-zinc-900">{pkg.name}</h4>
                    <p className="text-2xl font-bold font-mono text-[#D97706]">
                      {formatRupees(pkg.price)}
                    </p>
                    <p className="text-xs font-semibold text-zinc-700">
                      Duration: {pkg.durationDays} days
                    </p>
                    {pkg.description && (
                      <p className="text-xs text-zinc-500">{pkg.description}</p>
                    )}
                  </div>

                  <div className="pt-3 border-t border-zinc-100 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setIsNewPkg(!isPersisted);
                        setEditingPkg({
                          packageId: pkg.packageId,
                          name: pkg.name,
                          durationDays: pkg.durationDays,
                          price: pkg.price,
                          defaultPriority: pkg.defaultPriority,
                          description: pkg.description || '',
                          active: pkg.active,
                          sortOrder: pkg.sortOrder,
                        });
                      }}
                      className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-1.5 border border-zinc-300 rounded-lg text-xs font-semibold text-zinc-800 hover:bg-zinc-50"
                    >
                      <Edit2 className="w-3 h-3" />
                      <span>Edit</span>
                    </button>
                    {isPersisted && (
                      <button
                        type="button"
                        onClick={() => handleDeletePackage(pkg)}
                        className="p-1.5 border border-red-200 text-red-700 rounded-lg hover:bg-red-50"
                        aria-label={`Delete package ${pkg.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: MANUAL ADVERTISER PAYMENTS & AD REVENUE */}
      {subTab === 'payments' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="bg-white border border-zinc-200 rounded-xl p-4">
              <p className="text-xs text-zinc-500">Collected Ad Revenue (Separate from Food Sales)</p>
              <p className="text-2xl font-bold font-mono text-emerald-700 mt-1">
                {formatRupees(kpis.totalAdRevenue)}
              </p>
            </div>
            <div className="bg-white border border-zinc-200 rounded-xl p-4">
              <p className="text-xs text-zinc-500">Outstanding Receivables</p>
              <p className="text-2xl font-bold font-mono text-red-700 mt-1">
                {formatRupees(kpis.totalOutstanding)}
              </p>
            </div>
            <div className="bg-white border border-zinc-200 rounded-xl p-4">
              <p className="text-xs text-zinc-500">Paid Campaigns</p>
              <p className="text-2xl font-bold font-mono text-zinc-900 mt-1">{kpis.paidAds}</p>
            </div>
            <div className="bg-white border border-zinc-200 rounded-xl p-4 flex items-center justify-between">
              <div>
                <p className="text-xs text-zinc-500">Export Ad Ledger</p>
                <p className="text-xs font-semibold text-zinc-800 mt-1">CSV Financial Report</p>
              </div>
              <button
                type="button"
                onClick={exportAdsRevenueCsv}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#0A0A0B] text-white text-xs font-semibold rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </div>
          </div>

          <div className="bg-white border border-zinc-200 rounded-xl p-5 overflow-x-auto">
            <h3 className="text-sm font-bold text-zinc-900 mb-3">
              Campaign &amp; Advertiser Revenue Ledger
            </h3>
            <table className="w-full text-xs text-left">
              <thead className="border-b border-zinc-200 text-zinc-500">
                <tr>
                  <th className="py-2 pr-3 font-medium">Business / Campaign</th>
                  <th className="py-2 pr-3 font-medium">Package</th>
                  <th className="py-2 pr-3 font-medium">Total Fee</th>
                  <th className="py-2 pr-3 font-medium">Received</th>
                  <th className="py-2 pr-3 font-medium">Balance Due</th>
                  <th className="py-2 pr-3 font-medium">Payment Status</th>
                  <th className="py-2 pr-3 font-medium">Last Payment Ref</th>
                  <th className="py-2 font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {ads
                  .filter((a) => a.status !== 'deleted')
                  .map((ad) => {
                    const lastPay =
                      Array.isArray(ad.paymentHistory) && ad.paymentHistory.length > 0
                        ? ad.paymentHistory[ad.paymentHistory.length - 1]
                        : null;
                    return (
                      <tr key={ad.advertisementId}>
                        <td className="py-2.5 pr-3">
                          <p className="font-bold text-zinc-900">{ad.businessName}</p>
                          <p className="text-[11px] text-zinc-500">{ad.advertisementTitle}</p>
                        </td>
                        <td className="py-2.5 pr-3">{ad.packageName}</td>
                        <td className="py-2.5 pr-3 font-mono font-semibold">{formatRupees(ad.price)}</td>
                        <td className="py-2.5 pr-3 font-mono font-semibold text-emerald-700">
                          {formatRupees(ad.amountPaid)}
                        </td>
                        <td className="py-2.5 pr-3 font-mono font-semibold text-red-700">
                          {formatRupees(ad.outstandingAmount)}
                        </td>
                        <td className="py-2.5 pr-3 uppercase font-bold text-[11px]">
                          {ad.paymentStatus.replace('_', ' ')}
                        </td>
                        <td className="py-2.5 pr-3 text-[11px] text-zinc-600">
                          {lastPay ? (
                            <span>
                              {lastPay.method} · {lastPay.paidDate}
                              {lastPay.transactionRef ? ` (${lastPay.transactionRef})` : ''}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-2.5">
                          <button
                            type="button"
                            onClick={() => openRecordPaymentModal(ad)}
                            className="px-2.5 py-1.5 bg-[#E88D14] text-black text-[11px] font-bold rounded-md"
                          >
                            Record Payment
                          </button>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 4: ROTATION & VISIBILITY CONTROLS */}
      {subTab === 'rotation' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleSaveRotationSettings}
            className="lg:col-span-6 bg-white border border-zinc-200 rounded-xl p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-zinc-900">
              Homepage Rotation &amp; Visibility Controls
            </h3>

            <div className="space-y-3">
              <label className="flex items-center justify-between p-3 border border-zinc-200 rounded-lg cursor-pointer">
                <div>
                  <p className="text-xs font-bold text-zinc-900">
                    Show &ldquo;OUR ADVERTISING PARTNERS&rdquo; Section
                  </p>
                  <p className="text-[11px] text-zinc-500">
                    Hide or show the entire partner showcase section on the public homepage.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settingsForm.sectionVisible}
                  onChange={(e) =>
                    setSettingsForm((p) => ({ ...p, sectionVisible: e.target.checked }))
                  }
                  className="h-4 w-4 accent-[#E88D14]"
                />
              </label>

              <label className="flex items-center justify-between p-3 border border-zinc-200 rounded-lg cursor-pointer">
                <div>
                  <p className="text-xs font-bold text-zinc-900">Pause Automatic Banner Rotation</p>
                  <p className="text-[11px] text-zinc-500">
                    Hold on the current spotlight banner (visitors can still use Prev/Next arrows).
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settingsForm.rotationPaused}
                  onChange={(e) =>
                    setSettingsForm((p) => ({ ...p, rotationPaused: e.target.checked }))
                  }
                  className="h-4 w-4 accent-[#E88D14]"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  Display Interval per Ad (seconds)
                </label>
                <input
                  type="number"
                  min={3}
                  max={60}
                  value={settingsForm.displayDurationSeconds}
                  onChange={(e) =>
                    setSettingsForm((p) => ({
                      ...p,
                      displayDurationSeconds: Number(e.target.value) || 6,
                    }))
                  }
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  Max Banner Upload Size (MB)
                </label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={settingsForm.maxImageUploadMb}
                  onChange={(e) =>
                    setSettingsForm((p) => ({
                      ...p,
                      maxImageUploadMb: Number(e.target.value) || 5,
                    }))
                  }
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  Standard Weight
                </label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={settingsForm.standardWeight}
                  onChange={(e) =>
                    setSettingsForm((p) => ({
                      ...p,
                      standardWeight: Number(e.target.value) || 1,
                    }))
                  }
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  Premium Weight
                </label>
                <input
                  type="number"
                  min={1}
                  max={15}
                  value={settingsForm.premiumWeight}
                  onChange={(e) =>
                    setSettingsForm((p) => ({
                      ...p,
                      premiumWeight: Number(e.target.value) || 2,
                    }))
                  }
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  Exclusive Weight
                </label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={settingsForm.exclusiveWeight}
                  onChange={(e) =>
                    setSettingsForm((p) => ({
                      ...p,
                      exclusiveWeight: Number(e.target.value) || 3,
                    }))
                  }
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-sm font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1">
                Exclusive Priority Slot Mode
              </label>
              <select
                value={settingsForm.exclusiveSlotMode}
                onChange={(e) =>
                  setSettingsForm((p) => ({
                    ...p,
                    exclusiveSlotMode:
                      e.target.value === 'weighted' ? 'weighted' : 'spotlight_first',
                  }))
                }
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
              >
                <option value="spotlight_first">
                  Spotlight First (Exclusive leads cycle + weighted rotation)
                </option>
                <option value="weighted">Pure Smooth Weighted Interleaving</option>
              </select>
            </div>

            <button
              type="submit"
              disabled={savingSettings}
              className="px-5 py-2.5 bg-[#0A0A0B] text-white text-xs font-bold rounded-lg hover:bg-[#E88D14] hover:text-black transition-colors disabled:opacity-50"
            >
              {savingSettings ? 'Saving Settings...' : 'Save Rotation & Visibility Settings'}
            </button>
          </form>

          {/* Live Rotation Sequence Preview */}
          <div className="lg:col-span-6 bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-zinc-900">
                  Preview Fair Rotation Sequence
                </h3>
                <p className="text-xs text-zinc-500">
                  {eligibleActiveAds.length} live eligible partner(s) · showing next{' '}
                  {previewRotationSequence.length} interleaved slots
                </p>
              </div>
            </div>

            {previewRotationSequence.length === 0 ? (
              <p className="text-xs text-zinc-500 py-6 text-center border border-dashed border-zinc-200 rounded-lg">
                No currently live &amp; paid advertisements in today&apos;s IST schedule window.
              </p>
            ) : (
              <div className="max-h-96 overflow-y-auto divide-y divide-zinc-100 text-xs">
                {previewRotationSequence.map((item, idx) => (
                  <div key={`${item.advertisementId}_${idx}`} className="py-2 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-6 h-6 rounded bg-zinc-100 font-mono font-bold text-[11px] flex items-center justify-center shrink-0">
                        #{idx + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="font-bold text-zinc-900 truncate">{item.businessName}</p>
                        <p className="text-[11px] text-zinc-500 truncate">{item.advertisementTitle}</p>
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase shrink-0 ${
                        item.priority === 'exclusive'
                          ? 'bg-[#E88D14] text-black'
                          : item.priority === 'premium'
                            ? 'bg-zinc-900 text-white'
                            : 'bg-zinc-100 text-zinc-700'
                      }`}
                    >
                      {item.priority}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 5: ANALYTICS & DIAGNOSTICS */}
      {subTab === 'analytics' && (
        <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-zinc-900">
                Campaign Performance &amp; Broken-Image Diagnostics
              </h3>
              <p className="text-xs text-zinc-500">
                Deduplicated impressions (visibility-gated), outbound link clicks, CTR, and broken banner alerts.
              </p>
            </div>
            <button
              type="button"
              onClick={refreshServerAnalytics}
              disabled={loadingAnalytics}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-zinc-300 rounded-lg text-xs font-semibold hover:bg-zinc-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingAnalytics ? 'animate-spin' : ''}`} />
              <span>Refresh Analytics</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b border-zinc-200 text-zinc-500">
                <tr>
                  <th className="py-2 pr-3 font-medium">Business / Ad Title</th>
                  <th className="py-2 pr-3 font-medium">Priority</th>
                  <th className="py-2 pr-3 font-medium">Campaign Window (IST)</th>
                  <th className="py-2 pr-3 font-medium">Impressions</th>
                  <th className="py-2 pr-3 font-medium">Clicks</th>
                  <th className="py-2 pr-3 font-medium">CTR</th>
                  <th className="py-2 font-medium">Health / Broken Image Errors</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {ads
                  .filter((a) => a.status !== 'deleted')
                  .map((ad) => {
                    const st = getAdStats(ad);
                    const totalDays = Math.max(1, diffDaysBetweenYmd(ad.startDate, ad.expiryDate) + 1);
                    const elapsed = Math.max(
                      0,
                      Math.min(totalDays, diffDaysBetweenYmd(ad.startDate, todayIst) + 1)
                    );
                    return (
                      <tr key={ad.advertisementId}>
                        <td className="py-2.5 pr-3">
                          <p className="font-bold text-zinc-900">{ad.businessName}</p>
                          <p className="text-[11px] text-zinc-500">{ad.advertisementTitle}</p>
                        </td>
                        <td className="py-2.5 pr-3 uppercase font-semibold">{ad.priority}</td>
                        <td className="py-2.5 pr-3">
                          <p>{formatAdDateDisplay(ad.startDate)} → {formatAdDateDisplay(ad.expiryDate)}</p>
                          <p className="text-[11px] text-zinc-500">
                            {elapsed}/{totalDays} days elapsed
                          </p>
                        </td>
                        <td className="py-2.5 pr-3 font-mono font-bold text-zinc-900">
                          {st.impressions.toLocaleString('en-IN')}
                        </td>
                        <td className="py-2.5 pr-3 font-mono font-bold text-zinc-900">
                          {st.clicks.toLocaleString('en-IN')}
                        </td>
                        <td className="py-2.5 pr-3 font-mono font-semibold text-[#D97706]">
                          {st.ctr}%
                        </td>
                        <td className="py-2.5">
                          {st.brokenCount > 0 ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-50 border border-red-200 text-red-800 text-[11px] font-semibold">
                              <AlertTriangle className="w-3 h-3" />
                              {st.brokenCount} load failure(s)
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-emerald-700 text-[11px] font-semibold">
                              <CheckCircle2 className="w-3 h-3" />
                              Healthy
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL: ADD / EDIT ADVERTISEMENT */}
      {showAdFormModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-start justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-zinc-200 max-w-4xl w-full my-8 overflow-hidden shadow-xl">
            <div className="px-6 py-4 bg-[#0A0A0B] text-white flex items-center justify-between">
              <div>
                <p className="text-[11px] font-semibold tracking-widest text-[#E88D14] uppercase">
                  {adForm.isCreate ? 'Create New Advertisement' : 'Edit Advertisement'}
                </p>
                <h3 className="text-base font-bold">
                  {adForm.businessName || 'New Advertising Partner'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  handleClearSelectedGalleryFile();
                  setShowAdFormModal(false);
                }}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
              {adFormError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span>{adFormError}</span>
                </div>
              )}

              {adFormSuccess && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900 flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>{adFormSuccess}</span>
                </div>
              )}

              {/* Banner Image Gallery Upload */}
              <div className="p-4 bg-zinc-50 border border-zinc-200 rounded-xl space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-zinc-900">
                      Advertising Banner Image (JPG / JPEG / PNG / WebP · max {adSettings.maxImageUploadMb} MB)
                    </p>
                    <p className="text-[11px] text-zinc-500">
                      Upload directly from phone gallery or desktop files. Auto-scaled &amp; served safely via Firebase Storage.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      ref={galleryInputRef}
                      type="file"
                      accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                      onChange={handleGalleryFileSelect}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => galleryInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0A0A0B] text-white text-xs font-bold rounded-lg hover:bg-[#E88D14] hover:text-black transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>UPLOAD FROM GALLERY</span>
                    </button>
                    {pendingGalleryFile && (
                      <button
                        type="button"
                        onClick={handleClearSelectedGalleryFile}
                        className="px-3 py-2 bg-white border border-zinc-300 text-xs font-semibold text-zinc-700 rounded-lg"
                      >
                        Cancel Selection
                      </button>
                    )}
                  </div>
                </div>

                {(pendingPreviewUrl || adForm.imageDownloadUrl) && (
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                    <div className="sm:col-span-5 aspect-[16/9] bg-[#0A0A0B] rounded-lg overflow-hidden border border-zinc-200">
                      <img
                        src={pendingPreviewUrl || adForm.imageDerivativeUrl || adForm.imageDownloadUrl}
                        alt="Banner Preview"
                        className="w-full h-full object-contain"
                      />
                    </div>
                    <div className="sm:col-span-7 text-xs space-y-1 text-zinc-600">
                      {pendingGalleryFile ? (
                        <>
                          <p className="font-semibold text-emerald-700">
                            Ready to upload: {pendingGalleryFile.name}
                          </p>
                          <p>Size: {(pendingGalleryFile.size / (1024 * 1024)).toFixed(2)} MB</p>
                        </>
                      ) : (
                        <>
                          <p className="font-semibold text-zinc-900">Current uploaded banner active</p>
                          {adForm.imageWidth > 0 && (
                            <p>Dimensions: {adForm.imageWidth} × {adForm.imageHeight}px</p>
                          )}
                        </>
                      )}
                      {uploadingImage && (
                        <div className="space-y-1 pt-1">
                          <div className="h-2 bg-zinc-200 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[#E88D14] transition-all"
                              style={{ width: `${uploadProgress}%` }}
                            />
                          </div>
                          <p className="text-[11px] font-mono">Uploading: {uploadProgress}%</p>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Business & Ad Copy */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Business Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={adForm.businessName}
                    onChange={(e) => setAdForm((p) => ({ ...p, businessName: e.target.value }))}
                    placeholder="e.g. Royal Jewellers / Sunrise Dental"
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Business Category *
                  </label>
                  <select
                    value={adForm.category}
                    onChange={(e) => setAdForm((p) => ({ ...p, category: e.target.value }))}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
                  >
                    {AD_BUSINESS_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Advertisement Title *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={160}
                    value={adForm.advertisementTitle}
                    onChange={(e) =>
                      setAdForm((p) => ({ ...p, advertisementTitle: e.target.value }))
                    }
                    placeholder="e.g. Festive Diamond Collection — 20% Off Making Charges"
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Description / Promotional Text (optional)
                  </label>
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={adForm.description}
                    onChange={(e) => setAdForm((p) => ({ ...p, description: e.target.value }))}
                    placeholder="Short promotional copy shown beside banner..."
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                  />
                </div>
              </div>

              {/* Contact & Destination Links */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Contact Person (Admin Only)
                  </label>
                  <input
                    type="text"
                    maxLength={100}
                    value={adForm.contactPerson}
                    onChange={(e) => setAdForm((p) => ({ ...p, contactPerson: e.target.value }))}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Contact Number (Admin Only)
                  </label>
                  <input
                    type="text"
                    maxLength={30}
                    value={adForm.contactNumber}
                    onChange={(e) => setAdForm((p) => ({ ...p, contactNumber: e.target.value }))}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Primary Click Action
                  </label>
                  <select
                    value={adForm.primaryLinkType}
                    onChange={(e) =>
                      setAdForm((p) => ({
                        ...p,
                        primaryLinkType: e.target.value as AdPrimaryLinkType,
                      }))
                    }
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
                  >
                    <option value="website">Website URL</option>
                    <option value="whatsapp">WhatsApp Link</option>
                    <option value="instagram">Instagram Link</option>
                    <option value="none">No Link (Display Only)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Website URL (optional)
                  </label>
                  <input
                    type="text"
                    maxLength={500}
                    value={adForm.websiteUrl}
                    onChange={(e) => setAdForm((p) => ({ ...p, websiteUrl: e.target.value }))}
                    placeholder="https://example.com"
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    WhatsApp Link or Mobile (optional)
                  </label>
                  <input
                    type="text"
                    maxLength={500}
                    value={adForm.whatsappUrl}
                    onChange={(e) => setAdForm((p) => ({ ...p, whatsappUrl: e.target.value }))}
                    placeholder="https://wa.me/9198XXXXXXXX"
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Instagram Link or @handle (optional)
                  </label>
                  <input
                    type="text"
                    maxLength={500}
                    value={adForm.instagramUrl}
                    onChange={(e) => setAdForm((p) => ({ ...p, instagramUrl: e.target.value }))}
                    placeholder="https://instagram.com/brand"
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                  />
                </div>
              </div>

              {/* Package, Schedule, Priority & Status */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Advertising Package
                  </label>
                  <select
                    value={adForm.packageId}
                    onChange={(e) => handlePackageSelect(e.target.value)}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
                  >
                    {effectivePackages.map((pkg) => (
                      <option key={pkg.packageId} value={pkg.packageId}>
                        {pkg.name} ({pkg.durationDays}d · {formatRupees(pkg.price)} · {pkg.defaultPriority})
                      </option>
                    ))}
                    <option value={CUSTOM_PACKAGE_ID}>Custom Package &amp; Duration</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Custom Price (INR) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={adForm.price}
                    onChange={(e) =>
                      setAdForm((p) => ({ ...p, price: Math.max(0, Number(e.target.value) || 0) }))
                    }
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Duration (Days)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    value={adForm.packageDurationDays}
                    onChange={(e) => {
                      const d = Math.max(1, Number(e.target.value) || 1);
                      setAdForm((p) => ({
                        ...p,
                        packageDurationDays: d,
                        expiryDate: addDaysToIstDateString(p.startDate || todayIst, d),
                      }));
                    }}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Start Date (IST) *
                  </label>
                  <input
                    type="date"
                    value={adForm.startDate}
                    onChange={(e) => {
                      const s = e.target.value;
                      setAdForm((p) => ({
                        ...p,
                        startDate: s,
                        expiryDate: addDaysToIstDateString(s, p.packageDurationDays || 7),
                      }));
                    }}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Expiry Date (IST) *
                  </label>
                  <input
                    type="date"
                    value={adForm.expiryDate}
                    onChange={(e) => setAdForm((p) => ({ ...p, expiryDate: e.target.value }))}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Priority Tier
                  </label>
                  <select
                    value={adForm.priority}
                    onChange={(e) =>
                      setAdForm((p) => ({ ...p, priority: e.target.value as AdPriority }))
                    }
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
                  >
                    <option value="standard">Standard</option>
                    <option value="premium">Premium</option>
                    <option value="exclusive">Exclusive</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Payment Status
                  </label>
                  <select
                    value={adForm.paymentStatus}
                    onChange={(e) => {
                      const ps = e.target.value as AdPaymentStatus;
                      setAdForm((p) => ({
                        ...p,
                        paymentStatus: ps,
                        amountPaid: ps === 'paid' && p.amountPaid === 0 ? p.price : p.amountPaid,
                      }));
                    }}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
                  >
                    <option value="pending">Pending (Blocked Live)</option>
                    <option value="paid">Paid</option>
                    <option value="partially_paid">Partially Paid</option>
                    <option value="refunded">Refunded</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
              </div>

              {/* Payment Amount & Require Payment Rule */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center p-3.5 bg-zinc-50 border border-zinc-200 rounded-xl">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Amount Paid (INR)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={adForm.amountPaid}
                    onChange={(e) =>
                      setAdForm((p) => ({
                        ...p,
                        amountPaid: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-full px-3 py-2 bg-white border border-zinc-300 rounded-lg text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Initial Payment Ref / Method
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={adForm.initialPaymentRef}
                    onChange={(e) =>
                      setAdForm((p) => ({ ...p, initialPaymentRef: e.target.value }))
                    }
                    placeholder="e.g. UPI Ref / Bank UTR"
                    className="w-full px-3 py-2 bg-white border border-zinc-300 rounded-lg text-xs"
                  />
                </div>
                <label className="flex items-start gap-2 text-xs text-zinc-800 cursor-pointer pt-3 sm:pt-0">
                  <input
                    type="checkbox"
                    checked={adForm.requiresPayment}
                    onChange={(e) =>
                      setAdForm((p) => ({ ...p, requiresPayment: e.target.checked }))
                    }
                    className="mt-0.5 h-4 w-4 accent-[#E88D14]"
                  />
                  <span>
                    <strong>Require Paid Status</strong> before showing publicly (uncheck only for complimentary partner slots)
                  </span>
                </label>
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  Internal Admin Notes (Never Shown to Public)
                </label>
                <input
                  type="text"
                  maxLength={1000}
                  value={adForm.internalNotes}
                  onChange={(e) => setAdForm((p) => ({ ...p, internalNotes: e.target.value }))}
                  placeholder="Billing follow-up, agency contact, creative specs..."
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                />
              </div>
            </div>

            <div className="px-6 py-4 bg-zinc-50 border-t border-zinc-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={savingAd}
                  onClick={() => handleSaveAdWorkflow('draft')}
                  className="px-3.5 py-2 bg-white border border-zinc-300 text-zinc-800 text-xs font-semibold rounded-lg hover:bg-zinc-100 disabled:opacity-50"
                >
                  Save as Draft
                </button>
                <button
                  type="button"
                  disabled={savingAd}
                  onClick={() => handleSaveAdWorkflow('pending_approval')}
                  className="px-3.5 py-2 bg-indigo-50 border border-indigo-200 text-indigo-900 text-xs font-semibold rounded-lg hover:bg-indigo-100 disabled:opacity-50"
                >
                  Submit Pending Approval
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setPreviewAd({
                      advertisementId: adForm.advertisementId,
                      businessName: adForm.businessName || 'Partner Preview',
                      advertisementTitle: adForm.advertisementTitle || 'Campaign Title',
                      description: adForm.description || undefined,
                      category: adForm.category,
                      websiteUrl: sanitizeExternalAdUrl(adForm.websiteUrl, 'website'),
                      whatsappUrl: sanitizeExternalAdUrl(adForm.whatsappUrl, 'whatsapp'),
                      instagramUrl: sanitizeExternalAdUrl(adForm.instagramUrl, 'instagram'),
                      primaryLinkType: adForm.primaryLinkType,
                      imageStoragePath: adForm.imageStoragePath,
                      imageDownloadUrl: pendingPreviewUrl || adForm.imageDownloadUrl,
                      imageDerivativeUrl: pendingPreviewUrl || adForm.imageDerivativeUrl,
                      packageName: adForm.packageName,
                      price: adForm.price,
                      amountPaid: adForm.amountPaid,
                      outstandingAmount: Math.max(0, adForm.price - adForm.amountPaid),
                      requiresPayment: adForm.requiresPayment,
                      startDate: adForm.startDate,
                      expiryDate: adForm.expiryDate,
                      priority: adForm.priority,
                      status: adForm.status,
                      approvalStatus: adForm.approvalStatus,
                      paymentStatus: adForm.paymentStatus,
                      impressionsCount: adForm.impressionsCount,
                      clicksCount: adForm.clicksCount,
                      createdBy: adForm.createdBy,
                    })
                  }
                  className="inline-flex items-center gap-1 px-3.5 py-2 bg-white border border-zinc-300 text-zinc-800 text-xs font-semibold rounded-lg hover:bg-zinc-100"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Preview</span>
                </button>
                {!adForm.isCreate && (
                  <button
                    type="button"
                    disabled={savingAd}
                    onClick={() => handleSaveAdWorkflow('save_current')}
                    className="px-4 py-2 bg-[#0A0A0B] text-white text-xs font-bold rounded-lg disabled:opacity-50"
                  >
                    {savingAd ? 'Saving...' : 'Save Changes'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={savingAd}
                  onClick={() => handleSaveAdWorkflow('publish')}
                  className="px-4 py-2 bg-[#E88D14] text-black text-xs font-bold rounded-lg hover:bg-[#f39c25] disabled:opacity-50"
                >
                  {savingAd ? 'Publishing...' : 'Approve & Publish Live'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: PREVIEW AD AS SEEN ON HOMEPAGE */}
      {previewAd && (
        <div className="fixed inset-0 z-[60] bg-black/70 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-zinc-200 max-w-3xl w-full overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 bg-zinc-50 border-b border-zinc-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Megaphone className="w-4 h-4 text-[#D97706]" />
                <span className="text-xs font-bold tracking-widest uppercase text-zinc-900">
                  OUR ADVERTISING PARTNERS — Customer Preview
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPreviewAd(null)}
                className="p-1 text-zinc-500 hover:text-zinc-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-12">
              <div className="md:col-span-7 aspect-[16/9] bg-[#0A0A0B] flex items-center justify-center relative">
                {previewAd.imageDownloadUrl ? (
                  <img
                    src={previewAd.imageDerivativeUrl || previewAd.imageDownloadUrl}
                    alt={previewAd.businessName}
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <span className="text-xs text-zinc-400">No banner selected yet</span>
                )}
                <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-black/75 border border-white/15 text-[10px] font-semibold text-[#E88D14] uppercase">
                  Sponsored
                </span>
              </div>
              <div className="md:col-span-5 p-5 flex flex-col justify-between gap-3">
                <div className="space-y-1.5">
                  <span className="inline-block px-2 py-0.5 rounded bg-zinc-100 text-zinc-700 text-[11px] font-semibold">
                    {previewAd.category}
                  </span>
                  <h4 className="text-lg font-bold text-zinc-900">{previewAd.businessName}</h4>
                  <p className="text-sm font-semibold text-[#D97706]">
                    {previewAd.advertisementTitle}
                  </p>
                  {previewAd.description && (
                    <p className="text-xs text-zinc-600">{previewAd.description}</p>
                  )}
                </div>
                {(() => {
                  const dest = resolveAdDestination(previewAd);
                  if (!dest) {
                    return <span className="text-xs text-zinc-400">Display-only banner (no external link)</span>;
                  }
                  return (
                    <a
                      href={dest.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[#0A0A0B] text-white text-xs font-semibold rounded-lg"
                    >
                      {dest.linkType === 'whatsapp' ? (
                        <MessageCircle className="w-3.5 h-3.5" />
                      ) : (
                        <ExternalLink className="w-3.5 h-3.5" />
                      )}
                      <span>{dest.label}</span>
                    </a>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: RECORD MANUAL ADVERTISER PAYMENT */}
      {paymentTargetAd && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-zinc-200 max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-zinc-900">Record Advertiser Payment</h3>
              <button
                type="button"
                onClick={() => setPaymentTargetAd(null)}
                className="text-zinc-400 hover:text-zinc-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 bg-zinc-50 border border-zinc-200 rounded-lg text-xs space-y-1">
              <p className="font-bold text-zinc-900">{paymentTargetAd.businessName}</p>
              <p className="text-zinc-600">
                Fee: {formatRupees(paymentTargetAd.price)} · Paid: {formatRupees(paymentTargetAd.amountPaid)} · Balance:{' '}
                <strong className="text-red-700">{formatRupees(paymentTargetAd.outstandingAmount)}</strong>
              </p>
            </div>

            <form onSubmit={handleSavePaymentEntry} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">Amount Received (INR)</label>
                  <input
                    type="number"
                    min={0}
                    value={payAmountInput}
                    onChange={(e) => setPayAmountInput(e.target.value)}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">Paid Date (IST)</label>
                  <input
                    type="date"
                    value={payDateInput}
                    onChange={(e) => setPayDateInput(e.target.value)}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">Method</label>
                  <select
                    value={payMethodInput}
                    onChange={(e) => setPayMethodInput(e.target.value)}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
                  >
                    <option value="UPI">UPI</option>
                    <option value="Bank Transfer">Bank Transfer / NEFT / IMPS</option>
                    <option value="Cash">Cash</option>
                    <option value="Cheque">Cheque</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">Payment Status</label>
                  <select
                    value={payStatusOverride}
                    onChange={(e) => setPayStatusOverride(e.target.value as AdPaymentStatus | 'auto')}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
                  >
                    <option value="auto">Auto (Paid / Partial)</option>
                    <option value="paid">Force Paid</option>
                    <option value="partially_paid">Partially Paid</option>
                    <option value="pending">Pending</option>
                    <option value="refunded">Refunded</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-zinc-700 mb-1">Transaction Reference</label>
                <input
                  type="text"
                  maxLength={80}
                  value={payTxnRefInput}
                  onChange={(e) => setPayTxnRefInput(e.target.value)}
                  placeholder="UTR / UPI Ref No."
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-semibold text-zinc-700 mb-1">Notes</label>
                <input
                  type="text"
                  maxLength={200}
                  value={payNotesInput}
                  onChange={(e) => setPayNotesInput(e.target.value)}
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPaymentTargetAd(null)}
                  className="px-4 py-2 text-zinc-600 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingPayment}
                  className="px-4 py-2 bg-[#E88D14] text-black font-bold rounded-lg disabled:opacity-50"
                >
                  {savingPayment ? 'Saving...' : 'Save Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: EDIT / CREATE PACKAGE */}
      {editingPkg && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSavePackageForm}
            className="bg-white rounded-2xl border border-zinc-200 max-w-md w-full p-6 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-zinc-900">
                {isNewPkg ? 'Create Advertising Package' : 'Edit Advertising Package'}
              </h3>
              <button
                type="button"
                onClick={() => setEditingPkg(null)}
                className="text-zinc-400 hover:text-zinc-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Package Name *</label>
              <input
                type="text"
                required
                maxLength={80}
                value={editingPkg.name}
                onChange={(e) => setEditingPkg((p) => (p ? { ...p, name: e.target.value } : p))}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-zinc-700 mb-1">Duration (Days) *</label>
                <input
                  type="number"
                  min={1}
                  max={3650}
                  required
                  value={editingPkg.durationDays}
                  onChange={(e) =>
                    setEditingPkg((p) =>
                      p ? { ...p, durationDays: Math.max(1, Number(e.target.value) || 1) } : p
                    )
                  }
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-zinc-700 mb-1">Price (INR) *</label>
                <input
                  type="number"
                  min={0}
                  required
                  value={editingPkg.price}
                  onChange={(e) =>
                    setEditingPkg((p) =>
                      p ? { ...p, price: Math.max(0, Number(e.target.value) || 0) } : p
                    )
                  }
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-zinc-700 mb-1">Default Priority</label>
                <select
                  value={editingPkg.defaultPriority}
                  onChange={(e) =>
                    setEditingPkg((p) =>
                      p ? { ...p, defaultPriority: e.target.value as AdPriority } : p
                    )
                  }
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
                >
                  <option value="standard">Standard</option>
                  <option value="premium">Premium</option>
                  <option value="exclusive">Exclusive</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-zinc-700 mb-1">Display Order</label>
                <input
                  type="number"
                  min={1}
                  value={editingPkg.sortOrder}
                  onChange={(e) =>
                    setEditingPkg((p) =>
                      p ? { ...p, sortOrder: Math.max(1, Number(e.target.value) || 1) } : p
                    )
                  }
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Description</label>
              <textarea
                rows={2}
                maxLength={300}
                value={editingPkg.description || ''}
                onChange={(e) =>
                  setEditingPkg((p) => (p ? { ...p, description: e.target.value } : p))
                }
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
              />
            </div>

            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={editingPkg.active}
                onChange={(e) =>
                  setEditingPkg((p) => (p ? { ...p, active: e.target.checked } : p))
                }
                className="h-4 w-4 accent-[#E88D14]"
              />
              <span className="font-semibold text-zinc-800">Package Enabled for Selection</span>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingPkg(null)}
                className="px-4 py-2 text-zinc-600 font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingPkg}
                className="px-4 py-2 bg-[#0A0A0B] text-white font-bold rounded-lg disabled:opacity-50"
              >
                {savingPkg ? 'Saving...' : 'Save Package'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: DELETE ADVERTISEMENT CONFIRMATION */}
      {deleteTargetAd && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-zinc-200 max-w-md w-full p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-red-600 shrink-0" />
              <div className="space-y-1">
                <h3 className="text-base font-bold text-zinc-900">Delete Advertisement?</h3>
                <p className="text-xs text-zinc-600">
                  This will remove <strong>{deleteTargetAd.businessName}</strong> ({deleteTargetAd.advertisementTitle}) from the advertisement library and homepage rotation, and clean up its Storage image if no other record references it.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTargetAd(null)}
                disabled={deletingAd}
                className="px-4 py-2 text-xs font-semibold text-zinc-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteAd}
                disabled={deletingAd}
                className="px-4 py-2 bg-red-600 text-white text-xs font-bold rounded-lg hover:bg-red-700 disabled:opacity-50"
              >
                {deletingAd ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
