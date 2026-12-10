import { BadRequestException, Injectable } from '@nestjs/common';
import { FactoryAccess } from '../auth/auth.types';
import { asFactoryUser } from '../auth/factory-principal';
import { OwnerAssistant } from '../production/assistant';
import { answerInsight, INSIGHT_INTENTS, InsightChart } from '../production/assistant-insight';
import { Insights } from '../production/insights';
import { breakdown, gradePrices, kpis, LotFact } from '../production/insights-metrics';
import { reportsEnabled } from './attachments';
import { clock, dayOf, hours, kg, number, safe, stockText, tasksText } from './copy';
import { FactoryStatusReader, LotTrace, shortDay } from './factory-status';
import { Ask, Measure, Period, Topic } from './understand';

export type Choice = { label: string; ask: Ask };
export type Attachment = { kind: 'chart'; chart: InsightChart; title: string; period: string } | { kind: 'photo'; documentId: string }
  | { kind: 'report'; reportId: string; format: 'pdf' | 'xlsx' };
export type Reply = { lines: string[]; limits: string[]; choices: Choice[];
  context: { topic: Topic; code?: string; period?: Period; documentId?: string }; attachment?: Attachment };

const DAY = 86_400_000;
const LINES = 6;
const ADMIN_TOPICS = ['STOCK', 'LOT', 'PHOTO', 'TASKS', 'SETTINGS', 'FACTORY', 'HELP', 'UNKNOWN'];
export const mayAsk = (role: string, ask: Ask) => role === 'owner' || ADMIN_TOPICS.includes(ask.topic) || (ask.topic === 'LOT_COMPARE' && ask.metric === 'wait');

const choice = (label: string, topic: Topic, more: Partial<Ask> = {}): Choice => ({ label, ask: { topic, ...more, guessed: false } });
const STOCK = choice('Stok dan posisi kloter', 'STOCK'), TASKS = choice('Nota yang menunggu diperiksa', 'TASKS');
export const starters = (role: string) => role === 'owner' ? [STOCK, choice('Ringkasan kondisi pabrik', 'BRIEFING'), choice('Pemasok dengan rendemen terbaik', 'RENDEMEN__SUPPLIER')]
  : [STOCK, TASKS, choice('Atur kabar WhatsApp', 'SETTINGS')];
const FOLLOW_UPS: Array<[string, Topic]> = [['Kenapa rendemen berubah', 'WHY_CHANGE'], ['Rendemen per pemasok', 'RENDEMEN__SUPPLIER'],
  ['Ringkasan kondisi pabrik', 'BRIEFING']];
const followUps = (topic: Topic, period?: Period) => FOLLOW_UPS.filter(([, next]) => next !== topic).slice(0, 2)
  .map(([label, next]) => choice(label, next, period && { period }));

const MEASURES: Record<string, string> = { RENDEMEN: 'Rendemen', MARGIN: 'Margin', TOP_GRADE: 'Porsi grade teratas', SUGAR: 'Gula', WAIT: 'Jeda giling' };
const GROUPS: Record<string, string> = { SUPPLIER: 'pemasok', CANE_TYPE: 'jenis tebu', BRIX: 'brix', WAIT: 'jeda giling', WEEKDAY: 'hari datang',
  WOK: 'wajan', CHEF: 'chef', SHIFT: 'sif', DAY: 'hari' };
const titleOf = (topic: Topic) => {
  const [measure, group] = (topic.includes('__') ? topic : 'RENDEMEN__DAY').split('__');
  return `${MEASURES[measure]} per ${GROUPS[group]}`;
};

export const last30 = (now: Date): Period => ({ from: new Date(now.getTime() - 30 * DAY).toISOString(), before: now.toISOString() });
export function periodName(period: Period | undefined) {
  if (!period) return '30 hari terakhir';
  const [from, to] = [dayOf(period.from), dayOf(new Date(Date.parse(period.before) - 1))];
  return from === to ? from : `${from} – ${to}`;
}
const moment = (at: string) => `${dayOf(at)} ${clock(at)}`;
/** One group or day is already said in the text. */
const chartOf = (chart: InsightChart | undefined, title: string, period: string): Pick<Reply, 'attachment'> =>
  chart && chart.points.length > 1 ? { attachment: { kind: 'chart', chart, title, period } } : {};

@Injectable()
export class Answers {
  constructor(private readonly status: FactoryStatusReader, private readonly insights: Insights, private readonly assistant: OwnerAssistant) {}

  /** The role is checked here for every question, also for a choice from an older message. */
  async reply(access: FactoryAccess, ask: Ask, now: Date): Promise<Reply> {
    const context = { topic: ask.topic, ...ask.code && { code: ask.code }, ...ask.period && { period: ask.period },
      ...ask.documentId && { documentId: ask.documentId } };
    if (!mayAsk(access.role, ask)) return { lines: ['Pertanyaan ini hanya untuk owner.'], limits: [], choices: starters(access.role), context };
    try {
      const answer = await asFactoryUser(access.userId, access.factoryId, () => this.answer(access, ask, now));
      return { limits: [], choices: [], ...answer, context: { ...context, ...answer.context } };
    } catch (error) {
      if (!(error instanceof BadRequestException)) throw error;
      return { lines: [safe(error.message, 200)], limits: [], choices: [], context };
    }
  }

  private async answer(access: FactoryAccess, ask: Ask, now: Date): Promise<Pick<Reply, 'lines'> & Partial<Reply>> {
    const { topic } = ask;
    if (topic === 'STOCK' || topic === 'TASKS') {
      const status = await this.status.read(access, now);
      if (topic === 'TASKS') {
        const [oldest] = status.tasks;
        return { lines: tasksText(status).split('\n'), choices: [...oldest ? [choice('Foto nota paling lama', 'PHOTO', { documentId: oldest.documentId })] : [], STOCK] };
      }
      const first = status.positions[0];
      return { lines: stockText(status).split('\n'), choices: [...first ? [choice(`Lacak ${safe(first.code)}`, 'LOT', { code: first.code })] : [],
        ...status.tasks.length ? [TASKS] : []] };
    }
    if (topic === 'PHOTO' && ask.documentId) return { lines: ['Ini foto notanya.'], attachment: { kind: 'photo', documentId: ask.documentId },
      choices: ask.code ? [choice(`Lacak ${safe(ask.code)}`, 'LOT', { code: ask.code })] : [] };
    if (['LOT', 'PHOTO', 'LOT_COMPARE'].includes(topic)) return this.kloter(access, ask, now);
    if (topic === 'SETTINGS') return { lines: ['Atur jenis kabar dan jam tenang di aplikasi, menu Pengaturan > WhatsApp saya.', 'Balas PUTUS untuk berhenti menerima pesan.'] };
    if (topic === 'HELP') return { lines: ['Tanyakan keadaan pabrik dengan bahasa biasa, atau balas sebuah kabar untuk bertanya tentang kloter itu.', 'Contoh:'],
      choices: starters(access.role) };

    const period = ask.period ?? last30(now), name = periodName(ask.period), range = { from: period.from, before: period.before };
    if (topic === 'PRODUCTION' || topic === 'COMPARE') {
      const { answer, limitations } = await this.assistant.ask(access, { page: 'analysis', ...topic === 'COMPARE' ? { preset: 'what_changed' } : { question: 'ringkasan produksi' },
        context: { period: range, ...ask.compare && { compare: ask.compare } } });
      const chart = topic === 'PRODUCTION' ? answerInsight('SUGAR__DAY', await this.insights.report(access, range) as never).chart : undefined;
      return { lines: answer.split('\n').slice(0, LINES).map(line => safe(line, 400)), limits: limitations, ...chartOf(chart, 'Gula per hari', name),
        choices: [...topic === 'PRODUCTION' ? [choice('Bandingkan dengan periode sebelumnya', 'COMPARE', ask.period && { period }),
          ...reportsEnabled() ? [choice('Kirim laporan PDF', 'REPORT', { format: 'pdf', ...ask.period && { period } })] : []] : [], ...followUps(topic, ask.period)].slice(0, 3) };
    }
    if (topic !== 'UNKNOWN' && INSIGHT_INTENTS.includes(topic)) {
      const reply = answerInsight(topic, await this.insights.report(access, range) as never);
      return { lines: [...reply.lines.slice(0, LINES - 1).map(line => safe(line, 400)), `Periode: ${name}.`], limits: reply.limits.map(line => safe(line, 200)),
        choices: followUps(topic, ask.period), ...chartOf(reply.chart, titleOf(topic), name) };
    }
    return { lines: ['Pertanyaan ini belum bisa saya jawab. Yang bisa ditanyakan:'], choices: starters(access.role) };
  }

  private async kloter(access: FactoryAccess, ask: Ask, now: Date): Promise<Pick<Reply, 'lines'> & Partial<Reply>> {
    if (!ask.code) return { lines: ['Kloter yang mana? Tulis kodenya, atau balas kabar kloter itu.'], choices: [STOCK] };
    const lot = await this.status.lot(access, ask.code, now);
    if (!lot) return { lines: [`Kloter ${safe(ask.code)} tidak ditemukan di pabrik ini.`], choices: [STOCK] };
    const { code } = lot, name = safe(code), context = { topic: ask.topic, code, ...lot.documentId && { documentId: lot.documentId } };
    const forward = access.role === 'owner' ? [choice('Teruskan ke admin', 'FORWARD', { code })] : [];
    const page = lot.pageId ? [choice('Foto halaman produksi', 'PHOTO', { code, documentId: lot.pageId })] : [];
    if (ask.topic === 'PHOTO') {
      return { context, choices: [...page, choice(`Lacak ${name}`, 'LOT', { code })], ...lot.documentId
        ? { lines: [`Foto nota penerimaan ${name}.`], attachment: { kind: 'photo', documentId: lot.documentId } } : { lines: [`Foto nota penerimaan ${name} belum ada.`] } };
    }
    if (ask.topic === 'LOT') {
      return { context, lines: traceLines(lot), choices: [...lot.documentId ? [choice('Foto nota penerimaan', 'PHOTO', { code })] : page,
        choice('Bandingkan jeda gilingnya', 'LOT_COMPARE', { code, metric: 'wait' }), ...forward] };
    }
    return { context, ...await this.compare(access, ask, lot, now), choices: [choice('Kloter lain yang menunggu', 'STOCK'), ...forward] };
  }

  /** One kloter against the factory, from the same facts as the insight page. */
  private async compare(access: FactoryAccess, ask: Ask, lot: LotTrace, now: Date): Promise<Pick<Reply, 'lines' | 'attachment'>> {
    const metric: Measure = ask.metric ?? 'wait', { from, before } = ask.period ?? last30(now), name = periodName(ask.period), code = safe(lot.code);
    const all = await this.insights.facts(access, from, before, false), top = gradePrices(all)[0]?.code ?? null;
    const [field, title, intent] = { wait: ['waitHours', 'Jeda giling', 'WAIT__SUPPLIER'], rendemen: ['rendemen', 'Rendemen', 'RENDEMEN__SUPPLIER'],
      top_grade: ['topGradeShare', 'Porsi grade teratas', 'TOP_GRADE__SUPPLIER'] }[metric] as ['waitHours' | 'rendemen' | 'topGradeShare', string, string];
    const average = kpis(all, top)[field], show = (value: number) => metric === 'wait' ? `${oneDecimal(value)} jam` : `${number(value)}%`;
    const points = breakdown(all, 'supplier', top).flatMap(group => group[field] === null ? []
      : [{ label: group.label, key: group.key, value: Number(group[field]!.toFixed(2)) }]).sort((a, b) => b.value - a.value).slice(0, 12);
    let first: string;
    if (metric === 'wait') {
      const waited = lot.milledAt ? Math.max(0, (Date.parse(lot.milledAt) - Date.parse(lot.arrivedAt)) / 3_600_000) : lot.waitHours;
      first = lot.milledAt ? `${code} menunggu ${show(waited)} sebelum digiling.` : lot.stage === 'COOKING' ? `${code} menunggu ${show(waited)} sebelum dimasak.`
        : `${code} sudah menunggu ${hours(waited)}.`;
    } else {
      const own = lot.lotId ? (await this.around(access, lot)).filter(item => item.id === lot.lotId) : [];
      const value = kpis(own, top)[field];
      first = value === null ? `${title} ${code} belum bisa dihitung.` : `${title} ${code} ${show(value)}.`;
    }
    return { lines: [first, average === null ? `Belum ada pembanding pada ${name}.` : `Rata-rata pabrik ${show(average)} (${name}).`],
      ...chartOf({ kind: 'bars', metric: field, unit: metric === 'wait' ? 'jam' : '%', average, points }, titleOf(intent), name) };
  }

  /** The kloter may have arrived before the compared period. */
  private around(access: FactoryAccess, { arrivedAt }: LotTrace): Promise<LotFact[]> {
    return this.insights.facts(access, arrivedAt, new Date(Date.parse(arrivedAt) + 1000).toISOString(), false);
  }
}

const oneDecimal = (value: number) => number(Math.round(value * 10) / 10);

function traceLines(lot: LotTrace) {
  const or = (at: string | null) => at ? moment(at) : 'belum tercatat';
  const pan = lot.firstPanAt ? moment(lot.firstPanAt) : lot.productionDate ? `${shortDay(lot.productionDate)}, jam belum tercatat` : 'belum tercatat';
  return [`${safe(lot.code)}, ${safe(lot.supplier) || 'pemasok belum tercatat'}, ${kg(lot.caneKg)}`,
    `Masuk ${moment(lot.arrivedAt)}, ${lot.approvedAt ? `disahkan ${moment(lot.approvedAt)}` : 'pengesahan belum tercatat'}`,
    `Wajan pertama turun: ${pan}`, `Digiling: ${or(lot.milledAt)}`,
    lot.batches ? `${lot.batches} batch, gula ${kg(lot.sugarKg ?? 0)}${lot.grades.length ? ` (${lot.grades.map(grade => `${safe(grade.code)} ${kg(grade.kg)}`).join(', ')})` : ''}`
      : 'Batch dan gula: belum tercatat', `Selesai: ${or(lot.closedAt)}`];
}

export const replyText = ({ lines, limits, choices }: Pick<Reply, 'lines' | 'limits' | 'choices'>) => [lines, limits, choices.map(({ label }, index) => `${index + 1}. ${label}`)]
  .filter(part => part.length).map(part => part.join('\n')).join('\n\n');
