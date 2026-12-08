import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Megaphone,
  MessageCircle,
} from 'lucide-react';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import {
  DEFAULT_AD_SETTINGS,
  buildFairAdRotationQueue,
  getTodayIstDateString,
  isAdvertisementEligibleForPublic,
  resolveAdDestination,
} from '../lib/advertising';
import { db } from '../lib/firebase';
import type { AdSettingsRecord, PublicAdvertisementRecord } from '../types';

interface AdvertisingPartnersSectionProps {
  compact?: boolean;
}

class AdSectionBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch() {
    // Isolate any advertising rendering fault so restaurant browsing & checkout never break
  }

  render() {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

function isElementVisuallyActive(el: HTMLElement | null): boolean {
  if (!el || typeof window === 'undefined') return false;
  if (document.visibilityState !== 'visible') return false;
  return el.offsetParent !== null;
}

function AdvertisingPartnersInner({ compact = false }: AdvertisingPartnersSectionProps) {
  const [adSettings, setAdSettings] = useState<AdSettingsRecord>(DEFAULT_AD_SETTINGS);
  const [rawPublicAds, setRawPublicAds] = useState<PublicAdvertisementRecord[]>([]);
  const [brokenAdIds, setBrokenAdIds] = useState<Set<string>>(() => new Set());
  const [slotIndex, setSlotIndex] = useState(0);
  const [cycleNumber, setCycleNumber] = useState(1);
  const [isHovered, setIsHovered] = useState(false);
  const [isInView, setIsInView] = useState(false);
  const [isImageLoaded, setIsImageLoaded] = useState(false);

  const sectionRef = useRef<HTMLElement | null>(null);
  const reportedBrokenRef = useRef<Set<string>>(new Set());
  const trackedImpressionsRef = useRef<Set<string>>(new Set());

  // Subscribe to public ad settings
  useEffect(() => {
    const unsubSettings = onSnapshot(
      doc(db, 'ad_settings', 'config'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<AdSettingsRecord>;
          setAdSettings({
            ...DEFAULT_AD_SETTINGS,
            ...data,
            id: 'config',
            sectionVisible: data.sectionVisible !== false,
            rotationPaused: Boolean(data.rotationPaused),
            displayDurationSeconds: Math.max(
              3,
              Math.min(60, Math.round(Number(data.displayDurationSeconds) || 6))
            ),
            standardWeight: Math.max(1, Math.min(10, Math.round(Number(data.standardWeight) || 1))),
            premiumWeight: Math.max(1, Math.min(15, Math.round(Number(data.premiumWeight) || 2))),
            exclusiveWeight: Math.max(1, Math.min(20, Math.round(Number(data.exclusiveWeight) || 3))),
            exclusiveSlotMode:
              data.exclusiveSlotMode === 'weighted' ? 'weighted' : 'spotlight_first',
            maxImageUploadMb: Math.max(
              1,
              Math.min(10, Math.round(Number(data.maxImageUploadMb) || 5))
            ),
          });
        } else {
          setAdSettings(DEFAULT_AD_SETTINGS);
        }
      },
      () => {
        // Keep safe defaults if listener fails
      }
    );

    const activeQuery = query(
      collection(db, 'public_advertisements'),
      where('status', '==', 'active')
    );
    const unsubAds = onSnapshot(
      activeQuery,
      (snap) => {
        const docs = snap.docs.map((d) => d.data() as PublicAdvertisementRecord);
        setRawPublicAds(docs);
      },
      () => {
        setRawPublicAds([]);
      }
    );

    return () => {
      unsubSettings();
      unsubAds();
    };
  }, []);

  // Re-evaluate IST date window cleanly across midnight without spamming renders
  const [todayIst, setTodayIst] = useState(() => getTodayIstDateString());
  useEffect(() => {
    const timer = window.setInterval(() => {
      const next = getTodayIstDateString();
      setTodayIst((prev) => (prev === next ? prev : next));
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const eligibleAds = useMemo(() => {
    return rawPublicAds.filter(
      (ad) =>
        !brokenAdIds.has(ad.advertisementId) &&
        isAdvertisementEligibleForPublic(ad, todayIst)
    );
  }, [rawPublicAds, brokenAdIds, todayIst]);

  const rotationQueue = useMemo(
    () => buildFairAdRotationQueue(eligibleAds, adSettings),
    [eligibleAds, adSettings]
  );

  // Clamp slot index if eligible queue shrinks dynamically
  useEffect(() => {
    if (rotationQueue.length === 0) {
      setSlotIndex(0);
      return;
    }
    setSlotIndex((prev) => (prev >= rotationQueue.length ? 0 : prev));
  }, [rotationQueue.length]);

  const currentAd = rotationQueue.length > 0 ? rotationQueue[slotIndex % rotationQueue.length] : null;
  const nextAd =
    rotationQueue.length > 1
      ? rotationQueue[(slotIndex + 1) % rotationQueue.length]
      : null;

  // Reset image loaded state smoothly on ad change
  useEffect(() => {
    setIsImageLoaded(false);
  }, [currentAd?.advertisementId]);

  // Preload only the upcoming banner so 100+ ads remain lightweight
  useEffect(() => {
    if (!nextAd || typeof Image === 'undefined') return;
    if (!isElementVisuallyActive(sectionRef.current)) return;
    const nextSrc = nextAd.imageDerivativeUrl || nextAd.imageDownloadUrl;
    if (!nextSrc) return;
    const preloader = new Image();
    preloader.decoding = 'async';
    preloader.src = nextSrc;
  }, [nextAd]);

  // Track viewport visibility for impression accuracy & pausing hidden responsive duplicate
  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        setIsInView(Boolean(entry?.isIntersecting) && isElementVisuallyActive(el));
      },
      { threshold: 0.35 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [adSettings.sectionVisible, rotationQueue.length]);

  // Automatic weighted rotation timer
  const advanceSlot = useCallback(
    (delta: number) => {
      if (rotationQueue.length <= 1) return;
      setSlotIndex((prev) => {
        const len = rotationQueue.length;
        const rawNext = prev + delta;
        if (rawNext >= len) {
          setCycleNumber((c) => c + 1);
          return rawNext % len;
        }
        if (rawNext < 0) {
          return (rawNext + len) % len;
        }
        return rawNext;
      });
    },
    [rotationQueue.length]
  );

  useEffect(() => {
    if (
      !adSettings.sectionVisible ||
      adSettings.rotationPaused ||
      isHovered ||
      rotationQueue.length <= 1
    ) {
      return;
    }

    const durationMs = Math.max(3, Math.min(60, adSettings.displayDurationSeconds)) * 1000;
    const timer = window.setInterval(() => {
      if (!isElementVisuallyActive(sectionRef.current)) return;
      advanceSlot(1);
    }, durationMs);

    return () => window.clearInterval(timer);
  }, [
    adSettings.sectionVisible,
    adSettings.rotationPaused,
    adSettings.displayDurationSeconds,
    isHovered,
    rotationQueue.length,
    advanceSlot,
  ]);

  // Deduplicated visibility-gated impression tracking
  useEffect(() => {
    if (!currentAd || !isInView || !adSettings.sectionVisible) return;
    if (!isElementVisuallyActive(sectionRef.current)) return;

    const adId = currentAd.advertisementId;
    const key = `c${cycleNumber}:${adId}`;
    if (trackedImpressionsRef.current.has(key)) return;

    const dwellTimer = window.setTimeout(() => {
      if (!isElementVisuallyActive(sectionRef.current)) return;
      trackedImpressionsRef.current.add(key);
      fetch('/api/ads/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({
          type: 'impression',
          advertisementId: adId,
          cycleId: `c${cycleNumber}`,
        }),
        keepalive: true,
      }).catch(() => {
        // Non-blocking analytics
      });
    }, 800);

    return () => window.clearTimeout(dwellTimer);
  }, [currentAd, cycleNumber, isInView, adSettings.sectionVisible]);

  const handleTrackClick = (adId: string) => {
    fetch('/api/ads/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({
        type: 'click',
        advertisementId: adId,
        cycleId: `c${cycleNumber}`,
      }),
      keepalive: true,
    }).catch(() => {
      // Non-blocking analytics
    });
  };

  const handleImageError = (ad: PublicAdvertisementRecord) => {
    const adId = ad.advertisementId;
    setBrokenAdIds((prev) => {
      const next = new Set(prev);
      next.add(adId);
      return next;
    });
    if (!reportedBrokenRef.current.has(adId)) {
      reportedBrokenRef.current.add(adId);
      fetch('/api/ads/report-image-error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({
          advertisementId: adId,
          imageUrl: ad.imageDerivativeUrl || ad.imageDownloadUrl,
          businessName: ad.businessName,
        }),
        keepalive: true,
      }).catch(() => {
        // Non-blocking diagnostics
      });
    }
  };

  if (!adSettings.sectionVisible || !currentAd) {
    return null;
  }

  const destination = resolveAdDestination(currentAd);
  const displaySrc = currentAd.imageDerivativeUrl || currentAd.imageDownloadUrl;
  const uniqueActiveCount = eligibleAds.length;
  const currentUniquePos = Math.max(
    1,
    eligibleAds.findIndex((a) => a.advertisementId === currentAd.advertisementId) + 1
  );

  const bannerFrame = (
    <div
      className={`relative w-full ${
        compact ? 'aspect-[16/10] sm:aspect-[16/9]' : 'aspect-[16/9] lg:aspect-[16/9]'
      } bg-[#0A0A0B] overflow-hidden flex items-center justify-center`}
    >
      <img
        key={currentAd.advertisementId}
        src={displaySrc}
        alt={`${currentAd.businessName} — ${currentAd.advertisementTitle}`}
        loading="lazy"
        decoding="async"
        onLoad={() => setIsImageLoaded(true)}
        onError={() => handleImageError(currentAd)}
        className={`w-full h-full object-contain transition-opacity duration-500 ${
          isImageLoaded ? 'opacity-100' : 'opacity-80'
        }`}
      />
      <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-black/75 border border-white/15 text-[10px] font-semibold tracking-wider text-[#E88D14] uppercase">
        Sponsored
      </span>
      {currentAd.priority === 'exclusive' && (
        <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-[#E88D14] text-black text-[10px] font-bold uppercase tracking-wider">
          Featured Partner
        </span>
      )}
    </div>
  );

  return (
    <section
      ref={sectionRef}
      aria-label="OUR ADVERTISING PARTNERS"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      className={compact ? 'space-y-2.5' : 'max-w-7xl mx-auto px-4 sm:px-6 pb-8'}
    >
      <div className="bg-white border border-zinc-200 rounded-2xl overflow-hidden shadow-xs">
        {/* Clean Section Header */}
        <div
          className={`${
            compact ? 'px-4 py-3' : 'px-6 py-4'
          } border-b border-zinc-100 flex items-center justify-between gap-3 bg-zinc-50/70`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Megaphone className="w-4 h-4 text-[#D97706] shrink-0" />
            <h2
              className={`${
                compact ? 'text-xs sm:text-sm' : 'text-sm sm:text-base'
              } font-bold tracking-widest text-zinc-900 uppercase truncate`}
            >
              OUR ADVERTISING PARTNERS
            </h2>
          </div>

          {rotationQueue.length > 1 && (
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-[11px] font-mono tabular-nums text-zinc-500 mr-1">
                {currentUniquePos}/{uniqueActiveCount}
              </span>
              <button
                type="button"
                onClick={() => advanceSlot(-1)}
                aria-label="Previous advertising partner"
                className="w-7 h-7 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400 hover:text-zinc-900 flex items-center justify-center transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => advanceSlot(1)}
                aria-label="Next advertising partner"
                className="w-7 h-7 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400 hover:text-zinc-900 flex items-center justify-center transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {/* Single Banner Display Layout */}
        <div className={compact ? 'flex flex-col' : 'grid grid-cols-1 lg:grid-cols-12 items-stretch'}>
          <div className={compact ? 'w-full' : 'lg:col-span-7 bg-[#0A0A0B]'}>
            {destination ? (
              <a
                href={destination.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => handleTrackClick(currentAd.advertisementId)}
                className="block group focus:outline-none"
                aria-label={`${currentAd.businessName} — ${destination.label}`}
              >
                {bannerFrame}
              </a>
            ) : (
              bannerFrame
            )}
          </div>

          <div
            className={`${
              compact ? 'p-4 space-y-2.5' : 'lg:col-span-5 p-6 sm:p-8 flex flex-col justify-between gap-4'
            } bg-white`}
          >
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-block px-2 py-0.5 rounded bg-zinc-100 text-zinc-700 text-[11px] font-semibold">
                  {currentAd.category}
                </span>
                <span className="text-[11px] text-zinc-400 font-medium">
                  Partner Showcase
                </span>
              </div>

              <h3
                className={`${
                  compact ? 'text-base' : 'text-xl sm:text-2xl'
                } font-bold text-zinc-900 leading-snug`}
              >
                {currentAd.businessName}
              </h3>

              <p
                className={`${
                  compact ? 'text-xs' : 'text-sm'
                } font-semibold text-[#D97706]`}
              >
                {currentAd.advertisementTitle}
              </p>

              {currentAd.description && (
                <p
                  className={`${
                    compact ? 'text-xs line-clamp-2' : 'text-sm line-clamp-3'
                  } text-zinc-600 leading-relaxed`}
                >
                  {currentAd.description}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-zinc-100">
              {destination ? (
                <a
                  href={destination.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => handleTrackClick(currentAd.advertisementId)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#0A0A0B] text-white text-xs font-semibold rounded-lg hover:bg-[#E88D14] hover:text-black transition-colors"
                >
                  {destination.linkType === 'whatsapp' ? (
                    <MessageCircle className="w-3.5 h-3.5" />
                  ) : (
                    <ExternalLink className="w-3.5 h-3.5" />
                  )}
                  <span>{destination.label}</span>
                </a>
              ) : (
                <span className="text-[11px] text-zinc-400">
                  Local Business Partner
                </span>
              )}

              {rotationQueue.length > 1 && !adSettings.rotationPaused && (
                <span className="text-[11px] text-zinc-400">
                  Auto-rotating partner spotlight
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function AdvertisingPartnersSection(props: AdvertisingPartnersSectionProps) {
  return (
    <AdSectionBoundary>
      <AdvertisingPartnersInner {...props} />
    </AdSectionBoundary>
  );
}
