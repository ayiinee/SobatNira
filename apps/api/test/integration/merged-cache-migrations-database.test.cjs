const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');const {Client}=require('pg');
const {applyMigrations}=require('../../dist/database/migrations');
const {businessMigrationSources,ocrMigrationFiles,ocrMigrationSource}=require('../../dist/database/migration-sources');
const {Database}=require('../../dist/documents/database');
for(const upgrade of [false,true]) test(`merged migrations preserve released cache history: upgrade=${upgrade}`,async()=>{
 const target=new URL(process.env.TEST_DATABASE_URL||'');
 assert.ok(['localhost','127.0.0.1'].includes(target.hostname));
 assert.match(target.pathname,/^\/sobatnira_perf_/);
 const name='sobatnira_merge_test_'+randomUUID().replaceAll('-','');
 const admin=new Client({connectionString:target.href});await admin.connect();
 let client,worker;
 try{
  await admin.query('CREATE DATABASE '+name);target.pathname='/'+name;
  client=new Client({connectionString:target.href});await client.connect();
  await client.query(`CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY,aud text,role text,email text,created_at timestamptz,updated_at timestamptz)`);
  let oldBusiness,oldOcr;
  const ledger=async table=>(await client.query(`SELECT name,checksum,applied_at::text FROM ${table} ORDER BY name`)).rows;
  if(upgrade){
   await client.query(`BEGIN; CREATE SCHEMA sobatnira; CREATE TABLE sobatnira._migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE public.sobatnira_migrations(name text PRIMARY KEY,checksum text,applied_at timestamptz NOT NULL DEFAULT now())`);
   for(const source of businessMigrationSources().filter(s=>s.name<'045_'||s.name==='045_production_read_cache.sql')){
    await client.query(source.sql);await client.query('INSERT INTO sobatnira._migrations(name,checksum) VALUES($1,$2)',[source.name,source.checksum]);
   }
   for(const name of (await ocrMigrationFiles()).filter(n=>n<'016_'||n==='016_production_read_cache.sql')){
    const source=await ocrMigrationSource(name);await client.query(source.sql);
    await client.query('INSERT INTO public.sobatnira_migrations(name,checksum) VALUES($1,$2)',[name,source.checksum]);
   }
   await client.query('COMMIT');oldBusiness=await ledger('sobatnira._migrations');oldOcr=await ledger('public.sobatnira_migrations');
  }
  await applyMigrations(client);
  worker=new Database({postgres:{url:target.href},timeoutMs:30000});
  await worker.migrate();await worker.assertMigrationsApplied();
  if(upgrade)for(const [table,old] of [['sobatnira._migrations',oldBusiness],['public.sobatnira_migrations',oldOcr]]){
   const names=new Set(old.map(r=>r.name));assert.deepEqual((await ledger(table)).filter(r=>names.has(r.name)),old);
  }
  const business=await ledger('sobatnira._migrations'),ocr=await ledger('public.sobatnira_migrations');
  assert.deepEqual(await applyMigrations(client),[]);await worker.migrate();
  assert.deepEqual(await ledger('sobatnira._migrations'),business);assert.deepEqual(await ledger('public.sobatnira_migrations'),ocr);
  assert.equal((await client.query("SELECT count(*)::int AS n FROM pg_trigger WHERE tgname LIKE 'production_read_%'")).rows[0].n,68);
  assert.ok((await client.query("SELECT to_regclass('public.kloter_codes') IS NOT NULL AS present")).rows[0].present);
 }finally{
  await worker?.onModuleDestroy();await client?.end();
  assert.match(name,/^sobatnira_merge_test_[a-f0-9]{32}$/);
  await admin.query('DROP DATABASE IF EXISTS '+name);await admin.end();
 }
});
