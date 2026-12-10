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
