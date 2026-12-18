import { BadRequestException, HttpException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { UUID_PATTERN } from '../auth/auth.types';

// One map for every platform write function error code (Task 1 and Part B), shared by all write routes.
export const PLATFORM_ERRORS: Record<string, { status: 400 | 403 | 404 | 409; message: string }> = {
  KEY_REUSED: { status: 409, message: 'Idempotency-Key sudah dipakai untuk permintaan lain.' },
  TENANT_NOT_FOUND: { status: 404, message: 'Tenant tidak ditemukan.' },
  FACTORY_NOT_FOUND: { status: 404, message: 'Pabrik tidak ditemukan.' },
  MEMBER_NOT_FOUND: { status: 404, message: 'Anggota tidak ditemukan pada pabrik ini.' },
  MEMBER_INACTIVE: { status: 409, message: 'Anggota ini nonaktif. Aktifkan kembali dari daftar anggota.' },
  ROLE_CONFLICT: { status: 409, message: 'Akun ini sudah terdaftar dengan peran lain di pabrik ini.' },
  PLATFORM_ADMIN: { status: 409, message: 'Akun superadmin tidak boleh menjadi anggota pabrik.' },
  PLAN_NOT_FOUND: { status: 404, message: 'Paket tidak ditemukan.' },
  PLAN_INACTIVE: { status: 409, message: 'Paket tidak aktif.' },
  CODE_TAKEN: { status: 409, message: 'Kode paket sudah dipakai.' },
  INVOICE_NOT_FOUND: { status: 404, message: 'Tagihan tidak ditemukan.' },
  INVALID_TRANSITION: { status: 409, message: 'Perubahan status tagihan tidak diizinkan.' },
  INVALID_SETTING: { status: 400, message: 'Nilai pengaturan tidak valid.' },
  NOT_OWNER: { status: 403, message: 'Hanya owner pabrik yang bisa mengatur akses support.' },
  GRANT_NOT_FOUND: { status: 404, message: 'Izin tidak ditemukan.' },
  REQUEST_NOT_FOUND: { status: 404, message: 'Permintaan tidak ditemukan.' },
  REQUEST_CLOSED: { status: 409, message: 'Permintaan ini sudah dijawab atau kedaluwarsa.' },
  REQUEST_PENDING: { status: 409, message: 'Masih ada permintaan yang menunggu jawaban owner.' },
};

export function idempotencyKey(raw: unknown): string {
  if (typeof raw !== 'string' || !UUID_PATTERN.test(raw)) throw new BadRequestException('Idempotency-Key tidak valid.');
  return raw.toLowerCase();
}

export const requestHash = (action: string, args: unknown[]): string =>
  createHash('sha256').update(JSON.stringify([action, ...args])).digest('hex');

const MAX_REASON = 1000;
export function optionalReason(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string' || raw.trim().length > MAX_REASON) throw new BadRequestException('Alasan tidak valid.');
  return raw.trim() || null;
}

export function requiredReason(raw: unknown): string {
  const reason = typeof raw === 'string' ? raw.trim() : '';
  if (!reason) throw new BadRequestException('Alasan wajib diisi.');
  return optionalReason(reason) as string;
}

export function unwrap<T>(result: { error?: string } & T): T {
  const code = result?.error;
  if (code === undefined) return result;
  const mapped = PLATFORM_ERRORS[code];
  throw new HttpException(mapped?.message ?? 'Permintaan gagal.', mapped?.status ?? 409);
}
