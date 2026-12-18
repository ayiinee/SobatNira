import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { FactoryAccess } from '../auth/auth.types';
import { DatabaseService, DatabaseSession } from '../database/database.service';
import { object } from '../production/production.dto';

export const NEWS_KINDS = ['TRUCK_IN', 'COOKING', 'LOT_DONE', 'NOTE_OLD', 'CANE_WAITING', 'NO_REPORT', 'SUMMARY', 'QUOTA', 'SUPPORT'] as const;
export type NewsKind = typeof NEWS_KINDS[number];
/** Who is told directly; the others read it in the shift summary. */
export const AUDIENCE: Record<NewsKind, { owner: boolean; admin: boolean }> = {
  TRUCK_IN: { owner: true, admin: true },
  COOKING: { owner: true, admin: true },
  LOT_DONE: { owner: true, admin: false },
  NOTE_OLD: { owner: false, admin: true },
  CANE_WAITING: { owner: true, admin: true },
  NO_REPORT: { owner: false, admin: true },
  SUMMARY: { owner: true, admin: true },
  QUOTA: { owner: true, admin: false },
  SUPPORT: { owner: true, admin: false },
};

/** A link carries the live access of its member, so it can be used wherever a factory access is needed. */
export type Link = FactoryAccess & { id: string; phone: string; muted: NewsKind[];
  quiet: { start: string; end: string } | null; lastNewsAt: Date | null };

export const rolesEnabled = () => process.env.WHATSAPP_ROLES_ENABLED === 'true';

function secret() {
  const value = process.env.WHATSAPP_ADAPTER_INTERNAL_TOKEN;
  if (!rolesEnabled() || !value || value.length < 32) {
    throw new ServiceUnavailableException('WhatsApp untuk admin dan owner belum diaktifkan.');
  }
  return value;
}

export function phoneNumber(value: unknown) {
  if (typeof value !== 'string' || !/^\+[1-9][0-9]{7,14}$/.test(value)) {
    throw new BadRequestException('Gunakan nomor WhatsApp dalam format internasional.');
  }
  return value;
}

const digest = (kind: 'phone' | 'code', value: string) =>
  createHmac('sha256', secret()).update(`whatsapp-link/${kind}`).update('\0').update(value).digest('hex');
const sealKey = () => createHash('sha256').update('sobatnira/whatsapp-link/v1\0').update(secret()).digest();

function seal(phone: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', sealKey(), nonce);
  const bytes = Buffer.concat([cipher.update(phone), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), bytes]).toString('base64url');
}

function open(value: string) {
  const bytes = Buffer.from(value, 'base64url');
  const cipher = createDecipheriv('aes-256-gcm', sealKey(), bytes.subarray(0, 12));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString();
}

// No I, O, 0 or 1: the code may be copied by hand. 32 characters, so a byte maps evenly.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const newCode = () => [...randomBytes(CODE_LENGTH)].map(byte => CODE_ALPHABET[byte % 32]).join('');

const MEMBER = `FROM sobatnira.whatsapp_links l
  JOIN sobatnira.factory_memberships fm ON (fm.tenant_id,fm.factory_id,fm.user_id)=(l.tenant_id,l.factory_id,l.user_id) AND fm.is_active
  JOIN sobatnira.tenant_memberships tm ON (tm.tenant_id,tm.user_id)=(l.tenant_id,l.user_id) AND tm.is_active
  JOIN sobatnira.factories f ON (f.tenant_id,f.id)=(l.tenant_id,l.factory_id) AND f.is_active
  JOIN sobatnira.tenants t ON t.id=l.tenant_id AND t.is_active`;
/** Every read joins the live membership; nothing is cached between messages. */
const ACTIVE_LINK = `SELECT l.id,l.user_id AS "userId",l.tenant_id AS "tenantId",t.name AS "tenantName",
    l.factory_id AS "factoryId",f.name AS "factoryName",fm.role,l.phone_sealed,l.muted,
    to_char(l.quiet_start,'HH24:MI') AS quiet_start,to_char(l.quiet_end,'HH24:MI') AS quiet_end,l.last_news_at AS "lastNewsAt"
  ${MEMBER} WHERE l.bound_at IS NOT NULL AND l.revoked_at IS NULL`;

type Row = Omit<Link, 'phone' | 'quiet'> & { phone_sealed: string; quiet_start: string | null; quiet_end: string | null };
/** A number sealed with an earlier bridge token cannot be read, so its member counts as not connected. */
const toLink = ({ phone_sealed, quiet_start, quiet_end, ...row }: Row): Link[] => {
  let phone: string;
  try { phone = open(phone_sealed); } catch { return []; }
  return [{ ...row, phone, quiet: quiet_start && quiet_end ? { start: quiet_start, end: quiet_end } : null }];
};

@Injectable()
export class WhatsAppLinks {
  constructor(private readonly db: DatabaseService) {}

  private async find(condition: string, values: unknown[], db: Pick<DatabaseSession, 'query'> = this.db) {
    secret();
    const { rows } = await db.query<Row>(`${ACTIVE_LINK} ${condition}`, values);
    return rows.flatMap(toLink);
  }

  async issue(access: FactoryAccess, input: unknown) {
    secret();
    const phone = phoneNumber(object(input, ['phone']).phone);
    const code = newCode();
    const { rows: [row] } = await this.db.query<{ expires_at: Date }>(`INSERT INTO sobatnira.whatsapp_links
      (tenant_id,factory_id,user_id,phone_digest,phone_sealed,code_digest,code_expires_at)
      VALUES ($1,$2,$3,$4,$5,$6,clock_timestamp()+interval '10 minutes') RETURNING code_expires_at AS expires_at`,
    [access.tenantId, access.factoryId, access.userId, digest('phone', phone), seal(phone), digest('code', code)]);
    const bot = process.env.WHATSAPP_BOT_PHONE?.replace(/\D/g, '');
    return { code, expires_at: row.expires_at, url: bot ? `https://wa.me/${bot}?text=SAMBUNG%20${code}` : null };
  }

  async connect(phone: string, code: string): Promise<Link> {
    const target = digest('phone', phone);
    return this.db.transaction(async db => {
      // Two accounts connecting one number at the same moment take turns.
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [target]);
      const { rows: [pending] } = await db.query<{ id: string; tenant_id: string; factory_id: string; user_id: string }>(
        `SELECT l.id,l.tenant_id,l.factory_id,l.user_id ${MEMBER}
         WHERE l.phone_digest=$1 AND l.code_digest=$2 AND l.bound_at IS NULL AND l.revoked_at IS NULL
           AND l.code_expires_at>clock_timestamp() FOR UPDATE OF l`, [target, digest('code', code.trim().toUpperCase())]);
      if (!pending) throw new ForbiddenException('Kode tidak tersedia untuk nomor ini.');
      const holders = await this.find('AND l.phone_digest=$1 AND l.user_id<>$2', [target, pending.user_id], db);
      if (holders.length) throw new ConflictException('Nomor ini sudah dipakai akun lain.');
      const member = [pending.tenant_id, pending.factory_id, pending.user_id];
      const { rows: [old] } = await db.query<{ id: string }>(`SELECT id FROM sobatnira.whatsapp_links
        WHERE (tenant_id,factory_id,user_id)=($1,$2,$3) AND bound_at IS NOT NULL ORDER BY bound_at DESC LIMIT 1`, member);
      await db.query(`UPDATE sobatnira.whatsapp_links SET revoked_at=clock_timestamp()
        WHERE (tenant_id,factory_id,user_id)=($1,$2,$3) AND bound_at IS NOT NULL AND revoked_at IS NULL`, member);
      await db.query(`UPDATE sobatnira.whatsapp_links SET bound_at=clock_timestamp(),chosen_at=clock_timestamp() WHERE id=$1`, [pending.id]);
      if (old) await db.query(`UPDATE sobatnira.whatsapp_links l SET muted=o.muted,quiet_start=o.quiet_start,quiet_end=o.quiet_end
        FROM sobatnira.whatsapp_links o WHERE l.id=$1 AND o.id=$2`, [pending.id, old.id]);
      const [link] = await this.find('AND l.id=$1', [pending.id], db);
      return link;
    });
  }

  /** Someone asked for a code for this number in the last day. */
  async invited(phone: string) {
    const { rowCount } = await this.db.query(`SELECT 1 FROM sobatnira.whatsapp_links
      WHERE phone_digest=$1 AND created_at>clock_timestamp()-interval '1 day' LIMIT 1`, [digest('phone', phone)]);
    return !!rowCount;
  }

  async disconnect(phone: string) {
    await this.db.query(`UPDATE sobatnira.whatsapp_links SET revoked_at=clock_timestamp()
      WHERE phone_digest=$1 AND revoked_at IS NULL`, [digest('phone', phone)]);
  }

  /** The factory chosen for questions comes first. */
  forPhone(phone: string) {
    return this.find('AND l.phone_digest=$1 ORDER BY l.chosen_at DESC NULLS LAST,l.id', [digest('phone', phone)]);
  }

  async choose(phone: string, factoryId: string) {
    await this.db.query(`UPDATE sobatnira.whatsapp_links SET chosen_at=clock_timestamp()
      WHERE phone_digest=$1 AND factory_id=$2 AND bound_at IS NOT NULL AND revoked_at IS NULL`, [digest('phone', phone), factoryId]);
  }

  async active(linkId: string): Promise<Link | undefined> {
    return (await this.find('AND l.id=$1', [linkId]))[0];
  }

  /** The link its member uses now; connecting again makes a new one. */
  async current(linkId: string): Promise<Link | undefined> {
    return (await this.find('AND (l.factory_id,l.user_id)=(SELECT o.factory_id,o.user_id FROM sobatnira.whatsapp_links o WHERE o.id=$1)', [linkId]))[0];
  }

  admins({ tenantId, factoryId }: Pick<FactoryAccess, 'tenantId' | 'factoryId'>) {
    return this.find("AND (l.tenant_id,l.factory_id)=($1,$2) AND fm.role='admin' ORDER BY l.id", [tenantId, factoryId]);
  }

  all() { return this.find('ORDER BY l.factory_id,l.id', []); }

  private mine(access: FactoryAccess) {
    return this.find('AND (l.tenant_id,l.factory_id,l.user_id)=($1,$2,$3)', [access.tenantId, access.factoryId, access.userId]);
  }

  async own(access: FactoryAccess) {
    const [link] = await this.mine(access);
    return { connected: !!link, phone: link?.phone ?? null, muted: link?.muted ?? [], quiet: link?.quiet ?? null,
      kinds: NEWS_KINDS.filter(kind => AUDIENCE[kind][access.role]) };
  }

  async change(access: FactoryAccess, input: unknown) {
    secret();
    const body = object(input, ['muted', 'quiet']);
    const [link] = await this.mine(access);
    if (!link) throw new NotFoundException('Nomor WhatsApp belum tersambung.');
    const muted = body.muted === undefined ? link.muted : body.muted;
    if (!Array.isArray(muted) || muted.some(kind => !NEWS_KINDS.includes(kind))) {
      throw new BadRequestException('Jenis kabar tidak valid.');
    }
    let quiet = link.quiet;
    if (body.quiet !== undefined) quiet = body.quiet === null ? null : quietHours(body.quiet);
    await this.db.query('UPDATE sobatnira.whatsapp_links SET muted=$2,quiet_start=$3,quiet_end=$4 WHERE id=$1',
      [link.id, [...new Set(muted)], quiet?.start ?? null, quiet?.end ?? null]);
    return this.own(access);
  }

  async remove(access: FactoryAccess) {
    secret();
    await this.db.query(`UPDATE sobatnira.whatsapp_links SET revoked_at=clock_timestamp()
      WHERE (tenant_id,factory_id,user_id)=($1,$2,$3) AND revoked_at IS NULL`, [access.tenantId, access.factoryId, access.userId]);
    return this.own(access);
  }
}

function quietHours(input: unknown) {
  const { start, end } = object(input, ['start', 'end']);
  const clock = (value: unknown): value is string => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  if (!clock(start) || !clock(end)) throw new BadRequestException('Jam tenang memakai format JJ:MM.');
  if (start === end) throw new BadRequestException('Jam mulai dan selesai tidak boleh sama.');
  return { start, end };
}
