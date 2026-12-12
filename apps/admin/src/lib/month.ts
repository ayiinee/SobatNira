// Jakarta calendar month, YYYY-MM (en-CA formats days as ISO).
export const currentMonth = () =>
  new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }).slice(0, 7);

export const initialMonth = (query: Record<string, string>) =>
  /^\d{4}-\d{2}$/.test(query.month ?? '') ? query.month : currentMonth();

export const shiftMonth = (m: string, delta: number) => {
  const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)) - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
};

// Earliest "from" allowed for a "to": 24-month API limit, never before 2024-01.
export const minFromMonth = (to: string) => {
  const m = shiftMonth(to, -23);
  return m > '2024-01' ? m : '2024-01';
};
