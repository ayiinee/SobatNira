const assert = require('node:assert/strict');
const test = require('node:test');
const { PlatformManageController } = require('../dist/platform/platform-manage.controller');
const { PLATFORM_ERRORS, unwrap } = require('../dist/platform/platform-write');

const admin = { userId: '11111111-1111-4111-8111-111111111111', role: 'superadmin' };
const KEY = '22222222-2222-4222-8222-222222222222';
const FACTORY = '33333333-3333-4333-8333-333333333333';
const AUTH_USER = '44444444-4444-4444-8444-444444444444';

function setup({ stored = null, found = [], invite } = {}) {
  const calls = { invite: [], add: [], suspend: [] };
  const repository = {
    lookup: async () => stored,
    findAuthUsers: async () => found,
    addMember: async (...args) => { calls.add.push(args); return { ok: true, userId: args[4], role: args[5], isActive: true, changed: true }; },
    setTenantActive: async (...args) => { calls.suspend.push(args); return { ok: true, isActive: false, changed: true }; },
  };
  const auth = { inviteByEmail: invite ?? (async (email) => { calls.invite.push(email); return AUTH_USER; }) };
  return { calls, controller: new PlatformManageController(repository, auth) };
}
const invitation = (extra = {}) => ({ factoryId: FACTORY, email: 'New@Example.invalid', role: 'admin', ...extra });
const withInvites = async (value, fn) => {
  const before = process.env.PLATFORM_INVITES_ENABLED;
  if (value === undefined) delete process.env.PLATFORM_INVITES_ENABLED; else process.env.PLATFORM_INVITES_ENABLED = value;
  try { await fn(); } finally { if (before === undefined) delete process.env.PLATFORM_INVITES_ENABLED; else process.env.PLATFORM_INVITES_ENABLED = before; }
};

test('missing or non-UUID Idempotency-Key is 400 \'Idempotency-Key tidak valid.\'', async () => {
  const { controller } = setup();
  for (const key of [undefined, '', 'abc']) await assert.rejects(() => controller.createTenant(admin, key, { name: 'PT Uji' }),
    { status: 400, message: 'Idempotency-Key tidak valid.' });
});

test('suspend without reason is 400 \'Alasan wajib diisi.\'', async () => {
  const { controller, calls } = setup();
  for (const body of [{}, { reason: '   ' }, undefined]) await assert.rejects(() => controller.suspendTenant(admin, KEY, FACTORY, body),
    { status: 400, message: 'Alasan wajib diisi.' });
  assert.equal(calls.suspend.length, 0);
  assert.deepEqual(await controller.suspendTenant(admin, KEY, FACTORY, { reason: ' hutang ' }), { isActive: false, changed: true });
  assert.equal(calls.suspend[0][5], 'hutang');
});

test('invalid email is 400 \'Email tidak valid.\'; invalid role is 400 \'Peran tidak valid.\'', async () => {
  const { controller } = setup();
  for (const email of [undefined, 'x', 'a@b']) await assert.rejects(() => controller.invite(admin, KEY, invitation({ email })),
    { status: 400, message: 'Email tidak valid.' });
  await assert.rejects(() => controller.invite(admin, KEY, invitation({ role: 'operator' })), { status: 400, message: 'Peran tidak valid.' });
});

test('invitation replay found by lookup returns stored response and never calls inviteByEmail', async () => {
  const { controller, calls } = setup({ stored: { ok: true, userId: AUTH_USER, role: 'admin', isActive: true, changed: true } });
  assert.deepEqual(await controller.invite(admin, KEY, invitation()), { userId: AUTH_USER, role: 'admin', isActive: true, inviteSent: false });
  assert.equal(calls.invite.length + calls.add.length, 0);
});

test('invitation for an existing auth user adds membership with inviteSent false and no invite call', async () => {
  await withInvites(undefined, async () => {
    const { controller, calls } = setup({ found: [AUTH_USER] });
    assert.deepEqual(await controller.invite(admin, KEY, invitation()), { userId: AUTH_USER, role: 'admin', isActive: true, inviteSent: false });
    assert.equal(calls.invite.length, 0);
    assert.equal(calls.add[0][3], FACTORY);
    assert.equal(calls.add[0][6], false);
  });
});

test('new email without PLATFORM_INVITES_ENABLED=true is 503', async () => {
  await withInvites('false', async () => {
    const { controller, calls } = setup();
    await assert.rejects(() => controller.invite(admin, KEY, invitation()),
      { status: 503, message: 'Pendaftaran akun baru belum diaktifkan. Gunakan akun Auth yang sudah ada.' });
    assert.equal(calls.invite.length + calls.add.length, 0);
  });
});

test('new email with invites enabled invites lowercased email and reports inviteSent true', async () => {
  await withInvites('true', async () => {
    const { controller, calls } = setup();
    assert.equal((await controller.invite(admin, KEY, invitation())).inviteSent, true);
    assert.deepEqual(calls.invite, ['new@example.invalid']);
    assert.equal(calls.add[0][6], true);
  });
});

test('inviteByEmail failure propagates 503 and add_member is never called', async () => {
  await withInvites('true', async () => {
    const err = Object.assign(new Error('x'), { status: 503 });
    const { controller, calls } = setup({ invite: async () => { throw err; } });
    await assert.rejects(() => controller.invite(admin, KEY, invitation()), err);
    assert.equal(calls.add.length, 0);
  });
});

test('two auth users for one email is 409 \'Akun ambigu. Periksa Supabase Auth.\'', async () => {
  const { controller } = setup({ found: [AUTH_USER, FACTORY] });
  await assert.rejects(() => controller.invite(admin, KEY, invitation()), { status: 409, message: 'Akun ambigu. Periksa Supabase Auth.' });
});

test('every PLATFORM_ERRORS code maps to its status and message', () => {
  const expected = { KEY_REUSED: [409, 'Idempotency-Key sudah dipakai untuk permintaan lain.'], TENANT_NOT_FOUND: [404, 'Tenant tidak ditemukan.'],
    FACTORY_NOT_FOUND: [404, 'Pabrik tidak ditemukan.'], MEMBER_NOT_FOUND: [404, 'Anggota tidak ditemukan pada pabrik ini.'],
    MEMBER_INACTIVE: [409, 'Anggota ini nonaktif. Aktifkan kembali dari daftar anggota.'],
    ROLE_CONFLICT: [409, 'Akun ini sudah terdaftar dengan peran lain di pabrik ini.'],
    PLATFORM_ADMIN: [409, 'Akun superadmin tidak boleh menjadi anggota pabrik.'], PLAN_NOT_FOUND: [404, 'Paket tidak ditemukan.'],
    PLAN_INACTIVE: [409, 'Paket tidak aktif.'], CODE_TAKEN: [409, 'Kode paket sudah dipakai.'],
    INVOICE_NOT_FOUND: [404, 'Tagihan tidak ditemukan.'], INVALID_TRANSITION: [409, 'Perubahan status tagihan tidak diizinkan.'],
    INVALID_SETTING: [400, 'Nilai pengaturan tidak valid.'],
    NOT_OWNER: [403, 'Hanya owner pabrik yang bisa mengatur akses support.'], GRANT_NOT_FOUND: [404, 'Izin tidak ditemukan.'],
    REQUEST_NOT_FOUND: [404, 'Permintaan tidak ditemukan.'], REQUEST_CLOSED: [409, 'Permintaan ini sudah dijawab atau kedaluwarsa.'],
    REQUEST_PENDING: [409, 'Masih ada permintaan yang menunggu jawaban owner.'] };
  assert.deepEqual(Object.keys(PLATFORM_ERRORS).sort(), Object.keys(expected).sort());
  for (const [code, [status, message]] of Object.entries(expected)) assert.throws(() => unwrap({ error: code }), { status, message });
  assert.deepEqual(unwrap({ ok: true }), { ok: true });
});
