import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  collection,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
} from 'firebase/firestore';
import { isOrderPendingAdminApproval } from '../data/catalog';
import { buildUnexpectedApiResponseError, parseApiResponse } from '../lib/api';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  type AlertSoundState,
  enableAlertAudio,
  getAlertSoundState,
  playTringCycle,
  suspendAlertAudio,
} from '../lib/orderAlertAudio';
import { formatRupees } from '../lib/pricing';
import type { OrderItemRecord, OrderRecord } from '../types';

export const ORDER_BELL_REPEAT_INTERVAL_MS = 15_000;
const ORDERS_LISTENER_LIMIT = 250;
const MISSED_ORDERS_CHECK_LIMIT = 50;
const ACK_STORAGE_KEY = 'zk_admin_ack_order_ids';
const MAX_STORED_ACK_IDS = 300;
const HIDDEN_RECHECK_THRESHOLD_MS = 30_000;

export type OrderConnectionState = 'online' | 'offline' | 'reconnecting';

export interface OrderRejectionResult {
  status: string;
  refundStatus?: string | null;
  refundId?: string | null;
}

interface UseNewOrderAlertOptions {
  user: User | null;
  isAdmin: boolean;
  getAdminApiAuthHeaders: () => Promise<Record<string, string>>;
  onOrderAccepted?: (orderId: string) => void;
  onOrderRejected?: (orderId: string, result: OrderRejectionResult) => void;
}

function readStoredAcknowledgedIds(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(ACK_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is string => typeof v === 'string' && v.length > 0).slice(-MAX_STORED_ACK_IDS));
  } catch {
    return new Set();
  }
}

function persistAcknowledgedIds(ids: Set<string>): void {
  if (typeof window === 'undefined') return;
  try {
    const arr = Array.from(ids).slice(-MAX_STORED_ACK_IDS);
    window.localStorage.setItem(ACK_STORAGE_KEY, JSON.stringify(arr));
  } catch {
    // Non-fatal if storage is blocked
  }
}

function mergeOrdersById(prev: OrderRecord[], incoming: OrderRecord[]): OrderRecord[] {
  const byId = new Map<string, OrderRecord>();
  for (const o of prev) {
    byId.set(o.orderId, o);
  }
  for (const o of incoming) {
    byId.set(o.orderId, o);
  }
  return Array.from(byId.values()).sort((a, b) => {
    const aMs = (a.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
    const bMs = (b.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
    return bMs - aMs;
  });
}

export function useNewOrderAlert({
  user,
  isAdmin,
  getAdminApiAuthHeaders,
  onOrderAccepted,
  onOrderRejected,
}: UseNewOrderAlertOptions) {
  const userUid = user?.uid ?? null;

  const [allOrders, setAllOrders] = useState<OrderRecord[]>([]);
  const [liveAddedOrderIds, setLiveAddedOrderIds] = useState<string[]>([]);
  const [acknowledgedOrderIds, setAcknowledgedOrderIds] = useState<Set<string>>(() =>
    readStoredAcknowledgedIds()
  );
  const [acceptingOrderIds, setAcceptingOrderIds] = useState<Record<string, boolean>>({});
  const [rejectingOrderIds, setRejectingOrderIds] = useState<Record<string, boolean>>({});
  const [syncingRefundIds, setSyncingRefundIds] = useState<Record<string, boolean>>({});
  const [reconcilingOrderIds, setReconcilingOrderIds] = useState<Record<string, boolean>>({});
  const [orderActionError, setOrderActionError] = useState<{
    orderId: string;
    message: string;
  } | null>(null);
  const [unacceptedOrderItems, setUnacceptedOrderItems] = useState<
    Record<string, OrderItemRecord[]>
  >({});
  const [soundState, setSoundState] = useState<AlertSoundState>(() => getAlertSoundState());
  const [notifPermission, setNotifPermission] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );
  const [connectionState, setConnectionState] = useState<OrderConnectionState>(() =>
    typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'online'
  );
  const [reconnectNonce, setReconnectNonce] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [missedOrdersFoundCount, setMissedOrdersFoundCount] = useState(0);

  // Keep latest callbacks/helpers in refs so real-time listeners never tear down on parent re-renders
  const getHeadersRef = useRef(getAdminApiAuthHeaders);
  const onAcceptedRef = useRef(onOrderAccepted);
  const onRejectedRef = useRef(onOrderRejected);
  getHeadersRef.current = getAdminApiAuthHeaders;
  onAcceptedRef.current = onOrderAccepted;
  onRejectedRef.current = onOrderRejected;

  const ordersSnapshotInitializedRef = useRef(false);
  const listenerErroredRef = useRef(false);
  const notifiedOrderIdsRef = useRef<Set<string>>(new Set());
  const fetchedItemsOrderIdsRef = useRef<Set<string>>(new Set());
  const ringInFlightRef = useRef(false);
  const recheckInFlightRef = useRef(false);
  const lastHiddenAtRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const reconnectTimerRef = useRef<number | null>(null);
  const ackIdsRef = useRef<Set<string>>(acknowledgedOrderIds);
  ackIdsRef.current = acknowledgedOrderIds;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      void suspendAlertAudio();
    };
  }, []);

  const acknowledgeOrder = useCallback((orderId: string) => {
    if (!orderId) return;
    setAcknowledgedOrderIds((prev) => {
      if (prev.has(orderId)) return prev;
      const next = new Set(prev);
      next.add(orderId);
      while (next.size > MAX_STORED_ACK_IDS) {
        const first = next.values().next().value;
        if (first === undefined) break;
        next.delete(first);
      }
      persistAcknowledgedIds(next);
      return next;
    });
    setLiveAddedOrderIds((prev) => (prev.includes(orderId) ? prev.filter((id) => id !== orderId) : prev));
    setMissedOrdersFoundCount(0);
  }, []);

  const acknowledgeAllOrders = useCallback((orderIds: string[]) => {
    if (!orderIds.length) return;
    setAcknowledgedOrderIds((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const id of orderIds) {
        if (id && !next.has(id)) {
          next.add(id);
          changed = true;
        }
      }
      if (!changed) return prev;
      while (next.size > MAX_STORED_ACK_IDS) {
        const first = next.values().next().value;
        if (first === undefined) break;
        next.delete(first);
      }
      persistAcknowledgedIds(next);
      return next;
    });
    setLiveAddedOrderIds([]);
    setMissedOrdersFoundCount(0);
  }, []);

  // Real-time Firestore orders listener detecting paid orders awaiting Admin approval (bounded + reconnect-safe)
  useEffect(() => {
    if (!userUid || !isAdmin) {
      ordersSnapshotInitializedRef.current = false;
      listenerErroredRef.current = false;
      fetchedItemsOrderIdsRef.current.clear();
      setAllOrders([]);
      setLiveAddedOrderIds([]);
      setUnacceptedOrderItems({});
      setMissedOrdersFoundCount(0);
      void suspendAlertAudio();
      return;
    }

    let cancelled = false;
    listenerErroredRef.current = false;

    const unsubOrders = onSnapshot(
      query(
        collection(db, 'orders'),
        orderBy('createdAt', 'desc'),
        limit(ORDERS_LISTENER_LIMIT)
      ),
      (snap) => {
        if (cancelled) return;
        const list = snap.docs.map((d) => ({
          ...(d.data() as OrderRecord),
          firestoreDocId: d.id,
        }));
        setAllOrders(list);
        setLastSyncedAt(Date.now());
        setConnectionState(typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'online');

        if (!ordersSnapshotInitializedRef.current) {
          ordersSnapshotInitializedRef.current = true;
        } else {
          const addedNewIds: string[] = [];
          for (const change of snap.docChanges()) {
            if (change.type === 'added' || change.type === 'modified') {
              const data = change.doc.data() as OrderRecord;
              if (
                data.adminArchived !== true &&
                data.isDeleted !== true &&
                isOrderPendingAdminApproval(data) &&
                !ackIdsRef.current.has(data.orderId)
              ) {
                addedNewIds.push(data.orderId);
              }
            }
          }
          if (addedNewIds.length > 0) {
            setLiveAddedOrderIds((prev) => Array.from(new Set([...prev, ...addedNewIds])));
          }
        }
      },
      (err) => {
        if (cancelled) return;
        listenerErroredRef.current = true;
        const code = (err as { code?: string } | null)?.code;
        if (code === 'unavailable' || code === 'deadline-exceeded' || (typeof navigator !== 'undefined' && !navigator.onLine)) {
          setConnectionState(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'reconnecting');
          if (reconnectTimerRef.current === null) {
            reconnectTimerRef.current = window.setTimeout(() => {
              reconnectTimerRef.current = null;
              if (mountedRef.current && (typeof navigator === 'undefined' || navigator.onLine)) {
                setReconnectNonce((n) => n + 1);
              }
            }, 5000);
          }
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'orders');
      }
    );

    return () => {
      cancelled = true;
      unsubOrders();
    };
  }, [userUid, isAdmin, reconnectNonce]);

  // One-time bounded check for missed / unaccepted orders after reconnect or returning from background
  const checkMissedOrdersNow = useCallback(async () => {
    if (!userUid || !isAdmin || recheckInFlightRef.current) return 0;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setConnectionState('offline');
      return 0;
    }

    recheckInFlightRef.current = true;
    setConnectionState('reconnecting');
    try {
      const snap = await getDocs(
        query(
          collection(db, 'orders'),
          orderBy('createdAt', 'desc'),
          limit(MISSED_ORDERS_CHECK_LIMIT)
        )
      );
      if (!mountedRef.current) return 0;

      const fetched = snap.docs.map((d) => ({
        ...(d.data() as OrderRecord),
        firestoreDocId: d.id,
      }));
      const pendingMissed = fetched.filter(
        (o) =>
          o.adminArchived !== true &&
          o.isDeleted !== true &&
          isOrderPendingAdminApproval(o) &&
          !ackIdsRef.current.has(o.orderId)
      );

      setAllOrders((prev) => mergeOrdersById(prev, fetched));
      if (pendingMissed.length > 0) {
        setLiveAddedOrderIds((prev) =>
          Array.from(new Set([...prev, ...pendingMissed.map((o) => o.orderId)]))
        );
        setMissedOrdersFoundCount(pendingMissed.length);
      } else {
        setMissedOrdersFoundCount(0);
      }
      setLastSyncedAt(Date.now());
      setConnectionState('online');
      return pendingMissed.length;
    } catch {
      if (mountedRef.current) {
        setConnectionState(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'reconnecting');
      }
      return 0;
    } finally {
      recheckInFlightRef.current = false;
    }
  }, [userUid, isAdmin]);

  // Listen to internet offline/online events & long tab-hide returns for auto-reconnect
  useEffect(() => {
    if (!userUid || !isAdmin) return;

    const handleOffline = () => {
      setConnectionState('offline');
    };

    const handleOnline = () => {
      setConnectionState('reconnecting');
      // Only re-attach real-time listener if it previously errored (never create duplicate listeners)
      if (listenerErroredRef.current) {
        setReconnectNonce((n) => n + 1);
      }
      void checkMissedOrdersNow();
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        lastHiddenAtRef.current = Date.now();
      } else if (document.visibilityState === 'visible') {
        const hiddenAt = lastHiddenAtRef.current;
        lastHiddenAtRef.current = null;
        if (hiddenAt && Date.now() - hiddenAt >= HIDDEN_RECHECK_THRESHOLD_MS) {
          if (listenerErroredRef.current) {
            setReconnectNonce((n) => n + 1);
          }
          void checkMissedOrdersNow();
        }
      }
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [userUid, isAdmin, checkMissedOrdersNow]);

  // Only verified paid, non-deleted orders awaiting Admin Accept / Reject decision
  const unacceptedOrders = useMemo(() => {
    return allOrders.filter((o) => {
      if (o.adminArchived === true || o.isDeleted === true) return false;
      if (!isOrderPendingAdminApproval(o)) return false;
      if (acceptingOrderIds[o.orderId] || rejectingOrderIds[o.orderId]) return false;
      return true;
    });
  }, [allOrders, acceptingOrderIds, rejectingOrderIds]);

  // Subset that has not yet been acknowledged by the administrator — drives the 15-second repeating bell
  const unacknowledgedOrders = useMemo(() => {
    return unacceptedOrders.filter((o) => !acknowledgedOrderIds.has(o.orderId));
  }, [unacceptedOrders, acknowledgedOrderIds]);

  // Keep track of live added order IDs in case UI reads it
  const liveAddedIdSet = useMemo(() => new Set(liveAddedOrderIds), [liveAddedOrderIds]);

  // Fetch line items & trigger a single browser notification per unique paid pending-approval orderId
  useEffect(() => {
    if (!isAdmin || unacceptedOrders.length === 0) return;

    let cancelled = false;
    for (const order of unacceptedOrders) {
      if (!fetchedItemsOrderIdsRef.current.has(order.orderId)) {
        fetchedItemsOrderIdsRef.current.add(order.orderId);
        getDocs(collection(db, 'orders', order.orderId, 'items'))
          .then((snap) => {
            if (cancelled || !mountedRef.current) return;
            const rows = snap.docs.map((d) => d.data() as OrderItemRecord);
            setUnacceptedOrderItems((prev) => ({ ...prev, [order.orderId]: rows }));
          })
          .catch(() => {
            // Allow retry on next reconnect if transient failure
            fetchedItemsOrderIdsRef.current.delete(order.orderId);
          });
      }

      if (
        !acknowledgedOrderIds.has(order.orderId) &&
        !notifiedOrderIdsRef.current.has(order.orderId)
      ) {
        notifiedOrderIdsRef.current.add(order.orderId);
        if (
          typeof window !== 'undefined' &&
          'Notification' in window &&
          Notification.permission === 'granted'
        ) {
          try {
            new Notification(`New Paid Order: ${order.orderId}`, {
              tag: `zaikora-order-${order.orderId}`,
              body: `${order.customerName} · ${formatRupees(order.finalAmount)} · ${
                order.itemsPreview || `${order.totalItemCount} item(s)`
              }`,
            });
          } catch {
            // Ignore browser Notification constructor failures
          }
        }
      }
    }

    return () => {
      cancelled = true;
    };
  }, [isAdmin, unacceptedOrders, acknowledgedOrderIds, liveAddedIdSet]);

  // Repeat existing notification bell immediately on arrival, then every 15 seconds until acknowledged
  const hasUnacknowledgedOrders = isAdmin && unacknowledgedOrders.length > 0;
  useEffect(() => {
    if (!hasUnacknowledgedOrders) {
      return;
    }

    let cancelled = false;
    const ringOnce = async () => {
      if (ringInFlightRef.current || cancelled) return;
      ringInFlightRef.current = true;
      try {
        const played = await playTringCycle();
        if (!cancelled && mountedRef.current) {
          setSoundState(played ? 'running' : 'blocked');
        }
      } finally {
        ringInFlightRef.current = false;
      }
    };

    void ringOnce();
    const intervalId = window.setInterval(() => {
      void ringOnce();
    }, ORDER_BELL_REPEAT_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [hasUnacknowledgedOrders]);

  const enableSound = useCallback(async () => {
    const ok = await enableAlertAudio();
    if (mountedRef.current) {
      setSoundState(ok ? 'running' : getAlertSoundState() === 'unsupported' ? 'unsupported' : 'blocked');
    }
    if (
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'default'
    ) {
      try {
        const perm = await Notification.requestPermission();
        if (mountedRef.current) setNotifPermission(perm);
      } catch {
        // Ignore notification permission rejection
      }
    }
    return ok;
  }, []);

  const requestNotifications = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotifPermission('unsupported');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      setNotifPermission(perm);
    } catch {
      // Ignore permission rejection
    }
  }, []);

  const clearOrderActionError = useCallback(() => setOrderActionError(null), []);

  const acceptOrder = useCallback(
    async (
      order: OrderRecord,
      options?: { estimatedPrepMinutes?: number; note?: string }
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!userUid) return { ok: false, error: 'Admin sign-in session required.' };
      setOrderActionError(null);
      setAcceptingOrderIds((prev) => ({ ...prev, [order.orderId]: true }));
      try {
        const headers = await getHeadersRef.current();
        const res = await fetch(`/api/admin/orders/${encodeURIComponent(order.orderId)}/accept`, {
          method: 'POST',
          credentials: 'include',
          headers,
          body: JSON.stringify({
            estimatedPrepMinutes: options?.estimatedPrepMinutes ?? order.estimatedPrepMinutes,
            note: options?.note,
          }),
        });
        const parsed = await parseApiResponse<{
          accepted?: boolean;
          status?: string;
          error?: string;
        }>(res);
        const data = parsed.data;
        if (!parsed.isJson || !data) {
          const msg = buildUnexpectedApiResponseError(res, 'Order approval server is unavailable');
          setOrderActionError({ orderId: order.orderId, message: msg });
          return { ok: false, error: msg };
        }
        if (!res.ok || !data.accepted) {
          const msg = data.error || 'Could not accept order. Please verify payment status.';
          setOrderActionError({ orderId: order.orderId, message: msg });
          return { ok: false, error: msg };
        }

        acknowledgeOrder(order.orderId);
        onAcceptedRef.current?.(order.orderId);
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to reach order approval endpoint.';
        setOrderActionError({ orderId: order.orderId, message: msg });
        return { ok: false, error: msg };
      } finally {
        setAcceptingOrderIds((prev) => {
          const next = { ...prev };
          delete next[order.orderId];
          return next;
        });
      }
    },
    [acknowledgeOrder, userUid]
  );

  const rejectOrder = useCallback(
    async (
      order: OrderRecord,
      reason: string
    ): Promise<{
      ok: boolean;
      error?: string;
      status?: string;
      refundStatus?: string | null;
      refundId?: string | null;
    }> => {
      if (!userUid) return { ok: false, error: 'Admin sign-in session required.' };
      const cleanReason = reason.trim();
      if (cleanReason.length < 3) {
        const msg = 'Please enter a rejection reason (at least 3 characters).';
        setOrderActionError({ orderId: order.orderId, message: msg });
        return { ok: false, error: msg };
      }

      setOrderActionError(null);
      setRejectingOrderIds((prev) => ({ ...prev, [order.orderId]: true }));
      try {
        const headers = await getHeadersRef.current();
        const res = await fetch(`/api/admin/orders/${encodeURIComponent(order.orderId)}/reject`, {
          method: 'POST',
          credentials: 'include',
          headers,
          body: JSON.stringify({ reason: cleanReason }),
        });
        const parsed = await parseApiResponse<{
          rejected?: boolean;
          status?: string;
          refundId?: string | null;
          refundStatus?: string | null;
          error?: string;
        }>(res);
        const data = parsed.data;
        if (!parsed.isJson || !data) {
          const msg = buildUnexpectedApiResponseError(res, 'Order rejection & refund server is unavailable');
          setOrderActionError({ orderId: order.orderId, message: msg });
          return { ok: false, error: msg };
        }
        if (!res.ok || !data.rejected) {
          const msg = data.error || 'Could not reject order or initiate refund.';
          setOrderActionError({ orderId: order.orderId, message: msg });
          return { ok: false, error: msg };
        }

        acknowledgeOrder(order.orderId);
        const result: OrderRejectionResult = {
          status: data.status || 'REJECTED',
          refundId: data.refundId ?? null,
          refundStatus: data.refundStatus ?? null,
        };
        onRejectedRef.current?.(order.orderId, result);
        return { ok: true, ...result };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to reject order right now.';
        setOrderActionError({ orderId: order.orderId, message: msg });
        return { ok: false, error: msg };
      } finally {
        setRejectingOrderIds((prev) => {
          const next = { ...prev };
          delete next[order.orderId];
          return next;
        });
      }
    },
    [acknowledgeOrder, userUid]
  );

  const syncRefundStatus = useCallback(
    async (order: OrderRecord): Promise<{ ok: boolean; error?: string }> => {
      if (!userUid) return { ok: false, error: 'Admin sign-in session required.' };
      setOrderActionError(null);
      setSyncingRefundIds((prev) => ({ ...prev, [order.orderId]: true }));
      try {
        const headers = await getHeadersRef.current();
        const res = await fetch(
          `/api/admin/orders/${encodeURIComponent(order.orderId)}/refund-sync`,
          {
            method: 'POST',
            credentials: 'include',
            headers,
          }
        );
        const parsed = await parseApiResponse<{
          refundStatus?: string;
          error?: string;
        }>(res);
        const data = parsed.data;
        if (!parsed.isJson || !data) {
          const msg = buildUnexpectedApiResponseError(res, 'Refund status sync endpoint unavailable');
          setOrderActionError({ orderId: order.orderId, message: msg });
          return { ok: false, error: msg };
        }
        if (!res.ok) {
          const msg = data.error || 'Unable to sync refund status with Razorpay.';
          setOrderActionError({ orderId: order.orderId, message: msg });
          return { ok: false, error: msg };
        }
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Refund status sync failed.';
        setOrderActionError({ orderId: order.orderId, message: msg });
        return { ok: false, error: msg };
      } finally {
        setSyncingRefundIds((prev) => {
          const next = { ...prev };
          delete next[order.orderId];
          return next;
        });
      }
    },
    [userUid]
  );

  const reconcileOrderPayment = useCallback(
    async (
      order: OrderRecord
    ): Promise<{
      ok: boolean;
      reconciled?: boolean;
      status?: string;
      message?: string;
      error?: string;
    }> => {
      if (!userUid) return { ok: false, error: 'Admin sign-in session required.' };
      setOrderActionError(null);
      setReconcilingOrderIds((prev) => ({ ...prev, [order.orderId]: true }));
      try {
        const headers = await getHeadersRef.current();
        const res = await fetch('/api/payments/reconcile', {
          method: 'POST',
          credentials: 'include',
          headers,
          body: JSON.stringify({
            orderId: order.orderId,
            ...(order.razorpayOrderId ? { razorpayOrderId: order.razorpayOrderId } : {}),
          }),
        });
        const parsed = await parseApiResponse<{
          ok?: boolean;
          reconciled?: boolean;
          status?: string;
          message?: string;
          error?: string;
        }>(res);
        const data = parsed.data;
        if (!parsed.isJson || !data) {
          const msg = buildUnexpectedApiResponseError(res, 'Razorpay reconciliation endpoint unavailable');
          setOrderActionError({ orderId: order.orderId, message: msg });
          return { ok: false, error: msg };
        }
        if (!res.ok) {
          const msg = data.error || 'Unable to reconcile payment with Razorpay.';
          setOrderActionError({ orderId: order.orderId, message: msg });
          return { ok: false, error: msg };
        }
        return {
          ok: true,
          reconciled: Boolean(data.reconciled),
          status: data.status,
          message: data.message,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Payment reconciliation failed.';
        setOrderActionError({ orderId: order.orderId, message: msg });
        return { ok: false, error: msg };
      } finally {
        setReconcilingOrderIds((prev) => {
          const next = { ...prev };
          delete next[order.orderId];
          return next;
        });
      }
    },
    [userUid]
  );

  return {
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
    lastSyncedAt,
    missedOrdersFoundCount,
    enableSound,
    requestNotifications,
    acknowledgeOrder,
    acknowledgeAllOrders,
    checkMissedOrdersNow,
    acceptOrder,
    rejectOrder,
    syncRefundStatus,
    reconcileOrderPayment,
  };
}
