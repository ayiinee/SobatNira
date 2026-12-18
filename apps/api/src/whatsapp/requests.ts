import { Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';
import { AccessRepository } from '../auth/access.repository';
import { asFactoryUser } from '../auth/factory-principal';
import { Database } from '../documents/database';
import { Choice, Reply, replyText } from './answers';
import { clock, safe } from './copy';
import { afterQuiet, afterWaking } from './delivery-plan';
import { Link, WhatsAppLinks } from './links';
import { Outbox } from './outbox';
import { Ask } from './understand';

type Answer = Pick<Reply, 'lines'> & Partial<Reply>;
/** Runs in the transaction that saves the reply, so a repeated message never acts twice. */
export type Work = (db: PoolClient) => Promise<Answer>;
type Row = { id: string; link_id: string; note: string; context: { code?: string; documentId?: string } };

const LONGEST = 500;
const REPORT_AFTER = 4 * 3_600_000;
const tooLong = { lines: [`Pesannya terlalu panjang. Paling banyak ${LONGEST} huruf.`] };

/** What an owner asks the admins of the factory, and the first answer. */
@Injectable()
export class Requests {
  constructor(private readonly db: Database, private readonly links: WhatsAppLinks, private readonly outbox: Outbox, private readonly members: AccessRepository) {}

  async forward(owner: Link, ask: Ask, now: Date): Promise<Answer | Work> {
    const note = ask.note ?? (ask.code || ask.documentId ? 'Tolong cek.' : '');
    if (note.length > LONGEST) return tooLong;
    const text = safe(note, LONGEST);
    if (!text) return { lines: ['Tulis pesannya setelah TERUSKAN, misalnya: TERUSKAN cek timbangan truk.'] };
    const admins = await this.links.admins(owner);
    if (!admins.length) return { lines: ['Belum ada admin yang menyambungkan WhatsApp, jadi pesan ini tidak dikirim.', 'Admin menyambungkannya di aplikasi, menu Pengaturan > WhatsApp saya.'] };
    // The model only guessed the wish; people are not messaged on a guess.
    if (ask.guessed) return { lines: ['Teruskan ke admin?', `"${text}"`], choices: [{ label: 'Ya, teruskan', ask: { ...ask, note, guessed: false } }] };
    const context = { ...ask.code && { code: ask.code }, ...ask.documentId && { documentId: ask.documentId } };
    const choices: Choice[] = [...ask.code || ask.documentId ? [{ label: 'Foto nota', ask: { topic: 'PHOTO', ...context, guessed: false } }] : [],
      ...ask.code ? [{ label: 'Posisi kloter', ask: { topic: 'LOT', code: ask.code, guessed: false } }] : []];
    const lines = [...await this.named(owner), '📨 Permintaan owner', `"${text}"`, ...ask.code ? [`Kloter ${safe(ask.code)}`] : [], '', '👉 Balas pesan ini untuk menjawab owner.'];
    const times = admins.map(admin => afterQuiet(admin.quiet, now));
    return async db => {
      const { rows: [{ id }] } = await db.query<{ id: string }>(`INSERT INTO sobatnira.whatsapp_requests(tenant_id,factory_id,link_id,note,context)
        VALUES ($1,$2,$3,$4,$5) RETURNING id`, [owner.tenantId, owner.factoryId, owner.id, text, JSON.stringify(context)]);
      for (const [index, admin] of admins.entries()) {
        await this.outbox.enqueue(db, { tenantId: owner.tenantId, factoryId: owner.factoryId, linkId: admin.id, kind: 'REQUEST', context: { ...context, requestId: id }, choices,
          text: replyText({ lines, limits: [], choices }), availableAt: times[index] > now ? times[index] : undefined });
      }
      const first = new Date(Math.min(...times.map(Number)));
      return { context: { topic: 'FORWARD', ...context }, lines: [`📨 Diteruskan ke ${admins.length} admin.`,
        first > now ? `Pesannya dikirim pukul ${clock(first)}, setelah jam tenang.` : 'Jawabannya saya kirim ke sini.'] };
    };
  }

  async answer(admin: Link, requestId: string, input: string): Promise<Answer | Work> {
    if (input.length > LONGEST) return tooLong;
    const text = safe(input, LONGEST);
    if (!text) return { lines: ['Tulis jawabannya dengan teks.'] };
    const { rows: [request] } = await this.db.query<Row>('SELECT id,link_id,note,context FROM sobatnira.whatsapp_requests WHERE id=$1 AND factory_id=$2', [requestId, admin.factoryId]);
    const owner = request && await this.links.current(request.link_id);
    const name = owner && await this.nameOf(owner, admin), factory = owner ? await this.named(owner) : [];
    return async db => {
      const { rowCount } = await db.query(`UPDATE sobatnira.whatsapp_requests SET answered_at=clock_timestamp(),answered_by=$3,answer=$4
        WHERE id=$1 AND factory_id=$2 AND answered_at IS NULL RETURNING id`, [requestId, admin.factoryId, admin.id, text]);
      if (!rowCount) return { lines: ['Permintaan ini sudah dijawab.'] };
      if (!owner) return { lines: ['Jawaban dicatat, tetapi owner sedang tidak tersambung ke WhatsApp.'] };
      const { code, documentId } = request.context;
      await this.outbox.enqueue(db, { tenantId: owner.tenantId, factoryId: owner.factoryId, linkId: owner.id, kind: 'REQUEST_ANSWER', context: { code, documentId },
        text: [...factory, `💬 Jawaban ${name}`, `"${text}"`, '', `Permintaan: "${request.note}"`, ...code ? [`Kloter ${safe(code)}`] : []].join('\n') });
      return { lines: ['✅ Jawaban diteruskan ke owner.'] };
    };
  }

  /** Whether this admin has a request from the last day to answer. */
  async waiting(admin: Link) {
    const { rowCount } = await this.db.query(`SELECT 1 FROM sobatnira.whatsapp_messages m
      JOIN sobatnira.whatsapp_requests r ON r.factory_id=m.factory_id AND r.id::text=m.context->>'requestId'
      WHERE m.link_id=$1 AND m.kind='REQUEST' AND m.sent_at>clock_timestamp()-interval '1 day' AND r.answered_at IS NULL LIMIT 1`, [admin.id]);
    return !!rowCount;
  }

  /** Tells the owner once that nobody answered, counted in hours in which an admin could have read it. */
  async overdue(db: PoolClient, factory: Link, now: Date) {
    const { rows } = await db.query<Row & { created_at: Date }>(`SELECT id,link_id,note,context,created_at FROM sobatnira.whatsapp_requests
      WHERE factory_id=$1 AND answered_at IS NULL AND reminded_at IS NULL AND created_at<=$2 ORDER BY created_at FOR UPDATE SKIP LOCKED`,
    [factory.factoryId, new Date(now.getTime() - REPORT_AFTER)]);
    if (!rows.length) return;
    const admins = await this.links.admins(factory);
    for (const request of rows) {
      const due = Math.min(...(admins.length ? admins.map(admin => admin.quiet) : [null]).map(quiet => afterWaking(quiet, request.created_at, REPORT_AFTER).getTime()));
      if (due > now.getTime()) continue;
      await db.query('UPDATE sobatnira.whatsapp_requests SET reminded_at=clock_timestamp() WHERE id=$1', [request.id]);
      const owner = await this.links.current(request.link_id);
      if (!owner) continue;
      const at = afterQuiet(owner.quiet, now);
      await this.outbox.enqueue(db, { tenantId: owner.tenantId, factoryId: owner.factoryId, linkId: owner.id, kind: 'REQUEST_ANSWER', context: request.context,
        text: [...await this.named(owner), '⏳ Permintaan Anda belum dijawab admin', `"${request.note}"`, ...request.context.code ? [`Kloter ${safe(request.context.code)}`] : []].join('\n'),
        availableAt: at > now ? at : undefined });
    }
  }

  private async named(link: Link) { return (await this.links.forPhone(link.phone)).length > 1 ? [`🏭 ${safe(link.factoryName)}`] : []; }

  // Members have no name in SobatNira. The owner already sees their email address in the app.
  private async nameOf(owner: Link, admin: Link) {
    const members = await asFactoryUser(owner.userId, owner.factoryId, () => this.members.listFactoryMembers(owner));
    const name = members.find(member => member.userId === admin.userId)?.email?.split('@')[0];
    return name ? `admin ${safe(name, 40)}` : 'admin';
  }
}
