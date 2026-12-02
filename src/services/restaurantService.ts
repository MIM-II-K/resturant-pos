import {
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  deleteDoc,
  deleteField,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { calculateConsolidatedBill, calculatePaymentSummary } from '../domain/money';
import {
  computeOrderItemLineTotalPaisa,
  normalizeCustomerBillingDetails,
  type CustomerBillingDetails,
} from '../domain/billing';
import {
  computeOrderRecipeDemands,
  computeWeightedAverageCostPaisa,
  getBaseUnit,
  toBaseQty,
} from '../domain/inventory';
import { canTransitionOrderStatus, formatOrderNumber } from '../domain/orders';
import { getNepaliDateKey } from '../domain/time';
import { isValidLogoUrl } from '../utils/logo';
import { generateQrToken } from './seedService';
import type {
  Ingredient,
  MeasurementUnit,
  MenuModifier,
  OrderItem,
  OrderStatus,
  PaymentMethod,
  PaymentRecord,
  QrOrderItemSummary,
  QrOrderRequest,
  RecipeLine,
  RestaurantConfig,
  StockReservation,
  UserRole,
} from '../domain/types';

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 9);
  return `${prefix}_${Date.now()}_${rand}`;
}

function isFirestoreSdkError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    typeof (err as { code: unknown }).code === 'string'
  );
}

export interface ActorContext {
  uid: string;
  email: string;
  role: UserRole;
}

// ── Table & Session Operations ────────────────────────────────────────────────

export async function openTableSession(
  restaurantId: string,
  tableId: string,
  customerCount: number,
  actor: ActorContext,
): Promise<string> {
  const sessionId = makeId('sess');
  const tableRef = doc(db, 'restaurants', restaurantId, 'tables', tableId);
  const sessionRef = doc(db, 'restaurants', restaurantId, 'tableSessions', sessionId);
  const nepaliDate = getNepaliDateKey();

  try {
    await runTransaction(db, async (tx) => {
      const tableSnap = await tx.get(tableRef);
      if (!tableSnap.exists()) throw new Error('Table not found.');
      const table = tableSnap.data();
      if (table.activeSessionId) {
        throw new Error(`${table.label} already has an active dining session.`);
      }
      if (table.status === 'CLOSED') {
        throw new Error(`${table.label} is closed. Re-open table in settings first.`);
      }
      const now = serverTimestamp();
      tx.set(sessionRef, {
        tableId,
        tableLabel: table.label,
        status: 'ACTIVE',
        customerCount: Math.max(1, Math.trunc(customerCount)),
        roundCount: 0,
        subtotalPaisa: 0,
        discountPaisa: 0,
        serviceChargePaisa: 0,
        vatPaisa: 0,
        grandTotalPaisa: 0,
        paidPaisa: 0,
        refundedPaisa: 0,
        outstandingPaisa: 0,
        openedByUid: actor.uid,
        nepaliDate,
        openedAt: now,
        updatedAt: now,
      });
      tx.update(tableRef, {
        status: 'OCCUPIED',
        activeSessionId: sessionId,
        updatedAt: now,
      });
    });
    return sessionId;
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.WRITE, `restaurants/${restaurantId}/tableSessions/${sessionId}`);
    throw err;
  }
}

export async function transferTableSession(
  restaurantId: string,
  fromTableId: string,
  toTableId: string,
  actor: ActorContext,
): Promise<void> {
  if (fromTableId === toTableId) throw new Error('Source and destination tables must differ.');
  const fromRef = doc(db, 'restaurants', restaurantId, 'tables', fromTableId);
  const toRef = doc(db, 'restaurants', restaurantId, 'tables', toTableId);

  try {
    let movedSessionId = '';
    let toTableLabel = '';

    await runTransaction(db, async (tx) => {
      const [fromSnap, toSnap] = await Promise.all([tx.get(fromRef), tx.get(toRef)]);
      if (!fromSnap.exists() || !toSnap.exists()) throw new Error('Table not found.');
      const fromTable = fromSnap.data();
      const toTable = toSnap.data();
      if (!fromTable.activeSessionId) throw new Error('Source table has no active session.');
      if (toTable.activeSessionId || toTable.status !== 'AVAILABLE') {
        throw new Error(`${toTable.label} is not available for transfer.`);
      }

      movedSessionId = fromTable.activeSessionId;
      toTableLabel = toTable.label;
      const sessionRef = doc(db, 'restaurants', restaurantId, 'tableSessions', movedSessionId);
      const sessionSnap = await tx.get(sessionRef);
      if (!sessionSnap.exists()) throw new Error('Active session missing.');
      const sessionData = sessionSnap.data();

      const now = serverTimestamp();
      tx.update(sessionRef, {
        tableId: toTableId,
        tableLabel: toTable.label,
        updatedAt: now,
      });
      tx.update(fromRef, {
        status: 'AVAILABLE',
        activeSessionId: '',
        updatedAt: now,
      });
      tx.update(toRef, {
        status: sessionData.status === 'BILL_REQUESTED' ? 'BILL_REQUESTED' : 'OCCUPIED',
        activeSessionId: movedSessionId,
        updatedAt: now,
      });
      tx.set(doc(db, 'restaurants', restaurantId, 'auditLogs', makeId('log')), {
        actorUid: actor.uid,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'TABLE_TRANSFERRED',
        entityType: 'tableSession',
        entityId: movedSessionId,
        details: `Transferred session from ${fromTable.label} to ${toTable.label}`,
        createdAt: now,
      });
    });

    // Update orders' tableId/tableLabel to keep kitchen display aligned
    if (movedSessionId) {
      const ordersSnap = await getDocs(
        query(collection(db, 'restaurants', restaurantId, 'orders'), where('sessionId', '==', movedSessionId)),
      );
      if (!ordersSnap.empty) {
        const batch = writeBatch(db);
        const now = serverTimestamp();
        ordersSnap.forEach((d) => {
          batch.update(d.ref, {
            tableId: toTableId,
            tableLabel: toTableLabel,
            updatedAt: now,
          });
        });
        await batch.commit();
      }
    }
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.WRITE, `restaurants/${restaurantId}/tables`);
    throw err;
  }
}

export async function requestSessionBill(
  restaurantId: string,
  sessionId: string,
  tableId: string,
): Promise<void> {
  const sessionRef = doc(db, 'restaurants', restaurantId, 'tableSessions', sessionId);
  const tableRef = doc(db, 'restaurants', restaurantId, 'tables', tableId);
  try {
    await runTransaction(db, async (tx) => {
      const [sSnap, tSnap] = await Promise.all([tx.get(sessionRef), tx.get(tableRef)]);
      if (!sSnap.exists() || !tSnap.exists()) throw new Error('Session or table not found.');
      if (sSnap.data().status === 'CLOSED') throw new Error('Session is already closed.');
      const now = serverTimestamp();
      tx.update(sessionRef, { status: 'BILL_REQUESTED', updatedAt: now });
      tx.update(tableRef, { status: 'BILL_REQUESTED', updatedAt: now });
    });
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.UPDATE, `restaurants/${restaurantId}/tableSessions/${sessionId}`);
    throw err;
  }
}

export async function closeTableSession(
  restaurantId: string,
  sessionId: string,
  actor: ActorContext,
  overrideReason?: string,
): Promise<void> {
  const sessionRef = doc(db, 'restaurants', restaurantId, 'tableSessions', sessionId);
  try {
    await runTransaction(db, async (tx) => {
      const sSnap = await tx.get(sessionRef);
      if (!sSnap.exists()) throw new Error('Session not found.');
      const sess = sSnap.data();
      if (sess.status === 'CLOSED') return;
      if (sess.outstandingPaisa > 0 && (!overrideReason || overrideReason.trim().length < 5)) {
        throw new Error('Outstanding balance remains. Record payment or enter an owner override reason.');
      }
      const tableRef = doc(db, 'restaurants', restaurantId, 'tables', sess.tableId);
      const tableSnap = await tx.get(tableRef);
      const now = serverTimestamp();

      const updatePayload: Record<string, unknown> = {
        status: 'CLOSED',
        closedByUid: actor.uid,
        closedAt: now,
        updatedAt: now,
      };
      if (overrideReason && overrideReason.trim()) {
        updatePayload.closeOverrideReason = overrideReason.trim().slice(0, 200);
      }
      tx.update(sessionRef, updatePayload);

      if (tableSnap.exists() && tableSnap.data().activeSessionId === sessionId) {
        tx.update(tableRef, {
          status: 'AVAILABLE',
          activeSessionId: '',
          updatedAt: now,
        });
      }

      if (sess.outstandingPaisa > 0) {
        tx.set(doc(db, 'restaurants', restaurantId, 'auditLogs', makeId('log')), {
          actorUid: actor.uid,
          actorEmail: actor.email,
          actorRole: actor.role,
          action: 'SESSION_CLOSED_WITH_BALANCE',
          entityType: 'tableSession',
          entityId: sessionId,
          details: `Closed ${sess.tableLabel} with unpaid balance ${sess.outstandingPaisa} paisa. Reason: ${overrideReason}`,
          createdAt: now,
        });
      }
    });
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.UPDATE, `restaurants/${restaurantId}/tableSessions/${sessionId}`);
    throw err;
  }
}

export async function updateSessionCustomerDetails(params: {
  restaurantId: string;
  sessionId: string;
  details: Partial<CustomerBillingDetails>;
  actor: ActorContext;
}): Promise<CustomerBillingDetails> {
  const { restaurantId, sessionId, details, actor } = params;
  const normalized = normalizeCustomerBillingDetails(details);
  const sessionRef = doc(db, 'restaurants', restaurantId, 'tableSessions', sessionId);

  try {
    await runTransaction(db, async (tx) => {
      const sSnap = await tx.get(sessionRef);
      if (!sSnap.exists()) throw new Error('Table session not found.');
      const sess = sSnap.data();
      const now = serverTimestamp();

      tx.update(sessionRef, {
        customerName: normalized.customerName ? normalized.customerName : deleteField(),
        customerPhone: normalized.customerPhone ? normalized.customerPhone : deleteField(),
        customerPan: normalized.customerPan ? normalized.customerPan : deleteField(),
        customerAddress: normalized.customerAddress ? normalized.customerAddress : deleteField(),
        updatedAt: now,
      });

      const summary = [
        normalized.customerName,
        normalized.customerPhone,
        normalized.customerPan ? `PAN:${normalized.customerPan}` : '',
      ]
        .filter(Boolean)
        .join(' | ');

      tx.set(doc(db, 'restaurants', restaurantId, 'auditLogs', makeId('log')), {
        actorUid: actor.uid,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'BILLING_CUSTOMER_UPDATED',
        entityType: 'tableSession',
        entityId: sessionId,
        details: summary
          ? `Updated customer billing info on ${sess.tableLabel}: ${summary}`.slice(0, 400)
          : `Cleared customer billing info on ${sess.tableLabel}`,
        createdAt: now,
      });
    });
    return normalized;
  } catch (err) {
    if (isFirestoreSdkError(err)) {
      handleFirestoreError(err, OperationType.UPDATE, `restaurants/${restaurantId}/tableSessions/${sessionId}`);
    }
    throw err;
  }
}

export async function reopenTableSession(
  restaurantId: string,
  sessionId: string,
  actor: ActorContext,
  reason: string,
): Promise<void> {
  if (!reason.trim()) throw new Error('Reopen reason is required.');
  const sessionRef = doc(db, 'restaurants', restaurantId, 'tableSessions', sessionId);
  try {
    await runTransaction(db, async (tx) => {
      const sSnap = await tx.get(sessionRef);
      if (!sSnap.exists()) throw new Error('Session not found.');
      const sess = sSnap.data();
      if (sess.status !== 'CLOSED') throw new Error('Session is already open.');
      const tableRef = doc(db, 'restaurants', restaurantId, 'tables', sess.tableId);
      const tSnap = await tx.get(tableRef);
      if (!tSnap.exists()) throw new Error('Table not found.');
      if (tSnap.data().activeSessionId) {
        throw new Error(`${tSnap.data().label} currently has another active session.`);
      }
      const now = serverTimestamp();
      tx.update(sessionRef, {
        status: 'ACTIVE',
        updatedAt: now,
      });
      tx.update(tableRef, {
        status: 'OCCUPIED',
        activeSessionId: sessionId,
        updatedAt: now,
      });
      tx.set(doc(db, 'restaurants', restaurantId, 'auditLogs', makeId('log')), {
        actorUid: actor.uid,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'SESSION_REOPENED',
        entityType: 'tableSession',
        entityId: sessionId,
        details: `Reopened ${sess.tableLabel} session. Reason: ${reason.trim()}`,
        createdAt: now,
      });
    });
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.UPDATE, `restaurants/${restaurantId}/tableSessions/${sessionId}`);
    throw err;
  }
}

// ── Staff Order Submission (Atomic + Idempotent + Multi-Round) ───────────────

export interface DraftOrderLineInput {
  menuItemId: string;
  name: string;
  qty: number;
  unitPricePaisa: number;
  modifiers: MenuModifier[];
  notes?: string;
}

export async function submitStaffOrderRound(params: {
  restaurantId: string;
  config: RestaurantConfig;
  tableId: string;
  existingSessionId?: string;
  customerCount?: number;
  lines: DraftOrderLineInput[];
  specialInstructions?: string;
  idempotencyKey: string;
  actor: ActorContext;
}): Promise<{ orderId: string; sessionId: string; orderNumber: string; deduplicated: boolean }> {
  const {
    restaurantId,
    config,
    tableId,
    existingSessionId,
    customerCount = 2,
    lines,
    specialInstructions,
    idempotencyKey,
    actor,
  } = params;

  if (lines.length === 0) throw new Error('Add at least one menu item before submitting.');

  const restRef = doc(db, 'restaurants', restaurantId);
  const tableRef = doc(db, 'restaurants', restaurantId, 'tables', tableId);
  const idempRef = doc(db, 'restaurants', restaurantId, 'idempotency', idempotencyKey);
  const nepaliDate = getNepaliDateKey();

  try {
    let resultOrderId = '';
    let resultSessionId = '';
    let resultOrderNumber = '';
    let deduplicated = false;

    await runTransaction(db, async (tx) => {
      const idempSnap = await tx.get(idempRef);
      if (idempSnap.exists()) {
        deduplicated = true;
        resultOrderId = idempSnap.data().entityId;
        resultSessionId = existingSessionId || '';
        return;
      }

      const [restSnap, tableSnap] = await Promise.all([tx.get(restRef), tx.get(tableRef)]);
      if (!restSnap.exists() || !tableSnap.exists()) throw new Error('Restaurant or table missing.');
      const restData = restSnap.data();
      const tableData = tableSnap.data();

      const targetSessionId = tableData.activeSessionId || existingSessionId || makeId('sess');
      const sessionRef = doc(db, 'restaurants', restaurantId, 'tableSessions', targetSessionId);
      const sessionSnap = tableData.activeSessionId ? await tx.get(sessionRef) : null;

      const nextSeq = (restData.orderSeq || 0) + 1;
      const orderNumber = formatOrderNumber(nextSeq);
      const orderId = makeId('ord');
      resultOrderId = orderId;
      resultSessionId = targetSessionId;
      resultOrderNumber = orderNumber;

      let orderSubtotalPaisa = 0;
      let totalItemCount = 0;
      const preparedItems: {
        id: string;
        menuItemId: string;
        name: string;
        qty: number;
        unitPricePaisa: number;
        modifierTotalPaisa: number;
        lineTotalPaisa: number;
        notes?: string;
        modifierSummary?: string;
      }[] = [];

      for (const line of lines) {
        const modTotal = line.modifiers.reduce((s, m) => s + Math.trunc(m.pricePaisa), 0);
        const lineTotal = (Math.trunc(line.unitPricePaisa) + modTotal) * Math.trunc(line.qty);
        orderSubtotalPaisa += lineTotal;
        totalItemCount += Math.trunc(line.qty);
        preparedItems.push({
          id: makeId('oi'),
          menuItemId: line.menuItemId,
          name: line.name,
          qty: Math.trunc(line.qty),
          unitPricePaisa: Math.trunc(line.unitPricePaisa),
          modifierTotalPaisa: modTotal,
          lineTotalPaisa: lineTotal,
          notes: line.notes?.trim() || undefined,
          modifierSummary: line.modifiers.length > 0 ? line.modifiers.map((m) => m.name).join(', ') : undefined,
        });
      }

      const prevSess = sessionSnap && sessionSnap.exists() ? sessionSnap.data() : null;
      if (prevSess && prevSess.status === 'CLOSED') {
        throw new Error('Cannot add orders to a closed session. Reopen session first.');
      }

      const roundNumber = prevSess ? (prevSess.roundCount || 0) + 1 : 1;
      const newSubtotalPaisa = (prevSess ? prevSess.subtotalPaisa : 0) + orderSubtotalPaisa;
      const discountPaisa = prevSess ? prevSess.discountPaisa : 0;
      const paidPaisa = prevSess ? prevSess.paidPaisa : 0;
      const refundedPaisa = prevSess ? prevSess.refundedPaisa : 0;

      const bill = calculateConsolidatedBill({
        subtotalPaisa: newSubtotalPaisa,
        discountPaisa,
        serviceChargeBps: config.serviceChargeBps,
        vatRateBps: config.vatRateBps,
        pricesIncludeVat: config.pricesIncludeVat,
        roundCashToRupee: config.roundCashToRupee,
      });

      const outstandingPaisa = bill.grandTotalPaisa - (paidPaisa - refundedPaisa);
      const now = serverTimestamp();

      tx.update(restRef, { orderSeq: nextSeq, updatedAt: now });

      if (!prevSess) {
        tx.set(sessionRef, {
          tableId,
          tableLabel: tableData.label,
          status: 'ACTIVE',
          customerCount: Math.max(1, Math.trunc(customerCount)),
          roundCount: 1,
          subtotalPaisa: bill.subtotalPaisa,
          discountPaisa: bill.discountPaisa,
          serviceChargePaisa: bill.serviceChargePaisa,
          vatPaisa: bill.vatPaisa,
          grandTotalPaisa: bill.grandTotalPaisa,
          paidPaisa: 0,
          refundedPaisa: 0,
          outstandingPaisa,
          openedByUid: actor.uid,
          nepaliDate,
          openedAt: now,
          updatedAt: now,
        });
      } else {
        tx.update(sessionRef, {
          roundCount: roundNumber,
          subtotalPaisa: bill.subtotalPaisa,
          serviceChargePaisa: bill.serviceChargePaisa,
          vatPaisa: bill.vatPaisa,
          grandTotalPaisa: bill.grandTotalPaisa,
          outstandingPaisa,
          updatedAt: now,
        });
      }

      tx.update(tableRef, {
        status: prevSess?.status === 'BILL_REQUESTED' ? 'BILL_REQUESTED' : 'OCCUPIED',
        activeSessionId: targetSessionId,
        updatedAt: now,
      });

      const orderDoc: Record<string, unknown> = {
        sessionId: targetSessionId,
        tableId,
        tableLabel: tableData.label,
        roundNumber,
        orderNumber,
        source: 'STAFF',
        status: 'SUBMITTED',
        idempotencyKey,
        subtotalPaisa: orderSubtotalPaisa,
        itemCount: totalItemCount,
        createdByUid: actor.uid,
        nepaliDate,
        createdAt: now,
        updatedAt: now,
      };
      if (specialInstructions?.trim()) {
        orderDoc.specialInstructions = specialInstructions.trim().slice(0, 300);
      }

      tx.set(doc(db, 'restaurants', restaurantId, 'orders', orderId), orderDoc);

      for (const item of preparedItems) {
        const itemDoc: Record<string, unknown> = {
          orderId,
          sessionId: targetSessionId,
          menuItemId: item.menuItemId,
          name: item.name,
          qty: item.qty,
          unitPricePaisa: item.unitPricePaisa,
          modifierTotalPaisa: item.modifierTotalPaisa,
          lineTotalPaisa: item.lineTotalPaisa,
          status: 'SUBMITTED',
          inventoryConsumed: false,
          createdAt: now,
          updatedAt: now,
        };
        if (item.notes) itemDoc.notes = item.notes.slice(0, 200);
        if (item.modifierSummary) itemDoc.modifierSummary = item.modifierSummary.slice(0, 200);
        tx.set(doc(db, 'restaurants', restaurantId, 'orders', orderId, 'items', item.id), itemDoc);
      }

      tx.set(doc(db, 'restaurants', restaurantId, 'orders', orderId, 'statusHistory', makeId('hist')), {
        orderId,
        fromStatus: 'NEW',
        toStatus: 'SUBMITTED',
        actorUid: actor.uid,
        note: `Round ${roundNumber} submitted by staff`,
        createdAt: now,
      });

      tx.set(idempRef, {
        entityType: 'ORDER',
        entityId: orderId,
        createdByUid: actor.uid,
        createdAt: now,
      });
    });

    return { orderId: resultOrderId, sessionId: resultSessionId, orderNumber: resultOrderNumber, deduplicated };
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.WRITE, `restaurants/${restaurantId}/orders`);
    throw err;
  }
}

// ── Order Lifecycle & Transaction-Safe Recipe Inventory ──────────────────────

export async function transitionOrderStatus(params: {
  restaurantId: string;
  config: RestaurantConfig;
  orderId: string;
  targetStatus: OrderStatus;
  actor: ActorContext;
  cancelReason?: string;
  allowNegativeOverride?: boolean;
}): Promise<void> {
  const { restaurantId, config, orderId, targetStatus, actor, cancelReason, allowNegativeOverride } = params;

  const orderRef = doc(db, 'restaurants', restaurantId, 'orders', orderId);
  const itemsSnap = await getDocs(collection(db, 'restaurants', restaurantId, 'orders', orderId, 'items'));
  const orderItems: OrderItem[] = itemsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<OrderItem, 'id'>) }));

  // Preload recipe lines for menu items in this order
  const recipesByMenuItem: Record<string, RecipeLine[]> = {};
  if (targetStatus === 'ACCEPTED') {
    const uniqueMenuIds = Array.from(new Set(orderItems.map((i) => i.menuItemId)));
    await Promise.all(
      uniqueMenuIds.map(async (menuItemId) => {
        const linesSnap = await getDocs(collection(db, 'restaurants', restaurantId, 'recipes', menuItemId, 'lines'));
        recipesByMenuItem[menuItemId] = linesSnap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<RecipeLine, 'id'>),
        }));
      }),
    );
  }

  // Preload existing reservations for this order if consuming or cancelling
  const resSnap =
    targetStatus === 'PREPARING' || targetStatus === 'READY' || targetStatus === 'CANCELLED'
      ? await getDocs(query(collection(db, 'restaurants', restaurantId, 'stockReservations'), where('orderId', '==', orderId)))
      : null;

  // Preload sibling orders in the session if cancelling (to recalculate consolidated bill)
  const orderPreSnap = await getDocs(query(collection(db, 'restaurants', restaurantId, 'orders'), where('__name__', '==', orderId)));
  const currentSessionId = orderPreSnap.docs[0]?.data()?.sessionId as string | undefined;
  const sessionOrdersSnap =
    targetStatus === 'CANCELLED' && currentSessionId
      ? await getDocs(query(collection(db, 'restaurants', restaurantId, 'orders'), where('sessionId', '==', currentSessionId)))
      : null;

  const nepaliDate = getNepaliDateKey();

  try {
    await runTransaction(db, async (tx) => {
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) throw new Error('Order not found.');
      const order = orderSnap.data();
      const fromStatus = order.status as OrderStatus;

      if (fromStatus === targetStatus) return;
      if (!canTransitionOrderStatus(fromStatus, targetStatus, actor.role)) {
        throw new Error(`Invalid status transition from ${fromStatus} to ${targetStatus} for ${actor.role}.`);
      }
      if (targetStatus === 'CANCELLED' && (!cancelReason || cancelReason.trim().length < 3)) {
        throw new Error('Cancellation reason is required.');
      }

      // Read all needed ingredients upfront before any writes
      const demands =
        targetStatus === 'ACCEPTED'
          ? computeOrderRecipeDemands(
              orderItems.filter((i) => i.status !== 'CANCELLED').map((i) => ({ menuItemId: i.menuItemId, qty: i.qty })),
              recipesByMenuItem,
            )
          : [];

      const reservationsToProcess = resSnap
        ? resSnap.docs.map((d) => ({ id: d.id, ref: d.ref, ...(d.data() as Omit<StockReservation, 'id'>) }))
        : [];
      const ingredientIds = new Set<string>();
      for (const d of demands) ingredientIds.add(d.ingredientId);
      for (const r of reservationsToProcess) ingredientIds.add(r.ingredientId as string);

      const ingMap = new Map<string, { ref: ReturnType<typeof doc>; data: Ingredient }>();
      for (const ingId of ingredientIds) {
        const ref = doc(db, 'restaurants', restaurantId, 'ingredients', ingId);
        const snap = await tx.get(ref);
        if (snap.exists()) {
          ingMap.set(ingId, { ref, data: { id: snap.id, ...(snap.data() as Omit<Ingredient, 'id'>) } });
        }
      }

      // If cancelling, read session doc to recalculate bill
      const sessionRef = doc(db, 'restaurants', restaurantId, 'tableSessions', order.sessionId);
      const sessionSnap = targetStatus === 'CANCELLED' ? await tx.get(sessionRef) : null;

      const now = serverTimestamp();

      // 1. ACCEPTED -> Reserve estimated recipe ingredients
      if (targetStatus === 'ACCEPTED') {
        let usedOverride = false;
        for (const item of orderItems) {
          if (item.status === 'CANCELLED') continue;
          const lines = recipesByMenuItem[item.menuItemId] || [];
          for (const line of lines) {
            const need = line.baseQtyPerServing * item.qty;
            const entry = ingMap.get(line.ingredientId);
            if (!entry || need <= 0) continue;
            const avail = entry.data.currentBaseQty - entry.data.reservedBaseQty;
            if (avail < need) {
              if (!config.allowNegativeStockOverride || !allowNegativeOverride) {
                throw new Error(
                  `Shortage: ${entry.data.name} needs ${need}${entry.data.baseUnit}, only ${avail}${entry.data.baseUnit} available.`,
                );
              }
              usedOverride = true;
            }
            entry.data.reservedBaseQty += need;
            const resId = `res_${orderId}_${item.id}_${line.ingredientId}`;
            tx.set(doc(db, 'restaurants', restaurantId, 'stockReservations', resId), {
              orderId,
              orderItemId: item.id,
              ingredientId: line.ingredientId,
              baseQty: need,
              status: 'RESERVED',
              createdAt: now,
              updatedAt: now,
            });
            tx.set(doc(db, 'restaurants', restaurantId, 'inventoryTransactions', makeId('itx')), {
              ingredientId: line.ingredientId,
              ingredientName: entry.data.name,
              type: 'RESERVE',
              deltaBaseQty: need,
              referenceId: orderId,
              reason: `Reserved for ${order.orderNumber} (${item.name} x${item.qty})`,
              nepaliDate,
              actorUid: actor.uid,
              createdAt: now,
            });
          }
        }
        for (const entry of ingMap.values()) {
          tx.update(entry.ref, {
            reservedBaseQty: entry.data.reservedBaseQty,
            updatedAt: now,
          });
        }
        if (usedOverride) {
          tx.set(doc(db, 'restaurants', restaurantId, 'auditLogs', makeId('log')), {
            actorUid: actor.uid,
            actorEmail: actor.email,
            actorRole: actor.role,
            action: 'NEGATIVE_STOCK_OVERRIDE',
            entityType: 'order',
            entityId: orderId,
            details: `Accepted ${order.orderNumber} despite insufficient software stock.`,
            createdAt: now,
          });
        }
      }

      // 2. PREPARING / READY -> Consume RESERVED stock exactly once
      if (targetStatus === 'PREPARING' || targetStatus === 'READY') {
        for (const r of reservationsToProcess) {
          if (r.status !== 'RESERVED') continue; // Duplicate deduction guard
          const entry = ingMap.get(r.ingredientId as string);
          const qty = r.baseQty as number;
          if (entry) {
            entry.data.currentBaseQty -= qty;
            entry.data.reservedBaseQty = Math.max(0, entry.data.reservedBaseQty - qty);
            tx.set(doc(db, 'restaurants', restaurantId, 'inventoryTransactions', makeId('itx')), {
              ingredientId: r.ingredientId,
              ingredientName: entry.data.name,
              type: 'CONSUME',
              deltaBaseQty: -qty,
              referenceId: orderId,
              reason: `Consumed in kitchen for ${order.orderNumber}`,
              nepaliDate,
              actorUid: actor.uid,
              createdAt: now,
            });
          }
          tx.update(r.ref, { status: 'CONSUMED', updatedAt: now });
        }
        for (const entry of ingMap.values()) {
          tx.update(entry.ref, {
            currentBaseQty: entry.data.currentBaseQty,
            reservedBaseQty: entry.data.reservedBaseQty,
            updatedAt: now,
          });
        }
      }

      // 3. CANCELLED -> Release unused RESERVED stock + recalculate session bill
      if (targetStatus === 'CANCELLED') {
        for (const r of reservationsToProcess) {
          if (r.status !== 'RESERVED') continue;
          const entry = ingMap.get(r.ingredientId as string);
          const qty = r.baseQty as number;
          if (entry) {
            entry.data.reservedBaseQty = Math.max(0, entry.data.reservedBaseQty - qty);
            tx.set(doc(db, 'restaurants', restaurantId, 'inventoryTransactions', makeId('itx')), {
              ingredientId: r.ingredientId,
              ingredientName: entry.data.name,
              type: 'RELEASE',
              deltaBaseQty: qty,
              referenceId: orderId,
              reason: `Released on cancel of ${order.orderNumber}`,
              nepaliDate,
              actorUid: actor.uid,
              createdAt: now,
            });
          }
          tx.update(r.ref, { status: 'RELEASED', updatedAt: now });
        }
        for (const entry of ingMap.values()) {
          tx.update(entry.ref, {
            reservedBaseQty: entry.data.reservedBaseQty,
            updatedAt: now,
          });
        }

        if (sessionSnap && sessionSnap.exists() && sessionOrdersSnap) {
          const sess = sessionSnap.data();
          let newSubtotal = 0;
          let activeRounds = 0;
          sessionOrdersSnap.docs.forEach((d) => {
            if (d.id === orderId) return;
            const o = d.data();
            if (o.status !== 'CANCELLED' && o.status !== 'DRAFT') {
              newSubtotal += o.subtotalPaisa || 0;
              activeRounds += 1;
            }
          });
          const bill = calculateConsolidatedBill({
            subtotalPaisa: newSubtotal,
            discountPaisa: sess.discountPaisa || 0,
            serviceChargeBps: config.serviceChargeBps,
            vatRateBps: config.vatRateBps,
            pricesIncludeVat: config.pricesIncludeVat,
            roundCashToRupee: config.roundCashToRupee,
          });
          const netCollected = (sess.paidPaisa || 0) - (sess.refundedPaisa || 0);
          tx.update(sessionRef, {
            roundCount: activeRounds,
            subtotalPaisa: bill.subtotalPaisa,
            discountPaisa: bill.discountPaisa,
            serviceChargePaisa: bill.serviceChargePaisa,
            vatPaisa: bill.vatPaisa,
            grandTotalPaisa: bill.grandTotalPaisa,
            outstandingPaisa: bill.grandTotalPaisa - netCollected,
            updatedAt: now,
          });
        }

        tx.set(doc(db, 'restaurants', restaurantId, 'auditLogs', makeId('log')), {
          actorUid: actor.uid,
          actorEmail: actor.email,
          actorRole: actor.role,
          action: 'ORDER_CANCELLED',
          entityType: 'order',
          entityId: orderId,
          details: `Cancelled ${order.orderNumber}. Reason: ${cancelReason}`,
          createdAt: now,
        });
      }

      // 4. Update Order and Item documents
      const orderUpdate: Record<string, unknown> = {
        status: targetStatus,
        updatedAt: now,
      };
      if (targetStatus === 'ACCEPTED') orderUpdate.acceptedByUid = actor.uid;
      if (targetStatus === 'READY') orderUpdate.readyAt = now;
      if (targetStatus === 'CANCELLED' && cancelReason) orderUpdate.cancelReason = cancelReason.trim().slice(0, 200);
      tx.update(orderRef, orderUpdate);

      for (const item of orderItems) {
        if (item.status === 'CANCELLED') continue;
        const itemUpdate: Record<string, unknown> = {
          status: targetStatus === 'COMPLETED' ? 'SERVED' : targetStatus,
          updatedAt: now,
        };
        if (targetStatus === 'PREPARING' || targetStatus === 'READY') {
          itemUpdate.inventoryConsumed = true;
        }
        tx.update(doc(db, 'restaurants', restaurantId, 'orders', orderId, 'items', item.id), itemUpdate);
      }

      tx.set(doc(db, 'restaurants', restaurantId, 'orders', orderId, 'statusHistory', makeId('hist')), {
        orderId,
        fromStatus,
        toStatus: targetStatus,
        actorUid: actor.uid,
        note: cancelReason?.trim() || `Transitioned to ${targetStatus}`,
        createdAt: now,
      });
    });
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.UPDATE, `restaurants/${restaurantId}/orders/${orderId}`);
    throw err;
  }
}

// ── Customer QR Ordering & Kitchen Promotion ─────────────────────────────────

export async function submitCustomerQrOrder(params: {
  restaurantId: string;
  qrToken: string;
  tableId: string;
  tableLabel: string;
  itemsSummary: QrOrderItemSummary[];
  specialInstructions?: string;
  idempotencyKey: string;
}): Promise<void> {
  const { restaurantId, qrToken, tableId, tableLabel, itemsSummary, specialInstructions, idempotencyKey } = params;
  const qrOrderRef = doc(db, 'restaurants', restaurantId, 'qrOrders', idempotencyKey);
  const now = serverTimestamp();

  const cleanItems = itemsSummary.slice(0, 20).map((item) => {
    const obj: Record<string, unknown> = {
      menuItemId: item.menuItemId,
      name: item.name.slice(0, 100),
      qty: Math.max(1, Math.min(100, Math.trunc(item.qty))),
    };
    if (item.notes?.trim()) obj.notes = item.notes.trim().slice(0, 200);
    if (item.modifierSummary?.trim()) obj.modifierSummary = item.modifierSummary.trim().slice(0, 200);
    return obj;
  });

  const payload: Record<string, unknown> = {
    qrToken,
    tableId,
    tableLabel,
    idempotencyKey,
    itemsSummary: cleanItems,
    status: 'PENDING',
    createdAt: now,
    updatedAt: now,
  };
  if (specialInstructions?.trim()) {
    payload.specialInstructions = specialInstructions.trim().slice(0, 300);
  }

  try {
    await setDoc(qrOrderRef, payload);
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.CREATE, `restaurants/${restaurantId}/qrOrders/${idempotencyKey}`);
    throw err;
  }
}

export async function acceptQrOrderIntoKitchen(params: {
  restaurantId: string;
  config: RestaurantConfig;
  qrOrder: QrOrderRequest;
  actor: ActorContext;
  menuItemsById: Record<string, { pricePaisa: number; name: string }>;
}): Promise<string> {
  const { restaurantId, config, qrOrder, actor, menuItemsById } = params;
  const qrRef = doc(db, 'restaurants', restaurantId, 'qrOrders', qrOrder.id);
  const restRef = doc(db, 'restaurants', restaurantId);
  const tableRef = doc(db, 'restaurants', restaurantId, 'tables', qrOrder.tableId);
  const nepaliDate = getNepaliDateKey();

  try {
    let createdOrderId = '';
    await runTransaction(db, async (tx) => {
      const [qrSnap, restSnap, tableSnap] = await Promise.all([
        tx.get(qrRef),
        tx.get(restRef),
        tx.get(tableRef),
      ]);
      if (!qrSnap.exists()) throw new Error('QR order request not found.');
      if (qrSnap.data().status !== 'PENDING') throw new Error('QR order already processed.');
      if (!restSnap.exists() || !tableSnap.exists()) throw new Error('Table or restaurant missing.');

      const restData = restSnap.data();
      const tableData = tableSnap.data();
      const targetSessionId = tableData.activeSessionId || makeId('sess');
      const sessionRef = doc(db, 'restaurants', restaurantId, 'tableSessions', targetSessionId);
      const sessionSnap = tableData.activeSessionId ? await tx.get(sessionRef) : null;
      const prevSess = sessionSnap && sessionSnap.exists() ? sessionSnap.data() : null;

      const nextSeq = (restData.orderSeq || 0) + 1;
      const orderNumber = formatOrderNumber(nextSeq);
      const orderId = makeId('ord');
      createdOrderId = orderId;

      let subtotalPaisa = 0;
      let itemCount = 0;
      const orderItems = qrOrder.itemsSummary.map((line) => {
        const menuItem = menuItemsById[line.menuItemId];
        const unitPrice = menuItem ? menuItem.pricePaisa : 0;
        const lineTotal = unitPrice * line.qty;
        subtotalPaisa += lineTotal;
        itemCount += line.qty;
        return {
          id: makeId('oi'),
          menuItemId: line.menuItemId,
          name: menuItem?.name || line.name,
          qty: line.qty,
          unitPricePaisa: unitPrice,
          lineTotalPaisa: lineTotal,
          notes: line.notes,
          modifierSummary: line.modifierSummary,
        };
      });

      const roundNumber = prevSess ? (prevSess.roundCount || 0) + 1 : 1;
      const newSubtotalPaisa = (prevSess ? prevSess.subtotalPaisa : 0) + subtotalPaisa;
      const discountPaisa = prevSess ? prevSess.discountPaisa : 0;
      const paidPaisa = prevSess ? prevSess.paidPaisa : 0;
      const refundedPaisa = prevSess ? prevSess.refundedPaisa : 0;

      const bill = calculateConsolidatedBill({
        subtotalPaisa: newSubtotalPaisa,
        discountPaisa,
        serviceChargeBps: config.serviceChargeBps,
        vatRateBps: config.vatRateBps,
        pricesIncludeVat: config.pricesIncludeVat,
        roundCashToRupee: config.roundCashToRupee,
      });

      const now = serverTimestamp();
      tx.update(restRef, { orderSeq: nextSeq, updatedAt: now });

      if (!prevSess) {
        tx.set(sessionRef, {
          tableId: qrOrder.tableId,
          tableLabel: tableData.label,
          status: 'ACTIVE',
          customerCount: 2,
          roundCount: 1,
          subtotalPaisa: bill.subtotalPaisa,
          discountPaisa: 0,
          serviceChargePaisa: bill.serviceChargePaisa,
          vatPaisa: bill.vatPaisa,
          grandTotalPaisa: bill.grandTotalPaisa,
          paidPaisa: 0,
          refundedPaisa: 0,
          outstandingPaisa: bill.grandTotalPaisa,
          openedByUid: actor.uid,
          nepaliDate,
          openedAt: now,
          updatedAt: now,
        });
      } else {
        tx.update(sessionRef, {
          roundCount: roundNumber,
          subtotalPaisa: bill.subtotalPaisa,
          serviceChargePaisa: bill.serviceChargePaisa,
          vatPaisa: bill.vatPaisa,
          grandTotalPaisa: bill.grandTotalPaisa,
          outstandingPaisa: bill.grandTotalPaisa - (paidPaisa - refundedPaisa),
          updatedAt: now,
        });
      }

      tx.update(tableRef, {
        status: prevSess?.status === 'BILL_REQUESTED' ? 'BILL_REQUESTED' : 'OCCUPIED',
        activeSessionId: targetSessionId,
        updatedAt: now,
      });

      const orderDoc: Record<string, unknown> = {
        sessionId: targetSessionId,
        tableId: qrOrder.tableId,
        tableLabel: tableData.label,
        roundNumber,
        orderNumber,
        source: 'QR',
        status: 'SUBMITTED',
        idempotencyKey: qrOrder.idempotencyKey,
        subtotalPaisa,
        itemCount,
        createdByUid: actor.uid,
        nepaliDate,
        createdAt: now,
        updatedAt: now,
      };
      if (qrOrder.specialInstructions) orderDoc.specialInstructions = qrOrder.specialInstructions;
      tx.set(doc(db, 'restaurants', restaurantId, 'orders', orderId), orderDoc);

      for (const item of orderItems) {
        const itemDoc: Record<string, unknown> = {
          orderId,
          sessionId: targetSessionId,
          menuItemId: item.menuItemId,
          name: item.name,
          qty: item.qty,
          unitPricePaisa: item.unitPricePaisa,
          modifierTotalPaisa: 0,
          lineTotalPaisa: item.lineTotalPaisa,
          status: 'SUBMITTED',
          inventoryConsumed: false,
          createdAt: now,
          updatedAt: now,
        };
        if (item.notes) itemDoc.notes = item.notes;
        if (item.modifierSummary) itemDoc.modifierSummary = item.modifierSummary;
        tx.set(doc(db, 'restaurants', restaurantId, 'orders', orderId, 'items', item.id), itemDoc);
      }

      tx.update(qrRef, {
        status: 'ACCEPTED',
        linkedOrderId: orderId,
        updatedAt: now,
      });
    });
    return createdOrderId;
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.WRITE, `restaurants/${restaurantId}/qrOrders/${qrOrder.id}`);
    throw err;
  }
}

export async function rejectQrOrder(restaurantId: string, qrOrderId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'restaurants', restaurantId, 'qrOrders', qrOrderId), {
      status: 'REJECTED',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.UPDATE, `restaurants/${restaurantId}/qrOrders/${qrOrderId}`);
    throw err;
  }
}

// ── Billing & Immutable Payments / Refunds ───────────────────────────────────

export async function applySessionDiscount(params: {
  restaurantId: string;
  config: RestaurantConfig;
  sessionId: string;
  discountPaisa: number;
  discountReason: string;
  actor: ActorContext;
}): Promise<void> {
  const { restaurantId, config, sessionId, discountPaisa, discountReason, actor } = params;
  const sessionRef = doc(db, 'restaurants', restaurantId, 'tableSessions', sessionId);
  try {
    await runTransaction(db, async (tx) => {
      const sSnap = await tx.get(sessionRef);
      if (!sSnap.exists()) throw new Error('Session not found.');
      const sess = sSnap.data();
      const bill = calculateConsolidatedBill({
        subtotalPaisa: sess.subtotalPaisa,
        discountPaisa: Math.max(0, Math.trunc(discountPaisa)),
        serviceChargeBps: config.serviceChargeBps,
        vatRateBps: config.vatRateBps,
        pricesIncludeVat: config.pricesIncludeVat,
        roundCashToRupee: config.roundCashToRupee,
      });
      const netCollected = (sess.paidPaisa || 0) - (sess.refundedPaisa || 0);
      const now = serverTimestamp();
      tx.update(sessionRef, {
        discountPaisa: bill.discountPaisa,
        discountReason: discountReason.trim().slice(0, 160),
        serviceChargePaisa: bill.serviceChargePaisa,
        vatPaisa: bill.vatPaisa,
        grandTotalPaisa: bill.grandTotalPaisa,
        outstandingPaisa: bill.grandTotalPaisa - netCollected,
        updatedAt: now,
      });
      tx.set(doc(db, 'restaurants', restaurantId, 'auditLogs', makeId('log')), {
        actorUid: actor.uid,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'DISCOUNT_APPLIED',
        entityType: 'tableSession',
        entityId: sessionId,
        details: `Applied discount ${bill.discountPaisa} paisa to ${sess.tableLabel}: ${discountReason}`,
        createdAt: now,
      });
    });
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.UPDATE, `restaurants/${restaurantId}/tableSessions/${sessionId}`);
    throw err;
  }
}

export interface BillItemEditInput {
  orderId: string;
  itemId: string;
  qty: number;
  unitPricePaisa: number;
  notes?: string;
  cancelled?: boolean;
}

export interface NewBillItemInput {
  menuItemId: string;
  name: string;
  qty: number;
  unitPricePaisa: number;
  notes?: string;
}

export async function saveSessionBillEdits(params: {
  restaurantId: string;
  config: RestaurantConfig;
  sessionId: string;
  customerCount: number;
  customerDetails: Partial<CustomerBillingDetails>;
  discountPaisa: number;
  discountReason: string;
  itemEdits: BillItemEditInput[];
  addedItems: NewBillItemInput[];
  actor: ActorContext;
}): Promise<void> {
  const {
    restaurantId,
    config,
    sessionId,
    customerCount,
    customerDetails,
    discountPaisa,
    discountReason,
    itemEdits,
    addedItems,
    actor,
  } = params;

  const restRef = doc(db, 'restaurants', restaurantId);
  const sessionRef = doc(db, 'restaurants', restaurantId, 'tableSessions', sessionId);
  const normalizedCust = normalizeCustomerBillingDetails(customerDetails);
  const nepaliDate = getNepaliDateKey();

  // Preload orders in session and their items before entering transaction
  const sessionOrdersSnap = await getDocs(
    query(collection(db, 'restaurants', restaurantId, 'orders'), where('sessionId', '==', sessionId)),
  );
  const activeOrders = sessionOrdersSnap.docs.filter((d) => {
    const st = d.data().status;
    return st !== 'CANCELLED' && st !== 'DRAFT';
  });

  const preloadedOrderItems = new Map<string, OrderItem[]>();
  await Promise.all(
    activeOrders.map(async (oDoc) => {
      const iSnap = await getDocs(collection(db, 'restaurants', restaurantId, 'orders', oDoc.id, 'items'));
      preloadedOrderItems.set(
        oDoc.id,
        iSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<OrderItem, 'id'>) })),
      );
    }),
  );

  // Preload any RESERVED stock reservations for items being cancelled
  const cancelledOrderIds = Array.from(
    new Set(itemEdits.filter((e) => e.cancelled).map((e) => e.orderId)),
  );
  const preloadedReservations = new Map<string, { id: string; data: StockReservation }[]>();
  await Promise.all(
    cancelledOrderIds.map(async (orderId) => {
      const rSnap = await getDocs(
        query(collection(db, 'restaurants', restaurantId, 'stockReservations'), where('orderId', '==', orderId)),
      );
      preloadedReservations.set(
        orderId,
        rSnap.docs
          .filter((d) => d.data().status === 'RESERVED')
          .map((d) => ({ id: d.id, data: d.data() as StockReservation })),
      );
    }),
  );

  try {
    await runTransaction(db, async (tx) => {
      const [restSnap, sessSnap] = await Promise.all([tx.get(restRef), tx.get(sessionRef)]);
      if (!restSnap.exists() || !sessSnap.exists()) throw new Error('Restaurant or table session not found.');
      const restData = restSnap.data();
      const sess = sessSnap.data();
      if (sess.status === 'CLOSED') {
        throw new Error('Cannot edit a closed session. Reopen the session first.');
      }

      // Read all active order docs & edited item docs upfront (reads before writes)
      const orderRefs = activeOrders.map((d) => doc(db, 'restaurants', restaurantId, 'orders', d.id));
      const orderSnaps = await Promise.all(orderRefs.map((ref) => tx.get(ref)));

      const editByKey = new Map<string, BillItemEditInput>();
      for (const edit of itemEdits) {
        editByKey.set(`${edit.orderId}::${edit.itemId}`, edit);
      }

      const itemRefsToRead = itemEdits.map((e) =>
        doc(db, 'restaurants', restaurantId, 'orders', e.orderId, 'items', e.itemId),
      );
      const itemSnaps = await Promise.all(itemRefsToRead.map((ref) => tx.get(ref)));
      const liveItemMap = new Map<string, { ref: ReturnType<typeof doc>; data: OrderItem }>();
      itemSnaps.forEach((snap, idx) => {
        if (snap.exists()) {
          const e = itemEdits[idx];
          liveItemMap.set(`${e.orderId}::${e.itemId}`, {
            ref: snap.ref,
            data: { id: snap.id, ...(snap.data() as Omit<OrderItem, 'id'>) },
          });
        }
      });

      // Read reservations & ingredients upfront for cancelled items
      const cancelledItemIds = new Set(itemEdits.filter((e) => e.cancelled).map((e) => e.itemId));
      const reservationRefs: { ref: ReturnType<typeof doc>; itemId: string; ingredientId: string; baseQty: number }[] = [];
      for (const orderId of cancelledOrderIds) {
        for (const r of preloadedReservations.get(orderId) || []) {
          if (cancelledItemIds.has(r.data.orderItemId)) {
            reservationRefs.push({
              ref: doc(db, 'restaurants', restaurantId, 'stockReservations', r.id),
              itemId: r.data.orderItemId,
              ingredientId: r.data.ingredientId,
              baseQty: r.data.baseQty,
            });
          }
        }
      }
      const resSnaps = await Promise.all(reservationRefs.map((r) => tx.get(r.ref)));
      const uniqueIngredientIds = Array.from(new Set(reservationRefs.map((r) => r.ingredientId)));
      const ingMap = new Map<string, { ref: ReturnType<typeof doc>; data: Ingredient }>();
      for (const ingId of uniqueIngredientIds) {
        const ref = doc(db, 'restaurants', restaurantId, 'ingredients', ingId);
        const snap = await tx.get(ref);
        if (snap.exists()) {
          ingMap.set(ingId, { ref, data: { id: snap.id, ...(snap.data() as Omit<Ingredient, 'id'>) } });
        }
      }

      const now = serverTimestamp();

      // Release reservations for cancelled unconsumed items
      resSnaps.forEach((snap, idx) => {
        if (!snap.exists()) return;
        const rData = snap.data();
        if (rData.status !== 'RESERVED') return;
        const meta = reservationRefs[idx];
        const ingEntry = ingMap.get(meta.ingredientId);
        if (ingEntry) {
          ingEntry.data.reservedBaseQty = Math.max(0, ingEntry.data.reservedBaseQty - meta.baseQty);
          tx.set(doc(db, 'restaurants', restaurantId, 'inventoryTransactions', makeId('itx')), {
            ingredientId: meta.ingredientId,
            ingredientName: ingEntry.data.name,
            type: 'RELEASE',
            deltaBaseQty: meta.baseQty,
            referenceId: rData.orderId,
            reason: `Released via bill edit on ${sess.tableLabel}`,
            nepaliDate,
            actorUid: actor.uid,
            createdAt: now,
          });
        }
        tx.update(snap.ref, { status: 'RELEASED', updatedAt: now });
      });
      for (const ingEntry of ingMap.values()) {
        tx.update(ingEntry.ref, {
          reservedBaseQty: ingEntry.data.reservedBaseQty,
          updatedAt: now,
        });
      }

      // Compute updated orders & items
      let newSessionSubtotalPaisa = 0;
      let activeRoundCount = 0;
      let maxRoundNumber = 0;

      orderSnaps.forEach((oSnap) => {
        if (!oSnap.exists()) return;
        const oData = oSnap.data();
        if (oData.status === 'CANCELLED' || oData.status === 'DRAFT') return;
        maxRoundNumber = Math.max(maxRoundNumber, oData.roundNumber || 0);

        const items = preloadedOrderItems.get(oSnap.id) || [];
        let orderSubtotal = 0;
        let orderItemCount = 0;
        let hasActiveItem = false;
        let orderModified = false;

        for (const item of items) {
          const edit = editByKey.get(`${oSnap.id}::${item.id}`);
          const live = liveItemMap.get(`${oSnap.id}::${item.id}`);
          const baseItem = live?.data || item;

          if (edit && live) {
            if (edit.cancelled) {
              if (baseItem.status !== 'CANCELLED') {
                orderModified = true;
                tx.update(live.ref, {
                  status: 'CANCELLED',
                  lineTotalPaisa: 0,
                  updatedAt: now,
                });
              }
              continue;
            }

            const newQty = Math.min(100, Math.max(1, Math.trunc(edit.qty)));
            const newUnit = Math.max(0, Math.trunc(edit.unitPricePaisa));
            const modTotal = Math.max(0, Math.trunc(baseItem.modifierTotalPaisa || 0));
            const newLineTotal = computeOrderItemLineTotalPaisa(newQty, newUnit, modTotal);
            const newNotes = (edit.notes ?? '').trim().slice(0, 200);
            const oldNotes = (baseItem.notes ?? '').trim();

            if (
              newQty !== baseItem.qty ||
              newUnit !== baseItem.unitPricePaisa ||
              newLineTotal !== baseItem.lineTotalPaisa ||
              newNotes !== oldNotes
            ) {
              orderModified = true;
              tx.update(live.ref, {
                qty: newQty,
                unitPricePaisa: newUnit,
                lineTotalPaisa: newLineTotal,
                notes: newNotes,
                updatedAt: now,
              });
            }

            if (baseItem.status !== 'CANCELLED') {
              hasActiveItem = true;
              orderSubtotal += newLineTotal;
              orderItemCount += newQty;
            }
          } else if (baseItem.status !== 'CANCELLED') {
            hasActiveItem = true;
            orderSubtotal += Math.max(0, Math.trunc(baseItem.lineTotalPaisa));
            orderItemCount += Math.max(0, Math.trunc(baseItem.qty));
          }
        }

        if (!hasActiveItem) {
          tx.update(oSnap.ref, {
            status: 'CANCELLED',
            cancelReason: 'Removed during bill edit',
            subtotalPaisa: 0,
            itemCount: Math.max(1, oData.itemCount || 1),
            updatedAt: now,
          });
        } else {
          if (orderModified || orderSubtotal !== oData.subtotalPaisa) {
            tx.update(oSnap.ref, {
              subtotalPaisa: orderSubtotal,
              itemCount: Math.min(100, Math.max(1, orderItemCount)),
              updatedAt: now,
            });
          }
          newSessionSubtotalPaisa += orderSubtotal;
          activeRoundCount += 1;
        }
      });

      // Add any newly appended bill items as a STAFF adjustment round
      const validAdded = addedItems.filter((a) => a.name.trim() && a.qty > 0 && a.unitPricePaisa >= 0);
      if (validAdded.length > 0) {
        const nextSeq = (restData.orderSeq || 0) + 1;
        const orderNumber = formatOrderNumber(nextSeq);
        const newOrderId = makeId('ord');
        const roundNumber = maxRoundNumber + 1;
        let addedSubtotal = 0;
        let addedCount = 0;

        const preparedAdded = validAdded.map((a) => {
          const qty = Math.min(100, Math.max(1, Math.trunc(a.qty)));
          const unitPricePaisa = Math.max(0, Math.trunc(a.unitPricePaisa));
          const lineTotalPaisa = computeOrderItemLineTotalPaisa(qty, unitPricePaisa, 0);
          addedSubtotal += lineTotalPaisa;
          addedCount += qty;
          return {
            id: makeId('oi'),
            menuItemId: a.menuItemId || 'custom_bill_item',
            name: a.name.trim().slice(0, 100),
            qty,
            unitPricePaisa,
            lineTotalPaisa,
            notes: a.notes?.trim().slice(0, 200) || undefined,
          };
        });

        tx.update(restRef, { orderSeq: nextSeq, updatedAt: now });
        tx.set(doc(db, 'restaurants', restaurantId, 'orders', newOrderId), {
          sessionId,
          tableId: sess.tableId,
          tableLabel: sess.tableLabel,
          roundNumber,
          orderNumber,
          source: 'STAFF',
          status: 'SERVED',
          idempotencyKey: `billedit_${newOrderId}`,
          specialInstructions: 'Added via Bill Editor',
          subtotalPaisa: addedSubtotal,
          itemCount: Math.min(100, Math.max(1, addedCount)),
          createdByUid: actor.uid,
          nepaliDate,
          createdAt: now,
          updatedAt: now,
        });

        for (const item of preparedAdded) {
          const itemDoc: Record<string, unknown> = {
            orderId: newOrderId,
            sessionId,
            menuItemId: item.menuItemId,
            name: item.name,
            qty: item.qty,
            unitPricePaisa: item.unitPricePaisa,
            modifierTotalPaisa: 0,
            lineTotalPaisa: item.lineTotalPaisa,
            status: 'SERVED',
            inventoryConsumed: false,
            createdAt: now,
            updatedAt: now,
          };
          if (item.notes) itemDoc.notes = item.notes;
          tx.set(doc(db, 'restaurants', restaurantId, 'orders', newOrderId, 'items', item.id), itemDoc);
        }

        tx.set(doc(db, 'restaurants', restaurantId, 'orders', newOrderId, 'statusHistory', makeId('hist')), {
          orderId: newOrderId,
          fromStatus: 'NEW',
          toStatus: 'SERVED',
          actorUid: actor.uid,
          note: 'Added from Bill Editor',
          createdAt: now,
        });

        newSessionSubtotalPaisa += addedSubtotal;
        activeRoundCount += 1;
      }

      const safeDiscountPaisa = Math.min(
        newSessionSubtotalPaisa,
        Math.max(0, Math.trunc(discountPaisa)),
      );
      const bill = calculateConsolidatedBill({
        subtotalPaisa: newSessionSubtotalPaisa,
        discountPaisa: safeDiscountPaisa,
        serviceChargeBps: config.serviceChargeBps,
        vatRateBps: config.vatRateBps,
        pricesIncludeVat: config.pricesIncludeVat,
        roundCashToRupee: config.roundCashToRupee,
      });

      const netCollected = (sess.paidPaisa || 0) - (sess.refundedPaisa || 0);
      const safeCustomerCount = Math.min(100, Math.max(1, Math.trunc(customerCount || sess.customerCount || 1)));

      tx.update(sessionRef, {
        customerCount: safeCustomerCount,
        customerName: normalizedCust.customerName,
        customerPhone: normalizedCust.customerPhone,
        customerPan: normalizedCust.customerPan,
        customerAddress: normalizedCust.customerAddress,
        roundCount: activeRoundCount,
        subtotalPaisa: bill.subtotalPaisa,
        discountPaisa: bill.discountPaisa,
        discountReason: bill.discountPaisa > 0 ? discountReason.trim().slice(0, 160) : '',
        serviceChargePaisa: bill.serviceChargePaisa,
        vatPaisa: bill.vatPaisa,
        grandTotalPaisa: bill.grandTotalPaisa,
        outstandingPaisa: bill.grandTotalPaisa - netCollected,
        updatedAt: now,
      });

      tx.set(doc(db, 'restaurants', restaurantId, 'auditLogs', makeId('log')), {
        actorUid: actor.uid,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'BILL_EDITED',
        entityType: 'tableSession',
        entityId: sessionId,
        details: `Edited bill for ${sess.tableLabel}: subtotal ${bill.subtotalPaisa}p, discount ${bill.discountPaisa}p, grand total ${bill.grandTotalPaisa}p`,
        createdAt: now,
      });
    });
  } catch (err) {
    if (isFirestoreSdkError(err)) {
      handleFirestoreError(err, OperationType.UPDATE, `restaurants/${restaurantId}/tableSessions/${sessionId}`);
    }
    throw err;
  }
}

export async function recordSessionPaymentOrRefund(params: {
  restaurantId: string;
  sessionId: string;
  type: 'PAYMENT' | 'REFUND';
  method: PaymentMethod;
  amountPaisa: number;
  reference?: string;
  notes?: string;
  idempotencyKey: string;
  actor: ActorContext;
}): Promise<void> {
  const { restaurantId, sessionId, type, method, amountPaisa, reference, notes, idempotencyKey, actor } = params;
  if (amountPaisa <= 0) throw new Error('Amount must be greater than zero.');

  const sessionRef = doc(db, 'restaurants', restaurantId, 'tableSessions', sessionId);
  const idempRef = doc(db, 'restaurants', restaurantId, 'idempotency', idempotencyKey);
  const paymentRef = doc(db, 'restaurants', restaurantId, 'payments', makeId('pay'));
  const nepaliDate = getNepaliDateKey();

  const existingPaymentsSnap = await getDocs(
    query(collection(db, 'restaurants', restaurantId, 'payments'), where('sessionId', '==', sessionId)),
  );
  const existingPayments = existingPaymentsSnap.docs.map((d) => d.data() as PaymentRecord);

  try {
    await runTransaction(db, async (tx) => {
      const [idempSnap, sSnap] = await Promise.all([tx.get(idempRef), tx.get(sessionRef)]);
      if (idempSnap.exists()) return; // Safe deduplication
      if (!sSnap.exists()) throw new Error('Table session not found.');
      const sess = sSnap.data();

      if (type === 'REFUND') {
        const netPaid = (sess.paidPaisa || 0) - (sess.refundedPaisa || 0);
        if (amountPaisa > netPaid) {
          throw new Error('Refund cannot exceed net collected amount.');
        }
      }

      const updatedRecords = [...existingPayments, { type, amountPaisa }];
      const summary = calculatePaymentSummary(sess.grandTotalPaisa, updatedRecords);
      const now = serverTimestamp();

      const payDoc: Record<string, unknown> = {
        sessionId,
        tableLabel: sess.tableLabel,
        type,
        method,
        amountPaisa: Math.trunc(amountPaisa),
        nepaliDate,
        recordedByUid: actor.uid,
        createdAt: now,
      };
      if (reference?.trim()) payDoc.reference = reference.trim().slice(0, 120);
      if (notes?.trim()) payDoc.notes = notes.trim().slice(0, 200);

      tx.set(paymentRef, payDoc);
      tx.update(sessionRef, {
        paidPaisa: summary.paidPaisa,
        refundedPaisa: summary.refundedPaisa,
        outstandingPaisa: summary.outstandingPaisa,
        updatedAt: now,
      });
      tx.set(idempRef, {
        entityType: type,
        entityId: paymentRef.id,
        createdByUid: actor.uid,
        createdAt: now,
      });
      tx.set(doc(db, 'restaurants', restaurantId, 'auditLogs', makeId('log')), {
        actorUid: actor.uid,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: type === 'REFUND' ? 'REFUND_RECORDED' : 'PAYMENT_RECORDED',
        entityType: 'payment',
        entityId: paymentRef.id,
        details: `${type} ${amountPaisa} paisa via ${method} on ${sess.tableLabel}${reference ? ` (Ref: ${reference})` : ''}`,
        createdAt: now,
      });
    });
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.WRITE, `restaurants/${restaurantId}/payments`);
    throw err;
  }
}

// ── Menu Management ──────────────────────────────────────────────────────────

export async function toggleMenuItemAvailability(
  restaurantId: string,
  itemId: string,
  available: boolean,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'restaurants', restaurantId, 'menuItems', itemId), {
      available,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.UPDATE, `restaurants/${restaurantId}/menuItems/${itemId}`);
    throw err;
  }
}

export async function saveMenuItem(params: {
  restaurantId: string;
  itemId?: string;
  categoryId: string;
  name: string;
  description: string;
  pricePaisa: number;
  prepMinutes: number;
  prepNotes?: string;
  imageUrl?: string;
  modifiers: MenuModifier[];
  available: boolean;
}): Promise<string> {
  const id = params.itemId || makeId('item');
  const payload: Record<string, unknown> = {
    categoryId: params.categoryId,
    name: params.name.trim().slice(0, 100),
    description: params.description.trim().slice(0, 400),
    pricePaisa: Math.max(0, Math.trunc(params.pricePaisa)),
    available: params.available,
    isPublic: true,
    prepMinutes: Math.max(0, Math.trunc(params.prepMinutes)),
    modifiers: params.modifiers.slice(0, 10),
    updatedAt: serverTimestamp(),
  };
  if (params.prepNotes?.trim()) payload.prepNotes = params.prepNotes.trim().slice(0, 200);
  if (params.imageUrl?.trim()) payload.imageUrl = params.imageUrl.trim().slice(0, 300);

  try {
    await setDoc(doc(db, 'restaurants', params.restaurantId, 'menuItems', id), payload, { merge: false });
    return id;
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.WRITE, `restaurants/${params.restaurantId}/menuItems/${id}`);
    throw err;
  }
}

// ── Inventory, Recipes, Purchases, Wastage & Expenses ────────────────────────

export async function createIngredient(params: {
  restaurantId: string;
  name: string;
  displayUnit: MeasurementUnit;
  openingQty: number;
  minThresholdQty: number;
  avgCostPerDisplayUnitPaisa: number;
  actor: ActorContext;
}): Promise<string> {
  const id = makeId('ing');
  const baseUnit = getBaseUnit(params.displayUnit);
  const openingBase = toBaseQty(params.openingQty, params.displayUnit);
  const minBase = toBaseQty(params.minThresholdQty, params.displayUnit);
  const factor = params.displayUnit === 'kg' || params.displayUnit === 'l' ? 1000 : 1;
  const avgPerBase = Math.round((params.avgCostPerDisplayUnitPaisa / factor) * 100) / 100;
  const nepaliDate = getNepaliDateKey();
  const now = serverTimestamp();

  const batch = writeBatch(db);
  batch.set(doc(db, 'restaurants', params.restaurantId, 'ingredients', id), {
    name: params.name.trim().slice(0, 100),
    displayUnit: params.displayUnit,
    baseUnit,
    currentBaseQty: openingBase,
    reservedBaseQty: 0,
    minThresholdBaseQty: minBase,
    avgCostPerBaseUnitPaisa: avgPerBase,
    updatedAt: now,
  });
  batch.set(doc(db, 'restaurants', params.restaurantId, 'inventoryTransactions', makeId('itx')), {
    ingredientId: id,
    ingredientName: params.name.trim().slice(0, 100),
    type: 'OPENING',
    deltaBaseQty: openingBase,
    referenceId: id,
    reason: 'Initial ingredient opening stock',
    nepaliDate,
    actorUid: params.actor.uid,
    createdAt: now,
  });

  try {
    await batch.commit();
    return id;
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.WRITE, `restaurants/${params.restaurantId}/ingredients/${id}`);
    throw err;
  }
}

export async function recordIngredientPurchase(params: {
  restaurantId: string;
  supplierId?: string;
  supplierName: string;
  ingredientId: string;
  enteredQty: number;
  enteredUnit: MeasurementUnit;
  totalCostPaisa: number;
  invoiceRef?: string;
  actor: ActorContext;
}): Promise<void> {
  const { restaurantId, supplierId, supplierName, ingredientId, enteredQty, enteredUnit, totalCostPaisa, invoiceRef, actor } = params;
  const baseQty = toBaseQty(enteredQty, enteredUnit);
  if (baseQty <= 0) throw new Error('Purchase quantity must be greater than zero.');

  const ingRef = doc(db, 'restaurants', restaurantId, 'ingredients', ingredientId);
  const purchaseRef = doc(db, 'restaurants', restaurantId, 'purchases', makeId('pur'));
  const nepaliDate = getNepaliDateKey();

  try {
    await runTransaction(db, async (tx) => {
      const ingSnap = await tx.get(ingRef);
      if (!ingSnap.exists()) throw new Error('Ingredient not found.');
      const ing = ingSnap.data() as Ingredient;
      if (getBaseUnit(enteredUnit) !== ing.baseUnit) {
        throw new Error(`Unit mismatch: ${ing.name} uses base unit ${ing.baseUnit}.`);
      }
      const newAvgCost = computeWeightedAverageCostPaisa(
        ing.currentBaseQty,
        ing.avgCostPerBaseUnitPaisa,
        baseQty,
        totalCostPaisa,
      );
      const now = serverTimestamp();
      tx.update(ingRef, {
        currentBaseQty: ing.currentBaseQty + baseQty,
        avgCostPerBaseUnitPaisa: newAvgCost,
        updatedAt: now,
      });

      const purchaseDoc: Record<string, unknown> = {
        supplierName: supplierName.trim().slice(0, 100),
        ingredientId,
        ingredientName: ing.name,
        enteredQty,
        enteredUnit,
        baseQty,
        totalCostPaisa: Math.trunc(totalCostPaisa),
        nepaliDate,
        recordedByUid: actor.uid,
        createdAt: now,
      };
      if (supplierId) purchaseDoc.supplierId = supplierId;
      if (invoiceRef?.trim()) purchaseDoc.invoiceRef = invoiceRef.trim().slice(0, 80);
      tx.set(purchaseRef, purchaseDoc);

      tx.set(doc(db, 'restaurants', restaurantId, 'inventoryTransactions', makeId('itx')), {
        ingredientId,
        ingredientName: ing.name,
        type: 'PURCHASE',
        deltaBaseQty: baseQty,
        referenceId: purchaseRef.id,
        reason: `Purchase from ${supplierName}${invoiceRef ? ` (${invoiceRef})` : ''}`,
        nepaliDate,
        actorUid: actor.uid,
        createdAt: now,
      });
    });
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.WRITE, `restaurants/${restaurantId}/purchases`);
    throw err;
  }
}

export async function recordWastageOrAdjustment(params: {
  restaurantId: string;
  ingredientId: string;
  type: 'WASTAGE' | 'ADJUSTMENT';
  deltaQty: number;
  unit: MeasurementUnit;
  reason: string;
  actor: ActorContext;
}): Promise<void> {
  const { restaurantId, ingredientId, type, deltaQty, unit, reason, actor } = params;
  if (!reason.trim()) throw new Error('Reason is required.');

  const ingRef = doc(db, 'restaurants', restaurantId, 'ingredients', ingredientId);
  const absBase = toBaseQty(Math.abs(deltaQty), unit);
  const signedDelta = type === 'WASTAGE' ? -absBase : deltaQty < 0 ? -absBase : absBase;
  const nepaliDate = getNepaliDateKey();

  try {
    await runTransaction(db, async (tx) => {
      const ingSnap = await tx.get(ingRef);
      if (!ingSnap.exists()) throw new Error('Ingredient not found.');
      const ing = ingSnap.data() as Ingredient;
      if (getBaseUnit(unit) !== ing.baseUnit) {
        throw new Error(`Unit mismatch: ${ing.name} uses base unit ${ing.baseUnit}.`);
      }
      const nextQty = ing.currentBaseQty + signedDelta;
      if (nextQty < 0) {
        throw new Error(`Cannot reduce ${ing.name} below zero (${ing.currentBaseQty}${ing.baseUnit} on hand).`);
      }
      const now = serverTimestamp();
      tx.update(ingRef, {
        currentBaseQty: nextQty,
        updatedAt: now,
      });
      tx.set(doc(db, 'restaurants', restaurantId, 'inventoryTransactions', makeId('itx')), {
        ingredientId,
        ingredientName: ing.name,
        type,
        deltaBaseQty: signedDelta,
        referenceId: makeId(type.toLowerCase()),
        reason: reason.trim().slice(0, 200),
        nepaliDate,
        actorUid: actor.uid,
        createdAt: now,
      });
      tx.set(doc(db, 'restaurants', restaurantId, 'auditLogs', makeId('log')), {
        actorUid: actor.uid,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: `INVENTORY_${type}`,
        entityType: 'ingredient',
        entityId: ingredientId,
        details: `${type} ${signedDelta}${ing.baseUnit} on ${ing.name}: ${reason}`,
        createdAt: now,
      });
    });
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.WRITE, `restaurants/${restaurantId}/inventoryTransactions`);
    throw err;
  }
}

export async function saveRecipeForMenuItem(params: {
  restaurantId: string;
  menuItemId: string;
  menuItemName: string;
  lines: { ingredientId: string; ingredientName: string; baseUnit: 'g' | 'ml' | 'pcs'; baseQtyPerServing: number }[];
}): Promise<void> {
  const { restaurantId, menuItemId, menuItemName, lines } = params;
  const existingLines = await getDocs(collection(db, 'restaurants', restaurantId, 'recipes', menuItemId, 'lines'));
  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.set(doc(db, 'restaurants', restaurantId, 'recipes', menuItemId), {
    menuItemId,
    menuItemName,
    updatedAt: now,
  });
  existingLines.forEach((d) => batch.delete(d.ref));
  lines.forEach((line, idx) => {
    batch.set(doc(db, 'restaurants', restaurantId, 'recipes', menuItemId, 'lines', `line_${idx + 1}`), {
      ingredientId: line.ingredientId,
      ingredientName: line.ingredientName,
      baseUnit: line.baseUnit,
      baseQtyPerServing: Math.max(1, Math.trunc(line.baseQtyPerServing)),
      updatedAt: now,
    });
  });

  try {
    await batch.commit();
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.WRITE, `restaurants/${restaurantId}/recipes/${menuItemId}`);
    throw err;
  }
}

export async function recordOperatingExpense(params: {
  restaurantId: string;
  category: string;
  description: string;
  amountPaisa: number;
  actor: ActorContext;
}): Promise<void> {
  const id = makeId('exp');
  try {
    await setDoc(doc(db, 'restaurants', params.restaurantId, 'expenses', id), {
      category: params.category.trim().slice(0, 60),
      description: params.description.trim().slice(0, 200),
      amountPaisa: Math.max(1, Math.trunc(params.amountPaisa)),
      nepaliDate: getNepaliDateKey(),
      recordedByUid: params.actor.uid,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.CREATE, `restaurants/${params.restaurantId}/expenses/${id}`);
    throw err;
  }
}

// ── Settings, Table Count, & Staff Invites ───────────────────────────────────

export async function updateRestaurantSettings(params: {
  restaurantId: string;
  config: RestaurantConfig;
  updates: Partial<
    Pick<
      RestaurantConfig,
      | 'name'
      | 'address'
      | 'phone'
      | 'vatRateBps'
      | 'serviceChargeBps'
      | 'pricesIncludeVat'
      | 'roundCashToRupee'
      | 'allowNegativeStockOverride'
      | 'qrOrderingEnabled'
      | 'tableCount'
    >
  >;
  actor: ActorContext;
}): Promise<void> {
  const { restaurantId, config, updates, actor } = params;
  const batch = writeBatch(db);
  const now = serverTimestamp();

  const merged = { ...config, ...updates };
  const payload: Record<string, unknown> = {
    name: merged.name.trim().slice(0, 100),
    vatRateBps: Math.max(0, Math.min(3000, Math.trunc(merged.vatRateBps))),
    serviceChargeBps: Math.max(0, Math.min(3000, Math.trunc(merged.serviceChargeBps))),
    pricesIncludeVat: Boolean(merged.pricesIncludeVat),
    roundCashToRupee: Boolean(merged.roundCashToRupee),
    allowNegativeStockOverride: Boolean(merged.allowNegativeStockOverride),
    qrOrderingEnabled: Boolean(merged.qrOrderingEnabled),
    tableCount: Math.max(1, Math.min(50, Math.trunc(merged.tableCount))),
    updatedAt: now,
  };
  if (merged.address !== undefined) payload.address = merged.address.trim().slice(0, 200);
  if (merged.phone !== undefined) payload.phone = merged.phone.trim().slice(0, 30);

  batch.update(doc(db, 'restaurants', restaurantId), payload);

  // Sync qrTokens lookup docs when qrOrderingEnabled or restaurant name changes
  const tablesSnap = await getDocs(collection(db, 'restaurants', restaurantId, 'tables'));
  const existingTableNums = new Set<number>();
  tablesSnap.forEach((tDoc) => {
    const t = tDoc.data();
    existingTableNums.add(t.tableNumber);
    if (t.qrToken) {
      batch.set(doc(db, 'restaurants', restaurantId, 'qrTokens', t.qrToken), {
        restaurantName: payload.name,
        ...(merged.logoUrl ? { restaurantLogoUrl: merged.logoUrl } : {}),
        tableId: tDoc.id,
        tableLabel: t.label,
        qrOrderingEnabled: payload.qrOrderingEnabled,
        updatedAt: now,
      });
    }
  });

  // Add new tables if tableCount increased
  const targetCount = payload.tableCount as number;
  for (let i = 1; i <= targetCount; i++) {
    if (!existingTableNums.has(i)) {
      const tableId = `table_${i}`;
      const label = `Table ${i}`;
      const qrToken = generateQrToken();
      batch.set(doc(db, 'restaurants', restaurantId, 'tables', tableId), {
        tableNumber: i,
        label,
        capacity: 4,
        status: 'AVAILABLE',
        activeSessionId: '',
        qrToken,
        updatedAt: now,
      });
      batch.set(doc(db, 'restaurants', restaurantId, 'qrTokens', qrToken), {
        restaurantName: payload.name,
        ...(merged.logoUrl ? { restaurantLogoUrl: merged.logoUrl } : {}),
        tableId,
        tableLabel: label,
        qrOrderingEnabled: payload.qrOrderingEnabled,
        updatedAt: now,
      });
    }
  }

  batch.set(doc(db, 'restaurants', restaurantId, 'auditLogs', makeId('log')), {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'SETTINGS_UPDATED',
    entityType: 'restaurant',
    entityId: restaurantId,
    details: `Updated settings (QR: ${payload.qrOrderingEnabled}, Tables: ${targetCount}, VAT: ${payload.vatRateBps}bps)`,
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.UPDATE, `restaurants/${restaurantId}`);
    throw err;
  }
}

export async function updateRestaurantLogo(params: {
  restaurantId: string;
  config: RestaurantConfig;
  logoUrl: string | null;
  actor: ActorContext;
}): Promise<void> {
  const { restaurantId, config, logoUrl, actor } = params;
  const trimmed = logoUrl ? logoUrl.trim() : '';
  if (trimmed && !isValidLogoUrl(trimmed)) {
    throw new Error('Invalid or oversized restaurant logo.');
  }

  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'restaurants', restaurantId), {
    logoUrl: trimmed ? trimmed : deleteField(),
    updatedAt: now,
  });

  const tablesSnap = await getDocs(collection(db, 'restaurants', restaurantId, 'tables'));
  tablesSnap.forEach((tDoc) => {
    const t = tDoc.data();
    if (t.qrToken) {
      batch.set(doc(db, 'restaurants', restaurantId, 'qrTokens', t.qrToken), {
        restaurantName: config.name,
        ...(trimmed ? { restaurantLogoUrl: trimmed } : {}),
        tableId: tDoc.id,
        tableLabel: t.label,
        qrOrderingEnabled: config.qrOrderingEnabled,
        updatedAt: now,
      });
    }
  });

  batch.set(doc(db, 'restaurants', restaurantId, 'auditLogs', makeId('log')), {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: trimmed ? 'LOGO_UPDATED' : 'LOGO_DELETED',
    entityType: 'restaurant',
    entityId: restaurantId,
    details: trimmed ? 'Uploaded new restaurant logo' : 'Deleted restaurant logo',
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.UPDATE, `restaurants/${restaurantId}`);
    throw err;
  }
}

export async function inviteStaffMember(params: {
  restaurantId: string;
  email: string;
  role: UserRole;
  actor: ActorContext;
}): Promise<void> {
  const normalized = params.email.trim().toLowerCase();
  if (!/^[^/\s]+@[^/\s]+\.[^/\s]+$/.test(normalized)) {
    throw new Error('Enter a valid Google email address.');
  }
  const now = serverTimestamp();
  try {
    await setDoc(doc(db, 'restaurants', params.restaurantId, 'invites', normalized), {
      email: normalized,
      role: params.role,
      invitedByUid: params.actor.uid,
      status: 'PENDING',
      createdAt: now,
      updatedAt: now,
    });
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.WRITE, `restaurants/${params.restaurantId}/invites/${normalized}`);
    throw err;
  }
}

export async function revokeInvite(restaurantId: string, inviteId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'restaurants', restaurantId, 'invites', inviteId));
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.DELETE, `restaurants/${restaurantId}/invites/${inviteId}`);
    throw err;
  }
}

export async function updateMemberRoleOrStatus(params: {
  restaurantId: string;
  memberUid: string;
  role: UserRole;
  active: boolean;
  actor: ActorContext;
}): Promise<void> {
  if (params.memberUid === params.actor.uid && (!params.active || params.role !== 'OWNER')) {
    throw new Error('You cannot deactivate or demote your own owner account.');
  }
  try {
    await updateDoc(doc(db, 'restaurants', params.restaurantId, 'members', params.memberUid), {
      role: params.role,
      active: params.active,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.UPDATE, `restaurants/${params.restaurantId}/members/${params.memberUid}`);
    throw err;
  }
}

export async function saveMenuCategory(params: {
  restaurantId: string;
  categoryId?: string;
  name: string;
  sortOrder: number;
  active?: boolean;
  isPublic?: boolean;
}): Promise<string> {
  const id = params.categoryId || makeId('cat');
  try {
    await setDoc(doc(db, 'restaurants', params.restaurantId, 'menuCategories', id), {
      name: params.name.trim().slice(0, 60),
      sortOrder: Math.max(0, Math.min(1000, Math.trunc(params.sortOrder))),
      active: params.active ?? true,
      isPublic: params.isPublic ?? true,
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.WRITE, `restaurants/${params.restaurantId}/menuCategories/${id}`);
    throw err;
  }
}

export async function createSupplier(params: {
  restaurantId: string;
  name: string;
  phone?: string;
  notes?: string;
}): Promise<string> {
  const id = makeId('sup');
  const payload: Record<string, unknown> = {
    name: params.name.trim().slice(0, 100),
    updatedAt: serverTimestamp(),
  };
  if (params.phone?.trim()) payload.phone = params.phone.trim().slice(0, 30);
  if (params.notes?.trim()) payload.notes = params.notes.trim().slice(0, 200);

  try {
    await setDoc(doc(db, 'restaurants', params.restaurantId, 'suppliers', id), payload);
    return id;
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.WRITE, `restaurants/${params.restaurantId}/suppliers/${id}`);
    throw err;
  }
}

export async function regenerateTableQrToken(params: {
  restaurantId: string;
  restaurantName: string;
  restaurantLogoUrl?: string;
  tableId: string;
  tableLabel: string;
  oldQrToken: string;
  qrOrderingEnabled: boolean;
  actor: ActorContext;
}): Promise<string> {
  const newToken = generateQrToken();
  const batch = writeBatch(db);
  const now = serverTimestamp();

  batch.update(doc(db, 'restaurants', params.restaurantId, 'tables', params.tableId), {
    qrToken: newToken,
    updatedAt: now,
  });
  if (params.oldQrToken) {
    batch.delete(doc(db, 'restaurants', params.restaurantId, 'qrTokens', params.oldQrToken));
  }
  batch.set(doc(db, 'restaurants', params.restaurantId, 'qrTokens', newToken), {
    restaurantName: params.restaurantName,
    ...(params.restaurantLogoUrl ? { restaurantLogoUrl: params.restaurantLogoUrl } : {}),
    tableId: params.tableId,
    tableLabel: params.tableLabel,
    qrOrderingEnabled: params.qrOrderingEnabled,
    updatedAt: now,
  });
  batch.set(doc(db, 'restaurants', params.restaurantId, 'auditLogs', makeId('log')), {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    actorRole: params.actor.role,
    action: 'QR_TOKEN_ROTATED',
    entityType: 'table',
    entityId: params.tableId,
    details: `Rotated customer QR token for ${params.tableLabel}`,
    createdAt: now,
  });

  try {
    await batch.commit();
    return newToken;
  } catch (err) {
    if (isFirestoreSdkError(err)) handleFirestoreError(err, OperationType.WRITE, `restaurants/${params.restaurantId}/tables/${params.tableId}`);
    throw err;
  }
}

