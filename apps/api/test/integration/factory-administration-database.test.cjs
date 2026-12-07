const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { createHash } = require('node:crypto');
const { intakeFixture } = require('./intake-fixture.cjs');

test('owner updates factory profile and admin access within its scope', async () => {
  const fixture = await intakeFixture();
  const { client, root, siblingRoot, ids } = fixture;
  const owner = (path, method = 'GET', body) => fixture.request(path, method, body, 'fixture-owner');
  try {
    const profile = { version: 1, displayCode: 'PG-A', branchName: 'Cabang Uji', supportPhone: '+12025550101' };
    assert.equal((await fixture.request(root + '/profile', 'PATCH', profile)).status, 403);
    const updated = await owner(root + '/profile', 'PATCH', profile);
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    assert.equal(updated.body.version, 2);
    assert.equal((await fixture.request(root)).body.supportPhone, profile.supportPhone);
    assert.equal((await owner(root + '/profile', 'PATCH', profile)).status, 409);
    assert.equal((await fixture.request(siblingRoot)).body.supportPhone, null);

    const newAdmin = randomUUID();
    const email = 'new-admin@example.invalid';
    await client.query("INSERT INTO auth.users(id,aud,role,email) VALUES($1,'authenticated','authenticated',$2)", [newAdmin, email]);
    const add = await owner(root + '/memberships/admin', 'POST', { email });
    assert.equal(add.status, 201, JSON.stringify(add.body));
    assert.deepEqual(add.body, { userId: newAdmin, role: 'admin', isActive: true, inviteSent: false });
    assert.equal((await owner(root + '/memberships/admin', 'POST', { email })).status, 201);
    const target = root + '/memberships/' + ids.admin;
    for (const factory of [ids.factory, ids.siblingFactory]) {
      await client.query(`INSERT INTO sobatnira.owner_agent_sessions
        (tenant_id,factory_id,user_id,phone_digest,code_digest,expires_at)
        VALUES ($1,$2,$3,$4,$5,clock_timestamp()+interval '1 hour')`,
      [ids.tenant, factory, ids.admin, 'b'.repeat(64), createHash('sha256').update(factory).digest('hex')]);
    }
    assert.equal((await fixture.request(target, 'PATCH', { isActive: false })).status, 403);
    assert.equal((await owner(root + '/memberships/' + ids.owner, 'PATCH', { isActive: false })).status, 404);
    assert.equal((await owner(target, 'PATCH', { isActive: false })).status, 200);
    const sessions = await client.query(`SELECT factory_id,revoked_at IS NOT NULL AS revoked
      FROM sobatnira.owner_agent_sessions WHERE user_id=$1`, [ids.admin]);
    assert.equal(sessions.rows.find(row => row.factory_id === ids.factory)?.revoked, true);
    assert.equal(sessions.rows.find(row => row.factory_id === ids.siblingFactory)?.revoked, false);
    assert.equal((await fixture.request(root)).status, 403);
    assert.equal((await fixture.request(siblingRoot)).status, 200);
    assert.equal((await owner(target, 'PATCH', { isActive: true })).status, 200);
    assert.equal((await fixture.request(root)).status, 200);
    const audit = await client.query('SELECT action FROM sobatnira.factory_admin_events WHERE factory_id=$1 ORDER BY id', [ids.factory]);
    assert.deepEqual(audit.rows.map(row => row.action), [
      'profile_updated', 'admin_added', 'admin_deactivated', 'admin_activated',
    ]);
  } finally {
    await fixture.close();
  }
});
