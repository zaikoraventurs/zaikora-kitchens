import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  MapPin,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  DEFAULT_DELIVERY_LOCATIONS,
  DEFAULT_DELIVERY_SETTINGS,
  sanitizeDeliveryLocationId,
} from '../../lib/deliveryLocations';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { stripUndefinedFields } from '../../lib/inventory';
import { formatRupees } from '../../lib/pricing';
import type {
  CommunityType,
  DeliveryLocationCategory,
  DeliveryLocationRecord,
  DeliverySettingsRecord,
} from '../../types';

interface DeliveryManagementTabProps {
  deliveryLocations: DeliveryLocationRecord[];
  rawFirestoreDeliveryLocations: DeliveryLocationRecord[];
  deliveryLocationsSeeded: boolean;
  deliverySettings: DeliverySettingsRecord;
  onNotice: (msg: string) => void;
  onAudit: (action: string, target: string, details: string) => Promise<void>;
}

interface LocationFormState {
  id: string;
  name: string;
  subtitle: string;
  category: DeliveryLocationCategory;
  zoneType: CommunityType;
  allTowersSupported: boolean;
  towersText: string;
  enabled: boolean;
  temporarilySuspended: boolean;
  suspendedReason: string;
  deliveryCharge: number;
  freeDelivery: boolean;
  minOrderAmount: number;
  allowDoorstep: boolean;
  allowMainGate: boolean;
  allowSelfCollection: boolean;
  estimatedDeliveryTime: string;
  deliveryInstructions: string;
  displayOrder: number;
}

function emptyLocationForm(nextOrder = 10): LocationFormState {
  return {
    id: '',
    name: '',
    subtitle: 'All towers · Bagalur, Bengaluru',
    category: 'apartment_community',
    zoneType: 'outside_eldorado',
    allTowersSupported: true,
    towersText: 'All towers',
    enabled: true,
    temporarilySuspended: false,
    suspendedReason: '',
    deliveryCharge: 10,
    freeDelivery: false,
    minOrderAmount: 0,
    allowDoorstep: true,
    allowMainGate: true,
    allowSelfCollection: true,
    estimatedDeliveryTime: '35–45 mins',
    deliveryInstructions: '',
    displayOrder: nextOrder,
  };
}

function locationToForm(loc: DeliveryLocationRecord): LocationFormState {
  return {
    id: loc.id,
    name: loc.name,
    subtitle: loc.subtitle || '',
    category: loc.category,
    zoneType: loc.zoneType,
    allTowersSupported: loc.allTowersSupported,
    towersText: loc.towers.join(', '),
    enabled: loc.enabled,
    temporarilySuspended: loc.temporarilySuspended,
    suspendedReason: loc.suspendedReason || '',
    deliveryCharge: loc.deliveryCharge,
    freeDelivery: loc.freeDelivery,
    minOrderAmount: loc.minOrderAmount,
    allowDoorstep: loc.allowDoorstep,
    allowMainGate: loc.allowMainGate,
    allowSelfCollection: loc.allowSelfCollection,
    estimatedDeliveryTime: loc.estimatedDeliveryTime,
    deliveryInstructions: loc.deliveryInstructions || '',
    displayOrder: loc.displayOrder,
  };
}

function parseTowersList(text: string, allTowersSupported: boolean): string[] {
  const tokens = text
    .split(/[,\n]+/)
    .map((s) => s.trim().slice(0, 60))
    .filter(Boolean)
    .slice(0, 40);
  if (tokens.length > 0) return tokens;
  return allTowersSupported ? ['All towers'] : [];
}

function buildLocationFirestorePayload(
  loc: DeliveryLocationRecord,
  isNew: boolean
): Record<string, unknown> {
  return stripUndefinedFields({
    id: loc.id.slice(0, 128),
    name: loc.name.trim().slice(0, 120),
    ...(loc.subtitle?.trim() ? { subtitle: loc.subtitle.trim().slice(0, 160) } : {}),
    category: loc.category,
    zoneType: loc.zoneType,
    towers: (loc.towers || []).slice(0, 40),
    allTowersSupported: Boolean(loc.allTowersSupported),
    enabled: Boolean(loc.enabled),
    temporarilySuspended: Boolean(loc.temporarilySuspended),
    ...(loc.temporarilySuspended && loc.suspendedReason?.trim()
      ? { suspendedReason: loc.suspendedReason.trim().slice(0, 200) }
      : {}),
    deliveryCharge: Math.max(0, Math.min(5000, Math.round(Number(loc.deliveryCharge) || 0))),
    freeDelivery: Boolean(loc.freeDelivery),
    minOrderAmount: Math.max(0, Math.min(50000, Math.round(Number(loc.minOrderAmount) || 0))),
    allowDoorstep: Boolean(loc.allowDoorstep),
    allowMainGate: Boolean(loc.allowMainGate),
    allowSelfCollection: Boolean(loc.allowSelfCollection),
    estimatedDeliveryTime:
      (loc.estimatedDeliveryTime || '30–45 mins').trim().slice(0, 60) || '30–45 mins',
    ...(loc.deliveryInstructions?.trim()
      ? { deliveryInstructions: loc.deliveryInstructions.trim().slice(0, 300) }
      : {}),
    displayOrder: Math.max(0, Math.min(1000, Math.round(Number(loc.displayOrder) || 0))),
    ...(isNew
      ? { createdAt: serverTimestamp() }
      : loc.createdAt
        ? { createdAt: loc.createdAt }
        : {}),
    updatedAt: serverTimestamp(),
  });
}

export function DeliveryManagementTab({
  deliveryLocations,
  rawFirestoreDeliveryLocations,
  deliveryLocationsSeeded,
  deliverySettings,
  onNotice,
  onAudit,
}: DeliveryManagementTabProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  // Add new location state
  const [showAddForm, setShowAddForm] = useState(false);
  const [addForm, setAddForm] = useState<LocationFormState>(() =>
    emptyLocationForm(deliveryLocations.length + 1)
  );

  // Edit existing location state
  const [editingLocationId, setEditingLocationId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<LocationFormState>(() => emptyLocationForm(1));

  // Suspend reason prompt inline state
  const [suspendTarget, setSuspendTarget] = useState<DeliveryLocationRecord | null>(null);
  const [suspendReasonInput, setSuspendReasonInput] = useState('');

  // Delete confirmation inline state
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  // Global Other Nearby + Self-Collection settings form
  const [settingsForm, setSettingsForm] = useState<DeliverySettingsRecord>(deliverySettings);
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    setSettingsForm(deliverySettings);
  }, [deliverySettings]);

  const ensureDefaultLocationsSeededBeforeMutation = async (skipId?: string) => {
    if (deliveryLocationsSeeded) return;
    const snap = await getDocs(collection(db, 'delivery_locations'));
    if (!snap.empty) return;
    const batch = writeBatch(db);
    for (const defLoc of DEFAULT_DELIVERY_LOCATIONS) {
      if (skipId && defLoc.id === skipId) continue;
      batch.set(
        doc(db, 'delivery_locations', defLoc.id),
        buildLocationFirestorePayload(defLoc, true)
      );
    }
    await batch.commit();
  };

  const handleSeedDefaultLocations = async () => {
    setErrorMsg('');
    setBusyId('__seed__');
    try {
      const batch = writeBatch(db);
      for (const defLoc of DEFAULT_DELIVERY_LOCATIONS) {
        const existing = rawFirestoreDeliveryLocations.find((l) => l.id === defLoc.id);
        batch.set(
          doc(db, 'delivery_locations', defLoc.id),
          buildLocationFirestorePayload(
            existing ? { ...defLoc, createdAt: existing.createdAt } : defLoc,
            !existing
          )
        );
      }
      await batch.commit();
      await onAudit(
        'DELIVERY_LOCATIONS_SEEDED',
        'delivery_locations',
        `Initialized/restored ${DEFAULT_DELIVERY_LOCATIONS.length} default delivery locations`
      );
      onNotice('Default delivery locations initialized and synced to live database.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to initialize default locations.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const cleanedName = addForm.name.trim();
    if (!cleanedName) {
      setErrorMsg('Please enter a location or residential community name.');
      return;
    }
    const generatedId = sanitizeDeliveryLocationId(addForm.id || cleanedName);
    if (!generatedId || generatedId === 'other_nearby') {
      setErrorMsg('Invalid location ID generated. Choose a distinct community or area name.');
      return;
    }
    if (deliveryLocations.some((l) => l.id === generatedId)) {
      setErrorMsg(`A delivery location with ID "${generatedId}" already exists.`);
      return;
    }

    setBusyId('__add__');
    try {
      await ensureDefaultLocationsSeededBeforeMutation();
      const newRecord: DeliveryLocationRecord = {
        id: generatedId,
        name: cleanedName,
        subtitle: addForm.subtitle.trim() || undefined,
        category: addForm.category,
        zoneType: addForm.zoneType,
        towers: parseTowersList(addForm.towersText, addForm.allTowersSupported),
        allTowersSupported: addForm.allTowersSupported,
        enabled: addForm.enabled,
        temporarilySuspended: addForm.temporarilySuspended,
        suspendedReason: addForm.suspendedReason.trim() || undefined,
        deliveryCharge: Math.max(0, Math.min(5000, Math.round(Number(addForm.deliveryCharge) || 0))),
        freeDelivery: addForm.freeDelivery,
        minOrderAmount: Math.max(0, Math.min(50000, Math.round(Number(addForm.minOrderAmount) || 0))),
        allowDoorstep: addForm.allowDoorstep,
        allowMainGate: addForm.allowMainGate,
        allowSelfCollection: addForm.allowSelfCollection,
        estimatedDeliveryTime: addForm.estimatedDeliveryTime.trim() || '35–45 mins',
        deliveryInstructions: addForm.deliveryInstructions.trim() || undefined,
        displayOrder: Math.max(0, Math.min(1000, Math.round(Number(addForm.displayOrder) || 10))),
      };
      await setDoc(
        doc(db, 'delivery_locations', generatedId),
        buildLocationFirestorePayload(newRecord, true)
      );
      await onAudit(
        'DELIVERY_LOCATION_CREATED',
        `delivery_locations/${generatedId}`,
        `Added ${newRecord.name} (fee ₹${newRecord.deliveryCharge}, min ₹${newRecord.minOrderAmount})`
      );
      onNotice(`Added "${newRecord.name}" to live serviceable delivery areas.`);
      setAddForm(emptyLocationForm(deliveryLocations.length + 2));
      setShowAddForm(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create delivery location.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveEditLocation = async (e: React.FormEvent, original: DeliveryLocationRecord) => {
    e.preventDefault();
    setErrorMsg('');
    const cleanedName = editForm.name.trim();
    if (!cleanedName) {
      setErrorMsg('Location name cannot be empty.');
      return;
    }

    setBusyId(original.id);
    try {
      await ensureDefaultLocationsSeededBeforeMutation(original.id);
      const existsInDb = rawFirestoreDeliveryLocations.some((l) => l.id === original.id);
      const updatedRecord: DeliveryLocationRecord = {
        ...original,
        name: cleanedName,
        subtitle: editForm.subtitle.trim() || undefined,
        category: editForm.category,
        zoneType: editForm.zoneType,
        towers: parseTowersList(editForm.towersText, editForm.allTowersSupported),
        allTowersSupported: editForm.allTowersSupported,
        enabled: editForm.enabled,
        temporarilySuspended: editForm.temporarilySuspended,
        suspendedReason: editForm.suspendedReason.trim() || undefined,
        deliveryCharge: Math.max(0, Math.min(5000, Math.round(Number(editForm.deliveryCharge) || 0))),
        freeDelivery: editForm.freeDelivery,
        minOrderAmount: Math.max(0, Math.min(50000, Math.round(Number(editForm.minOrderAmount) || 0))),
        allowDoorstep: editForm.allowDoorstep,
        allowMainGate: editForm.allowMainGate,
        allowSelfCollection: editForm.allowSelfCollection,
        estimatedDeliveryTime: editForm.estimatedDeliveryTime.trim() || '35–45 mins',
        deliveryInstructions: editForm.deliveryInstructions.trim() || undefined,
        displayOrder: Math.max(0, Math.min(1000, Math.round(Number(editForm.displayOrder) || 1))),
      };
      await setDoc(
        doc(db, 'delivery_locations', original.id),
        buildLocationFirestorePayload(updatedRecord, !existsInDb)
      );
      await onAudit(
        'DELIVERY_LOCATION_UPDATED',
        `delivery_locations/${original.id}`,
        `Updated ${updatedRecord.name}: enabled=${updatedRecord.enabled}, fee=₹${updatedRecord.deliveryCharge}, free=${updatedRecord.freeDelivery}, minOrder=₹${updatedRecord.minOrderAmount}`
      );
      onNotice(`Updated delivery configuration for "${updatedRecord.name}".`);
      setEditingLocationId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update delivery location.');
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickPatchLocation = async (
    original: DeliveryLocationRecord,
    patch: Partial<DeliveryLocationRecord>,
    auditLabel: string
  ) => {
    setErrorMsg('');
    setBusyId(original.id);
    try {
      await ensureDefaultLocationsSeededBeforeMutation(original.id);
      const existsInDb = rawFirestoreDeliveryLocations.some((l) => l.id === original.id);
      const merged: DeliveryLocationRecord = { ...original, ...patch };
      await setDoc(
        doc(db, 'delivery_locations', original.id),
        buildLocationFirestorePayload(merged, !existsInDb)
      );
      await onAudit('DELIVERY_LOCATION_TOGGLED', `delivery_locations/${original.id}`, auditLabel);
      onNotice(auditLabel);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update delivery location status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteLocation = async (loc: DeliveryLocationRecord) => {
    setErrorMsg('');
    setBusyId(loc.id);
    try {
      await ensureDefaultLocationsSeededBeforeMutation(loc.id);
      await deleteDoc(doc(db, 'delivery_locations', loc.id));
      await onAudit(
        'DELIVERY_LOCATION_DELETED',
        `delivery_locations/${loc.id}`,
        `Deleted delivery location "${loc.name}"`
      );
      onNotice(`Removed "${loc.name}" from delivery locations.`);
      setDeleteConfirmId(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `delivery_locations/${loc.id}`);
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete location.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveGlobalDeliverySettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSavingSettings(true);
    try {
      const payload = stripUndefinedFields({
        id: 'config',
        otherNearbyEnabled: Boolean(settingsForm.otherNearbyEnabled),
        otherNearbyLabel:
          settingsForm.otherNearbyLabel.trim().slice(0, 120) ||
          DEFAULT_DELIVERY_SETTINGS.otherNearbyLabel,
        otherNearbyDeliveryCharge: Math.max(
          0,
          Math.min(5000, Math.round(Number(settingsForm.otherNearbyDeliveryCharge) || 0))
        ),
        otherNearbyFreeDelivery: Boolean(settingsForm.otherNearbyFreeDelivery),
        otherNearbyMinOrderAmount: Math.max(
          0,
          Math.min(50000, Math.round(Number(settingsForm.otherNearbyMinOrderAmount) || 0))
        ),
        otherNearbyAllowDoorstep: Boolean(settingsForm.otherNearbyAllowDoorstep),
        otherNearbyAllowMainGate: Boolean(settingsForm.otherNearbyAllowMainGate),
        otherNearbyEstimatedTime:
          settingsForm.otherNearbyEstimatedTime.trim().slice(0, 60) || '40–55 mins',
        otherNearbyInstructions:
          settingsForm.otherNearbyInstructions.trim().slice(0, 300) || '',
        otherNearbySuspended: Boolean(settingsForm.otherNearbySuspended),
        ...(settingsForm.otherNearbySuspended && settingsForm.otherNearbySuspendedReason?.trim()
          ? {
              otherNearbySuspendedReason: settingsForm.otherNearbySuspendedReason
                .trim()
                .slice(0, 200),
            }
          : {}),
        selfCollectionEnabled: Boolean(settingsForm.selfCollectionEnabled),
        selfCollectionNotice:
          settingsForm.selfCollectionNotice.trim().slice(0, 240) ||
          DEFAULT_DELIVERY_SETTINGS.selfCollectionNotice,
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'delivery_settings', 'config'), payload);
      await onAudit(
        'DELIVERY_SETTINGS_UPDATED',
        'delivery_settings/config',
        `Updated Other Nearby (enabled=${payload.otherNearbyEnabled}, fee=₹${payload.otherNearbyDeliveryCharge}, min=₹${payload.otherNearbyMinOrderAmount}) & Self-Collection (${payload.selfCollectionEnabled})`
      );
      onNotice('Global delivery & self-collection settings saved.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save global delivery settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const activeCount = deliveryLocations.filter(
    (l) => l.enabled && !l.temporarilySuspended
  ).length;
  const suspendedCount = deliveryLocations.filter((l) => l.temporarilySuspended).length;

  return (
    <div className="space-y-6">
      {/* Header & Summary */}
      <div className="bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Truck className="w-5 h-5 text-[#D97706]" />
              <h2 className="text-xl font-bold text-zinc-900">
                Delivery Area &amp; Location Management
              </h2>
            </div>
            <p className="text-xs text-zinc-600 mt-1">
              Add unlimited residential apartments, gated communities, or surrounding areas; control delivery fees, minimum order values, doorstep vs main-gate rules, and temporary suspensions in real time.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={busyId === '__seed__'}
              onClick={handleSeedDefaultLocations}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-zinc-100 border border-zinc-300 text-zinc-800 text-xs font-semibold rounded-lg hover:bg-zinc-200 disabled:opacity-60"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>
                {busyId === '__seed__'
                  ? 'Syncing...'
                  : deliveryLocationsSeeded
                    ? 'Restore Defaults'
                    : 'Initialize Defaults in DB'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setAddForm(emptyLocationForm(deliveryLocations.length + 1));
                setShowAddForm((p) => !p);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#E88D14] text-black text-xs font-bold rounded-lg hover:bg-[#f39c25]"
            >
              <Plus className="w-4 h-4" />
              <span>{showAddForm ? 'Close Add Form' : 'Add Delivery Location'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
          <div className="p-3 bg-zinc-50 border border-zinc-200 rounded-lg">
            <p className="text-[11px] text-zinc-500">Configured Locations</p>
            <p className="text-xl font-bold font-mono text-zinc-900 mt-0.5">
              {deliveryLocations.length}
            </p>
          </div>
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg">
            <p className="text-[11px] text-emerald-700">Active &amp; Accepting</p>
            <p className="text-xl font-bold font-mono text-emerald-900 mt-0.5">{activeCount}</p>
          </div>
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg">
            <p className="text-[11px] text-amber-800">Temporarily Suspended</p>
            <p className="text-xl font-bold font-mono text-amber-950 mt-0.5">{suspendedCount}</p>
          </div>
          <div className="p-3 bg-zinc-50 border border-zinc-200 rounded-lg">
            <p className="text-[11px] text-zinc-500">Other Nearby Fallback</p>
            <p className="text-sm font-bold text-zinc-900 mt-1">
              {deliverySettings.otherNearbyEnabled
                ? deliverySettings.otherNearbySuspended
                  ? 'Suspended'
                  : 'Enabled'
                : 'Disabled'}
            </p>
          </div>
        </div>

        {!deliveryLocationsSeeded && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              Currently using built-in expanded delivery defaults (Brigade Eldorado, Prestige Finsbury Park, Godrej Ananda, and Nearby Communities). Any toggle, edit, or new location you save will automatically write them to Firestore.
            </span>
          </div>
        )}

        {errorMsg && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {/* Add New Location Form */}
      {showAddForm && (
        <form
          onSubmit={handleCreateLocation}
          className="bg-white border-2 border-[#E88D14] rounded-xl p-6 space-y-4 shadow-sm"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-zinc-900">Add New Delivery Location</h3>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="text-zinc-500 hover:text-zinc-900"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-zinc-700 mb-1">
                Location / Residential Community Name *
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={addForm.name}
                onChange={(e) => setAddForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="e.g., Provident Ecopolitan / Bhartiya City / Bagalur Cross"
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1">
                Category
              </label>
              <select
                value={addForm.category}
                onChange={(e) =>
                  setAddForm((f) => ({
                    ...f,
                    category: e.target.value as DeliveryLocationCategory,
                  }))
                }
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
              >
                <option value="apartment_community">Apartment Community</option>
                <option value="gated_community">Gated Community</option>
                <option value="surrounding_area">Surrounding Area</option>
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-zinc-700 mb-1">
                Subtitle / Coverage Label
              </label>
              <input
                type="text"
                maxLength={160}
                value={addForm.subtitle}
                onChange={(e) => setAddForm((f) => ({ ...f, subtitle: e.target.value }))}
                placeholder="e.g., All towers · Bagalur, Bengaluru"
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1">
                Estimated Delivery Time
              </label>
              <input
                type="text"
                maxLength={60}
                value={addForm.estimatedDeliveryTime}
                onChange={(e) =>
                  setAddForm((f) => ({ ...f, estimatedDeliveryTime: e.target.value }))
                }
                placeholder="35–45 mins"
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1">
                Delivery Charge (₹)
              </label>
              <input
                type="number"
                min={0}
                max={5000}
                value={addForm.deliveryCharge}
                onChange={(e) =>
                  setAddForm((f) => ({ ...f, deliveryCharge: Number(e.target.value) || 0 }))
                }
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1">
                Minimum Order Value (₹, 0 = None)
              </label>
              <input
                type="number"
                min={0}
                max={50000}
                value={addForm.minOrderAmount}
                onChange={(e) =>
                  setAddForm((f) => ({ ...f, minOrderAmount: Number(e.target.value) || 0 }))
                }
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1">
                Display Order
              </label>
              <input
                type="number"
                min={0}
                max={1000}
                value={addForm.displayOrder}
                onChange={(e) =>
                  setAddForm((f) => ({ ...f, displayOrder: Number(e.target.value) || 0 }))
                }
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs font-mono"
              />
            </div>
            <div className="md:col-span-3">
              <label className="block text-xs font-semibold text-zinc-700 mb-1">
                Supported Towers / Blocks (comma-separated, e.g., All towers or Tower A, Tower B)
              </label>
              <input
                type="text"
                value={addForm.towersText}
                onChange={(e) => setAddForm((f) => ({ ...f, towersText: e.target.value }))}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
              />
            </div>
            <div className="md:col-span-3">
              <label className="block text-xs font-semibold text-zinc-700 mb-1">
                Customer Delivery Instructions (Shown at Checkout)
              </label>
              <input
                type="text"
                maxLength={300}
                value={addForm.deliveryInstructions}
                onChange={(e) =>
                  setAddForm((f) => ({ ...f, deliveryInstructions: e.target.value }))
                }
                placeholder="Doorstep or main-gate rules, MyGate/NoBrokerHood notice, etc."
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-4 pt-1 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={addForm.allTowersSupported}
                onChange={(e) =>
                  setAddForm((f) => ({ ...f, allTowersSupported: e.target.checked }))
                }
              />
              <span>All Towers Supported</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={addForm.freeDelivery}
                onChange={(e) => setAddForm((f) => ({ ...f, freeDelivery: e.target.checked }))}
              />
              <span>Free Delivery (₹0)</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={addForm.allowDoorstep}
                onChange={(e) => setAddForm((f) => ({ ...f, allowDoorstep: e.target.checked }))}
              />
              <span>Allow Doorstep Delivery</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={addForm.allowMainGate}
                onChange={(e) => setAddForm((f) => ({ ...f, allowMainGate: e.target.checked }))}
              />
              <span>Allow Main Gate Delivery</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={addForm.allowSelfCollection}
                onChange={(e) =>
                  setAddForm((f) => ({ ...f, allowSelfCollection: e.target.checked }))
                }
              />
              <span>Allow Self-Collection</span>
            </label>
          </div>

          <div className="flex items-center gap-3 pt-2">
            <button
              type="submit"
              disabled={busyId === '__add__'}
              className="px-5 py-2.5 bg-[#0A0A0B] text-white text-xs font-bold rounded-lg hover:bg-[#E88D14] hover:text-black disabled:opacity-60"
            >
              {busyId === '__add__' ? 'Saving Location...' : 'Save Delivery Location'}
            </button>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-4 py-2.5 text-xs text-zinc-600"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Existing Locations List */}
      <div className="space-y-4">
        {deliveryLocations.map((loc) => {
          const isEditing = editingLocationId === loc.id;
          const isBusy = busyId === loc.id;

          return (
            <div
              key={loc.id}
              className={`bg-white border rounded-xl p-5 space-y-3 ${
                !loc.enabled
                  ? 'border-zinc-300 bg-zinc-50/70'
                  : loc.temporarilySuspended
                    ? 'border-amber-300 bg-amber-50/20'
                    : 'border-zinc-200'
              }`}
            >
              {isEditing ? (
                <form
                  onSubmit={(e) => handleSaveEditLocation(e, loc)}
                  className="space-y-4"
                >
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-bold text-zinc-900">
                      Editing: {loc.name} <span className="text-xs font-mono text-zinc-400">({loc.id})</span>
                    </p>
                    <button
                      type="button"
                      onClick={() => setEditingLocationId(null)}
                      className="text-xs text-zinc-500 hover:text-zinc-900"
                    >
                      Cancel
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div className="md:col-span-2">
                      <label className="block text-xs font-semibold text-zinc-700 mb-1">
                        Location Name *
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={120}
                        value={editForm.name}
                        onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                        className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-zinc-700 mb-1">
                        Category
                      </label>
                      <select
                        value={editForm.category}
                        onChange={(e) =>
                          setEditForm((f) => ({
                            ...f,
                            category: e.target.value as DeliveryLocationCategory,
                          }))
                        }
                        className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                      >
                        <option value="apartment_community">Apartment Community</option>
                        <option value="gated_community">Gated Community</option>
                        <option value="surrounding_area">Surrounding Area</option>
                      </select>
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-xs font-semibold text-zinc-700 mb-1">
                        Subtitle
                      </label>
                      <input
                        type="text"
                        maxLength={160}
                        value={editForm.subtitle}
                        onChange={(e) => setEditForm((f) => ({ ...f, subtitle: e.target.value }))}
                        className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-zinc-700 mb-1">
                        Estimated Delivery Time
                      </label>
                      <input
                        type="text"
                        maxLength={60}
                        value={editForm.estimatedDeliveryTime}
                        onChange={(e) =>
                          setEditForm((f) => ({ ...f, estimatedDeliveryTime: e.target.value }))
                        }
                        className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-zinc-700 mb-1">
                        Delivery Charge (₹)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={5000}
                        value={editForm.deliveryCharge}
                        onChange={(e) =>
                          setEditForm((f) => ({
                            ...f,
                            deliveryCharge: Number(e.target.value) || 0,
                          }))
                        }
                        className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-zinc-700 mb-1">
                        Minimum Order (₹)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={50000}
                        value={editForm.minOrderAmount}
                        onChange={(e) =>
                          setEditForm((f) => ({
                            ...f,
                            minOrderAmount: Number(e.target.value) || 0,
                          }))
                        }
                        className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-zinc-700 mb-1">
                        Display Order
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={1000}
                        value={editForm.displayOrder}
                        onChange={(e) =>
                          setEditForm((f) => ({ ...f, displayOrder: Number(e.target.value) || 0 }))
                        }
                        className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs font-mono"
                      />
                    </div>
                    <div className="md:col-span-3">
                      <label className="block text-xs font-semibold text-zinc-700 mb-1">
                        Towers / Blocks (comma-separated)
                      </label>
                      <input
                        type="text"
                        value={editForm.towersText}
                        onChange={(e) =>
                          setEditForm((f) => ({ ...f, towersText: e.target.value }))
                        }
                        className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                      />
                    </div>
                    <div className="md:col-span-3">
                      <label className="block text-xs font-semibold text-zinc-700 mb-1">
                        Customer Instructions
                      </label>
                      <input
                        type="text"
                        maxLength={300}
                        value={editForm.deliveryInstructions}
                        onChange={(e) =>
                          setEditForm((f) => ({ ...f, deliveryInstructions: e.target.value }))
                        }
                        className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                      />
                    </div>
                    {editForm.temporarilySuspended && (
                      <div className="md:col-span-3">
                        <label className="block text-xs font-semibold text-amber-800 mb-1">
                          Temporary Suspension Reason
                        </label>
                        <input
                          type="text"
                          maxLength={200}
                          value={editForm.suspendedReason}
                          onChange={(e) =>
                            setEditForm((f) => ({ ...f, suspendedReason: e.target.value }))
                          }
                          placeholder="e.g., Society gate closed temporarily due to maintenance"
                          className="w-full px-3 py-2 border border-amber-300 bg-amber-50 rounded-lg text-xs"
                        />
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-4 text-xs">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editForm.allTowersSupported}
                        onChange={(e) =>
                          setEditForm((f) => ({ ...f, allTowersSupported: e.target.checked }))
                        }
                      />
                      <span>All Towers Supported</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editForm.enabled}
                        onChange={(e) =>
                          setEditForm((f) => ({ ...f, enabled: e.target.checked }))
                        }
                      />
                      <span>Enabled</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editForm.temporarilySuspended}
                        onChange={(e) =>
                          setEditForm((f) => ({ ...f, temporarilySuspended: e.target.checked }))
                        }
                      />
                      <span>Temporarily Suspended</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editForm.freeDelivery}
                        onChange={(e) =>
                          setEditForm((f) => ({ ...f, freeDelivery: e.target.checked }))
                        }
                      />
                      <span>Free Delivery (₹0)</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editForm.allowDoorstep}
                        onChange={(e) =>
                          setEditForm((f) => ({ ...f, allowDoorstep: e.target.checked }))
                        }
                      />
                      <span>Doorstep Delivery</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editForm.allowMainGate}
                        onChange={(e) =>
                          setEditForm((f) => ({ ...f, allowMainGate: e.target.checked }))
                        }
                      />
                      <span>Main Gate Delivery</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editForm.allowSelfCollection}
                        onChange={(e) =>
                          setEditForm((f) => ({ ...f, allowSelfCollection: e.target.checked }))
                        }
                      />
                      <span>Self-Collection</span>
                    </label>
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      type="submit"
                      disabled={isBusy}
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#E88D14] text-black text-xs font-bold rounded-lg hover:bg-[#f39c25] disabled:opacity-60"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{isBusy ? 'Saving...' : 'Save Changes'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingLocationId(null)}
                      className="px-3 py-2 text-xs text-zinc-600"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <MapPin className="w-4 h-4 text-[#D97706] shrink-0" />
                        <h3 className="text-base font-bold text-zinc-900">{loc.name}</h3>
                        <span className="px-2 py-0.5 rounded bg-zinc-100 text-zinc-700 text-[10px] font-semibold uppercase tracking-wide">
                          {loc.category.replace('_', ' ')}
                        </span>
                        {loc.enabled && !loc.temporarilySuspended ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                            <CheckCircle2 className="w-3 h-3" /> Active
                          </span>
                        ) : loc.temporarilySuspended ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                            <PauseCircle className="w-3 h-3" /> Temporarily Suspended
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-red-100 text-red-800 text-[10px] font-bold">
                            Disabled
                          </span>
                        )}
                      </div>

                      {loc.subtitle && <p className="text-xs text-zinc-600">{loc.subtitle}</p>}

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-700 pt-1">
                        <span>
                          Delivery Fee:{' '}
                          <strong className="font-mono">
                            {loc.freeDelivery || loc.deliveryCharge === 0
                              ? 'FREE (₹0)'
                              : formatRupees(loc.deliveryCharge)}
                          </strong>
                        </span>
                        <span>
                          Min Order:{' '}
                          <strong className="font-mono">
                            {loc.minOrderAmount > 0 ? formatRupees(loc.minOrderAmount) : 'None'}
                          </strong>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3 text-zinc-500" />
                          <span>ETA: {loc.estimatedDeliveryTime}</span>
                        </span>
                        <span>
                          Towers:{' '}
                          <strong>
                            {loc.allTowersSupported
                              ? `All Towers (${loc.towers.join(', ') || 'All'})`
                              : loc.towers.join(', ') || 'Custom'}
                          </strong>
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px] pt-1">
                        <span
                          className={`px-2 py-0.5 rounded border ${
                            loc.allowDoorstep
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : 'bg-zinc-100 border-zinc-200 text-zinc-500'
                          }`}
                        >
                          Doorstep: {loc.allowDoorstep ? 'Yes' : 'No'}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded border ${
                            loc.allowMainGate
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : 'bg-zinc-100 border-zinc-200 text-zinc-500'
                          }`}
                        >
                          Main Gate: {loc.allowMainGate ? 'Yes' : 'No'}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded border ${
                            loc.allowSelfCollection
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : 'bg-zinc-100 border-zinc-200 text-zinc-500'
                          }`}
                        >
                          Self-Collection: {loc.allowSelfCollection ? 'Allowed' : 'Off'}
                        </span>
                      </div>

                      {loc.deliveryInstructions && (
                        <p className="text-[11px] text-zinc-600 pt-0.5">
                          <strong>Instructions:</strong> {loc.deliveryInstructions}
                        </p>
                      )}
                      {loc.temporarilySuspended && loc.suspendedReason && (
                        <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded px-2.5 py-1 inline-block mt-1">
                          <strong>Suspension Notice:</strong> {loc.suspendedReason}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          handleQuickPatchLocation(
                            loc,
                            { enabled: !loc.enabled },
                            `${loc.enabled ? 'Disabled' : 'Enabled'} delivery to ${loc.name}.`
                          )
                        }
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                          loc.enabled
                            ? 'bg-white border-zinc-300 text-zinc-800 hover:bg-zinc-100'
                            : 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700'
                        }`}
                      >
                        {loc.enabled ? 'Disable' : 'Enable'}
                      </button>

                      {loc.temporarilySuspended ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            handleQuickPatchLocation(
                              loc,
                              { temporarilySuspended: false, suspendedReason: '' },
                              `Resumed delivery operations for ${loc.name}.`
                            )
                          }
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 border border-emerald-300 text-emerald-900 hover:bg-emerald-100"
                        >
                          <PlayCircle className="w-3.5 h-3.5" />
                          <span>Resume</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setSuspendTarget(loc);
                            setSuspendReasonInput(
                              loc.suspendedReason ||
                                'Temporarily paused due to operational or society gate conditions.'
                            );
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-50 border border-amber-300 text-amber-900 hover:bg-amber-100"
                        >
                          <PauseCircle className="w-3.5 h-3.5" />
                          <span>Suspend</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          handleQuickPatchLocation(
                            loc,
                            { freeDelivery: !loc.freeDelivery },
                            `${!loc.freeDelivery ? 'Enabled Free Delivery' : 'Restored standard fee'} for ${loc.name}.`
                          )
                        }
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                          loc.freeDelivery
                            ? 'bg-emerald-600 border-emerald-600 text-white'
                            : 'bg-white border-zinc-300 text-zinc-700 hover:bg-zinc-100'
                        }`}
                      >
                        {loc.freeDelivery ? 'Free ₹0 ON' : 'Make Free'}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setEditingLocationId(loc.id);
                          setEditForm(locationToForm(loc));
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#0A0A0B] text-white hover:bg-zinc-800"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>Edit</span>
                      </button>

                      {deleteConfirmId === loc.id ? (
                        <div className="flex items-center gap-1.5 bg-red-50 border border-red-200 rounded-lg px-2 py-1">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDeleteLocation(loc)}
                            className="px-2 py-1 bg-red-600 text-white text-[11px] font-bold rounded"
                          >
                            Confirm Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteConfirmId(null)}
                            className="px-1.5 py-1 text-[11px] text-zinc-700"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmId(loc.id)}
                          aria-label={`Delete ${loc.name}`}
                          className="p-1.5 text-zinc-400 hover:text-red-600 rounded-lg"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {suspendTarget?.id === loc.id && (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg space-y-2">
                      <p className="text-xs font-semibold text-amber-950">
                        Temporarily Suspend Delivery to {loc.name}
                      </p>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          maxLength={200}
                          value={suspendReasonInput}
                          onChange={(e) => setSuspendReasonInput(e.target.value)}
                          placeholder="Reason shown to customers at checkout..."
                          className="flex-1 px-3 py-1.5 bg-white border border-amber-300 rounded-lg text-xs"
                        />
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            await handleQuickPatchLocation(
                              loc,
                              {
                                temporarilySuspended: true,
                                suspendedReason: suspendReasonInput.trim(),
                              },
                              `Temporarily suspended delivery to ${loc.name}.`
                            );
                            setSuspendTarget(null);
                          }}
                          className="px-3.5 py-1.5 bg-amber-700 text-white text-xs font-bold rounded-lg hover:bg-amber-800"
                        >
                          Confirm Suspend
                        </button>
                        <button
                          type="button"
                          onClick={() => setSuspendTarget(null)}
                          className="px-3 py-1.5 text-xs text-zinc-700"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>

      {/* Global "Other Nearby Location" & Self-Collection Controls */}
      <form
        onSubmit={handleSaveGlobalDeliverySettings}
        className="bg-white border border-zinc-200 rounded-xl p-6 space-y-5"
      >
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-[#D97706]" />
          <div>
            <h3 className="text-base font-bold text-zinc-900">
              Other Nearby Location &amp; Self-Collection Global Controls
            </h3>
            <p className="text-xs text-zinc-500">
              Controls the manual &ldquo;Other Nearby Location&rdquo; option and Self-Collection availability across Checkout.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-zinc-700 mb-1">
              Other Nearby Location Label
            </label>
            <input
              type="text"
              required
              maxLength={120}
              value={settingsForm.otherNearbyLabel}
              onChange={(e) =>
                setSettingsForm((s) => ({ ...s, otherNearbyLabel: e.target.value }))
              }
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1">
              Estimated Time
            </label>
            <input
              type="text"
              required
              maxLength={60}
              value={settingsForm.otherNearbyEstimatedTime}
              onChange={(e) =>
                setSettingsForm((s) => ({ ...s, otherNearbyEstimatedTime: e.target.value }))
              }
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1">
              Other Nearby Delivery Fee (₹)
            </label>
            <input
              type="number"
              min={0}
              max={5000}
              value={settingsForm.otherNearbyDeliveryCharge}
              onChange={(e) =>
                setSettingsForm((s) => ({
                  ...s,
                  otherNearbyDeliveryCharge: Number(e.target.value) || 0,
                }))
              }
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1">
              Other Nearby Min Order (₹)
            </label>
            <input
              type="number"
              min={0}
              max={50000}
              value={settingsForm.otherNearbyMinOrderAmount}
              onChange={(e) =>
                setSettingsForm((s) => ({
                  ...s,
                  otherNearbyMinOrderAmount: Number(e.target.value) || 0,
                }))
              }
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs font-mono"
            />
          </div>
          <div className="flex items-end pb-1">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-800 cursor-pointer">
              <input
                type="checkbox"
                checked={settingsForm.otherNearbyEnabled}
                onChange={(e) =>
                  setSettingsForm((s) => ({ ...s, otherNearbyEnabled: e.target.checked }))
                }
              />
              <span>Enable &ldquo;Other Nearby Location&rdquo;</span>
            </label>
          </div>
          <div className="md:col-span-3">
            <label className="block text-xs font-semibold text-zinc-700 mb-1">
              Other Nearby Instructions
            </label>
            <input
              type="text"
              maxLength={300}
              value={settingsForm.otherNearbyInstructions}
              onChange={(e) =>
                setSettingsForm((s) => ({ ...s, otherNearbyInstructions: e.target.value }))
              }
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-5 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={settingsForm.otherNearbyFreeDelivery}
              onChange={(e) =>
                setSettingsForm((s) => ({ ...s, otherNearbyFreeDelivery: e.target.checked }))
              }
            />
            <span>Other Nearby Free Delivery (₹0)</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={settingsForm.otherNearbyAllowDoorstep}
              onChange={(e) =>
                setSettingsForm((s) => ({ ...s, otherNearbyAllowDoorstep: e.target.checked }))
              }
            />
            <span>Allow Doorstep Delivery</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={settingsForm.otherNearbyAllowMainGate}
              onChange={(e) =>
                setSettingsForm((s) => ({ ...s, otherNearbyAllowMainGate: e.target.checked }))
              }
            />
            <span>Allow Main Gate Delivery</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer text-amber-900 font-semibold">
            <input
              type="checkbox"
              checked={settingsForm.otherNearbySuspended}
              onChange={(e) =>
                setSettingsForm((s) => ({ ...s, otherNearbySuspended: e.target.checked }))
              }
            />
            <span>Temporarily Suspend Other Nearby Delivery</span>
          </label>
        </div>

        {settingsForm.otherNearbySuspended && (
          <div>
            <label className="block text-xs font-semibold text-amber-800 mb-1">
              Other Nearby Suspension Reason
            </label>
            <input
              type="text"
              maxLength={200}
              value={settingsForm.otherNearbySuspendedReason || ''}
              onChange={(e) =>
                setSettingsForm((s) => ({ ...s, otherNearbySuspendedReason: e.target.value }))
              }
              className="w-full px-3 py-2 border border-amber-300 bg-amber-50 rounded-lg text-xs"
            />
          </div>
        )}

        <div className="pt-4 border-t border-zinc-200 space-y-3">
          <label className="inline-flex items-center gap-2 text-xs font-bold text-zinc-900 cursor-pointer">
            <input
              type="checkbox"
              checked={settingsForm.selfCollectionEnabled}
              onChange={(e) =>
                setSettingsForm((s) => ({ ...s, selfCollectionEnabled: e.target.checked }))
              }
            />
            <span>Enable Self-Collection (₹0 Delivery Fee)</span>
          </label>
          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1">
              Self-Collection Notice
            </label>
            <input
              type="text"
              maxLength={240}
              value={settingsForm.selfCollectionNotice}
              onChange={(e) =>
                setSettingsForm((s) => ({ ...s, selfCollectionNotice: e.target.value }))
              }
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={savingSettings}
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#0A0A0B] text-white text-xs font-bold rounded-lg hover:bg-[#E88D14] hover:text-black disabled:opacity-60"
        >
          <Save className="w-4 h-4" />
          <span>{savingSettings ? 'Saving Settings...' : 'Save Global Delivery Settings'}</span>
        </button>
      </form>
    </div>
  );
}
