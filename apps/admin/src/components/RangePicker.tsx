export interface DateRange { from: string; to: string }

// Jakarta calendar day, YYYY-MM-DD (en-CA formats as ISO).
const jakartaDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });

export function presetRange(days: number, now = new Date()): DateRange {
  return { from: jakartaDay(new Date(now.getTime() - (days - 1) * 86_400_000)), to: jakartaDay(now) };
}

export function RangePicker({ value, onChange }: { value: DateRange; onChange: (v: DateRange) => void }) {
  return (
    <div role="group" aria-label="Rentang tanggal">
      {[7, 30, 90].map((d) => (
        <button key={d} onClick={() => onChange(presetRange(d))}>{d} hari</button>
      ))}
      <label>Dari <input type="date" value={value.from} max={value.to}
        onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} /></label>
      <label>Sampai <input type="date" value={value.to} min={value.from}
        onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })} /></label>
    </div>
  );
}
