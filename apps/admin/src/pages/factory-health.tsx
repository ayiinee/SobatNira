import type { TenantFactory } from '../api/types';
import { Badge } from '../ui';
import { fmtNumber } from '../lib/format';

export interface HealthBadge { tone: 'ok' | 'warn'; label: string }

// Activity follows inactive_factory_days (migration 057); sync = factory role matches review access.
export function factoryHealth(factories: TenantFactory[]): HealthBadge[] {
  if (factories.length === 0) return [];
  const badges: HealthBadge[] = [];
  const running = factories.filter((f) => f.isActive);
  const idle = running.filter((f) => f.inactive).length;
  if (running.length) badges.push(idle ? { tone: 'warn', label: `${fmtNumber(idle)} pabrik tidak aktif` } : { tone: 'ok', label: 'Aktif digunakan' });
  const unsynced = factories.reduce((sum, f) => sum + f.accessMismatches, 0);
  badges.push(unsynced ? { tone: 'warn', label: `${fmtNumber(unsynced)} akses tidak sinkron` } : { tone: 'ok', label: 'Akses sinkron' });
  return badges;
}

export function FactoryHealth({ factories }: { factories: TenantFactory[] }) {
  const badges = factoryHealth(factories);
  if (!badges.length) return <>—</>;
  return <>{badges.map((b) => <Badge key={b.label} tone={b.tone}>{b.label}</Badge>)}</>;
}
