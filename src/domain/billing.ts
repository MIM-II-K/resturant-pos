import type { OrderItem, PaymentMethod, PaymentRecord, TableSession } from './types';

export type PrintableBillFormat = 'A4' | '80MM';

export interface CustomerBillingDetails {
  customerName: string;
  customerPhone: string;
  customerPan: string;
  customerAddress: string;
}

export interface ConsolidatedReceiptLine {
  key: string;
  name: string;
  qty: number;
  effectiveUnitPaisa: number;
  lineTotalPaisa: number;
  modifierSummary?: string;
  notes?: string;
}

export interface PaymentMethodTotal {
  method: PaymentMethod;
  amountPaisa: number;
}

export interface BillPaymentBreakdown {
  byMethod: PaymentMethodTotal[];
  totalPaidPaisa: number;
  totalRefundedPaisa: number;
  netCollectedPaisa: number;
}

export function normalizeCustomerBillingDetails(
  input: Partial<CustomerBillingDetails>,
): CustomerBillingDetails {
  return {
    customerName: (input.customerName ?? '').trim().slice(0, 100),
    customerPhone: (input.customerPhone ?? '').trim().slice(0, 30),
    customerPan: (input.customerPan ?? '').trim().slice(0, 30),
    customerAddress: (input.customerAddress ?? '').trim().slice(0, 200),
  };
}

export function hasCustomerBillingDetails(
  session: Partial<
    Pick<TableSession, 'customerName' | 'customerPhone' | 'customerPan' | 'customerAddress'>
  > | null | undefined,
): boolean {
  if (!session) return false;
  return Boolean(
    session.customerName?.trim() ||
      session.customerPhone?.trim() ||
      session.customerPan?.trim() ||
      session.customerAddress?.trim(),
  );
}

export function formatCustomerBillingMeta(
  session: Partial<
    Pick<TableSession, 'customerName' | 'customerPhone' | 'customerPan' | 'customerAddress'>
  > | null | undefined,
): string {
  if (!session) return 'Walk-in Guest';
  const parts = [
    session.customerName?.trim(),
    session.customerPhone?.trim() ? `Ph: ${session.customerPhone.trim()}` : '',
    session.customerPan?.trim() ? `PAN/VAT: ${session.customerPan.trim()}` : '',
    session.customerAddress?.trim(),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : 'Walk-in Guest';
}

export function computeOrderItemLineTotalPaisa(
  qty: number,
  unitPricePaisa: number,
  modifierTotalPaisa = 0,
): number {
  const safeQty = Math.max(0, Math.trunc(qty));
  const safeUnit = Math.max(0, Math.trunc(unitPricePaisa));
  const safeMod = Math.max(0, Math.trunc(modifierTotalPaisa));
  return (safeUnit + safeMod) * safeQty;
}

export function formatBillReference(sessionId: string, nepaliDate?: string): string {
  const dateCompact = (nepaliDate || '').replace(/[^0-9]/g, '').slice(0, 8) || 'BILL';
  const suffix = (sessionId || '0000')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(-5)
    .toUpperCase()
    .padStart(4, '0');
  return `INV-${dateCompact}-${suffix}`;
}

export function formatThermalAmount(paisa: number): string {
  const safe = Math.trunc(paisa);
  const negative = safe < 0;
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  const formattedWhole = whole.toLocaleString('en-NP');
  return `${negative ? '-' : ''}${formattedWhole}.${String(frac).padStart(2, '0')}`;
}

export function buildConsolidatedReceiptLines(
  items: Pick<
    OrderItem,
    'menuItemId' | 'name' | 'qty' | 'unitPricePaisa' | 'modifierTotalPaisa' | 'lineTotalPaisa' | 'status' | 'notes' | 'modifierSummary'
  >[],
): ConsolidatedReceiptLine[] {
  const map = new Map<string, ConsolidatedReceiptLine>();
  for (const item of items) {
    if (item.status === 'CANCELLED') continue;
    const qty = Math.max(0, Math.trunc(item.qty));
    if (qty <= 0) continue;
    const effectiveUnitPaisa =
      Math.max(0, Math.trunc(item.unitPricePaisa)) + Math.max(0, Math.trunc(item.modifierTotalPaisa));
    const lineTotalPaisa = effectiveUnitPaisa * qty;
    const mod = item.modifierSummary?.trim() || '';
    const note = item.notes?.trim() || '';
    const key = [
      item.menuItemId,
      item.name.trim(),
      effectiveUnitPaisa,
      mod,
      note,
    ].join('|');

    const existing = map.get(key);
    if (existing) {
      existing.qty += qty;
      existing.lineTotalPaisa += lineTotalPaisa;
    } else {
      map.set(key, {
        key,
        name: item.name.trim(),
        qty,
        effectiveUnitPaisa,
        lineTotalPaisa,
        modifierSummary: mod || undefined,
        notes: note || undefined,
      });
    }
  }
  return Array.from(map.values());
}

export function summarizeBillPayments(
  records: Pick<PaymentRecord, 'type' | 'method' | 'amountPaisa'>[],
): BillPaymentBreakdown {
  const methodMap = new Map<PaymentMethod, number>();
  let totalPaidPaisa = 0;
  let totalRefundedPaisa = 0;

  for (const rec of records) {
    const amt = Math.max(0, Math.trunc(rec.amountPaisa));
    if (amt === 0) continue;
    if (rec.type === 'PAYMENT') {
      totalPaidPaisa += amt;
      methodMap.set(rec.method, (methodMap.get(rec.method) || 0) + amt);
    } else if (rec.type === 'REFUND') {
      totalRefundedPaisa += amt;
    }
  }

  const byMethod: PaymentMethodTotal[] = Array.from(methodMap.entries()).map(([method, amountPaisa]) => ({
    method,
    amountPaisa,
  }));

  return {
    byMethod,
    totalPaidPaisa,
    totalRefundedPaisa,
    netCollectedPaisa: totalPaidPaisa - totalRefundedPaisa,
  };
}
