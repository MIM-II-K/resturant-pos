import { getNepaliDateKey } from './time';
import type { PaymentRecord, TableSession } from './types';

export type WeeklyChartWindow = 'ROLLING_7D' | 'CALENDAR_WEEK';

export interface DailyRevenuePoint {
  dateKey: string;
  shortLabel: string;
  weekdayLabel: string;
  fullDateLabel: string;
  grossSalesPaisa: number;
  netCollectedPaisa: number;
  refundsPaisa: number;
  grossSalesNpr: number;
  netCollectedNpr: number;
  sessionCount: number;
  isToday: boolean;
}

export interface WeeklyRevenueSeriesResult {
  window: WeeklyChartWindow;
  startDateKey: string;
  endDateKey: string;
  points: DailyRevenuePoint[];
  totalGrossSalesPaisa: number;
  totalNetCollectedPaisa: number;
  totalSessions: number;
  peakDay: DailyRevenuePoint | null;
}

const DAY_MS = 86_400_000;

const weekdayFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  weekday: 'short',
});

const monthDayFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  month: 'short',
  day: 'numeric',
});

function paisaToRoundedNpr(paisa: number): number {
  return Number((paisa / 100).toFixed(2));
}

/**
 * Builds an ordered 7-day daily revenue series in Asia/Kathmandu operational dates.
 * - ROLLING_7D: the 7 calendar days ending on referenceDateKey (matches WEEKLY period filter).
 * - CALENDAR_WEEK: Sunday through Saturday containing referenceDateKey.
 */
export function buildWeeklyDailyRevenueSeries(params: {
  sessions: Pick<TableSession, 'nepaliDate' | 'grandTotalPaisa'>[];
  payments: Pick<PaymentRecord, 'nepaliDate' | 'type' | 'amountPaisa'>[];
  referenceDateKey?: string;
  window?: WeeklyChartWindow;
}): WeeklyRevenueSeriesResult {
  const referenceDateKey = params.referenceDateKey || getNepaliDateKey();
  const window: WeeklyChartWindow = params.window || 'ROLLING_7D';

  const parsedRefMs = Date.parse(`${referenceDateKey}T00:00:00Z`);
  const refMs = Number.isNaN(parsedRefMs)
    ? Date.parse(`${getNepaliDateKey()}T00:00:00Z`)
    : parsedRefMs;

  const startMs =
    window === 'CALENDAR_WEEK'
      ? refMs - new Date(refMs).getUTCDay() * DAY_MS
      : refMs - 6 * DAY_MS;

  const buckets = new Map<
    string,
    {
      grossSalesPaisa: number;
      collectedPaisa: number;
      refundsPaisa: number;
      sessionCount: number;
    }
  >();

  const dateKeys: string[] = [];
  for (let i = 0; i < 7; i += 1) {
    const dayMs = startMs + i * DAY_MS;
    const key = new Date(dayMs).toISOString().slice(0, 10);
    dateKeys.push(key);
    buckets.set(key, {
      grossSalesPaisa: 0,
      collectedPaisa: 0,
      refundsPaisa: 0,
      sessionCount: 0,
    });
  }

  for (const session of params.sessions) {
    const bucket = buckets.get(session.nepaliDate);
    if (!bucket) continue;
    bucket.grossSalesPaisa += Math.max(0, Math.trunc(session.grandTotalPaisa || 0));
    bucket.sessionCount += 1;
  }

  for (const payment of params.payments) {
    const bucket = buckets.get(payment.nepaliDate);
    if (!bucket) continue;
    const amt = Math.max(0, Math.trunc(payment.amountPaisa || 0));
    if (payment.type === 'PAYMENT') {
      bucket.collectedPaisa += amt;
    } else if (payment.type === 'REFUND') {
      bucket.refundsPaisa += amt;
    }
  }

  let totalGrossSalesPaisa = 0;
  let totalNetCollectedPaisa = 0;
  let totalSessions = 0;
  let peakDay: DailyRevenuePoint | null = null;

  const points: DailyRevenuePoint[] = dateKeys.map((dateKey, idx) => {
    const dayDate = new Date(startMs + idx * DAY_MS);
    const weekdayLabel = weekdayFmt.format(dayDate);
    const monthDayLabel = monthDayFmt.format(dayDate);
    const bucket = buckets.get(dateKey)!;
    const netCollectedPaisa = bucket.collectedPaisa - bucket.refundsPaisa;

    totalGrossSalesPaisa += bucket.grossSalesPaisa;
    totalNetCollectedPaisa += netCollectedPaisa;
    totalSessions += bucket.sessionCount;

    const point: DailyRevenuePoint = {
      dateKey,
      shortLabel: `${weekdayLabel} ${dateKey.slice(8, 10)}`,
      weekdayLabel,
      fullDateLabel: `${weekdayLabel}, ${monthDayLabel}`,
      grossSalesPaisa: bucket.grossSalesPaisa,
      netCollectedPaisa,
      refundsPaisa: bucket.refundsPaisa,
      grossSalesNpr: paisaToRoundedNpr(bucket.grossSalesPaisa),
      netCollectedNpr: paisaToRoundedNpr(netCollectedPaisa),
      sessionCount: bucket.sessionCount,
      isToday: dateKey === referenceDateKey,
    };

    if (
      point.grossSalesPaisa > 0 &&
      (!peakDay || point.grossSalesPaisa > peakDay.grossSalesPaisa)
    ) {
      peakDay = point;
    }

    return point;
  });

  return {
    window,
    startDateKey: dateKeys[0],
    endDateKey: dateKeys[dateKeys.length - 1],
    points,
    totalGrossSalesPaisa,
    totalNetCollectedPaisa,
    totalSessions,
    peakDay,
  };
}
