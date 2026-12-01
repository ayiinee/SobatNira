// Pure owner-insight arithmetic over one period of official lot and batch facts.
// Every figure the owner reads is computed here; the language model only picks a view.

export type GradeFact = { code: string; weightKg: number; pricePerKg: number };
export type BatchFact = { id: string; code: string; lotId: string; wok: number; occurredAt: string; weightKg: number;
  grades: GradeFact[]; chef: string | null; shift: string | null };
export type LotFact = { id: string; code: string; supplierId: string; supplier: string; caneType: string | null;
  brix: number | null; receivedAt: string; milledAt: string | null; caneKg: number; juiceLiters: number | null;
  sugarKg: number | null; valueRupiah: number | null; costRupiah: number | null; marginRupiah: number | null;
  caneCostRupiah: number | null; closed: boolean; batches: BatchFact[] };

export const LOT_DIMENSIONS = ['supplier', 'caneType', 'brix', 'wait', 'weekday'] as const;
export const BATCH_DIMENSIONS = ['wok', 'chef', 'shift'] as const;
export type Dimension = typeof LOT_DIMENSIONS[number] | typeof BATCH_DIMENSIONS[number];
export const DIMENSIONS: Dimension[] = [...LOT_DIMENSIONS, ...BATCH_DIMENSIONS];

export type Kpis = { lots: number; openLots: number; batches: number; caneKg: number; producedCaneKg: number;
  sugarKg: number; rendemen: number | null; valueRupiah: number; costRupiah: number; marginRupiah: number;
  marginPerKgSugar: number | null; pricePerKgSugar: number | null; topGrade: string | null; topGradeShare: number | null;
  waitHours: number | null };
export type Group = { key: string; label: string; lots: number; batches: number; caneKg: number; sugarKg: number;
  rendemen: number | null; marginPerKgCane: number | null; topGradeShare: number | null; avgBatchKg: number | null;
  brix: number | null; waitHours: number | null; evidence: string[] };
export type Target = { metric: TargetMetric; value: number };
export type TargetMetric = 'rendemen' | 'top_grade_share' | 'margin_per_kg_sugar' | 'wait_hours';
export type Action = { type: 'pola'; dimension: Dimension; metric: string } | { type: 'lot'; lotId: string }
  | { type: 'simulasi'; preset: string } | { type: 'nota' } | { type: 'target' };
export type Finding = { id: string; kind: string; tone: 'attention' | 'good' | 'info'; title: string; detail: string;
  impactRupiah: number; evidence: string[]; action: Action };

const TIME_ZONE = 'Asia/Jakarta';
const HOUR = 3_600_000;
const MIN_LOTS = 2;
const MIN_BATCHES = 3;
const WEEKDAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const sum = <T>(items: T[], value: (item: T) => number) => items.reduce((total, item) => total + value(item), 0);
const mean = (values: number[]) => values.length ? sum(values, v => v) / values.length : null;
const produced = (lots: LotFact[]) => lots.filter(lot => lot.sugarKg !== null && lot.caneKg > 0);
const ratio = (part: number, whole: number) => whole > 0 ? part / whole * 100 : null;
const waitOf = (lot: LotFact) => lot.milledAt ? (Date.parse(lot.milledAt) - Date.parse(lot.receivedAt)) / HOUR : null;

export function day(iso: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(new Date(iso));
}

function weekday(iso: string) {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, weekday: 'short' }).format(new Date(iso));
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(name);
}

// Grade prices differ per batch; a code's price is its value-weighted average.
export function gradePrices(lots: LotFact[]) {
  const totals = new Map<string, { weight: number; value: number }>();
  for (const grade of lots.flatMap(lot => lot.batches.flatMap(batch => batch.grades))) {
    const entry = totals.get(grade.code) ?? { weight: 0, value: 0 };
    entry.weight += grade.weightKg;
    entry.value += grade.weightKg * grade.pricePerKg;
    totals.set(grade.code, entry);
  }
  return [...totals].map(([code, { weight, value }]) => ({ code, weightKg: weight, pricePerKg: weight ? value / weight : 0 }))
    .sort((a, b) => b.pricePerKg - a.pricePerKg || a.code.localeCompare(b.code));
}

function topShare(batches: BatchFact[], top: string | null) {
  if (!top) return null;
  const all = sum(batches.flatMap(batch => batch.grades), grade => grade.weightKg);
  return ratio(sum(batches.flatMap(batch => batch.grades).filter(grade => grade.code === top), grade => grade.weightKg), all);
}

export function kpis(lots: LotFact[], top = gradePrices(lots)[0]?.code ?? null): Kpis {
  const done = produced(lots);
  const batches = lots.flatMap(lot => lot.batches);
  const producedCaneKg = sum(done, lot => lot.caneKg);
  const sugarKg = sum(done, lot => lot.sugarKg!);
  const valueRupiah = sum(done, lot => lot.valueRupiah ?? 0);
  const marginRupiah = sum(done, lot => lot.marginRupiah ?? 0);
  return { lots: lots.length, openLots: lots.length - done.length, batches: batches.length,
    caneKg: sum(lots, lot => lot.caneKg), producedCaneKg, sugarKg, rendemen: ratio(sugarKg, producedCaneKg),
    valueRupiah, costRupiah: sum(done, lot => lot.costRupiah ?? 0), marginRupiah,
    marginPerKgSugar: sugarKg ? marginRupiah / sugarKg : null, pricePerKgSugar: sugarKg ? valueRupiah / sugarKg : null,
    topGrade: top, topGradeShare: topShare(batches, top),
    waitHours: mean(lots.flatMap(lot => waitOf(lot) ?? [])) };
}

function band(dimension: Dimension, lot: LotFact, batch?: BatchFact): [string, string] {
  switch (dimension) {
    case 'supplier': return [lot.supplierId, lot.supplier];
    case 'caneType': return lot.caneType ? [lot.caneType, lot.caneType] : ['none', 'Tanpa data'];
    case 'brix': {
      if (lot.brix === null) return ['none', 'Tanpa data'];
      const low = Math.floor(lot.brix);
      return [String(low).padStart(3, '0'), `${low}–${low + 1} °Bx`];
    }
    case 'wait': {
      const hours = waitOf(lot);
      if (hours === null) return ['none', 'Belum digiling'];
      const [key, label] = hours < 6 ? ['0', 'Di bawah 6 jam'] : hours < 12 ? ['1', '6–12 jam']
        : hours < 24 ? ['2', '12–24 jam'] : ['3', '24 jam atau lebih'];
      return [key, label];
    }
    case 'weekday': {
      const index = weekday(lot.receivedAt);
      return [String((index + 6) % 7), WEEKDAYS[index]];
    }
    case 'wok': return [String(batch!.wok).padStart(3, '0'), `Wajan ${batch!.wok}`];
    case 'chef': return batch!.chef ? [batch!.chef.toLowerCase(), batch!.chef] : ['none', 'Tanpa data'];
    case 'shift': return batch!.shift ? [batch!.shift.toLowerCase(), `Sif ${batch!.shift}`] : ['none', 'Tanpa data'];
  }
}

const ORDERED = new Set<Dimension>(['brix', 'wait', 'weekday', 'wok']);

export function breakdown(lots: LotFact[], dimension: Dimension, top = gradePrices(lots)[0]?.code ?? null): Group[] {
  const groups = new Map<string, { label: string; lots: Map<string, LotFact>; batches: BatchFact[] }>();
  const add = (key: string, label: string, lot: LotFact, batch?: BatchFact) => {
    const entry = groups.get(key) ?? { label, lots: new Map<string, LotFact>(), batches: [] as BatchFact[] };
    entry.lots.set(lot.id, lot);
    if (batch) entry.batches.push(batch);
    groups.set(key, entry);
  };
  const batchLevel = (BATCH_DIMENSIONS as readonly string[]).includes(dimension);
  for (const lot of lots) {
    if (batchLevel) for (const batch of lot.batches) add(...band(dimension, lot, batch), lot, batch);
    else {
      const [key, label] = band(dimension, lot);
      add(key, label, lot);
      groups.get(key)!.batches.push(...lot.batches);
    }
  }
  const result = [...groups].map(([key, entry]): Group => {
    const members = [...entry.lots.values()];
    const done = produced(members);
    const cane = sum(done, lot => lot.caneKg);
    const sugar = batchLevel ? sum(entry.batches, batch => batch.weightKg) : sum(done, lot => lot.sugarKg!);
    return { key, label: entry.label, lots: members.length, batches: entry.batches.length,
      caneKg: batchLevel ? 0 : sum(members, lot => lot.caneKg), sugarKg: sugar,
      rendemen: batchLevel ? null : ratio(sugar, cane),
      marginPerKgCane: batchLevel || !cane ? null : sum(done, lot => lot.marginRupiah ?? 0) / cane,
      topGradeShare: topShare(entry.batches, top),
      avgBatchKg: entry.batches.length ? sum(entry.batches, batch => batch.weightKg) / entry.batches.length : null,
      brix: mean(members.flatMap(lot => lot.brix ?? [])), waitHours: mean(members.flatMap(lot => waitOf(lot) ?? [])),
      evidence: members.map(lot => lot.id) };
  });
  return result.sort((a, b) => (a.key === 'none' ? 1 : 0) - (b.key === 'none' ? 1 : 0) ||
    (ORDERED.has(dimension) ? a.key.localeCompare(b.key) : (b.caneKg + b.sugarKg) - (a.caneKg + a.sugarKg)));
}

export function trend(lots: LotFact[]) {
  const days = new Map<string, LotFact[]>();
  for (const lot of lots) days.set(day(lot.receivedAt), [...days.get(day(lot.receivedAt)) ?? [], lot]);
  return [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, members]) => {
    const done = produced(members);
    return { day: date, lots: members.length, caneKg: sum(members, lot => lot.caneKg), sugarKg: sum(done, lot => lot.sugarKg!),
      rendemen: ratio(sum(done, lot => lot.sugarKg!), sum(done, lot => lot.caneKg)),
      marginRupiah: sum(done, lot => lot.marginRupiah ?? 0) };
  });
}

export function flow(lots: LotFact[]) {
  const done = produced(lots);
  const milled = lots.filter(lot => lot.milledAt);
  return { receivedCaneKg: sum(lots, lot => lot.caneKg), milledCaneKg: sum(milled, lot => lot.caneKg),
    juiceLiters: sum(milled, lot => lot.juiceLiters ?? 0), producedCaneKg: sum(done, lot => lot.caneKg),
    sugarKg: sum(done, lot => lot.sugarKg!), valueRupiah: sum(done, lot => lot.valueRupiah ?? 0),
    costRupiah: sum(done, lot => lot.costRupiah ?? 0), marginRupiah: sum(done, lot => lot.marginRupiah ?? 0),
    lots: lots.length, milledLots: milled.length, producedLots: done.length };
}

// Indonesian figures for sentences the owner reads.
export const fmt = (value: number, digits = 0) => new Intl.NumberFormat('id-ID',
  { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
export const rupiah = (value: number) => {
  const size = Math.abs(value);
  const sign = value < 0 ? '−' : '';
  if (size >= 1e9) return `${sign}Rp${fmt(size / 1e9, 1)} miliar`;
  if (size >= 1e6) return `${sign}Rp${fmt(size / 1e6, 1)} juta`;
  return `${sign}Rp${fmt(size)}`;
};
const points = (value: number) => `${fmt(Math.abs(value), 1)} poin`;

// The split of lots on a numeric fact that separates rendemen most, with enough lots on both sides.
function bestSplit(lots: LotFact[], value: (lot: LotFact) => number | null, cuts: number[]) {
  let best: { cut: number; low: LotFact[]; high: LotFact[]; gap: number } | null = null;
  for (const cut of cuts) {
    const known = produced(lots).filter(lot => value(lot) !== null);
    const low = known.filter(lot => value(lot)! < cut), high = known.filter(lot => value(lot)! >= cut);
    if (low.length < MIN_LOTS || high.length < MIN_LOTS) continue;
    const gap = (kpis(high).rendemen ?? 0) - (kpis(low).rendemen ?? 0);
    if (!best || Math.abs(gap) > Math.abs(best.gap)) best = { cut, low, high, gap };
  }
  return best;
}

export function findings(lots: LotFact[], previous: LotFact[], targets: Target[] = []): Finding[] {
  const prices = gradePrices(lots);
  const top = prices[0]?.code ?? null;
  const now = kpis(lots, top), before = kpis(previous, top);
  const price = now.pricePerKgSugar ?? before.pricePerKgSugar ?? 0;
  const topPremium = prices.length > 1 ? prices[0].pricePerKg - prices[1].pricePerKg : 0;
  const worth = (rendemenPoints: number, caneKg: number) => Math.round(Math.abs(rendemenPoints) / 100 * caneKg * price);
  const out: Finding[] = [];
  const suppliers = breakdown(lots, 'supplier', top);

  if (now.rendemen !== null && before.rendemen !== null && Math.abs(now.rendemen - before.rendemen) >= .3) {
    const down = now.rendemen < before.rendemen;
    const driver = suppliers.filter(g => g.lots >= 1 && g.rendemen !== null)
      .map(g => ({ g, pull: (now.rendemen! - g.rendemen!) * (g.caneKg) }))
      .sort((a, b) => down ? b.pull - a.pull : a.pull - b.pull)[0]?.g;
    out.push({ id: 'rendemen_change', kind: 'rendemen_change', tone: down ? 'attention' : 'good',
      title: `Rendemen ${down ? 'turun' : 'naik'} ${points(now.rendemen - before.rendemen)}`,
      detail: `${fmt(now.rendemen, 2)}% dibanding ${fmt(before.rendemen, 2)}% pada periode sebelumnya.` +
        (driver ? ` Pengaruh terbesar dari kloter ${driver.label} (${fmt(driver.rendemen!, 2)}%).` : ''),
      impactRupiah: worth(now.rendemen - before.rendemen, now.producedCaneKg), evidence: driver?.evidence ?? [],
      action: { type: 'pola', dimension: 'supplier', metric: 'rendemen' } });
  }

  if (now.rendemen !== null) {
    for (const group of suppliers.filter(g => g.lots >= MIN_LOTS && g.rendemen !== null && g.rendemen < now.rendemen! - .5)
      .sort((a, b) => worth(now.rendemen! - b.rendemen!, b.caneKg) - worth(now.rendemen! - a.rendemen!, a.caneKg)).slice(0, 2)) {
      out.push({ id: `supplier_gap:${group.key}`, kind: 'supplier_gap', tone: 'attention',
        title: `Tebu ${group.label} menghasilkan gula lebih sedikit`,
        detail: `Rendemen ${fmt(group.rendemen!, 2)}% dari ${group.lots} kloter, rata-rata pabrik ${fmt(now.rendemen, 2)}%.`,
        impactRupiah: worth(now.rendemen - group.rendemen!, group.caneKg), evidence: group.evidence,
        action: { type: 'pola', dimension: 'supplier', metric: 'rendemen' } });
    }
  }

  const brix = bestSplit(lots, lot => lot.brix, [15, 16, 17, 18, 19]);
  if (brix && brix.gap >= .5) {
    out.push({ id: 'brix_threshold', kind: 'brix_threshold', tone: 'attention',
      title: `Tebu di bawah brix ${brix.cut} menurunkan rendemen`,
      detail: `${brix.low.length} kloter di bawah ${brix.cut} °Bx rata-rata ${points(brix.gap)} lebih rendah dari ${brix.high.length} kloter lainnya.`,
      impactRupiah: worth(brix.gap, sum(brix.low, lot => lot.caneKg)), evidence: brix.low.map(lot => lot.id),
      action: { type: 'pola', dimension: 'brix', metric: 'rendemen' } });
  }

  const wait = bestSplit(lots, waitOf, [6, 12, 24]);
  if (wait && -wait.gap >= .5) {
    out.push({ id: 'wait_effect', kind: 'wait_effect', tone: 'attention',
      title: `Tebu yang menunggu ${wait.cut} jam atau lebih kehilangan rendemen`,
      detail: `${wait.high.length} kloter digiling setelah ${wait.cut} jam rata-rata ${points(wait.gap)} lebih rendah dari yang digiling lebih cepat.`,
      impactRupiah: worth(wait.gap, sum(wait.high, lot => lot.caneKg)), evidence: wait.high.map(lot => lot.id),
      action: { type: 'pola', dimension: 'wait', metric: 'rendemen' } });
  }

  const losing = produced(lots).filter(lot => (lot.marginRupiah ?? 0) < 0)
    .sort((a, b) => (a.marginRupiah ?? 0) - (b.marginRupiah ?? 0));
  if (losing.length) {
    const loss = -sum(losing, lot => lot.marginRupiah ?? 0);
    out.push({ id: 'loss_lots', kind: 'loss_lots', tone: 'attention',
      title: losing.length === 1 ? `Kloter ${losing[0].code} merugi` : `${losing.length} kloter merugi`,
      detail: `Total kerugian ${rupiah(loss)}. Terbesar ${losing[0].code} dari ${losing[0].supplier}.`,
      impactRupiah: Math.round(loss), evidence: losing.map(lot => lot.id), action: { type: 'lot', lotId: losing[0].id } });
  }

  if (now.topGradeShare !== null && before.topGradeShare !== null && top &&
      Math.abs(now.topGradeShare - before.topGradeShare) >= 5) {
    const down = now.topGradeShare < before.topGradeShare;
    out.push({ id: 'top_grade_shift', kind: 'top_grade_shift', tone: down ? 'attention' : 'good',
      title: `Porsi grade ${top} ${down ? 'turun' : 'naik'} ${points(now.topGradeShare - before.topGradeShare)}`,
      detail: `${fmt(now.topGradeShare, 1)}% dari gula, sebelumnya ${fmt(before.topGradeShare, 1)}%.`,
      impactRupiah: Math.round(Math.abs(now.topGradeShare - before.topGradeShare) / 100 * now.sugarKg * topPremium),
      evidence: [], action: { type: 'pola', dimension: 'wok', metric: 'topGrade' } });
  }

  for (const dimension of BATCH_DIMENSIONS) {
    const groups = breakdown(lots, dimension, top).filter(g => g.key !== 'none' && g.batches >= MIN_BATCHES &&
      g.topGradeShare !== null);
    if (groups.length < 2) continue;
    const sorted = [...groups].sort((a, b) => a.topGradeShare! - b.topGradeShare!);
    const [worst, best] = [sorted[0], sorted.at(-1)!];
    if (best.topGradeShare! - worst.topGradeShare! < 15) continue;
    out.push({ id: `batch_gap:${dimension}`, kind: 'batch_gap', tone: 'attention',
      title: `${worst.label} menghasilkan grade ${top} paling sedikit`,
      detail: `${fmt(worst.topGradeShare!, 0)}% grade ${top} dari ${worst.batches} batch, ${best.label} ${fmt(best.topGradeShare!, 0)}%.`,
      impactRupiah: Math.round((best.topGradeShare! - worst.topGradeShare!) / 100 * worst.sugarKg * topPremium),
      evidence: worst.evidence, action: { type: 'pola', dimension, metric: 'topGrade' } });
  }

  for (const target of targets) {
    const value = { rendemen: now.rendemen, top_grade_share: now.topGradeShare,
      margin_per_kg_sugar: now.marginPerKgSugar, wait_hours: now.waitHours }[target.metric];
    if (value === null) continue;
    const missed = target.metric === 'wait_hours' ? value > target.value : value < target.value;
    if (!missed) continue;
    const label = TARGET_LABELS[target.metric];
    const impact = target.metric === 'rendemen' ? worth(target.value - value, now.producedCaneKg)
      : target.metric === 'top_grade_share' ? Math.round((target.value - value) / 100 * now.sugarKg * topPremium)
        : target.metric === 'margin_per_kg_sugar' ? Math.round((target.value - value) * now.sugarKg) : 0;
    out.push({ id: `target:${target.metric}`, kind: 'target_missed', tone: 'attention',
      title: `${label} di bawah target`, detail: `Sekarang ${formatTarget(target.metric, value)}, target ${formatTarget(target.metric, target.value)}.`,
      impactRupiah: impact, evidence: [], action: { type: 'target' } });
  }

  const batches = lots.flatMap(lot => lot.batches);
  const chefKnown = batches.filter(batch => batch.chef).length;
  if (batches.length >= MIN_BATCHES && chefKnown / batches.length < .5) {
    out.push({ id: 'coverage_chef', kind: 'coverage', tone: 'info', title: 'Chef dan sif belum lengkap tercatat',
      detail: `Baru ${fmt(chefKnown / batches.length * 100)}% batch berasal dari nota produksi yang mencatat chef.`,
      impactRupiah: 0, evidence: [], action: { type: 'nota' } });
  }
  if (now.openLots) {
    out.push({ id: 'open_lots', kind: 'open_lots', tone: 'info', title: `${now.openLots} kloter masih berjalan`,
      detail: 'Kloter ini belum punya hasil gula yang dihitung, jadi belum ikut rendemen dan margin.',
      impactRupiah: 0, evidence: lots.filter(lot => lot.sugarKg === null).map(lot => lot.id), action: { type: 'nota' } });
  }
  const rank = { attention: 0, good: 1, info: 2 };
  return out.sort((a, b) => b.impactRupiah - a.impactRupiah || rank[a.tone] - rank[b.tone]);
}

export const TARGET_LABELS: Record<TargetMetric, string> = {
  rendemen: 'Rendemen', top_grade_share: 'Porsi grade teratas', margin_per_kg_sugar: 'Margin per kg gula',
  wait_hours: 'Jeda datang ke giling',
};
export function formatTarget(metric: TargetMetric, value: number) {
  return metric === 'rendemen' || metric === 'top_grade_share' ? `${fmt(value, 1)}%`
    : metric === 'margin_per_kg_sugar' ? rupiah(value) : `${fmt(value, 1)} jam`;
}

export function briefing(lots: LotFact[], previous: LotFact[], found: Finding[], periodLabel: string): string[] {
  const top = gradePrices(lots)[0]?.code ?? null;
  const now = kpis(lots, top), before = kpis(previous, top);
  if (!now.lots) return [`Belum ada kloter diterima pada ${periodLabel}.`, 'Nota truk yang dikirim lewat WhatsApp akan muncul di sini setelah disahkan admin.'];
  const lines = [];
  const change = now.rendemen === null || before.rendemen === null ? ''
    : Math.abs(now.rendemen - before.rendemen) < .05 ? ', sama dengan periode sebelumnya'
      : `, ${now.rendemen > before.rendemen ? 'naik' : 'turun'} ${points(now.rendemen - before.rendemen)} dari periode sebelumnya`;
  lines.push(now.sugarKg
    ? `${fmt(now.lots)} kloter, ${fmt(now.producedCaneKg)} kg tebu menjadi ${fmt(now.sugarKg)} kg gula. Rendemen ${fmt(now.rendemen!, 2)}%${change}.`
    : `${fmt(now.lots)} kloter dengan ${fmt(now.caneKg)} kg tebu diterima, belum ada gula yang dihitung.`);
  if (now.sugarKg) lines.push(`Margin ${rupiah(now.marginRupiah)}, atau ${rupiah(now.marginPerKgSugar!)} per kg gula.`);
  const lead = found.find(item => item.impactRupiah > 0);
  if (lead) lines.push(`Paling berpengaruh: ${lead.title.charAt(0).toLowerCase()}${lead.title.slice(1)}, sekitar ${rupiah(lead.impactRupiah)}.`);
  if (now.openLots) lines.push(`${fmt(now.openLots)} kloter masih berjalan dan belum dihitung.`);
  return lines;
}

// Inputs for the client-side what-if simulator.
export function simulationInputs(lots: LotFact[], periodDays: number) {
  const done = produced(lots);
  return { periodDays, caneKg: sum(done, lot => lot.caneKg), sugarKg: sum(done, lot => lot.sugarKg!),
    valueRupiah: sum(done, lot => lot.valueRupiah ?? 0), costRupiah: sum(done, lot => lot.costRupiah ?? 0),
    caneCostRupiah: sum(done, lot => lot.caneCostRupiah ?? 0), grades: gradePrices(lots),
    suppliers: breakdown(lots, 'supplier').filter(g => g.rendemen !== null)
      .map(g => ({ key: g.key, label: g.label, lots: g.lots, caneKg: g.caneKg, rendemen: g.rendemen! })) };
}
