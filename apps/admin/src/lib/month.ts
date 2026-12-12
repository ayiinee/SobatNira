// Jakarta calendar month, YYYY-MM (en-CA formats days as ISO).
export const currentMonth = () =>
  new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }).slice(0, 7);

export const initialMonth = (query: Record<string, string>) =>
  /^\d{4}-\d{2}$/.test(query.month ?? '') ? query.month : currentMonth();
