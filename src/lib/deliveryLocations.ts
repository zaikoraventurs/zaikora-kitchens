import type {
  CommunityType,
  DeliveryLocationCategory,
  DeliveryLocationRecord,
  DeliveryMode,
  DeliverySettingsRecord,
  FulfillmentType,
} from '../types';

export const OTHER_NEARBY_LOCATION_ID = 'other_nearby';
export const DEFAULT_DELIVERY_FEE_RUPEES = 10;

export const EXPANDED_DELIVERY_AREAS_SUMMARY =
  'Brigade Eldorado, Prestige Finsbury Park, Godrej Ananda & nearby residential areas in Bagalur, Bengaluru';

export const UPDATED_DELIVERY_POLICY_PARAGRAPHS = [
  'ZAIKORA KITCHENS provides food delivery services across Brigade Eldorado, Prestige Finsbury Park, Godrej Ananda, and nearby residential communities and surrounding serviceable areas.',
  "Delivery availability depends on the customer's location, operational conditions and residential society access regulations.",
  'Customers must provide accurate apartment names, tower numbers, flat numbers and contact details. Delivery charges, applicable packaging charges and available delivery options will be displayed before payment confirmation.',
  'Doorstep delivery or main-gate collection will depend on the delivery location, society access restrictions and applicable delivery settings.',
  'ZAIKORA KITCHENS reserves the right to expand, modify or temporarily restrict delivery areas based on kitchen capacity and operational feasibility.',
] as const;

export const DEFAULT_DELIVERY_SETTINGS: DeliverySettingsRecord = {
  id: 'config',
  otherNearbyEnabled: true,
  otherNearbyLabel: 'Other Nearby Location (Bagalur & Surrounding Areas)',
  otherNearbyDeliveryCharge: DEFAULT_DELIVERY_FEE_RUPEES,
  otherNearbyFreeDelivery: false,
  otherNearbyMinOrderAmount: 0,
  otherNearbyAllowDoorstep: false,
  otherNearbyAllowMainGate: true,
  otherNearbyEstimatedTime: '60 mins',
  otherNearbyInstructions:
    'Enter your apartment or residential area near Brigade Eldorado, Bagalur, Bengaluru. Delivery is subject to location availability and society access rules.',
  otherNearbySuspended: false,
  otherNearbySuspendedReason: '',
  selfCollectionEnabled: true,
  selfCollectionNotice:
    'Self-collection has ₹0 delivery fee. Exact pickup point details are shared once your order is ready.',
};

export const DEFAULT_DELIVERY_LOCATIONS: DeliveryLocationRecord[] = [
  {
    id: 'brigade_eldorado',
    name: 'Brigade Eldorado',
    subtitle: 'All towers · Bagalur, Bengaluru',
    category: 'apartment_community',
    zoneType: 'brigade_eldorado',
    towers: ['All towers'],
    allTowersSupported: true,
    enabled: true,
    temporarilySuspended: false,
    suspendedReason: '',
    deliveryCharge: DEFAULT_DELIVERY_FEE_RUPEES,
    freeDelivery: false,
    minOrderAmount: 0,
    allowDoorstep: true,
    allowMainGate: true,
    allowSelfCollection: true,
    estimatedDeliveryTime: '60 mins',
    deliveryInstructions:
      'Doorstep delivery and main-gate collection supported across all towers in Brigade Eldorado.',
    displayOrder: 1,
  },
  {
    id: 'prestige_finsbury_park',
    name: 'Prestige Finsbury Park',
    subtitle: 'All towers · Bagalur, Bengaluru',
    category: 'apartment_community',
    zoneType: 'outside_eldorado',
    towers: ['All towers'],
    allTowersSupported: true,
    enabled: true,
    temporarilySuspended: false,
    suspendedReason: '',
    deliveryCharge: DEFAULT_DELIVERY_FEE_RUPEES,
    freeDelivery: false,
    minOrderAmount: 0,
    allowDoorstep: true,
    allowMainGate: true,
    allowSelfCollection: true,
    estimatedDeliveryTime: '60 mins',
    deliveryInstructions:
      'Delivery across all towers of Prestige Finsbury Park. Doorstep or main-gate handoff applies based on society entry permission.',
    displayOrder: 2,
  },
  {
    id: 'godrej_ananda',
    name: 'Godrej Ananda',
    subtitle: 'All towers · Bagalur, Bengaluru',
    category: 'apartment_community',
    zoneType: 'outside_eldorado',
    towers: ['All towers'],
    allTowersSupported: true,
    enabled: true,
    temporarilySuspended: false,
    suspendedReason: '',
    deliveryCharge: DEFAULT_DELIVERY_FEE_RUPEES,
    freeDelivery: false,
    minOrderAmount: 0,
    allowDoorstep: true,
    allowMainGate: true,
    allowSelfCollection: true,
    estimatedDeliveryTime: '60 mins',
    deliveryInstructions:
      'Delivery across all towers of Godrej Ananda. Doorstep or main-gate handoff applies based on society entry permission.',
    displayOrder: 3,
  },
  {
    id: 'nearby_residential_communities',
    name: 'Nearby Residential Apartments & Gated Communities',
    subtitle: 'Surrounding residential areas near Brigade Eldorado, Bagalur, Bengaluru',
    category: 'gated_community',
    zoneType: 'outside_eldorado',
    towers: ['All towers & blocks'],
    allTowersSupported: true,
    enabled: true,
    temporarilySuspended: false,
    suspendedReason: '',
    deliveryCharge: DEFAULT_DELIVERY_FEE_RUPEES,
    freeDelivery: false,
    minOrderAmount: 0,
    allowDoorstep: false,
    allowMainGate: true,
    allowSelfCollection: true,
    estimatedDeliveryTime: '60 mins',
    deliveryInstructions:
      'Enter your exact apartment or gated community name, tower/block, and flat number. Main-gate handoff applies where society entry is restricted.',
    displayOrder: 4,
  },
];

export function sanitizeDeliveryLocationId(rawId: string): string {
  return rawId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
}

export function normalizeDeliveryLocation(
  raw: Partial<DeliveryLocationRecord> | Record<string, unknown>,
  fallbackOrder = 10
): DeliveryLocationRecord | null {
  const id = typeof raw.id === 'string' ? sanitizeDeliveryLocationId(raw.id) : '';
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 120) : '';
  if (!id || !name) return null;

  const category: DeliveryLocationCategory =
    raw.category === 'gated_community' || raw.category === 'surrounding_area'
      ? raw.category
      : 'apartment_community';
  const zoneType: CommunityType =
    raw.zoneType === 'brigade_eldorado' || id === 'brigade_eldorado'
      ? 'brigade_eldorado'
      : 'outside_eldorado';

  const rawTowers = Array.isArray(raw.towers)
    ? raw.towers
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim().slice(0, 60))
        .slice(0, 40)
    : ['All towers'];

  const chargeNum =
    typeof raw.deliveryCharge === 'number' && Number.isFinite(raw.deliveryCharge)
      ? Math.max(0, Math.min(5000, Math.round(raw.deliveryCharge)))
      : DEFAULT_DELIVERY_FEE_RUPEES;

  const minOrderNum =
    typeof raw.minOrderAmount === 'number' && Number.isFinite(raw.minOrderAmount)
      ? Math.max(0, Math.min(50000, Math.round(raw.minOrderAmount)))
      : 0;

  return {
    id,
    name,
    subtitle:
      typeof raw.subtitle === 'string' && raw.subtitle.trim()
        ? raw.subtitle.trim().slice(0, 160)
        : undefined,
    category,
    zoneType,
    towers: rawTowers.length > 0 ? rawTowers : ['All towers'],
    allTowersSupported: raw.allTowersSupported !== false,
    enabled: raw.enabled !== false,
    temporarilySuspended: raw.temporarilySuspended === true,
    suspendedReason:
      typeof raw.suspendedReason === 'string' && raw.suspendedReason.trim()
        ? raw.suspendedReason.trim().slice(0, 200)
        : undefined,
    deliveryCharge: chargeNum,
    freeDelivery: raw.freeDelivery === true,
    minOrderAmount: minOrderNum,
    allowDoorstep: raw.allowDoorstep !== false,
    allowMainGate: raw.allowMainGate !== false,
    allowSelfCollection: raw.allowSelfCollection !== false,
    estimatedDeliveryTime:
      typeof raw.estimatedDeliveryTime === 'string' && raw.estimatedDeliveryTime.trim()
        ? raw.estimatedDeliveryTime.trim().slice(0, 60)
        : '60 mins',
    deliveryInstructions:
      typeof raw.deliveryInstructions === 'string' && raw.deliveryInstructions.trim()
        ? raw.deliveryInstructions.trim().slice(0, 300)
        : undefined,
    displayOrder:
      typeof raw.displayOrder === 'number' && Number.isFinite(raw.displayOrder)
        ? Math.max(0, Math.round(raw.displayOrder))
        : fallbackOrder,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

export function normalizeDeliverySettings(
  raw?: Partial<DeliverySettingsRecord> | Record<string, unknown> | null
): DeliverySettingsRecord {
  if (!raw) return DEFAULT_DELIVERY_SETTINGS;
  const chargeNum =
    typeof raw.otherNearbyDeliveryCharge === 'number' && Number.isFinite(raw.otherNearbyDeliveryCharge)
      ? Math.max(0, Math.min(5000, Math.round(raw.otherNearbyDeliveryCharge)))
      : DEFAULT_DELIVERY_SETTINGS.otherNearbyDeliveryCharge;
  const minOrderNum =
    typeof raw.otherNearbyMinOrderAmount === 'number' && Number.isFinite(raw.otherNearbyMinOrderAmount)
      ? Math.max(0, Math.min(50000, Math.round(raw.otherNearbyMinOrderAmount)))
      : DEFAULT_DELIVERY_SETTINGS.otherNearbyMinOrderAmount;

  return {
    id: 'config',
    otherNearbyEnabled: raw.otherNearbyEnabled !== false,
    otherNearbyLabel:
      typeof raw.otherNearbyLabel === 'string' && raw.otherNearbyLabel.trim()
        ? raw.otherNearbyLabel.trim().slice(0, 120)
        : DEFAULT_DELIVERY_SETTINGS.otherNearbyLabel,
    otherNearbyDeliveryCharge: chargeNum,
    otherNearbyFreeDelivery: raw.otherNearbyFreeDelivery === true,
    otherNearbyMinOrderAmount: minOrderNum,
    otherNearbyAllowDoorstep: raw.otherNearbyAllowDoorstep === true,
    otherNearbyAllowMainGate: raw.otherNearbyAllowMainGate !== false,
    otherNearbyEstimatedTime:
      typeof raw.otherNearbyEstimatedTime === 'string' && raw.otherNearbyEstimatedTime.trim()
        ? raw.otherNearbyEstimatedTime.trim().slice(0, 60)
        : DEFAULT_DELIVERY_SETTINGS.otherNearbyEstimatedTime,
    otherNearbyInstructions:
      typeof raw.otherNearbyInstructions === 'string' && raw.otherNearbyInstructions.trim()
        ? raw.otherNearbyInstructions.trim().slice(0, 300)
        : DEFAULT_DELIVERY_SETTINGS.otherNearbyInstructions,
    otherNearbySuspended: raw.otherNearbySuspended === true,
    otherNearbySuspendedReason:
      typeof raw.otherNearbySuspendedReason === 'string' && raw.otherNearbySuspendedReason.trim()
        ? raw.otherNearbySuspendedReason.trim().slice(0, 200)
        : undefined,
    selfCollectionEnabled: raw.selfCollectionEnabled !== false,
    selfCollectionNotice:
      typeof raw.selfCollectionNotice === 'string' && raw.selfCollectionNotice.trim()
        ? raw.selfCollectionNotice.trim().slice(0, 240)
        : DEFAULT_DELIVERY_SETTINGS.selfCollectionNotice,
    updatedAt: raw.updatedAt,
  };
}

export function resolveEffectiveDeliveryLocations(
  firestoreLocations: DeliveryLocationRecord[]
): DeliveryLocationRecord[] {
  if (firestoreLocations.length === 0) {
    return DEFAULT_DELIVERY_LOCATIONS;
  }
  return [...firestoreLocations].sort((a, b) => a.displayOrder - b.displayOrder);
}

export interface DeliverySelectionEvaluation {
  eligible: boolean;
  reason?: string;
  locationId: string;
  locationName: string;
  zoneType: CommunityType;
  deliveryMode: DeliveryMode;
  deliveryCharge: number;
  isFreeDelivery: boolean;
  minOrderAmount: number;
  estimatedDeliveryTime: string;
  instructions: string;
  allowDoorstep: boolean;
  allowMainGate: boolean;
  allowSelfCollection: boolean;
  towers: string[];
  allTowersSupported: boolean;
}

export function isFeldsparTowerForBrigadeEldorado(
  locationId?: string,
  locationName?: string,
  blockOrTower?: string
): boolean {
  const locIdNorm = (locationId || '').trim().toLowerCase();
  const locNameNorm = (locationName || '').trim().toLowerCase();
  const isBrigade =
    locIdNorm === 'brigade_eldorado' || locNameNorm.includes('brigade eldorado');
  if (!isBrigade) return false;
  const towerNorm = (blockOrTower || '').trim().toLowerCase();
  return towerNorm.includes('feldspar');
}

export function evaluateDeliverySelection(params: {
  fulfillmentType: FulfillmentType;
  requestedLocationId?: string;
  legacyCommunity?: CommunityType;
  requestedMode?: DeliveryMode;
  effectiveSubtotal: number;
  locations: DeliveryLocationRecord[];
  deliverySettings: DeliverySettingsRecord;
  blockOrTower?: string;
  feldsparFreeDeliveryEnabled?: boolean;
}): DeliverySelectionEvaluation {
  const {
    fulfillmentType,
    requestedLocationId,
    legacyCommunity,
    requestedMode,
    effectiveSubtotal,
    locations,
    deliverySettings,
    blockOrTower,
    feldsparFreeDeliveryEnabled = true,
  } = params;

  const effectiveLocations = resolveEffectiveDeliveryLocations(locations);

  if (fulfillmentType === 'collection') {
    if (!deliverySettings.selfCollectionEnabled) {
      return {
        eligible: false,
        reason: 'Self-collection is currently unavailable. Please choose a serviceable delivery location.',
        locationId: 'collection_gate',
        locationName: 'Self-Collection',
        zoneType: 'brigade_eldorado',
        deliveryMode: 'collection',
        deliveryCharge: 0,
        isFreeDelivery: true,
        minOrderAmount: 0,
        estimatedDeliveryTime: 'Self-collection upon ready notification',
        instructions: deliverySettings.selfCollectionNotice,
        allowDoorstep: false,
        allowMainGate: false,
        allowSelfCollection: false,
        towers: [],
        allTowersSupported: false,
      };
    }

    return {
      eligible: true,
      locationId: 'collection_gate',
      locationName: 'Self-Collection Pickup',
      zoneType: 'brigade_eldorado',
      deliveryMode: 'collection',
      deliveryCharge: 0,
      isFreeDelivery: true,
      minOrderAmount: 0,
      estimatedDeliveryTime: 'Ready for pickup after preparation',
      instructions: deliverySettings.selfCollectionNotice,
      allowDoorstep: false,
      allowMainGate: false,
      allowSelfCollection: true,
      towers: [],
      allTowersSupported: false,
    };
  }

  // Delivery path
  const rawId = typeof requestedLocationId === 'string' ? sanitizeDeliveryLocationId(requestedLocationId) : '';
  const resolvedId =
    rawId ||
    (legacyCommunity === 'brigade_eldorado'
      ? 'brigade_eldorado'
      : legacyCommunity === 'outside_eldorado'
        ? OTHER_NEARBY_LOCATION_ID
        : effectiveLocations[0]?.id || 'brigade_eldorado');

  if (resolvedId === OTHER_NEARBY_LOCATION_ID) {
    const allowedDoorstep = deliverySettings.otherNearbyAllowDoorstep;
    const allowedMainGate = deliverySettings.otherNearbyAllowMainGate;
    const baseFee = deliverySettings.otherNearbyFreeDelivery
      ? 0
      : deliverySettings.otherNearbyDeliveryCharge;

    let resolvedMode: DeliveryMode =
      requestedMode === 'doorstep' || requestedMode === 'main_gate'
        ? requestedMode
        : allowedMainGate && !allowedDoorstep
          ? 'main_gate'
          : allowedDoorstep
            ? 'doorstep'
            : 'main_gate';

    if (!deliverySettings.otherNearbyEnabled) {
      return {
        eligible: false,
        reason:
          'Other nearby manual address delivery is currently disabled. Please select one of our active serviceable apartment communities.',
        locationId: OTHER_NEARBY_LOCATION_ID,
        locationName: deliverySettings.otherNearbyLabel,
        zoneType: 'outside_eldorado',
        deliveryMode: resolvedMode,
        deliveryCharge: baseFee,
        isFreeDelivery: baseFee === 0,
        minOrderAmount: deliverySettings.otherNearbyMinOrderAmount,
        estimatedDeliveryTime: deliverySettings.otherNearbyEstimatedTime,
        instructions: deliverySettings.otherNearbyInstructions,
        allowDoorstep: allowedDoorstep,
        allowMainGate: allowedMainGate,
        allowSelfCollection: deliverySettings.selfCollectionEnabled,
        towers: ['All towers'],
        allTowersSupported: true,
      };
    }

    if (deliverySettings.otherNearbySuspended) {
      return {
        eligible: false,
        reason:
          deliverySettings.otherNearbySuspendedReason ||
          'Delivery to other nearby locations is temporarily suspended due to operational conditions.',
        locationId: OTHER_NEARBY_LOCATION_ID,
        locationName: deliverySettings.otherNearbyLabel,
        zoneType: 'outside_eldorado',
        deliveryMode: resolvedMode,
        deliveryCharge: baseFee,
        isFreeDelivery: baseFee === 0,
        minOrderAmount: deliverySettings.otherNearbyMinOrderAmount,
        estimatedDeliveryTime: deliverySettings.otherNearbyEstimatedTime,
        instructions: deliverySettings.otherNearbyInstructions,
        allowDoorstep: allowedDoorstep,
        allowMainGate: allowedMainGate,
        allowSelfCollection: deliverySettings.selfCollectionEnabled,
        towers: ['All towers'],
        allTowersSupported: true,
      };
    }

    if (!allowedDoorstep && !allowedMainGate) {
      return {
        eligible: false,
        reason: 'Neither doorstep nor main-gate delivery is enabled for this area right now.',
        locationId: OTHER_NEARBY_LOCATION_ID,
        locationName: deliverySettings.otherNearbyLabel,
        zoneType: 'outside_eldorado',
        deliveryMode: resolvedMode,
        deliveryCharge: baseFee,
        isFreeDelivery: baseFee === 0,
        minOrderAmount: deliverySettings.otherNearbyMinOrderAmount,
        estimatedDeliveryTime: deliverySettings.otherNearbyEstimatedTime,
        instructions: deliverySettings.otherNearbyInstructions,
        allowDoorstep: false,
        allowMainGate: false,
        allowSelfCollection: deliverySettings.selfCollectionEnabled,
        towers: ['All towers'],
        allTowersSupported: true,
      };
    }

    if (requestedMode === 'doorstep' && !allowedDoorstep) {
      if (allowedMainGate) {
        resolvedMode = 'main_gate';
      }
      return {
        eligible: false,
        reason:
          'Doorstep delivery is not available for Other Nearby Locations. Main-gate delivery is available.',
        locationId: OTHER_NEARBY_LOCATION_ID,
        locationName: deliverySettings.otherNearbyLabel,
        zoneType: 'outside_eldorado',
        deliveryMode: 'main_gate',
        deliveryCharge: baseFee,
        isFreeDelivery: baseFee === 0,
        minOrderAmount: deliverySettings.otherNearbyMinOrderAmount,
        estimatedDeliveryTime: deliverySettings.otherNearbyEstimatedTime,
        instructions: deliverySettings.otherNearbyInstructions,
        allowDoorstep: allowedDoorstep,
        allowMainGate: allowedMainGate,
        allowSelfCollection: deliverySettings.selfCollectionEnabled,
        towers: ['All towers'],
        allTowersSupported: true,
      };
    }

    if (requestedMode === 'main_gate' && !allowedMainGate) {
      return {
        eligible: false,
        reason: 'Main-gate delivery is disabled for Other Nearby Locations.',
        locationId: OTHER_NEARBY_LOCATION_ID,
        locationName: deliverySettings.otherNearbyLabel,
        zoneType: 'outside_eldorado',
        deliveryMode: allowedDoorstep ? 'doorstep' : 'main_gate',
        deliveryCharge: baseFee,
        isFreeDelivery: baseFee === 0,
        minOrderAmount: deliverySettings.otherNearbyMinOrderAmount,
        estimatedDeliveryTime: deliverySettings.otherNearbyEstimatedTime,
        instructions: deliverySettings.otherNearbyInstructions,
        allowDoorstep: allowedDoorstep,
        allowMainGate: allowedMainGate,
        allowSelfCollection: deliverySettings.selfCollectionEnabled,
        towers: ['All towers'],
        allTowersSupported: true,
      };
    }

    if (
      deliverySettings.otherNearbyMinOrderAmount > 0 &&
      effectiveSubtotal < deliverySettings.otherNearbyMinOrderAmount
    ) {
      return {
        eligible: false,
        reason: `Minimum order value for delivery to nearby locations is ₹${deliverySettings.otherNearbyMinOrderAmount}. Add ₹${deliverySettings.otherNearbyMinOrderAmount - effectiveSubtotal} more to proceed.`,
        locationId: OTHER_NEARBY_LOCATION_ID,
        locationName: deliverySettings.otherNearbyLabel,
        zoneType: 'outside_eldorado',
        deliveryMode: resolvedMode,
        deliveryCharge: baseFee,
        isFreeDelivery: baseFee === 0,
        minOrderAmount: deliverySettings.otherNearbyMinOrderAmount,
        estimatedDeliveryTime: deliverySettings.otherNearbyEstimatedTime,
        instructions: deliverySettings.otherNearbyInstructions,
        allowDoorstep: allowedDoorstep,
        allowMainGate: allowedMainGate,
        allowSelfCollection: deliverySettings.selfCollectionEnabled,
        towers: ['All towers'],
        allTowersSupported: true,
      };
    }

    return {
      eligible: true,
      locationId: OTHER_NEARBY_LOCATION_ID,
      locationName: deliverySettings.otherNearbyLabel,
      zoneType: 'outside_eldorado',
      deliveryMode: resolvedMode,
      deliveryCharge: baseFee,
      isFreeDelivery: baseFee === 0,
      minOrderAmount: deliverySettings.otherNearbyMinOrderAmount,
      estimatedDeliveryTime: deliverySettings.otherNearbyEstimatedTime,
      instructions: deliverySettings.otherNearbyInstructions,
      allowDoorstep: allowedDoorstep,
      allowMainGate: allowedMainGate,
      allowSelfCollection: deliverySettings.selfCollectionEnabled,
      towers: ['All towers'],
      allTowersSupported: true,
    };
  }

  const matched = effectiveLocations.find((loc) => loc.id === resolvedId);
  if (!matched) {
    return {
      eligible: false,
      reason: `Delivery location "${requestedLocationId || resolvedId}" is not currently supported.`,
      locationId: resolvedId || 'unsupported',
      locationName: 'Unsupported Location',
      zoneType: 'outside_eldorado',
      deliveryMode: 'main_gate',
      deliveryCharge: DEFAULT_DELIVERY_FEE_RUPEES,
      isFreeDelivery: false,
      minOrderAmount: 0,
      estimatedDeliveryTime: 'Unavailable',
      instructions: '',
      allowDoorstep: false,
      allowMainGate: false,
      allowSelfCollection: deliverySettings.selfCollectionEnabled,
      towers: [],
      allTowersSupported: false,
    };
  }

  const feldsparFreeApplied =
    fulfillmentType === 'delivery' &&
    feldsparFreeDeliveryEnabled !== false &&
    isFeldsparTowerForBrigadeEldorado(matched.id, matched.name, blockOrTower);
  const fee = feldsparFreeApplied || matched.freeDelivery ? 0 : matched.deliveryCharge;
  const resolvedMode: DeliveryMode =
    requestedMode === 'doorstep' || requestedMode === 'main_gate'
      ? requestedMode
      : matched.allowDoorstep
        ? 'doorstep'
        : 'main_gate';

  if (!matched.enabled) {
    return {
      eligible: false,
      reason: `Delivery to ${matched.name} is currently disabled. Please choose another serviceable location or self-collection.`,
      locationId: matched.id,
      locationName: matched.name,
      zoneType: matched.zoneType,
      deliveryMode: resolvedMode,
      deliveryCharge: fee,
      isFreeDelivery: fee === 0,
      minOrderAmount: matched.minOrderAmount,
      estimatedDeliveryTime: matched.estimatedDeliveryTime,
      instructions: matched.deliveryInstructions || '',
      allowDoorstep: matched.allowDoorstep,
      allowMainGate: matched.allowMainGate,
      allowSelfCollection: matched.allowSelfCollection && deliverySettings.selfCollectionEnabled,
      towers: matched.towers,
      allTowersSupported: matched.allTowersSupported,
    };
  }

  if (matched.temporarilySuspended) {
    return {
      eligible: false,
      reason:
        matched.suspendedReason ||
        `Delivery to ${matched.name} is temporarily suspended due to operational conditions.`,
      locationId: matched.id,
      locationName: matched.name,
      zoneType: matched.zoneType,
      deliveryMode: resolvedMode,
      deliveryCharge: fee,
      isFreeDelivery: fee === 0,
      minOrderAmount: matched.minOrderAmount,
      estimatedDeliveryTime: matched.estimatedDeliveryTime,
      instructions: matched.deliveryInstructions || '',
      allowDoorstep: matched.allowDoorstep,
      allowMainGate: matched.allowMainGate,
      allowSelfCollection: matched.allowSelfCollection && deliverySettings.selfCollectionEnabled,
      towers: matched.towers,
      allTowersSupported: matched.allTowersSupported,
    };
  }

  if (!matched.allowDoorstep && !matched.allowMainGate) {
    return {
      eligible: false,
      reason: `No delivery handoff mode is enabled for ${matched.name}.`,
      locationId: matched.id,
      locationName: matched.name,
      zoneType: matched.zoneType,
      deliveryMode: resolvedMode,
      deliveryCharge: fee,
      isFreeDelivery: fee === 0,
      minOrderAmount: matched.minOrderAmount,
      estimatedDeliveryTime: matched.estimatedDeliveryTime,
      instructions: matched.deliveryInstructions || '',
      allowDoorstep: false,
      allowMainGate: false,
      allowSelfCollection: matched.allowSelfCollection && deliverySettings.selfCollectionEnabled,
      towers: matched.towers,
      allTowersSupported: matched.allTowersSupported,
    };
  }

  if (requestedMode === 'doorstep' && !matched.allowDoorstep) {
    return {
      eligible: false,
      reason: `Doorstep delivery is not enabled for ${matched.name}. Please choose Main Gate delivery.`,
      locationId: matched.id,
      locationName: matched.name,
      zoneType: matched.zoneType,
      deliveryMode: 'main_gate',
      deliveryCharge: fee,
      isFreeDelivery: fee === 0,
      minOrderAmount: matched.minOrderAmount,
      estimatedDeliveryTime: matched.estimatedDeliveryTime,
      instructions: matched.deliveryInstructions || '',
      allowDoorstep: matched.allowDoorstep,
      allowMainGate: matched.allowMainGate,
      allowSelfCollection: matched.allowSelfCollection && deliverySettings.selfCollectionEnabled,
      towers: matched.towers,
      allTowersSupported: matched.allTowersSupported,
    };
  }

  if (requestedMode === 'main_gate' && !matched.allowMainGate) {
    return {
      eligible: false,
      reason: `Main-gate delivery is not enabled for ${matched.name}. Please choose Doorstep delivery.`,
      locationId: matched.id,
      locationName: matched.name,
      zoneType: matched.zoneType,
      deliveryMode: 'doorstep',
      deliveryCharge: fee,
      isFreeDelivery: fee === 0,
      minOrderAmount: matched.minOrderAmount,
      estimatedDeliveryTime: matched.estimatedDeliveryTime,
      instructions: matched.deliveryInstructions || '',
      allowDoorstep: matched.allowDoorstep,
      allowMainGate: matched.allowMainGate,
      allowSelfCollection: matched.allowSelfCollection && deliverySettings.selfCollectionEnabled,
      towers: matched.towers,
      allTowersSupported: matched.allTowersSupported,
    };
  }

  if (matched.minOrderAmount > 0 && effectiveSubtotal < matched.minOrderAmount) {
    return {
      eligible: false,
      reason: `Minimum order value for delivery to ${matched.name} is ₹${matched.minOrderAmount}. Add ₹${matched.minOrderAmount - effectiveSubtotal} more to proceed.`,
      locationId: matched.id,
      locationName: matched.name,
      zoneType: matched.zoneType,
      deliveryMode: resolvedMode,
      deliveryCharge: fee,
      isFreeDelivery: fee === 0,
      minOrderAmount: matched.minOrderAmount,
      estimatedDeliveryTime: matched.estimatedDeliveryTime,
      instructions: matched.deliveryInstructions || '',
      allowDoorstep: matched.allowDoorstep,
      allowMainGate: matched.allowMainGate,
      allowSelfCollection: matched.allowSelfCollection && deliverySettings.selfCollectionEnabled,
      towers: matched.towers,
      allTowersSupported: matched.allTowersSupported,
    };
  }

  return {
    eligible: true,
    locationId: matched.id,
    locationName: matched.name,
    zoneType: matched.zoneType,
    deliveryMode: resolvedMode,
    deliveryCharge: fee,
    isFreeDelivery: fee === 0,
    minOrderAmount: matched.minOrderAmount,
    estimatedDeliveryTime: matched.estimatedDeliveryTime,
    instructions: matched.deliveryInstructions || '',
    allowDoorstep: matched.allowDoorstep,
    allowMainGate: matched.allowMainGate,
    allowSelfCollection: matched.allowSelfCollection && deliverySettings.selfCollectionEnabled,
    towers: matched.towers,
    allTowersSupported: matched.allTowersSupported,
  };
}

export function formatDeliveryModeLabel(mode?: DeliveryMode | null): string {
  if (mode === 'doorstep') return 'Doorstep Delivery';
  if (mode === 'main_gate') return 'Main Gate Delivery';
  if (mode === 'collection') return 'Self-Collection';
  return 'Delivery';
}

export function buildDeliveryAddressSummary(parts: {
  label?: string;
  locationName?: string;
  apartmentName?: string;
  blockOrTower?: string;
  floorNumber?: string;
  flatNumber?: string;
  landmark?: string;
  completeAddress?: string;
  deliveryInstructions?: string;
  deliveryMode?: DeliveryMode;
}): string {
  const tokens: string[] = [];
  if (parts.label?.trim()) tokens.push(parts.label.trim());
  if (parts.apartmentName?.trim()) {
    tokens.push(parts.apartmentName.trim());
  } else if (parts.locationName?.trim()) {
    tokens.push(parts.locationName.trim());
  }
  if (parts.blockOrTower?.trim()) tokens.push(parts.blockOrTower.trim());
  if (parts.floorNumber?.trim()) tokens.push(`Floor ${parts.floorNumber.trim()}`);
  if (parts.flatNumber?.trim()) tokens.push(`Flat ${parts.flatNumber.trim()}`);
  if (parts.landmark?.trim()) tokens.push(`Near ${parts.landmark.trim()}`);
  if (parts.completeAddress?.trim() && tokens.join(', ').length < 220) {
    tokens.push(parts.completeAddress.trim());
  }
  if (parts.deliveryInstructions?.trim() && tokens.join(', ').length < 280) {
    tokens.push(`Note: ${parts.deliveryInstructions.trim()}`);
  }
  const modeSuffix = parts.deliveryMode ? `(${formatDeliveryModeLabel(parts.deliveryMode)})` : '';
  if (modeSuffix) tokens.push(modeSuffix);

  return tokens.filter(Boolean).join(', ').slice(0, 350);
}
