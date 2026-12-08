import { mkdtemp, realpath, rm, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';

const DAY = 24 * 3_600_000;
const MAX_STRANGERS = 5_000;
const MESSAGES_PER_TURN = 5;
const ID = '[a-f0-9-]{36}';
// The commands of the operator bridge, strict enough to leave ordinary questions such as "kirim laporan" alone.
export const operatorCommand = new RegExp(`^(STATUS( \\d+)?|KIRIM|KONFIRMASI|BARU|FOTO ULANG|COBA LAGI|JENIS( (TRUK|PRODUKSI))?|JAWAB( .+)?|UBAH(?! (kabar|notif\\S*|jam tenang)\\b)( .+)?|(STATUS|KONFIRMASI|KOREKSI) ${ID} .+)$`, 'i');
export const bareValue = /^(?:\d+(?:[.,]\d+)?|\d{1,2}[-/.]\d{1,2}[-/.](?:\d{4}|\d{2})|\d{1,2}[:.]\d{2})$/;

const post = (body, timeout) => ({ method: 'POST', signal: AbortSignal.timeout(timeout),
  headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** Reports a delivery; tries again once unless the API refused it. */
export async function acknowledge(call, endpoint, payload) {
  for (let attempt = 1; ; attempt++) {
    try { return await call(endpoint, post(payload, 1_500)); }
    catch (error) { if (attempt === 2 || error?.status < 500) throw error; }
  }
}

/** The real path of a file the gateway staged; refuses everything outside its media folder. */
export async function stagedPath(root, path) {
  const actual = await realpath(path), within = relative(await realpath(root), actual);
  if (!within || within.startsWith('..') || isAbsolute(within)) throw new Error('MEDIA_PATH_OUTSIDE_STAGING');
  return actual;
}

export async function discardStaged(root, media = []) {
  for (const { path } of media) {
    try { if (path) await unlink(await stagedPath(root, path)); } catch { /* Already gone, or not ours to delete. */ }
  }
}

/** One turn of the timer. A slow roles message never holds up the next operator notice. */
export function createTurns(operator, roles) {
  let notices, messages;
  const deliver = async () => { for (let sent = 0; sent < MESSAGES_PER_TURN && await roles(); sent++); };
  return {
    next() {
      notices ??= operator().then(() => {
        if (roles) messages ??= deliver().finally(() => { messages = undefined; });
      }).finally(() => { notices = undefined; });
    },
    async idle() { await notices; await messages; },
  };
}

export function createRoles({ call, download, send, sendMedia, tempDir, now = Date.now }) {
  const strangers = new Map();

  function stranger(phone) {
    for (const [known, at] of strangers) if (now() - at > DAY || strangers.size > MAX_STRANGERS) strangers.delete(known); else break;
    if (strangers.has(phone)) return null;
    strangers.set(phone, now());
    return 'Nomor ini belum terdaftar di SobatNira.\n• Admin atau owner: buka Pengaturan > WhatsApp saya di aplikasi.\n• Operator: minta admin pabrik mendaftarkan nomor Anda.';
  }

  async function transmit({ to, text, reply_to_id: replyToId }, file, onDispatch) {
    const alone = { to, text, replyToId, onDispatch };
    if (file === undefined) return send(alone);
    const textOnly = () => send({ ...alone, text: `${text}\n\nLampiran belum bisa dikirim. Lihat di aplikasi.` });
    if (!file) return textOnly();
    const folder = await mkdtemp(join(tempDir, 'sobatnira-'));
    let dispatched = false;
    try {
      const path = join(folder, file.name);
      await writeFile(path, file.bytes);
      return await sendMedia({ ...alone, path, folder, onDispatch() { dispatched = true; onDispatch(); } });
    } catch (error) {
      // Once handed to WhatsApp it may have arrived, so it is not sent a second time.
      if (dispatched) throw error;
      return await textOnly();
    } finally {
      await rm(folder, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function dispatch(message) {
    const { id, claim_token } = message;
    const file = message.attachment ? await download(id, claim_token).catch(() => null) : undefined;
    const { ready } = await call(`roles/outbox/${id}/begin`, post({ claim_token }, 3_000));
    if (!ready) return;
    let receipt, outcome = 'UNKNOWN_DELIVERY', dispatched = false;
    try { receipt = await transmit(message, file, () => { dispatched = true; }); } catch {
      // Never handed to WhatsApp, for instance while it is disconnected, so it can safely go out later.
      if (!dispatched) outcome = 'RETRY';
    }
    const sent = typeof receipt === 'string' && receipt.trim() !== '' && receipt.length <= 255;
    await acknowledge(call, `roles/outbox/${id}/result`,
      { claim_token, outcome: sent ? 'SENT' : outcome, provider_message_id: sent ? receipt : undefined });
  }

  return {
    stranger,
    async route({ phone, messageId, quote = null, text, media = false }) {
      const words = text.trim().replace(/\s+/g, ' ');
      const command = media || operatorCommand.test(words), operatorLike = command || bareValue.test(words);
      let routed;
      try {
        routed = await call('roles/messages', post({ phone, chat: phone, message_id: messageId, quoted_message_id: quote, text, media },
          command ? 5_000 : 14_000));
      } catch (error) {
        // 404 means the API has this feature switched off or is older; 503 is an ordinary outage.
        if (operatorLike || error?.status === 404) return 'operator';
        return { text: '🔌 SobatNira sedang gangguan sebentar. Coba lagi dalam 1 menit.', sent: false };
      }
      if (routed.target === 'operator') return 'operator';
      if (routed.target === 'stranger') return { text: stranger(phone) ?? undefined, sent: false };
      if (routed.text !== undefined) return { text: routed.text, sent: false };
      // If this fails before sending, the queue delivers the saved reply after its claim expires.
      if (routed.message) await dispatch({ ...routed.message, to: phone, reply_to_id: messageId }).catch(() => {});
      return { sent: true };
    },
    async deliver() {
      const { message } = await call('roles/outbox/claim', { method: 'POST', signal: AbortSignal.timeout(14_000),
        headers: { 'X-SobatNira-Dispatch-Protocol': '2' } });
      if (message) await dispatch(message);
      return !!message;
    },
  };
}
