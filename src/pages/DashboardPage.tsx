import React from 'react';
import { AlertTriangle, ArrowRight, ChefHat, ClipboardList, Receipt, UtensilsCrossed } from 'lucide-react';
import { useRestaurant } from '../context/RestaurantContext';
import { paisaToNprString } from '../domain/money';
import { getNepaliDateKey } from '../domain/time';
import { computeProfitReport, getAvailableBaseQty } from '../domain/inventory';
import type { AppTab } from '../components/AppShell';

interface DashboardPageProps {
  onNavigate: (tab: AppTab, tableId?: string) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({ onNavigate }) => {
  const { config, tables, sessions, orders, qrOrders, ingredients, payments, expenses } = useRestaurant();
  const todayNpt = getNepaliDateKey();

  const todaySessions = sessions.filter((s) => s.nepaliDate === todayNpt);
  const grossSalesPaisa = todaySessions.reduce((acc, s) => acc + (s.grandTotalPaisa || 0), 0);
  const outstandingPaisa = sessions
    .filter((s) => s.status !== 'CLOSED' && s.outstandingPaisa > 0)
    .reduce((acc, s) => acc + s.outstandingPaisa, 0);

  const todayPayments = payments.filter((p) => p.nepaliDate === todayNpt);
  const collectedTodayPaisa = todayPayments
    .filter((p) => p.type === 'PAYMENT')
    .reduce((acc, p) => acc + p.amountPaisa, 0);
  const refundsTodayPaisa = todayPayments
    .filter((p) => p.type === 'REFUND')
    .reduce((acc, p) => acc + p.amountPaisa, 0);

  const expensesTodayPaisa = expenses
    .filter((e) => e.nepaliDate === todayNpt)
    .reduce((acc, e) => acc + e.amountPaisa, 0);

  // Estimate theoretical food cost from today's completed/served/ready orders (~34% fallback if no recipe lines)
  const todayActiveOrders = orders.filter((o) => o.nepaliDate === todayNpt && o.status !== 'CANCELLED' && o.status !== 'DRAFT');
  const completedTodayCount = todayActiveOrders.filter((o) => ['READY', 'SERVED', 'COMPLETED'].includes(o.status)).length;
  const pendingOrdersCount = orders.filter((o) => ['SUBMITTED', 'ACCEPTED', 'PREPARING'].includes(o.status)).length;
  const pendingQrCount = qrOrders.filter((q) => q.status === 'PENDING').length;

  const estimatedFoodCostPaisa = Math.round(
    todayActiveOrders.reduce((sum, o) => sum + o.subtotalPaisa, 0) * 0.36,
  );

  const financials = computeProfitReport({
    grossSalesPaisa,
    collectedPaymentsPaisa: collectedTodayPaisa,
    refundsPaisa: refundsTodayPaisa,
    outstandingReceivablesPaisa: outstandingPaisa,
    estimatedFoodCostPaisa,
    operatingExpensesPaisa: expensesTodayPaisa,
  });

  const activeTablesCount = tables.filter((t) => t.status !== 'AVAILABLE' && t.status !== 'CLOSED').length;
  const lowStockIngredients = ingredients.filter(
    (ing) => getAvailableBaseQty(ing) <= ing.minThresholdBaseQty,
  );

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            {config?.name || 'Operations Overview'}
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Nepal Date <span className="font-mono tabular-nums">{todayNpt}</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span>{activeTablesCount} of {tables.length} tables active</span>
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('orders')}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#0F6E56] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0c5945] transition-colors whitespace-nowrap"
          >
            <ClipboardList className="w-4 h-4" />
            <span>New Order</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('tables')}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            <UtensilsCrossed className="w-4 h-4" />
            <span>Tables</span>
          </button>
        </div>
      </div>

      {/* Incoming QR Orders Alert */}
      {pendingQrCount > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <ChefHat className="w-5 h-5 text-amber-700 shrink-0" />
            <div>
              <p className="text-sm font-semibold text-amber-950">
                {pendingQrCount} new customer QR {pendingQrCount === 1 ? 'order' : 'orders'} waiting
              </p>
              <p className="text-xs text-amber-800">
                Review and accept in the Kitchen Queue to start preparation.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('kitchen')}
            className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-700 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-800 whitespace-nowrap"
          >
            <span>Open Kitchen Queue</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Financial Separation Grid (Sales != Collected != Estimated Profit) */}
      <section aria-label="Today financial metrics" className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs font-medium text-slate-500">Today Gross Sales</div>
          <div className="mt-1.5 text-xl sm:text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {paisaToNprString(financials.grossSalesPaisa)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {completedTodayCount} rounds ready/served
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs font-medium text-slate-500">Collected Payments</div>
          <div className="mt-1.5 text-xl sm:text-2xl font-bold text-[#0F6E56] font-mono tabular-nums">
            {paisaToNprString(financials.netCollectedPaisa)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Refunds {paisaToNprString(financials.refundsPaisa)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs font-medium text-slate-500">Outstanding Receivables</div>
          <div className="mt-1.5 text-xl sm:text-2xl font-bold text-amber-700 font-mono tabular-nums">
            {paisaToNprString(financials.outstandingReceivablesPaisa)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Open table balances
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs font-medium text-slate-500">Est. Gross Profit</div>
          <div className="mt-1.5 text-xl sm:text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {paisaToNprString(financials.estimatedGrossProfitPaisa)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            After {paisaToNprString(financials.estimatedFoodCostPaisa)} food cost
          </div>
        </div>
      </section>

      {/* Live Floor & Kitchen Snapshot */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-slate-900">Dining Floor ({tables.length} Tables)</h2>
            <button
              type="button"
              onClick={() => onNavigate('tables')}
              className="text-xs font-medium text-[#0F6E56] hover:underline"
            >
              Manage Tables
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {tables.map((t) => {
              const sess = sessions.find((s) => s.id === t.activeSessionId);
              const isOccupied = t.status === 'OCCUPIED';
              const isBillReq = t.status === 'BILL_REQUESTED';
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onNavigate(sess ? 'orders' : 'tables', t.id)}
                  className={`min-h-[88px] text-left p-3.5 rounded-xl border transition-colors ${
                    isBillReq
                      ? 'bg-amber-50 border-amber-300'
                      : isOccupied
                      ? 'bg-emerald-50/60 border-emerald-300'
                      : 'bg-[#F8F9FA] border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-slate-900">{t.label}</span>
                    <span className="text-[11px] font-medium text-slate-600">
                      {isBillReq ? 'Bill Req' : isOccupied ? 'Occupied' : 'Free'}
                    </span>
                  </div>
                  {sess ? (
                    <div className="mt-2">
                      <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                        {paisaToNprString(sess.grandTotalPaisa)}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {sess.roundCount} {sess.roundCount === 1 ? 'round' : 'rounds'} · {sess.customerCount} guests
                      </div>
                    </div>
                  ) : (
                    <div className="mt-2 text-xs text-slate-500">Tap to seat guests</div>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        <section className="lg:col-span-5 space-y-4">
          {/* Kitchen & Expenses Summary */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-semibold text-slate-900">Live Operations</h2>
              <button
                type="button"
                onClick={() => onNavigate('billing')}
                className="text-xs font-medium text-[#0F6E56] hover:underline inline-flex items-center gap-1"
              >
                <Receipt className="w-3.5 h-3.5" />
                Open Billing
              </button>
            </div>
            <dl className="space-y-2.5 text-sm">
              <div className="flex items-center justify-between py-1 border-b border-slate-100">
                <dt className="text-slate-600">Orders in Kitchen</dt>
                <dd className="font-mono font-semibold tabular-nums text-slate-900">{pendingOrdersCount}</dd>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-slate-100">
                <dt className="text-slate-600">Today Operating Expenses</dt>
                <dd className="font-mono font-semibold tabular-nums text-slate-900">
                  {paisaToNprString(expensesTodayPaisa)}
                </dd>
              </div>
              <div className="flex items-center justify-between py-1">
                <dt className="text-slate-600">Est. Net Operating Profit</dt>
                <dd className="font-mono font-semibold tabular-nums text-[#0F6E56]">
                  {paisaToNprString(financials.estimatedNetProfitPaisa)}
                </dd>
              </div>
            </dl>
          </div>

          {/* Low Stock Alerts */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-semibold text-slate-900">Stock Threshold Alerts</h2>
              <button
                type="button"
                onClick={() => onNavigate('inventory')}
                className="text-xs font-medium text-[#0F6E56] hover:underline"
              >
                Restock
              </button>
            </div>
            {lowStockIngredients.length === 0 ? (
              <p className="text-xs text-slate-500">All tracked ingredients are above minimum threshold.</p>
            ) : (
              <ul className="space-y-2">
                {lowStockIngredients.slice(0, 5).map((ing) => (
                  <li key={ing.id} className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100 last:border-0">
                    <span className="flex items-center gap-1.5 font-medium text-red-800">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      {ing.name}
                    </span>
                    <span className="font-mono tabular-nums text-slate-700">
                      {getAvailableBaseQty(ing)} {ing.baseUnit} avail
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
