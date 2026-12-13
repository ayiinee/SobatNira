export const normalizeOtp = (input: string): string => input.replace(/\D/g, '').slice(0, 6);
