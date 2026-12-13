export type Rule = (v: string) => string | null;

export const required = (msg = 'Wajib diisi.'): Rule => (v) => (v.trim() ? null : msg);
export const email: Rule = (v) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? null : 'Email belum lengkap, contoh: nama@perusahaan.co.id';
export const minLength = (n: number): Rule => (v) => (v.length >= n ? null : `Minimal ${n} karakter.`);
export const maxLength = (n: number): Rule => (v) => (v.length <= n ? null : `Maksimal ${n} karakter.`);
export const validate = (v: string, rules: Rule[]): string | null => {
  for (const r of rules) {
    const m = r(v);
    if (m) return m;
  }
  return null;
};
