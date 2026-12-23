import { BadRequestException, ForbiddenException, HttpException, Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';
import { Database } from '../documents/database';
import { Intake } from '../documents/intake';
import { enrollOpenOperator } from '../documents/open-operators';
import { ACTIVE_OPERATOR_FACTORY_SQL } from '../documents/production-access';
import { object } from '../production/production.dto';
import { Answers, Choice, last30, mayAsk, periodName, Reply, replyText, starters } from './answers';
import { Attachments, reportsEnabled } from './attachments';
import { safe } from './copy';
import { Link, phoneNumber, WhatsAppLinks } from './links';
import { MessageKind, Outbox } from './outbox';
import { Requests, Work } from './requests';
import { Ask, ChoiceAgent, createModel, Earlier, load, masked, understand } from './understand';

type Incoming = { phone: string; id: string; quote: string | null; text: string; media: boolean };
/** `text` is sent as it is. A message is sent through the begin and result routes; null means it already was. */
export type Routed = { target: 'operator' } | { target: 'stranger' } | { target: 'chat'; text: string }
  | { target: 'chat'; message: { id: string; claim_token: string; text: string; attachment: boolean } | null };
type Told = { id: string; link_id: string | null; kind: MessageKind; context: Earlier & { requestId?: string }; choices: Choice[]; fresh: boolean };
type Answer = Pick<Reply, 'lines'> & Partial<Reply>;

const QUESTIONS_PER_MINUTE = 20;
const CONTEXT_MINUTES = 30;
const QUOTE_DAYS = 30;
/** WhatsApp cuts longer captions. */
const CAPTION = 1000;
/** Says nothing about what to check, so the kloter has to. */
const CHECK_ONLY = /^tolong (di)?cek( (ya|dong|pak|bu|kak))*[.!\s]*$/i;
const THANKS = /^(ok(e|ey|ay)?|siap|baik|sip|terima kasih|makasih|thanks?|👍|🙏)( (ya|pak|bu|kak))?[.!\s]*$/iu;

/** The kloter or notes of earlier bundled news this question could mean; empty when it is clear without asking. */
function candidates(ask: Ask, earlier: Earlier | undefined): Choice[] {
  if (ask.code || ask.documentId || !(['LOT', 'PHOTO', 'LOT_COMPARE'].includes(ask.topic) ||
    (ask.topic === 'FORWARD' && (!ask.note || CHECK_ONLY.test(ask.note))))) return [];
  return [...(earlier?.codes ?? []).map(code => ({ label: safe(code), ask: { ...ask, code } })),
    ...(ask.topic === 'PHOTO' ? earlier?.documents ?? [] : []).map(({ label, documentId }) => ({ label: safe(label), ask: { ...ask, documentId } }))];
}

/** Whether the question only makes sense with the earlier message. */
async function followsUp(text: string, earlier: Earlier, now: Date) {
  const [alone, after] = [await understand(text, undefined, now), await understand(text, earlier, now)];
  return alone.topic !== after.topic || alone.code !== after.code || alone.documentId !== after.documentId || candidates(after, earlier).length > 0;
}

function incoming(input: unknown): Incoming {
  const body = object(input, ['phone', 'chat', 'message_id', 'quoted_message_id', 'text', 'media']);
  const phone = phoneNumber(body.phone), id = (value: unknown) => typeof value === 'string' && !!value.trim() && value.length <= 255 ? value : null;
  const message = id(body.message_id);
  if (!message || typeof body.text !== 'string') throw new BadRequestException('Pesan tidak valid.');
  // Answers go to the person, so a group or another chat never gets one.
  if (body.chat !== phone) throw new ForbiddenException('Percakapan tidak sesuai dengan pengirim.');
  return { phone, id: message, quote: id(body.quoted_message_id), text: body.text.slice(0, 4096).trim(), media: body.media === true };
}

/** Another delivery of the same message was faster; undo what this one did. */
class AlreadyAnswered extends Error {}

@Injectable()
export class Conversation {
  private model?: Promise<ChoiceAgent | undefined>;
  constructor(private readonly db: Database, private readonly links: WhatsAppLinks, private readonly answers: Answers,
    private readonly outbox: Outbox, private readonly intake: Intake, private readonly requests: Requests,
    private readonly attachments: Attachments) {}

  async receive(input: unknown, now = new Date()): Promise<Routed> {
    const message = incoming(input), { phone, quote, media } = message, words = message.text.replace(/\s+/g, ' ');
    const links = await this.links.forPhone(phone);
    const repeated = await this.given(links, message.id);
    if (repeated) return repeated;
    const connect = /^SAMBUNG(?: (\S+))?$/i.exec(words);
    if (connect && !media && (links.length || await this.links.invited(phone))) return this.connect(message, connect[1] ?? '');
    if (/^PUTUS[.!]*$/i.test(words) && links.length) {
      await this.links.disconnect(phone);
      return { target: 'chat', text: 'Sambungan diputus. Anda tidak menerima kabar lagi.\nUntuk menyambung, buka Pengaturan > WhatsApp saya di aplikasi.' };
    }

    // Owners and admins linked to this number are never enrolled as operators.
    if (!links.length) await enrollOpenOperator(this.db, phone);
    const { rows: [operator] } = await this.db.query<{ id: string }>(`SELECT o.id FROM operator_contacts o
      WHERE o.phone_e164=$1 AND o.active AND ${ACTIVE_OPERATOR_FACTORY_SQL}`, [phone]);
    if (operator && (media || !links.length)) return { target: 'operator' };
    if (!links.length) return { target: 'stranger' };
    const quoted = quote ? await this.quoted(links, operator?.id, quote, now) : undefined;
    if (quoted && !quoted.link_id) return { target: 'operator' };
    if (operator && !quoted && await this.forOperator(message, words)) return { target: 'operator' };

    const { rows: [{ count }] } = await this.db.query<{ count: number }>(`SELECT count(*)::int AS count FROM sobatnira.whatsapp_messages
      WHERE link_id=ANY($1::uuid[]) AND inbound_message_id IS NOT NULL AND created_at>clock_timestamp()-interval '1 minute'`, [links.map(link => link.id)]);
    if (count >= QUESTIONS_PER_MINUTE) return { target: 'chat', text: '⏳ Terlalu banyak pesan dalam 1 menit. Tunggu sebentar lalu coba lagi.' };
    // A quote decides the factory, also when another one is chosen for questions.
    const link = links.find(item => item.id === quoted?.link_id) ?? links[0];
    return this.converse(link, links, message, quoted, now);
  }

  private async forOperator({ phone, quote }: Incoming, words: string) {
    const { operatorCommand, bareValue } = await load('roles.mjs');
    if (operatorCommand.test(words)) return true;
    if (quote && await this.intake.quotedContext(phone, phone, quote).then(() => true, error => {
      if (error instanceof HttpException && error.getStatus() === 404) return false;
      throw error;
    })) return true;
    if (!bareValue.test(words)) return false;
    const { items } = await this.intake.openDrafts(phone, phone);
    return items.some(item => item.summary_sent && item.question_id);
  }

  private async connect(message: Incoming, code: string): Promise<Routed> {
    let link: Link;
    try { link = await this.links.connect(message.phone, code); } catch (error) {
      if (!(error instanceof HttpException) || error.getStatus() >= 500) throw error;
      return { target: 'chat', text: `${error.message}\nBuat kode baru di aplikasi, menu Pengaturan > WhatsApp saya.` };
    }
    return this.respond(link, message, { lines: [`✅ Nomor ini tersambung sebagai ${link.role} di ${safe(link.factoryName)}.`,
      'Kabar pabrik akan masuk ke sini. Balas kabar untuk bertanya, atau tulis pertanyaan kapan saja.', 'Balas PUTUS untuk berhenti.'],
    choices: starters(link.role) });
  }

  private async converse(chosen: Link, links: Link[], message: Incoming, quoted: Told | undefined, now: Date): Promise<Routed> {
    let link = chosen;
    const { text } = message, several = links.length > 1;
    const say = (answer: Answer | Work) => this.respond(link, message, answer, several);
    if (message.media) return say({ lines: ['Foto nota dikirim dari nomor operator.', 'Daftarkan nomor ini di aplikasi bila juga dipakai operator.'] });
    if (!text) return say({ lines: ['Saya baru bisa membaca pesan teks. Tulis pertanyaannya, ya.'] });

    const digit = /^(\d{1,2})[.)]?$/.exec(text);
    if (quoted?.kind === 'REQUEST' && quoted.context.requestId && !(digit && quoted.choices[Number(digit[1]) - 1])) {
      return say(await this.requests.answer(link, quoted.context.requestId, text));
    }
    const last = quoted ?? await this.last(links, !!digit, now), lastLink = links.find(item => item.id === last?.link_id) ?? link;
    const yes = /^(ya|iya|y)[.!]*$/i.test(text) && last?.choices.length === 1 ? last.choices[0] : undefined;
    let ask: Ask;
    if (yes) {
      link = lastLink;
      ask = yes.ask;
    } else if (digit && last?.choices.length) {
      link = lastLink;
      const picked = last.choices[Number(digit[1]) - 1];
      if (!picked) return say({ lines: [last.choices.length === 1 ? 'Pilih angka 1, atau tulis pertanyaannya.' : `Pilih angka 1 sampai ${last.choices.length}, atau tulis pertanyaannya.`],
        choices: last.choices });
      ask = picked.ask;
    } else {
      if (THANKS.test(text)) return say({ lines: ['👍 Siap.'] });
      let earlier = last?.fresh ? last.context : undefined;
      if (earlier && lastLink !== link) {
        // A follow-up stays with the factory of the last message; a new question is about the chosen factory.
        if (await followsUp(text, earlier, now)) link = lastLink;
        else earlier = (await this.last([link], false, now))?.context;
      }
      this.model ??= createModel();
      ask = await understand(text, earlier, now, await this.model);
      const choices = candidates(ask, earlier);
      if (choices.length) return say({ lines: [choices.some(choice => choice.ask.documentId) ? 'Foto yang mana?' : 'Kloter yang mana?'], choices });
    }
    if (ask.topic === 'FACTORY') return this.factory(link, links, message, ask);
    if (ask.topic === 'FORWARD' && mayAsk(link.role, ask)) return say(await this.requests.forward(link, ask, now));
    if (ask.topic === 'REPORT' && mayAsk(link.role, ask)) return say(this.report(link, ask, message.id, now));
    let reply: Answer = await this.answers.reply(link, ask, now);
    if (reply.attachment?.kind === 'photo' && !await this.attachments.photo(link, reply.attachment.documentId)) {
      reply = { ...reply, lines: ['Foto nota ini tidak tersedia.'], attachment: undefined };
    }
    if (ask.topic !== 'UNKNOWN' || digit) return say(reply);
    if (await this.requests.waiting(link)) return say({ lines: ['Untuk menjawab owner: Balas pesan permintaan itu, supaya jawabannya sampai.'] });
    const question = await masked(text);
    return say(async db => {
      if (question.trim()) await db.query('INSERT INTO sobatnira.whatsapp_unanswered(tenant_id,factory_id,role,question) VALUES ($1,$2,$3,$4)',
        [link.tenantId, link.factoryId, link.role, question]);
      return reply;
    });
  }

  /** The file is its own message, which the queue holds until the export is ready. */
  private report(link: Link, ask: Ask, messageId: string, now: Date): Answer | Work {
    if (!reportsEnabled()) return { lines: ['Laporan lewat WhatsApp belum aktif.', 'Buka menu Laporan di aplikasi.'] };
    const period = ask.period ?? last30(now), name = periodName(ask.period), format = ask.format ?? 'pdf', other = format === 'pdf' ? 'xlsx' : 'pdf';
    const label = (kind: typeof format) => kind === 'pdf' ? 'PDF' : 'Excel';
    return async db => {
      let reportId: string;
      try { reportId = await this.attachments.request(link, messageId, period); } catch (error) {
        if (!(error instanceof BadRequestException)) throw error;
        return { lines: [safe(error.message, 200)] };
      }
      const choices: Choice[] = [{ label: `Kirim versi ${label(other)}`, ask: { topic: 'REPORT', period, format: other, guessed: false } }];
      const context = { topic: 'REPORT', period };
      await this.outbox.enqueue(db, { tenantId: link.tenantId, factoryId: link.factoryId, linkId: link.id, kind: 'REPLY', context, choices,
        text: replyText({ lines: [`📄 Laporan produksi ${name}`], limits: [], choices }), attachment: { kind: 'report', reportId, format }, availableAt: new Date(Date.now() + 3000) });
      return { context, lines: [`Laporan ${name} sedang disiapkan.`, `Berkas ${label(format)} saya kirim ke sini.`] };
    };
  }

  private async factory(link: Link, links: Link[], message: Incoming, ask: Ask): Promise<Routed> {
    const chosen = links.find(item => item.factoryId === ask.factoryId);
    if (chosen) {
      await this.links.choose(message.phone, chosen.factoryId);
      return this.respond(chosen, message, { lines: [`🏭 Pertanyaan berikutnya tentang ${safe(chosen.factoryName)}.`] });
    }
    if (links.length === 1) return this.respond(link, message, { lines: [`Nomor ini hanya tersambung ke ${safe(link.factoryName)}.`] });
    return this.respond(link, message, { lines: ['Pilih pabrik untuk pertanyaan Anda.'],
      choices: links.map(item => ({ label: safe(item.factoryName), ask: { topic: 'FACTORY', factoryId: item.factoryId, guessed: false } })) });
  }

  /** Saves the reply before it is sent, so a lost response is delivered by the queue. */
  private async respond(link: Link, message: Incoming, answer: Answer | Work, named = false): Promise<Routed> {
    const saved = await this.db.transaction(async (db: PoolClient) => {
      if (typeof answer === 'function') {
        // Two deliveries of one message take turns, so the second sees the reply of the first.
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`whatsapp-inbound:${link.id}:${message.id}`]);
        const { rowCount } = await db.query('SELECT 1 FROM sobatnira.whatsapp_messages WHERE link_id=$1 AND inbound_message_id=$2', [link.id, message.id]);
        if (rowCount) throw new AlreadyAnswered();
      }
      const { lines, limits = [], choices = [], context, attachment } = typeof answer === 'function' ? await answer(db) : answer;
      const text = replyText({ lines: named ? [`🏭 ${safe(link.factoryName)}`, ...lines] : lines, limits, choices });
      const row = await this.outbox.answer(db, { tenantId: link.tenantId, factoryId: link.factoryId, linkId: link.id, kind: 'REPLY', text, context, choices,
        attachment: text.length > CAPTION ? undefined : attachment }, message.id);
      if (!row) throw new AlreadyAnswered();
      return row;
    }).catch(error => {
      if (!(error instanceof AlreadyAnswered)) throw error;
    });
    return saved ? { target: 'chat', message: saved } : await this.given([link], message.id) ?? { target: 'chat', message: null };
  }

  private async given(links: Link[], inbound: string): Promise<Routed | undefined> {
    const { rows: [row] } = await this.db.query<{ id: string; claim_token: string | null; text: string; attachment: boolean; status: string }>(`
      SELECT id,claim_token,text,attachment IS NOT NULL AS attachment,status FROM sobatnira.whatsapp_messages
      WHERE link_id=ANY($1::uuid[]) AND inbound_message_id=$2`, [links.map(link => link.id), inbound]);
    if (!row) return undefined;
    const { claim_token, status, ...message } = row;
    return { target: 'chat', message: status === 'SENDING' && claim_token ? { ...message, claim_token } : null };
  }

  private async quoted(links: Link[], operatorId: string | undefined, receipt: string, now: Date) {
    const { rows: [row] } = await this.db.query<Told>(`SELECT id,link_id,kind,context,choices,sent_at>$4::timestamptz-interval '${QUOTE_DAYS} days' AS fresh
      FROM sobatnira.whatsapp_messages WHERE provider_message_id=$1 AND (link_id=ANY($2::uuid[]) OR operator_id=$3)
      ORDER BY sent_at DESC LIMIT 1`, [receipt, links.map(link => link.id), operatorId ?? null, now]);
    return row && (row.fresh ? row : { ...row, choices: [] });
  }

  /** The last message in this chat. News that arrived after a question must not take away its numbers. */
  private async last(links: Link[], withChoices: boolean, now: Date) {
    const { rows: [row] } = await this.db.query<Told>(`SELECT id,link_id,kind,context,choices,true AS fresh FROM sobatnira.whatsapp_messages
      WHERE link_id=ANY($1::uuid[]) AND status IN ('SENDING','SENT','UNKNOWN_DELIVERY') AND COALESCE(sent_at,created_at)>$2::timestamptz-interval '${CONTEXT_MINUTES} minutes'
        AND (NOT $3 OR choices<>'[]'::jsonb) ORDER BY COALESCE(sent_at,created_at) DESC LIMIT 1`, [links.map(link => link.id), now, withChoices]);
    return row as Told | undefined;
  }
}
