import { describe, expect, it } from 'vitest';
import { factoryHealth } from './factory-health';

const f = (inactive: boolean, accessMismatches: number, isActive = true) =>
  ({ id: 'x', name: 'x', isActive, lastApprovedAt: null, inactive, accessMismatches });

describe('factoryHealth', () => {
  it('reports an active factory with synced access as healthy', () => {
    expect(factoryHealth([f(false, 0)])).toEqual([
      { tone: 'ok', label: 'Aktif digunakan' }, { tone: 'ok', label: 'Akses sinkron' }]);
  });
  it('counts inactive factories and unsynced members across factories', () => {
    expect(factoryHealth([f(true, 1), f(true, 1), f(false, 0)])).toEqual([
      { tone: 'warn', label: '2 pabrik tidak aktif' }, { tone: 'warn', label: '2 akses tidak sinkron' }]);
  });
  it('leaves suspended factories out of the activity badge', () => {
    expect(factoryHealth([f(false, 0, false)])).toEqual([{ tone: 'ok', label: 'Akses sinkron' }]);
  });
  it('returns nothing without factories', () => {
    expect(factoryHealth([])).toEqual([]);
  });
});
