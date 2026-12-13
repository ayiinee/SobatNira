import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { platformGet, platformSend } from '../api/client';
import type { PlatformSetting } from '../api/types';
import { ActionDialog, type DialogAction } from '../components/ActionDialog';
import { DataTable } from '../components/DataTable';
import { fmtDate } from '../lib/format';
import { routeHref } from '../routes';
import { Button, ErrorState, PageHeader, SkeletonRows } from '../ui';
import './ops.css';

// Ranges mirror platform_set_setting in migration 053; the API stays the authority.
const META: Record<string, { label: string; unit: string; min: number; max: number }> = {
  inactive_factory_days: { label: 'Pabrik dianggap tidak aktif setelah', unit: 'hari', min: 1, max: 90 },
  photos_per_note_alarm: { label: 'Alarm foto per nota', unit: 'foto', min: 1, max: 20 },
  stuck_job_minutes: { label: 'Job dianggap macet setelah', unit: 'menit', min: 1, max: 240 },
  quota_warning_percent: { label: 'Ambang peringatan kuota', unit: '%', min: 50, max: 99 },
};

export function SettingsPage({ token }: { token: string }) {
  const qc = useQueryClient();
  const [action, setAction] = useState<DialogAction | null>(null);
  const q = useQuery({
    queryKey: ['settings', token],
    queryFn: () => platformGet<{ items: PlatformSetting[] }>('/platform/settings', token),
    retry: false,
  });
  const edit = (s: PlatformSetting): DialogAction => {
    const m = META[s.key];
    return {
      title: `Ubah ${m.label.toLowerCase()}`, confirmLabel: 'Simpan', reasonRequired: false, successMessage: 'Pengaturan disimpan.',
      fields: [{ name: 'value', label: `Nilai (${m.min}–${m.max} ${m.unit})`, initial: String(s.value) }],
      run: async (v, reason, key) => {
        const n = Number(v.value.trim());
        await platformSend('PUT', `/platform/settings/${s.key}`, token, { value: n, reason }, { idempotencyKey: key });
        await Promise.all([qc.invalidateQueries({ queryKey: ['settings'] }), qc.invalidateQueries({ queryKey: ['audit'] }),
          qc.invalidateQueries({ queryKey: ['quota'] })]);
      },
    };
  };
  const rows = (q.data?.items ?? []).filter((s) => s.key in META);
  return (
    <div>
      <PageHeader title="Pengaturan" subtitle="Ambang yang dipakai pemantauan dan peringatan."
        actions={<a className="op-link" href={routeHref({ name: 'costs' })}>Tarif biaya ada di Bisnis › Biaya</a>} />
      {q.isPending ? <SkeletonRows rows={4} /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : (
        <DataTable<PlatformSetting>
          rows={rows}
          csvName="pengaturan.csv"
          empty="Belum ada pengaturan."
          emptyIcon={SlidersHorizontal}
          columns={[
            { id: 'label', header: 'Pengaturan', accessorFn: (s) => META[s.key].label },
            { id: 'value', header: 'Nilai', accessorFn: (s) => `${s.value} ${META[s.key].unit}` },
            { id: 'range', header: 'Rentang', accessorFn: (s) => `${META[s.key].min}–${META[s.key].max}` },
            { id: 'updatedAt', header: 'Diubah', accessorFn: (s) => s.updatedAt, cell: (c) => fmtDate(c.row.original.updatedAt) },
            { id: 'updatedBy', header: 'Oleh', accessorFn: (s) => s.updatedBy },
            { id: 'actions', header: 'Aksi', accessorFn: (s) => s.key, enableSorting: false,
              cell: (c) => <Button size="sm" variant="ghost" onClick={() => setAction(edit(c.row.original))}>Ubah</Button> },
          ]}
        />
      )}
      {action && <ActionDialog {...action} onClose={() => setAction(null)} onSubmit={action.run} />}
    </div>
  );
}
