/**
 * Asia/Kathmandu (UTC+05:45) restaurant date & elapsed timer utilities.
 * All DB timestamps are stored in UTC; restaurant operational dates use Asia/Kathmandu.
 */

const KATHMANDU_OFFSET_MS = (5 * 60 + 45) * 60 * 1000;

export function getNepaliDateKey(utcMs: number = Date.now()): string {
  const nptDate = new Date(utcMs + KATHMANDU_OFFSET_MS);
  const y = nptDate.getUTCFullYear();
  const m = String(nptDate.getUTCMonth() + 1).padStart(2, '0');
  const d = String(nptDate.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatKathmanduTime(utcMs: number): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kathmandu',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(utcMs));
  } catch {
    const nptDate = new Date(utcMs + KATHMANDU_OFFSET_MS);
    const h = String(nptDate.getUTCHours()).padStart(2, '0');
    const m = String(nptDate.getUTCMinutes()).padStart(2, '0');
    return `${h}:${m}`;
  }
}

export function formatKathmanduDateTime(utcMs: number): string {
  return `${getNepaliDateKey(utcMs)} ${formatKathmanduTime(utcMs)}`;
}

export function getElapsedMinutes(createdAtMs: number, nowMs: number = Date.now()): number {
  return Math.max(0, Math.floor((nowMs - createdAtMs) / 60000));
}

export type ReportPeriod = 'DAILY' | 'WEEKLY' | 'MONTHLY';

export function isDateKeyInPeriod(
  dateKey: string,
  period: ReportPeriod,
  referenceDateKey: string = getNepaliDateKey(),
): boolean {
  if (period === 'DAILY') {
    return dateKey === referenceDateKey;
  }
  if (period === 'MONTHLY') {
    return dateKey.slice(0, 7) === referenceDateKey.slice(0, 7);
  }
  // WEEKLY: last 7 calendar days including referenceDateKey
  const refTime = Date.parse(`${referenceDateKey}T00:00:00Z`);
  const itemTime = Date.parse(`${dateKey}T00:00:00Z`);
  if (Number.isNaN(refTime) || Number.isNaN(itemTime)) return false;
  const diffDays = (refTime - itemTime) / 86400000;
  return diffDays >= 0 && diffDays < 7;
}
