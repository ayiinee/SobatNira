import { useSyncExternalStore } from 'react';

export type Route =
  | { name: 'tenants' }
  | { name: 'tenant'; id: string }
  | { name: 'support'; id: string }
  | { name: 'adoption' }
  | { name: 'ai-quality' }
  | { name: 'usage' }
  | { name: 'costs' }
  | { name: 'plans' }
  | { name: 'quota' }
  | { name: 'invoices' }
  | { name: 'settings' }
  | { name: 'system' }
  | { name: 'audit' };

const SIMPLE = ['tenants', 'adoption', 'ai-quality', 'usage', 'costs', 'plans', 'quota', 'invoices', 'settings', 'system', 'audit'] as const;

export function parseRoute(hash: string): Route {
  const [head, id] = hash.replace(/^#\/?/, '').split('/');
  if (head === 'tenants' && id) return { name: 'tenant', id };
  if (head === 'support' && id) return { name: 'support', id };
  const name = SIMPLE.find((n) => n === head);
  return { name: name ?? 'tenants' } as Route;
}

export function routeHref(route: Route): string {
  if (route.name === 'tenant') return `#/tenants/${route.id}`;
  return route.name === 'support' ? `#/support/${route.id}` : `#/${route.name}`;
}

const subscribe = (cb: () => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => location.hash);
  return parseRoute(hash);
}

export const NAV_AREAS: { label: string; items: { module: string; route: Route; label: string }[] }[] = [
  { label: 'Pelanggan', items: [
    { module: 'tenants', route: { name: 'tenants' }, label: 'Tenant & pabrik' },
    { module: 'adoption', route: { name: 'adoption' }, label: 'Adopsi' },
  ] },
  { label: 'Operasional', items: [
    { module: 'ai-quality', route: { name: 'ai-quality' }, label: 'Kualitas AI' },
    { module: 'usage', route: { name: 'usage' }, label: 'Pemakaian' },
    { module: 'system', route: { name: 'system' }, label: 'Status sistem' },
    { module: 'system', route: { name: 'settings' }, label: 'Pengaturan' },
  ] },
  { label: 'Keamanan', items: [{ module: 'audit', route: { name: 'audit' }, label: 'Log audit' }] },
  { label: 'Bisnis', items: [
    { module: 'costs', route: { name: 'costs' }, label: 'Biaya' },
    { module: 'plans', route: { name: 'plans' }, label: 'Paket' },
    { module: 'plans', route: { name: 'quota' }, label: 'Kuota' },
    { module: 'plans', route: { name: 'invoices' }, label: 'Tagihan' },
  ] },
];
