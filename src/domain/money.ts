import type { PaymentRecord } from './types';

/**
 * Exact integer-paisa financial arithmetic (1 NPR = 100 Paisa).
 * Never uses floating-point arithmetic for monetary totals.
 */

export function nprToPaisa(nprInput: string | number): number {
  if (typeof nprInput === 'number') {
    if (!Number.isFinite(nprInput)) throw new Error('Invalid NPR amount');
    return Math.round(nprInput * 100);
  }
  const trimmed = nprInput.trim().replace(/,/g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(trimmed)) {
    throw new Error(`Invalid monetary string: ${nprInput}`);
  }
  const negative = trimmed.startsWith('-');
  const abs = negative ? trimmed.slice(1) : trimmed;
  const [wholePart, fracPart = ''] = abs.split('.');
  const paddedFrac = (fracPart + '00').slice(0, 2);
  const paisa = parseInt(wholePart, 10) * 100 + parseInt(paddedFrac, 10);
  return negative ? -paisa : paisa;
}

export function paisaToNprString(paisa: number): string {
  const safe = Math.trunc(paisa);
  const negative = safe < 0;
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  const formattedWhole = whole.toLocaleString('en-NP');
  const suffix = frac === 0 ? '' : `.${String(frac).padStart(2, '0')}`;
  return `${negative ? '-' : ''}रू ${formattedWhole}${suffix}`;
}

export function paisaToDecimalInput(paisa: number): string {
  const abs = Math.abs(Math.trunc(paisa));
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  return `${paisa < 0 ? '-' : ''}${whole}.${String(frac).padStart(2, '0')}`;
}

export function applyBps(amountPaisa: number, bps: number): number {
  if (amountPaisa <= 0 || bps <= 0) return 0;
  // Integer rounding to nearest paisa using BigInt to prevent overflow
  const numerator = BigInt(Math.trunc(amountPaisa)) * BigInt(Math.trunc(bps));
  return Number((numerator + 5000n) / 10000n);
}

export function roundPaisaToNearestRupee(paisa: number): number {
  const safe = Math.trunc(paisa);
  const rem = safe % 100;
  if (rem === 0) return safe;
  return rem >= 50 ? safe + (100 - rem) : safe - rem;
}

export interface BillCalculationInput {
  subtotalPaisa: number;
  discountPaisa: number;
  serviceChargeBps: number;
  vatRateBps: number;
  pricesIncludeVat: boolean;
  roundCashToRupee?: boolean;
}

export interface BillBreakdown {
  subtotalPaisa: number;
  discountPaisa: number;
  taxableSubtotalPaisa: number;
  serviceChargePaisa: number;
  vatPaisa: number;
  grandTotalPaisa: number;
}

export function calculateConsolidatedBill(input: BillCalculationInput): BillBreakdown {
  const subtotalPaisa = Math.max(0, Math.trunc(input.subtotalPaisa));
  const discountPaisa = Math.min(subtotalPaisa, Math.max(0, Math.trunc(input.discountPaisa)));
  const netAfterDiscount = subtotalPaisa - discountPaisa;

  if (input.pricesIncludeVat) {
    // Extract VAT from inclusive price, then compute service charge on base if applicable
    const totalBps = 10000 + input.vatRateBps;
    const baseWithoutVat =
      input.vatRateBps > 0
        ? Number((BigInt(netAfterDiscount) * 10000n + BigInt(totalBps / 2)) / BigInt(totalBps))
        : netAfterDiscount;
    const vatPaisa = netAfterDiscount - baseWithoutVat;
    const serviceChargePaisa = applyBps(baseWithoutVat, input.serviceChargeBps);
    const rawTotal = netAfterDiscount + serviceChargePaisa;
    const grandTotalPaisa = input.roundCashToRupee ? roundPaisaToNearestRupee(rawTotal) : rawTotal;
    return {
      subtotalPaisa,
      discountPaisa,
      taxableSubtotalPaisa: baseWithoutVat,
      serviceChargePaisa,
      vatPaisa,
      grandTotalPaisa,
    };
  }

  const serviceChargePaisa = applyBps(netAfterDiscount, input.serviceChargeBps);
  const vatBase = netAfterDiscount + serviceChargePaisa;
  const vatPaisa = applyBps(vatBase, input.vatRateBps);
  const rawTotal = vatBase + vatPaisa;
  const grandTotalPaisa = input.roundCashToRupee ? roundPaisaToNearestRupee(rawTotal) : rawTotal;

  return {
    subtotalPaisa,
    discountPaisa,
    taxableSubtotalPaisa: vatBase,
    serviceChargePaisa,
    vatPaisa,
    grandTotalPaisa,
  };
}

export interface PaymentSummary {
  paidPaisa: number;
  refundedPaisa: number;
  netCollectedPaisa: number;
  outstandingPaisa: number;
}

export function calculatePaymentSummary(
  grandTotalPaisa: number,
  records: Pick<PaymentRecord, 'type' | 'amountPaisa'>[],
): PaymentSummary {
  let paidPaisa = 0;
  let refundedPaisa = 0;
  for (const r of records) {
    const amt = Math.max(0, Math.trunc(r.amountPaisa));
    if (r.type === 'PAYMENT') paidPaisa += amt;
    else if (r.type === 'REFUND') refundedPaisa += amt;
  }
  const netCollectedPaisa = paidPaisa - refundedPaisa;
  const outstandingPaisa = Math.trunc(grandTotalPaisa) - netCollectedPaisa;
  return {
    paidPaisa,
    refundedPaisa,
    netCollectedPaisa,
    outstandingPaisa,
  };
}
