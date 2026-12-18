import { FactoryRole } from '../auth/auth.types';
import { Pending } from './delivery-plan';
import { Amount, FactoryStatus, Position, ReviewTask, shortDay } from './factory-status';

export type CopyOptions = { role: FactoryRole; factoryName?: string };
const LISTED = 8;
/** An admin note is old after this long. */
export const OLD_NOTE_HOURS = 2;

const decimal = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const clockFormat = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const number = (value: number | string) => decimal.format(Number(value));
export const kg = (value: number | string) => `${number(value)} kg`;
export const clock = (at: string | Date) => clockFormat.format(new Date(at)).replace(':', '.');
export const dayOf = (at: string | Date) => shortDay(new Date(new Date(at).getTime() + 7 * 3_600_000).toISOString().slice(0, 10));
export const hours = (value: number) => value < 1 ? 'kurang dari 1 jam' : `${Math.floor(value)} jam`;
const since = (from: string, now: string) => (new Date(now).getTime() - new Date(from).getTime()) / 3_600_000;

/** Text from notes and people: no WhatsApp formatting, no line breaks, no hidden characters. */
export function safe(value: string, max = 80) {
  const text = value.replace(/[*_~`]/g, '').replace(/\s+/g, ' ').replace(/\p{C}/gu, '').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const factory = (o: CopyOptions) => o.factoryName ? [`🏭 ${safe(o.factoryName)}`] : [];
const pending = (unapproved?: boolean) => unapproved ? ['⏳ Belum disahkan'] : [];
const list = (lines: string[]) => lines.length > LISTED ? [...lines.slice(0, LISTED), `dan ${lines.length - LISTED} lainnya`] : lines;

/** The hour when it is of the same day, otherwise the date as well. */
const when = (at: string, occurredAt: Date) => dayOf(at) === dayOf(occurredAt) ? clock(at) : `${dayOf(at)} ${clock(at)}`;
function arrived({ data, occurredAt }: Pending) {
  const at = data.arrivedAt ?? occurredAt.toISOString();
  return data.estimated ? dayOf(at) : when(at, occurredAt);
}
function firstPan({ data, occurredAt }: Pending) {
  if (data.firstPanAt) return `Wajan pertama turun ${when(data.firstPanAt, occurredAt)}`;
  return data.productionDate ? `Tanggal produksi ${shortDay(data.productionDate)}` : 'Jam masak belum tercatat';
}
const noun = ({ data }: Pending) => data.quotaKind === 'AI_REPORT' ? 'laporan AI' : 'nota';
const until = ({ data }: Pending) => `${dayOf(data.expiresAt!)} ${clock(data.expiresAt!)}`;
const sugar = ({ data }: Pending) => (data.grades ?? []).reduce((sum, grade) => sum + Number(grade.kg), 0);

function body(item: Pending): string[] {
  const { data } = item, code = safe(data.code ?? 'Kode belum ada');
  switch (item.kind) {
    case 'TRUCK_IN': return [`🚛 Tebu masuk, ${arrived(item)}`, code, [kg(data.caneKg ?? 0), data.caneType && safe(data.caneType),
      data.brix != null && `brix ${number(data.brix)}`].filter(Boolean).join(', '), ...pending(data.unapproved)];
    case 'COOKING': return ['🔥 Mulai dimasak', code, firstPan(item), ...pending(data.unapproved)];
    case 'LOT_DONE': return [`✅ Kloter selesai${data.updated ? ', diperbarui' : ''}`, code, ...data.grades?.length
      ? [`Gula ${kg(sugar(item))} dari ${kg(data.caneKg ?? 0)} tebu`, `Grade ${data.grades.map(grade => `${safe(grade.code)} ${kg(grade.kg)}`).join(', ')}`]
      : [`Tebu ${kg(data.caneKg ?? 0)}`, 'Hasil gula belum tercatat']];
    case 'NOTE_OLD': return ['⏰ Nota belum diperiksa', safe(data.note ?? ''), `Sudah menunggu ${hours(data.waitHours ?? OLD_NOTE_HOURS)}`];
    case 'CANE_WAITING': return ['⚠️ Tebu lama menunggu', code, `Sudah ${hours(data.waitHours ?? 0)} belum digiling`, '👉 Dahulukan kloter ini.'];
    case 'NO_REPORT': return [`📋 Belum ada laporan produksi sif ${data.note}`, 'Foto halaman produksi belum masuk, padahal masih ada kloter berjalan.'];
    case 'QUOTA': return [data.threshold! >= 100 ? `🚫 Kuota ${noun(item)} bulan ini habis` : `📊 Kuota ${noun(item)} bulan ini sudah ${data.threshold}%`,
      `Terpakai ${data.used} dari ${data.quota}.`];
    case 'SUPPORT': switch (data.event) {
      case 'REQUESTED': return ['🔐 Tim SobatNira meminta izin membuka data pabrik', `Alasan: ${safe(data.reason ?? '', 200)}`, `Permintaan berlaku sampai ${until(item)}.`];
      case 'OPENED': return ['👀 Tim SobatNira mulai membuka data pabrik', `Izin berlaku sampai ${until(item)}.`];
      default: return [data.revoked ? '🔒 Akses support dicabut' : '🔒 Akses support berakhir',
        data.views ? `Selama izin, tim membuka data ${data.views} kali.` : 'Tim tidak membuka data selama izin.'];
    }
    default: return [];
  }
}

/** One line for a list. */
function line(item: Pending): string {
  const { data } = item, code = safe(data.code ?? 'kode belum ada'), open = data.unapproved ? ', belum disahkan' : '';
  switch (item.kind) {
    case 'TRUCK_IN': return `• ${arrived(item)} Tebu masuk ${code}, ${kg(data.caneKg ?? 0)}${open}`;
    case 'COOKING': return `• Mulai dimasak ${code}, ${firstPan(item).replace(/^./, letter => letter.toLowerCase())}${open}`;
    case 'LOT_DONE': return `• ${clock(item.occurredAt)} Selesai ${code}${data.grades?.length ? `, gula ${kg(sugar(item))}` : ''}${data.updated ? ', diperbarui' : ''}`;
    case 'NOTE_OLD': return `• ${safe(data.note ?? '')} belum diperiksa`;
    case 'CANE_WAITING': return `• ${code} lama menunggu, ${hours(data.waitHours ?? 0)}`;
    case 'NO_REPORT': return `• Belum ada laporan produksi sif ${data.note}`;
    case 'QUOTA': return data.threshold! >= 100 ? `• Kuota ${noun(item)} habis` : `• Kuota ${noun(item)} ${data.threshold}%`;
    case 'SUPPORT': return data.event === 'REQUESTED' ? '• Tim SobatNira meminta izin akses' : data.event === 'OPENED' ? '• Tim SobatNira mulai membuka data'
      : `• Akses support berakhir, dibuka ${data.views ?? 0} kali`;
    default: return '';
  }
}

/** The agent does not answer about quota or access, so these end with where to act instead of an invitation to ask. */
function platformClosing({ data }: Pending) {
  if (data.event === 'REQUESTED') return '👉 Setujui atau tolak di aplikasi: Pengaturan › Akses support.';
  if (data.event === 'OPENED') return '👉 Cabut izin kapan saja di aplikasi: Pengaturan › Akses support.';
  if (data.event === 'ENDED') return 'Riwayat lengkap ada di aplikasi: Pengaturan › Akses support.';
  const change = 'Hubungi tim SobatNira bila perlu mengganti paket.';
  if ((data.threshold ?? 0) < 100) return change;
  return `${data.quotaKind === 'AI_REPORT' ? 'Laporan AI baru bisa dibuat lagi bulan depan.' : 'Nota tetap diterima dan dihitung sebagai kelebihan pemakaian.'} ${change}`;
}

export function newsText(item: Pending, o: CopyOptions) {
  if (item.kind === 'QUOTA' || item.kind === 'SUPPORT') return [...factory(o), ...body(item), '', platformClosing(item)].join('\n');
  const review = item.kind === 'NOTE_OLD' || item.data.unapproved;
  const next = item.kind === 'NO_REPORT' ? '👉 Minta operator mengirim foto halaman terbaru.'
    : o.role === 'admin' && review ? '👉 Periksa notanya di aplikasi.' : 'Balas pesan ini untuk bertanya.';
  return [...factory(o), ...body(item), '', next].join('\n');
}

export function bundleText(items: Pending[], o: CopyOptions & { missed: boolean }) {
  return [...factory(o), o.missed ? '🗞️ Kabar yang terlewat' : `🗞️ ${items.length} kabar baru`, ...list(items.map(line)),
    ...items.every(item => item.kind === 'QUOTA' || item.kind === 'SUPPORT') ? [] : ['', 'Balas pesan ini untuk bertanya.']].join('\n');
}

const amount = ({ kg: weight, lots }: Amount) => `${kg(weight)} (${lots} kloter)`;

function place(item: Position) {
  const open = item.unapproved ? ', belum disahkan' : '';
  const state = item.stage === 'COOKING' ? `dimasak${item.pans ? `, ${item.pans} wajan` : ''}${open}`
    : `${item.stage === 'PENDING' ? 'menunggu pengesahan' : 'menunggu giling'}, ${hours(item.waitHours)}`;
  return `• ${safe(item.code)}  ${state}`;
}

const oldest = (tasks: ReviewTask[], now: string) => Math.max(...tasks.map(task => since(task.since, now)));

function stockLines(status: FactoryStatus): string[] {
  const { unmilled, milled24h, lateApproved, pendingIn, pendingCooking, positions, tasks } = status;
  const lines = ['', 'Stok tebu resmi', `• Belum digiling: ${amount(unmilled)}`, `• Digiling 24 jam terakhir: ${amount(milled24h)}`];
  if (lateApproved.lots) lines.push(`• Baru disahkan: ${amount(lateApproved)}`);
  const waiting = [
    ...pendingIn.notes ? [`• Tebu masuk ${kg(pendingIn.kg)}, belum dihitung di atas`] : [],
    ...pendingCooking.lots ? [`• ${pendingCooking.lots} kloter sudah mulai dimasak, ${kg(pendingCooking.kg)}, masih dihitung belum digiling`] : [],
    ...tasks.length && oldest(tasks, status.at) >= OLD_NOTE_HOURS
      ? [`• ${tasks.length} nota menunggu diperiksa, paling lama ${hours(oldest(tasks, status.at))}`] : []];
  if (waiting.length) lines.push('', 'Menunggu pengesahan', ...waiting);
  if (positions.length) lines.push('', 'Posisi kloter', ...list(positions.map(place)));
  const first = positions.filter(item => item.stage === 'WAITING' || item.stage === 'PENDING')
    .reduce<Position | undefined>((longest, item) => longest && longest.waitHours >= item.waitHours ? longest : item, undefined);
  if (first) lines.push('', `👉 Dahulukan ${safe(first.code)}, paling lama menunggu.`);
  return lines;
}

export function summaryText(status: FactoryStatus, o: CopyOptions & { shift: 'pagi' | 'siang' | 'malam'; held: Pending[]; done?: string[]; noReport?: boolean }) {
  const lines = [`🏭 Rangkuman sif ${o.shift}, ${dayOf(status.at)}`, ...o.factoryName ? [safe(o.factoryName)] : [], ...stockLines(status)];
  // Each role reads here what only the other one got as news.
  const shift = [...o.role === 'admin' && o.done?.length ? [`• Selesai: ${o.done.slice(0, LISTED).map(code => safe(code)).join(', ')}`] : [],
    ...o.role === 'owner' && o.noReport ? ['• Belum ada foto halaman produksi pada sif ini'] : []];
  if (shift.length) lines.push('', 'Selama sif', ...shift);
  if (o.held.length) lines.push('', 'Kabar sejak pesan terakhir', ...list(o.held.map(line)));
  return lines.join('\n');
}

export const photoReminder = (shift: string, end: Date) => `📋 Foto halaman produksi sif ${shift} belum masuk.\n👉 Kirim foto halaman terbaru sebelum pukul ${clock(end)}.`;

export const stockText = (status: FactoryStatus) => [`🌾 Stok tebu, ${dayOf(status.at)} ${clock(status.at)}`, ...stockLines(status)].join('\n');

export function tasksText(status: FactoryStatus) {
  if (!status.tasks.length) return '📝 Tidak ada nota yang menunggu diperiksa.';
  return [`📝 ${status.tasks.length} nota menunggu diperiksa`, ...list(status.tasks.map(task =>
    `• ${safe(task.label)}, ${hours(since(task.since, status.at))}${task.manual ? ', perlu diisi manual' : ''}`))].join('\n');
}
