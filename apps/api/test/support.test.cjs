require('reflect-metadata');
const assert = require('node:assert/strict');
const test = require('node:test');
const { RequestMethod } = require('@nestjs/common');
const { ACCESS_POLICY } = require('../dist/auth/auth.decorators');
const { SupportOwnerController } = require('../dist/support/support-owner.controller');
const { SupportPlatformController } = require('../dist/support/support-platform.controller');
const { bindDatabasePrincipal, requestIdentity, verifiedUser } = require('../dist/auth/factory-principal');

const admin = { userId: '11111111-1111-4111-8111-111111111111', role: 'superadmin' };
const KEY = '22222222-2222-4222-8222-222222222222';
const FACTORY = '33333333-3333-4333-8333-333333333333';
const OTHER = '44444444-4444-4444-8444-444444444444';
const OWNER = '55555555-5555-4555-8555-555555555555';
const TENANT = '66666666-6666-4666-8666-666666666666';
const TASK = '77777777-7777-4777-8777-777777777777';
const owner = { userId: OWNER, tenantId: TENANT, tenantName: 't', factoryId: FACTORY, factoryName: 'f', role: 'owner' };

function setup({ open = { tenantId: TENANT, factoryId: FACTORY, ownerId: OWNER, grantId: KEY } } = {}) {
  const calls = [];
  const rec = (name, result) => async (...args) => { calls.push([name, args]); return typeof result === 'function' ? result(...args) : result; };
  const repository = {
    open: rec('open', open), status: rec('status', { active: null, requests: [] }), request: rec('request', { ok: true, requestId: KEY }),
    ownerState: rec('ownerState', { active: null, requests: [] }), ownerHistory: rec('ownerHistory', { items: [] }),
    grant: rec('grant', { ok: true, grantId: KEY }), revoke: rec('revoke', { ok: true, changed: true }), reject: rec('reject', { ok: true }),
  };
  const review = {
    list: rec('list', { items: [] }),
    detail: rec('detail', (_u, id) => ({ id, factory_id: id === TASK ? FACTORY : OTHER, actions: ['CORRECT', 'VALIDATE'] })),
    asset: rec('asset', (_u, task) => ({ factory_id: task === TASK ? FACTORY : OTHER, tenant_id: TENANT, object_key: 'k', sha256: 's', size_bytes: 1, mime_type: 'image/jpeg' })),
  };
  const batches = { productionReport: rec('productionReport', { lots: [] }), report: rec('report', { rows: [] }) };
  const media = { verifiedRead: rec('verifiedRead', Buffer.from('x')) };
  const variants = { render: async (_scope, _meta, _variant, read) => ({ bytes: await read(), mime: 'image/jpeg' }) };
  return {
    calls,
    platform: new SupportPlatformController(repository, review, batches, media, variants),
    owner: new SupportOwnerController(repository),
  };
}
const forbidden = { status: 403, message: 'Izin akses support tidak aktif.' };

test('every support read is GET, platform-only on support-access, and never cached', () => {
  const proto = SupportPlatformController.prototype;
  for (const name of ['status', 'notes', 'note', 'photo', 'productionReport', 'profitReport']) {
    assert.equal(Reflect.getMetadata('method', proto[name]), RequestMethod.GET, name);
    assert.deepEqual(Reflect.getMetadata(ACCESS_POLICY, proto[name]), { kind: 'platform', module: 'support-access' }, name);
  }
  for (const name of ['notes', 'note', 'photo', 'productionReport', 'profitReport']) {
    const headers = Reflect.getMetadata('__headers__', proto[name]) ?? [];
    assert.ok(headers.some((h) => h.name === 'Cache-Control' && h.value === 'private, no-store'), name);
  }
  const writes = Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor' && Reflect.getMetadata('method', proto[n]) !== undefined
    && Reflect.getMetadata('method', proto[n]) !== RequestMethod.GET);
  assert.deepEqual(writes, ['request']);
  assert.deepEqual(Reflect.getMetadata(ACCESS_POLICY, SupportOwnerController), { kind: 'factory', roles: ['owner'] });
});

test('no active grant is 403 and nothing is read', async () => {
  const { platform, calls } = setup({ open: null });
  await assert.rejects(() => platform.notes(admin, FACTORY, undefined, undefined), forbidden);
  await assert.rejects(() => platform.note(admin, FACTORY, TASK), forbidden);
  await assert.rejects(() => platform.photo(admin, FACTORY, TASK, KEY, {}), forbidden);
  await assert.rejects(() => platform.productionReport(admin, FACTORY, {}), forbidden);
  await assert.rejects(() => platform.profitReport(admin, FACTORY, {}), forbidden);
  assert.deepEqual(calls.map(([n]) => n), ['open', 'open', 'open', 'open', 'open']);
});

test('reads run as the granting owner and audit the source', async () => {
  const { platform, calls } = setup();
  await platform.notes(admin, FACTORY, 'PENDING_VALIDATION', '2');
  assert.deepEqual(calls[0], ['open', [admin.userId, FACTORY, 'notes', null]]);
  assert.deepEqual(calls[1], ['list', [OWNER, 'PENDING_VALIDATION', 2, 20, FACTORY]]);
  await platform.notes(admin, FACTORY, undefined, undefined);
  assert.deepEqual(calls[3][1].slice(0, 3), [OWNER, 'VALIDATED', 1]);
  const note = await platform.note(admin, FACTORY, TASK);
  assert.deepEqual(note.actions, []);
  assert.deepEqual(calls[4], ['open', [admin.userId, FACTORY, 'note', TASK]]);
  await platform.productionReport(admin, FACTORY, { from: 'x' });
  const access = calls.find(([n]) => n === 'productionReport')[1][0];
  assert.deepEqual({ userId: access.userId, tenantId: access.tenantId, factoryId: access.factoryId, role: access.role },
    { userId: OWNER, tenantId: TENANT, factoryId: FACTORY, role: 'owner' });
  await platform.profitReport(admin, FACTORY, {});
  assert.equal(calls.find(([n]) => n === 'report')[1][0].userId, OWNER);
  const file = await platform.photo(admin, FACTORY, TASK, KEY, {});
  assert.equal(file.getHeaders().type, 'image/jpeg');
  assert.deepEqual(calls.find(([n, a]) => n === 'open' && a[2] === 'photo')[1], [admin.userId, FACTORY, 'photo', `${TASK}/${KEY}`]);
});

test('the read is bound to the owner and this factory, not the superadmin', async () => {
  const { platform } = setup();
  let bound;
  const client = { query: async (sql, values) => {
    if (sql.includes('pg_backend_pid')) return { rows: [{ pid: 1, login: 'app', transaction: '1' }] };
    if (values) bound = JSON.parse(values[0]);
    return { rows: [] };
  } };
  platform.review.list = async () => { await bindDatabasePrincipal(client, '00'.repeat(32)); return { items: [] }; };
  await requestIdentity(async () => {
    verifiedUser(admin.userId);
    await platform.notes(admin, FACTORY, undefined, undefined);
  });
  assert.deepEqual({ kind: bound.kind, actor: bound.actor, factory: bound.factory }, { kind: 'user', actor: OWNER, factory: FACTORY });
});

test('a note or photo from another factory of the same owner is 404', async () => {
  const { platform, calls } = setup();
  await assert.rejects(() => platform.note(admin, FACTORY, OTHER), { status: 404, message: 'Nota tidak ditemukan.' });
  await assert.rejects(() => platform.photo(admin, FACTORY, OTHER, KEY, {}), { status: 404, message: 'Nota tidak ditemukan.' });
  assert.equal(calls.some(([n]) => n === 'verifiedRead'), false);
});

test('bad ids, reasons and keys are 400 before the database', async () => {
  const { platform, owner: ctl, calls } = setup();
  await assert.rejects(() => platform.notes(admin, 'x', undefined, undefined), { status: 400, message: 'ID tidak valid.' });
  await assert.rejects(() => platform.note(admin, FACTORY, 'x'), { status: 400, message: 'ID tidak valid.' });
  await assert.rejects(() => platform.request(admin, 'bad', FACTORY, { reason: 'x' }), { status: 400, message: 'Idempotency-Key tidak valid.' });
  await assert.rejects(() => platform.request(admin, KEY, FACTORY, { reason: '  ' }), { status: 400, message: 'Alasan wajib diisi.' });
  for (const duration of [undefined, '1d', 24, '24H']) {
    await assert.rejects(() => ctl.grant(owner, { duration }), { status: 400, message: 'Durasi tidak valid.' });
    await assert.rejects(() => ctl.approve(owner, KEY, { duration }), { status: 400, message: 'Durasi tidak valid.' });
  }
  await assert.rejects(() => ctl.revoke(owner, 'x'), { status: 400, message: 'ID tidak valid.' });
  assert.equal(calls.length, 0);
});

test('superadmin request is hashed and idempotent; owner routes pass the verified owner', async () => {
  const { platform, owner: ctl, calls } = setup();
  assert.deepEqual(await platform.request(admin, KEY, FACTORY, { reason: ' Bantu cek nota ' }), { ok: true, requestId: KEY });
  const [, [actor, key, hash, factory, reason]] = calls[0];
  assert.deepEqual([actor, key, factory, reason], [admin.userId, KEY, FACTORY, 'Bantu cek nota']);
  assert.match(hash, /^[a-f0-9]{64}$/);
  await ctl.grant(owner, { duration: '7d' });
  assert.deepEqual(calls[1], ['grant', [OWNER, TENANT, FACTORY, '7d', null]]);
  await ctl.approve(owner, KEY, { duration: '24h' });
  assert.deepEqual(calls[2], ['grant', [OWNER, TENANT, FACTORY, '24h', KEY]]);
  await ctl.reject(owner, KEY);
  await ctl.revoke(owner, KEY);
  assert.deepEqual(calls.slice(3).map(([n, a]) => [n, a]), [['reject', [OWNER, TENANT, FACTORY, KEY]], ['revoke', [OWNER, TENANT, FACTORY, KEY]]]);
});

test('owner write errors map through PLATFORM_ERRORS', async () => {
  const { owner: ctl } = setup();
  const repo = { grant: async () => ({ error: 'REQUEST_CLOSED' }), reject: async () => ({ error: 'NOT_OWNER' }) };
  const c = new SupportOwnerController(repo);
  await assert.rejects(() => c.approve(owner, KEY, { duration: '24h' }), { status: 409, message: 'Permintaan ini sudah dijawab atau kedaluwarsa.' });
  await assert.rejects(() => c.reject(owner, KEY), { status: 403, message: 'Hanya owner pabrik yang bisa mengatur akses support.' });
  assert.ok(ctl);
});
