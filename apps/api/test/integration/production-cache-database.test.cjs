const test=require('node:test'),assert=require('node:assert/strict');
const {intakeFixture}=require('./intake-fixture.cjs');
const {redisFixture}=require('../helpers/redis-fixture.cjs');
const {CatalogCache}=require('../../dist/cache/catalog-cache');
const {randomUUID}=require('node:crypto');
test('production cache invalidates atomically for master and target changes',async()=>{
 assert.ok(process.env.TEST_DATABASE_URL && ['localhost','127.0.0.1'].includes(new URL(process.env.TEST_DATABASE_URL).hostname));
 const redis=await redisFixture(); const f=await intakeFixture(false,{PRODUCTION_CACHE_ENABLED:'true',REDIS_URL:redis.url});
 try{
  const a={userId:f.ids.admin,tenantId:f.ids.tenant,factoryId:f.ids.factory,role:'admin'};
  const cache=f.app.get(CatalogCache),valid=v=>!!v && Array.isArray(v.items);let loads=0;
  const read=()=>cache.production(a,'test',{},async()=>({items:[++loads]}),valid);
  await read();await read();assert.equal(loads,1);
  const version=async()=> (await f.client.query("SELECT generation FROM sobatnira.catalog_cache_versions WHERE tenant_id=$1 AND catalog='production_reads'",[f.ids.tenant])).rows[0].generation;
  const old=await version();
  await f.client.query('SAVEPOINT change');
  await f.client.query("INSERT INTO sobatnira.owner_targets(tenant_id,factory_id,metric,value,updated_by) VALUES($1,$2,'rendemen',8,$3)",[f.ids.tenant,f.ids.factory,f.ids.admin]);
  assert.notEqual(await version(),old);await read();assert.equal(loads,2);
  await f.client.query('ROLLBACK TO SAVEPOINT change');assert.equal(await version(),old);
  await read();assert.equal(loads,2);
  await f.client.query("INSERT INTO sobatnira.production_master_versions(tenant_id,factory_id,kind,code,version,name,active,actor_id,reason) VALUES($1,$2,'grade','CACHE',1,'Cache grade',true,$3,'Synthetic')",[f.ids.tenant,f.ids.factory,f.ids.admin]);
  await read();assert.equal(loads,3);
  const other=(await f.request(f.otherRoot+'/production/masters')).body;
  assert.ok(!other.items.some(i=>i.code==='CACHE'));
  const first=await f.request(f.root+'/production/masters');assert.equal(first.status,200);
  await f.request(f.root+'/production/masters');assert.ok(cache.statistics().hit>0);
 }finally{await f.close();await redis.close();}
});
