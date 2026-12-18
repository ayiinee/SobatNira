import type { Overview } from '../api/types';
import { fmtPercent } from '../lib/format';
import { routeHref } from '../routes';

// Same sentences as docs/admin-dashboard.md ("Overview BI (Fase 5)"); keep both in sync.
export const DEFINITIONS = {
  mrr: 'MRR adalah jumlah harga bulanan paket dari pabrik berbayar pada bulan itu. Pabrik berbayar punya langganan berjalan yang bukan TRIAL, dan pabrik serta tenantnya aktif.',
  logoChurn: 'Logo churn adalah jumlah tenant berbayar bulan sebelumnya yang tidak berbayar lagi bulan ini, dibagi jumlah tenant berbayar bulan sebelumnya.',
  nrr: 'NRR adalah MRR bulan ini dari tenant yang berbayar bulan sebelumnya, dibagi MRR bulan sebelumnya dari tenant yang sama. Tenant baru tidak dihitung.',
  grossMargin: 'Margin kotor adalah tagihan berstatus ISSUED atau PAID pada bulan itu dikurangi biaya variabel tenant pada bulan yang sama.',
  weeklyActive: 'Pabrik aktif mingguan adalah pabrik dengan nota disahkan dalam 7 hari terakhir dari sekarang, tidak mengikuti bulan yang dipilih.',
} as const;

export const SMALL_SAMPLE_NOTE = 'Angka pendapatan belum bermakna selama tenant masih sedikit.';

export const formatRatio = fmtPercent;

export const overviewLinks = (o: Overview) => ({
  adoption: routeHref({ name: 'adoption' }, { from: o.from, to: o.to }),
  aiQuality: routeHref({ name: 'ai-quality' }, { from: o.from, to: o.to }),
  costs: routeHref({ name: 'costs' }, { month: o.month }),
  quota: routeHref({ name: 'quota' }, { month: o.month }),
  revenue: routeHref({ name: 'revenue' }, { from: o.month, to: o.month }),
});
