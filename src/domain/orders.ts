import type { Order, OrderItem, OrderStatus, UserRole } from './types';

export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  DRAFT: ['SUBMITTED', 'CANCELLED'],
  SUBMITTED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['SERVED', 'COMPLETED'],
  SERVED: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
};

export const KITCHEN_ALLOWED_TARGETS: OrderStatus[] = [
  'ACCEPTED',
  'PREPARING',
  'READY',
  'CANCELLED',
];

export function canTransitionOrderStatus(
  fromStatus: OrderStatus,
  toStatus: OrderStatus,
  role: UserRole,
): boolean {
  const allowedNext = ORDER_TRANSITIONS[fromStatus] || [];
  if (!allowedNext.includes(toStatus)) return false;
  if (role === 'KITCHEN_STAFF') {
    return KITCHEN_ALLOWED_TARGETS.includes(toStatus);
  }
  return true;
}

export function calculateOrderSubtotalPaisa(
  items: Pick<OrderItem, 'qty' | 'unitPricePaisa' | 'modifierTotalPaisa' | 'status'>[],
): number {
  let total = 0;
  for (const item of items) {
    if (item.status === 'CANCELLED') continue;
    const perUnit = Math.max(0, Math.trunc(item.unitPricePaisa)) + Math.max(0, Math.trunc(item.modifierTotalPaisa));
    total += perUnit * Math.max(0, Math.trunc(item.qty));
  }
  return total;
}

export function consolidateSessionOrderSubtotals(
  orders: Pick<Order, 'status' | 'subtotalPaisa'>[],
): { subtotalPaisa: number; activeRoundCount: number } {
  let subtotalPaisa = 0;
  let activeRoundCount = 0;
  for (const order of orders) {
    if (order.status === 'CANCELLED' || order.status === 'DRAFT') continue;
    subtotalPaisa += Math.max(0, Math.trunc(order.subtotalPaisa));
    activeRoundCount += 1;
  }
  return { subtotalPaisa, activeRoundCount };
}

export function formatOrderNumber(seq: number): string {
  return `ORD-${String(Math.max(1, Math.trunc(seq))).padStart(4, '0')}`;
}

export function createIdempotencyKey(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}
