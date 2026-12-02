import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  ClipboardList,
  Clock,
  QrCode,
  Receipt,
  RotateCcw,
  Users,
  X,
} from 'lucide-react';
import { useRestaurant } from '../context/RestaurantContext';
import { paisaToNprString } from '../domain/money';
import { formatKathmanduDateTime, getElapsedMinutes } from '../domain/time';
import {
  openTableSession,
  reopenTableSession,
  requestSessionBill,
  transferTableSession,
} from '../services/restaurantService';
import type { AppTab } from '../components/AppShell';
import type { Order, RestaurantTable, TableSession, TableStatus } from '../domain/types';

interface TablesPageProps {
  onNavigate: (tab: AppTab, tableId?: string) => void;
}

export type TableFilter = 'ALL' | 'AVAILABLE' | 'OCCUPIED' | 'BILL_REQUESTED';

export interface TableProps {
  table: RestaurantTable;
  session?: TableSession;
  sessionOrders: Order[];
  nowMs: number;
  qrOrderingEnabled: boolean;
  canTransfer: boolean;
  busy: boolean;
  onSeat: (table: RestaurantTable) => void;
  onAddRound: (tableId: string) => void;
  onRequestBill: (table: RestaurantTable) => void;
  onTransfer: (table: RestaurantTable) => void;
}

const STATUS_META: Record<
  TableStatus,
  { label: string; borderClass: string; badgeClass: string; dotClass: string }
> = {
  AVAILABLE: {
    label: 'Available',
    borderClass: 'border-slate-200',
    badgeClass: 'bg-slate-100 text-slate-700',
    dotClass: 'bg-slate-400',
  },
  OCCUPIED: {
    label: 'Occupied',
    borderClass: 'border-emerald-300',
    badgeClass: 'bg-emerald-50 text-[#0F6E56]',
    dotClass: 'bg-[#0F6E56]',
  },
  BILL_REQUESTED: {
    label: 'Bill Requested',
    borderClass: 'border-amber-300',
    badgeClass: 'bg-amber-50 text-amber-800',
    dotClass: 'bg-amber-500',
  },
  CLOSED: {
    label: 'Closed',
    borderClass: 'border-slate-200 opacity-70',
    badgeClass: 'bg-slate-200 text-slate-600',
    dotClass: 'bg-slate-500',
  },
};

export const Table: React.FC<TableProps> = ({
  table,
  session,
  sessionOrders,
  nowMs,
  qrOrderingEnabled,
  canTransfer,
  busy,
  onSeat,
  onAddRound,
  onRequestBill,
  onTransfer,
}) => {
  const effectiveStatus: TableStatus =
    session?.status === 'BILL_REQUESTED'
      ? 'BILL_REQUESTED'
      : session
      ? 'OCCUPIED'
      : table.status;
  const meta = STATUS_META[effectiveStatus] || STATUS_META.AVAILABLE;
  const latestOrder = sessionOrders[0];
  const seatedMinutes = session?.openedAtMs ? getElapsedMinutes(session.openedAtMs, nowMs) : 0;

  return (
    <article
      data-testid={`table-card-${table.tableNumber}`}
      className={`rounded-2xl border p-5 bg-white flex flex-col justify-between gap-4 transition-colors ${meta.borderClass}`}
    >
      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center font-mono text-sm font-bold shrink-0 ${
                effectiveStatus === 'OCCUPIED'
                  ? 'bg-[#0F6E56] text-white'
                  : effectiveStatus === 'BILL_REQUESTED'
                  ? 'bg-amber-600 text-white'
                  : 'bg-slate-100 text-slate-700'
              }`}
            >
              T{table.tableNumber}
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 leading-tight">{table.label}</h2>
              <div className="flex flex-wrap items-center gap-2 mt-1">
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-semibold ${meta.badgeClass}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${meta.dotClass}`} />
                  {meta.label}
                </span>
                <span className="text-xs text-slate-500">Seats {table.capacity}</span>
              </div>
            </div>
          </div>

          {session && (
            <div className="text-right">
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
                {paisaToNprString(session.grandTotalPaisa)}
              </div>
              <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                Due {paisaToNprString(session.outstandingPaisa)}
              </div>
            </div>
          )}
        </div>

        {session ? (
          <div className="mt-4 pt-3 border-t border-slate-100 space-y-1.5 text-xs text-slate-600">
            <div className="flex justify-between">
              <span>Party &amp; Rounds</span>
              <span className="font-medium text-slate-900">
                {session.customerCount} guests · {session.roundCount}{' '}
                {session.roundCount === 1 ? 'round' : 'rounds'}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Latest Kitchen Status</span>
              <span className="font-medium text-slate-900">
                {latestOrder ? `${latestOrder.orderNumber} (${latestOrder.status})` : 'No rounds yet'}
              </span>
            </div>
            <div className="flex justify-between items-center">
              <span>Seated Duration</span>
              <span className="inline-flex items-center gap-1 font-mono text-slate-700">
                <Clock className="w-3 h-3" />
                {seatedMinutes}m
              </span>
            </div>
          </div>
        ) : (
          <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <span>
              {effectiveStatus === 'CLOSED'
                ? 'Table temporarily closed.'
                : 'Ready to seat guests or accept a QR order.'}
            </span>
            {qrOrderingEnabled && effectiveStatus === 'AVAILABLE' && (
              <span className="inline-flex items-center gap-1 text-slate-400 shrink-0" title="Table QR ready">
                <QrCode className="w-3.5 h-3.5" />
                QR
              </span>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {!session ? (
          <button
            type="button"
            disabled={effectiveStatus === 'CLOSED' || busy}
            onClick={() => onSeat(table)}
            className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F6E56] text-white text-sm font-semibold px-4 hover:bg-[#0c5945] transition-colors disabled:opacity-50"
          >
            <Users className="w-4 h-4" />
            <span>Seat Guests</span>
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={() => onAddRound(table.id)}
              className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0F6E56] text-white text-xs font-semibold px-3 hover:bg-[#0c5945]"
            >
              <ClipboardList className="w-4 h-4" />
              <span>Add Round</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onRequestBill(table)}
              className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs font-semibold px-3 hover:bg-slate-50 disabled:opacity-60"
            >
              <Receipt className="w-4 h-4" />
              <span>{effectiveStatus === 'BILL_REQUESTED' ? 'Settle Bill' : 'Bill & Pay'}</span>
            </button>
            <button
              type="button"
              disabled={!canTransfer || busy}
              onClick={() => onTransfer(table)}
              aria-label={`Transfer ${table.label}`}
              title="Transfer table"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              <ArrowRightLeft className="w-4 h-4" />
            </button>
          </>
        )}
      </div>
    </article>
  );
};

export const TablesPage: React.FC<TablesPageProps> = ({ onNavigate }) => {
  const { activeRestaurantId, config, user, role, tables, sessions, orders } = useRestaurant();
  const [statusFilter, setStatusFilter] = useState<TableFilter>('ALL');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [selectedTable, setSelectedTable] = useState<RestaurantTable | null>(null);
  const [guestCount, setGuestCount] = useState(2);
  const [transferTargetId, setTransferTargetId] = useState('');
  const [showTransferModal, setShowTransferModal] = useState<RestaurantTable | null>(null);
  const [reopenTarget, setReopenTarget] = useState<TableSession | null>(null);
  const [reopenReason, setReopenReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'ok'; msg: string } | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const actor = {
    uid: user?.uid || '',
    email: user?.email || '',
    role: role || 'OWNER',
  };

  const sessionById = useMemo(() => {
    const map = new Map<string, TableSession>();
    for (const s of sessions) map.set(s.id, s);
    return map;
  }, [sessions]);

  const tableSummary = useMemo(() => {
    let available = 0;
    let occupied = 0;
    let billRequested = 0;

    for (const t of tables) {
      const s = t.activeSessionId ? sessionById.get(t.activeSessionId) : undefined;
      const effStatus: TableStatus =
        s?.status === 'BILL_REQUESTED' ? 'BILL_REQUESTED' : s ? 'OCCUPIED' : t.status;
      if (effStatus === 'AVAILABLE') available += 1;
      else if (effStatus === 'OCCUPIED') occupied += 1;
      else if (effStatus === 'BILL_REQUESTED') billRequested += 1;
    }

    return {
      total: tables.length,
      available,
      occupied,
      billRequested,
    };
  }, [tables, sessionById]);

  const filteredTables = useMemo(() => {
    if (statusFilter === 'ALL') return tables;
    return tables.filter((t) => {
      const s = t.activeSessionId ? sessionById.get(t.activeSessionId) : undefined;
      const effStatus: TableStatus =
        s?.status === 'BILL_REQUESTED' ? 'BILL_REQUESTED' : s ? 'OCCUPIED' : t.status;
      return effStatus === statusFilter;
    });
  }, [tables, sessionById, statusFilter]);

  const availableTables = useMemo(
    () => tables.filter((t) => t.status === 'AVAILABLE' && !t.activeSessionId),
    [tables],
  );

  const handleOpenSession = async () => {
    if (!activeRestaurantId || !selectedTable) return;
    setBusy(true);
    setFeedback(null);
    try {
      await openTableSession(activeRestaurantId, selectedTable.id, guestCount, actor);
      setFeedback({ type: 'ok', msg: `Opened continuous dining session for ${selectedTable.label}.` });
      const tableId = selectedTable.id;
      setSelectedTable(null);
      onNavigate('orders', tableId);
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Failed to open session.' });
    } finally {
      setBusy(false);
    }
  };

  const handleTransfer = async () => {
    if (!activeRestaurantId || !showTransferModal || !transferTargetId) return;
    setBusy(true);
    setFeedback(null);
    try {
      await transferTableSession(activeRestaurantId, showTransferModal.id, transferTargetId, actor);
      setFeedback({ type: 'ok', msg: 'Session transferred successfully.' });
      setShowTransferModal(null);
      setTransferTargetId('');
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Transfer failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRequestBill = async (table: RestaurantTable) => {
    if (!activeRestaurantId || !table.activeSessionId) return;
    setBusy(true);
    setFeedback(null);
    try {
      await requestSessionBill(activeRestaurantId, table.activeSessionId, table.id);
      onNavigate('billing', table.activeSessionId);
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Could not request bill.' });
    } finally {
      setBusy(false);
    }
  };

  const handleReopenSession = async () => {
    if (!activeRestaurantId || !reopenTarget) return;
    setBusy(true);
    setFeedback(null);
    try {
      await reopenTableSession(activeRestaurantId, reopenTarget.id, actor, reopenReason);
      setFeedback({ type: 'ok', msg: `Reopened ${reopenTarget.tableLabel} session.` });
      setReopenTarget(null);
      setReopenReason('');
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Could not reopen session.' });
    } finally {
      setBusy(false);
    }
  };

  const closedSessions = sessions.filter((s) => s.status === 'CLOSED').slice(0, 12);

  const filterButtons: { key: TableFilter; label: string; count: number }[] = [
    { key: 'ALL', label: 'All Tables', count: tableSummary.total },
    { key: 'AVAILABLE', label: 'Available', count: tableSummary.available },
    { key: 'OCCUPIED', label: 'Occupied', count: tableSummary.occupied },
    { key: 'BILL_REQUESTED', label: 'Bill Requested', count: tableSummary.billRequested },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Dining Tables</h1>
          <p className="text-sm text-slate-500">
            Monitor all {tableSummary.total || 5} dining tables across available, occupied, and bill-requested states.
          </p>
        </div>

        {/* Status Filter Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {filterButtons.map((btn) => (
            <button
              key={btn.key}
              type="button"
              onClick={() => setStatusFilter(btn.key)}
              className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                statusFilter === btn.key
                  ? 'bg-[#0F6E56] text-white'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {btn.label} ({btn.count})
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`p-3.5 rounded-xl text-sm border ${
            feedback.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      {/* Table Cards Grid */}
      {filteredTables.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
          No tables match the selected status filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredTables.map((table) => {
            const session = table.activeSessionId ? sessionById.get(table.activeSessionId) : undefined;
            const sessionOrders = session
              ? orders.filter((o) => o.sessionId === session.id && o.status !== 'CANCELLED')
              : [];

            return (
              <Table
                key={table.id}
                table={table}
                session={session}
                sessionOrders={sessionOrders}
                nowMs={nowMs}
                qrOrderingEnabled={Boolean(config?.qrOrderingEnabled)}
                canTransfer={availableTables.length > 0}
                busy={busy}
                onSeat={(t) => {
                  setGuestCount(2);
                  setSelectedTable(t);
                }}
                onAddRound={(tableId) => onNavigate('orders', tableId)}
                onRequestBill={(t) => void handleRequestBill(t)}
                onTransfer={(t) => {
                  setShowTransferModal(t);
                  setTransferTargetId(availableTables[0]?.id || '');
                }}
              />
            );
          })}
        </div>
      )}

      {/* Closed Session History (with Owner Authorized Reopen) */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5">
        <h2 className="text-base font-semibold text-slate-900 mb-3">Recent Session History</h2>
        {closedSessions.length === 0 ? (
          <p className="text-sm text-slate-500">No closed table sessions yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {closedSessions.map((sess) => (
              <div key={sess.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    {sess.tableLabel} · {sess.roundCount} {sess.roundCount === 1 ? 'round' : 'rounds'}
                  </div>
                  <div className="text-xs text-slate-500 font-mono tabular-nums">
                    {sess.openedAtMs ? formatKathmanduDateTime(sess.openedAtMs) : sess.nepaliDate}
                    {sess.closeOverrideReason ? ` · Override: ${sess.closeOverrideReason}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="text-right">
                    <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                      {paisaToNprString(sess.grandTotalPaisa)}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                      Outstanding {paisaToNprString(sess.outstandingPaisa)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReopenTarget(sess)}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reopen</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Seat Guests Modal */}
      {selectedTable && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Seat guests at ${selectedTable.label}`}
        >
          <div className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">Seat Guests · {selectedTable.label}</h3>
              <button
                type="button"
                onClick={() => setSelectedTable(null)}
                aria-label="Close"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label htmlFor="guest-count" className="block text-xs font-medium text-slate-700 mb-1.5">
                Customer Count
              </label>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setGuestCount((c) => Math.max(1, c - 1))}
                  className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-300 text-lg font-semibold"
                >
                  −
                </button>
                <input
                  id="guest-count"
                  type="number"
                  min={1}
                  max={40}
                  value={guestCount}
                  onChange={(e) => setGuestCount(Math.max(1, Number(e.target.value) || 1))}
                  className="flex-1 min-h-[44px] text-center font-mono text-lg font-bold rounded-xl border border-slate-300"
                />
                <button
                  type="button"
                  onClick={() => setGuestCount((c) => Math.min(40, c + 1))}
                  className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-300 text-lg font-semibold"
                >
                  +
                </button>
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleOpenSession()}
              className="w-full min-h-[48px] rounded-xl bg-[#0F6E56] text-white text-sm font-semibold hover:bg-[#0c5945] disabled:opacity-60"
            >
              {busy ? 'Opening Session…' : 'Open Session & Take Order'}
            </button>
          </div>
        </div>
      )}

      {/* Transfer Table Modal */}
      {showTransferModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Transfer table"
        >
          <div className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">Transfer {showTransferModal.label}</h3>
              <button
                type="button"
                onClick={() => setShowTransferModal(null)}
                aria-label="Close"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label htmlFor="target-table" className="block text-xs font-medium text-slate-700 mb-1.5">
                Move active session &amp; orders to
              </label>
              <select
                id="target-table"
                value={transferTargetId}
                onChange={(e) => setTransferTargetId(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
              >
                {availableTables.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label} (Seats {t.capacity})
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              disabled={busy || !transferTargetId}
              onClick={() => void handleTransfer()}
              className="w-full min-h-[48px] rounded-xl bg-[#0F6E56] text-white text-sm font-semibold hover:bg-[#0c5945] disabled:opacity-60"
            >
              {busy ? 'Transferring…' : 'Confirm Table Transfer'}
            </button>
          </div>
        </div>
      )}

      {/* Reopen Closed Session Modal */}
      {reopenTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Reopen session"
        >
          <div className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">Reopen {reopenTarget.tableLabel}</h3>
              <button
                type="button"
                onClick={() => setReopenTarget(null)}
                aria-label="Close"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label htmlFor="reopen-reason" className="block text-xs font-medium text-slate-700 mb-1.5">
                Authorization Reason (Logged in Audit Trail)
              </label>
              <input
                id="reopen-reason"
                type="text"
                value={reopenReason}
                onChange={(e) => setReopenReason(e.target.value)}
                placeholder="e.g., Guest requested additional round or payment correction"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm"
              />
            </div>
            <button
              type="button"
              disabled={busy || reopenReason.trim().length < 3}
              onClick={() => void handleReopenSession()}
              className="w-full min-h-[48px] rounded-xl bg-[#0F6E56] text-white text-sm font-semibold hover:bg-[#0c5945] disabled:opacity-50"
            >
              {busy ? 'Reopening…' : 'Authorize & Reopen Session'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
