import React from 'react';
import {
  buildConsolidatedReceiptLines,
  formatBillReference,
  formatThermalAmount,
  hasCustomerBillingDetails,
  summarizeBillPayments,
  type PrintableBillFormat,
} from '../domain/billing';
import { paisaToNprString } from '../domain/money';
import { formatKathmanduDateTime } from '../domain/time';
import type { OrderItem, PaymentRecord, RestaurantConfig, TableSession } from '../domain/types';

interface PrintableBillProps {
  format: PrintableBillFormat;
  config: RestaurantConfig | null;
  session: TableSession;
  items: OrderItem[];
  payments: PaymentRecord[];
  printedAtMs?: number;
}

export const PrintableBill: React.FC<PrintableBillProps> = ({
  format,
  config,
  session,
  items,
  payments,
  printedAtMs = Date.now(),
}) => {
  const lines = buildConsolidatedReceiptLines(items);
  const paymentSummary = summarizeBillPayments(payments);
  const billRef = formatBillReference(session.id, session.nepaliDate);
  const serviceChargePct = ((config?.serviceChargeBps || 0) / 100).toFixed(0);
  const vatPct = ((config?.vatRateBps || 0) / 100).toFixed(0);
  const hasCustomer = hasCustomerBillingDetails(session);
  const isSettled = session.outstandingPaisa <= 0 && session.grandTotalPaisa > 0;

  if (format === '80MM') {
    return (
      <article
        aria-label="80mm Thermal Receipt"
        className="thermal-80mm-sheet w-[80mm] max-w-[80mm] mx-auto bg-white text-black px-3.5 py-4 border border-slate-300 shadow-sm font-mono text-[11px] leading-[1.35]"
      >
        {/* Header */}
        <div className="text-center space-y-1">
          {config?.logoUrl && (
            <img
              src={config.logoUrl}
              alt={`${config.name} logo`}
              className="h-11 max-w-[140px] mx-auto object-contain mb-1 print:grayscale"
            />
          )}
          <div className="text-sm font-bold uppercase tracking-wide leading-tight">
            {config?.name || 'Bhatti & Hearth'}
          </div>
          {config?.address && <div className="text-[10px] leading-snug">{config.address}</div>}
          {config?.phone && <div className="text-[10px]">Tel: {config.phone}</div>}
        </div>

        <div className="border-t border-dashed border-black my-2" />

        <div className="text-center font-bold text-xs tracking-wider uppercase">
          {session.customerPan?.trim() ? 'TAX INVOICE' : 'TABLE BILL'}
        </div>

        <div className="mt-1.5 space-y-0.5 text-[10px] tabular-nums">
          <div className="flex justify-between gap-2">
            <span>Bill: {billRef}</span>
            <span className="font-bold">{session.tableLabel}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span>Date: {formatKathmanduDateTime(printedAtMs)}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span>Guests: {session.customerCount}</span>
            <span>Rounds: {session.roundCount}</span>
          </div>
        </div>

        {hasCustomer && (
          <>
            <div className="border-t border-dashed border-black my-1.5" />
            <div className="space-y-0.5 text-[10px] break-words">
              {session.customerName?.trim() && <div>Cust: {session.customerName.trim()}</div>}
              {session.customerPhone?.trim() && <div>Ph  : {session.customerPhone.trim()}</div>}
              {session.customerPan?.trim() && <div>PAN : {session.customerPan.trim()}</div>}
              {session.customerAddress?.trim() && <div>Addr: {session.customerAddress.trim()}</div>}
            </div>
          </>
        )}

        <div className="border-t border-dashed border-black my-2" />

        {/* Column Header */}
        <div className="flex justify-between text-[10px] font-bold uppercase pb-1 border-b border-dashed border-black">
          <span>Item</span>
          <span>Qty x Rate / Amt</span>
        </div>

        {/* Item Rows */}
        {lines.length === 0 ? (
          <div className="py-3 text-center text-[10px]">No billable items</div>
        ) : (
          <div className="divide-y divide-dotted divide-slate-400">
            {lines.map((line) => (
              <div key={line.key} className="py-1.5">
                <div className="font-bold text-[11px] break-words">{line.name}</div>
                {(line.modifierSummary || line.notes) && (
                  <div className="text-[9.5px] text-slate-700 print:text-black break-words">
                    {[line.modifierSummary, line.notes].filter(Boolean).join(' · ')}
                  </div>
                )}
                <div className="flex justify-between items-baseline text-[10.5px] tabular-nums mt-0.5">
                  <span className="pl-2">
                    {line.qty} x {formatThermalAmount(line.effectiveUnitPaisa)}
                  </span>
                  <span className="font-bold">{formatThermalAmount(line.lineTotalPaisa)}</span>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="border-t border-dashed border-black my-2" />

        {/* Totals */}
        <div className="space-y-1 text-[11px] tabular-nums">
          <div className="flex justify-between">
            <span>Subtotal</span>
            <span>{formatThermalAmount(session.subtotalPaisa)}</span>
          </div>
          {session.discountPaisa > 0 && (
            <div className="flex justify-between">
              <span className="truncate pr-2">
                Discount{session.discountReason ? ` (${session.discountReason})` : ''}
              </span>
              <span>-{formatThermalAmount(session.discountPaisa)}</span>
            </div>
          )}
          <div className="flex justify-between">
            <span>Service Charge ({serviceChargePct}%)</span>
            <span>{formatThermalAmount(session.serviceChargePaisa)}</span>
          </div>
          <div className="flex justify-between">
            <span>VAT ({vatPct}%)</span>
            <span>{formatThermalAmount(session.vatPaisa)}</span>
          </div>

          <div className="border-t border-b border-black py-1 my-1 flex justify-between text-[13px] font-bold">
            <span>GRAND TOTAL</span>
            <span>रू {formatThermalAmount(session.grandTotalPaisa)}</span>
          </div>

          <div className="flex justify-between text-[10.5px]">
            <span>Net Paid</span>
            <span>रू {formatThermalAmount(session.paidPaisa - session.refundedPaisa)}</span>
          </div>
          <div className="flex justify-between font-bold text-[11px]">
            <span>{isSettled ? 'STATUS' : 'BALANCE DUE'}</span>
            <span>
              {isSettled ? 'PAID IN FULL' : `रू ${formatThermalAmount(session.outstandingPaisa)}`}
            </span>
          </div>
        </div>

        {paymentSummary.byMethod.length > 0 && (
          <>
            <div className="border-t border-dashed border-black my-2" />
            <div className="text-[10px] space-y-0.5 tabular-nums">
              <div className="font-bold uppercase">Payments</div>
              {paymentSummary.byMethod.map((pm) => (
                <div key={pm.method} className="flex justify-between">
                  <span>{pm.method.replace('_', ' ')}</span>
                  <span>रू {formatThermalAmount(pm.amountPaisa)}</span>
                </div>
              ))}
              {paymentSummary.totalRefundedPaisa > 0 && (
                <div className="flex justify-between">
                  <span>Refunded</span>
                  <span>-रू {formatThermalAmount(paymentSummary.totalRefundedPaisa)}</span>
                </div>
              )}
            </div>
          </>
        )}

        <div className="border-t border-dashed border-black my-2.5" />

        <div className="text-center text-[10px] space-y-1">
          <div className="font-bold">Thank you for dining with us!</div>
          <div>All amounts in NPR</div>
          <div className="h-4" aria-hidden="true" />
        </div>
      </article>
    );
  }

  // Standard A4 Invoice Layout
  return (
    <article
      aria-label="Standard A4 Invoice"
      className="invoice-a4-sheet max-w-[780px] mx-auto bg-white text-slate-900 border border-slate-200 rounded-2xl p-7 sm:p-9 shadow-sm space-y-6"
    >
      {/* Invoice Header */}
      <header className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="flex items-start gap-4 min-w-0">
          {config?.logoUrl && (
            <img
              src={config.logoUrl}
              alt={`${config.name} logo`}
              className="w-16 h-16 rounded-xl object-contain bg-white border border-slate-200 p-1 shrink-0"
            />
          )}
          <div className="min-w-0 space-y-1">
            <h2 className="text-xl font-bold tracking-tight text-slate-900">
              {config?.name || 'Bhatti & Hearth'}
            </h2>
            {config?.address && <p className="text-xs text-slate-600">{config.address}</p>}
            {config?.phone && <p className="text-xs text-slate-600">Phone: {config.phone}</p>}
          </div>
        </div>

        <div className="sm:text-right space-y-1 shrink-0">
          <div className="text-xs font-bold uppercase tracking-widest text-[#0F6E56]">
            {session.customerPan?.trim() ? 'Tax Invoice' : 'Consolidated Table Bill'}
          </div>
          <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">{billRef}</div>
          <div className="text-xs text-slate-600 font-mono tabular-nums">
            Issued: {formatKathmanduDateTime(printedAtMs)}
          </div>
          <div className="text-xs font-semibold">
            {isSettled ? (
              <span className="text-emerald-700">STATUS: PAID IN FULL</span>
            ) : (
              <span className="text-amber-800">
                STATUS: {session.status} (DUE {paisaToNprString(session.outstandingPaisa)})
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Bill To & Session Metadata */}
      <section className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs">
        <div className="space-y-1">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Bill To</div>
          <div className="font-semibold text-sm text-slate-900">
            {session.customerName?.trim() || 'Walk-in Guest'}
          </div>
          {session.customerPhone?.trim() && (
            <div className="text-slate-700">Phone: {session.customerPhone.trim()}</div>
          )}
          {session.customerPan?.trim() && (
            <div className="text-slate-900 font-mono tabular-nums">
              PAN / VAT No: <span className="font-semibold">{session.customerPan.trim()}</span>
            </div>
          )}
          {session.customerAddress?.trim() && (
            <div className="text-slate-700">{session.customerAddress.trim()}</div>
          )}
        </div>

        <div className="space-y-1 sm:text-right">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Dining Details
          </div>
          <div className="font-semibold text-sm text-slate-900">{session.tableLabel}</div>
          <div className="text-slate-700 tabular-nums">
            Guests: {session.customerCount} · Order Rounds: {session.roundCount}
          </div>
          {session.openedAtMs && (
            <div className="text-slate-600 font-mono tabular-nums">
              Seated: {formatKathmanduDateTime(session.openedAtMs)}
            </div>
          )}
          {session.closedAtMs && (
            <div className="text-slate-600 font-mono tabular-nums">
              Settled: {formatKathmanduDateTime(session.closedAtMs)}
            </div>
          )}
        </div>
      </section>

      {/* Itemized Table */}
      <section className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-slate-100 border-y border-slate-300 text-[11px] uppercase tracking-wider text-slate-700">
              <th className="py-2.5 px-3 text-left font-semibold w-10">#</th>
              <th className="py-2.5 px-3 text-left font-semibold">Particulars</th>
              <th className="py-2.5 px-3 text-right font-semibold w-16">Qty</th>
              <th className="py-2.5 px-3 text-right font-semibold w-28">Rate</th>
              <th className="py-2.5 px-3 text-right font-semibold w-32">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {lines.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-6 text-center text-xs text-slate-500">
                  No active billable items in this session.
                </td>
              </tr>
            ) : (
              lines.map((line, index) => (
                <tr key={line.key} className="align-top">
                  <td className="py-2.5 px-3 text-xs font-mono text-slate-500 tabular-nums">
                    {index + 1}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-medium text-slate-900">{line.name}</div>
                    {(line.modifierSummary || line.notes) && (
                      <div className="text-xs text-slate-500 mt-0.5">
                        {[line.modifierSummary, line.notes].filter(Boolean).join(' · ')}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800">
                    {line.qty}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                    {paisaToNprString(line.effectiveUnitPaisa)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                    {paisaToNprString(line.lineTotalPaisa)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>

      {/* Summary & Payment Breakdown */}
      <section className="grid grid-cols-1 sm:grid-cols-12 gap-6 pt-2 border-t border-slate-200">
        <div className="sm:col-span-6 space-y-3 text-xs">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
              Payment Summary
            </div>
            {paymentSummary.byMethod.length === 0 && paymentSummary.totalRefundedPaisa === 0 ? (
              <p className="text-slate-500">No payments recorded yet.</p>
            ) : (
              <div className="space-y-1 tabular-nums">
                {paymentSummary.byMethod.map((pm) => (
                  <div key={pm.method} className="flex justify-between max-w-xs text-slate-700">
                    <span>{pm.method.replace('_', ' ')}</span>
                    <span className="font-mono font-medium">{paisaToNprString(pm.amountPaisa)}</span>
                  </div>
                ))}
                {paymentSummary.totalRefundedPaisa > 0 && (
                  <div className="flex justify-between max-w-xs text-red-700">
                    <span>Refunded</span>
                    <span className="font-mono font-medium">
                      −{paisaToNprString(paymentSummary.totalRefundedPaisa)}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="pt-4 text-[11px] text-slate-500">
            Thank you for dining with {config?.name || 'us'}. Please verify bill details before
            leaving the counter.
          </div>
        </div>

        <dl className="sm:col-span-6 space-y-2 text-sm tabular-nums">
          <div className="flex justify-between text-slate-600">
            <dt>Subtotal</dt>
            <dd className="font-mono">{paisaToNprString(session.subtotalPaisa)}</dd>
          </div>
          {session.discountPaisa > 0 && (
            <div className="flex justify-between text-emerald-700">
              <dt>Discount{session.discountReason ? ` (${session.discountReason})` : ''}</dt>
              <dd className="font-mono">−{paisaToNprString(session.discountPaisa)}</dd>
            </div>
          )}
          <div className="flex justify-between text-slate-600">
            <dt>Service Charge ({serviceChargePct}%)</dt>
            <dd className="font-mono">{paisaToNprString(session.serviceChargePaisa)}</dd>
          </div>
          <div className="flex justify-between text-slate-600">
            <dt>VAT ({vatPct}%)</dt>
            <dd className="font-mono">{paisaToNprString(session.vatPaisa)}</dd>
          </div>
          <div className="flex justify-between text-base font-bold text-slate-900 py-2 border-y border-slate-300">
            <dt>Grand Total</dt>
            <dd className="font-mono">{paisaToNprString(session.grandTotalPaisa)}</dd>
          </div>
          <div className="flex justify-between text-xs text-[#0F6E56] font-semibold">
            <dt>Net Paid</dt>
            <dd className="font-mono">{paisaToNprString(session.paidPaisa - session.refundedPaisa)}</dd>
          </div>
          <div className="flex justify-between text-sm font-bold text-slate-900">
            <dt>Balance Due</dt>
            <dd className="font-mono">
              {isSettled ? 'रू 0' : paisaToNprString(session.outstandingPaisa)}
            </dd>
          </div>
        </dl>
      </section>
    </article>
  );
};
