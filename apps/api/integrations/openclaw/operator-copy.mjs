// WhatsApp copy for operators. Bold is *x*, italic _x_, quotes start with "> ". Values read from photos are
// cleaned so they cannot add formatting of their own.
const labels = {
  arrival_date: 'Tanggal', arrival_time: 'Jam masuk', kloter_code: 'Kode kloter', supplier_name: 'Pemasok',
  vehicle_number: 'No. kendaraan', brix: 'Brix', net_weight_kg: 'Berat bersih', cane_type: 'Jenis tebu',
  receiving_operator: 'Operator', production_date: 'Tanggal produksi', shift: 'Sif', chef: 'Chef',
  cane_label: 'Kode kloter', pan_number: 'Wajan', isi_kg: 'Isi', gamping: 'Gamping', jam_turun: 'Jam turun',
  grade: 'Grade', hasil_kg: 'Berat hasil', tambah_kg: 'Tambah', isi_previous_kg: 'Sisa isi', receipt_date: 'Tanggal nota tempel',
};
const truckOrder = ['arrival_date', 'kloter_code', 'supplier_name', 'vehicle_number', 'net_weight_kg', 'cane_type',
  'brix', 'receiving_operator'];
const number = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 5 });
const dateText = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const shortDay = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const arrival = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  timeZone: 'Asia/Jakarta' });
const LOW_CONFIDENCE = 0.9;
export const terminal = new Set(['EXTRACTED', 'NEEDS_CLARIFICATION', 'MANUAL_REVIEW_REQUIRED', 'FAILED_FINAL']);

export const operatorHelp = [
  '👋 Halo! Saya *SobatNira*, pencatat nota pabrik.',
  '',
  'Kirim *1 foto nota* (nota truk atau nota produksi). Saya bacakan isinya, lalu Anda cukup mencocokkan.',
  'Ketik *STATUS* untuk melihat nota Anda, atau *BANTUAN* untuk panduan.',
].join('\n');

export const operatorInstructions = [
  '📘 *Cara kirim nota*',
  '',
  '1️⃣ *Foto nota* — satu nota per foto, tegak, terang, semua tepi terlihat.',
  '2️⃣ *Tunggu ringkasan* — 1 sampai 3 menit.',
  '3️⃣ *Cocokkan* ringkasan dengan nota kertas.',
  '4️⃣ Ketik *KIRIM* — nota diteruskan ke admin untuk disahkan.',
  '',
  '✏️ *Perintah lain*',
  '• *UBAH 2 HASIL 26* — ganti nilai di baris 2',
  '• *UBAH TANGGAL 17-11-2026* — ganti data di bagian atas nota',
  '• *STATUS* — lihat nota yang belum selesai',
  '• *BARU* — tandai foto terakhir sebagai nota baru',
  '',
  '💡 _Halaman produksi diisi bertahap? Foto lagi kapan saja, tidak perlu membalas pesan lama. Saya hanya mencatat yang baru._',
].join('\n');

const clean = value => String(value).replace(/[\u0000-\u001f*_`~>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
export const reference = id => typeof id === 'string' ? `#${id.slice(0, 8).toUpperCase()}` : '';
const day = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
  ? dateText.format(Date.parse(value)) : null;

function shown(key, value) {
  if (typeof value === 'number') return number.format(value);
  return (key.endsWith('_date') && day(value)) || clean(value);
}

// The colour of a field in the summary and in the marked photo; null when there is nothing written to judge.
// Keep in step with toneOf in apps/api/src/documents/notice-preview.ts.
export function fieldTone(field) {
  if (!field || ['NOT_PRESENT', 'BLANK', 'NOT_YET_FILLED'].includes(field.status)) return null;
  if (field.status !== 'READ' || field.normalized_value == null) return 'unread';
  return ['PADDLE_OCR', 'GEMINI_REREAD'].includes(field.source) && typeof field.confidence === 'number' &&
    field.confidence < LOW_CONFIDENCE ? 'unsure' : 'ok';
}
const UNREAD = '🔴';
const UNSURE = '🟡';
const RULE = '━━━━━━━━━━';

// One cell: "" when the note has no such field, "–" when the cell is still empty, 🔴 when it cannot be read, 🟡 after a doubtful value.
function cell(key, field) {
  if (!field || field.status === 'NOT_PRESENT') return '';
  const tone = fieldTone(field);
  if (!tone) return '–';
  if (tone === 'unread') return UNREAD;
  const unit = field.unit === 'kg' && (typeof field.normalized_value === 'number' ||
    !/\bkg\s*$/i.test(field.normalized_value)) ? ' kg' : '';
  return shown(key, field.normalized_value) + unit + (tone === 'unsure' ? ` ${UNSURE}` : '');
}

const readValue = field => field?.status === 'READ' ? field.normalized_value : null;
const rowsOf = note => (note?.cane_blocks ?? []).flatMap((block, b) =>
  (block.batches ?? []).map((row, r) => ({ block, row, b, r })));

// Global row numbers (1..n) are what operators type in UBAH.
function rowNumber(note, b, r) {
  return rowsOf(note).findIndex(item => item.b === b && item.r === r) + 1;
}

const sectionNumber = (note, index) => note?.cane_blocks?.[index]?.slot ?? Number(index) + 1;

function place(note, path) {
  const parts = path.split('.');
  const name = labels[parts.at(-1)] ?? 'Kolom nota';
  if (parts[0] !== 'cane_blocks') return name;
  const block = note?.cane_blocks?.[Number(parts[1])];
  if (parts[2] !== 'batches' || !block) {
    return `${name} ${block?.sticker ? `bagian ${sectionNumber(note, parts[1])}` : `blok ${Number(parts[1]) + 1}`}`;
  }
  const pan = readValue(block.batches?.[Number(parts[3])]?.pan_number);
  return `Baris ${rowNumber(note, Number(parts[1]), Number(parts[3]))}${pan != null ? ` · Wajan ${clean(pan)}` : ''} — ${name}`;
}

const kinds = { number: /(?:^|\.)(?:net_weight_kg|isi_kg|hasil_kg|brix)$/, date: /_date$/, time: /(?:jam_turun|arrival_time)$/ };
export const answerKind = path => Object.entries(kinds).find(([, pattern]) => pattern.test(path))?.[0] ?? 'text';

export function answerExample(path) {
  const key = path.split('.').at(-1);
  if (key?.endsWith('_date')) return '17-11-2026';
  if (key === 'jam_turun' || key === 'arrival_time') return '09:15';
  if (key === 'supplier_name') return 'Kebun Makmur';
  if (key === 'cane_type') return 'BL';
  if (key === 'cane_label') return 'MKM-260926-1A';
  if (key === 'kloter_code') return 'K-247';
  if (key === 'vehicle_number') return 'AG 1234 XY';
  if (key === 'grade') return 'AP';
  if (key === 'pan_number') return '2';
  if (key === 'net_weight_kg') return '9500';
  if (['isi_kg', 'hasil_kg', 'brix'].includes(key)) return '25';
  return 'isi sesuai nota';
}

const why = {
  FUTURE_DATE: 'Tanggal ini belum terjadi. Periksa tanggal di nota.',
  REQUIRED_FIELD: 'Bagian ini belum terbaca atau belum diisi.',
  ILLEGIBLE_FIELD: 'Tulisan di foto kurang jelas.',
  AMBIGUOUS_FIELD: 'Tulisan bisa terbaca lebih dari satu cara.',
  OCR_VISION_DISAGREE: 'Dua pembacaan memberi hasil berbeda.',
  DUPLICATE_CANE_LABEL: 'Kode kloter ini sama dengan blok lain di nota yang sama.',
  OUTPUT_ROW_VERIFICATION_REQUIRED: 'Pastikan GRADE dan HASIL di baris ini sesuai foto.',
};

const kg = value => typeof value === 'number' ? `${number.format(value)} kg` : null;
const receiptText = ({ code, supplier, receipt_date: date, net_weight_kg: weight }) =>
  [code, supplier, day(date) && shortDay.format(Date.parse(date)), kg(weight)].filter(Boolean).map(clean).join(' · ');

// Which receipt a pasted sticker belongs to.
function stickerQuestion(note, revision, total) {
  const { field_path: path, issue_code: code } = revision.pending_question;
  const receipts = revision.issues?.find(issue => issue.code === code && issue.field_path === path)?.receipts ?? [];
  const section = sectionNumber(note, path.split('.')[1]);
  const sticker = note?.cane_blocks?.[path.split('.')[1]]?.sticker;
  const pasted = sticker ? ['supplier_name', 'receipt_date'].map(key => key === 'receipt_date' && day(readValue(sticker[key]))
    ? shortDay.format(Date.parse(readValue(sticker[key]))) : readValue(sticker[key])).filter(Boolean).map(clean).join(' · ') : '';
  if (code === 'STICKER_DOUBTFUL' && receipts.length) {
    return ['', `🤔 *Nota tempel bagian ${section} milik tebu yang mana?*${total}`,
      ...receipts.map((item, index) => `${index + 1}. ${receiptText(item)}`),
      '👉 Ketik nomornya, misalnya *1*', 'Tidak ada di daftar? Kirim foto nota penerimaannya dan ketik *KIRIM*.'];
  }
  if (code === 'RECEIPT_NOT_CONFIRMED') {
    return ['', `🕓 *Nota penerimaan bagian ${section} belum di-KIRIM*${total}`, ...receipts.map(receiptText),
      '👉 Balas ringkasan nota penerimaan itu dengan *KIRIM*, lalu foto lagi halaman ini.'];
  }
  if (code === 'STICKER_RECEIPT_NOT_FOUND') {
    return ['', `📭 *Nota penerimaan bagian ${section} belum ada*${total}`,
      // The kloter ID is made from the receipt, so the operator sends the receipt instead of typing a code.
      `👉 Kirim foto nota penerimaan ${pasted} dan ketik *KIRIM*, lalu foto lagi halaman ini.`];
  }
  return null;
}

function questionLines(note, revision) {
  const { field_path: path, issue_code: code, candidates } = revision.pending_question;
  const total = revision.question_count > 1 ? ` (1/${revision.question_count})` : '';
  const sticker = stickerQuestion(note, revision, total);
  if (sticker) return ['', RULE, ...sticker.slice(1)];
  const count = revision.question_count > 1 ? ` 1 dari ${revision.question_count}` : '';
  const lines = ['', RULE, `❓ *Pertanyaan${count}: ${place(note, path)}*`, why[code] ?? why.REQUIRED_FIELD];
  if (candidates?.length) {
    lines.push(`Terbaca ${candidates.map(value => `"${shown(path.split('.').at(-1), value)}"`).join(' atau ')}.`);
  }
  lines.push(answerKind(path) === 'text'
    ? `Balas dengan *JAWAB* lalu isinya, contoh: *JAWAB ${answerExample(path)}*`
    : `Balas dengan nilainya, contoh: *${answerExample(path)}*`);
  return lines;
}

function linkLines(link) {
  const code = `*${clean(link.code)}*`;
  const { lot, truck } = link;
  const arrived = lot ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date(lot.received_at)) : truck?.arrival_date;
  const weight = lot?.net_weight_kg ? Number(lot.net_weight_kg) : truck?.net_weight_kg;
  const detail = [lot?.supplier ?? truck?.supplier, day(arrived), weight ? `${number.format(weight)} kg` : null]
    .filter(Boolean).map(clean).join(' · ');
  if (link.block === null) {
    return [link.status === 'DUPLICATE' ? `⚠️ Kode ${code} sudah dipakai nota truk lain${detail ? ` (${detail})` : ''}. Pastikan kodenya benar.`
      : link.status === 'MATCHED' ? `✅ Kloter ${code} sudah terdaftar dan siap menerima nota ini.`
        : link.status === 'AMBIGUOUS' ? `⚠️ Ada lebih dari satu kloter ${code}. Admin memilih yang benar.`
          : `🆕 Kloter ${code} belum terdaftar. Admin membuatnya saat mengesahkan nota ini.`];
  }
  const lines = [link.status === 'MATCHED' ? `✅ Cocok dengan nota truk${detail ? `: ${detail}` : ''}`
    : link.status === 'PENDING' ? `🕓 Nota truk ${code} sudah ada${detail ? ` (${detail})` : ''}, tetapi belum disahkan admin.`
      : link.status === 'AMBIGUOUS' ? `⚠️ Ada lebih dari satu nota truk ${code}. Admin memilih yang benar.`
        : `❓ Nota truk ${code} belum ditemukan. Periksa kodenya; nota tetap bisa dikirim dan admin memilih kloternya.`];
  if (lot?.milled) lines.push('⚠️ Kloter ini sudah tercatat digiling di nota lain.');
  if (link.date_conflict) lines.push('⚠️ Tanggal produksi lebih awal dari kedatangan truk. Periksa tanggal atau kode kloter.');
  if (link.duplicate_rows?.length) lines.push('⚠️ Wajan dan jam turun yang sama sudah dilaporkan di nota lain untuk kloter ini.');
  return lines;
}

function truckBody(note, revision) {
  const header = note.header ?? {};
  const lines = ['', '📋 *Isi nota*'];
  for (const key of truckOrder) {
    let text = cell(key, header[key]);
    if (!text) continue;
    if (key === 'supplier_name' && header[key].source === 'SYSTEM_DERIVED' && header[key].raw_value) {
      text += ` (terbaca ${clean(header[key].raw_value)})`;
    }
    const time = key === 'arrival_date' ? cell('arrival_time', header.arrival_time) : '';
    lines.push(`• ${labels[key]}: *${text}*${time && time !== '–' ? `, jam ${time}` : ''}`);
  }
  const [link] = revision.kloter_links ?? [];
  if (link) lines.push('', '🔗 *Kloter*', ...linkLines(link));
  return lines;
}

// Supplier first: that is how operators name a pasted sticker.
const stickerText = sticker => ['supplier_name', 'receipt_date', 'brix', 'cane_type', 'net_weight_kg'].flatMap(key => {
  let text = cell(key, sticker[key]);
  if (key === 'receipt_date' && day(readValue(sticker[key]))) {
    text = shortDay.format(Date.parse(readValue(sticker[key]))) + (fieldTone(sticker[key]) === 'unsure' ? ` ${UNSURE}` : '');
  }
  return text && text !== '–' ? [key === 'brix' ? `Brix ${text}` : text] : [];
}).join(' · ');

// New sections and rows of a page that was photographed again; messages come from mergeProduction.
function additions(note, revision) {
  const added = message => (revision.issues ?? []).filter(issue => issue.message === message).map(issue => issue.field_path.split('.'));
  const blocks = new Set(added('Blok tebu baru.').map(path => Number(path[1])));
  const rows = new Set(added('Baris masak baru.').map(path => `${path[1]}.${path[3]}`));
  for (const b of blocks) note.cane_blocks?.[b]?.batches?.forEach((_, r) => rows.add(`${b}.${r}`));
  return { blocks, rows };
}

function productionBody(note, revision, added) {
  const header = note.header ?? {};
  const top = [`Tanggal ${cell('production_date', header.production_date) || UNREAD}`];
  for (const key of ['shift', 'chef']) {
    const text = cell(key, header[key]);
    if (text) top.push(`${labels[key]} ${text}`);
  }
  const lines = [top.join(' · ')];
  const links = new Map((revision.kloter_links ?? []).map(link => [link.block, link]));
  let count = 0, total = 0, unread = 0;
  const continued = revision.issues?.some(({ code }) => code === 'PAGE_CONTINUED');
  const paths = [...revision.changed_fields ?? [], revision.pending_question?.field_path ?? ''].map(path => `${path}.`);
  const visible = (root, isNew) => !continued || isNew || paths.some(path => path.startsWith(root));
  for (const [b, block] of (note.cane_blocks ?? []).entries()) {
    const pasted = block.sticker && readValue(block.cane_label) === null && stickerText(block.sticker);
    if (visible(`cane_blocks.${b}.`, added.blocks.has(b))) {
      lines.push('', pasted ? '*Kloter dari nota tempel*' : `*Kloter ${cell('cane_label', block.cane_label) || UNREAD}*`,
        ...(pasted ? [pasted] : []), ...(links.has(b) ? linkLines(links.get(b)) : []));
    }
    const rows = [];
    for (const [r, row] of (block.batches ?? []).entries()) {
      count++;
      const output = row.output ?? {};
      const grade = cell('grade', output.grade);
      const result = cell('hasil_kg', output.hasil_kg);
      const weight = readValue(output.hasil_kg);
      if (typeof weight === 'number') total += weight;
      else if (output.hasil_kg && !['BLANK', 'NOT_YET_FILLED'].includes(output.hasil_kg.status)) unread++;
      if (!visible(`cane_blocks.${b}.batches.${r}.`, added.rows.has(`${b}.${r}`))) continue;
      const jam = cell('jam_turun', row.cooking?.jam_turun);
      const done = [grade, result].some(value => value && value !== '–');
      const detail = [['Brix', cell('brix', row.brix)], ['Isi', cell('isi_kg', row.cooking?.isi_kg)],
        ['Gamping', cell('gamping', row.cooking?.gamping)], ['Tambah', cell('tambah_kg', output.tambah_kg)]]
        .filter(([, text]) => text && text !== '–').map(([name, text]) => `${name} ${text}`).join(' · ');
      rows.push({ detail, line: `${count}. Wajan ${cell('pan_number', row.pan_number) || UNREAD}${jam && jam !== '–' ? ` · turun ${jam}` : ''} · ${
        done ? [grade, result].filter(value => value && value !== '–').join(' ') : 'belum ada hasil'}` });
    }
    if (!rows.length) continue;
    lines.push('*Hasil masak*');
    // One detail line when every row of the kloter carries the same Brix, Isi, Gamping and Tambah.
    const shared = rows.length > 1 && rows[0].detail && rows.every(row => row.detail === rows[0].detail);
    for (const row of rows) lines.push(row.line, ...(!shared && row.detail ? [`   ${row.detail}`] : []));
    if (shared) lines.push(`Semua baris: ${rows[0].detail}`);
  }
  if (continued) lines.push('', 'Baris lain sama seperti yang sudah dikirim.');
  lines.push('', `*Total: ${count} masakan · ${number.format(total)} kg*${unread ? ` (${unread} baris belum terbaca)` : ''}`);
  return lines;
}

function returnedLines(revision) {
  const comment = revision.follow_up?.comment;
  return ['', '↩️ *Dikembalikan admin*', ...(comment ? [`> ${clean(comment)}`] : []),
    'Perbaiki dengan *UBAH* atau foto ulang, lalu ketik *KIRIM* lagi.'];
}

const retake = '📷 Foto buram? Balas foto nota dengan foto baru + *FOTO ULANG*';

export function receipt(accepted) {
  const label = reference(accepted.document_id);
  if (accepted.duplicate) return `♻️ Foto ini sudah pernah dikirim (${label}). Ketik *STATUS* untuk melihat hasilnya.`;
  const ahead = Number.isInteger(accepted.queue_ahead) ? accepted.queue_ahead : 0;
  return [`📸 *Foto diterima* ${label}`,
    `⏳ Sedang dibaca${ahead ? ` (antrean ke-${ahead + 1})` : ''}, sekitar ${ahead + 1}–${(ahead + 1) * 3} menit. Hasilnya saya kirim di chat ini.`].join('\n');
}

export function validated(revision) {
  const lots = (revision.booked_lots ?? []).map(clean).filter(Boolean);
  return [`🎉 *Nota ${reference(revision.document_id)} disahkan admin*`,
    lots.length ? `Tercatat di kloter *${lots.join(', ')}*.` : 'Data sudah dibukukan.', 'Terima kasih!'].join('\n');
}

export function summary(revision, { retryQueued = false } = {}) {
  const label = reference(revision.document_id);
  if (!terminal.has(revision.processing_status)) {
    return revision.processing_status === 'QUEUED'
      ? `⏳ Foto ${label} menunggu giliran dibaca. Hasilnya saya kirim di chat ini.`
      : `⏳ Foto ${label} sedang dibaca. Hasilnya saya kirim di chat ini.`;
  }
  if (revision.workflow_status === 'ALREADY_RECORDED') {
    return '👌 *Sudah tercatat semua*\nTidak ada data baru di foto ini. Tidak perlu KIRIM.';
  }
  if (revision.workflow_status === 'VALIDATED') return validated(revision);
  if (revision.workflow_status === 'PENDING_VALIDATION' || (!revision.workflow_status && revision.operator_status === 'CONFIRMED')) {
    return `📨 *Nota ${label} sudah dikirim ke admin.*\nTunggu pengesahan; saya kabari di chat ini.`;
  }
  const note = revision.extraction;
  if (revision.issues?.some(({ code }) => code === 'DOCUMENT_REFERENCE_REQUIRED')) {
    const others = (revision.candidate_documents ?? []).filter(id =>
      typeof id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)).slice(0, 3).map(reference);
    const codes = (note?.cane_blocks ?? []).map(block => readValue(block.cane_label)).filter(Boolean).map(clean);
    return ['🤔 *Nota baru atau lanjutan?*',
      `Foto ${label}${codes.length ? ` memuat kloter *${codes.join(', ')}*` : ''}, sama dengan nota ${others.join(', ') || 'lain'}.`,
      '',
      '• Jika ini *nota baru*, ketik *BARU*',
      `• Jika ini *foto terbaru dari nota yang sama*, balas ringkasan nota ${others[0] ?? 'sebelumnya'} dengan foto ini`].join('\n');
  }
  const production = note?.document_type === 'PRODUCTION_NOTE';
  const title = !note ? '⚠️ *Foto belum terbaca*' : production ? '🏭 *Nota Produksi*' : '🚚 *Nota Kedatangan Truk*';
  const heading = `${title}${label ? ` · ${label}` : ''}${revision.version > 1 ? ` · revisi ${revision.version}` : ''}`;
  const returned = revision.workflow_status === 'RETURNED_FOR_CORRECTION';
  if (!note) {
    const failed = revision.processing_status === 'FAILED_FINAL';
    return [heading, '', failed ? 'Layanan baca sedang terganggu. Foto asli sudah tersimpan.'
      : 'Bentuk nota belum dikenali. Foto asli sudah tersimpan.',
    ...(returned ? returnedLines(revision) : []), '',
    ...(revision.document_type_selection_allowed
      ? ['👉 Jika ini nota yang dikenal, balas pesan ini dengan *JENIS TRUK* atau *JENIS PRODUKSI*'] : []),
    retryQueued ? '🔁 Ringkasan dijadwalkan untuk dikirim ulang.' :
      failed && !returned ? '👉 Balas pesan ini dengan *COBA LAGI* untuk membaca ulang.' :
        revision.photo_retake_allowed ? '📷 Foto ulang: tegak, terang, judul dan semua tepi nota terlihat. Balas foto nota ini dengan foto baru + caption *FOTO ULANG*'
          : 'Admin akan memeriksa foto ini.'].join('\n');
  }
  const added = additions(note, revision);
  const news = [[added.blocks.size, 'kloter baru'], [added.rows.size, 'baris baru']].filter(([count]) => count);
  const changes = (revision.changed_fields ?? []).flatMap(path => {
    const [, b, , r] = path.split('.');
    if (added.blocks.has(Number(b)) || added.rows.has(`${b}.${r}`)) return [];
    const field = path.split('.').reduce((value, part) => value?.[part], note);
    const text = labels[path.split('.').at(-1)] && cell(path.split('.').at(-1), field);
    return text ? [`• ${place(note, path)}: *${text}*`] : [];
  });
  const lines = [heading, ...(news.length ? ['', '📄 *Halaman yang sama, ada tambahan*',
    `🆕 ${news.map(([count, name]) => `${count} ${name}`).join(' · ')}`] : []), ...(changes.length ? ['', '🔄 *Berubah dari foto sebelumnya*', ...changes.slice(0, 5),
    ...(changes.length > 5 ? [`dan ${changes.length - 5} perubahan lain`] : [])] : []),
  ...(production ? productionBody(note, revision, added) : truckBody(note, revision))];
  if (returned) lines.push(...returnedLines(revision));
  if (lines.some(line => line.includes(UNSURE) || line.includes(UNREAD))) lines.push('', `${UNSURE} ragu  ${UNREAD} tidak terbaca — lihat kotak di foto`);
  if (retryQueued) lines.push('', '🔁 Ringkasan dijadwalkan untuk dikirim ulang.');
  else if (revision.pending_question) {
    lines.push(...questionLines(note, revision));
    if (revision.photo_retake_allowed) lines.push(retake);
  } else if (revision.can_confirm) {
    lines.push('', '✅ *Sudah sesuai dengan nota?* Ketik *KIRIM*',
      `✏️ Ada yang salah? Ketik misalnya *${production ? 'UBAH 2 HASIL 26' : 'UBAH BERAT 9500'}*`);
    if (revision.photo_retake_allowed) lines.push(retake);
  } else if (revision.photo_retake_allowed) {
    if (revision.issues?.some(({ code }) => code === 'ROW_MATCH_REQUIRED')) {
      lines.push('', '⚠️ Baris di foto ini belum bisa dicocokkan dengan foto sebelumnya. Pastikan kode kloter, nomor wajan, dan jam turun terlihat.');
    }
    lines.push('', retake);
  } else lines.push('', 'Admin akan memeriksa nota ini.');
  return lines.join('\n');
}

export function confirmed(revision) {
  const note = revision.extraction;
  const label = reference(revision.document_id);
  const tail = '\nSaya kabari di sini setelah disahkan.';
  if (note?.document_type === 'PRODUCTION_NOTE') {
    const rows = rowsOf(note);
    const total = rows.reduce((sum, { row }) => sum + (typeof readValue(row.output?.hasil_kg) === 'number'
      ? readValue(row.output.hasil_kg) : 0), 0);
    const codes = (note.cane_blocks ?? []).map(block => readValue(block.cane_label)).filter(Boolean).map(clean);
    return `📨 *Terkirim ke admin*\nNota produksi ${label}${codes.length ? ` · kloter *${codes.join(', ')}*` : ''} · ${
      rows.length} masakan · ${number.format(total)} kg${tail}`;
  }
  const weight = readValue(note?.header?.net_weight_kg);
  if (revision.kloter) {
    const { code, arrived_at: at, arrival_estimated: estimated } = revision.kloter;
    const header = note?.header ?? {};
    const [year, month, date] = String(readValue(header.arrival_date) ?? '').split('-');
    const brix = readValue(header.brix);
    const sticker = [year && `TGL ${date}-${month}-${year.slice(2)}`, readValue(header.supplier_name),
      brix !== null && `Brix ${shown('brix', brix)}`, readValue(header.cane_type), kg(weight)].filter(Boolean).map(clean).join(' · ');
    return ['✅ *Tebu masuk tercatat*', `🔖 Kloter *${clean(code)}*`,
      `🕐 Masuk ${[`${arrival.format(new Date(at))}${estimated ? ' (perkiraan)' : ''}`, kg(weight)].filter(Boolean).join(' · ')}`,
      '', '🏷️ *Tulis di nota tempel*', sticker, 'Admin akan mengesahkan. Saya kabari di sini.'].join('\n');
  }
  const code = readValue(note?.header?.kloter_code);
  return `📨 *Terkirim ke admin*\nNota truk ${label}${code ? ` · kloter *${clean(code)}*` : ''}${
    typeof weight === 'number' ? ` · ${number.format(weight)} kg` : ''}${tail}`;
}

export function draftList(drafts, verb) {
  const names = { TRUCK_ARRIVAL_NOTE: 'Nota truk', PRODUCTION_NOTE: 'Nota produksi' };
  return [`📂 Ada ${drafts.length} nota yang belum selesai:`,
    ...drafts.slice(0, 5).map((item, index) => `${index + 1}. ${names[item.document_type] ?? 'Foto'} ${reference(item.document_id)}`),
    '', `👉 Balas *ringkasan nota* yang dimaksud dengan *${verb}*.`].join('\n');
}

// "UBAH 2 HASIL 26" edits a production row; "UBAH BERAT 9500" edits a field at the top of the note.
const rowColumns = { HASIL: 'output.hasil_kg', GRADE: 'output.grade', WAJAN: 'pan_number', BRIX: 'brix',
  ISI: 'cooking.isi_kg', GAMPING: 'cooking.gamping', JAM: 'cooking.jam_turun' };
const headerColumns = { TANGGAL: 'date', PEMASOK: 'supplier_name', PENGIRIM: 'supplier_name', KENDARAAN: 'vehicle_number',
  PLAT: 'vehicle_number', NOPOL: 'vehicle_number', BERAT: 'net_weight_kg', JENIS: 'cane_type', TEBU: 'cane_type',
  KLOTER: 'kloter', SIF: 'shift', SHIFT: 'shift', CHEF: 'chef', OPERATOR: 'receiving_operator', JAM: 'arrival_time',
  BRIX: 'brix' };

export function editPath(note, text) {
  const production = note?.document_type === 'PRODUCTION_NOTE';
  const row = /^(\d{1,3})\s+([A-Z]+)\s+(.+)$/i.exec(text);
  if (row && production) {
    const column = rowColumns[row[2].toUpperCase()];
    const target = rowsOf(note)[Number(row[1]) - 1];
    if (!column) return { error: `Kolom *${clean(row[2])}* tidak dikenal. Pilih: HASIL, GRADE, WAJAN, BRIX, ISI, GAMPING, JAM.` };
    if (!target) return { error: `Baris ${Number(row[1])} tidak ada. Nota ini punya ${rowsOf(note).length} baris.` };
    return { path: `cane_blocks.${target.b}.batches.${target.r}.${column}`, value: row[3] };
  }
  const field = /^([A-Z]+)\s+(.+)$/i.exec(text);
  const name = field && headerColumns[field[1].toUpperCase()];
  if (!name) {
    return { error: production ? 'Contoh: *UBAH 2 HASIL 26* (baris 2) atau *UBAH TANGGAL 17-11-2026*.'
      : 'Contoh: *UBAH BERAT 9500*, *UBAH TANGGAL 16-11-2026*, *UBAH PEMASOK Kebun Makmur*.' };
  }
  if (name === 'kloter' && production) {
    const blocks = note.cane_blocks ?? [];
    const numbered = /^(\d{1,2})\s+(.+)$/.exec(field[2]);
    if (blocks.length === 1) return { path: 'cane_blocks.0.cane_label', value: field[2] };
    const places = blocks.map((_, index) => Number(sectionNumber(note, index)));
    const index = numbered ? places.indexOf(Number(numbered[1])) : -1;
    if (index >= 0) return { path: `cane_blocks.${index}.cane_label`, value: numbered[2] };
    return { error: `Nota ini punya kloter di bagian ${places.join(', ')}. Contoh: *UBAH KLOTER ${places[0]} MKM-260926-1A*.` };
  }
  const key = name === 'date' ? (production ? 'production_date' : 'arrival_date') : name === 'kloter' ? 'kloter_code' : name;
  if (!note?.header?.[key]) return { error: `${labels[key] ?? clean(field[1])} tidak ada di nota ini.` };
  return { path: `header.${key}`, value: field[2] };
}

// Sticker questions list the possible receipts; their number is an answer.
export const numbered = (path, question) => path.endsWith('.cane_label') && question?.candidates?.length > 0;

// Normalizes an operator answer for a field; returns { value } or { error }.
export function answerValue(path, raw, question) {
  let input = raw.trim();
  if (numbered(path, question) && /^\d{1,2}$/.test(input)) {
    const value = question.candidates[Number(input) - 1];
    return value === undefined ? { error: `Pilih nomor 1 sampai ${question.candidates.length}.` } : { value };
  }
  // A truck load is written as 9.500 on paper; other weights stay below a thousand.
  if (path === 'header.net_weight_kg' && /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(input)) input = input.replaceAll('.', '');
  const kind = answerKind(path);
  if (kind === 'number') {
    if (!/^\d+(?:,\d+|\.\d{1,2})?$/.test(input) || /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(input)) {
      return { error: `Tulis angka tanpa titik ribuan, misalnya *${answerExample(path)}*. Untuk desimal pakai koma.` };
    }
    const value = Number(input.replace(',', '.'));
    if (!Number.isFinite(value) || (path === 'header.net_weight_kg' && value <= 0)) {
      return { error: `Periksa lagi angkanya di nota, misalnya *${answerExample(path)}*.` };
    }
    return { value };
  }
  if (kind === 'date') {
    const local = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/.exec(input);
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input);
    const value = local ? `${local[3].padStart(4, '20')}-${local[2].padStart(2, '0')}-${local[1].padStart(2, '0')}` : iso ? input : '';
    if (!value || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
      return { error: `Tulis tanggal seperti *${answerExample(path)}*.` };
    }
    return { value };
  }
  if (kind === 'time') {
    const match = /^([01]?\d|2[0-3])[:.]([0-5]\d)$/.exec(input);
    return match ? { value: `${match[1].padStart(2, '0')}:${match[2]}` } : { error: `Tulis jam seperti *${answerExample(path)}*.` };
  }
  if (!input || input.length > 120) return { error: `Tulis isinya, misalnya *${answerExample(path)}*.` };
  return { value: /(?:grade|cane_type|cane_label|kloter_code|vehicle_number)$/.test(path) ? input.toUpperCase() : input };
}

export function editedText(note, path, value) {
  return `✏️ Tersimpan: *${place(note, path)}* → *${shown(path.split('.').at(-1), value)}*\nRingkasan terbaru menyusul.`;
}
