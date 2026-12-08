import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  deleteObject,
  getDownloadURL,
  ref,
  uploadBytesResumable,
} from 'firebase/storage';
import { buildUnexpectedApiResponseError, parseApiResponse } from './api';
import { db, handleFirestoreError, OperationType, storage } from './firebase';
import { stripUndefinedFields } from './inventory';
import type {
  AdBusinessCategory,
  AdPackageRecord,
  AdPrimaryLinkType,
  AdPriority,
  AdSettingsRecord,
  AdvertisementRecord,
  PublicAdvertisementRecord,
} from '../types';

export const AD_BUSINESS_CATEGORIES: ReadonlyArray<AdBusinessCategory> = [
  'Restaurant',
  'Hotel & Hospitality',
  'Hospital & Healthcare',
  'Clinic & Diagnostics',
  'Clothing & Fashion',
  'Jewellery',
  'Shopping Centre & Mall',
  'Supermarket & Grocery',
  'Real Estate & Builders',
  'Educational Institution',
  'Coaching & Training',
  'Electronics & Appliances',
  'Automobile & Showroom',
  'Travel & Tourism',
  'Salon & Beauty',
  'Furniture & Home Decor',
  'Fitness & Wellness',
  'Professional Services',
  'Local Business',
  'Other',
];

export const DEFAULT_AD_SETTINGS: AdSettingsRecord = {
  id: 'config',
  sectionVisible: true,
  rotationPaused: false,
  displayDurationSeconds: 6,
  standardWeight: 1,
  premiumWeight: 2,
  exclusiveWeight: 3,
  exclusiveSlotMode: 'spotlight_first',
  maxImageUploadMb: 5,
};

export const DEFAULT_AD_PACKAGES: ReadonlyArray<Omit<AdPackageRecord, 'createdAt' | 'updatedAt'>> = [
  {
    packageId: 'pkg_standard_7d',
    name: 'Standard 7-Day Listing',
    durationDays: 7,
    price: 2500,
    defaultPriority: 'standard',
    description: '7-day fair rotation placement in Our Advertising Partners showcase.',
    active: true,
    sortOrder: 1,
  },
  {
    packageId: 'pkg_business_15d',
    name: 'Business 15-Day Listing',
    durationDays: 15,
    price: 5000,
    defaultPriority: 'standard',
    description: '15-day sustained local brand visibility across desktop and mobile.',
    active: true,
    sortOrder: 2,
  },
  {
    packageId: 'pkg_premium_30d',
    name: 'Premium 30-Day Listing',
    durationDays: 30,
    price: 9000,
    defaultPriority: 'premium',
    description: 'Higher rotation frequency for a full 30-day campaign cycle.',
    active: true,
    sortOrder: 3,
  },
  {
    packageId: 'pkg_exclusive_30d',
    name: 'Exclusive Featured Banner (30 Days)',
    durationDays: 30,
    price: 15000,
    defaultPriority: 'exclusive',
    description: 'Highest priority weighting and spotlight opening slot for 30 days.',
    active: true,
    sortOrder: 4,
  },
];

export function getTodayIstDateString(now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    const istMs = now.getTime() + 5.5 * 60 * 60 * 1000;
    return new Date(istMs).toISOString().slice(0, 10);
  }
}

export function addDaysToIstDateString(startYmd: string, durationDays: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startYmd)) {
    return startYmd;
  }
  const [y, m, d] = startYmd.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const safeDays = Math.max(1, Math.round(Number(durationDays) || 1));
  utc.setUTCDate(utc.getUTCDate() + safeDays - 1);
  return utc.toISOString().slice(0, 10);
}

export function diffDaysBetweenYmd(fromYmd: string, toYmd: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromYmd) || !/^\d{4}-\d{2}-\d{2}$/.test(toYmd)) {
    return 0;
  }
  const [y1, m1, d1] = fromYmd.split('-').map(Number);
  const [y2, m2, d2] = toYmd.split('-').map(Number);
  const ms1 = Date.UTC(y1, m1 - 1, d1);
  const ms2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((ms2 - ms1) / (24 * 60 * 60 * 1000));
}

export function formatAdDateDisplay(ymd: string | undefined): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd || '—';
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

export function isWithinIstCampaignWindow(
  startDate: string,
  expiryDate: string,
  todayIst: string = getTodayIstDateString()
): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
    return false;
  }
  return startDate <= todayIst && todayIst <= expiryDate;
}

export function deriveEffectiveAdStatus(
  ad: Pick<AdvertisementRecord, 'status' | 'startDate' | 'expiryDate'>,
  todayIst: string = getTodayIstDateString()
): AdvertisementRecord['status'] | 'scheduled' {
  if (ad.status === 'active') {
    if (ad.expiryDate && todayIst > ad.expiryDate) {
      return 'expired';
    }
    if (ad.startDate && todayIst < ad.startDate) {
      return 'scheduled';
    }
  }
  return ad.status;
}

export function isAdvertisementEligibleForPublic(
  ad: Partial<Omit<AdvertisementRecord, 'status'> & { status?: string }>,
  todayIst: string = getTodayIstDateString()
): boolean {
  if (ad.status !== 'active') return false;
  if ('approvalStatus' in ad && ad.approvalStatus && ad.approvalStatus !== 'approved') {
    return false;
  }
  const requiresPayment = ad.requiresPayment !== false;
  if (requiresPayment && ad.paymentStatus !== 'paid') {
    return false;
  }
  if (!ad.imageDownloadUrl || !ad.imageStoragePath) return false;
  if (!ad.startDate || !ad.expiryDate) return false;
  return isWithinIstCampaignWindow(ad.startDate, ad.expiryDate, todayIst);
}

export function sanitizeExternalAdUrl(
  rawUrl: string | undefined | null,
  hint?: 'website' | 'whatsapp' | 'instagram'
): string | undefined {
  if (typeof rawUrl !== 'string') return undefined;
  let trimmed = rawUrl.trim();
  if (!trimmed) return undefined;

  if (/[\u0000-\u001F\u007F]/.test(trimmed)) {
    return undefined;
  }
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('file:')
  ) {
    return undefined;
  }

  if (hint === 'whatsapp') {
    const digitsOnly = trimmed.replace(/\D/g, '');
    if (/^[6-9]\d{9}$/.test(digitsOnly) && trimmed.replace(/[\s+()-]/g, '').length === digitsOnly.length) {
      trimmed = `https://wa.me/91${digitsOnly}`;
    } else if (/^91[6-9]\d{9}$/.test(digitsOnly) && !trimmed.includes('.')) {
      trimmed = `https://wa.me/${digitsOnly}`;
    }
  } else if (hint === 'instagram' && trimmed.startsWith('@')) {
    const handle = trimmed.slice(1).replace(/[^a-zA-Z0-9._]/g, '');
    if (!handle) return undefined;
    trimmed = `https://www.instagram.com/${handle}/`;
  }

  if (!/^https?:\/\//i.test(trimmed)) {
    if (trimmed.includes('.') && !/\s/.test(trimmed)) {
      trimmed = `https://${trimmed}`;
    } else {
      return undefined;
    }
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return undefined;
    }
    return parsed.toString().slice(0, 500);
  } catch {
    return undefined;
  }
}

export function resolveAdDestination(ad: {
  websiteUrl?: string;
  whatsappUrl?: string;
  instagramUrl?: string;
  primaryLinkType?: AdPrimaryLinkType;
}): {
  url: string;
  linkType: Exclude<AdPrimaryLinkType, 'none'>;
  label: string;
} | null {
  if (ad.primaryLinkType === 'none') {
    return null;
  }

  const website = sanitizeExternalAdUrl(ad.websiteUrl, 'website');
  const whatsapp = sanitizeExternalAdUrl(ad.whatsappUrl, 'whatsapp');
  const instagram = sanitizeExternalAdUrl(ad.instagramUrl, 'instagram');

  const map: Record<Exclude<AdPrimaryLinkType, 'none'>, { url?: string; label: string }> = {
    website: { url: website, label: 'Visit Website' },
    whatsapp: { url: whatsapp, label: 'Chat on WhatsApp' },
    instagram: { url: instagram, label: 'View Instagram' },
  };

  if (ad.primaryLinkType && ad.primaryLinkType in map) {
    const chosen = map[ad.primaryLinkType];
    if (chosen.url) {
      return { url: chosen.url, linkType: ad.primaryLinkType, label: chosen.label };
    }
  }

  if (website) return { url: website, linkType: 'website', label: 'Visit Website' };
  if (whatsapp) return { url: whatsapp, linkType: 'whatsapp', label: 'Chat on WhatsApp' };
  if (instagram) return { url: instagram, linkType: 'instagram', label: 'View Instagram' };
  return null;
}

/**
 * Smooth weighted round-robin scheduler across Standard / Premium / Exclusive tiers.
 * Guarantees fair proportional exposure, spreads priority tiers smoothly across the cycle,
 * prevents consecutive back-to-back repeats of the same ad, and avoids starving standard brands.
 */
export function buildFairAdRotationQueue<
  T extends { advertisementId: string; priority: AdPriority; businessName?: string }
>(ads: T[], settings: AdSettingsRecord): T[] {
  if (ads.length === 0) return [];
  if (ads.length === 1) return [ads[0]];

  const priorityRank: Record<AdPriority, number> = {
    exclusive: 0,
    premium: 1,
    standard: 2,
  };

  const orderedAds = [...ads].sort((a, b) => {
    if (settings.exclusiveSlotMode === 'spotlight_first') {
      const rankDiff = priorityRank[a.priority] - priorityRank[b.priority];
      if (rankDiff !== 0) return rankDiff;
    }
    return a.advertisementId.localeCompare(b.advertisementId);
  });

  const getWeight = (priority: AdPriority): number => {
    if (priority === 'exclusive') return Math.max(1, Math.min(20, Math.round(settings.exclusiveWeight || 3)));
    if (priority === 'premium') return Math.max(1, Math.min(15, Math.round(settings.premiumWeight || 2)));
    return Math.max(1, Math.min(10, Math.round(settings.standardWeight || 1)));
  };

  interface WeightedNode {
    ad: T;
    weight: number;
    currentWeight: number;
  }

  const nodes: WeightedNode[] = orderedAds.map((ad) => ({
    ad,
    weight: getWeight(ad.priority),
    currentWeight: 0,
  }));

  const totalWeight = nodes.reduce((sum, n) => sum + n.weight, 0);
  // Cap cycle length safely for very large inventories (e.g. 200+ ads) so every ad appears fairly
  const cycleLength = Math.min(600, Math.max(orderedAds.length, totalWeight));
  const queue: T[] = [];
  let prevId = '';

  for (let step = 0; step < cycleLength; step += 1) {
    for (const node of nodes) {
      node.currentWeight += node.weight;
    }

    let bestIndex = -1;
    let bestWeight = -Infinity;
    for (let i = 0; i < nodes.length; i += 1) {
      const candidate = nodes[i];
      if (candidate.ad.advertisementId === prevId && nodes.length > 1) {
        continue;
      }
      if (candidate.currentWeight > bestWeight) {
        bestWeight = candidate.currentWeight;
        bestIndex = i;
      }
    }

    if (bestIndex === -1) {
      bestIndex = 0;
    }

    const picked = nodes[bestIndex];
    picked.currentWeight -= totalWeight;
    prevId = picked.ad.advertisementId;
    queue.push(picked.ad);
  }

  return queue;
}

function buildSafeAdBaseName(filename: string): string {
  return (
    filename
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'banner'
  );
}

async function readFileMagicBytesBase64(file: File): Promise<string> {
  const buffer = await file.slice(0, 32).arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function validateAdImageFileClient(
  file: File,
  maxImageMb: number = DEFAULT_AD_SETTINGS.maxImageUploadMb
):
  | { ok: true; ext: '.jpg' | '.jpeg' | '.png' | '.webp'; mimeType: string }
  | { ok: false; error: string } {
  const nameLower = file.name.trim().toLowerCase();
  const dotIdx = nameLower.lastIndexOf('.');
  let ext = (dotIdx >= 0 ? nameLower.slice(dotIdx) : '') as string;
  let mime = (file.type || '').toLowerCase().trim();

  if (!ext && mime) {
    if (mime === 'image/jpeg' || mime === 'image/jpg') ext = '.jpg';
    else if (mime === 'image/png') ext = '.png';
    else if (mime === 'image/webp') ext = '.webp';
  }
  if (mime === 'image/jpg') mime = 'image/jpeg';
  if (!mime) {
    if (ext === '.jpg' || ext === '.jpeg') mime = 'image/jpeg';
    else if (ext === '.png') mime = 'image/png';
    else if (ext === '.webp') mime = 'image/webp';
  }

  if (
    !['.jpg', '.jpeg', '.png', '.webp'].includes(ext) ||
    !['image/jpeg', 'image/png', 'image/webp'].includes(mime)
  ) {
    return {
      ok: false,
      error: `Unsupported banner format for "${file.name}". Please choose a JPG, JPEG, PNG, or WebP image.`,
    };
  }

  const safeMb = Math.max(1, Math.min(10, Math.round(Number(maxImageMb) || 5)));
  const maxBytes = safeMb * 1024 * 1024;
  if (file.size <= 0 || file.size > maxBytes) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(2);
    return {
      ok: false,
      error: `Image "${file.name}" (${sizeMb} MB) exceeds the configured ${safeMb} MB maximum banner size.`,
    };
  }

  return {
    ok: true,
    ext: ext as '.jpg' | '.jpeg' | '.png' | '.webp',
    mimeType: mime,
  };
}

async function decodeAndCreateAdDerivative(file: File): Promise<{
  blob: Blob | null;
  ext: string;
  mimeType: string;
  width: number;
  height: number;
}> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { blob: null, ext: '.webp', mimeType: file.type, width: 0, height: 0 };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image file appears corrupted or unreadable.'));
      el.src = objectUrl;
    });

    const origW = img.naturalWidth || 0;
    const origH = img.naturalHeight || 0;
    if (origW <= 0 || origH <= 0) {
      throw new Error('Selected image has invalid dimensions and cannot be displayed.');
    }

    const maxWidth = 1400;
    const scale = origW > maxWidth ? maxWidth / origW : 1;
    const targetW = Math.max(1, Math.round(origW * scale));
    const targetH = Math.max(1, Math.round(origH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { blob: null, ext: '.webp', mimeType: file.type, width: origW, height: origH };
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const webpBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/webp', 0.86)
    );
    if (webpBlob && webpBlob.size > 0 && webpBlob.size < file.size * 0.96) {
      return {
        blob: webpBlob,
        ext: '.webp',
        mimeType: 'image/webp',
        width: origW,
        height: origH,
      };
    }

    return { blob: null, ext: '.webp', mimeType: file.type, width: origW, height: origH };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function uploadAdBytesWithProgress(
  storagePath: string,
  data: Blob | File,
  contentType: string,
  onProgress?: (pct: number) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    const fileRef = ref(storage, storagePath);
    const task = uploadBytesResumable(fileRef, data, {
      contentType,
      cacheControl: 'public,max-age=31536000',
    });

    task.on(
      'state_changed',
      (snap) => {
        if (snap.totalBytes > 0 && onProgress) {
          onProgress(Math.min(99, Math.round((snap.bytesTransferred / snap.totalBytes) * 100)));
        }
      },
      (err) => reject(err),
      async () => {
        try {
          const url = await getDownloadURL(task.snapshot.ref);
          if (onProgress) onProgress(100);
          resolve(url);
        } catch (err) {
          reject(err);
        }
      }
    );
  });
}

export async function uploadAdBannerFromGallery(params: {
  file: File;
  advertisementId: string;
  maxImageMb?: number;
  getAdminApiAuthHeaders: () => Promise<Record<string, string>>;
  onProgress?: (percent: number) => void;
}): Promise<{
  imageStoragePath: string;
  imageDownloadUrl: string;
  imageDerivativeStoragePath?: string;
  imageDerivativeUrl?: string;
  imageMimeType: string;
  imageFileSize: number;
  imageWidth?: number;
  imageHeight?: number;
}> {
  const {
    file,
    advertisementId,
    maxImageMb = DEFAULT_AD_SETTINGS.maxImageUploadMb,
    getAdminApiAuthHeaders,
    onProgress,
  } = params;

  onProgress?.(3);
  const check = validateAdImageFileClient(file, maxImageMb);
  if (check.ok === false) {
    throw new Error(check.error);
  }

  // Decode early to catch corrupted image files before uploading
  const derivative = await decodeAndCreateAdDerivative(file);
  onProgress?.(10);

  // Server magic-byte signature verification
  const magicBytesBase64 = await readFileMagicBytesBase64(file);
  const adminHeaders = await getAdminApiAuthHeaders();
  const baseName = buildSafeAdBaseName(file.name);
  const safeFilename = `${baseName}${check.ext}`;

  const authRes = await fetch('/api/admin/upload-authorize', {
    method: 'POST',
    credentials: 'include',
    headers: adminHeaders,
    body: JSON.stringify({
      filename: safeFilename,
      mimeType: check.mimeType,
      sizeBytes: file.size,
      magicBytesBase64,
    }),
  });

  const authParsed = await parseApiResponse<{
    authorized?: boolean;
    safeExtension?: string;
    mediaType?: string;
    error?: string;
  }>(authRes);

  if (!authParsed.isJson || !authParsed.data) {
    throw new Error(
      buildUnexpectedApiResponseError(authRes, 'Upload verification endpoint unavailable')
    );
  }
  if (!authRes.ok || !authParsed.data.authorized || authParsed.data.mediaType !== 'image') {
    throw new Error(authParsed.data.error || 'Banner image upload blocked by verification.');
  }

  onProgress?.(18);
  const safeExt = authParsed.data.safeExtension || check.ext;
  const ts = Date.now();
  const imageStoragePath = `advertisements/originals/${advertisementId}_${ts}_${baseName}${safeExt}`;
  let imageDerivativeStoragePath: string | undefined;
  let imageDownloadUrl = '';
  let imageDerivativeUrl: string | undefined;

  if (derivative.blob) {
    imageDerivativeStoragePath = `advertisements/derivatives/${advertisementId}_${ts}_${baseName}${derivative.ext}`;
    const [origUrl, derivUrl] = await Promise.all([
      uploadAdBytesWithProgress(imageStoragePath, file, check.mimeType, (p) =>
        onProgress?.(20 + Math.round(p * 0.45))
      ),
      uploadAdBytesWithProgress(imageDerivativeStoragePath, derivative.blob, derivative.mimeType, (p) =>
        onProgress?.(65 + Math.round(p * 0.32))
      ),
    ]);
    imageDownloadUrl = origUrl;
    imageDerivativeUrl = derivUrl;
  } else {
    imageDownloadUrl = await uploadAdBytesWithProgress(imageStoragePath, file, check.mimeType, (p) =>
      onProgress?.(20 + Math.round(p * 0.77))
    );
  }

  onProgress?.(100);

  return {
    imageStoragePath,
    imageDownloadUrl,
    ...(imageDerivativeStoragePath && imageDerivativeUrl
      ? { imageDerivativeStoragePath, imageDerivativeUrl }
      : {}),
    imageMimeType: check.mimeType,
    imageFileSize: Math.max(1, Math.round(file.size)),
    ...(derivative.width > 0 && derivative.height > 0
      ? { imageWidth: derivative.width, imageHeight: derivative.height }
      : {}),
  };
}

export function buildPublicAdMirrorPayload(
  ad: AdvertisementRecord
): Record<string, unknown> | null {
  if (!isAdvertisementEligibleForPublic(ad)) {
    return null;
  }
  const websiteUrl = sanitizeExternalAdUrl(ad.websiteUrl, 'website');
  const whatsappUrl = sanitizeExternalAdUrl(ad.whatsappUrl, 'whatsapp');
  const instagramUrl = sanitizeExternalAdUrl(ad.instagramUrl, 'instagram');

  return stripUndefinedFields({
    advertisementId: ad.advertisementId,
    businessName: ad.businessName.trim().slice(0, 120),
    advertisementTitle: ad.advertisementTitle.trim().slice(0, 160),
    description: ad.description ? ad.description.trim().slice(0, 500) : undefined,
    category: ad.category.trim().slice(0, 80),
    websiteUrl,
    whatsappUrl,
    instagramUrl,
    primaryLinkType: ad.primaryLinkType || 'website',
    imageStoragePath: ad.imageStoragePath.slice(0, 300),
    imageDownloadUrl: ad.imageDownloadUrl.slice(0, 1200),
    imageDerivativeStoragePath: ad.imageDerivativeStoragePath
      ? ad.imageDerivativeStoragePath.slice(0, 300)
      : undefined,
    imageDerivativeUrl: ad.imageDerivativeUrl
      ? ad.imageDerivativeUrl.slice(0, 1200)
      : undefined,
    priority: ad.priority,
    status: 'active',
    startDate: ad.startDate,
    expiryDate: ad.expiryDate,
    requiresPayment: Boolean(ad.requiresPayment),
    paymentStatus: ad.paymentStatus,
    updatedAt: serverTimestamp(),
  });
}

export async function saveAdvertisementWithPublicMirror(params: {
  ad: AdvertisementRecord;
  isCreate: boolean;
  adminUid: string;
}): Promise<void> {
  const { ad, isCreate, adminUid } = params;
  const price = Math.max(0, Math.round(Number(ad.price) || 0));
  const amountPaid = Math.max(0, Math.round(Number(ad.amountPaid) || 0));
  const outstandingAmount =
    ad.paymentStatus === 'refunded' || ad.paymentStatus === 'cancelled'
      ? 0
      : Math.max(0, price - amountPaid);

  const normalizedAd: AdvertisementRecord = {
    ...ad,
    price,
    amountPaid,
    outstandingAmount,
    websiteUrl: sanitizeExternalAdUrl(ad.websiteUrl, 'website'),
    whatsappUrl: sanitizeExternalAdUrl(ad.whatsappUrl, 'whatsapp'),
    instagramUrl: sanitizeExternalAdUrl(ad.instagramUrl, 'instagram'),
  };

  const docRef = doc(db, 'advertisements', normalizedAd.advertisementId);
  const existingSnap = isCreate ? null : await getDoc(docRef);
  const existingCreatedAt = existingSnap?.exists() ? existingSnap.data()?.createdAt : undefined;
  const existingCreatedBy = existingSnap?.exists() ? existingSnap.data()?.createdBy : undefined;

  const firestorePayload = stripUndefinedFields({
    advertisementId: normalizedAd.advertisementId,
    businessName: normalizedAd.businessName.trim().slice(0, 120),
    advertisementTitle: normalizedAd.advertisementTitle.trim().slice(0, 160),
    description: normalizedAd.description ? normalizedAd.description.trim().slice(0, 500) : undefined,
    category: normalizedAd.category.trim().slice(0, 80),
    contactPerson: normalizedAd.contactPerson ? normalizedAd.contactPerson.trim().slice(0, 100) : undefined,
    contactNumber: normalizedAd.contactNumber ? normalizedAd.contactNumber.trim().slice(0, 30) : undefined,
    websiteUrl: normalizedAd.websiteUrl,
    whatsappUrl: normalizedAd.whatsappUrl,
    instagramUrl: normalizedAd.instagramUrl,
    primaryLinkType: normalizedAd.primaryLinkType || 'website',
    imageStoragePath: normalizedAd.imageStoragePath ? normalizedAd.imageStoragePath.slice(0, 300) : undefined,
    imageDownloadUrl: normalizedAd.imageDownloadUrl ? normalizedAd.imageDownloadUrl.slice(0, 1200) : undefined,
    imageDerivativeStoragePath: normalizedAd.imageDerivativeStoragePath
      ? normalizedAd.imageDerivativeStoragePath.slice(0, 300)
      : undefined,
    imageDerivativeUrl: normalizedAd.imageDerivativeUrl
      ? normalizedAd.imageDerivativeUrl.slice(0, 1200)
      : undefined,
    imageMimeType: normalizedAd.imageMimeType ? normalizedAd.imageMimeType.slice(0, 80) : undefined,
    imageFileSize:
      typeof normalizedAd.imageFileSize === 'number' && normalizedAd.imageFileSize > 0
        ? Math.round(normalizedAd.imageFileSize)
        : undefined,
    imageWidth:
      typeof normalizedAd.imageWidth === 'number' && normalizedAd.imageWidth > 0
        ? Math.round(normalizedAd.imageWidth)
        : undefined,
    imageHeight:
      typeof normalizedAd.imageHeight === 'number' && normalizedAd.imageHeight > 0
        ? Math.round(normalizedAd.imageHeight)
        : undefined,
    packageId: normalizedAd.packageId ? normalizedAd.packageId.slice(0, 128) : undefined,
    packageName: normalizedAd.packageName.trim().slice(0, 80),
    packageDurationDays:
      typeof normalizedAd.packageDurationDays === 'number' && normalizedAd.packageDurationDays >= 1
        ? Math.round(normalizedAd.packageDurationDays)
        : undefined,
    price,
    amountPaid,
    outstandingAmount,
    requiresPayment: Boolean(normalizedAd.requiresPayment),
    startDate: normalizedAd.startDate,
    expiryDate: normalizedAd.expiryDate,
    priority: normalizedAd.priority,
    status: normalizedAd.status,
    approvalStatus: normalizedAd.approvalStatus,
    paymentStatus: normalizedAd.paymentStatus,
    paymentHistory: Array.isArray(normalizedAd.paymentHistory)
      ? normalizedAd.paymentHistory.slice(0, 100)
      : undefined,
    internalNotes: normalizedAd.internalNotes
      ? normalizedAd.internalNotes.trim().slice(0, 1000)
      : undefined,
    impressionsCount: Math.max(0, Math.round(Number(normalizedAd.impressionsCount) || 0)),
    clicksCount: Math.max(0, Math.round(Number(normalizedAd.clicksCount) || 0)),
    brokenImageErrors:
      typeof normalizedAd.brokenImageErrors === 'number' && normalizedAd.brokenImageErrors > 0
        ? Math.round(normalizedAd.brokenImageErrors)
        : undefined,
    lastBrokenImageAt: normalizedAd.lastBrokenImageAt
      ? normalizedAd.lastBrokenImageAt.slice(0, 60)
      : undefined,
    createdBy: existingCreatedBy || normalizedAd.createdBy || adminUid,
    updatedBy: adminUid.slice(0, 128),
    createdAt: existingCreatedAt || serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const batch = writeBatch(db);
  batch.set(docRef, firestorePayload);

  const publicRef = doc(db, 'public_advertisements', normalizedAd.advertisementId);
  const publicPayload = buildPublicAdMirrorPayload(normalizedAd);
  if (publicPayload) {
    batch.set(publicRef, publicPayload);
  } else {
    batch.delete(publicRef);
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `advertisements/${normalizedAd.advertisementId}`);
  }
}

export async function deleteAdvertisementAndCleanupStorage(params: {
  ad: AdvertisementRecord;
  allAds: AdvertisementRecord[];
  getAdminApiAuthHeaders: () => Promise<Record<string, string>>;
}): Promise<void> {
  const { ad, allAds, getAdminApiAuthHeaders } = params;
  const batch = writeBatch(db);
  batch.delete(doc(db, 'advertisements', ad.advertisementId));
  batch.delete(doc(db, 'public_advertisements', ad.advertisementId));

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `advertisements/${ad.advertisementId}`);
  }

  const remaining = allAds.filter((item) => item.advertisementId !== ad.advertisementId);
  if (ad.imageStoragePath) {
    const origUsedElsewhere = remaining.some((o) => o.imageStoragePath === ad.imageStoragePath);
    if (!origUsedElsewhere) {
      await deleteObject(ref(storage, ad.imageStoragePath)).catch(() => undefined);
    }
  }
  if (ad.imageDerivativeStoragePath) {
    const derivUsedElsewhere = remaining.some(
      (o) => o.imageDerivativeStoragePath === ad.imageDerivativeStoragePath
    );
    if (!derivUsedElsewhere) {
      await deleteObject(ref(storage, ad.imageDerivativeStoragePath)).catch(() => undefined);
    }
  }

  try {
    const headers = await getAdminApiAuthHeaders();
    await fetch('/api/admin/ads/analytics/remove', {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({ advertisementId: ad.advertisementId }),
    });
  } catch {
    // Non-fatal server analytics cleanup
  }
}

export async function syncPublicAdMirrorDelete(adId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'public_advertisements', adId));
  } catch {
    // Ignore if already deleted
  }
}

export async function saveAdPackageRecord(
  pkg: Omit<AdPackageRecord, 'createdAt' | 'updatedAt'>,
  isCreate: boolean
): Promise<void> {
  const pkgRef = doc(db, 'ad_packages', pkg.packageId);
  const existing = isCreate ? null : await getDoc(pkgRef);
  const createdAt = existing?.exists() ? existing.data()?.createdAt : undefined;
  const payload = stripUndefinedFields({
    packageId: pkg.packageId,
    name: pkg.name.trim().slice(0, 80),
    durationDays: Math.max(1, Math.min(3650, Math.round(Number(pkg.durationDays) || 7))),
    price: Math.max(0, Math.min(10000000, Math.round(Number(pkg.price) || 0))),
    defaultPriority: pkg.defaultPriority,
    description: pkg.description ? pkg.description.trim().slice(0, 300) : undefined,
    active: Boolean(pkg.active),
    sortOrder: Math.max(0, Math.min(10000, Math.round(Number(pkg.sortOrder) || 1))),
    createdAt: createdAt || serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  try {
    await setDoc(pkgRef, payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `ad_packages/${pkg.packageId}`);
  }
}

export async function saveAdSettingsConfig(
  settings: AdSettingsRecord,
  adminUid: string
): Promise<void> {
  const payload = stripUndefinedFields({
    id: 'config',
    sectionVisible: Boolean(settings.sectionVisible),
    rotationPaused: Boolean(settings.rotationPaused),
    displayDurationSeconds: Math.max(
      3,
      Math.min(60, Math.round(Number(settings.displayDurationSeconds) || 6))
    ),
    standardWeight: Math.max(1, Math.min(10, Math.round(Number(settings.standardWeight) || 1))),
    premiumWeight: Math.max(1, Math.min(15, Math.round(Number(settings.premiumWeight) || 2))),
    exclusiveWeight: Math.max(1, Math.min(20, Math.round(Number(settings.exclusiveWeight) || 3))),
    exclusiveSlotMode:
      settings.exclusiveSlotMode === 'weighted' ? 'weighted' : 'spotlight_first',
    maxImageUploadMb: Math.max(
      1,
      Math.min(10, Math.round(Number(settings.maxImageUploadMb) || 5))
    ),
    updatedBy: adminUid.slice(0, 128),
    updatedAt: serverTimestamp(),
  });
  try {
    await setDoc(doc(db, 'ad_settings', 'config'), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'ad_settings/config');
  }
}
