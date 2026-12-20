import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { createOperatorAgent } from './operator-agent.mjs';
import { createOwnerNarrator, createOwnerSelector, ownerReply } from './owner-agent.mjs';
import { answerKind, answerValue, confirmed, draftList, editedText, editPath, numbered, operatorHelp, operatorInstructions,
  receipt, summary, terminal, validated } from './operator-copy.mjs';
import { acknowledge, createRoles, createTurns, discardStaged, stagedPath } from './roles.mjs';

const uuid = '[a-f0-9-]{36}';
const command = new RegExp(`^(STATUS|KONFIRMASI|KOREKSI|JAWAB)\\s+(${uuid})\\s+(${uuid})(?:\\s+(.+))?$`, 'i');
const answer = new RegExp(`^(${uuid})\\s+(.+)$`, 'i');
const maxBytes = 10 * 1024 * 1024;
function asPhone(input) {
  const value = typeof input === 'string' ? input.replace(/@s\.whatsapp\.net$/, '') : '';
  const match = /^\+?([1-9][0-9]{7,14})$/.exec(value);
  return match ? `+${match[1]}` : null;
}

async function attachment(root, path) {
  const file = await open(await stagedPath(root, path), 'r');
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size === 0 || info.size > maxBytes) throw new Error('MEDIA_SIZE');
    const target = Buffer.alloc(info.size + 1);
    const { bytesRead } = await file.read(target, 0, target.length, 0);
    if (bytesRead !== info.size) throw new Error('MEDIA_CHANGED');
    return target.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}

export function createBridge({ apiUrl, token, mediaDir, request = fetch, classifyIntent,
  ownerAgent = false, selectOwnerView, narrateOwnerResult, executionTelemetry = false, observe = () => {}, previewTimeoutMs = 8_000 }) {
  const call = async (endpoint, options = {}, messageId) => {
    const headers = { ...options.headers, 'X-Internal-Service-Token': token };
    if (messageId) headers['Idempotency-Key'] = `baileys:${messageId}`;
    const result = await request(new URL(`/internal/v1/whatsapp/${endpoint}`, apiUrl), {
      ...options, headers, signal: options.signal ?? AbortSignal.timeout(14_000), redirect: 'error',
    });
    if (!result.ok) {
      const reason = (await result.json().catch(() => null))?.message;
      const response = endpoint === 'owner-agent' && result.status === 403 ?
        'Akses belum tersedia. Sambungkan sesi owner dari pabrik yang berwenang.' :
        endpoint === 'owner-agent' && result.status === 404 ? 'Referensi tidak ditemukan dalam pabrik aktif.' :
        result.status === 403 ? '🚫 Nomor ini belum terdaftar sebagai operator. Minta admin pabrik mendaftarkan nomor Anda.' :
        result.status === 429 ? '⏳ Terlalu banyak pesan dalam 1 menit. Tunggu sebentar lalu coba lagi.' :
        reason === 'DOCUMENT_REFERENCE_REQUIRED' || reason === 'DOCUMENT_REFERENCE_CONFLICT' ?
          '🤔 Foto ini belum bisa dipastikan masuk ke nota mana.\n• Nota baru: kirim ulang foto dengan caption *BARU*\n• Lanjutan: balas ringkasan nota sebelumnya dengan foto ini' :
        reason === 'OCR_RETRY_UNAVAILABLE' ? 'Foto ini sudah diproses. Ketik *STATUS* untuk melihat hasil terbaru.' :
        reason === 'OPERATOR_DOCUMENT_TYPE_UNAVAILABLE' ? 'Pilihan jenis nota sudah ditutup. Ketik *STATUS* untuk langkah berikutnya.' :
        reason === 'OPERATOR_CLARIFICATION_REQUIRED' ? '❓ Masih ada data yang perlu dilengkapi sebelum *KIRIM*. Ketik *STATUS* untuk melihat pertanyaannya.' :
        reason === 'OPERATOR_DOCUMENT_BLOCKED' ? '⚠️ Nota ini perlu diperiksa dulu sebelum dikirim. Ketik *STATUS* untuk langkah berikutnya.' :
        reason === 'MARK_NEW_UNAVAILABLE' ? 'Foto ini tidak sedang menunggu pilihan nota baru. Ketik *STATUS* untuk langkah berikutnya.' :
        reason === 'OPERATOR_ANSWER_INVALID' || reason === 'Field atau nilai koreksi tidak valid' ?
          '⚠️ Nilainya belum sesuai format. Ketik *STATUS* untuk melihat contoh.' :
        reason === 'AI_REPORT_QUOTA_EXHAUSTED' ?
          'Kuota laporan AI bulan ini sudah terpakai. Laporan baru bisa dibuat lagi bulan depan atau setelah paket ditambah.' :
        result.status === 409 ? '🔄 Nota ini baru saja berubah. Ketik *STATUS* untuk ringkasan terbaru.' :
        result.status < 500 ? '⚠️ Pesan belum bisa diproses. Periksa lagi lalu coba ulang.' :
          '🔌 SobatNira sedang gangguan sebentar. Coba lagi dalam 1 menit.';
      throw new BridgeError(response, result.status);
    }
    return result.json();
  };

  const persistAcknowledgement = (endpoint, payload) => acknowledge(call, endpoint, payload);

  async function download(id, claim) {
    const result = await request(new URL(`/internal/v1/whatsapp/roles/outbox/${id}/media`, apiUrl), {
      headers: { 'X-Internal-Service-Token': token, 'X-Claim-Token': claim }, signal: AbortSignal.timeout(6_000), redirect: 'error' });
    const name = /filename="([\w-]+\.(?:png|jpg|pdf|xlsx))"/.exec(result.headers.get('content-disposition') ?? '')?.[1];
    if (!result.ok || !name) throw new BridgeError('Lampiran tidak tersedia.', result.status);
    return { name, bytes: Buffer.from(await result.arrayBuffer()) };
  }

  async function claimNotice(endpoint) {
    const protocol = await call('notices/protocol', { cache: 'no-store' });
    if (protocol?.version !== 2) throw new BridgeError('Protokol pengiriman belum kompatibel.', 503);
    const { notice } = await call(endpoint, {
      method: 'POST', headers: { 'X-SobatNira-Dispatch-Protocol': '2' },
    });
    if (notice && notice.dispatch_v2 !== true) throw new BridgeError('Protokol klaim pengiriman tidak cocok.', 503);
    return notice;
  }
  const providerObserver = context => executionTelemetry ? details =>
    persistAcknowledgement('owner-agent/provider-observation', {...context,...details}) : undefined;

  const status = (phone, document, revision) => call(`documents/${document}/revisions/${revision}`, { headers: { 'X-Operator-Phone': phone } });
  const contextFor = (phone, chat, quote, action = false) => call(
    quote ? `quoted-context${action ? '?action=true' : ''}` : 'latest-context',
    { headers: { 'X-Operator-Phone': phone, 'X-Chat-Id': chat, ...(quote ? { 'X-Quoted-Message-Id': quote } : {}) } },
  ).catch((error) => {
    if (error instanceof BridgeError && error.status === 404) return null;
    throw error;
  });

  async function showStatus(phone, chat, document, revisionId) {
    const revision = await status(phone, document, revisionId);
    let retryQueued = false;
    if (revision.notice_retry_available && !['PENDING_VALIDATION','VALIDATED'].includes(revision.workflow_status)) {
      const result = await call(`documents/${document}/revisions/${revision.id}/retry-notice`, {
        method: 'POST', headers: { 'X-Operator-Phone': phone, 'X-Chat-Id': chat, 'Content-Type': 'application/json' },
        body: JSON.stringify({ question_id: revision.pending_question?.id }),
      }).catch(() => null);
      retryQueued = result?.queued === true;
    }
    return summary(revision, { retryQueued });
  }

  // A short command applies to the quoted summary, else to the only matching open draft in this chat.
  async function draftFor(phone, chat, quote, verb, keep) {
    const quoted = quote && await contextFor(phone, chat, quote, true);
    if (quoted) return { found: quoted };
    const { items } = await call('open-drafts', { headers: { 'X-Operator-Phone': phone, 'X-Chat-Id': chat } });
    const drafts = items.filter(keep);
    if (drafts.length === 1) return { found: drafts[0] };
    if (drafts.length) return { text: draftList(drafts, verb) };
    return { text: {
      BARU: 'Tidak ada foto yang menunggu pilihan nota baru. Ketik *STATUS* untuk melihat nota Anda.',
      JAWAB: 'Tidak ada pertanyaan yang menunggu jawaban. Ketik *STATUS* untuk melihat nota Anda.',
      'FOTO ULANG': 'Balas *foto nota* yang ingin diganti dengan foto baru + caption *FOTO ULANG*.',
    }[verb] ?? '📭 Belum ada nota yang siap dikirim. Kirim foto nota dulu, atau ketik *STATUS*.' };
  }
  const ready = item => item.summary_sent && !item.needs_choice;

  async function textAction(event, action) {
    return call('text-events', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: { ...event, message_type: 'TEXT' }, action }) }, event.provider_message_id);
  }

  async function answerQuestion(phone, chat, metadata, found, value) {
    const active = await status(phone, found.document_id, found.revision_id);
    const question = active.pending_question;
    if (!question || active.id !== found.revision_id) return 'Tidak ada pertanyaan yang menunggu jawaban. Ketik *STATUS* untuk ringkasan terbaru.';
    if (found.question_id !== question.id) {
      return '🔄 Pertanyaan ini sudah berganti. Ketik *STATUS* untuk melihat pertanyaan yang aktif.';
    }
    const parsed = answerValue(question.field_path, value, question);
    if (parsed.error) return parsed.error;
    await textAction(metadata, { action: 'ANSWER', document_id: found.document_id, revision_id: found.revision_id,
      question_id: question.id, value: parsed.value });
    return editedText(active.extraction, question.field_path, parsed.value);
  }

  async function help(phone, chat, quote, content, plainHelp) {
    if (!quote || !classifyIntent) return plainHelp(operatorHelp);
    const target = await contextFor(phone, chat, quote);
    if (!target) return plainHelp(operatorHelp);
    const { document_id: document, revision_id: id } = target;
    const revision = await status(phone, document, id);
    if (!terminal.has(revision.processing_status)) return summary(revision);
    const intent = await classifyIntent(content,providerObserver({kind:'operator',phone,chat,document,revision:revision.id}));
    switch (intent) {
      case 'SHOW_DRAFT':
      case 'EXPLAIN_ISSUE':
        return summary(revision);
      case 'GUIDE_CORRECTION':
        return revision.pending_question ? summary(revision) :
          '✏️ Ada yang salah? Ketik misalnya *UBAH 2 HASIL 26* atau *UBAH BERAT 9500*.';
      case 'GUIDE_CONFIRMATION':
        if (revision.can_confirm) return '✅ Cocokkan ringkasan dengan nota. Jika sudah sesuai, ketik *KIRIM*.';
        return summary(revision);
      case 'RETAKE_PHOTO':
        return revision.photo_retake_allowed ? '📷 Balas foto nota ini dengan foto baru + caption *FOTO ULANG*.' :
          'Foto ulang tidak tersedia untuk nota ini. Ketik *STATUS* untuk langkah berikutnya.';
      default:
        return operatorHelp;
    }
  }

  async function handle(event, context) {
    const started = performance.now();
    const phone = asPhone(event.metadata?.senderE164) ?? asPhone(event.senderId) ?? asPhone(context.senderId);
    const messageId = event.messageId ?? context.messageId;
    const chatId = event.conversationId ?? context.conversationId;
    const timestamp = typeof event.timestamp === 'number' ? new Date(event.timestamp < 1e12 ? event.timestamp * 1_000 : event.timestamp) : null;
    if (!phone || !messageId || typeof chatId !== 'string' || !timestamp || !Number.isFinite(timestamp.valueOf())) {
      return { text: '⚠️ Nomor pengirim belum terbaca. Coba kirim ulang pesannya.' };
    }
    const content = (event.body ?? event.content ?? '').trim();
    const metadata = { provider: 'BAILEYS', provider_message_id: messageId, chat_id: chatId,
      sender_phone_e164: phone, provider_timestamp: timestamp.toISOString(),
      quoted_message_id: event.replyToId ?? context.replyToId ?? null, caption: content || null };
    if (event.mediaStagingPending) return { text: '⚠️ Foto belum terunduh. Coba kirim ulang fotonya.' };
    const plainHelp = async text => {
      if (executionTelemetry && asPhone(chatId) === phone) {
        await call('owner-agent/help-observation', {
          method: 'POST', signal: AbortSignal.timeout(1000), headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({phone,message:messageId,duration:Math.round(performance.now()-started)}),
        }).catch(() => null);
      }
      return text;
    };

    try {
      if (event.media?.length) {
        const [media] = event.media;
        if (event.media.length !== 1 || !media.path || !['image/jpeg', 'image/png'].includes(media.contentType)) {
          return { text: '📸 Kirim *satu foto* per pesan (JPG atau PNG). Untuk beberapa nota, kirim satu per satu.' };
        }
        let bytes;
        try { bytes = await attachment(mediaDir, media.path); }
        catch { return { text: '⚠️ Foto tidak bisa dibuka. Kirim ulang fotonya.' }; }
        if (/^FOTO ULANG$/i.test(content)) {
          const quote = metadata.quoted_message_id;
          const quoted = quote && await contextFor(phone, chatId, quote);
          const choice = quoted ? { found: quoted } : await draftFor(phone, chatId, null, 'FOTO ULANG', ready);
          if (!choice.found) return { text: choice.text.replace('dengan *FOTO ULANG*', 'dengan foto baru + caption *FOTO ULANG*') };
          const target = choice.found;
          metadata.caption = `FOTO ULANG ${target.document_id} ${target.revision_id}`;
        }
        const form = new FormData();
        form.set('event', JSON.stringify({ ...metadata, message_type: 'IMAGE', media_mime_type: media.contentType }));
        form.set('media', new Blob([bytes], { type: media.contentType }), 'nota');
        const accepted = await call('inbound', { method: 'POST', body: form }, messageId);
        const acceptedAt = performance.now();
        observe({ event: 'whatsapp_photo_accepted', revisionId: accepted.revision_id,
          duplicate: accepted.duplicate, elapsedMs: Math.round(acceptedAt - started) });
        return { text: receipt(accepted),
        photoReceipt: { revisionId: accepted.revision_id, duplicate: accepted.duplicate,
          adapterStarted: started, eventTimestamp: timestamp.valueOf(), acceptedAt,
          commitConfirmedAtMs: accepted.commit_confirmed_at_ms } };
      }
      const owner = /^(SAMBUNG|PUTUS|ASISTEN)(?:\s+(.+))?$/i.exec(content);
      if (ownerAgent && owner) {
        const [, command, input] = owner;
        const execute = payload => call('owner-agent', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone, chat: chatId, messageId, ...payload }) });
        if (command.toUpperCase() === 'SAMBUNG') {
          await execute({ action: 'connect', code: input });
          return { text: 'Sesi owner tersambung selama satu jam. Ketik ASISTEN untuk melihat panduan.' };
        }
        if (command.toUpperCase() === 'PUTUS') {
          await execute({ action: 'disconnect' });
          return { text: 'Sesi owner diputus.' };
        }
        const observer=providerObserver({kind:'owner',phone,chat:chatId});
        return { text:await ownerReply(input??'',execute,
          selectOwnerView && (value=>selectOwnerView(value,observer)),timestamp.valueOf(),
          narrateOwnerResult && (value=>narrateOwnerResult(value,observer))) };
      }
      const quote = metadata.quoted_message_id;
      const words = content.replace(/\s+/g, ' ');
      const shortStatus = /^STATUS(?:\s+\d+)?$/i.exec(words);
      if (shortStatus) {
        if (quote) {
          const target = await contextFor(phone, chatId, quote);
          if (target) return { text: await showStatus(phone, chatId, target.document_id, target.revision_id) };
        }
        const { items } = await call('open-drafts', { headers: { 'X-Operator-Phone': phone, 'X-Chat-Id': chatId } });
        if (items.length === 1) return { text: await showStatus(phone, chatId, items[0].document_id, items[0].revision_id) };
        if (items.length) return { text: draftList(items, 'STATUS') };
        const latest = await contextFor(phone, chatId, null);
        if (!latest) return { text: '📭 Belum ada nota di chat ini. Kirim *1 foto nota* untuk mulai.' };
        return { text: await showStatus(phone, chatId, latest.document_id, latest.revision_id) };
      }
      if (/^(BANTUAN|HELP|MENU|CARA|PANDUAN)$/i.test(words)) return { text: await plainHelp(operatorInstructions) };
      if (/^(OK[EY]?|SIAP|BAIK|TERIMA KASIH|MAKASIH|THANKS?)[.!]*$/i.test(words)) {
        return { text: '👍 Siap. Ketik *STATUS* kapan saja untuk melihat nota Anda.' };
      }
      if (/^(KIRIM|KONFIRMASI)$/i.test(words)) {
        const choice = await draftFor(phone, chatId, quote, 'KIRIM', ready);
        if (!choice.found) return { text: choice.text };
        const { document_id, revision_id } = choice.found;
        await textAction(metadata, { action: 'CONFIRM', document_id, revision_id });
        return { text: confirmed(await status(phone, document_id, revision_id)) };
      }
      if (/^BARU$/i.test(words)) {
        const choice = await draftFor(phone, chatId, quote, 'BARU', item => item.needs_choice);
        if (!choice.found) return { text: choice.text };
        await textAction(metadata, { action: 'MARK_NEW', document_id: choice.found.document_id, revision_id: choice.found.revision_id });
        return { text: '🆕 Dicatat sebagai *nota baru*. Ringkasannya saya kirim sebentar lagi.' };
      }
      const edit = /^UBAH(?:\s+(.+))?$/i.exec(words);
      if (edit) {
        const choice = await draftFor(phone, chatId, quote, 'UBAH', ready);
        if (!choice.found) return { text: choice.text };
        const { document_id, revision_id } = choice.found;
        const active = await status(phone, document_id, revision_id);
        const target = editPath(active.extraction, edit[1] ?? '');
        if (target.error) return { text: target.error };
        const parsed = answerValue(target.path, target.value);
        if (parsed.error) return { text: parsed.error };
        await textAction(metadata, { action: 'CORRECT', document_id, revision_id: active.id, field_path: target.path, value: parsed.value });
        return { text: editedText(active.extraction, target.path, parsed.value) };
      }
      const reply = /^JAWAB\s+(.+)$/i.exec(words);
      // A bare number, date or time answers the only open question that asked for one.
      const bare = !reply && /^(?:\d+(?:[.,]\d+)?|\d{1,2}[-/.]\d{1,2}[-/.](?:\d{4}|\d{2})|\d{1,2}[:.]\d{2})$/.test(words);
      if (reply || bare || /^JAWAB$/i.test(words)) {
        if (!reply && !bare) return { text: 'Ketik *JAWAB* lalu isinya, misalnya *JAWAB Kebun Makmur*.' };
        const choice = await draftFor(phone, chatId, quote, 'JAWAB', item => item.summary_sent && item.question_id);
        if (!choice.found) return { text: bare ? `${choice.text}\n\n${operatorHelp}` : choice.text };
        const found = choice.found;
        if (bare) {
          const active = await status(phone, found.document_id, found.revision_id);
          const question = active.pending_question;
          if (!question || (answerKind(question.field_path) === 'text' && !numbered(question.field_path, question))) {
            return { text: 'Untuk pertanyaan ini, ketik *JAWAB* lalu isinya. Ketik *STATUS* untuk melihat pertanyaannya.' };
          }
        }
        return { text: await answerQuestion(phone, chatId, metadata, choice.found, reply ? reply[1] : words) };
      }
      let parsed = command.exec(content);
      const shortAction = !parsed && /^(COBA LAGI|JENIS)(?:\s+(.+))?$/i.exec(words);
      if (shortAction) {
        const [, verb, value] = shortAction;
        const target = quote && await contextFor(phone, chatId, quote, true);
        if (!target) return { text: `Balas *pesan ringkasan* nota tersebut dengan *${verb.toUpperCase()}*.` };
        let tail;
        if (verb.toUpperCase() === 'JENIS') {
          const type = value?.trim().toUpperCase();
          tail = type === 'TRUK' ? 'TRUCK_ARRIVAL_NOTE' : type === 'PRODUKSI' ? 'PRODUCTION_NOTE' : null;
          if (!tail) return { text: 'Balas ringkasan dengan *JENIS TRUK* atau *JENIS PRODUKSI* sesuai foto.' };
        } else if (value) return { text: `Balas ringkasan hanya dengan *${verb.toUpperCase()}*.` };
        parsed = [null, verb, target.document_id, target.revision_id, tail];
      }
      if (!parsed) return { text: await help(phone, chatId, quote, content, plainHelp) };
      const [, verb, document, revision, tail] = parsed;
      if (verb.toUpperCase() === 'STATUS') return { text: await showStatus(phone, chatId, document, revision) };
      const action = { action: verb.toUpperCase() === 'COBA LAGI' ? 'RETRY_OCR' : 'CONFIRM',
        document_id: document.toLowerCase(), revision_id: revision.toLowerCase() };
      if (verb.toUpperCase() === 'JENIS') Object.assign(action, { action: 'SELECT_DOCUMENT_TYPE', value: tail });
      if (verb.toUpperCase() === 'KOREKSI') {
        const correction = /^([a-z0-9_.]+)=(.+)$/i.exec(tail ?? '');
        if (!correction) return { text: 'Gunakan KOREKSI <dokumen> <revisi> <field_path>=<nilai JSON>.' };
        try { Object.assign(action, { action: 'CORRECT', field_path: correction[1], value: JSON.parse(correction[2]) }); }
        catch { return { text: 'Gunakan angka JSON atau apit nilai teks dengan tanda kutip.' }; }
      }
      if (verb.toUpperCase() === 'JAWAB') {
        const reply = answer.exec(tail ?? '');
        if (!reply) return { text: 'Gunakan JAWAB <dokumen> <revisi> <pertanyaan> <nilai JSON> dari ringkasan draf.' };
        try { Object.assign(action, { action: 'ANSWER', question_id: reply[1].toLowerCase(), value: JSON.parse(reply[2]) }); }
        catch { return { text: 'Gunakan angka JSON atau apit nilai teks dengan tanda kutip.' }; }
      }
      const result = await textAction(metadata, action);
      if (['RETRY_OCR', 'SELECT_DOCUMENT_TYPE'].includes(action.action)) {
        return { text: '🔁 Foto asli dibaca ulang. Ringkasannya saya kirim di chat ini.' };
      }
      return { text: action.action === 'CONFIRM' ? '📨 *Terkirim ke admin.* Saya kabari di sini setelah disahkan.' :
        summary(await status(phone, document, result.revision_id)) };
    } catch (error) {
      if (event.media?.length && (!(error instanceof BridgeError) || error.status >= 500)) {
        return { text: '⚠️ Saya belum bisa memastikan foto ini masuk. Tunggu sebentar lalu ketik *STATUS*.', discard: true };
      }
      return { text: error instanceof BridgeError ? error.message : '🔌 SobatNira sedang gangguan sebentar. Coba lagi dalam 1 menit.',
        ...(error instanceof BridgeError && error.status === 403 && { discard: true }) };
    }
  }
  // Marked photos go out before the summary. They are best effort: only the text decides SENT.
  async function sendPreviews(notice, revision, sendMedia) {
    const outcome = [];
    let folder;
    try {
      folder = await mkdtemp(join(tmpdir(), 'sobatnira-preview-'));
      for (const view of ['overview', ...(revision.pending_question ? ['question'] : [])]) {
        const result = await request(new URL(`/internal/v1/whatsapp/documents/${notice.document_id}/revisions/${notice.revision_id}/preview?view=${view}`, apiUrl),
          { headers: { 'X-Internal-Service-Token': token, 'X-Operator-Phone': notice.phone_e164 },
            signal: AbortSignal.timeout(previewTimeoutMs), redirect: 'error' });
        if (!result.ok) { outcome.push(`${view}:${result.status}`); continue; }
        const path = join(folder, `${view}.jpg`);
        await writeFile(path, Buffer.from(await result.arrayBuffer()));
        await sendMedia({ to: notice.phone_e164, text: '', replyToId: notice.reply_to_id, path, folder });
        outcome.push(`${view}:sent`);
      }
    } catch (error) {
      outcome.push(`error:${error?.name ?? 'Error'}`);
    } finally {
      if (folder) await rm(folder, { recursive: true, force: true }).catch(() => {});
    }
    observe({ event: 'whatsapp_notice_preview', revisionId: notice.revision_id, outcome: outcome.join(',') });
  }
  async function deliverNotice(send, sendMedia) {
    const notice = await claimNotice('notices/claim');
    if (!notice) return false;
    const started = performance.now();
    let outcome = 'RETRY';
    let receipt;
    let createdAt;
    let photoRecordedAt;
    let questionId;
    try {
      const revision = await status(notice.phone_e164, notice.document_id, notice.revision_id);
      createdAt = Date.parse(revision.created_at);
      photoRecordedAt = Date.parse(revision.photo_recorded_at);
      const approval = notice.kind === 'ADMIN_VALIDATED';
      if (approval ? revision.workflow_status !== 'VALIDATED' :
        revision.id !== notice.revision_id || ['PENDING_VALIDATION','VALIDATED'].includes(revision.workflow_status) ||
          (notice.kind === 'OCR_RESULT' && (revision.operator_status === 'CONFIRMED' ||
            revision.workflow_status === 'RETURNED_FOR_CORRECTION'))) {
        outcome = 'CANCELLED';
      } else {
        const text = approval ? validated(revision) : summary(revision);
        const gate = await call(`notices/${notice.id}/begin`, {method:'POST',
          headers:{'Content-Type':'application/json'},body:JSON.stringify({claim_token:notice.claim_token})});
        if (!gate.ready) return true;
        if (notice.kind === 'OCR_RESULT' && sendMedia) await sendPreviews(notice, revision, sendMedia);
        outcome = 'UNKNOWN_DELIVERY';
        const value = await send({ to: notice.phone_e164, text, replyToId: notice.reply_to_id });
        if (typeof value === 'string' && value.trim() && value.length <= 255) {
          receipt = value;
          questionId = approval ? undefined : revision.pending_question?.id;
          outcome = 'SENT';
        }
      }
    } catch (error) {
      if (outcome === 'RETRY' && error instanceof BridgeError && error.status === 404) outcome = 'CANCELLED';
    }
    const result = await persistAcknowledgement(`notices/${notice.id}/result`,
      {claim_token:notice.claim_token,outcome,provider_message_id:receipt,question_id:questionId});
    if (!result.acknowledged) return true;
    observe({ event: 'whatsapp_notice_delivery', revisionId: notice.revision_id,
      kind: notice.kind, outcome, elapsedMs: Math.round(performance.now() - started),
      ...(outcome === 'SENT' && Number.isFinite(createdAt) ? { revisionToProviderAckMs: Math.max(0, Date.now() - createdAt) } : {}),
      ...(outcome === 'SENT' && Number.isFinite(photoRecordedAt)
        ? { photoRecordedToProviderAckMs: Math.max(0, Date.now() - photoRecordedAt) } : {}) });
    return true;
  }
  async function deliverReportNotice(send) {
    const notice = await claimNotice('owner-agent/notices/claim');
    if (!notice) return false;
    const gate = await call('owner-agent/notices/begin',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({reportId:notice.reportId,claim:notice.claim})});
    if (!gate.ready) return true;
    let receipt = null;
    try {
      const value = await send({ to: notice.to, text: notice.text, replyToId: notice.replyToId });
      if (typeof value === 'string' && value.trim() && value.length <= 255) receipt = value;
    } catch { /* A dispatch without a confirmed receipt remains visible for reconciliation. */ }
    await persistAcknowledgement('owner-agent/notices/complete',{reportId:notice.reportId,claim:notice.claim,receipt});
    return true;
  }
  return { handle, status, deliverNotice, deliverReportNotice, call, download };
}

class BridgeError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export default {
  id: 'sobatnira-intake',
  name: 'SobatNira Intake',
  register(api) {
    const { accountId, mediaDir } = api.pluginConfig ?? {};
    const apiUrl = process.env.SOBATNIRA_API_URL;
    const token = process.env.WHATSAPP_ADAPTER_INTERNAL_TOKEN;
    const mode = process.env.SOBATNIRA_MODE;
    if (mode !== 'local' && mode !== 'connected') throw new Error('OpenClaw: SOBATNIRA_MODE wajib');
    const connected = mode === 'connected';
    const target = URL.canParse(apiUrl ?? '') ? new URL(apiUrl) : null;
    const localHttp = target?.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname);
    if (!target || (target.protocol !== 'https:' && !localHttp) || target.username || target.password ||
        target.search || target.hash || target.pathname !== '/' ||
        !token || token.length < 32 || !accountId || !mediaDir || !isAbsolute(mediaDir) ||
        (connected && process.env.SOBATNIRA_WHATSAPP_ACCOUNT_ID !== accountId)) {
      throw new Error('OpenClaw: periksa SOBATNIRA_API_URL, WHATSAPP_ADAPTER_INTERNAL_TOKEN, SOBATNIRA_WHATSAPP_ACCOUNT_ID dan konfigurasi accountId/mediaDir');
    }
    let classifyIntent, selectOwnerView, narrateOwnerResult;
    const ownerAgent = process.env.OWNER_AGENT_ENABLED === 'true';
    const disableReasoning = process.env.OPENROUTER_AGENT_DISABLE_REASONING;
    try {
      if (disableReasoning && !['true', 'false'].includes(disableReasoning)) throw new Error('Invalid reasoning configuration');
      const agentConfig = { key: process.env.OPENROUTER_API_KEY, model: process.env.OPENROUTER_AGENT_MODEL,
        fallbackModel: process.env.OPENROUTER_AGENT_FALLBACK_MODEL, providers: process.env.OPENROUTER_ALLOWED_PROVIDERS,
        disableReasoning: disableReasoning === 'true' };
      classifyIntent = createOperatorAgent(agentConfig);
      if (ownerAgent) {
        selectOwnerView = createOwnerSelector(agentConfig);
        narrateOwnerResult = createOwnerNarrator(agentConfig);
      }
    } catch {
      if (connected) throw new Error('OpenRouter: periksa OPENROUTER_AGENT_MODEL, OPENROUTER_AGENT_FALLBACK_MODEL, OPENROUTER_ALLOWED_PROVIDERS, OPENROUTER_AGENT_DISABLE_REASONING');
      api.logger.warn('Konfigurasi OpenRouter tidak lengkap. Panduan operator memakai template.');
    }
    if (connected && !classifyIntent) throw new Error('OpenRouter: OPENROUTER_API_KEY wajib');
    if (!api.runtime.channel?.outbound?.loadAdapter || !api.registerService) {
      throw new Error('OpenClaw: SDK outbound dan registerService wajib');
    }
    const observe = (event) => api.logger.info?.(JSON.stringify(event));
    const bridge = createBridge({ apiUrl, token, mediaDir, classifyIntent, ownerAgent, selectOwnerView,
      executionTelemetry:process.env.AI_EXECUTION_LEDGER_ENABLED==='true',
      narrateOwnerResult, observe });
    let timer;
    const send = async ({ to, text, replyToId, onDispatch }) => {
      const whatsapp = await api.runtime.channel.outbound.loadAdapter('whatsapp');
      if (!whatsapp?.sendText) throw new Error('WhatsApp outbound adapter unavailable');
      const result = await whatsapp.sendText({
        cfg: api.config, accountId, to, text, replyToId, onPlatformSendDispatch: onDispatch, signal: AbortSignal.timeout(12_000),
      });
      if (typeof result?.messageId !== 'string' || !result.messageId) throw new Error('WhatsApp provider receipt unavailable');
      return result.messageId;
    };
    const sendMedia = async ({ to, text, replyToId, path, folder, onDispatch }) => {
      const whatsapp = await api.runtime.channel.outbound.loadAdapter('whatsapp');
      if (!whatsapp?.sendMedia) throw new Error('WhatsApp outbound adapter unavailable');
      const result = await whatsapp.sendMedia({ cfg: api.config, accountId, to, text, replyToId, mediaUrl: path,
        mediaLocalRoots: [folder], onPlatformSendDispatch: onDispatch, signal: AbortSignal.timeout(12_000) });
      return result?.messageId;
    };
    const roles = process.env.WHATSAPP_ROLES_ENABLED === 'true' &&
      createRoles({ call: bridge.call, download: bridge.download, send, sendMedia, tempDir: tmpdir() });
    const turns = createTurns(async () => {
      await bridge.deliverNotice(send, sendMedia).catch(() => api.logger.warn('SobatNira notice queue unavailable'));
      if (ownerAgent && process.env.REPORT_EXPORT_ENABLED === 'true') {
        await bridge.deliverReportNotice(send).catch(() => api.logger.warn('SobatNira report notice queue unavailable'));
      }
    }, roles && (() => roles.deliver().catch(() => { api.logger.warn('SobatNira roles queue unavailable'); return false; })));
    api.registerService({ id: 'sobatnira-notices', start() {
      timer = setInterval(turns.next, 2_000);
      timer.unref();
    }, async stop() { clearInterval(timer); await turns.idle(); } });
    api.on('reply_dispatch', async (event, context) => {
      const inbound = event.ctx;
      if ((event.originatingChannel ?? inbound.Provider) !== 'whatsapp' ||
          (event.originatingAccountId ?? inbound.AccountId) !== accountId) return;
      const direct = (event.originatingChatType ?? inbound.ChatType) === 'direct';
      let queuedFinal = false;
      if (direct && event.sendPolicy === 'allow') {
        const phone = asPhone(inbound.SenderE164) ?? asPhone(inbound.SenderId);
        const messageId = inbound.MessageSid ?? inbound.ProviderMessageId;
        const body = inbound.BodyForCommands ?? inbound.RawBody ?? '';
        const routed = roles && phone && messageId && !event.suppressUserDelivery ?
          await roles.route({ phone, messageId, quote: inbound.ReplyToId, text: body,
            media: Boolean(inbound.media?.length || inbound.mediaStagingPending) }) : 'operator';
        const result = routed !== 'operator' ? routed : await bridge.handle({
          senderId: phone,
          conversationId: phone,
          messageId,
          timestamp: inbound.ProviderMessageTimestamp ?? inbound.Timestamp,
          body,
          replyToId: inbound.ReplyToId,
          media: inbound.media,
          mediaStagingPending: inbound.mediaStagingPending,
        }, {});
        if (routed !== 'operator' || (roles && result.discard)) await discardStaged(mediaDir, inbound.media);
        queuedFinal = !event.suppressUserDelivery && Boolean(result.text) && context.dispatcher.sendFinalReply({ text: result.text });
        if (result.photoReceipt) {
          const { revisionId, duplicate, adapterStarted, eventTimestamp, acceptedAt, commitConfirmedAtMs } = result.photoReceipt;
          const dispatchedAt = Date.now();
          observe({ event: 'whatsapp_photo_reply_dispatch', revisionId, duplicate, queued: Boolean(queuedFinal),
            adapterToDispatchMs: Math.round(performance.now() - adapterStarted),
            messageToDispatchMs: Math.max(0, dispatchedAt - eventTimestamp),
            ...(queuedFinal ? { apiResponseToDispatchMs: Math.round(performance.now() - acceptedAt) } : {}),
            ...(queuedFinal && !duplicate && Number.isFinite(commitConfirmedAtMs) && dispatchedAt >= commitConfirmedAtMs
              ? { commitToDispatchMs: dispatchedAt - commitConfirmedAtMs } : {}) });
        }
      }
      context.recordProcessed('completed', { reason: 'sobatnira_intake' });
      return { handled: true, queuedFinal, counts: context.dispatcher.getQueuedCounts() };
    }, { eligibleDispatchKinds: ['agent', 'acp'], timeoutMs: 35_000 });
    api.on('before_agent_run', (event, context) => {
      if ((event.channelId ?? context.channel) === 'whatsapp' && (event.accountId ?? context.accountId) === accountId) {
        return { outcome: 'block', reason: 'sobatnira_uses_document_workflow', message: operatorHelp };
      }
    });
    api.on('reply_payload_sending', (event, context) => {
      if ((event.channel ?? context.channelId) === 'whatsapp' && context.accountId === accountId &&
          /couldn.t sign in to the AI service/i.test(event.payload.text ?? '')) {
        return { payload: { ...event.payload, text: operatorHelp } };
      }
    });
  },
};
