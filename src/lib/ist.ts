/**
 * Indian Standard Time (Asia/Kolkata, UTC+05:30) date utilities.
 * All monthly target boundaries, follow-up comparisons, and reports use IST.
 */
const IST_TZ = 'Asia/Kolkata';

/** Returns YYYY-MM-DD in IST for a given Date or ISO string. */
export function toISTDateString(input: Date | string = new Date()): string {
  const date = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

/** Returns YYYY-MM in IST. */
export function getCurrentISTMonthKey(now: Date = new Date()): string {
  return toISTDateString(now).slice(0, 7);
}

/** Returns today's date string (YYYY-MM-DD) in IST. */
export function getTodayIST(now: Date = new Date()): string {
  return toISTDateString(now);
}

/** Returns exact UTC start/end timestamps corresponding to a full IST calendar month. */
export function getISTMonthRangeUTC(monthKey: string): { startMs: number; endMs: number; startISO: string; endISO: string } {
  const [yStr, mStr] = monthKey.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const startISO = `${yStr}-${mStr}-01T00:00:00+05:30`;
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const endISO = `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}-01T00:00:00+05:30`;
  const startDate = new Date(startISO);
  const endDate = new Date(endISO);
  return {
    startMs: startDate.getTime(),
    endMs: endDate.getTime(),
    startISO: startDate.toISOString(),
    endISO: endDate.toISOString(),
  };
}

export function isTimestampInISTMonth(timestampISO: string | null | undefined, monthKey: string): boolean {
  if (!timestampISO) return false;
  const ts = new Date(timestampISO).getTime();
  if (Number.isNaN(ts)) return false;
  const { startMs, endMs } = getISTMonthRangeUTC(monthKey);
  return ts >= startMs && ts < endMs;
}

export function getDaysInMonth(monthKey: string): number {
  const [yStr, mStr] = monthKey.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (!year || !month) return 30;
  return new Date(year, month, 0).getDate();
}

export function getISTMonthProgress(monthKey: string, now: Date = new Date()): {
  elapsedDays: number;
  totalDays: number;
  remainingDays: number;
  isCurrentMonth: boolean;
  isPastMonth: boolean;
} {
  const totalDays = getDaysInMonth(monthKey);
  const currentKey = getCurrentISTMonthKey(now);
  if (monthKey < currentKey) {
    return { elapsedDays: totalDays, totalDays, remainingDays: 0, isCurrentMonth: false, isPastMonth: true };
  }
  if (monthKey > currentKey) {
    return { elapsedDays: 0, totalDays, remainingDays: totalDays, isCurrentMonth: false, isPastMonth: false };
  }
  const todayStr = getTodayIST(now);
  const dayOfMonth = Number(todayStr.slice(8, 10)) || 1;
  return {
    elapsedDays: Math.min(dayOfMonth, totalDays),
    totalDays,
    remainingDays: Math.max(totalDays - dayOfMonth, 1),
    isCurrentMonth: true,
    isPastMonth: false,
  };
}

export function diffDaysIST(fromDateStr: string, toDateStr: string = getTodayIST()): number {
  const a = new Date(`${fromDateStr}T00:00:00+05:30`).getTime();
  const b = new Date(`${toDateStr}T00:00:00+05:30`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.floor((b - a) / 86_400_000);
}

export function daysSinceTimestamp(iso: string, now: Date = new Date()): number {
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return 0;
  return Math.max(0, Math.floor((now.getTime() - ts) / 86_400_000));
}

export function formatISTDate(input: string | null | undefined): string {
  if (!input) return '—';
  const date = input.length === 10 ? new Date(`${input}T00:00:00+05:30`) : new Date(input);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TZ,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function formatISTDateTime(input: string | null | undefined): string {
  if (!input) return '—';
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TZ,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

export function formatMonthLabel(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const date = new Date(`${yStr}-${mStr}-01T00:00:00+05:30`);
  if (Number.isNaN(date.getTime())) return monthKey;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TZ,
    month: 'long',
    year: 'numeric',
  }).format(date);
}

export function getRecentMonthKeys(count = 6, now: Date = new Date()): string[] {
  const current = getCurrentISTMonthKey(now);
  let year = Number(current.slice(0, 4));
  let month = Number(current.slice(5, 7));
  const keys: string[] = [];
  for (let i = 0; i < count; i++) {
    keys.push(`${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`);
    month -= 1;
    if (month < 1) {
      month = 12;
      year -= 1;
    }
  }
  return keys;
}

export function formatINR(value: number | null | undefined): string {
  const safe = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(safe);
}

export function safePct(actual: number, target: number): number {
  if (!Number.isFinite(actual) || !Number.isFinite(target) || target <= 0) return 0;
  return Math.round((actual / target) * 100);
}
