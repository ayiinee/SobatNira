import { Segmented } from '../ui';

export interface DateRange { from: string; to: string }

// Jakarta calendar day, YYYY-MM-DD (en-CA formats as ISO).
const jakartaDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });

export function presetRange(days: number, now = new Date()): DateRange {
  return { from: jakartaDay(new Date(now.getTime() - (days - 1) * 86_400_000)), to: jakartaDay(now) };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export function initialRange(query: Record<string, string>): DateRange {
  return DAY.test(query.from ?? '') && DAY.test(query.to ?? '') ? { from: query.from, to: query.to } : presetRange(30);
}

const PRESETS = [7, 30, 90];

export function RangePicker({ value, onChange }: { value: DateRange; onChange: (v: DateRange) => void }) {
  const active = PRESETS.find((d) => { const r = presetRange(d); return r.from === value.from && r.to === value.to; });
  return (
    <div role="group" aria-label="Rentang tanggal" className="range-picker">
      <Segmented label="Preset rentang" value={String(active ?? '')} options={PRESETS.map((d) => [String(d), `${d} hari`] as [string, string])}
        onChange={(v) => onChange(presetRange(Number(v)))} />
      <label>Dari <input type="date" value={value.from} max={value.to}
        onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} /></label>
      <label>Sampai <input type="date" value={value.to} min={value.from}
        onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })} /></label>
    </div>
  );
}
