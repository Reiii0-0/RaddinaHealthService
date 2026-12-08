import { sql } from 'drizzle-orm';

export const BUSINESS_TIMEZONE = 'Asia/Jakarta';

const jakartaDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function toJakartaDateIso(date: Date = new Date()): string {
  return jakartaDateFormatter.format(date);
}

export function jakartaYear(date: Date = new Date()): number {
  return Number(toJakartaDateIso(date).slice(0, 4));
}

export function addJakartaDaysIso(daysOffset: number, fromDate: Date = new Date()): string {
  const base = toJakartaDateIso(fromDate);
  const [year, month, day] = base.split('-').map(Number);
  const utcMidday = new Date(Date.UTC(year, month - 1, day + daysOffset, 12, 0, 0));
  return utcMidday.toISOString().slice(0, 10);
}

export function isDateAfterJakartaToday(dateIso: string, now: Date = new Date()): boolean {
  return dateIso.slice(0, 10) > toJakartaDateIso(now);
}

export const SQL_JAKARTA_TODAY = sql`(NOW() AT TIME ZONE 'Asia/Jakarta')::date`;
