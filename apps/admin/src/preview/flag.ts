export const PREVIEW: boolean = import.meta.env.DEV && import.meta.env.VITE_ADMIN_PREVIEW === '1';

export function previewScreen(): 'login' | 'enroll' | 'verify' | null {
  const s = new URLSearchParams(location.search).get('screen');
  return s === 'login' || s === 'enroll' || s === 'verify' ? s : null;
}
