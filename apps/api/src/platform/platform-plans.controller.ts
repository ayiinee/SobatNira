import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { CurrentPlatformAdmin, PlatformOnly } from '../auth/auth.decorators';
import { PlatformPlansRepository } from './platform-plans.repository';
import { parseMonth, parseUuid } from './platform-query';
import { PlatformAccess } from './platform.types';
import { idempotencyKey, optionalReason, requestHash, unwrap } from './platform-write';

type Payload = Record<string, unknown> | undefined;
const bad = (message: string) => new BadRequestException(message);
const INT_MAX = 2_147_483_647;
const day = (d: Date) => d.toISOString().slice(0, 10);

// Postgres text cannot hold NUL; JSON bodies can carry it, so reject here instead of failing in the database.
const text = (raw: unknown, max: number, message: string): string => {
  const v = typeof raw === 'string' ? raw.trim() : '';
  if (!v || [...v].length > max || v.includes('\u0000')) throw bad(message);
  return v;
};
const reason = (raw: unknown) => {
  const r = optionalReason(raw);
  if (r?.includes('\u0000')) throw bad('Alasan tidak valid.');
  return r;
};
const quota = (raw: unknown, min: number): number => {
  const n = typeof raw === 'string' && /^\d{1,10}$/.test(raw.trim()) ? Number(raw.trim()) : raw;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > INT_MAX) throw bad('Kuota tidak valid.');
  return n;
};
// Returns a canonical 2-decimal-max string; the comma is accepted as decimal separator.
const price = (raw: unknown): string => {
  const s = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim().replace(',', '.') : '';
  if (!/^\d{1,16}(\.\d{1,2})?$/.test(s)) throw bad('Harga tidak valid.');
  return s;
};
const date = (raw: unknown): string => {
  const m = typeof raw === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw) : null;
  if (!m || Number(m[1]) < 2000) throw bad('Tanggal tidak valid.');
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (d.toISOString().slice(0, 10) !== raw) throw bad('Tanggal tidak valid.');
  return raw as string;
};
const timestamp = (raw: unknown): string => {
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw)) raw = `${date(raw)}T00:00:00+07:00`;
  const ok = typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/.test(raw);
  const t = ok ? new Date(raw as string) : null;
  if (!t || Number.isNaN(t.getTime()) || t.getUTCFullYear() < 2000 || t.getUTCFullYear() > 9999) throw bad('Tanggal tidak valid.');
  return t.toISOString();
};
const planStatus = (raw: unknown): 'TRIAL' | 'ACTIVE' => {
  if (raw !== 'TRIAL' && raw !== 'ACTIVE') throw bad('Status tidak valid.');
  return raw;
};
const note = (raw: unknown): string | null => {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string' || raw.includes('\u0000') || [...raw.trim()].length > 1000) throw bad('Catatan tidak valid.');
  return raw.trim();
};
const planBody = (body: Payload) => {
  const code = typeof body?.code === 'string' ? body.code.trim() : '';
  if (!/^[A-Z0-9_]{2,30}$/.test(code)) throw bad('Kode paket tidak valid.');
  return { code, name: text(body?.name, 100, 'Nama tidak valid.'), noteQuota: quota(body?.noteQuota, 1),
    aiReportQuota: quota(body?.aiReportQuota, 0), monthlyPrice: price(body?.monthlyPrice), overageNotePrice: price(body?.overageNotePrice) };
};

@Controller('platform')
export class PlatformPlansController {
  constructor(private readonly repository: PlatformPlansRepository) {}

  @Get('plans') @PlatformOnly('plans')
  async plans() {
    return { items: await this.repository.plans() };
  }

  @Post('plans') @HttpCode(200) @PlatformOnly('plans')
  async createPlan(@CurrentPlatformAdmin() admin: PlatformAccess, @Headers('idempotency-key') raw: string | undefined, @Body() body: Payload) {
    const key = idempotencyKey(raw), p = { ...planBody(body), isActive: true }, why = reason(body?.reason);
    return this.saved(await this.repository.savePlan(admin.userId, key, requestHash('platform_save_plan', [null, p, why]), null, p, why));
  }

  @Put('plans/:id') @HttpCode(200) @PlatformOnly('plans')
  async updatePlan(@CurrentPlatformAdmin() admin: PlatformAccess, @Headers('idempotency-key') raw: string | undefined,
    @Param('id') id: string, @Body() body: Payload) {
    const key = idempotencyKey(raw), plan = parseUuid(id), why = reason(body?.reason);
    if (typeof body?.isActive !== 'boolean') throw bad('Status tidak valid.');
    const p = { ...planBody(body), isActive: body.isActive };
    return this.saved(await this.repository.savePlan(admin.userId, key, requestHash('platform_save_plan', [plan, p, why]), plan, p, why));
  }

  @Post('factories/:id/subscriptions') @HttpCode(200) @PlatformOnly('plans')
  async subscribe(@CurrentPlatformAdmin() admin: PlatformAccess, @Headers('idempotency-key') raw: string | undefined,
    @Param('id') id: string, @Body() body: Payload) {
    const key = idempotencyKey(raw), factory = parseUuid(id);
    const plan = parseUuid(typeof body?.planId === 'string' ? body.planId : '');
    const status = planStatus(body?.status), startsOn = date(body?.startsOn);
    const endsOn = body?.endsOn === undefined || body.endsOn === null ? null : date(body.endsOn);
    if (endsOn !== null && endsOn < startsOn) throw bad('Tanggal tidak valid.');
    const why = reason(body?.reason);
    unwrap(await this.repository.subscribe(admin.userId, key,
      requestHash('platform_subscribe_factory', [factory, plan, status, startsOn, endsOn, why]), factory, plan, status, startsOn, endsOn, why));
    return { ok: true };
  }

  @Get('quota') @PlatformOnly('plans')
  async quota(@Query('month') month?: string) {
    const m = parseMonth(month);
    return { month: day(m).slice(0, 7), ...(await this.repository.quota(day(m))) };
  }

  @Get('invoices') @PlatformOnly('plans')
  async invoices(@Query('month') month?: string, @Query('tenantId') tenantId?: string) {
    const m = month === undefined || month === '' ? null : day(parseMonth(month));
    return { items: await this.repository.invoices(m, tenantId ? parseUuid(tenantId) : null) };
  }

  @Post('invoices') @HttpCode(200) @PlatformOnly('plans')
  async createInvoice(@CurrentPlatformAdmin() admin: PlatformAccess, @Headers('idempotency-key') raw: string | undefined, @Body() body: Payload) {
    const key = idempotencyKey(raw), factory = parseUuid(typeof body?.factoryId === 'string' ? body.factoryId : '');
    const period = day(parseMonth(typeof body?.period === 'string' && body.period ? body.period : null));
    const amount = price(body?.amount), n = note(body?.note), why = reason(body?.reason);
    const { ok: _ok, ...rest } = unwrap(await this.repository.createInvoice(admin.userId, key,
      requestHash('platform_create_invoice', [factory, period, amount, n, why]), factory, period, amount, n, why));
    return rest;
  }

  @Put('invoices/:id') @HttpCode(200) @PlatformOnly('plans')
  async updateInvoice(@CurrentPlatformAdmin() admin: PlatformAccess, @Headers('idempotency-key') raw: string | undefined,
    @Param('id') id: string, @Body() body: Payload) {
    const key = idempotencyKey(raw), invoice = parseUuid(id);
    const s = body?.status;
    if (s !== undefined && s !== null && !(typeof s === 'string' && ['DRAFT', 'ISSUED', 'PAID', 'VOID'].includes(s))) throw bad('Status tidak valid.');
    const status = (s ?? null) as string | null;
    const amount = body?.amount === undefined || body.amount === null ? null : price(body.amount);
    const paidAt = body?.paidAt === undefined || body.paidAt === null ? null : timestamp(body.paidAt);
    const n = note(body?.note), why = reason(body?.reason);
    const { ok: _ok, ...rest } = unwrap(await this.repository.updateInvoice(admin.userId, key,
      requestHash('platform_update_invoice', [invoice, status, amount, n, paidAt, why]), invoice, status, amount, n, paidAt, why));
    return rest;
  }

  @Get('settings') @PlatformOnly('system')
  async settings() {
    return { items: await this.repository.settings() };
  }

  @Put('settings/:key') @HttpCode(200) @PlatformOnly('system')
  async setSetting(@CurrentPlatformAdmin() admin: PlatformAccess, @Headers('idempotency-key') raw: string | undefined,
    @Param('key') setting: string, @Body() body: Payload) {
    const key = idempotencyKey(raw), why = reason(body?.reason), value = body?.value;
    if (!/^[a-z_]{1,64}$/.test(setting) || typeof value !== 'number' || !Number.isSafeInteger(value))
      throw bad('Nilai pengaturan tidak valid.');
    const { ok: _ok, ...rest } = unwrap(await this.repository.setSetting(admin.userId, key,
      requestHash('platform_set_setting', [setting, value, why]), setting, value, why));
    return rest;
  }

  private async saved(result: { error?: string; planId?: unknown }) {
    const { planId } = unwrap(result);
    return (await this.repository.plans()).find((p) => p.id === planId);
  }
}
