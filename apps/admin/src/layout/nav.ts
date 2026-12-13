import type { LucideIcon } from 'lucide-react';
import { NAV_AREAS, routeHref, type Route } from '../routes';

export type NavItem = { route: Route; label: string; icon: LucideIcon; module: string };

export function visibleNav(modules: string[]): { label: string; items: NavItem[] }[] {
  return NAV_AREAS
    .map((a) => ({ label: a.label, items: a.items.filter((i) => modules.includes(i.module)) }))
    .filter((a) => a.items.length > 0);
}

const label = (name: Route['name']) => NAV_AREAS.flatMap((a) => a.items).find((i) => i.route.name === name)?.label ?? name;

export function breadcrumb(route: Route, names: { tenant?: string; factory?: string }): { label: string; href?: string }[] {
  const root = { label: 'Tenant & pabrik', href: routeHref({ name: 'tenants' }) };
  if (route.name === 'tenant') return [root, ...(names.tenant ? [{ label: names.tenant }] : [])];
  if (route.name === 'support') return [{ label: root.label }, ...(names.factory ? [{ label: names.factory }] : []), { label: 'Akses support' }];
  return [{ label: label(route.name) }];
}
