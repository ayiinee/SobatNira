import { BadRequestException } from '@nestjs/common';

const DAY = 86_400_000;
const JAKARTA_OFFSET = 7 * 3_600_000; // Asia/Jakarta is UTC+7 with no DST
const MAX_SPAN_DAYS = 180; // inclusive of both from and to
const invalidRange = () => new BadRequestException('Rentang tanggal tidak valid.');

// Returns the UTC instant of Jakarta midnight for a YYYY-MM-DD day, or null for malformed/impossible dates.
function jakartaMidnight(raw: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const utc = new Date(Date.UTC(y, m - 1, d));
  if (utc.getUTCFullYear() !== y || utc.getUTCMonth() !== m - 1 || utc.getUTCDate() !== d) return null;
  return utc.getTime() - JAKARTA_OFFSET;
}

// `to` is an inclusive day; the returned `to` is the exclusive bound (next Jakarta midnight).
// Defaults: to = today (Jakarta), from = 29 days before it (30 days inclusive).
export function parseRange(from?: string, to?: string, now: Date = new Date()): { from: Date; to: Date } {
  const today = Math.floor((now.getTime() + JAKARTA_OFFSET) / DAY) * DAY - JAKARTA_OFFSET;
  const last = to === undefined || to === '' ? today : jakartaMidnight(to);
  const first = from === undefined || from === '' ? (last === null ? null : last - 29 * DAY) : jakartaMidnight(from);
  if (first === null || last === null || first > last || (last - first) / DAY + 1 > MAX_SPAN_DAYS) throw invalidRange();
  return { from: new Date(first), to: new Date(last + DAY) };
}

export function parseLimit(raw?: string): number {
  if (raw === undefined) return 50;
  if (!/^\d+$/.test(raw)) throw new BadRequestException('Parameter limit tidak valid.');
  const value = Number(raw);
  if (value < 1 || value > 100) throw new BadRequestException('Parameter limit tidak valid.');
  return value;
}

export function encodeCursor(parts: string[]): string {
  return Buffer.from(JSON.stringify(parts)).toString('base64url');
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIGITS = /^\d{1,18}$/;
const TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})[ T]([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,6})?(Z|[+-](0\d|1[0-4])(:?[0-5]\d)?)$/;

export const cursorTimestamp = (v: string): boolean => {
  const m = TIMESTAMP.exec(v);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
};
export const cursorUuid = (v: string): boolean => UUID.test(v);
export const cursorDigits = (v: string): boolean => DIGITS.test(v);

// `checks[i]` validates part i: parts go straight into typed SQL parameters, so junk would be a 500.
export function decodeCursor(raw: string | undefined, checks: Array<(part: string) => boolean>): string[] | null {
  if (raw === undefined || raw === '') return null;
  try {
    const parts: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (Array.isArray(parts) && parts.length === checks.length
      && parts.every((p, i) => typeof p === 'string' && checks[i](p))) return parts;
  } catch { /* fall through */ }
  throw new BadRequestException('Cursor tidak valid.');
}

export function parseUuid(raw: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) {
    throw new BadRequestException('ID tidak valid.');
  }
  return raw;
}

// First day (UTC midnight) of the requested Jakarta month; empty means the current Jakarta month.
export function parseMonth(raw: unknown, now: Date = new Date()): Date {
  const current = new Date(now.getTime() + JAKARTA_OFFSET);
  const max = current.getUTCFullYear() * 12 + current.getUTCMonth();
  if (raw === undefined || raw === '') return new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth(), 1));
  const match = typeof raw === 'string' ? /^(\d{4})-(0[1-9]|1[0-2])$/.exec(raw) : null;
  const index = match ? Number(match[1]) * 12 + Number(match[2]) - 1 : -1;
  if (index < 2024 * 12 || index > max) throw new BadRequestException('Bulan tidak valid.');
  return new Date(Date.UTC(Number(match![1]), Number(match![2]) - 1, 1));
}

// First and last Jakarta day (YYYY-MM-DD) of a month returned by parseMonth.
export function monthDays(month: Date): { from: string; to: string } {
  const y = month.getUTCFullYear(), m = month.getUTCMonth();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const key = monthKey(month);
  return { from: `${key}-01`, to: `${key}-${String(last).padStart(2, '0')}` };
}

// Month range for revenue: default is the 12 months ending at the current month; at most 24 months.
export function parseMonthRange(from?: string, to?: string, now: Date = new Date()): { from: Date; to: Date } {
  const last = parseMonth(to, now);
  const first = from === undefined || from === ''
    ? new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() - 11, 1)) : parseMonth(from, now);
  const span = (last.getUTCFullYear() - first.getUTCFullYear()) * 12 + last.getUTCMonth() - first.getUTCMonth() + 1;
  if (span < 1 || span > 24) throw new BadRequestException('Rentang bulan tidak valid.');
  return { from: first, to: last };
}

export const monthKey = (d: Date): string => d.toISOString().slice(0, 7);
