// "Tanya" on the insight workspace: a question becomes one metric by one dimension, and the answer is
// built from the insight report. The model may only pick one of these intents.
import { fmt, rupiah } from './insights-metrics';

const METRICS = { RENDEMEN: 'rendemen', MARGIN: 'marginPerKgCane', TOP_GRADE: 'topGradeShare', SUGAR: 'sugarKg', WAIT: 'waitHours' } as const;
const DIMENSIONS = { SUPPLIER: 'supplier', CANE_TYPE: 'caneType', BRIX: 'brix', WAIT: 'wait', WEEKDAY: 'weekday',
  WOK: 'wok', CHEF: 'chef', SHIFT: 'shift', DAY: 'day' } as const;
type Metric = keyof typeof METRICS;
type Dimension = keyof typeof DIMENSIONS;
const LOT_DIMENSIONS: Dimension[] = ['SUPPLIER', 'CANE_TYPE', 'BRIX', 'WAIT', 'WEEKDAY'];
const BATCH_DIMENSIONS: Dimension[] = ['WOK', 'CHEF', 'SHIFT'];
const LOT_METRICS: Metric[] = ['RENDEMEN', 'MARGIN', 'TOP_GRADE', 'SUGAR', 'WAIT'];
const BATCH_METRICS: Metric[] = ['TOP_GRADE', 'SUGAR'];
const DAY_METRICS: Metric[] = ['RENDEMEN', 'MARGIN', 'SUGAR'];

export const INSIGHT_INTENTS = ['BRIEFING', 'TOP_FINDING', 'WHY_CHANGE',
  ...LOT_DIMENSIONS.flatMap(d => LOT_METRICS.filter(m => !(m === 'WAIT' && d === 'WAIT')).map(m => `${m}__${d}`)),
  ...BATCH_DIMENSIONS.flatMap(d => BATCH_METRICS.map(m => `${m}__${d}`)),
  ...DAY_METRICS.map(m => `${m}__DAY`), 'UNKNOWN'];

export const INSIGHT_PRESETS: Record<string, [string, string]> = {
  briefing: ['BRIEFING', 'Ringkas kondisi pabrik'],
  top_finding: ['TOP_FINDING', 'Apa yang paling perlu diperhatikan?'],
  why_change: ['WHY_CHANGE', 'Kenapa rendemen berubah?'],
  best_supplier: ['RENDEMEN__SUPPLIER', 'Pemasok mana yang rendemennya paling tinggi?'],
  brix_effect: ['RENDEMEN__BRIX', 'Apakah brix tebu memengaruhi rendemen?'],
  wait_effect: ['RENDEMEN__WAIT', 'Apakah tebu yang menunggu lama merugikan?'],
  chef_grade: ['TOP_GRADE__CHEF', 'Chef mana yang paling banyak menghasilkan grade teratas?'],
};

export function routeInsight(question: string): string {
  const q = question.toLowerCase();
  const has = (pattern: RegExp) => pattern.test(q);
  if (has(/\b(kenapa|mengapa|penyebab|sebab|apa yang membuat)\b/)) return 'WHY_CHANGE';
  if (has(/\b(paling penting|perlu perhatian|perlu diperhatikan|masalah|temuan|prioritas)\b/)) return 'TOP_FINDING';
  if (has(/\b(ringkas|ringkasan|briefing|kondisi|bagaimana pabrik|gimana pabrik)\b/)) return 'BRIEFING';
  const waitWords = /\b(jeda|tunggu|menunggu|antre|antri|lama digiling|lama giling)\b/;
  let metric: Metric | undefined = has(/\b(rendemen|rendement)\b/) ? 'RENDEMEN'
    : has(/\b(margin|untung|laba|rugi|keuntungan)\b/) ? 'MARGIN'
      : has(/\b(grade|mutu|kualitas)\b/) ? 'TOP_GRADE'
        : has(/\b(gula|produksi|hasil|kg)\b/) ? 'SUGAR' : undefined;
  let dimension: Dimension | undefined = has(/\b(pemasok|petani|supplier|pengirim|kebun)\b/) ? 'SUPPLIER'
    : has(/\b(jenis tebu|varietas|jenis)\b/) ? 'CANE_TYPE'
      : has(/\bbrix\b/) ? 'BRIX'
        : has(/\b(wajan|tungku)\b/) ? 'WOK'
          : has(/\b(chef|koki|pemasak|juru masak)\b/) ? 'CHEF'
            : has(/\b(sif|shift|regu)\b/) ? 'SHIFT'
              : has(/\b(hari apa|senin|selasa|rabu|kamis|jumat|sabtu|minggu ke)\b/) ? 'WEEKDAY'
                : has(/\b(tren|harian|per hari|dari hari ke hari|grafik)\b/) ? 'DAY' : undefined;
  if (has(waitWords)) {
    if (metric) dimension ??= 'WAIT';
    else metric = 'WAIT';
  }
  if (!metric && !dimension) return 'UNKNOWN';
  dimension ??= 'DAY';
  metric ??= BATCH_DIMENSIONS.includes(dimension) ? 'TOP_GRADE' : 'RENDEMEN';
  if (BATCH_DIMENSIONS.includes(dimension) && !BATCH_METRICS.includes(metric)) metric = 'TOP_GRADE';
  if (dimension === 'DAY' && !DAY_METRICS.includes(metric)) metric = 'RENDEMEN';
  if (metric === 'WAIT' && dimension === 'WAIT') dimension = 'SUPPLIER';
  return `${metric}__${dimension}`;
}

type Group = { key: string; label: string; lots: number; batches: number; evidence: string[] } & Record<string, any>;
type Report = { period: { label: string }; kpis: { current: Record<string, any>; previous: Record<string, any> };
  briefing: string[]; findings: Array<{ id: string; title: string; detail: string; impactRupiah: number; tone: string;
    evidence: string[]; action: Record<string, unknown> }>; breakdowns: Record<string, Group[]>;
  trend: Array<{ day: string; rendemen: number | null; marginRupiah: number; sugarKg: number }>;
  coverage: Record<string, number | null> };
export type InsightChart = { kind: 'bars' | 'line'; metric: string; unit: string;
  points: Array<{ label: string; value: number; key: string }>; average?: number | null };
type Action = { type: string; args: Record<string, unknown>; label: string };
export type InsightReply = { lines: string[]; chart?: InsightChart; actions: Action[]; limits: string[]; noData?: boolean };

const UNITS: Record<Metric, string> = { RENDEMEN: '%', MARGIN: 'Rp/kg tebu', TOP_GRADE: '%', SUGAR: 'kg', WAIT: 'jam' };
const NAMES: Record<Metric, string> = { RENDEMEN: 'rendemen', MARGIN: 'margin per kg tebu', TOP_GRADE: 'porsi grade teratas',
  SUGAR: 'gula', WAIT: 'jeda datang ke giling' };
const show = (metric: Metric, value: number) => metric === 'MARGIN' ? rupiah(value)
  : metric === 'SUGAR' ? `${fmt(value)} kg` : metric === 'WAIT' ? `${fmt(value, 1)} jam` : `${fmt(value, metric === 'RENDEMEN' ? 2 : 1)}%`;
const findingAction = (action: Record<string, unknown>): Action => action.type === 'pola'
  ? { type: 'open_pola', args: { dimension: action.dimension, metric: action.metric }, label: 'Lihat polanya' }
  : action.type === 'lot' ? { type: 'open_lot', args: { lotId: action.lotId }, label: 'Telusuri kloter' }
    : action.type === 'target' ? { type: 'open_target', args: {}, label: 'Lihat target' }
      : { type: 'open_nota', args: {}, label: 'Buka Pantau Nota' };

export function answerInsight(intent: string, report: Report): InsightReply {
  const now = report.kpis.current;
  if (!now.lots) return { noData: true, lines: report.briefing, actions: [], limits: [] };
  if (intent === 'BRIEFING') {
    const points = report.trend.filter(t => t.rendemen !== null).map(t => ({ label: t.day.slice(5).split('-').reverse().join('/'),
      value: Number(t.rendemen!.toFixed(2)), key: t.day }));
    return { lines: report.briefing, actions: report.findings.slice(0, 1).map(f => findingAction(f.action)), limits: [],
      ...(points.length > 1 ? { chart: { kind: 'line', metric: 'rendemen', unit: '%', points, average: now.rendemen } } : {}) };
  }
  if (intent === 'TOP_FINDING' || intent === 'WHY_CHANGE') {
    const change = report.findings.find(f => f.id === 'rendemen_change');
    const causes = report.findings.filter(f => f.tone === 'attention' && f.id !== 'rendemen_change' && f.impactRupiah > 0);
    const chosen = intent === 'WHY_CHANGE' ? causes.slice(0, 3) : report.findings.slice(0, 3);
    if (!chosen.length && !change) return { lines: ['Belum ada pola yang cukup kuat pada periode ini. Semua kelompok masih dalam kisaran rata-rata.'], actions: [], limits: [] };
    const lines = [
      ...(intent === 'WHY_CHANGE' ? [change ? `${change.title}. ${change.detail}` : 'Rendemen tidak berubah lebih dari 0,3 poin dari periode sebelumnya.',
        ...(chosen.length ? ['Hal yang paling berpengaruh:'] : [])] : []),
      ...chosen.map(f => `• ${f.title}${f.impactRupiah ? `, sekitar ${rupiah(f.impactRupiah)}` : ''}. ${f.detail}`)];
    return { lines, actions: chosen.slice(0, 2).map(f => findingAction(f.action)),
      limits: intent === 'WHY_CHANGE' ? ['Ini hubungan yang terlihat dalam data, belum tentu satu-satunya penyebab.'] : [] };
  }
  const [metric, dimension] = intent.split('__') as [Metric, Dimension];
  if (dimension === 'DAY') {
    const field = { RENDEMEN: 'rendemen', MARGIN: 'marginRupiah', SUGAR: 'sugarKg' }[metric as 'RENDEMEN' | 'MARGIN' | 'SUGAR'];
    const points = report.trend.filter(t => (t as any)[field] !== null).map(t => ({
      label: t.day.slice(5).split('-').reverse().join('/'), value: Number((t as any)[field]), key: t.day }));
    if (!points.length) return { noData: true, lines: ['Belum ada hasil gula yang dihitung pada periode ini.'], actions: [], limits: [] };
    const best = points.reduce((a, b) => b.value > a.value ? b : a), worst = points.reduce((a, b) => b.value < a.value ? b : a);
    const unit = metric === 'MARGIN' ? 'Rp' : UNITS[metric];
    const fmtDay = (value: number) => metric === 'MARGIN' ? rupiah(value) : show(metric, value);
    return { lines: [`${NAMES[metric].charAt(0).toUpperCase()}${NAMES[metric].slice(1)} per hari pada ${report.period.label}.`,
      `Tertinggi ${best.label} (${fmtDay(best.value)}), terendah ${worst.label} (${fmtDay(worst.value)}).`],
    chart: { kind: 'line', metric: metric === 'MARGIN' ? 'marginRupiah' : METRICS[metric], unit, points }, actions: [], limits: [] };
  }
  const field = METRICS[metric];
  const groups = (report.breakdowns[DIMENSIONS[dimension]] ?? []).filter(g => g[field] !== null && g.key !== 'none');
  if (!groups.length) return { noData: true, lines: [`Belum ada data ${NAMES[metric]} per ${DIMENSIONS[dimension]} pada periode ini.`], actions: [], limits: [] };
  const ordered = [...groups].sort((a, b) => metric === 'WAIT' ? a[field] - b[field] : b[field] - a[field]);
  const [best, worst] = [ordered[0], ordered.at(-1)!];
  const average = metric === 'MARGIN' ? null : { RENDEMEN: now.rendemen, TOP_GRADE: now.topGradeShare, SUGAR: null, WAIT: now.waitHours }[metric];
  const unit = (g: Group) => BATCH_DIMENSIONS.includes(dimension) ? `${g.batches} batch` : `${g.lots} kloter`;
  const lines = [ordered.length === 1 ? `Baru ada satu kelompok: ${best.label}, ${show(metric, best[field])} (${unit(best)}).`
    : `${metric === 'WAIT' ? 'Tercepat' : 'Tertinggi'}: ${best.label}, ${show(metric, best[field])} (${unit(best)}). ` +
      `${metric === 'WAIT' ? 'Terlama' : 'Terendah'}: ${worst.label}, ${show(metric, worst[field])} (${unit(worst)}).`];
  if (average !== null && average !== undefined) lines.push(`Rata-rata pabrik ${show(metric, average)}.`);
  const small = ordered.filter(g => (BATCH_DIMENSIONS.includes(dimension) ? g.batches < 3 : g.lots < 2));
  const limits = [...(small.length ? [`${small.length} kelompok punya data sedikit, jadi bandingkan dengan hati-hati.`] : []),
    ...(['CHEF', 'SHIFT'].includes(dimension) && (report.coverage[DIMENSIONS[dimension]] ?? 100) < 100
      ? [`Hanya ${report.coverage[DIMENSIONS[dimension]]}% batch yang mencatat ${dimension === 'CHEF' ? 'chef' : 'sif'}.`] : [])];
  return { lines, limits, chart: { kind: 'bars', metric: field, unit: UNITS[metric], average,
    points: ordered.slice(0, 12).map(g => ({ label: g.label, value: Number(Number(g[field]).toFixed(2)), key: g.key })) },
  actions: [{ type: 'open_pola', args: { dimension: DIMENSIONS[dimension], metric: field }, label: 'Buka di Pola' }] };
}
