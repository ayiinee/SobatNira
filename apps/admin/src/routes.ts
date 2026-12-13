import { Activity, Building2, FileText, Gauge, LayoutDashboard, Package, Receipt, ServerCog, Settings, ShieldCheck, Sparkles, TrendingUp, Wallet, type LucideIcon } from 'lucide-react';
import { useMemo, useSyncExternalStore } from 'react';

export type Route =
  | { name: 'overview' }
  | { name: 'revenue' }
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

const SIMPLE = ['overview', 'revenue', 'tenants', 'adoption', 'ai-quality', 'usage', 'costs', 'plans', 'quota', 'invoices', 'settings', 'system', 'audit'] as const;

export function parseRoute(hash: string): Route {
  const [head, id] = hash.replace(/^#\/?/, '').split('?')[0].split('/');
  if (head === 'tenants' && id) return { name: 'tenant', id };
  if (head === 'support' && id) return { name: 'support', id };
  const name = SIMPLE.find((n) => n === head);
  return { name: name ?? 'overview' } as Route;
}

export function routeQuery(hash: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(hash.split('?')[1] ?? ''));
}

export function routeHref(route: Route, query: Record<string, string> = {}): string {
  const path = route.name === 'tenant' ? `#/tenants/${route.id}` : route.name === 'support' ? `#/support/${route.id}` : `#/${route.name}`;
  const qs = new URLSearchParams(query).toString();
  return qs ? `${path}?${qs}` : path;
}

const subscribe = (cb: () => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => location.hash);
  return parseRoute(hash);
}

export function useRouteQuery(): Record<string, string> {
  const hash = useSyncExternalStore(subscribe, () => location.hash);
  return useMemo(() => routeQuery(hash), [hash]);
}

export const NAV_AREAS: { label: string; items: { module: string; route: Route; label: string; icon: LucideIcon }[] }[] = [
  { label: 'Ringkasan', items: [{ module: 'overview', route: { name: 'overview' }, label: 'Overview', icon: LayoutDashboard }] },
  { label: 'Pelanggan', items: [
    { module: 'tenants', route: { name: 'tenants' }, label: 'Tenant & pabrik', icon: Building2 },
    { module: 'adoption', route: { name: 'adoption' }, label: 'Adopsi', icon: TrendingUp },
  ] },
  { label: 'Operasional', items: [
    { module: 'ai-quality', route: { name: 'ai-quality' }, label: 'Kualitas AI', icon: Sparkles },
    { module: 'usage', route: { name: 'usage' }, label: 'Pemakaian', icon: Activity },
    { module: 'system', route: { name: 'system' }, label: 'Status sistem', icon: ServerCog },
    { module: 'system', route: { name: 'settings' }, label: 'Pengaturan', icon: Settings },
  ] },
  { label: 'Keamanan', items: [{ module: 'audit', route: { name: 'audit' }, label: 'Log audit', icon: ShieldCheck }] },
  { label: 'Bisnis', items: [
    { module: 'overview', route: { name: 'revenue' }, label: 'Pendapatan', icon: Wallet },
    { module: 'costs', route: { name: 'costs' }, label: 'Biaya', icon: Receipt },
    { module: 'plans', route: { name: 'plans' }, label: 'Paket', icon: Package },
    { module: 'plans', route: { name: 'quota' }, label: 'Kuota', icon: Gauge },
    { module: 'plans', route: { name: 'invoices' }, label: 'Tagihan', icon: FileText },
  ] },
];
