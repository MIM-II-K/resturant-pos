import React, { useMemo, useState } from 'react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { paisaToNprString } from '../domain/money';
import {
  buildWeeklyDailyRevenueSeries,
  type DailyRevenuePoint,
  type WeeklyChartWindow,
} from '../domain/reports';
import type { PaymentRecord, TableSession } from '../domain/types';

interface WeeklyRevenueChartProps {
  sessions: TableSession[];
  payments: PaymentRecord[];
  referenceDateKey: string;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: DailyRevenuePoint }>;
}

function formatYAxisNpr(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 100000) {
    return `रू ${(value / 100000).toFixed(1)}L`;
  }
  if (abs >= 1000) {
    const k = value / 1000;
    return `रू ${Number.isInteger(k) ? k : k.toFixed(1)}k`;
  }
  return `रू ${Math.round(value)}`;
}

const RevenueTooltip: React.FC<CustomTooltipProps> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-md px-3.5 py-2.5 text-xs space-y-1.5 min-w-[190px]">
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-1.5">
        <span className="font-bold text-slate-900">{point.fullDateLabel}</span>
        <span className="text-slate-500 font-mono tabular-nums">
          {point.isToday ? 'Today' : point.dateKey}
        </span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-slate-600">Gross Billed</span>
        <span className="font-mono font-bold tabular-nums text-slate-900">
          {paisaToNprString(point.grossSalesPaisa)}
        </span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-slate-600">Net Collected</span>
        <span className="font-mono font-bold tabular-nums text-[#0F6E56]">
          {paisaToNprString(point.netCollectedPaisa)}
        </span>
      </div>
      {point.refundsPaisa > 0 && (
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-600">Refunds</span>
          <span className="font-mono font-semibold tabular-nums text-red-700">
            -{paisaToNprString(point.refundsPaisa)}
          </span>
        </div>
      )}
      <div className="pt-1 border-t border-slate-100 text-[11px] text-slate-500 font-mono tabular-nums">
        {point.sessionCount} dining session(s)
      </div>
    </div>
  );
};

export const WeeklyRevenueChart: React.FC<WeeklyRevenueChartProps> = ({
  sessions,
  payments,
  referenceDateKey,
}) => {
  const [windowMode, setWindowMode] = useState<WeeklyChartWindow>('ROLLING_7D');

  const series = useMemo(
    () =>
      buildWeeklyDailyRevenueSeries({
        sessions,
        payments,
        referenceDateKey,
        window: windowMode,
      }),
    [sessions, payments, referenceDateKey, windowMode],
  );

  const hasAnyRevenue =
    series.totalGrossSalesPaisa > 0 || series.totalNetCollectedPaisa !== 0;

  return (
    <section
      aria-label="Weekly daily revenue trend"
      className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Weekly Daily Revenue Trend
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
            {series.startDateKey} – {series.endDateKey} · Asia/Kathmandu ·{' '}
            {series.totalSessions} session(s)
          </p>
        </div>

        <div
          className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 self-start sm:self-auto"
          role="tablist"
          aria-label="Weekly chart range"
        >
          <button
            type="button"
            role="tab"
            aria-selected={windowMode === 'ROLLING_7D'}
            onClick={() => setWindowMode('ROLLING_7D')}
            className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
              windowMode === 'ROLLING_7D'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Last 7 Days
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={windowMode === 'CALENDAR_WEEK'}
            onClick={() => setWindowMode('CALENDAR_WEEK')}
            className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
              windowMode === 'CALENDAR_WEEK'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Sun–Sat Week
          </button>
        </div>
      </div>

      {/* Inline weekly totals summary */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pb-3 border-b border-slate-100 text-xs">
        <div>
          <span className="text-slate-500">Weekly Gross Billed: </span>
          <span className="font-mono font-bold tabular-nums text-slate-900">
            {paisaToNprString(series.totalGrossSalesPaisa)}
          </span>
        </div>
        <div>
          <span className="text-slate-500">Weekly Net Collected: </span>
          <span className="font-mono font-bold tabular-nums text-[#0F6E56]">
            {paisaToNprString(series.totalNetCollectedPaisa)}
          </span>
        </div>
        <div>
          <span className="text-slate-500">Peak Day: </span>
          <span className="font-mono font-semibold tabular-nums text-slate-800">
            {series.peakDay
              ? `${series.peakDay.fullDateLabel} (${paisaToNprString(series.peakDay.grossSalesPaisa)})`
              : '—'}
          </span>
        </div>
      </div>

      <div className="w-full min-w-0" data-testid="weekly-revenue-chart">
        <ResponsiveContainer width="100%" height={280}>
          <LineChart
            data={series.points}
            margin={{ top: 10, right: 16, left: 4, bottom: 4 }}
          >
            <CartesianGrid
              strokeDasharray="3 3"
              stroke="#E2E8F0"
              vertical={false}
            />
            <XAxis
              dataKey="shortLabel"
              tick={{ fill: '#64748B', fontSize: 12 }}
              axisLine={{ stroke: '#CBD5E1' }}
              tickLine={false}
              dy={6}
            />
            <YAxis
              tickFormatter={formatYAxisNpr}
              tick={{ fill: '#64748B', fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              width={64}
              allowDecimals={false}
            />
            <Tooltip content={<RevenueTooltip />} />
            <Legend
              wrapperStyle={{ fontSize: '12px', paddingTop: '10px' }}
              iconType="plainline"
            />
            <Line
              type="monotone"
              dataKey="grossSalesNpr"
              name="Gross Billed (NPR)"
              stroke="#0F6E56"
              strokeWidth={2.5}
              dot={{ r: 3.5, fill: '#0F6E56', stroke: '#FFFFFF', strokeWidth: 2 }}
              activeDot={{ r: 5.5, fill: '#0F6E56' }}
            />
            <Line
              type="monotone"
              dataKey="netCollectedNpr"
              name="Net Collected (NPR)"
              stroke="#D97706"
              strokeWidth={2}
              strokeDasharray="5 3"
              dot={{ r: 3, fill: '#D97706', stroke: '#FFFFFF', strokeWidth: 2 }}
              activeDot={{ r: 5, fill: '#D97706' }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>

      {!hasAnyRevenue && (
        <p className="text-xs text-slate-500 text-center pb-1">
          No billed sessions or payments recorded in this 7-day window yet.
          Daily revenue points update live as tables settle bills.
        </p>
      )}
    </section>
  );
};
