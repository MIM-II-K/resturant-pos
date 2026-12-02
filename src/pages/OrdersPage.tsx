import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Minus,
  Plus,
  RotateCw,
  Search,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useOrderItemsList, useRestaurant } from '../context/RestaurantContext';
import { DishImage } from '../components/DishImage';
import { calculateConsolidatedBill, paisaToNprString } from '../domain/money';
import { createIdempotencyKey } from '../domain/orders';
import { formatKathmanduTime } from '../domain/time';
import {
  submitStaffOrderRound,
  transitionOrderStatus,
  type DraftOrderLineInput,
} from '../services/restaurantService';
import type { MenuItem, MenuModifier, Order } from '../domain/types';

interface OrdersPageProps {
  initialTableId?: string;
}

const OrderCard: React.FC<{
  order: Order;
  restaurantId: string;
  onServe: (orderId: string) => void;
  onComplete: (orderId: string) => void;
  onCancelClick: (order: Order) => void;
}> = ({ order, restaurantId, onServe, onComplete, onCancelClick }) => {
  const items = useOrderItemsList(restaurantId, order.id);

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-sm font-bold text-slate-900">
            {order.tableLabel} · Round {order.roundNumber}
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
            {order.orderNumber} · {formatKathmanduTime(order.createdAtMs)} · {order.source}
          </div>
        </div>
        <div className="text-right">
          <span
            className={`text-xs font-semibold ${
              order.status === 'READY'
                ? 'text-[#0F6E56]'
                : order.status === 'CANCELLED'
                ? 'text-red-700'
                : order.status === 'PREPARING'
                ? 'text-amber-700'
                : 'text-slate-700'
            }`}
          >
            {order.status}
          </span>
          <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
            {paisaToNprString(order.subtotalPaisa)}
          </div>
        </div>
      </div>

      {items.length > 0 && (
        <ul className="border-t border-slate-100 pt-2 space-y-1 text-xs text-slate-700">
          {items.map((item) => (
            <li key={item.id} className="flex justify-between gap-2">
              <span>
                <strong className="font-mono">{item.qty}×</strong> {item.name}
                {item.modifierSummary ? <span className="text-slate-500"> ({item.modifierSummary})</span> : null}
                {item.notes ? <span className="text-amber-700"> — {item.notes}</span> : null}
              </span>
              <span className="font-mono tabular-nums shrink-0">{paisaToNprString(item.lineTotalPaisa)}</span>
            </li>
          ))}
        </ul>
      )}

      {order.specialInstructions && (
        <p className="text-xs text-amber-800 bg-amber-50 rounded-lg px-2.5 py-1.5">
          Note: {order.specialInstructions}
        </p>
      )}
      {order.cancelReason && (
        <p className="text-xs text-red-800 bg-red-50 rounded-lg px-2.5 py-1.5">
          Cancelled: {order.cancelReason}
        </p>
      )}

      {order.status !== 'CANCELLED' && order.status !== 'COMPLETED' && (
        <div className="flex gap-2 pt-1">
          {order.status === 'READY' && (
            <button
              type="button"
              onClick={() => onServe(order.id)}
              className="flex-1 min-h-[44px] rounded-xl bg-[#0F6E56] text-white text-xs font-semibold hover:bg-[#0c5945]"
            >
              Mark Served
            </button>
          )}
          {order.status === 'SERVED' && (
            <button
              type="button"
              onClick={() => onComplete(order.id)}
              className="flex-1 min-h-[44px] rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
            >
              Complete Round
            </button>
          )}
          {['SUBMITTED', 'ACCEPTED', 'PREPARING'].includes(order.status) && (
            <button
              type="button"
              onClick={() => onCancelClick(order)}
              className="min-h-[44px] px-3.5 rounded-xl border border-red-200 text-red-700 text-xs font-medium hover:bg-red-50"
            >
              Cancel Round
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export const OrdersPage: React.FC<OrdersPageProps> = ({ initialTableId }) => {
  const { activeRestaurantId, config, user, role, tables, sessions, categories, menuItems, orders } = useRestaurant();

  const [selectedTableId, setSelectedTableId] = useState<string>(initialTableId || tables[0]?.id || 'table_1');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [roundFilter, setRoundFilter] = useState<'TABLE' | 'ALL'>('TABLE');

  // Per-table draft state so switching tables preserves uncommitted rounds safely
  const [draftsByTable, setDraftsByTable] = useState<Record<string, Record<string, DraftOrderLineInput>>>({});
  const [instructionsByTable, setInstructionsByTable] = useState<Record<string, string>>({});
  const [guestCountsByTable, setGuestCountsByTable] = useState<Record<string, number>>({});
  const [idempotencyByTable, setIdempotencyByTable] = useState<Record<string, string>>({});

  const [submittingState, setSubmittingState] = useState<'IDLE' | 'PENDING' | 'CONFIRMED' | 'FAILED'>('IDLE');
  const [submitMessage, setSubmitMessage] = useState<string>('');
  const [modifierModalItem, setModifierModalItem] = useState<MenuItem | null>(null);
  const [chosenModifiers, setChosenModifiers] = useState<MenuModifier[]>([]);
  const [itemNote, setItemNote] = useState('');
  const [cancelModalOrder, setCancelModalOrder] = useState<Order | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  // Keep selectedTableId aligned when navigating from TablesPage or when tables load
  useEffect(() => {
    if (initialTableId) {
      setSelectedTableId(initialTableId);
    }
  }, [initialTableId]);

  useEffect(() => {
    if (tables.length > 0 && !tables.some((t) => t.id === selectedTableId)) {
      setSelectedTableId(tables[0].id);
    }
  }, [tables, selectedTableId]);

  const activeTable = tables.find((t) => t.id === selectedTableId) || tables[0];
  const currentTableKey = activeTable?.id || selectedTableId;
  const activeSession = activeTable?.activeSessionId
    ? sessions.find((s) => s.id === activeTable.activeSessionId)
    : undefined;

  const draftLines = useMemo(
    () => draftsByTable[currentTableKey] || {},
    [draftsByTable, currentTableKey],
  );
  const specialInstructions = instructionsByTable[currentTableKey] || '';
  const newSessionGuestCount = guestCountsByTable[currentTableKey] ?? 2;
  const idempotencyKey = useMemo(
    () => idempotencyByTable[currentTableKey] || createIdempotencyKey(`ord_${currentTableKey}`),
    [idempotencyByTable, currentTableKey],
  );

  useEffect(() => {
    if (!idempotencyByTable[currentTableKey]) {
      setIdempotencyByTable((prev) =>
        prev[currentTableKey]
          ? prev
          : { ...prev, [currentTableKey]: createIdempotencyKey(`ord_${currentTableKey}`) },
      );
    }
  }, [currentTableKey, idempotencyByTable]);

  const filteredMenu = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return menuItems.filter((item) => {
      const catMatch = selectedCategory === 'ALL' || item.categoryId === selectedCategory;
      const searchMatch =
        !q ||
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q);
      return catMatch && searchMatch;
    });
  }, [menuItems, selectedCategory, searchQuery]);

  const draftArray = Object.values(draftLines);
  const draftCount = draftArray.reduce((sum, l) => sum + l.qty, 0);
  const draftSubtotal = draftArray.reduce(
    (sum, l) => sum + (l.unitPricePaisa + l.modifiers.reduce((m, x) => m + x.pricePaisa, 0)) * l.qty,
    0,
  );

  const nextRoundNumber = activeSession ? activeSession.roundCount + 1 : 1;

  const projectedBill = useMemo(() => {
    if (!config) return null;
    const baseSubtotal = (activeSession?.subtotalPaisa || 0) + draftSubtotal;
    return calculateConsolidatedBill({
      subtotalPaisa: baseSubtotal,
      discountPaisa: activeSession?.discountPaisa || 0,
      serviceChargeBps: config.serviceChargeBps,
      vatRateBps: config.vatRateBps,
      pricesIncludeVat: config.pricesIncludeVat,
      roundCashToRupee: config.roundCashToRupee,
    });
  }, [config, activeSession, draftSubtotal]);

  const tableSessionOrders = useMemo(() => {
    if (!activeTable) return [];
    if (activeSession) {
      return orders
        .filter((o) => o.sessionId === activeSession.id)
        .sort((a, b) => b.roundNumber - a.roundNumber);
    }
    return [];
  }, [activeTable, activeSession, orders]);

  const adjustItemQty = (item: MenuItem, delta: number, modifiers: MenuModifier[] = [], notes = '') => {
    const lineKey = `${item.id}::${modifiers.map((m) => m.id).sort().join(',')}::${notes.trim()}`;
    adjustLineByKey(lineKey, delta, {
      menuItemId: item.id,
      name: item.name,
      unitPricePaisa: item.pricePaisa,
      modifiers,
      notes: notes.trim() || undefined,
    });
  };

  const adjustLineByKey = (
    lineKey: string,
    delta: number,
    seed?: Omit<DraftOrderLineInput, 'qty'>,
  ) => {
    setDraftsByTable((prev) => {
      const tableDraft = prev[currentTableKey] || {};
      const existing = tableDraft[lineKey];
      const nextQty = (existing?.qty || 0) + delta;

      if (nextQty <= 0) {
        const nextTableDraft = { ...tableDraft };
        delete nextTableDraft[lineKey];
        return { ...prev, [currentTableKey]: nextTableDraft };
      }

      if (!existing && !seed) return prev;
      return {
        ...prev,
        [currentTableKey]: {
          ...tableDraft,
          [lineKey]: existing
            ? { ...existing, qty: nextQty }
            : {
                menuItemId: seed!.menuItemId,
                name: seed!.name,
                qty: nextQty,
                unitPricePaisa: seed!.unitPricePaisa,
                modifiers: seed!.modifiers,
                notes: seed!.notes,
              },
        },
      };
    });

    if (submittingState === 'CONFIRMED' || submittingState === 'FAILED') {
      setSubmittingState('IDLE');
    }
  };

  const clearCurrentDraft = () => {
    setDraftsByTable((prev) => ({ ...prev, [currentTableKey]: {} }));
    setInstructionsByTable((prev) => ({ ...prev, [currentTableKey]: '' }));
  };

  const getSimpleItemQty = (itemId: string): number => {
    return Object.entries(draftLines)
      .filter(([, line]) => line.menuItemId === itemId)
      .reduce((sum, [, line]) => sum + line.qty, 0);
  };

  const handleSubmitOrder = async () => {
    if (!activeRestaurantId || !config || !activeTable || draftArray.length === 0) return;
    if (activeTable.status === 'CLOSED' || activeSession?.status === 'CLOSED') {
      setSubmittingState('FAILED');
      setSubmitMessage('This table or session is closed. Reopen it from Tables first.');
      return;
    }

    setSubmittingState('PENDING');
    setSubmitMessage(`Sending Round ${nextRoundNumber} to kitchen…`);
    try {
      const res = await submitStaffOrderRound({
        restaurantId: activeRestaurantId,
        config,
        tableId: activeTable.id,
        existingSessionId: activeSession?.id,
        customerCount: activeSession ? activeSession.customerCount : newSessionGuestCount,
        lines: draftArray,
        specialInstructions,
        idempotencyKey,
        actor: {
          uid: user?.uid || '',
          email: user?.email || '',
          role: role || 'OWNER',
        },
      });
      setSubmittingState('CONFIRMED');
      setSubmitMessage(
        res.deduplicated
          ? 'Duplicate tap safely deduplicated — order already recorded.'
          : `${res.orderNumber || 'Order'} (Round ${nextRoundNumber}) sent to kitchen for ${activeTable.label}.`,
      );
      clearCurrentDraft();
      setIdempotencyByTable((prev) => ({
        ...prev,
        [currentTableKey]: createIdempotencyKey(`ord_${currentTableKey}`),
      }));
    } catch (err) {
      setSubmittingState('FAILED');
      setSubmitMessage(err instanceof Error ? err.message : 'Order failed to save. Tap Retry.');
    }
  };

  const handleTransition = async (
    orderId: string,
    targetStatus: 'SERVED' | 'COMPLETED' | 'CANCELLED',
    reason?: string,
  ) => {
    if (!activeRestaurantId || !config) return;
    try {
      await transitionOrderStatus({
        restaurantId: activeRestaurantId,
        config,
        orderId,
        targetStatus,
        cancelReason: reason,
        actor: {
          uid: user?.uid || '',
          email: user?.email || '',
          role: role || 'OWNER',
        },
      });
    } catch (err) {
      setSubmittingState('FAILED');
      setSubmitMessage(err instanceof Error ? err.message : 'Failed to update order round status.');
    }
  };

  const visibleOrders =
    roundFilter === 'TABLE' && activeTable
      ? activeSession
        ? tableSessionOrders
        : orders.filter((o) => o.tableId === activeTable.id).slice(0, 10)
      : orders.slice(0, 15);

  const sessionBlocked = activeTable?.status === 'CLOSED' || activeSession?.status === 'CLOSED';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Order Entry &amp; Rounds</h1>
          <p className="text-sm text-slate-500">
            Select a table and append new items to its active dining session as Round {nextRoundNumber}.
          </p>
        </div>
        <div className="min-w-[230px]">
          <label htmlFor="order-table-select" className="sr-only">
            Select Table
          </label>
          <select
            id="order-table-select"
            value={activeTable?.id || ''}
            onChange={(e) => {
              setSelectedTableId(e.target.value);
              setSubmittingState('IDLE');
            }}
            className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-semibold text-slate-900"
          >
            {tables.map((t) => {
              const s = sessions.find((x) => x.id === t.activeSessionId);
              const pendingDraftCount = Object.values(draftsByTable[t.id] || {}).reduce((acc, l) => acc + l.qty, 0);
              const draftBadge = pendingDraftCount > 0 ? ` · ${pendingDraftCount} queued` : '';
              return (
                <option key={t.id} value={t.id}>
                  {t.label}{' '}
                  {s
                    ? `(Round ${s.roundCount + 1} · ${paisaToNprString(s.grandTotalPaisa)})`
                    : '(Available · Round 1)'}
                  {draftBadge}
                </option>
              );
            })}
          </select>
        </div>
      </div>

      {/* Active Table Session Banner */}
      {activeTable && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-slate-900">{activeTable.label}</span>
              <span
                className={`px-2 py-0.5 rounded-md text-xs font-semibold ${
                  activeSession?.status === 'BILL_REQUESTED'
                    ? 'bg-amber-50 text-amber-800'
                    : activeSession
                    ? 'bg-emerald-50 text-[#0F6E56]'
                    : 'bg-slate-100 text-slate-700'
                }`}
              >
                {activeSession?.status === 'BILL_REQUESTED'
                  ? 'Bill Requested (Still Open for Additions)'
                  : activeSession
                  ? `Active Session · ${activeSession.roundCount} ${
                      activeSession.roundCount === 1 ? 'Round' : 'Rounds'
                    } Sent`
                  : 'New Session · Ready for Round 1'}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              {activeSession
                ? `${activeSession.customerCount} guests seated · Current consolidated total ${paisaToNprString(
                    activeSession.grandTotalPaisa,
                  )}`
                : 'Submitting items will automatically seat this table and open Round 1.'}
            </p>
          </div>

          {!activeSession && (
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600">
                <Users className="w-3.5 h-3.5" />
                Guests:
              </span>
              <button
                type="button"
                aria-label="Decrease guests"
                onClick={() =>
                  setGuestCountsByTable((prev) => ({
                    ...prev,
                    [currentTableKey]: Math.max(1, newSessionGuestCount - 1),
                  }))
                }
                className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-300 text-sm font-semibold"
              >
                −
              </button>
              <span className="w-6 text-center font-mono text-sm font-bold">{newSessionGuestCount}</span>
              <button
                type="button"
                aria-label="Increase guests"
                onClick={() =>
                  setGuestCountsByTable((prev) => ({
                    ...prev,
                    [currentTableKey]: Math.min(40, newSessionGuestCount + 1),
                  }))
                }
                className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-300 text-sm font-semibold"
              >
                +
              </button>
            </div>
          )}
        </div>
      )}

      {/* Submission Status Banner */}
      {submittingState !== 'IDLE' && (
        <div
          role="status"
          className={`p-3.5 rounded-xl border text-sm flex items-center justify-between gap-3 ${
            submittingState === 'CONFIRMED'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : submittingState === 'FAILED'
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <span className="flex items-center gap-2 font-medium">
            {submittingState === 'CONFIRMED' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
            {submitMessage}
          </span>
          {submittingState === 'FAILED' && draftArray.length > 0 && (
            <button
              type="button"
              onClick={() => void handleSubmitOrder()}
              className="min-h-[36px] inline-flex items-center gap-1 rounded-lg bg-red-700 text-white px-3 text-xs font-semibold shrink-0"
            >
              <RotateCw className="w-3.5 h-3.5" />
              Retry
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Menu Picker */}
        <section className="lg:col-span-7 space-y-4">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search dishes, momos, thali, drinks…"
              aria-label="Search menu items"
              className="w-full min-h-[42px] pl-10 pr-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900"
            />
          </div>

          {/* Category Filter Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => setSelectedCategory('ALL')}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                selectedCategory === 'ALL'
                  ? 'bg-[#0F6E56] text-white'
                  : 'bg-white border border-slate-200 text-slate-700'
              }`}
            >
              All Items
            </button>
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  selectedCategory === cat.id
                    ? 'bg-[#0F6E56] text-white'
                    : 'bg-white border border-slate-200 text-slate-700'
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>

          {/* Menu Item Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {filteredMenu.map((item) => {
              const qty = getSimpleItemQty(item.id);
              return (
                <div
                  key={item.id}
                  className={`bg-white border rounded-2xl overflow-hidden flex flex-col justify-between ${
                    !item.available ? 'opacity-60 border-slate-200' : 'border-slate-200'
                  }`}
                >
                  <div>
                    <DishImage src={item.imageUrl} alt={item.name} className="w-full h-32 object-cover" />
                    <div className="p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-bold text-slate-900">{item.name}</h3>
                        <span className="text-sm font-bold font-mono tabular-nums text-[#0F6E56] shrink-0">
                          {paisaToNprString(item.pricePaisa)}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500 line-clamp-2">{item.description}</p>
                    </div>
                  </div>

                  <div className="px-3.5 pb-3.5 flex items-center justify-between gap-2">
                    {!item.available ? (
                      <span className="text-xs font-semibold text-red-700">Unavailable (86&apos;d)</span>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setModifierModalItem(item);
                            setChosenModifiers([]);
                            setItemNote('');
                          }}
                          className="min-h-[40px] px-2.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg"
                        >
                          + Note / Mod
                        </button>
                        <div className="flex items-center gap-1.5">
                          {qty > 0 && (
                            <button
                              type="button"
                              aria-label={`Remove one ${item.name}`}
                              onClick={() => adjustItemQty(item, -1)}
                              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-300 text-slate-800 hover:bg-slate-50"
                            >
                              <Minus className="w-4 h-4" />
                            </button>
                          )}
                          {qty > 0 && (
                            <span className="w-7 text-center font-mono text-sm font-bold tabular-nums">{qty}</span>
                          )}
                          <button
                            type="button"
                            aria-label={`Add ${item.name}`}
                            onClick={() => adjustItemQty(item, 1)}
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-[#0F6E56] text-white hover:bg-[#0c5945]"
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Right Draft Cart + Table Multi-Round History */}
        <section className="lg:col-span-5 space-y-5">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                Draft Round {nextRoundNumber} · {activeTable?.label}
              </h2>
              {draftArray.length > 0 && (
                <button
                  type="button"
                  onClick={clearCurrentDraft}
                  className="text-xs font-medium text-red-700 hover:underline inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear
                </button>
              )}
            </div>

            {draftArray.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                Tap + on menu items to append items into Round {nextRoundNumber} for {activeTable?.label}.
              </p>
            ) : (
              <div className="space-y-2.5">
                {Object.entries(draftLines).map(([key, line]) => {
                  const modPrice = line.modifiers.reduce((s, m) => s + m.pricePaisa, 0);
                  const lineTotal = (line.unitPricePaisa + modPrice) * line.qty;
                  return (
                    <div
                      key={key}
                      className="flex items-center justify-between gap-2 py-2 border-b border-slate-100 text-sm"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-slate-900 truncate">{line.name}</div>
                        {(line.modifiers.length > 0 || line.notes) && (
                          <div className="text-xs text-slate-500 truncate">
                            {line.modifiers.map((m) => m.name).join(', ')}
                            {line.notes ? ` · ${line.notes}` : ''}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          aria-label={`Decrease ${line.name}`}
                          onClick={() => adjustLineByKey(key, -1)}
                          className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="w-5 text-center font-mono text-xs font-bold tabular-nums">
                          {line.qty}
                        </span>
                        <button
                          type="button"
                          aria-label={`Increase ${line.name}`}
                          onClick={() => adjustLineByKey(key, 1)}
                          className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <span className="font-mono font-semibold tabular-nums shrink-0 min-w-[68px] text-right">
                        {paisaToNprString(lineTotal)}
                      </span>
                    </div>
                  );
                })}

                <div>
                  <label htmlFor="order-special-notes" className="block text-xs font-medium text-slate-600 mb-1">
                    Kitchen Instructions
                  </label>
                  <input
                    id="order-special-notes"
                    type="text"
                    value={specialInstructions}
                    onChange={(e) =>
                      setInstructionsByTable((prev) => ({
                        ...prev,
                        [currentTableKey]: e.target.value,
                      }))
                    }
                    placeholder="e.g., Less spicy, serve tea with starters"
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs"
                  />
                </div>

                <div className="space-y-1 pt-1">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium text-slate-600">
                      Round {nextRoundNumber} Subtotal ({draftCount} items)
                    </span>
                    <span className="text-lg font-bold font-mono tabular-nums text-slate-900">
                      {paisaToNprString(draftSubtotal)}
                    </span>
                  </div>
                  {projectedBill && (
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span>Projected Session Total (incl. service &amp; VAT)</span>
                      <span className="font-mono font-semibold tabular-nums text-slate-700">
                        {paisaToNprString(projectedBill.grandTotalPaisa)}
                      </span>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={submittingState === 'PENDING' || sessionBlocked}
                  onClick={() => void handleSubmitOrder()}
                  className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F6E56] text-white text-sm font-semibold hover:bg-[#0c5945] disabled:opacity-60"
                >
                  <Send className="w-4 h-4" />
                  <span>
                    {submittingState === 'PENDING'
                      ? 'Submitting…'
                      : `Send Round ${nextRoundNumber} to Kitchen`}
                  </span>
                </button>
              </div>
            )}
          </div>

          {/* Live Order Rounds Feed */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900">
                {roundFilter === 'TABLE' && activeTable
                  ? `${activeTable.label} Order Rounds`
                  : 'All Recent Order Rounds'}
              </h2>
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setRoundFilter('TABLE')}
                  className={`px-2.5 py-1 rounded-md font-semibold ${
                    roundFilter === 'TABLE' ? 'bg-[#0F6E56] text-white' : 'text-slate-600'
                  }`}
                >
                  This Table
                </button>
                <button
                  type="button"
                  onClick={() => setRoundFilter('ALL')}
                  className={`px-2.5 py-1 rounded-md font-semibold ${
                    roundFilter === 'ALL' ? 'bg-[#0F6E56] text-white' : 'text-slate-600'
                  }`}
                >
                  All Tables
                </button>
              </div>
            </div>

            {visibleOrders.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-5 text-xs text-slate-500 text-center">
                {roundFilter === 'TABLE' && activeTable
                  ? `No rounds submitted yet for ${activeTable.label}.`
                  : 'No order rounds submitted yet.'}
              </div>
            ) : (
              visibleOrders.map((order) => (
                <OrderCard
                  key={order.id}
                  order={order}
                  restaurantId={activeRestaurantId || ''}
                  onServe={(id) => void handleTransition(id, 'SERVED')}
                  onComplete={(id) => void handleTransition(id, 'COMPLETED')}
                  onCancelClick={(o) => {
                    setCancelReason('');
                    setCancelModalOrder(o);
                  }}
                />
              ))
            )}
          </div>
        </section>
      </div>

      {/* Modifier & Notes Modal */}
      {modifierModalItem && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Customize ${modifierModalItem.name}`}
        >
          <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">{modifierModalItem.name}</h3>
              <button
                type="button"
                onClick={() => setModifierModalItem(null)}
                aria-label="Close"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {modifierModalItem.modifiers.length > 0 && (
              <div className="space-y-2">
                <span className="block text-xs font-medium text-slate-700">Add-ons / Modifiers</span>
                {modifierModalItem.modifiers.map((mod) => {
                  const checked = chosenModifiers.some((m) => m.id === mod.id);
                  return (
                    <label
                      key={mod.id}
                      className="flex items-center justify-between p-3 rounded-xl border border-slate-200 cursor-pointer"
                    >
                      <span className="flex items-center gap-2.5 text-sm">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) setChosenModifiers((p) => [...p, mod]);
                            else setChosenModifiers((p) => p.filter((m) => m.id !== mod.id));
                          }}
                          className="w-4 h-4 accent-[#0F6E56]"
                        />
                        <span>{mod.name}</span>
                      </span>
                      <span className="font-mono text-xs text-slate-600">
                        +{paisaToNprString(mod.pricePaisa)}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
            <div>
              <label htmlFor="item-custom-note" className="block text-xs font-medium text-slate-700 mb-1">
                Item Note
              </label>
              <input
                id="item-custom-note"
                type="text"
                value={itemNote}
                onChange={(e) => setItemNote(e.target.value)}
                placeholder="e.g., Extra spicy achar, no onion"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                adjustItemQty(modifierModalItem, 1, chosenModifiers, itemNote);
                setModifierModalItem(null);
              }}
              className="w-full min-h-[48px] rounded-xl bg-[#0F6E56] text-white text-sm font-semibold hover:bg-[#0c5945]"
            >
              Add to Round {nextRoundNumber}
            </button>
          </div>
        </div>
      )}

      {/* Cancel Order Modal */}
      {cancelModalOrder && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Cancel order round"
        >
          <div className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">Cancel {cancelModalOrder.orderNumber}</h3>
              <button
                type="button"
                onClick={() => setCancelModalOrder(null)}
                aria-label="Close"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label htmlFor="cancel-reason" className="block text-xs font-medium text-slate-700 mb-1.5">
                Cancellation Reason (Releases unused stock reservations)
              </label>
              <input
                id="cancel-reason"
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="e.g., Guest changed mind before cooking"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <button
              type="button"
              disabled={cancelReason.trim().length < 3}
              onClick={() => {
                void handleTransition(cancelModalOrder.id, 'CANCELLED', cancelReason);
                setCancelModalOrder(null);
              }}
              className="w-full min-h-[48px] rounded-xl bg-red-700 text-white text-sm font-semibold hover:bg-red-800 disabled:opacity-50"
            >
              Confirm Cancellation
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
