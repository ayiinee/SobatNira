const assert = require('node:assert/strict');
const test = require('node:test');
const { resetTransactions, seededUsers } = require('../scripts/staging-reset.cjs');
const { StagingTargetError } = require('../scripts/staging-target.cjs');
const { STAGING_MARKER, EMAILS } = require('../scripts/seed-staging.cjs');

// Fake pg client: answers catalog queries by keyword and records every statement.
function fakeClient({ triggers = [], users = {} } = {}) {
  const sql = [];
  return { sql, async query(text, values) {
    sql.push(text);
    if (text.includes('FROM pg_class c JOIN pg_namespace')) return { rows: [{ name: 'sobatnira.ai_execution_events' }, { name: 'sobatnira.lots' }] };
    if (text.includes('FROM pg_constraint')) return { rows: [] };
    if (text.includes('FROM pg_trigger')) return { rows: triggers };
    if (text.includes('FROM auth.users')) return { rows: users[values[0]] ? [users[values[0]]] : [] };
    return { rows: [], rowCount: 0 };
  } };
}

test('reset lifts the append-only AI ledger trigger only around TRUNCATE', async () => {
  const client = fakeClient({ triggers: [{ tbl: 'sobatnira.ai_execution_events', name: 'ai_execution_events_immutable' }] });
  await resetTransactions(client);
  const at = (needle) => client.sql.findIndex((s) => s.includes(needle));
  assert.ok(at('DISABLE TRIGGER ai_execution_events_immutable') >= 0);
  assert.ok(at('DISABLE TRIGGER') < at('TRUNCATE sobatnira.'));
  assert.ok(at('ENABLE TRIGGER ai_execution_events_immutable') > at('TRUNCATE sobatnira.'));
});

test('reset refuses unknown BEFORE TRUNCATE triggers with a clear message', async () => {
  const client = fakeClient({ triggers: [{ tbl: 'sobatnira.lots', name: 'lots_guard' }] });
  await assert.rejects(resetTransactions(client), (error) => error instanceof StagingTargetError && /lots_guard/.test(error.message));
  assert.ok(!client.sql.some((s) => s.startsWith('TRUNCATE')));
});

test('reset only reuses accounts created by the staging seeder', async () => {
  const seeded = (id) => ({ id, raw_app_meta_data: { sobatnira_seed: STAGING_MARKER } });
  const users = { [EMAILS.admin]: seeded('a'), [EMAILS.owner]: seeded('o'), [EMAILS.superadmin]: { id: 's', raw_app_meta_data: {} } };
  await assert.rejects(seededUsers(fakeClient({ users })), /sudah dipakai akun lain/);
  users[EMAILS.superadmin] = seeded('s');
  assert.deepEqual(await seededUsers(fakeClient({ users })), { admin: 'a', owner: 'o', superadmin: 's' });
});
