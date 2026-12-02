import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BellRing,
  Check,
  ChefHat,
  Clock,
  Flame,
  PackageMinus,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useOrderItemsList, useRestaurant } from '../context/RestaurantContext';
import { formatKathmanduTime, getElapsedMinutes } from '../domain/time';
import { formatBaseQty, getAvailableBaseQty } from '../domain/inventory';
import { playNewOrderChime, unlockKitchenAudio } from '../utils/sound';
import {
  acceptQrOrderIntoKitchen,
  recordWastageOrAdjustment,
  rejectQrOrder,
  toggleMenuItemAvailability,
  transitionOrderStatus,
} from '../services/restaurantService';
import type { MeasurementUnit, Order, OrderStatus } from '../domain/types';

type KitchenTab = 'QUEUE' | 'PREPARING' | 'READY' | 'AVAILABILITY';

interface KitchenToast {
  id: string;
  title: string;
  detail: string;
  variant: 'ORDER' | 'QR' | 'INFO';
  createdAtMs: number;
}

function loadSeenIds(storageKey: string): Set<string> {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((x): x is string => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function saveSeenIds(storageKey: string, ids: Set<string>): void {
  try {
    const recent = Array.from(ids).slice(-250);
    sessionStorage.setItem(storageKey, JSON.stringify(recent));
  } catch {
    // Ignore storage quota errors
  }
}

const KitchenTicketCard: React.FC<{
  order: Order;
  restaurantId: string;
  nowMs: number;
  busyOrderId: string | null;
  onAction: (order: Order, target: OrderStatus) => void;
}> = ({ order, restaurantId, nowMs, busyOrderId, onAction }) => {
  const items = useOrderItemsList(restaurantId, order.id);
  const elapsed = getElapsedMinutes(order.createdAtMs, nowMs);
  const isUrgent = elapsed >= 15 && (order.status === 'SUBMITTED' || order.status === 'ACCEPTED' || order.status === 'PREPARING');

  return (
    <article className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3.5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-lg font-bold text-slate-900">
            {order.tableLabel} · Round {order.roundNumber}
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums">
            {order.orderNumber} · {formatKathmanduTime(order.createdAtMs)} · {order.source}
          </div>
        </div>
        <div
          className={`flex items-center gap-1.5 text-xs font-mono font-semibold tabular-nums ${
            isUrgent ? 'text-red-700' : 'text-amber-700'
          }`}
        >
          <Clock className="w-3.5 h-3.5" />
          <span>{elapsed}m{isUrgent ? ' · Urgent' : ''}</span>
        </div>
      </div>

      <ul className="divide-y divide-slate-100 border-t border-slate-100">
        {items.map((item) => (
          <li key={item.id} className="py-2.5 flex items-start justify-between gap-2">
            <div>
              <div className="text-base font-semibold text-slate-900">
                <span className="font-mono text-[#0F6E56] mr-1.5">{item.qty}×</span>
                {item.name}
              </div>
              {item.modifierSummary && (
                <div className="text-xs font-medium text-slate-600 mt-0.5">
                  Add: {item.modifierSummary}
                </div>
              )}
              {item.notes && (
                <div className="text-xs font-medium text-amber-800 mt-0.5">
                  Note: {item.notes}
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>

      {order.specialInstructions && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs font-medium text-amber-950">
          Kitchen Note: {order.specialInstructions}
        </div>
      )}

      <div className="pt-1 flex gap-2">
        {order.status === 'SUBMITTED' && (
          <button
            type="button"
            disabled={busyOrderId === order.id}
            onClick={() => onAction(order, 'ACCEPTED')}
            className="flex-1 min-h-[52px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F6E56] text-white text-sm font-bold hover:bg-[#0c5945] disabled:opacity-60"
          >
            <Check className="w-5 h-5" />
            <span>Accept &amp; Reserve Stock</span>
          </button>
        )}
        {order.status === 'ACCEPTED' && (
          <button
            type="button"
            disabled={busyOrderId === order.id}
            onClick={() => onAction(order, 'PREPARING')}
            className="flex-1 min-h-[52px] inline-flex items-center justify-center gap-2 rounded-xl bg-amber-700 text-white text-sm font-bold hover:bg-amber-800 disabled:opacity-60"
          >
            <Flame className="w-5 h-5" />
            <span>Start Cooking</span>
          </button>
        )}
        {order.status === 'PREPARING' && (
          <button
            type="button"
            disabled={busyOrderId === order.id}
            onClick={() => onAction(order, 'READY')}
            className="flex-1 min-h-[52px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F6E56] text-white text-sm font-bold hover:bg-[#0c5945] disabled:opacity-60"
          >
            <ChefHat className="w-5 h-5" />
            <span>Mark Ready to Serve</span>
          </button>
        )}
      </div>
    </article>
  );
};

export const KitchenPage: React.FC = () => {
  const { activeRestaurantId, config, user, role, orders, qrOrders, menuItems, ingredients } = useRestaurant();
  const [tab, setTab] = useState<KitchenTab>('QUEUE');
  const [nowMs, setNowMs] = useState(Date.now());
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [overrideConfirmOrder, setOverrideConfirmOrder] = useState<{ order: Order; msg: string } | null>(null);
  const [showWastageModal, setShowWastageModal] = useState(false);
  const [wasteIngredientId, setWasteIngredientId] = useState(ingredients[0]?.id || '');
  const [wasteQty, setWasteQty] = useState('100');
  const [wasteUnit, setWasteUnit] = useState<MeasurementUnit>('g');
  const [wasteReason, setWasteReason] = useState('');
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('bhatti_kitchen_sound_enabled') !== 'false';
    } catch {
      return true;
    }
  });
  const [toasts, setToasts] = useState<KitchenToast[]>([]);
  const mountedAtRef = useRef<number>(Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const pushToast = (toast: Omit<KitchenToast, 'createdAtMs'>) => {
    const createdAtMs = Date.now();
    setToasts((prev) => {
      if (prev.some((t) => t.id === toast.id)) return prev;
      return [{ ...toast, createdAtMs }, ...prev].slice(0, 4);
    });
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== toast.id));
    }, 12000);
  };

  // Trigger toast notifications & sound alerts when new order rounds arrive from OrdersPage or QR
  useEffect(() => {
    if (!activeRestaurantId) return;
    const orderStorageKey = `bhatti_kitchen_seen_orders_${activeRestaurantId}`;
    const seenOrders = loadSeenIds(orderStorageKey);
    const recentCutoffMs = mountedAtRef.current - 90_000;

    let hasNewStaffOrder = false;
    let updatedStorage = false;

    for (const order of orders) {
      if (order.status !== 'SUBMITTED') continue;
      if (seenOrders.has(order.id)) continue;

      seenOrders.add(order.id);
      updatedStorage = true;

      // Alert on any round arriving live after mount, or recently submitted within 90s before switching to KitchenPage
      if (order.createdAtMs >= recentCutoffMs) {
        hasNewStaffOrder = true;
        pushToast({
          id: `ord_${order.id}`,
          title: `New Order Round · ${order.tableLabel}`,
          detail: `${order.orderNumber} (Round ${order.roundNumber}, ${order.itemCount} item${order.itemCount === 1 ? '' : 's'}) from ${order.source}`,
          variant: order.source === 'QR' ? 'QR' : 'ORDER',
        });
      }
    }

    if (updatedStorage) {
      saveSeenIds(orderStorageKey, seenOrders);
    }
    if (hasNewStaffOrder && soundEnabled) {
      playNewOrderChime('STAFF');
    }
  }, [activeRestaurantId, orders, soundEnabled]);

  useEffect(() => {
    if (!activeRestaurantId) return;
    const qrStorageKey = `bhatti_kitchen_seen_qr_${activeRestaurantId}`;
    const seenQr = loadSeenIds(qrStorageKey);
    const recentCutoffMs = mountedAtRef.current - 90_000;

    let hasNewQr = false;
    let updatedStorage = false;

    for (const qr of qrOrders) {
      if (qr.status !== 'PENDING') continue;
      if (seenQr.has(qr.id)) continue;

      seenQr.add(qr.id);
      updatedStorage = true;

      if (qr.createdAtMs >= recentCutoffMs) {
        hasNewQr = true;
        pushToast({
          id: `qr_${qr.id}`,
          title: `Incoming Table QR Order · ${qr.tableLabel}`,
          detail: `${qr.itemsSummary.reduce((sum, i) => sum + i.qty, 0)} item(s) waiting for kitchen confirmation`,
          variant: 'QR',
        });
      }
    }

    if (updatedStorage) {
      saveSeenIds(qrStorageKey, seenQr);
    }
    if (hasNewQr && soundEnabled) {
      playNewOrderChime('QR');
    }
  }, [activeRestaurantId, qrOrders, soundEnabled]);

  const toggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    try {
      localStorage.setItem('bhatti_kitchen_sound_enabled', String(next));
    } catch {
      // ignore
    }
    if (next) {
      unlockKitchenAudio();
      playNewOrderChime('STAFF');
    }
  };

  const handleTestAlert = () => {
    unlockKitchenAudio();
    if (soundEnabled) {
      playNewOrderChime('STAFF');
    }
    pushToast({
      id: `test_${Date.now()}`,
      title: 'Kitchen Alert Ready',
      detail: soundEnabled
        ? 'Audio chime & visual toast alerts are active for incoming rounds.'
        : 'Visual toast alerts are active (sound is currently muted).',
      variant: 'INFO',
    });
  };

  const actor = {
    uid: user?.uid || '',
    email: user?.email || '',
    role: role || 'KITCHEN_STAFF',
  };

  const pendingQrOrders = qrOrders.filter((q) => q.status === 'PENDING');
  const queueOrders = orders
    .filter((o) => o.status === 'SUBMITTED' || o.status === 'ACCEPTED')
    .sort((a, b) => a.createdAtMs - b.createdAtMs);
  const preparingOrders = orders
    .filter((o) => o.status === 'PREPARING')
    .sort((a, b) => a.createdAtMs - b.createdAtMs);
  const readyOrders = orders
    .filter((o) => o.status === 'READY')
    .sort((a, b) => (b.readyAtMs || b.updatedAtMs) - (a.readyAtMs || a.updatedAtMs));

  const handleAction = async (order: Order, target: OrderStatus, allowNegativeOverride = false) => {
    if (!activeRestaurantId || !config) return;
    unlockKitchenAudio();
    setBusyOrderId(order.id);
    setErrorMsg(null);
    try {
      await transitionOrderStatus({
        restaurantId: activeRestaurantId,
        config,
        orderId: order.id,
        targetStatus: target,
        actor,
        allowNegativeOverride,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update order status.';
      if (msg.startsWith('Shortage:') && config.allowNegativeStockOverride && !allowNegativeOverride) {
        setOverrideConfirmOrder({ order, msg });
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleAcceptQr = async (qrId: string) => {
    if (!activeRestaurantId || !config) return;
    const qrOrder = pendingQrOrders.find((q) => q.id === qrId);
    if (!qrOrder) return;
    setBusyOrderId(qrId);
    setErrorMsg(null);
    try {
      const menuMap: Record<string, { pricePaisa: number; name: string }> = {};
      menuItems.forEach((m) => {
        menuMap[m.id] = { pricePaisa: m.pricePaisa, name: m.name };
      });
      await acceptQrOrderIntoKitchen({
        restaurantId: activeRestaurantId,
        config,
        qrOrder,
        actor,
        menuItemsById: menuMap,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to accept QR order.');
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleRecordWastage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRestaurantId || !wasteIngredientId) return;
    setErrorMsg(null);
    try {
      await recordWastageOrAdjustment({
        restaurantId: activeRestaurantId,
        ingredientId: wasteIngredientId,
        type: 'WASTAGE',
        deltaQty: Number(wasteQty),
        unit: wasteUnit,
        reason: wasteReason,
        actor,
      });
      setShowWastageModal(false);
      setWasteReason('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to record wastage.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Kitchen Display</h1>
          <p className="text-sm text-slate-500">
            Chronological order queue · Real-time sync with counter
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={toggleSound}
            aria-pressed={soundEnabled}
            className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition-colors ${
              soundEnabled
                ? 'border-emerald-300 bg-emerald-50 text-[#0F6E56]'
                : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            <span>{soundEnabled ? 'Sound On' : 'Sound Muted'}</span>
          </button>
          <button
            type="button"
            onClick={handleTestAlert}
            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <BellRing className="w-4 h-4 text-[#0F6E56]" />
            <span>Test Alert</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (!wasteIngredientId && ingredients[0]) {
                setWasteIngredientId(ingredients[0].id);
                setWasteUnit(ingredients[0].baseUnit);
              }
              setShowWastageModal(true);
            }}
            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
          >
            <PackageMinus className="w-4 h-4 text-amber-700" />
            <span>Log Wastage</span>
          </button>
        </div>
      </div>

      {/* Live Toast Notifications for Incoming Order Rounds & QR Orders */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          role="status"
          data-testid="kitchen-toast-stack"
          className="space-y-2"
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`rounded-2xl border p-3.5 flex items-center justify-between gap-3 shadow-xs ${
                t.variant === 'QR'
                  ? 'bg-amber-50 border-amber-300 text-amber-950'
                  : t.variant === 'ORDER'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                  : 'bg-white border-slate-200 text-slate-900'
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <BellRing className="w-4 h-4 shrink-0 mt-0.5 text-[#0F6E56]" />
                <div className="min-w-0">
                  <div className="text-sm font-bold truncate">{t.title}</div>
                  <div className="text-xs opacity-90">{t.detail}</div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {t.variant !== 'INFO' && tab !== 'QUEUE' && (
                  <button
                    type="button"
                    onClick={() => setTab('QUEUE')}
                    className="min-h-[34px] px-2.5 rounded-lg bg-[#0F6E56] text-white text-xs font-semibold"
                  >
                    View Queue
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Dismiss notification"
                  onClick={() => setToasts((prev) => prev.filter((item) => item.id !== t.id))}
                  className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg hover:bg-black/5"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {errorMsg && (
        <div role="alert" className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-900 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Incoming Customer QR Orders */}
      {pendingQrOrders.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-bold text-amber-900">
            Incoming Customer QR Orders ({pendingQrOrders.length})
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {pendingQrOrders.map((qr) => (
              <div key={qr.id} className="bg-amber-50 border border-amber-300 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900">{qr.tableLabel} · QR Order</span>
                  <span className="text-xs font-mono text-amber-900">{formatKathmanduTime(qr.createdAtMs)}</span>
                </div>
                <ul className="text-sm space-y-1">
                  {qr.itemsSummary.map((item, idx) => (
                    <li key={idx}>
                      <span className="font-mono font-bold">{item.qty}×</span> {item.name}
                      {item.modifierSummary ? ` (${item.modifierSummary})` : ''}
                      {item.notes ? ` — ${item.notes}` : ''}
                    </li>
                  ))}
                </ul>
                {qr.specialInstructions && (
                  <p className="text-xs text-amber-950">Note: {qr.specialInstructions}</p>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busyOrderId === qr.id}
                    onClick={() => void handleAcceptQr(qr.id)}
                    className="flex-1 min-h-[48px] rounded-xl bg-[#0F6E56] text-white text-sm font-bold hover:bg-[#0c5945]"
                  >
                    Accept to Queue
                  </button>
                  <button
                    type="button"
                    disabled={busyOrderId === qr.id}
                    onClick={() => activeRestaurantId && void rejectQrOrder(activeRestaurantId, qr.id)}
                    className="min-h-[48px] px-4 rounded-xl border border-red-300 text-red-800 text-xs font-semibold bg-white hover:bg-red-50"
                  >
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 4 Large Touch Tabs */}
      <div className="grid grid-cols-4 gap-1.5 p-1 bg-slate-200/70 rounded-xl" role="tablist">
        {(
          [
            { id: 'QUEUE', label: `Queue (${queueOrders.length})` },
            { id: 'PREPARING', label: `Cooking (${preparingOrders.length})` },
            { id: 'READY', label: `Ready (${readyOrders.length})` },
            { id: 'AVAILABILITY', label: '86 / Stock' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`min-h-[44px] px-2 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap truncate ${
              tab === item.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {tab === 'QUEUE' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {queueOrders.length === 0 ? (
            <div className="col-span-full bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
              No incoming or accepted orders waiting in queue.
            </div>
          ) : (
            queueOrders.map((o) => (
              <KitchenTicketCard
                key={o.id}
                order={o}
                restaurantId={activeRestaurantId || ''}
                nowMs={nowMs}
                busyOrderId={busyOrderId}
                onAction={(ord, target) => void handleAction(ord, target)}
              />
            ))
          )}
        </div>
      )}

      {tab === 'PREPARING' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {preparingOrders.length === 0 ? (
            <div className="col-span-full bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
              No dishes currently cooking.
            </div>
          ) : (
            preparingOrders.map((o) => (
              <KitchenTicketCard
                key={o.id}
                order={o}
                restaurantId={activeRestaurantId || ''}
                nowMs={nowMs}
                busyOrderId={busyOrderId}
                onAction={(ord, target) => void handleAction(ord, target)}
              />
            ))
          )}
        </div>
      )}

      {tab === 'READY' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {readyOrders.length === 0 ? (
            <div className="col-span-full bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
              No ready orders awaiting pickup.
            </div>
          ) : (
            readyOrders.map((o) => (
              <KitchenTicketCard
                key={o.id}
                order={o}
                restaurantId={activeRestaurantId || ''}
                nowMs={nowMs}
                busyOrderId={busyOrderId}
                onAction={(ord, target) => void handleAction(ord, target)}
              />
            ))
          )}
        </div>
      )}

      {tab === 'AVAILABILITY' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <h2 className="text-base font-bold text-slate-900">Menu Availability (Tap to 86)</h2>
            <div className="divide-y divide-slate-100">
              {menuItems.map((item) => (
                <div key={item.id} className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{item.name}</div>
                    <div className="text-xs text-slate-500">
                      {item.available ? 'Available for ordering' : 'Marked Unavailable'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      activeRestaurantId && void toggleMenuItemAvailability(activeRestaurantId, item.id, !item.available)
                    }
                    className={`min-h-[44px] px-4 rounded-xl text-xs font-semibold transition-colors ${
                      item.available
                        ? 'bg-emerald-50 border border-emerald-300 text-[#0F6E56]'
                        : 'bg-red-50 border border-red-300 text-red-800'
                    }`}
                  >
                    {item.available ? 'Available' : 'Unavailable'}
                  </button>
                </div>
              ))}
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <h2 className="text-base font-bold text-slate-900">Ingredient Availability</h2>
            <div className="divide-y divide-slate-100">
              {ingredients.map((ing) => {
                const avail = getAvailableBaseQty(ing);
                const low = avail <= ing.minThresholdBaseQty;
                return (
                  <div key={ing.id} className="py-2.5 flex items-center justify-between text-sm">
                    <span className="font-medium text-slate-900">{ing.name}</span>
                    <span className={`font-mono tabular-nums font-semibold ${low ? 'text-red-700' : 'text-slate-700'}`}>
                      {formatBaseQty(avail, ing.displayUnit)} avail
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* Negative Stock Override Confirmation Modal */}
      {overrideConfirmOrder && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Confirm stock override">
          <div className="w-full max-w-sm bg-white rounded-2xl p-6 space-y-4">
            <h3 className="text-lg font-bold text-slate-900">Low Software Stock Warning</h3>
            <p className="text-sm text-slate-600">{overrideConfirmOrder.msg}</p>
            <p className="text-xs text-slate-500">
              Restaurant settings allow an audited override if physical stock is on hand.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setOverrideConfirmOrder(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = overrideConfirmOrder.order;
                  setOverrideConfirmOrder(null);
                  void handleAction(target, 'ACCEPTED', true);
                }}
                className="flex-1 min-h-[44px] rounded-xl bg-amber-700 text-white text-sm font-semibold"
              >
                Override &amp; Accept
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Kitchen Wastage Modal */}
      {showWastageModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-label="Record kitchen wastage">
          <form onSubmit={handleRecordWastage} className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">Record Kitchen Wastage</h3>
              <button type="button" onClick={() => setShowWastageModal(false)} aria-label="Close" className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label htmlFor="waste-ing" className="block text-xs font-medium text-slate-700 mb-1">Ingredient</label>
              <select
                id="waste-ing"
                value={wasteIngredientId}
                onChange={(e) => {
                  const chosen = ingredients.find((i) => i.id === e.target.value);
                  setWasteIngredientId(e.target.value);
                  if (chosen) setWasteUnit(chosen.baseUnit);
                }}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
              >
                {ingredients.map((i) => (
                  <option key={i.id} value={i.id}>{i.name} ({i.baseUnit})</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="waste-qty" className="block text-xs font-medium text-slate-700 mb-1">Quantity</label>
                <input
                  id="waste-qty"
                  type="number"
                  step="any"
                  min="0.01"
                  required
                  value={wasteQty}
                  onChange={(e) => setWasteQty(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                />
              </div>
              <div>
                <label htmlFor="waste-unit" className="block text-xs font-medium text-slate-700 mb-1">Unit</label>
                <select
                  id="waste-unit"
                  value={wasteUnit}
                  onChange={(e) => setWasteUnit(e.target.value as MeasurementUnit)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
                >
                  <option value="g">g</option>
                  <option value="kg">kg</option>
                  <option value="ml">ml</option>
                  <option value="l">l</option>
                  <option value="pcs">pcs</option>
                </select>
              </div>
            </div>
            <div>
              <label htmlFor="waste-reason" className="block text-xs font-medium text-slate-700 mb-1">Reason</label>
              <input
                id="waste-reason"
                type="text"
                required
                value={wasteReason}
                onChange={(e) => setWasteReason(e.target.value)}
                placeholder="e.g., Spoiled batch, burnt pan"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <button
              type="submit"
              className="w-full min-h-[48px] rounded-xl bg-amber-700 text-white text-sm font-semibold hover:bg-amber-800"
            >
              Save Wastage Entry
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
