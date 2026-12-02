import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { collection, getDocs } from 'firebase/firestore';
import { Download, Plus, TrendingUp } from 'lucide-react';
import { db } from '../lib/firebase';
import { useRestaurant } from '../context/RestaurantContext';
import { computeInventoryValuationPaisa, computeProfitReport } from '../domain/inventory';
import { nprToPaisa, paisaToNprString } from '../domain/money';
import { formatKathmanduDateTime, getNepaliDateKey, isDateKeyInPeriod, type ReportPeriod } from '../domain/time';
import { recordOperatingExpense } from '../services/restaurantService';
import { WeeklyRevenueChart } from '../components/WeeklyRevenueChart';
import type { OrderItem, PaymentMethod } from '../domain/types';

const METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  FONEPAY: 'Fonepay',
  ESEWA: 'eSewa',
  KHALTI: 'Khalti',
  BANK_QR: 'Bank QR',
  OTHER: 'Other',
};

function escapeCsvCell(val: string | number): string {
  const s = String(val);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export const ReportsPage: React.FC = () => {
  const {
    activeRestaurantId,
    config,
    user,
    role,
    sessions,
    orders,
    payments,
    purchases,
    expenses,
    ingredients,
    inventoryTransactions,
  } = useRestaurant();

  const [period, setPeriod] = useState<ReportPeriod>('DAILY');
  const [expCategory, setExpCategory] = useState('Utilities & Gas');
  const [expDesc, setExpDesc] = useState('');
  const [expAmountNpr, setExpAmountNpr] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'ok'; msg: string } | null>(null);

  const todayNpt = getNepaliDateKey();

  const periodSessions = useMemo(
    () => sessions.filter((s) => isDateKeyInPeriod(s.nepaliDate, period, todayNpt)),
    [sessions, period, todayNpt],
  );
  const periodOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          isDateKeyInPeriod(o.nepaliDate, period, todayNpt) &&
          o.status !== 'CANCELLED' &&
          o.status !== 'DRAFT',
      ),
    [orders, period, todayNpt],
  );
  const periodPayments = useMemo(
    () => payments.filter((p) => isDateKeyInPeriod(p.nepaliDate, period, todayNpt)),
    [payments, period, todayNpt],
  );
  const periodPurchases = useMemo(
    () => purchases.filter((p) => isDateKeyInPeriod(p.nepaliDate, period, todayNpt)),
    [purchases, period, todayNpt],
  );
  const periodExpenses = useMemo(
    () => expenses.filter((e) => isDateKeyInPeriod(e.nepaliDate, period, todayNpt)),
    [expenses, period, todayNpt],
  );
  const periodInvTx = useMemo(
    () => inventoryTransactions.filter((t) => isDateKeyInPeriod(t.nepaliDate, period, todayNpt)),
    [inventoryTransactions, period, todayNpt],
  );

  // Load items for period orders to build best-selling dishes report
  const orderIdsKey = periodOrders
    .slice(0, 80)
    .map((o) => o.id)
    .join(',');

  const { data: periodOrderItems = [] } = useQuery<OrderItem[]>({
    queryKey: ['reportOrderItems', activeRestaurantId, period, orderIdsKey],
    enabled: Boolean(activeRestaurantId) && periodOrders.length > 0,
    queryFn: async () => {
      if (!activeRestaurantId) return [];
      const targetOrders = periodOrders.slice(0, 80);
      const chunks = await Promise.all(
        targetOrders.map(async (ord) => {
          const snap = await getDocs(
            collection(db, 'restaurants', activeRestaurantId, 'orders', ord.id, 'items'),
          );
          return snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<OrderItem, 'id'>),
          }));
        }),
      );
      return chunks.flat().filter((i) => i.status !== 'CANCELLED');
    },
  });

  const bestSellers = useMemo(() => {
    const map = new Map<string, { name: string; qty: number; revenuePaisa: number }>();
    for (const item of periodOrderItems) {
      const prev = map.get(item.menuItemId);
      if (prev) {
        prev.qty += item.qty;
        prev.revenuePaisa += item.lineTotalPaisa;
      } else {
        map.set(item.menuItemId, {
          name: item.name,
          qty: item.qty,
          revenuePaisa: item.lineTotalPaisa,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.qty - a.qty).slice(0, 8);
  }, [periodOrderItems]);

  const ingredientsById = useMemo(() => {
    const map: Record<string, (typeof ingredients)[number]> = {};
    for (const ing of ingredients) map[ing.id] = ing;
    return map;
  }, [ingredients]);

  const grossSalesPaisa = periodSessions.reduce((sum, s) => sum + (s.grandTotalPaisa || 0), 0);
  const collectedPaymentsPaisa = periodPayments
    .filter((p) => p.type === 'PAYMENT')
    .reduce((sum, p) => sum + p.amountPaisa, 0);
  const refundsPaisa = periodPayments
    .filter((p) => p.type === 'REFUND')
    .reduce((sum, p) => sum + p.amountPaisa, 0);
  const outstandingReceivablesPaisa = sessions
    .filter((s) => s.status !== 'CLOSED' && s.outstandingPaisa > 0)
    .reduce((sum, s) => sum + s.outstandingPaisa, 0);

  const consumedCogsPaisa = periodInvTx
    .filter((t) => t.type === 'CONSUME')
    .reduce((sum, t) => {
      const ing = ingredientsById[t.ingredientId];
      if (!ing) return sum;
      return sum + Math.round(Math.abs(t.deltaBaseQty) * ing.avgCostPerBaseUnitPaisa);
    }, 0);

  const wastageLossPaisa = periodInvTx
    .filter((t) => t.type === 'WASTAGE')
    .reduce((sum, t) => {
      const ing = ingredientsById[t.ingredientId];
      if (!ing) return sum;
      return sum + Math.round(Math.abs(t.deltaBaseQty) * ing.avgCostPerBaseUnitPaisa);
    }, 0);

  const operatingExpensesPaisa = periodExpenses.reduce((sum, e) => sum + e.amountPaisa, 0);
  const totalPurchasesPaisa = periodPurchases.reduce((sum, p) => sum + p.totalCostPaisa, 0);
  const inventoryValuationPaisa = computeInventoryValuationPaisa(ingredients);

  const report = computeProfitReport({
    grossSalesPaisa,
    collectedPaymentsPaisa,
    refundsPaisa,
    outstandingReceivablesPaisa,
    estimatedFoodCostPaisa: consumedCogsPaisa + wastageLossPaisa,
    operatingExpensesPaisa,
  });

  const paymentBreakdown = useMemo(() => {
    const map = new Map<PaymentMethod, { collected: number; refunded: number; count: number }>();
    (Object.keys(METHOD_LABELS) as PaymentMethod[]).forEach((m) =>
      map.set(m, { collected: 0, refunded: 0, count: 0 }),
    );
    for (const p of periodPayments) {
      const entry = map.get(p.method) || { collected: 0, refunded: 0, count: 0 };
      if (p.type === 'PAYMENT') entry.collected += p.amountPaisa;
      else entry.refunded += p.amountPaisa;
      entry.count += 1;
      map.set(p.method, entry);
    }
    return Array.from(map.entries()).map(([method, stats]) => ({
      method,
      label: METHOD_LABELS[method],
      ...stats,
      net: stats.collected - stats.refunded,
    }));
  }, [periodPayments]);

  const handleRecordExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRestaurantId || !user) return;
    setFeedback(null);
    setBusy(true);
    try {
      const amountPaisa = nprToPaisa(expAmountNpr);
      if (amountPaisa <= 0) throw new Error('Expense amount must be greater than zero.');
      if (!expDesc.trim()) throw new Error('Enter a short expense description.');
      await recordOperatingExpense({
        restaurantId: activeRestaurantId,
        category: expCategory,
        description: expDesc,
        amountPaisa,
        actor: { uid: user.uid, email: user.email || '', role: role || 'OWNER' },
      });
      setExpDesc('');
      setExpAmountNpr('');
      setFeedback({ type: 'ok', msg: 'Operating expense recorded.' });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Failed to record expense.' });
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = () => {
    const rows: (string | number)[][] = [
      ['Report Scope', period, 'Nepal Date', todayNpt, 'Restaurant', config?.name || 'Bhatti & Hearth'],
      [],
      ['Section', 'Date (NPT)', 'Detail', 'Method / Category', 'Amount (NPR)'],
    ];
    for (const s of periodSessions) {
      rows.push(['Billed Session', s.nepaliDate, `${s.tableLabel} (${s.roundCount} rounds)`, s.status, (s.grandTotalPaisa / 100).toFixed(2)]);
    }
    for (const p of periodPayments) {
      rows.push([
        p.type,
        p.nepaliDate,
        `${p.tableLabel}${p.reference ? ` (${p.reference})` : ''}`,
        p.method,
        ((p.type === 'REFUND' ? -p.amountPaisa : p.amountPaisa) / 100).toFixed(2),
      ]);
    }
    for (const ex of periodExpenses) {
      rows.push(['Operating Expense', ex.nepaliDate, ex.description, ex.category, (-ex.amountPaisa / 100).toFixed(2)]);
    }
    for (const pur of periodPurchases) {
      rows.push(['Stock Purchase', pur.nepaliDate, `${pur.ingredientName} (${pur.enteredQty} ${pur.enteredUnit})`, pur.supplierName, (-pur.totalCostPaisa / 100).toFixed(2)]);
    }

    const csvContent = rows.map((r) => r.map(escapeCsvCell).join(',')).join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bhatti-report-${period.toLowerCase()}-${todayNpt}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Sales &amp; Expense Reports</h1>
          <p className="text-sm text-slate-500">
            Asia/Kathmandu day ({todayNpt}) · Billed sales, collections, receivables, COGS, and expenses separated.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1" role="tablist" aria-label="Report period">
            {(['DAILY', 'WEEKLY', 'MONTHLY'] as ReportPeriod[]).map((p) => (
              <button
                key={p}
                type="button"
                role="tab"
                aria-selected={period === p}
                onClick={() => setPeriod(p)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                  period === p ? 'bg-[#0F6E56] text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {p === 'DAILY' ? 'Today' : p === 'WEEKLY' ? '7 Days' : 'Month'}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={handleExportCsv}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="w-4 h-4" />
            Export CSV
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`p-3 rounded-xl border text-xs font-medium ${
            feedback.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      {/* Separated Financial Summary */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs font-medium text-slate-500">Gross Billed Sales</div>
          <div className="mt-1.5 text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900">
            {paisaToNprString(report.grossSalesPaisa)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {periodSessions.length} dining session(s) · {periodOrders.length} round(s)
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs font-medium text-slate-500">Net Collected Cash/QR</div>
          <div className="mt-1.5 text-xl sm:text-2xl font-bold font-mono tabular-nums text-[#0F6E56]">
            {paisaToNprString(report.netCollectedPaisa)}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            In: {paisaToNprString(report.collectedPaymentsPaisa)} · Ref: {paisaToNprString(report.refundsPaisa)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs font-medium text-slate-500">Open Receivables (Unpaid)</div>
          <div className="mt-1.5 text-xl sm:text-2xl font-bold font-mono tabular-nums text-amber-700">
            {paisaToNprString(report.outstandingReceivablesPaisa)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Across active open tables</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs font-medium text-slate-500">Est. Net Operating Profit</div>
          <div
            className={`mt-1.5 text-xl sm:text-2xl font-bold font-mono tabular-nums ${
              report.estimatedNetProfitPaisa >= 0 ? 'text-slate-900' : 'text-red-700'
            }`}
          >
            {paisaToNprString(report.estimatedNetProfitPaisa)}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            COGS+Waste: {paisaToNprString(report.estimatedFoodCostPaisa)} · Exp: {paisaToNprString(report.operatingExpensesPaisa)}
          </div>
        </div>
      </section>

      <WeeklyRevenueChart
        sessions={sessions}
        payments={payments}
        referenceDateKey={todayNpt}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Payment Method Breakdown + Inventory Valuation */}
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <h2 className="text-base font-bold text-slate-900">Collections by Payment Method</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500 text-left">
                  <th className="py-2 font-medium">Method</th>
                  <th className="py-2 font-medium text-right">Collected</th>
                  <th className="py-2 font-medium text-right">Refunds</th>
                  <th className="py-2 font-medium text-right">Net</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paymentBreakdown.map((row) => (
                  <tr key={row.method}>
                    <td className="py-2.5 font-medium text-slate-800">
                      {row.label}
                      <span className="ml-1.5 text-xs text-slate-400 font-mono tabular-nums">({row.count})</span>
                    </td>
                    <td className="py-2.5 text-right font-mono tabular-nums text-slate-700">
                      {paisaToNprString(row.collected)}
                    </td>
                    <td className="py-2.5 text-right font-mono tabular-nums text-red-700">
                      {row.refunded > 0 ? `-${paisaToNprString(row.refunded)}` : '—'}
                    </td>
                    <td className="py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {paisaToNprString(row.net)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="pt-3 border-t border-slate-200 grid grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-[#F8F9FA]">
              <div className="text-slate-500">Stock Purchases ({period.toLowerCase()})</div>
              <div className="mt-1 font-mono font-bold text-sm tabular-nums text-slate-900">
                {paisaToNprString(totalPurchasesPaisa)}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#F8F9FA]">
              <div className="text-slate-500">Current Stock On-Hand Value</div>
              <div className="mt-1 font-mono font-bold text-sm tabular-nums text-slate-900">
                {paisaToNprString(inventoryValuationPaisa)}
              </div>
            </div>
          </div>
        </section>

        {/* Best-Selling Items */}
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900">Top Selling Menu Items</h2>
            <TrendingUp className="w-4 h-4 text-[#0F6E56]" />
          </div>
          {bestSellers.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">No served or active dish orders in this period yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {bestSellers.map((item, idx) => (
                <li key={item.name} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-6 h-6 rounded-lg bg-slate-100 text-slate-700 font-mono text-xs font-bold flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <span className="font-medium text-slate-900 truncate">{item.name}</span>
                  </div>
                  <div className="text-right shrink-0 font-mono tabular-nums">
                    <span className="font-semibold text-slate-900">{item.qty} sold</span>
                    <span className="text-slate-400 mx-1.5">·</span>
                    <span className="text-[#0F6E56] font-semibold">{paisaToNprString(item.revenuePaisa)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="pt-3 border-t border-slate-200 grid grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-[#F8F9FA]">
              <div className="text-slate-500">Kitchen Consumption Cost</div>
              <div className="mt-1 font-mono font-bold text-sm tabular-nums text-slate-900">
                {paisaToNprString(consumedCogsPaisa)}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#F8F9FA]">
              <div className="text-slate-500">Recorded Wastage Loss</div>
              <div className="mt-1 font-mono font-bold text-sm tabular-nums text-red-700">
                {paisaToNprString(wastageLossPaisa)}
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Operating Expenses Entry & Ledger */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form onSubmit={handleRecordExpense} className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 space-y-3.5">
          <h2 className="text-base font-bold text-slate-900">Record Operating Expense</h2>
          <p className="text-xs text-slate-500">
            Track non-ingredient cashouts (LPG cylinder, electricity, rent, cleaning, packaging) separate from food purchases.
          </p>
          <div>
            <label htmlFor="exp-cat" className="block text-xs font-medium text-slate-700 mb-1">
              Category
            </label>
            <select
              id="exp-cat"
              value={expCategory}
              onChange={(e) => setExpCategory(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
            >
              <option value="Utilities & Gas">Utilities &amp; Gas (LPG / NEA)</option>
              <option value="Rent">Shop Rent</option>
              <option value="Staff & Wages">Staff &amp; Wages</option>
              <option value="Packaging & Supplies">Packaging &amp; Cleaning</option>
              <option value="Maintenance">Equipment Repair</option>
              <option value="Other">Other Expense</option>
            </select>
          </div>
          <div>
            <label htmlFor="exp-desc" className="block text-xs font-medium text-slate-700 mb-1">
              Description
            </label>
            <input
              id="exp-desc"
              type="text"
              required
              placeholder="e.g. 1 Nepal Gas cylinder refill"
              value={expDesc}
              onChange={(e) => setExpDesc(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
            />
          </div>
          <div>
            <label htmlFor="exp-amt" className="block text-xs font-medium text-slate-700 mb-1">
              Amount (NPR)
            </label>
            <input
              id="exp-amt"
              type="number"
              step="0.01"
              min="1"
              required
              placeholder="1910"
              value={expAmountNpr}
              onChange={(e) => setExpAmountNpr(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F6E56] text-white text-sm font-semibold hover:bg-[#0c5945] disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            Save Operating Expense
          </button>
        </form>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <h2 className="text-base font-bold text-slate-900">Operating Expenses ({periodExpenses.length})</h2>
          {periodExpenses.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">No operating expenses recorded in this period.</p>
          ) : (
            <ul className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
              {periodExpenses.map((ex) => (
                <li key={ex.id} className="py-2.5 flex items-start justify-between gap-3 text-sm">
                  <div>
                    <div className="font-medium text-slate-900">{ex.description}</div>
                    <div className="text-xs text-slate-500">
                      {ex.category} · {formatKathmanduDateTime(ex.createdAtMs)}
                    </div>
                  </div>
                  <span className="font-mono font-semibold text-red-700 tabular-nums shrink-0">
                    -{paisaToNprString(ex.amountPaisa)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
};
