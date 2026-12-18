import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { platformGet } from '../api/client';
import type { AiQuality } from '../api/types';
import { DataTable } from '../components/DataTable';
import { initialRange, RangePicker, type DateRange } from '../components/RangePicker';
import { fmtNumber, fmtPercent, share } from '../lib/format';
import { useRouteQuery } from '../routes';
import { Badge, PageHeader, Stat } from '../ui';
import { cols, PageSkeleton, QueryBody, Section } from './analytics';

const TYPES = [
  { value: '', label: 'Semua' },
  { value: 'TRUCK_ARRIVAL_NOTE', label: 'Nota Kedatangan Truk' },
  { value: 'PRODUCTION_NOTE', label: 'Nota Produksi' },
];
const ms = (n: number) => `${fmtNumber(Math.round(n))} ms`;
const decimal = (n: number) => n.toLocaleString('id-ID', { maximumFractionDigits: 2 });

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
      <PageHeader title="Kualitas AI" subtitle="Akurasi ekstraksi nota dan kinerja OCR." actions={(
        <div className="an-controls">
          <label>Tipe nota
            <select value={documentType} onChange={(e) => setDocumentType(e.target.value)}>
              {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </label>
          <RangePicker value={range} onChange={setRange} />
        </div>
      )} />
      <QueryBody q={q} skeleton={<PageSkeleton stats={4} hero />}>{(d) => <Body d={d} />}</QueryBody>
    </div>
  );
}

function Body({ d }: { d: AiQuality }) {
  return (
    <div className="an">
      <div className="an-stats an-stats-hero" style={cols(4)}>
        <Stat tone="hero" label="Tanpa koreksi" value={share(d.approvedWithoutCorrection, d.approved)} format={fmtPercent}
          note={`${fmtNumber(d.approvedWithoutCorrection)} dari ${fmtNumber(d.approved)} nota disahkan`} />
        <Stat label="Dikoreksi admin" value={d.adminCorrected} format={fmtNumber} />
        <Stat label="Dikoreksi operator" value={d.operatorCorrected} format={fmtNumber} />
        <Stat label="Gagal OCR" value={share(d.failedAttempts, d.attempts)} format={fmtPercent}
          note={`${fmtNumber(d.failedAttempts)} dari ${fmtNumber(d.attempts)} percobaan`} />
      </div>
      <Section title="Kinerja OCR">
        <div className="an-stats" style={cols(4)}>
          <Stat label="Latensi p50" value={d.latencyP50Ms} format={ms} />
          <Stat label="Latensi p95" value={d.latencyP95Ms} format={ms} />
          <Stat label="Fallback Gemini" value={d.geminiFallbackShare} format={fmtPercent} />
          <Stat label="Foto per nota" value={d.photosPerApprovedNote} format={decimal}
            note={d.photosAlarm ? <Badge tone="warn">Melebihi ambang</Badge> : undefined} />
        </div>
      </Section>
      {d.photosAlarm && (
        <Section title="Pabrik di atas ambang foto" meta="Rata-rata foto per nota melebihi ambang. Pabrik berikut perlu dicek.">
          <DataTable<AiQuality['factoriesOverPhotoAlarm'][number]>
            rows={d.factoriesOverPhotoAlarm}
            csvName={`foto-per-nota-${d.from}_${d.to}.csv`}
            empty="Tidak ada pabrik di atas ambang."
            columns={[
              { id: 'factory', header: 'Pabrik', accessorFn: (f) => f.factoryName },
              { id: 'ppn', header: 'Foto per nota', accessorFn: (f) => f.photosPerNote },
            ]}
          />
        </Section>
      )}
      <Section title="Field yang paling sering dikoreksi">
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
      </Section>
    </div>
  );
}
