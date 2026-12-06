import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AdAnalyticsSummary } from './src/types/index.ts';

function resolveAnalyticsRoot(): string {
  const isServerless =
    process.env.NETLIFY === 'true' ||
    Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME) ||
    Boolean(process.env.LAMBDA_TASK_ROOT);
  if (isServerless) {
    return path.resolve(os.tmpdir(), 'zaikora-ads-data');
  }
  const localRoot = path.resolve(process.cwd(), '.data');
  try {
    fs.accessSync(process.cwd(), fs.constants.W_OK);
    return localRoot;
  } catch {
    return path.resolve(os.tmpdir(), 'zaikora-ads-data');
  }
}

const ANALYTICS_ROOT = resolveAnalyticsRoot();
const ANALYTICS_FILE = path.resolve(ANALYTICS_ROOT, 'ads-analytics.json');

interface AnalyticsStoreFile {
  ads: Record<string, AdAnalyticsSummary>;
}

const impressionDedupe = new Map<string, number>(); // key -> expiresAtMs
const clickDedupe = new Map<string, number>(); // key -> expiresAtMs
let storeCache: AnalyticsStoreFile | null = null;

function pruneExpiredKeys(map: Map<string, number>, now: number) {
  if (map.size < 2000) return;
  for (const [key, exp] of map.entries()) {
    if (exp <= now) {
      map.delete(key);
    }
  }
}

function loadStore(): AnalyticsStoreFile {
  if (storeCache) return storeCache;
  try {
    if (fs.existsSync(ANALYTICS_FILE)) {
      const raw = fs.readFileSync(ANALYTICS_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<AnalyticsStoreFile>;
      if (parsed && parsed.ads && typeof parsed.ads === 'object') {
        storeCache = { ads: { ...parsed.ads } };
        return storeCache;
      }
    }
  } catch {
    // Fallback to clean state if store file is unreadable
  }
  storeCache = { ads: {} };
  return storeCache;
}

function persistStore(store: AnalyticsStoreFile): void {
  storeCache = store;
  try {
    if (!fs.existsSync(ANALYTICS_ROOT)) {
      fs.mkdirSync(ANALYTICS_ROOT, { recursive: true });
    }
    fs.writeFileSync(ANALYTICS_FILE, JSON.stringify(store, null, 2), 'utf8');
  } catch {
    // Non-fatal in read-only serverless containers; in-memory state stays updated
  }
}

function ensureEntry(store: AnalyticsStoreFile, advertisementId: string): AdAnalyticsSummary {
  if (!store.ads[advertisementId]) {
    store.ads[advertisementId] = {
      advertisementId,
      impressionsCount: 0,
      clicksCount: 0,
      brokenImageCount: 0,
    };
  }
  return store.ads[advertisementId];
}

export function trackAdEvent(params: {
  type: 'impression' | 'click';
  advertisementId: string;
  sessionKey: string;
  cycleId?: string;
}): { counted: boolean; summary: AdAnalyticsSummary } {
  const { type, advertisementId, sessionKey, cycleId = 'default' } = params;
  const now = Date.now();
  const store = loadStore();
  const entry = ensureEntry(store, advertisementId);

  if (type === 'impression') {
    pruneExpiredKeys(impressionDedupe, now);
    const dedupeKey = `${sessionKey}:${advertisementId}:${cycleId}`;
    const existingExp = impressionDedupe.get(dedupeKey) || 0;
    if (existingExp > now) {
      return { counted: false, summary: entry };
    }
    impressionDedupe.set(dedupeKey, now + 10 * 60 * 1000); // 10 min dedupe per cycle
    entry.impressionsCount += 1;
    entry.lastImpressionAt = new Date(now).toISOString();
    persistStore(store);
    return { counted: true, summary: entry };
  }

  pruneExpiredKeys(clickDedupe, now);
  const clickKey = `${sessionKey}:${advertisementId}`;
  const clickExp = clickDedupe.get(clickKey) || 0;
  if (clickExp > now) {
    return { counted: false, summary: entry };
  }
  clickDedupe.set(clickKey, now + 3000); // 3s anti-double-tap dedupe
  entry.clicksCount += 1;
  entry.lastClickAt = new Date(now).toISOString();
  persistStore(store);
  return { counted: true, summary: entry };
}

export function recordAdBrokenImage(params: {
  advertisementId: string;
  imageUrl?: string;
}): AdAnalyticsSummary {
  const { advertisementId, imageUrl } = params;
  const now = new Date().toISOString();
  const store = loadStore();
  const entry = ensureEntry(store, advertisementId);
  entry.brokenImageCount += 1;
  entry.lastBrokenImageAt = now;
  if (imageUrl) {
    entry.lastBrokenImageUrl = imageUrl.slice(0, 300);
  }
  persistStore(store);
  return entry;
}

export function seedOrMergeAdAnalyticsSummary(
  advertisementId: string,
  baseImpressions: number,
  baseClicks: number
): AdAnalyticsSummary {
  const store = loadStore();
  const entry = ensureEntry(store, advertisementId);
  if (baseImpressions > entry.impressionsCount) {
    entry.impressionsCount = baseImpressions;
  }
  if (baseClicks > entry.clicksCount) {
    entry.clicksCount = baseClicks;
  }
  return entry;
}

export function getAllAdAnalyticsSummaries(): Record<string, AdAnalyticsSummary> {
  const store = loadStore();
  return { ...store.ads };
}

export function removeAdAnalyticsSummary(advertisementId: string): void {
  const store = loadStore();
  if (store.ads[advertisementId]) {
    delete store.ads[advertisementId];
    persistStore(store);
  }
}
