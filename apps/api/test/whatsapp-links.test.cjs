const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const { ADMIN, OWNER, rolesFixture } = require('./helpers/whatsapp-flow.cjs');

const options = { skip: !process.env.TEST_DATABASE_URL };

async function fixture(t) {
  process.env.WHATSAPP_BOT_PHONE = '+12025550199';
  t.after(() => { delete process.env.WHATSAPP_BOT_PHONE; });
  return rolesFixture(t);
}
const issue = (f, as, phone) => f.api('whatsapp-link', { as, method: 'POST', body: { phone } });
const refused = status => error => error.getStatus() === status;

test('an admin links once and stays linked', options, async t => {
  const f = await fixture(t);
  const { status, body } = await issue(f, 'reviewer', ADMIN);
  assert.equal(status, 201, JSON.stringify(body));
  assert.equal(body.url, `https://wa.me/12025550199?text=SAMBUNG%20${body.code}`);
  assert.equal((await f.api('whatsapp-link')).body.connected, false);
  assert.deepEqual(await f.links.forPhone(ADMIN), []);

  const link = await f.links.connect(ADMIN, body.code.toLowerCase());
  assert.deepEqual([link.role, link.userId, link.phone, link.muted, link.quiet],
    ['admin', f.reviewer, ADMIN, [], { start: '22:30', end: '05:30' }]);
  await f.admin.query(`UPDATE sobatnira.whatsapp_links SET created_at=created_at-interval '40 days',
    code_expires_at=code_expires_at-interval '40 days', bound_at=bound_at-interval '40 days' WHERE id=$1`, [link.id]);
  assert.deepEqual((await f.links.forPhone(ADMIN)).map(item => [item.id, item.role]), [[link.id, 'admin']]);
  const mine = (await f.api('whatsapp-link')).body;
  assert.deepEqual([mine.connected, mine.phone, mine.kinds.includes('NOTE_OLD'), mine.kinds.includes('LOT_DONE')], [true, ADMIN, true, false]);
  assert.equal((await f.api('whatsapp-link', { as: 'owner' })).body.connected, false);
  const platformKinds = body => ['QUOTA', 'SUPPORT'].map(kind => body.kinds.includes(kind));
  assert.deepEqual([platformKinds(mine), platformKinds((await f.api('whatsapp-link', { as: 'owner' })).body)], [[false, false], [true, true]]);

  await f.links.disconnect(ADMIN);
  assert.deepEqual(await f.links.forPhone(ADMIN), []);
});

test('a code works once, for ten minutes and only from its phone', options, async t => {
  const f = await fixture(t);
  const first = (await issue(f, 'owner', OWNER)).body;
  await assert.rejects(f.links.connect(ADMIN, first.code), refused(403));
  await f.links.connect(OWNER, first.code);
  await assert.rejects(f.links.connect(OWNER, first.code), refused(403));
  const second = (await issue(f, 'owner', OWNER)).body;
  assert.ok(Math.abs(new Date(second.expires_at) - Date.now() - 600_000) < 30_000);
  await f.admin.query("UPDATE sobatnira.whatsapp_links SET code_expires_at=now()-interval '1 second' WHERE bound_at IS NULL AND factory_id=$1", [f.factory]);
  await assert.rejects(f.links.connect(OWNER, second.code), refused(403));
  assert.equal((await issue(f, 'owner', '08123')).status, 400);
});

test('one number belongs to one account', options, async t => {
  const f = await fixture(t);
  await f.links.connect(OWNER, (await issue(f, 'owner', OWNER)).body.code);
  const other = (await issue(f, 'reviewer', OWNER)).body;
  await assert.rejects(f.links.connect(OWNER, other.code), refused(409));
  assert.deepEqual((await f.links.forPhone(OWNER)).map(link => link.role), ['owner']);
});

test('a new number replaces the old one and keeps the preferences', options, async t => {
  const f = await fixture(t);
  await f.links.connect(OWNER, (await issue(f, 'owner', OWNER)).body.code);
  await f.api('whatsapp-link', { as: 'owner', method: 'PATCH', body: { muted: ['COOKING'], quiet: null } });
  const moved = await f.links.connect(ADMIN, (await issue(f, 'owner', ADMIN)).body.code);
  assert.deepEqual([moved.muted, moved.quiet], [['COOKING'], null]);
  assert.deepEqual(await f.links.forPhone(OWNER), []);
});

test('deactivating the member stops access at once', options, async t => {
  const f = await fixture(t);
  const link = await f.links.connect(ADMIN, (await issue(f, 'reviewer', ADMIN)).body.code);
  await f.admin.query('UPDATE sobatnira.factory_memberships SET is_active=false WHERE user_id=$1', [f.reviewer]);
  assert.deepEqual(await f.links.forPhone(ADMIN), []);
  assert.equal(await f.links.active(link.id), undefined);
  await f.admin.query('SELECT sobatnira.revoke_factory_employee_channels($1,$2,$3,$4)', [f.tenant, f.factory, f.owner, f.reviewer]);
  const { rows: [row] } = await f.admin.query('SELECT revoked_at FROM sobatnira.whatsapp_links WHERE id=$1', [link.id]);
  assert.ok(row.revoked_at);
});

test('preferences are checked', options, async t => {
  const f = await fixture(t);
  const change = body => f.api('whatsapp-link', { as: 'owner', method: 'PATCH', body });
  assert.equal((await change({ muted: [] })).status, 404);
  await f.links.connect(OWNER, (await issue(f, 'owner', OWNER)).body.code);
  assert.equal((await change({ quiet: { start: '22:30', end: '22:30' } })).status, 400);
  assert.equal((await change({ quiet: { start: '24:00', end: '05:00' } })).status, 400);
  assert.equal((await change({ muted: ['GOSSIP'] })).status, 400);
  assert.equal((await change({ muted: 'TRUCK_IN' })).status, 400);
  assert.equal((await change({ muted: ['TRUCK_IN'] })).status, 200);
  assert.equal((await change({ quiet: { start: '21:00', end: '08:00' } })).status, 200);
  const [link] = await f.links.forPhone(OWNER);
  assert.deepEqual([link.muted, link.quiet], [['TRUCK_IN'], { start: '21:00', end: '08:00' }]);
  assert.equal((await f.api('whatsapp-link', { as: 'owner', method: 'DELETE' })).status, 200);
  assert.deepEqual(await f.links.forPhone(OWNER), []);
});

test('the chosen factory comes first', options, async t => {
  const f = await fixture(t);
  const second = randomUUID();
  await f.admin.query("INSERT INTO sobatnira.factories(id,tenant_id,name) VALUES ($1,$2,'Synthetic second')", [second, f.tenant]);
  await f.admin.query("INSERT INTO sobatnira.factory_memberships(tenant_id,factory_id,user_id,role) VALUES ($1,$2,$3,'owner')", [f.tenant, second, f.owner]);
  await f.links.connect(OWNER, (await issue(f, 'owner', OWNER)).body.code);
  const other = await f.api('whatsapp-link', { as: 'owner', method: 'POST', body: { phone: OWNER }, at: second });
  await f.links.connect(OWNER, other.body.code);
  await f.links.choose(OWNER, f.factory);
  assert.deepEqual((await f.links.forPhone(OWNER)).map(link => link.factoryId), [f.factory, second]);
  await f.links.choose(OWNER, second);
  assert.deepEqual((await f.links.forPhone(OWNER)).map(link => link.factoryId), [second, f.factory]);
});

test('the stored phone is not readable', options, async t => {
  const f = await fixture(t);
  await f.links.connect(OWNER, (await issue(f, 'owner', OWNER)).body.code);
  const { rows } = await f.admin.query('SELECT l::text AS row FROM sobatnira.whatsapp_links l WHERE factory_id=$1', [f.factory]);
  assert.equal(rows.length, 1);
  assert.ok(!rows[0].row.includes('2025550111'));
});

test('flag off refuses every route', options, async t => {
  const f = await fixture(t);
  delete process.env.WHATSAPP_ROLES_ENABLED;
  for (const [method, body] of [['GET'], ['POST', { phone: OWNER }], ['PATCH', { muted: [] }], ['DELETE']]) {
    assert.equal((await f.api('whatsapp-link', { as: 'owner', method, body })).status, 503, method);
  }
});

test('after the bridge token changes everyone connects again, and nothing else breaks', options, async t => {
  const f = await rolesFixture(t);
  await f.link('owner', OWNER);
  const token = process.env.WHATSAPP_ADAPTER_INTERNAL_TOKEN;
  t.after(() => { process.env.WHATSAPP_ADAPTER_INTERNAL_TOKEN = token; });
  process.env.WHATSAPP_ADAPTER_INTERNAL_TOKEN = 'another-synthetic-token-0000000000000';
  assert.deepEqual(await f.asAdapter(() => f.links.all()), []);
  assert.equal((await f.api('whatsapp-link', { as: 'owner' })).body.connected, false);
  await f.link('owner', OWNER);
  assert.deepEqual((await f.asAdapter(() => f.links.all())).map(link => link.phone), [OWNER]);
});
