const test = require('node:test');
const assert = require('node:assert/strict');
const {Client} = require('pg');
const {snapshotComponent} = require('../dist/production/snapshots');
const url = process.env.SNAPSHOT_TEST_DATABASE_URL;
test('snapshot component preserves cycles, donor links and factory/category isolation', {skip:!url}, async () => {
  const target = new URL(url);
  assert.ok(['127.0.0.1','localhost'].includes(target.hostname));
  assert.match(target.pathname,/^\/sobatnira_perf_/);
  const db = new Client({connectionString:url});
  await db.connect();
  const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
  try {
    await db.query('BEGIN');
    await db.query(`CREATE SCHEMA sobatnira;
      CREATE TABLE sobatnira.production_batches(id uuid,tenant_id uuid,factory_id uuid,lot_id uuid,is_synthetic boolean,status text);
      CREATE TABLE sobatnira.juice_reservations(batch_id uuid,tenant_id uuid,factory_id uuid,origin_lot_id uuid,state text);`);
    for (const [n,host,donor,factory,synthetic,status,state] of [
      [10,1,2,100,false,'approved','consumed'],[11,2,3,100,false,'approved','consumed'],
      [12,3,1,100,false,'approved','consumed'],[13,4,2,100,false,'approved','consumed'],
      [14,8,9,100,false,'approved','consumed'],[15,1,5,101,false,'approved','consumed'],
      [16,1,6,100,true,'approved','consumed'],[17,1,7,100,false,'draft','consumed'],
      [18,1,8,100,false,'approved','released']]) {
      await db.query('INSERT INTO sobatnira.production_batches VALUES($1,$2,$3,$4,$5,$6)',[id(n),id(200),id(factory),id(host),synthetic,status]);
      await db.query('INSERT INTO sobatnira.juice_reservations VALUES($1,$2,$3,$4,$5)',[id(n),id(200),id(factory),id(donor),state]);
    }
    const access={tenantId:id(200),factoryId:id(100)};
    for (const seed of [1,2,3,4]) assert.deepEqual(await snapshotComponent(db,access,id(seed),false),[1,2,3,4].map(id));
    assert.deepEqual(await snapshotComponent(db,access,id(99),false),[id(99)]);
    assert.deepEqual(await snapshotComponent(db,access,id(1),true),[1,6].map(id));
  } finally { await db.query('ROLLBACK'); await db.end(); }
});
