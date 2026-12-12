import { useQuery } from '@tanstack/react-query';
import { useRouteQuery } from '../routes';
import { useState } from 'react';
import { apiErrorMessage, platformGet } from '../api/client';
import type { AiQuality } from '../api/types';
import { DataTable } from '../components/DataTable';
import { initialRange, RangePicker, type DateRange } from '../components/RangePicker';
import { fmtNumber, fmtPercent, share } from '../lib/format';

const TYPES = [
  { value: '', label: 'Semua' },
  { value: 'TRUCK_ARRIVAL_NOTE', label: 'Nota Kedatangan Truk' },
  { value: 'PRODUCTION_NOTE', label: 'Nota Produksi' },
];
const ms = (n: number | null) => (n === null ? '—' : `${fmtNumber(Math.round(n))} ms`);

export function AiQualityPage({ token }: { token: string }) {
  const query = useRouteQuery();
  const [range, setRange] = useState<DateRange>(() => initialRange(query));
  const [documentType, setDocumentType] = useState('');
  const q = useQuery({
    queryKey: ['ai-quality', range, documentType, token],
    queryFn: () => platformGet<AiQuality>('/platform/metrics/ai-quality', token,
      { from: range.from, to: range.to, documentType: documentType || undefined }),
    retry: false,
  });
  return (
    <div>
      <h2>Kualitas AI</h2>
      <RangePicker value={range} onChange={setRange} />
      <label>Tipe nota
        <select value={documentType} onChange={(e) => setDocumentType(e.target.value)}>
          {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
      </label>
      {q.isPending ? <p>Memuat…</p> : q.isError ? <p role="alert">{apiErrorMessage(q.error)}</p> : <Body d={q.data} />}
    </div>
  );
}

function Body({ d }: { d: AiQuality }) {
  const cards: [string, string][] = [
    ['Tanpa koreksi', fmtPercent(share(d.approvedWithoutCorrection, d.approved))],
    ['Dikoreksi admin', fmtNumber(d.adminCorrected)],
    ['Dikoreksi operator', fmtNumber(d.operatorCorrected)],
    ['Gagal OCR', fmtPercent(share(d.failedAttempts, d.attempts))],
    ['Latensi p50', ms(d.latencyP50Ms)],
    ['Latensi p95', ms(d.latencyP95Ms)],
    ['Fallback Gemini', fmtPercent(d.geminiFallbackShare)],
    ['Foto per nota', d.photosPerApprovedNote === null ? '—' : d.photosPerApprovedNote.toLocaleString('id-ID', { maximumFractionDigits: 2 })],
  ];
  return (
    <>
      <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(11rem, 1fr))', gap: '0.75rem' }}>
        {cards.map(([label, value]) => (
          <div key={label} style={{ border: '1px solid #ddd', padding: '0.5rem' }}>
            <dt className="muted">{label}</dt>
            <dd style={{ margin: 0, fontSize: '1.4rem' }}>{value}</dd>
          </div>
        ))}
      </dl>
      {d.photosAlarm && (
        <div role="alert">
          <p>Rata-rata foto per nota melebihi ambang. Pabrik berikut perlu dicek:</p>
          <DataTable<AiQuality['factoriesOverPhotoAlarm'][number]>
            rows={d.factoriesOverPhotoAlarm}
            csvName={`foto-per-nota-${d.from}_${d.to}.csv`}
            empty="Tidak ada pabrik di atas ambang."
            columns={[
              { id: 'factory', header: 'Pabrik', accessorFn: (f) => f.factoryName },
              { id: 'ppn', header: 'Foto per nota', accessorFn: (f) => f.photosPerNote },
            ]}
          />
        </div>
      )}
      <h3>Field yang paling sering dikoreksi</h3>
      <DataTable<AiQuality['topCorrectedFields'][number]>
        rows={d.topCorrectedFields}
        csvName={`field-dikoreksi-${d.from}_${d.to}.csv`}
        empty="Belum ada koreksi pada rentang ini."
        columns={[
          { id: 'type', header: 'Tipe nota', accessorFn: (f) => f.documentType },
          { id: 'path', header: 'Field', accessorFn: (f) => f.path },
          { id: 'admin', header: 'Admin', accessorFn: (f) => f.admin },
          { id: 'operator', header: 'Operator', accessorFn: (f) => f.operator },
        ]}
      />
    </>
  );
}
