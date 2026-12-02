import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  FileText,
  Lock,
  Minus,
  Pencil,
  Percent,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  Trash2,
  Undo2,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import { useRestaurant, useSessionOrderItems } from '../context/RestaurantContext';
import { PrintableBill } from '../components/PrintableBill';
import { useOnlineStatus } from '../hooks/usePWAInstall';
import {
  computeOrderItemLineTotalPaisa,
  formatBillReference,
  formatCustomerBillingMeta,
  hasCustomerBillingDetails,
  type PrintableBillFormat,
} from '../domain/billing';
import {
  calculateConsolidatedBill,
  nprToPaisa,
  paisaToDecimalInput,
  paisaToNprString,
} from '../domain/money';
import { createIdempotencyKey } from '../domain/orders';
import { formatKathmanduDateTime } from '../domain/time';
import {
  applySessionDiscount,
  closeTableSession,
  recordSessionPaymentOrRefund,
  saveSessionBillEdits,
  updateSessionCustomerDetails,
  type BillItemEditInput,
  type NewBillItemInput,
} from '../services/restaurantService';
import type { OrderItem, PaymentMethod } from '../domain/types';

interface EditableLineDraft {
  orderId: string;
  itemId: string;
  orderNumber: string;
  roundNumber: number;
  name: string;
  qty: number;
  unitPriceInput: string;
  modifierTotalPaisa: number;
  modifierSummary?: string;
  notes: string;
  cancelled: boolean;
}

interface NewLineDraft {
  localId: string;
  menuItemId: string;
  name: string;
  qty: number;
  unitPriceInput: string;
  notes: string;
}

interface BillingPageProps {
  initialSessionId?: string;
}

export const BillingPage: React.FC<BillingPageProps> = ({ initialSessionId }) => {
  const { activeRestaurantId, config, user, role, sessions, orders, menuItems, payments } =
    useRestaurant();
  const isOnline = useOnlineStatus();

  const openSessions = sessions.filter((s) => s.status !== 'CLOSED');
  const [selectedSessionId, setSelectedSessionId] = useState<string>(
    initialSessionId || openSessions[0]?.id || sessions[0]?.id || '',
  );

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === selectedSessionId) || openSessions[0] || sessions[0] || null,
    [sessions, selectedSessionId, openSessions],
  );

  const sessionOrders = useMemo(
    () =>
      activeSession
        ? orders
            .filter(
              (o) =>
                o.sessionId === activeSession.id && o.status !== 'CANCELLED' && o.status !== 'DRAFT',
            )
            .sort((a, b) => a.roundNumber - b.roundNumber)
        : [],
    [activeSession, orders],
  );

  const sessionOrderIds = useMemo(() => sessionOrders.map((o) => o.id), [sessionOrders]);
  const sessionItems = useSessionOrderItems(activeRestaurantId, sessionOrderIds);

  const sessionPayments = useMemo(
    () => (activeSession ? payments.filter((p) => p.sessionId === activeSession.id) : []),
    [activeSession, payments],
  );

  const [printFormat, setPrintFormat] = useState<PrintableBillFormat>('80MM');
  const [showPrintPreviewModal, setShowPrintPreviewModal] = useState(false);

  const [payMethod, setPayMethod] = useState<PaymentMethod>('CASH');
  const [payAmountInput, setPayAmountInput] = useState('');
  const [payRef, setPayRef] = useState('');
  const [payType, setPayType] = useState<'PAYMENT' | 'REFUND'>('PAYMENT');

  const [discountInput, setDiscountInput] = useState('');
  const [discountReason, setDiscountReason] = useState('');
  const [showDiscountModal, setShowDiscountModal] = useState(false);

  const [showOverrideCloseModal, setShowOverrideCloseModal] = useState(false);
  const [overrideCloseReason, setOverrideCloseReason] = useState('');

  // Quick inline customer editing
  const [editingCustomer, setEditingCustomer] = useState(false);
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custPan, setCustPan] = useState('');
  const [custAddress, setCustAddress] = useState('');

  // Full Bill Editor Modal State
  const [showEditBillModal, setShowEditBillModal] = useState(false);
  const [editGuests, setEditGuests] = useState(2);
  const [editCustName, setEditCustName] = useState('');
  const [editCustPhone, setEditCustPhone] = useState('');
  const [editCustPan, setEditCustPan] = useState('');
  const [editCustAddress, setEditCustAddress] = useState('');
  const [editDiscountInput, setEditDiscountInput] = useState('0.00');
  const [editDiscountReason, setEditDiscountReason] = useState('');
  const [editLines, setEditLines] = useState<EditableLineDraft[]>([]);
  const [addedLines, setAddedLines] = useState<NewLineDraft[]>([]);

  // Quick add dish/custom item controls inside Bill Editor
  const [quickMenuId, setQuickMenuId] = useState('');
  const [quickMenuQty, setQuickMenuQty] = useState(1);
  const [customName, setCustomName] = useState('');
  const [customRate, setCustomRate] = useState('');
  const [customQty, setCustomQty] = useState(1);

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

  const itemsByOrderId = useMemo(() => {
    const map = new Map<string, OrderItem[]>();
    for (const item of sessionItems) {
      const list = map.get(item.orderId) || [];
      list.push(item);
      map.set(item.orderId, list);
    }
    return map;
  }, [sessionItems]);

  const orderMetaById = useMemo(() => {
    const map = new Map<string, { orderNumber: string; roundNumber: number }>();
    for (const o of sessionOrders) {
      map.set(o.id, { orderNumber: o.orderNumber, roundNumber: o.roundNumber });
    }
    return map;
  }, [sessionOrders]);

  const openEditBillModal = () => {
    if (!activeSession) return;
    setEditGuests(activeSession.customerCount || 1);
    setEditCustName(activeSession.customerName || '');
    setEditCustPhone(activeSession.customerPhone || '');
    setEditCustPan(activeSession.customerPan || '');
    setEditCustAddress(activeSession.customerAddress || '');
    setEditDiscountInput(paisaToDecimalInput(activeSession.discountPaisa || 0));
    setEditDiscountReason(activeSession.discountReason || '');
    setEditLines(
      sessionItems
        .filter((i) => i.status !== 'CANCELLED')
        .map((i) => {
          const meta = orderMetaById.get(i.orderId);
          return {
            orderId: i.orderId,
            itemId: i.id,
            orderNumber: meta?.orderNumber || '',
            roundNumber: meta?.roundNumber || 1,
            name: i.name,
            qty: i.qty,
            unitPriceInput: paisaToDecimalInput(i.unitPricePaisa),
            modifierTotalPaisa: i.modifierTotalPaisa || 0,
            modifierSummary: i.modifierSummary,
            notes: i.notes || '',
            cancelled: false,
          };
        }),
    );
    setAddedLines([]);
    setQuickMenuId(menuItems[0]?.id || '');
    setQuickMenuQty(1);
    setCustomName('');
    setCustomRate('');
    setCustomQty(1);
    setShowEditBillModal(true);
  };

  const draftBillPreview = useMemo(() => {
    if (!config || !activeSession) return null;
    let subtotalPaisa = 0;
    for (const line of editLines) {
      if (line.cancelled) continue;
      let unitPaisa = 0;
      try {
        unitPaisa = Math.max(0, nprToPaisa(line.unitPriceInput || '0'));
      } catch {
        unitPaisa = 0;
      }
      subtotalPaisa += computeOrderItemLineTotalPaisa(
        line.qty,
        unitPaisa,
        line.modifierTotalPaisa,
      );
    }
    for (const line of addedLines) {
      let unitPaisa = 0;
      try {
        unitPaisa = Math.max(0, nprToPaisa(line.unitPriceInput || '0'));
      } catch {
        unitPaisa = 0;
      }
      subtotalPaisa += computeOrderItemLineTotalPaisa(line.qty, unitPaisa, 0);
    }
    let discPaisa = 0;
    try {
      discPaisa = Math.max(0, nprToPaisa(editDiscountInput || '0'));
    } catch {
      discPaisa = 0;
    }
    const bill = calculateConsolidatedBill({
      subtotalPaisa,
      discountPaisa: discPaisa,
      serviceChargeBps: config.serviceChargeBps,
      vatRateBps: config.vatRateBps,
      pricesIncludeVat: config.pricesIncludeVat,
      roundCashToRupee: config.roundCashToRupee,
    });
    const netCollected = (activeSession.paidPaisa || 0) - (activeSession.refundedPaisa || 0);
    return {
      ...bill,
      outstandingPaisa: bill.grandTotalPaisa - netCollected,
    };
  }, [config, activeSession, editLines, addedLines, editDiscountInput]);

  const handleAddMenuDishToDraft = () => {
    const dish = menuItems.find((m) => m.id === quickMenuId);
    if (!dish) return;
    const qty = Math.min(100, Math.max(1, Math.trunc(quickMenuQty || 1)));
    setAddedLines((prev) => [
      ...prev,
      {
        localId: `new_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        menuItemId: dish.id,
        name: dish.name,
        qty,
        unitPriceInput: paisaToDecimalInput(dish.pricePaisa),
        notes: '',
      },
    ]);
    setQuickMenuQty(1);
  };

  const handleAddCustomChargeToDraft = () => {
    const name = customName.trim();
    if (!name) return;
    let ratePaisa = 0;
    try {
      ratePaisa = Math.max(0, nprToPaisa(customRate || '0'));
    } catch {
      setFeedback({ type: 'error', msg: 'Enter a valid numeric rate for the custom item.' });
      return;
    }
    const qty = Math.min(100, Math.max(1, Math.trunc(customQty || 1)));
    setAddedLines((prev) => [
      ...prev,
      {
        localId: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        menuItemId: 'custom_bill_item',
        name: name.slice(0, 100),
        qty,
        unitPriceInput: paisaToDecimalInput(ratePaisa),
        notes: '',
      },
    ]);
    setCustomName('');
    setCustomRate('');
    setCustomQty(1);
  };

  const handleSaveBillEdits = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRestaurantId || !config || !activeSession) return;
    setBusy(true);
    setFeedback(null);
    try {
      const itemEdits: BillItemEditInput[] = editLines.map((line) => ({
        orderId: line.orderId,
        itemId: line.itemId,
        qty: Math.min(100, Math.max(1, Math.trunc(line.qty || 1))),
        unitPricePaisa: Math.max(0, nprToPaisa(line.unitPriceInput || '0')),
        notes: line.notes,
        cancelled: line.cancelled,
      }));
      const newItems: NewBillItemInput[] = addedLines.map((line) => ({
        menuItemId: line.menuItemId,
        name: line.name,
        qty: Math.min(100, Math.max(1, Math.trunc(line.qty || 1))),
        unitPricePaisa: Math.max(0, nprToPaisa(line.unitPriceInput || '0')),
        notes: line.notes,
      }));
      const discountPaisa = Math.max(0, nprToPaisa(editDiscountInput || '0'));

      await saveSessionBillEdits({
        restaurantId: activeRestaurantId,
        config,
        sessionId: activeSession.id,
        customerCount: Math.min(100, Math.max(1, Math.trunc(editGuests || 1))),
        customerDetails: {
          customerName: editCustName,
          customerPhone: editCustPhone,
          customerPan: editCustPan,
          customerAddress: editCustAddress,
        },
        discountPaisa,
        discountReason: editDiscountReason,
        itemEdits,
        addedItems: newItems,
        actor,
      });

      setShowEditBillModal(false);
      setFeedback({ type: 'ok', msg: `Bill updated for ${activeSession.tableLabel}.` });
    } catch (err) {
      setFeedback({
        type: 'error',
        msg: err instanceof Error ? err.message : 'Failed to save bill changes.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handlePrint = (formatToPrint: PrintableBillFormat = printFormat) => {
    setPrintFormat(formatToPrint);
    window.setTimeout(() => {
      window.print();
    }, 40);
  };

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
      setFeedback({
        type: 'error',
        msg: err instanceof Error ? err.message : 'Could not apply discount.',
      });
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
    <>
      {/* Dynamic @page rule matching selected print layout */}
      <style>{`@media print { @page { size: ${
        printFormat === '80MM' ? '80mm auto' : 'A4 portrait'
      }; margin: ${printFormat === '80MM' ? '2mm' : '12mm'}; } }`}</style>

      {/* Dedicated Print-Only Output Container */}
      {activeSession && (
        <div className="hidden print:block" id="printable-bill-output">
          <PrintableBill
            format={printFormat}
            config={config}
            session={activeSession}
            items={sessionItems}
            payments={sessionPayments}
          />
        </div>
      )}

      {/* Interactive Screen UI */}
      <div className="space-y-6 print:hidden">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Consolidated Billing &amp; Payments
            </h1>
            <p className="text-sm text-slate-500">
              Edit items, customer billing details, and print Standard A4 or 80mm thermal bills
            </p>
          </div>

          <div className="min-w-[230px]">
            <label htmlFor="bill-session-select" className="sr-only">
              Select Table Session
            </label>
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
              {/* Bill Header */}
              <div className="flex flex-col gap-3 border-b border-slate-200 pb-3.5">
                <div className="flex items-start justify-between gap-3">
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
                      <h2 className="text-lg font-bold text-slate-900">
                        {activeSession.tableLabel} Consolidated Bill
                      </h2>
                      <div className="text-xs text-slate-500 font-mono tabular-nums">
                        {formatBillReference(activeSession.id, activeSession.nepaliDate)} ·{' '}
                        {activeSession.status} · {activeSession.roundCount} rounds ·{' '}
                        {activeSession.customerCount} guests
                      </div>
                    </div>
                  </div>
                </div>

                {/* Action & Print Toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {activeSession.status !== 'CLOSED' && (
                      <>
                        <button
                          type="button"
                          onClick={openEditBillModal}
                          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>Edit Bill</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDiscountInput(paisaToDecimalInput(activeSession.discountPaisa));
                            setDiscountReason(activeSession.discountReason || '');
                            setShowDiscountModal(true);
                          }}
                          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Percent className="w-3.5 h-3.5" />
                          <span>Discount</span>
                        </button>
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <div
                      className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200"
                      role="group"
                      aria-label="Printable bill format"
                    >
                      <button
                        type="button"
                        onClick={() => setPrintFormat('A4')}
                        className={`min-h-[32px] px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                          printFormat === 'A4'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <FileText className="w-3 h-3" />
                        <span>A4</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPrintFormat('80MM')}
                        className={`min-h-[32px] px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                          printFormat === '80MM'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Receipt className="w-3 h-3" />
                        <span>80mm</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowPrintPreviewModal(true)}
                      className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Preview</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handlePrint(printFormat)}
                      className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-[#0F6E56] bg-[#0F6E56] px-3 text-xs font-semibold text-white hover:bg-[#0c5945]"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Print {printFormat === '80MM' ? '80mm' : 'A4'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Customer Billing Details */}
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <UserCheck className="w-4 h-4 text-[#0F6E56] shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900">
                        Customer Billing Details
                      </div>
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
                      className="min-h-[32px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 shrink-0"
                    >
                      {hasCustomerBillingDetails(activeSession) ? 'Edit' : 'Add Customer'}
                    </button>
                  )}
                </div>

                {editingCustomer && (
                  <form onSubmit={handleSaveCustomerDetails} className="space-y-2.5 pt-1">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label
                          htmlFor="bill-cust-name"
                          className="block text-[11px] font-medium text-slate-700 mb-1"
                        >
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
                        <label
                          htmlFor="bill-cust-phone"
                          className="block text-[11px] font-medium text-slate-700 mb-1"
                        >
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
                        <label
                          htmlFor="bill-cust-pan"
                          className="block text-[11px] font-medium text-slate-700 mb-1"
                        >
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
                        <label
                          htmlFor="bill-cust-addr"
                          className="block text-[11px] font-medium text-slate-700 mb-1"
                        >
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

              {/* Clean Round & Itemized Breakdown */}
              <div className="space-y-3">
                {sessionOrders.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4">
                    No submitted order rounds in this session yet.
                  </p>
                ) : (
                  sessionOrders.map((order) => {
                    const orderItems = (itemsByOrderId.get(order.id) || []).filter(
                      (i) => i.status !== 'CANCELLED',
                    );
                    return (
                      <div
                        key={order.id}
                        className="rounded-xl border border-slate-200 overflow-hidden"
                      >
                        <div className="flex items-center justify-between px-3 py-2 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                          <span>
                            Round {order.roundNumber} · {order.orderNumber}
                          </span>
                          <span className="font-mono tabular-nums">
                            {paisaToNprString(order.subtotalPaisa)}
                          </span>
                        </div>
                        {orderItems.length === 0 ? (
                          <div className="px-3 py-2 text-xs text-slate-400">
                            No active items in this round
                          </div>
                        ) : (
                          <table className="w-full text-xs">
                            <tbody className="divide-y divide-slate-100">
                              {orderItems.map((item) => {
                                const effectiveRate =
                                  item.unitPricePaisa + (item.modifierTotalPaisa || 0);
                                return (
                                  <tr key={item.id} className="text-slate-700">
                                    <td className="px-3 py-2">
                                      <div className="font-medium text-slate-900">{item.name}</div>
                                      {(item.modifierSummary || item.notes) && (
                                        <div className="text-[11px] text-slate-500">
                                          {[item.modifierSummary, item.notes]
                                            .filter(Boolean)
                                            .join(' · ')}
                                        </div>
                                      )}
                                    </td>
                                    <td className="px-2 py-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-500">
                                      {item.qty} × {paisaToNprString(effectiveRate)}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums whitespace-nowrap text-slate-900">
                                      {paisaToNprString(item.lineTotalPaisa)}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              <dl className="pt-2 space-y-2 text-sm border-t border-slate-200">
                <div className="flex justify-between text-slate-600">
                  <dt>Subtotal</dt>
                  <dd className="font-mono tabular-nums">
                    {paisaToNprString(activeSession.subtotalPaisa)}
                  </dd>
                </div>
                {activeSession.discountPaisa > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <dt>
                      Discount{' '}
                      {activeSession.discountReason ? `(${activeSession.discountReason})` : ''}
                    </dt>
                    <dd className="font-mono tabular-nums">
                      −{paisaToNprString(activeSession.discountPaisa)}
                    </dd>
                  </div>
                )}
                <div className="flex justify-between text-slate-600">
                  <dt>Service Charge ({((config?.serviceChargeBps || 0) / 100).toFixed(0)}%)</dt>
                  <dd className="font-mono tabular-nums">
                    {paisaToNprString(activeSession.serviceChargePaisa)}
                  </dd>
                </div>
                <div className="flex justify-between text-slate-600">
                  <dt>VAT ({((config?.vatRateBps || 0) / 100).toFixed(0)}%)</dt>
                  <dd className="font-mono tabular-nums">
                    {paisaToNprString(activeSession.vatPaisa)}
                  </dd>
                </div>
                <div className="flex justify-between text-base font-bold text-slate-900 pt-2 border-t border-slate-200">
                  <dt>Grand Total</dt>
                  <dd className="font-mono tabular-nums">
                    {paisaToNprString(activeSession.grandTotalPaisa)}
                  </dd>
                </div>
                <div className="flex justify-between text-xs text-[#0F6E56] font-medium">
                  <dt>Paid (Net of {paisaToNprString(activeSession.refundedPaisa)} refunds)</dt>
                  <dd className="font-mono tabular-nums">
                    {paisaToNprString(activeSession.paidPaisa - activeSession.refundedPaisa)}
                  </dd>
                </div>
                <div className="flex justify-between text-base font-bold text-amber-800 pt-1">
                  <dt>Outstanding Balance</dt>
                  <dd className="font-mono tabular-nums">
                    {paisaToNprString(activeSession.outstandingPaisa)}
                  </dd>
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
            <section className="lg:col-span-6 space-y-5">
              <form
                onSubmit={handleRecordPayment}
                className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4"
              >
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
                  <span className="block text-xs font-medium text-slate-700 mb-1.5">
                    Method (Verify QR receipt before recording)
                  </span>
                  <div className="grid grid-cols-3 gap-2">
                    {(['CASH', 'FONEPAY', 'ESEWA', 'KHALTI', 'BANK_QR', 'OTHER'] as PaymentMethod[]).map(
                      (m) => (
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
                      ),
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="pay-amount"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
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
                    payType === 'REFUND'
                      ? 'bg-red-700 hover:bg-red-800'
                      : 'bg-[#0F6E56] hover:bg-[#0c5945]'
                  }`}
                >
                  {payType === 'REFUND' ? (
                    <RotateCcw className="w-4 h-4" />
                  ) : (
                    <Wallet className="w-4 h-4" />
                  )}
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
                <h2 className="text-base font-bold text-slate-900 mb-3">
                  Payment &amp; Refund Ledger
                </h2>
                {sessionPayments.length === 0 ? (
                  <p className="text-xs text-slate-500">No transactions recorded for this session.</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {sessionPayments.map((p) => (
                      <li key={p.id} className="py-2.5 flex items-center justify-between text-xs">
                        <div>
                          <span
                            className={`font-semibold ${
                              p.type === 'REFUND' ? 'text-red-700' : 'text-slate-900'
                            }`}
                          >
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

        {/* Print Preview Modal (A4 Invoice & 80mm Thermal POS) */}
        {showPrintPreviewModal && activeSession && (
          <div
            className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-2 sm:p-6"
            role="dialog"
            aria-modal="true"
            aria-label="Printable bill preview"
          >
            <div className="w-full max-w-4xl max-h-[92vh] bg-white rounded-2xl shadow-xl flex flex-col overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 bg-white">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Printable Bill Preview · {activeSession.tableLabel}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Switch between Standard A4 Invoice and 80mm Thermal POS receipt before printing
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div
                    className="inline-flex rounded-lg bg-slate-100 p-1 border border-slate-200"
                    role="group"
                    aria-label="Preview format"
                  >
                    <button
                      type="button"
                      onClick={() => setPrintFormat('A4')}
                      className={`min-h-[36px] px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 ${
                        printFormat === 'A4'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>Standard Invoice (A4)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPrintFormat('80MM')}
                      className={`min-h-[36px] px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 ${
                        printFormat === '80MM'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      <span>80mm Thermal Bill</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => handlePrint(printFormat)}
                    className="min-h-[40px] px-4 rounded-xl bg-[#0F6E56] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#0c5945]"
                  >
                    <Printer className="w-4 h-4" />
                    <span>Print {printFormat === '80MM' ? '80mm Receipt' : 'A4 Invoice'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowPrintPreviewModal(false)}
                    aria-label="Close preview"
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto bg-slate-100 p-4 sm:p-6">
                <PrintableBill
                  format={printFormat}
                  config={config}
                  session={activeSession}
                  items={sessionItems}
                  payments={sessionPayments}
                />
              </div>
            </div>
          </div>
        )}

        {/* Full Bill Editor Modal */}
        {showEditBillModal && activeSession && (
          <div
            className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Edit consolidated bill"
          >
            <form
              onSubmit={handleSaveBillEdits}
              className="w-full sm:max-w-3xl max-h-[92vh] bg-white rounded-t-3xl sm:rounded-2xl shadow-xl flex flex-col overflow-hidden"
            >
              <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
                <div>
                  <h3 className="text-lg font-bold text-slate-900">
                    Edit Bill · {activeSession.tableLabel}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Adjust item quantities, unit rates, add charges, edit customer billing details, or
                    update discount
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowEditBillModal(false)}
                  aria-label="Close bill editor"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-6">
                {/* 1. Guests & Customer Info */}
                <div className="space-y-3">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Guest &amp; Customer Billing Details
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label
                        htmlFor="edit-guests"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        Guests
                      </label>
                      <input
                        id="edit-guests"
                        type="number"
                        min={1}
                        max={100}
                        value={editGuests}
                        onChange={(e) => setEditGuests(Math.max(1, Number(e.target.value) || 1))}
                        className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="edit-cust-name"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        Customer / Company Name
                      </label>
                      <input
                        id="edit-cust-name"
                        type="text"
                        maxLength={100}
                        value={editCustName}
                        onChange={(e) => setEditCustName(e.target.value)}
                        placeholder="Walk-in Guest"
                        className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="edit-cust-pan"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        PAN / VAT No.
                      </label>
                      <input
                        id="edit-cust-pan"
                        type="text"
                        maxLength={30}
                        value={editCustPan}
                        onChange={(e) => setEditCustPan(e.target.value)}
                        placeholder="e.g., 601234567"
                        className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="edit-cust-phone"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        Phone
                      </label>
                      <input
                        id="edit-cust-phone"
                        type="text"
                        maxLength={30}
                        value={editCustPhone}
                        onChange={(e) => setEditCustPhone(e.target.value)}
                        placeholder="+977-98..."
                        className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label
                        htmlFor="edit-cust-addr"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        Address
                      </label>
                      <input
                        id="edit-cust-addr"
                        type="text"
                        maxLength={200}
                        value={editCustAddress}
                        onChange={(e) => setEditCustAddress(e.target.value)}
                        placeholder="Address / Billing Notes"
                        className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                      />
                    </div>
                  </div>
                </div>

                {/* 2. Existing Order Line Items */}
                <div className="space-y-3">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Billable Line Items
                  </h4>
                  {editLines.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No active order items yet. Add items below.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {editLines.map((line, idx) => {
                        let unitPaisa = 0;
                        try {
                          unitPaisa = Math.max(0, nprToPaisa(line.unitPriceInput || '0'));
                        } catch {
                          unitPaisa = 0;
                        }
                        const previewTotal = line.cancelled
                          ? 0
                          : computeOrderItemLineTotalPaisa(
                              line.qty,
                              unitPaisa,
                              line.modifierTotalPaisa,
                            );

                        return (
                          <div
                            key={`${line.orderId}-${line.itemId}`}
                            className={`rounded-xl border p-3 transition-colors ${
                              line.cancelled
                                ? 'bg-red-50/60 border-red-200 opacity-75'
                                : 'bg-white border-slate-200'
                            }`}
                          >
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                              <div className="min-w-0">
                                <div
                                  className={`text-sm font-semibold ${
                                    line.cancelled ? 'line-through text-red-800' : 'text-slate-900'
                                  }`}
                                >
                                  {line.name}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  Round {line.roundNumber} · {line.orderNumber}
                                  {line.modifierSummary ? ` · ${line.modifierSummary}` : ''}
                                  {line.modifierTotalPaisa > 0
                                    ? ` (+${paisaToNprString(line.modifierTotalPaisa)} mod)`
                                    : ''}
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-2">
                                {!line.cancelled && (
                                  <>
                                    <div className="flex items-center rounded-lg border border-slate-300 bg-white">
                                      <button
                                        type="button"
                                        aria-label={`Decrease quantity for ${line.name}`}
                                        onClick={() =>
                                          setEditLines((prev) =>
                                            prev.map((l, i) =>
                                              i === idx ? { ...l, qty: Math.max(1, l.qty - 1) } : l,
                                            ),
                                          )
                                        }
                                        className="min-h-[36px] min-w-[34px] flex items-center justify-center text-slate-600 hover:bg-slate-100 rounded-l-lg"
                                      >
                                        <Minus className="w-3.5 h-3.5" />
                                      </button>
                                      <input
                                        type="number"
                                        min={1}
                                        max={100}
                                        aria-label={`Quantity for ${line.name}`}
                                        value={line.qty}
                                        onChange={(e) => {
                                          const val = Math.min(
                                            100,
                                            Math.max(1, Math.trunc(Number(e.target.value) || 1)),
                                          );
                                          setEditLines((prev) =>
                                            prev.map((l, i) => (i === idx ? { ...l, qty: val } : l)),
                                          );
                                        }}
                                        className="w-12 text-center text-xs font-mono font-semibold focus:outline-none tabular-nums"
                                      />
                                      <button
                                        type="button"
                                        aria-label={`Increase quantity for ${line.name}`}
                                        onClick={() =>
                                          setEditLines((prev) =>
                                            prev.map((l, i) =>
                                              i === idx
                                                ? { ...l, qty: Math.min(100, l.qty + 1) }
                                                : l,
                                            ),
                                          )
                                        }
                                        className="min-h-[36px] min-w-[34px] flex items-center justify-center text-slate-600 hover:bg-slate-100 rounded-r-lg"
                                      >
                                        <Plus className="w-3.5 h-3.5" />
                                      </button>
                                    </div>

                                    <div className="flex items-center gap-1">
                                      <span className="text-[11px] text-slate-500">Rate</span>
                                      <input
                                        type="number"
                                        step="0.01"
                                        min="0"
                                        aria-label={`Unit price NPR for ${line.name}`}
                                        value={line.unitPriceInput}
                                        onChange={(e) =>
                                          setEditLines((prev) =>
                                            prev.map((l, i) =>
                                              i === idx
                                                ? { ...l, unitPriceInput: e.target.value }
                                                : l,
                                            ),
                                          )
                                        }
                                        className="w-24 min-h-[36px] rounded-lg border border-slate-300 px-2 text-xs font-mono text-right tabular-nums"
                                      />
                                    </div>
                                  </>
                                )}

                                <span className="w-24 text-right text-xs font-mono font-bold tabular-nums text-slate-900">
                                  {line.cancelled ? 'Removed' : paisaToNprString(previewTotal)}
                                </span>

                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditLines((prev) =>
                                      prev.map((l, i) =>
                                        i === idx ? { ...l, cancelled: !l.cancelled } : l,
                                      ),
                                    )
                                  }
                                  aria-label={
                                    line.cancelled
                                      ? `Restore ${line.name}`
                                      : `Remove ${line.name} from bill`
                                  }
                                  className={`min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border ${
                                    line.cancelled
                                      ? 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                                      : 'border-red-200 text-red-700 hover:bg-red-50'
                                  }`}
                                >
                                  {line.cancelled ? (
                                    <Undo2 className="w-4 h-4" />
                                  ) : (
                                    <Trash2 className="w-4 h-4" />
                                  )}
                                </button>
                              </div>
                            </div>

                            {!line.cancelled && (
                              <div className="mt-2">
                                <input
                                  type="text"
                                  maxLength={200}
                                  value={line.notes}
                                  onChange={(e) =>
                                    setEditLines((prev) =>
                                      prev.map((l, i) =>
                                        i === idx ? { ...l, notes: e.target.value } : l,
                                      ),
                                    )
                                  }
                                  placeholder="Optional line note (e.g., Complimentary / Extra spice)"
                                  className="w-full min-h-[32px] rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-700"
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 3. Add Dish or Custom Charge */}
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                    Add Dish or Custom Charge to Bill
                  </h4>

                  {menuItems.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Select menu item to add"
                        value={quickMenuId}
                        onChange={(e) => setQuickMenuId(e.target.value)}
                        className="flex-1 min-w-[180px] min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                      >
                        {menuItems.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} ({paisaToNprString(m.pricePaisa)})
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        aria-label="Quantity to add from menu"
                        value={quickMenuQty}
                        onChange={(e) => setQuickMenuQty(Math.max(1, Number(e.target.value) || 1))}
                        className="w-16 min-h-[38px] rounded-lg border border-slate-300 bg-white px-2 text-xs font-mono text-center"
                      />
                      <button
                        type="button"
                        onClick={handleAddMenuDishToDraft}
                        className="min-h-[38px] px-3 rounded-lg bg-[#0F6E56] text-white text-xs font-semibold hover:bg-[#0c5945]"
                      >
                        + Add Dish
                      </button>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      maxLength={100}
                      value={customName}
                      onChange={(e) => setCustomName(e.target.value)}
                      placeholder="Custom item or charge (e.g., Corkage / Cake Fee)"
                      className="flex-1 min-w-[180px] min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                    />
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={customRate}
                      onChange={(e) => setCustomRate(e.target.value)}
                      placeholder="Rate NPR"
                      className="w-24 min-h-[38px] rounded-lg border border-slate-300 bg-white px-2 text-xs font-mono"
                    />
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={customQty}
                      onChange={(e) => setCustomQty(Math.max(1, Number(e.target.value) || 1))}
                      aria-label="Custom item quantity"
                      className="w-16 min-h-[38px] rounded-lg border border-slate-300 bg-white px-2 text-xs font-mono text-center"
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomChargeToDraft}
                      className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-100"
                    >
                      + Custom
                    </button>
                  </div>

                  {addedLines.length > 0 && (
                    <div className="space-y-1.5 pt-2 border-t border-slate-200">
                      <div className="text-[11px] font-semibold text-[#0F6E56]">
                        Queued Additions ({addedLines.length})
                      </div>
                      {addedLines.map((line) => {
                        let rate = 0;
                        try {
                          rate = Math.max(0, nprToPaisa(line.unitPriceInput || '0'));
                        } catch {
                          rate = 0;
                        }
                        return (
                          <div
                            key={line.localId}
                            className="flex items-center justify-between gap-2 bg-white rounded-lg border border-slate-200 px-3 py-2 text-xs"
                          >
                            <span className="font-medium text-slate-900">
                              {line.qty}× {line.name} @ {paisaToNprString(rate)}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-semibold tabular-nums">
                                {paisaToNprString(rate * line.qty)}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setAddedLines((prev) =>
                                    prev.filter((a) => a.localId !== line.localId),
                                  )
                                }
                                aria-label={`Remove added item ${line.name}`}
                                className="text-red-600 hover:text-red-800 p-1"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 4. Discount */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="edit-discount-npr"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Discount Amount (NPR)
                    </label>
                    <input
                      id="edit-discount-npr"
                      type="number"
                      step="0.01"
                      min="0"
                      value={editDiscountInput}
                      onChange={(e) => setEditDiscountInput(e.target.value)}
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="edit-discount-reason"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Discount Reason
                    </label>
                    <input
                      id="edit-discount-reason"
                      type="text"
                      maxLength={160}
                      value={editDiscountReason}
                      onChange={(e) => setEditDiscountReason(e.target.value)}
                      placeholder="e.g., Regular guest / Comp adjustment"
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                    />
                  </div>
                </div>
              </div>

              {/* Live Totals + Save Bar */}
              <div className="border-t border-slate-200 bg-slate-50 px-5 py-4 space-y-3">
                {draftBillPreview && (
                  <div className="flex flex-wrap items-center justify-between gap-3 text-xs tabular-nums">
                    <div className="flex flex-wrap items-center gap-3 text-slate-600">
                      <span>
                        Sub:{' '}
                        <strong className="font-mono text-slate-900">
                          {paisaToNprString(draftBillPreview.subtotalPaisa)}
                        </strong>
                      </span>
                      {draftBillPreview.discountPaisa > 0 && (
                        <span className="text-emerald-700">
                          Disc:{' '}
                          <strong className="font-mono">
                            −{paisaToNprString(draftBillPreview.discountPaisa)}
                          </strong>
                        </span>
                      )}
                      <span>
                        SC:{' '}
                        <strong className="font-mono text-slate-900">
                          {paisaToNprString(draftBillPreview.serviceChargePaisa)}
                        </strong>
                      </span>
                      <span>
                        VAT:{' '}
                        <strong className="font-mono text-slate-900">
                          {paisaToNprString(draftBillPreview.vatPaisa)}
                        </strong>
                      </span>
                    </div>
                    <div className="text-sm font-bold text-slate-900">
                      New Total:{' '}
                      <span className="font-mono text-[#0F6E56]">
                        {paisaToNprString(draftBillPreview.grandTotalPaisa)}
                      </span>
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setShowEditBillModal(false)}
                    className="min-h-[44px] px-4 rounded-xl border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-100"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="min-h-[44px] px-5 rounded-xl bg-[#0F6E56] text-white text-sm font-semibold hover:bg-[#0c5945] disabled:opacity-50"
                  >
                    {busy ? 'Saving Bill…' : 'Save Bill Changes'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}

        {/* Quick Discount Modal */}
        {showDiscountModal && (
          <div
            className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Apply bill discount"
          >
            <form
              onSubmit={handleApplyDiscount}
              className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-2xl p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold text-slate-900">Apply Bill Discount</h3>
                <button
                  type="button"
                  onClick={() => setShowDiscountModal(false)}
                  aria-label="Close"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div>
                <label
                  htmlFor="disc-npr"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Discount Amount (NPR)
                </label>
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
                <label
                  htmlFor="disc-reason"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Reason
                </label>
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
              <button
                type="submit"
                disabled={busy}
                className="w-full min-h-[48px] rounded-xl bg-[#0F6E56] text-white text-sm font-semibold"
              >
                Update Bill
              </button>
            </form>
          </div>
        )}

        {/* Outstanding Balance Override Modal */}
        {showOverrideCloseModal && activeSession && (
          <div
            className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Authorized unpaid session close"
          >
            <div className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold text-red-800">Unpaid Balance Warning</h3>
                <button
                  type="button"
                  onClick={() => setShowOverrideCloseModal(false)}
                  aria-label="Close"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <p className="text-sm text-slate-600">
                {activeSession.tableLabel} still has an unpaid balance of{' '}
                <strong className="font-mono">
                  {paisaToNprString(activeSession.outstandingPaisa)}
                </strong>
                . Closing without payment requires an audited owner override reason.
              </p>
              <div>
                <label
                  htmlFor="override-reason"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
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
    </>
  );
};
