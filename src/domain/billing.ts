import type { TableSession } from './types';

export interface CustomerBillingDetails {
  customerName: string;
  customerPhone: string;
  customerPan: string;
  customerAddress: string;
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
