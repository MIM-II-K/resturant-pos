import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Lock, Percent, Printer, RotateCcw, UserCheck, Wallet, X } from 'lucide-react';
import { useOrderItemsList, useRestaurant } from '../context/RestaurantContext';
import { useOnlineStatus } from '../hooks/usePWAInstall';
import { formatCustomerBillingMeta, hasCustomerBillingDetails } from '../domain/billing';
import { nprToPaisa, paisaToDecimalInput, paisaToNprString } from '../domain/money';
import { createIdempotencyKey } from '../domain/orders';
import { formatKathmanduDateTime } from '../domain/time';
import {
  applySessionDiscount,
  closeTableSession,
  recordSessionPaymentOrRefund,
  updateSessionCustomerDetails,
} from '../services/restaurantService';
import type { Order, PaymentMethod } from '../domain/types';

const RoundItemsBreakdown: React.FC<{ restaurantId: string; order: Order }> = ({ restaurantId, order }) => {
  const items = useOrderItemsList(restaurantId, order.id);
  return (
    <div className="py-2.5 border-b border-slate-100 last:border-0">
      <div className="flex justify-between text-xs font-semibold text-slate-700 mb-1">
        <span>
          Round {order.roundNumber} · {order.orderNumber}
        </span>
        <span className="font-mono tabular-nums">{paisaToNprString(order.subtotalPaisa)}</span>
      </div>
      <ul className="space-y-1 text-xs text-slate-600">
        {items.map((item) => (
          <li key={item.id} className="flex justify-between">
            <span>
              {item.qty}× {item.name} @ {paisaToNprString(item.unitPricePaisa)}
            </span>
            <span className="font-mono tabular-nums">{paisaToNprString(item.lineTotalPaisa)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};

interface BillingPageProps {
  initialSessionId?: string;
}

export const BillingPage: React.FC<BillingPageProps> = ({ initialSessionId }) => {
  const { activeRestaurantId, config, user, role, sessions, orders, payments } = useRestaurant();
  const isOnline = useOnlineStatus();

  const openSessions = sessions.filter((s) => s.status !== 'CLOSED');
  const [selectedSessionId, setSelectedSessionId] = useState<string>(
    initialSessionId || openSessions[0]?.id || sessions[0]?.id || '',
  );

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === selectedSessionId) || openSessions[0] || sessions[0] || null,
    [sessions, selectedSessionId, openSessions],
  );

  const [payMethod, setPayMethod] = useState<PaymentMethod>('CASH');
  const [payAmountInput, setPayAmountInput] = useState('');
  const [payRef, setPayRef] = useState('');
  const [payType, setPayType] = useState<'PAYMENT' | 'REFUND'>('PAYMENT');
  const [discountInput, setDiscountInput] = useState('');
  const [discountReason, setDiscountReason] = useState('');
  const [showDiscountModal, setShowDiscountModal] = useState(false);
  const [showOverrideCloseModal, setShowOverrideCloseModal] = useState(false);
  const [overrideCloseReason, setOverrideCloseReason] = useState('');
  const [editingCustomer, setEditingCustomer] = useState(false);
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custPan, setCustPan] = useState('');
  const [custAddress, setCustAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'ok'; msg: string } | null>(null);

  useEffect(() => {
    setEditingCustomer(false);
    setCustName(activeSession?.customerName || '');
    setCustPhone(activeSession?.customerPhone || '');
    setCustPan(activeSession?.customerPan || '');
    setCustAddress(activeSession?.customerAddress || '');
  }, [
    activeSession?.id,
    activeSession?.customerName,
    activeSession?.customerPhone,
    activeSession?.customerPan,
    activeSession?.customerAddress,
  ]);

  const actor = {
    uid: user?.uid || '',
    email: user?.email || '',
    role: role || 'OWNER',
  };

  const sessionOrders = activeSession
    ? orders
        .filter((o) => o.sessionId === activeSession.id && o.status !== 'CANCELLED' && o.status !== 'DRAFT')
        .sort((a, b) => a.roundNumber - b.roundNumber)
    : [];

  const sessionPayments = activeSession
    ? payments.filter((p) => p.sessionId === activeSession.id)
    : [];

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRestaurantId || !activeSession) return;
    if (!isOnline) {
      setFeedback({ type: 'error', msg: 'Offline payment confirmation is blocked. Reconnect first.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const amountPaisa = payAmountInput.trim()
        ? nprToPaisa(payAmountInput)
        : Math.max(0, activeSession.outstandingPaisa);
      await recordSessionPaymentOrRefund({
        restaurantId: activeRestaurantId,
        sessionId: activeSession.id,
        type: payType,
        method: payMethod,
        amountPaisa,
        reference: payRef,
        idempotencyKey: createIdempotencyKey('pay'),
        actor,
      });
      setPayAmountInput('');
      setPayRef('');
      setFeedback({
        type: 'ok',
        msg: `${payType === 'REFUND' ? 'Refund' : 'Payment'} of ${paisaToNprString(amountPaisa)} recorded (${payMethod}).`,
      });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Payment failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleApplyDiscount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRestaurantId || !config || !activeSession) return;
    setBusy(true);
    setFeedback(null);
    try {
      const discountPaisa = nprToPaisa(discountInput || '0');
      await applySessionDiscount({
        restaurantId: activeRestaurantId,
        config,
        sessionId: activeSession.id,
        discountPaisa,
        discountReason,
        actor,
      });
      setShowDiscountModal(false);
      setDiscountInput('');
      setDiscountReason('');
      setFeedback({ type: 'ok', msg: 'Discount updated on consolidated bill.' });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Could not apply discount.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCloseSession = async (overrideReason?: string) => {
    if (!activeRestaurantId || !activeSession) return;
    setBusy(true);
    setFeedback(null);
    try {
      await closeTableSession(activeRestaurantId, activeSession.id, actor, overrideReason);
      setShowOverrideCloseModal(false);
      setOverrideCloseReason('');
      setFeedback({ type: 'ok', msg: `${activeSession.tableLabel} settled and closed.` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not close session.';
      if (msg.includes('Outstanding balance') && !overrideReason) {
        setShowOverrideCloseModal(true);
      } else {
        setFeedback({ type: 'error', msg });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCustomerDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRestaurantId || !activeSession) return;
    setBusy(true);
    setFeedback(null);
    try {
      await updateSessionCustomerDetails({
        restaurantId: activeRestaurantId,
        sessionId: activeSession.id,
        details: {
          customerName: custName,
          customerPhone: custPhone,
          customerPan: custPan,
          customerAddress: custAddress,
        },
        actor,
      });
      setEditingCustomer(false);
      setFeedback({ type: 'ok', msg: 'Customer details saved to bill.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        msg: err instanceof Error ? err.message : 'Failed to save customer details.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleClearCustomerDetails = async () => {
    if (!activeRestaurantId || !activeSession) return;
    setBusy(true);
    setFeedback(null);
    try {
      await updateSessionCustomerDetails({
        restaurantId: activeRestaurantId,
        sessionId: activeSession.id,
        details: {
          customerName: '',
          customerPhone: '',
          customerPan: '',
          customerAddress: '',
        },
        actor,
      });
      setEditingCustomer(false);
      setFeedback({ type: 'ok', msg: 'Customer details cleared from bill.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        msg: err instanceof Error ? err.message : 'Failed to clear customer details.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Consolidated Billing &amp; Payments</h1>
          <p className="text-sm text-slate-500">
            Fixed-precision paisa totals · Immutable ledger · Manual verification required for QR payments
          </p>
        </div>

        <div className="min-w-[230px]">
          <label htmlFor="bill-session-select" className="sr-only">Select Table Session</label>
          <select
            id="bill-session-select"
            value={activeSession?.id || ''}
            onChange={(e) => setSelectedSessionId(e.target.value)}
            className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-semibold"
          >
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.tableLabel} · {s.status} · Due {paisaToNprString(s.outstandingPaisa)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`p-3.5 rounded-xl border text-sm ${
            feedback.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      {!activeSession ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
          No active or historical table sessions yet. Seat a table and place an order first.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Itemized Consolidated Bill */}
          <section className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
              <div className="flex items-center gap-3 min-w-0">
                {config?.logoUrl && (
                  <img
                    src={config.logoUrl}
                    alt={`${config.name} logo`}
                    className="w-11 h-11 rounded-xl object-contain bg-white border border-slate-200 p-0.5 shrink-0"
                  />
                )}
                <div className="min-w-0">
                  {config?.name && (
                    <div className="text-xs font-semibold text-[#0F6E56] truncate">
                      {config.name}
                      {config.address ? ` · ${config.address}` : ''}
                    </div>
                  )}
                  <h2 className="text-lg font-bold text-slate-900">{activeSession.tableLabel} Consolidated Bill</h2>
                  <div className="text-xs text-slate-500">
                    Status: {activeSession.status} · {activeSession.roundCount} rounds · {activeSession.customerCount} guests
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0 print:hidden">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="min-h-[38px] inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print</span>
                </button>
                {activeSession.status !== 'CLOSED' && (
                  <button
                    type="button"
                    onClick={() => {
                      setDiscountInput(paisaToDecimalInput(activeSession.discountPaisa));
                      setDiscountReason(activeSession.discountReason || '');
                      setShowDiscountModal(true);
                    }}
                    className="min-h-[38px] inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Percent className="w-3.5 h-3.5" />
                    <span>Discount</span>
                  </button>
                )}
              </div>
            </div>

            {/* Customer Billing Details */}
            <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0">
                  <UserCheck className="w-4 h-4 text-[#0F6E56] shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900">Customer Billing Details</div>
                    {!editingCustomer && (
                      <div className="text-xs text-slate-600 mt-0.5 break-words">
                        {formatCustomerBillingMeta(activeSession)}
                      </div>
                    )}
                  </div>
                </div>
                {!editingCustomer && (
                  <button
                    type="button"
                    onClick={() => setEditingCustomer(true)}
                    className="print:hidden min-h-[32px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 shrink-0"
                  >
                    {hasCustomerBillingDetails(activeSession) ? 'Edit' : 'Add Customer'}
                  </button>
                )}
              </div>

              {editingCustomer && (
                <form onSubmit={handleSaveCustomerDetails} className="space-y-2.5 pt-1 print:hidden">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="bill-cust-name" className="block text-[11px] font-medium text-slate-700 mb-1">
                        Customer / Company Name
                      </label>
                      <input
                        id="bill-cust-name"
                        type="text"
                        maxLength={100}
                        value={custName}
                        onChange={(e) => setCustName(e.target.value)}
                        placeholder="e.g., Sita Gurung or ABC Pvt. Ltd."
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                      />
                    </div>
                    <div>
                      <label htmlFor="bill-cust-phone" className="block text-[11px] font-medium text-slate-700 mb-1">
                        Phone Number
                      </label>
                      <input
                        id="bill-cust-phone"
                        type="text"
                        maxLength={30}
                        value={custPhone}
                        onChange={(e) => setCustPhone(e.target.value)}
                        placeholder="e.g., +977-9841000000"
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                      />
                    </div>
                    <div>
                      <label htmlFor="bill-cust-pan" className="block text-[11px] font-medium text-slate-700 mb-1">
                        PAN / VAT No.
                      </label>
                      <input
                        id="bill-cust-pan"
                        type="text"
                        maxLength={30}
                        value={custPan}
                        onChange={(e) => setCustPan(e.target.value)}
                        placeholder="e.g., 601234567"
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="bill-cust-addr" className="block text-[11px] font-medium text-slate-700 mb-1">
                        Address / Notes
                      </label>
                      <input
                        id="bill-cust-addr"
                        type="text"
                        maxLength={200}
                        value={custAddress}
                        onChange={(e) => setCustAddress(e.target.value)}
                        placeholder="e.g., Lazimpat, Kathmandu"
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={busy}
                      className="min-h-[38px] px-4 rounded-lg bg-[#0F6E56] text-white text-xs font-semibold hover:bg-[#0c5945] disabled:opacity-50"
                    >
                      {busy ? 'Saving…' : 'Save Customer'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setEditingCustomer(false);
                        setCustName(activeSession?.customerName || '');
                        setCustPhone(activeSession?.customerPhone || '');
                        setCustPan(activeSession?.customerPan || '');
                        setCustAddress(activeSession?.customerAddress || '');
                      }}
                      className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      Cancel
                    </button>
                    {hasCustomerBillingDetails(activeSession) && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleClearCustomerDetails()}
                        className="min-h-[38px] px-3 rounded-lg border border-red-200 bg-white text-xs font-medium text-red-700 hover:bg-red-50 ml-auto"
                      >
                        Clear Details
                      </button>
                    )}
                  </div>
                </form>
              )}
            </div>

            <div>
              {sessionOrders.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">No submitted order rounds in this session yet.</p>
              ) : (
                sessionOrders.map((order) => (
                  <RoundItemsBreakdown key={order.id} restaurantId={activeRestaurantId || ''} order={order} />
                ))
              )}
            </div>

            <dl className="pt-2 space-y-2 text-sm border-t border-slate-200">
              <div className="flex justify-between text-slate-600">
                <dt>Subtotal</dt>
                <dd className="font-mono tabular-nums">{paisaToNprString(activeSession.subtotalPaisa)}</dd>
              </div>
              {activeSession.discountPaisa > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <dt>Discount {activeSession.discountReason ? `(${activeSession.discountReason})` : ''}</dt>
                  <dd className="font-mono tabular-nums">−{paisaToNprString(activeSession.discountPaisa)}</dd>
                </div>
              )}
              <div className="flex justify-between text-slate-600">
                <dt>Service Charge ({((config?.serviceChargeBps || 0) / 100).toFixed(0)}%)</dt>
                <dd className="font-mono tabular-nums">{paisaToNprString(activeSession.serviceChargePaisa)}</dd>
              </div>
              <div className="flex justify-between text-slate-600">
                <dt>VAT ({((config?.vatRateBps || 0) / 100).toFixed(0)}%)</dt>
                <dd className="font-mono tabular-nums">{paisaToNprString(activeSession.vatPaisa)}</dd>
              </div>
              <div className="flex justify-between text-base font-bold text-slate-900 pt-2 border-t border-slate-200">
                <dt>Grand Total</dt>
                <dd className="font-mono tabular-nums">{paisaToNprString(activeSession.grandTotalPaisa)}</dd>
              </div>
              <div className="flex justify-between text-xs text-[#0F6E56] font-medium">
                <dt>Paid (Net of {paisaToNprString(activeSession.refundedPaisa)} refunds)</dt>
                <dd className="font-mono tabular-nums">
                  {paisaToNprString(activeSession.paidPaisa - activeSession.refundedPaisa)}
                </dd>
              </div>
              <div className="flex justify-between text-base font-bold text-amber-800 pt-1">
                <dt>Outstanding Balance</dt>
                <dd className="font-mono tabular-nums">{paisaToNprString(activeSession.outstandingPaisa)}</dd>
              </div>
            </dl>

            {activeSession.status !== 'CLOSED' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCloseSession()}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-60"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Close &amp; Clear Table</span>
              </button>
            )}
          </section>

          {/* Right: Record Payment / Refund + Immutable History */}
          <section className="lg:col-span-6 space-y-5 print:hidden">
            <form onSubmit={handleRecordPayment} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">Record Payment or Refund</h2>
                <div className="flex gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setPayType('PAYMENT')}
                    className={`px-3 py-1 text-xs font-semibold rounded-md ${
                      payType === 'PAYMENT' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Payment
                  </button>
                  <button
                    type="button"
                    onClick={() => setPayType('REFUND')}
                    className={`px-3 py-1 text-xs font-semibold rounded-md ${
                      payType === 'REFUND' ? 'bg-white text-red-700 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Refund
                  </button>
                </div>
              </div>

              {!isOnline && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>Payment confirmation is disabled while offline.</span>
                </div>
              )}

              <div>
                <span className="block text-xs font-medium text-slate-700 mb-1.5">Method (Verify QR receipt before recording)</span>
                <div className="grid grid-cols-3 gap-2">
                  {(['CASH', 'FONEPAY', 'ESEWA', 'KHALTI', 'BANK_QR', 'OTHER'] as PaymentMethod[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setPayMethod(m)}
                      className={`min-h-[42px] rounded-xl text-xs font-semibold border transition-colors ${
                        payMethod === m
                          ? 'bg-[#0F6E56] border-[#0F6E56] text-white'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {m.replace('_', ' ')}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="pay-amount" className="block text-xs font-medium text-slate-700 mb-1">
                    Amount (NPR · leave blank for full due)
                  </label>
                  <input
                    id="pay-amount"
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={payAmountInput}
                    onChange={(e) => setPayAmountInput(e.target.value)}
                    placeholder={paisaToDecimalInput(Math.max(0, activeSession.outstandingPaisa))}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="pay-ref" className="block text-xs font-medium text-slate-700 mb-1">
                    Transaction Ref / Notes
                  </label>
                  <input
                    id="pay-ref"
                    type="text"
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                    placeholder="e.g., Fonepay TXN #9482"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy || !isOnline}
                className={`w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl text-white text-sm font-semibold disabled:opacity-50 ${
                  payType === 'REFUND' ? 'bg-red-700 hover:bg-red-800' : 'bg-[#0F6E56] hover:bg-[#0c5945]'
                }`}
              >
                {payType === 'REFUND' ? <RotateCcw className="w-4 h-4" /> : <Wallet className="w-4 h-4" />}
                <span>
                  {busy
                    ? 'Saving Ledger Entry…'
                    : payType === 'REFUND'
                    ? 'Record Immutable Refund'
                    : 'Confirm Verified Payment'}
                </span>
              </button>
            </form>

            {/* Immutable Payment Ledger */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <h2 className="text-base font-bold text-slate-900 mb-3">Payment &amp; Refund Ledger</h2>
              {sessionPayments.length === 0 ? (
                <p className="text-xs text-slate-500">No transactions recorded for this session.</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {sessionPayments.map((p) => (
                    <li key={p.id} className="py-2.5 flex items-center justify-between text-xs">
                      <div>
                        <span className={`font-semibold ${p.type === 'REFUND' ? 'text-red-700' : 'text-slate-900'}`}>
                          {p.type} · {p.method}
                        </span>
                        <div className="text-slate-500 font-mono tabular-nums">
                          {formatKathmanduDateTime(p.createdAtMs)}
                          {p.reference ? ` · Ref: ${p.reference}` : ''}
                        </div>
                      </div>
                      <span
                        className={`font-mono font-bold tabular-nums text-sm ${
                          p.type === 'REFUND' ? 'text-red-700' : 'text-[#0F6E56]'
                        }`}
                      >
                        {p.type === 'REFUND' ? '−' : '+'}
                        {paisaToNprString(p.amountPaisa)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>
      )}

      {/* Discount Modal */}
      {showDiscountModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-label="Apply bill discount">
          <form onSubmit={handleApplyDiscount} className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">Apply Bill Discount</h3>
              <button type="button" onClick={() => setShowDiscountModal(false)} aria-label="Close" className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label htmlFor="disc-npr" className="block text-xs font-medium text-slate-700 mb-1">Discount Amount (NPR)</label>
              <input
                id="disc-npr"
                type="number"
                step="0.01"
                min="0"
                required
                value={discountInput}
                onChange={(e) => setDiscountInput(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="disc-reason" className="block text-xs font-medium text-slate-700 mb-1">Reason</label>
              <input
                id="disc-reason"
                type="text"
                required
                value={discountReason}
                onChange={(e) => setDiscountReason(e.target.value)}
                placeholder="e.g., Regular customer discount"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <button type="submit" disabled={busy} className="w-full min-h-[48px] rounded-xl bg-[#0F6E56] text-white text-sm font-semibold">
              Update Bill
            </button>
          </form>
        </div>
      )}

      {/* Outstanding Balance Override Modal */}
      {showOverrideCloseModal && activeSession && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-label="Authorized unpaid session close">
          <div className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-red-800">Unpaid Balance Warning</h3>
              <button type="button" onClick={() => setShowOverrideCloseModal(false)} aria-label="Close" className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-sm text-slate-600">
              {activeSession.tableLabel} still has an unpaid balance of{' '}
              <strong className="font-mono">{paisaToNprString(activeSession.outstandingPaisa)}</strong>. Closing
              without payment requires an audited owner override reason.
            </p>
            <div>
              <label htmlFor="override-reason" className="block text-xs font-medium text-slate-700 mb-1">
                Owner Override Reason
              </label>
              <input
                id="override-reason"
                type="text"
                value={overrideCloseReason}
                onChange={(e) => setOverrideCloseReason(e.target.value)}
                placeholder="e.g., Corporate credit tab — settles monthly"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <button
              type="button"
              disabled={busy || overrideCloseReason.trim().length < 5}
              onClick={() => void handleCloseSession(overrideCloseReason)}
              className="w-full min-h-[48px] rounded-xl bg-red-700 text-white text-sm font-semibold disabled:opacity-50"
            >
              Authorize &amp; Force Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
