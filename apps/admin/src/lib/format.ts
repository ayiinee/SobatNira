const DASH = '—';

export const fmtDate = (iso: string | null): string =>
  iso
    ? new Date(iso).toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta', day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit', hour12: false,
      })
    : DASH;

// n is a fraction (0.3333 -> 33,3%).
export const fmtPercent = (n: number | null): string =>
  n === null ? DASH : `${(n * 100).toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

export const fmtNumber = (n: number | null): string => (n === null ? DASH : n.toLocaleString('id-ID'));

export function fmtMinutes(min: number | null): string {
  if (min === null) return DASH;
  const m = Math.round(min);
  return m < 60 ? `${m} menit` : `${Math.floor(m / 60)} jam ${m % 60} menit`;
}

// Fraction part/total, or null when there is nothing to divide by.
export const share = (part: number, total: number): number | null => (total === 0 ? null : part / total);

// month is 'YYYY-MM'.
export const fmtMonth = (month: string): string =>
  new Date(`${month}-01T00:00:00Z`).toLocaleString('id-ID', { timeZone: 'UTC', month: 'long', year: 'numeric' });

// Money arrives as a decimal string (or null); Intl formats it via Number, so values beyond ~15 significant digits
// lose precision in display only.
export const fmtRupiah = (v: string | null): string =>
  v === null ? DASH : new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 2 }).format(Number(v));

// Per-unit rates are numeric(18,6): keep up to 6 digits so sub-rupiah rates stay visible.
export const fmtUnitRupiah = (v: string | null): string =>
  v === null ? DASH : new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0, maximumFractionDigits: 6 }).format(Number(v));

// Rate input typed the Indonesian way ("0,25") is sent as the API's dot decimal ("0.25").
export const normalizeDecimal = (v: string): string => v.trim().replace(',', '.');

const rtf = new Intl.RelativeTimeFormat('id', { numeric: 'auto' });
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [['year', 31_536_000], ['month', 2_592_000], ['day', 86_400], ['hour', 3_600], ['minute', 60]];
// "3 hari yang lalu": the largest unit that fits, rounded.
export function fmtAgo(iso: string, now = Date.now()): string {
  const s = (Date.parse(iso) - now) / 1000;
  const [unit, size] = UNITS.find(([, n]) => Math.abs(s) >= n) ?? ['second', 1];
  return rtf.format(Math.round(s / size), unit);
}
