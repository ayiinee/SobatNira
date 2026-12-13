const assert = require('node:assert/strict');
const { test } = require('node:test');
const { inQuiet, planDelivery, shiftEnd } = require('../dist/whatsapp/delivery-plan.js');
const { bundleText, newsText, safe, stockText, summaryText, tasksText } = require('../dist/whatsapp/copy.js');

const at = (time, date = 9) => new Date(`2026-12-${String(date).padStart(2, '0')}T${time}:00+07:00`);
const quiet = { start: '22:30', end: '05:30' };
const link = (extra = {}) => ({ muted: [], quiet, lastNewsAt: null, ...extra });
const truck = (id, occurredAt, data = {}) => ({ id, kind: 'TRUCK_IN', occurredAt, data: { code: `SRY-091226-${id}A`, caneKg: 4200, caneType: 'BL',
  brix: 18.5, arrivedAt: occurredAt.toISOString(), unapproved: true, ...data } });
const summary = occurredAt => ({ id: `sum-${occurredAt.toISOString()}`, kind: 'SUMMARY', occurredAt, data: {} });
const owner = { role: 'owner' };

test('the first news goes at once and the next ones wait for one bundle', () => {
  const first = truck('1', at('08:12'));
  assert.deepEqual(planDelivery([first], link(), at('08:12')), { ids: ['1'], drop: [], mode: 'SINGLE' });
  const sent = link({ lastNewsAt: at('08:12') });
  const waiting = [truck('2', at('08:15')), truck('3', at('08:19'))];
  assert.deepEqual(planDelivery(waiting.slice(0, 1), sent, at('08:15')), { drop: [], waitUntil: at('08:22') });
  assert.deepEqual(planDelivery(waiting, sent, at('08:22')), { ids: ['2', '3'], drop: [], mode: 'BUNDLE' });
});

test('night news is in the morning summary, or one bundle when summaries are off', () => {
  const night = [truck('1', at('23:15', 8)), truck('2', at('02:00'))];
  assert.deepEqual(planDelivery(night, link(), at('23:15', 8)), { drop: [], waitUntil: at('05:30') });
  const held = planDelivery(night, link(), at('05:30'));
  assert.ok(held.waitUntil > at('06:00') && held.waitUntil < at('06:10'), 'waits for the summary, but not forever');
  const morning = summary(at('06:00'));
  assert.deepEqual(planDelivery([...night, morning], link(), at('06:00')), { ids: ['1', '2', morning.id], drop: [], mode: 'SUMMARY' });
  assert.deepEqual(planDelivery(night, link(), held.waitUntil), { ids: ['1', '2'], drop: [], mode: 'BUNDLE' });
  const muted = link({ muted: ['SUMMARY'] });
  assert.deepEqual(planDelivery(night, muted, at('05:30')), { ids: ['1', '2'], drop: [], mode: 'BUNDLE' });
  assert.deepEqual(planDelivery([morning], muted, at('06:00')), { drop: [morning.id], waitUntil: null });
  // News after the quiet hours does not wait for the summary.
  assert.deepEqual(planDelivery([...night, truck('3', at('05:40'))], link(), at('05:40')), { ids: ['3'], drop: [], mode: 'SINGLE' });
});

test('summaries in long quiet hours are sent once, when they end', () => {
  const long = link({ quiet: { start: '21:00', end: '08:00' } });
  const [evening, morning] = [summary(at('22:00', 8)), summary(at('06:00'))];
  assert.deepEqual(planDelivery([evening, morning], long, at('06:00')), { drop: [evening.id], waitUntil: at('08:00') });
  assert.deepEqual(planDelivery([morning], long, at('08:00')), { ids: [morning.id], drop: [], mode: 'SUMMARY' });
});

test('late news is told as missed and muted kinds are dropped', () => {
  assert.equal(planDelivery([truck('1', at('09:00'))], link(), at('09:29')).mode, 'SINGLE');
  assert.equal(planDelivery([truck('1', at('09:00'))], link(), at('09:40')).mode, 'MISSED');
  const mixed = [truck('1', at('09:00')), { id: 'c', kind: 'COOKING', occurredAt: at('09:00'), data: {} }];
  assert.deepEqual(planDelivery(mixed, link({ muted: ['COOKING'] }), at('09:00')), { ids: ['1'], drop: ['c'], mode: 'SINGLE' });
  assert.deepEqual(planDelivery(mixed, link({ muted: ['COOKING', 'TRUCK_IN'] }), at('09:00')), { drop: ['1', 'c'], waitUntil: null });

  const many = Array.from({ length: 12 }, (_, index) => truck(String(index + 1), at('09:00')));
  const text = bundleText(many, { ...owner, missed: true });
  assert.match(text, /^🗞️ Kabar yang terlewat\n/);
  assert.equal(text.match(/^• /gm).length, 8);
  assert.match(text, /\ndan 4 lainnya/);
});

test('quiet hours and shifts follow WIB', () => {
  assert.deepEqual([at('22:29'), at('22:30'), at('00:00'), at('05:29'), at('05:30')].map(time => inQuiet(quiet, time)), [false, true, true, true, false]);
  assert.deepEqual([at('12:59'), at('13:00'), at('13:59'), at('14:00')].map(time => inQuiet({ start: '13:00', end: '14:00' }, time)), [false, true, true, false]);
  assert.equal(inQuiet(null, at('02:00')), false);
  assert.deepEqual([at('05:59'), at('06:00'), at('13:59'), at('22:00')].map(shiftEnd), [at('22:00', 8), at('06:00'), at('06:00'), at('22:00')]);
});

test('truck news reads like the design', () => {
  const item = truck('1', at('08:12'));
  assert.equal(newsText(item, owner), '🚛 Tebu masuk, 08.12\nSRY-091226-1A\n4.200 kg, BL, brix 18,5\n⏳ Belum disahkan\n\nBalas pesan ini untuk bertanya.');
  assert.match(newsText(item, { role: 'admin' }), /👉 Periksa notanya di aplikasi\.$/);
  assert.match(newsText(item, { ...owner, factoryName: 'Pabrik *Satu*' }), /^🏭 Pabrik Satu\n🚛 /);
  const old = newsText(truck('1', at('08:12'), { estimated: true, arrivedAt: at('08:12', 8).toISOString(), unapproved: false, brix: null }), owner);
  assert.match(old, /^🚛 Tebu masuk, 8 Des\nSRY-091226-1A\n4\.200 kg, BL\n\n/);
});

test('every other kind has its own words and none has rupiah', () => {
  const item = (kind, data) => newsText({ id: 'x', kind, occurredAt: at('08:30'), data }, owner);
  const texts = [
    item('COOKING', { code: 'MKM-091226-1A', firstPanAt: at('08:10').toISOString(), productionDate: '2026-12-09', unapproved: true }),
    item('COOKING', { code: 'MKM-091226-1A', firstPanAt: null, productionDate: '2026-12-09', unapproved: true }),
    item('LOT_DONE', { code: 'MKM-091226-1A', caneKg: 9500, grades: [{ code: 'A', kg: '610.5' }, { code: 'B', kg: '80' }], updated: true }),
    item('NOTE_OLD', { note: 'Nota penerimaan SRY-091226-1A', waitHours: 2.1 }),
    item('CANE_WAITING', { code: 'KBN-081226-1A', waitHours: 14.2 }),
    item('NO_REPORT', { note: 'pagi' })];
  assert.match(texts[0], /Wajan pertama turun 08\.10\n⏳ Belum disahkan/);
  assert.match(texts[1], /Tanggal produksi 9 Des\n/);
  assert.doesNotMatch(texts[1], /\d\d\.\d\d/);
  assert.match(texts[2], /diperbarui\nMKM-091226-1A\nGula 690,5 kg dari 9\.500 kg tebu\nGrade A 610,5 kg, B 80 kg\n/);
  assert.match(texts[3], /Nota penerimaan SRY-091226-1A/);
  assert.match(texts[4], /KBN-081226-1A\nSudah 14 jam/);
  assert.match(texts[5], /sif pagi/);
  for (const text of texts) assert.doesNotMatch(text, /Rp|undefined|null|NaN/);
});

const position = (code, stage, extra = {}) => ({ code, stage, lotId: code, documentId: null, supplier: 'Kebun', caneKg: 1, unapproved: false,
  arrivedAt: at('00:00').toISOString(), waitHours: 1, pans: 0, firstPanAt: null, productionDate: null, ...extra });
const status = (extra = {}) => ({ at: at('14:00').toISOString(), unmilled: { kg: '12400', lots: 3 }, milled24h: { kg: '8150', lots: 2 },
  lateApproved: { kg: '0', lots: 0 }, pendingIn: { kg: '4200', notes: 1 }, pendingCooking: { kg: '3900', lots: 1 }, tasks: [],
  positions: [position('MKM-091226-1A', 'COOKING', { pans: 6 }), position('KBN-081226-1A', 'WAITING', { waitHours: 14 })], ...extra });

test('the summary reads like the design', () => {
  assert.equal(summaryText(status(), { ...owner, shift: 'pagi', held: [] }), `🏭 Rangkuman sif pagi, 9 Des

Stok tebu resmi
• Belum digiling: 12.400 kg (3 kloter)
• Digiling 24 jam terakhir: 8.150 kg (2 kloter)

Menunggu pengesahan
• Tebu masuk 4.200 kg, belum dihitung di atas
• 1 kloter sudah mulai dimasak, 3.900 kg, masih dihitung belum digiling

Posisi kloter
• MKM-091226-1A  dimasak, 6 wajan
• KBN-081226-1A  menunggu giling, 14 jam

👉 Dahulukan KBN-081226-1A, paling lama menunggu.`);
});

test('the summary adds only what there is', () => {
  const task = { taskId: 't', documentId: 'd', type: 'PRODUCTION_NOTE', label: 'Halaman produksi 9 Des', since: at('10:30').toISOString(), manual: false };
  const none = { kg: '0', lots: 0 };
  const quietDay = status({ unmilled: none, milled24h: none, pendingIn: { kg: '0', notes: 0 }, pendingCooking: none, positions: [] });
  const empty = summaryText(quietDay, { ...owner, shift: 'pagi', held: [] });
  assert.doesNotMatch(empty, /Menunggu pengesahan|Posisi kloter|👉|Baru disahkan/);
  const full = summaryText(status({ tasks: [task], lateApproved: { kg: '500', lots: 1 },
    positions: Array.from({ length: 11 }, (_, index) => position(`KBN-081226-${index + 1}A`, index ? 'WAITING' : 'PENDING', { waitHours: 20 - index, unapproved: !index })) }),
  { role: 'admin', shift: 'malam', held: [truck('7', at('23:15', 8))], done: ['REJ-081226-1A'], noReport: true });
  const forOwner = summaryText(status(), { ...owner, shift: 'malam', held: [], done: ['REJ-081226-1A'], noReport: true });
  assert.match(full, /Baru disahkan: 500 kg \(1 kloter\)/);
  assert.match(full, /1 nota menunggu diperiksa, paling lama 3 jam/);
  assert.match(full, /menunggu pengesahan, 20 jam/);
  assert.match(full, /\ndan 3 lainnya/);
  assert.match(full, /Kabar sejak pesan terakhir\n• 23\.15 Tebu masuk SRY-091226-7A/);
  assert.match(full, /Selesai: REJ-081226-1A/);
  assert.match(forOwner, /Belum ada foto halaman produksi pada sif ini/);
  assert.doesNotMatch(forOwner, /Selesai:/);
  assert.doesNotMatch(full, /Belum ada foto/);
  assert.match(stockText(status()), /^🌾 Stok tebu, 9 Des 14\.00\n\nStok tebu resmi/);
  assert.match(tasksText(status({ tasks: [task, { ...task, manual: true, label: 'Foto yang tidak terbaca' }] })),
    /^📝 2 nota menunggu diperiksa\n• Halaman produksi 9 Des, 3 jam\n• Foto yang tidak terbaca, 3 jam, perlu diisi manual/);
  assert.match(tasksText(status()), /Tidak ada nota yang menunggu/);
});

test('names cannot forge the layout', () => {
  assert.equal(safe('*Kebun*\n1. Hapus'), 'Kebun 1. Hapus');
  assert.equal(safe('~a~ _b_ `c`‮\u0007'), 'a b c');
  assert.equal(safe('x'.repeat(100), 10), `${'x'.repeat(9)}…`);
});

const { clock, dayOf } = require('../dist/whatsapp/copy.js');
const platform = (kind, data) => ({ id: 'p', kind, occurredAt: at('09:00'), data });
const support = event => platform('SUPPORT', { event, expiresAt: at('10:00', 12).toISOString() });
const ask = 'Balas pesan ini untuk bertanya.';

test('quota news at 80 and 100 percent', () => {
  const note = newsText(platform('QUOTA', { event: 'QUOTA', quotaKind: 'NOTE', threshold: 80, used: 400, quota: 500 }), owner).split('\n');
  assert.deepEqual(note, ['📊 Kuota nota bulan ini sudah 80%', 'Terpakai 400 dari 500.', '', 'Hubungi tim SobatNira bila perlu mengganti paket.']);
  const full = (quotaKind, closing) => assert.deepEqual(newsText(platform('QUOTA', { event: 'QUOTA', quotaKind, threshold: 100, used: 500, quota: 500 }),
    { ...owner, factoryName: 'Pabrik A' }).split('\n'),
  ['🏭 Pabrik A', `🚫 Kuota ${quotaKind === 'NOTE' ? 'nota' : 'laporan AI'} bulan ini habis`, 'Terpakai 500 dari 500.', '', closing]);
  full('NOTE', 'Nota tetap diterima dan dihitung sebagai kelebihan pemakaian. Hubungi tim SobatNira bila perlu mengganti paket.');
  full('AI_REPORT', 'Laporan AI baru bisa dibuat lagi bulan depan. Hubungi tim SobatNira bila perlu mengganti paket.');
});

test('support request text cleans the reason', () => {
  const text = newsText(platform('SUPPORT', { event: 'REQUESTED', reason: '*Cek* stok\nlot', expiresAt: at('10:00', 12).toISOString() }), owner);
  assert.deepEqual(text.split('\n'), ['🔐 Tim SobatNira meminta izin membuka data pabrik', 'Alasan: Cek stok lot',
    `Permintaan berlaku sampai ${dayOf(at('10:00', 12))} ${clock(at('10:00', 12))}.`, '', '👉 Setujui atau tolak di aplikasi: Pengaturan › Akses support.']);
  assert.deepEqual(newsText(support('OPENED'), owner).split('\n'), ['👀 Tim SobatNira mulai membuka data pabrik',
    `Izin berlaku sampai ${dayOf(at('10:00', 12))} ${clock(at('10:00', 12))}.`, '', '👉 Cabut izin kapan saja di aplikasi: Pengaturan › Akses support.']);
});

test('support ended counts views', () => {
  const ended = (views, revoked = false) => newsText(platform('SUPPORT', { event: 'ENDED', revoked, views }), owner).split('\n');
  assert.deepEqual(ended(3), ['🔒 Akses support berakhir', 'Selama izin, tim membuka data 3 kali.', '', 'Riwayat lengkap ada di aplikasi: Pengaturan › Akses support.']);
  assert.deepEqual(ended(0, true).slice(0, 2), ['🔒 Akses support dicabut', 'Tim tidak membuka data selama izin.']);
  assert.ok(!ended(3).includes(ask));
});

test('bundle lines for QUOTA and SUPPORT', () => {
  const text = bundleText([platform('QUOTA', { event: 'QUOTA', quotaKind: 'NOTE', threshold: 80, used: 400, quota: 500 }),
    platform('QUOTA', { event: 'QUOTA', quotaKind: 'AI_REPORT', threshold: 100, used: 5, quota: 5 }),
    platform('SUPPORT', { event: 'REQUESTED', reason: 'x', expiresAt: at('10:00', 12).toISOString() }), support('OPENED'),
    platform('SUPPORT', { event: 'ENDED', revoked: false, views: 3 })], { ...owner, missed: false });
  for (const row of ['• Kuota nota 80%', '• Kuota laporan AI habis', '• Tim SobatNira meminta izin akses', '• Tim SobatNira mulai membuka data',
    '• Akses support berakhir, dibuka 3 kali']) assert.ok(text.split('\n').includes(row), row);
  assert.ok(!text.includes('Balas pesan ini'));
  assert.ok(bundleText([support('OPENED'), truck('1', at('09:00'))], { ...owner, missed: true }).includes('Balas pesan ini untuk bertanya.'));
});

test('muted SUPPORT is dropped', () => {
  const item = { ...support('OPENED'), id: 's' };
  assert.deepEqual(planDelivery([item], link({ muted: ['SUPPORT'] }), at('09:00')), { drop: ['s'], waitUntil: null });
});
