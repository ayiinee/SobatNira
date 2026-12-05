const A=require('node:assert/strict');
const test=require('node:test');
const {execFileSync,spawnSync}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {resolve,join}=require('node:path');
const {tmpdir}=require('node:os');
const {readFileSync,unlinkSync}=require('node:fs');
const {setTimeout:delay}=require('node:timers/promises');
const {Client}=require('pg');
const {applyMigrations,MigrationCompatibilityError}=require('../../dist/database/migrations');
const {businessMigrationSources,migrationChecksum,ocrMigrationFiles,ocrMigrationSource}=require('../../dist/database/migration-sources');
const {inspectCutover}=require('../../dist/database/cutover-preflight');
const {Database}=require('../../dist/documents/database');

const origin=process.env.TEST_DATABASE_URL;
const root=resolve(__dirname,'../../../..');
const qa='ff87f0ebe7849cb2db70839941d3db3b97b9719b';
const migrationRoot='apps/api/migrations/';
const release='024_production_snapshot_lot_lookup.sql';
const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'});
const businessLedger='sobatnira._migrations', ocrLedger='public.sobatnira_migrations';
const ledger=async (db,table)=>(await db.query(`SELECT *, applied_at::text FROM ${table} ORDER BY name`)).rows;

function qaMigrations(isOcr) {
  const directory=isOcr?migrationRoot+'ocr/':migrationRoot;
  return git('ls-tree','-r','--name-only',qa,'--',directory).trim().split(/\r?\n/)
    .map(path=>path.slice(directory.length)).filter(name=>/^\d+_[a-z0-9_]+\.sql$/.test(name)).sort().map(name=>{
      const sql=git('show',qa+':'+directory+name);
      return {name,sql,checksum:migrationChecksum(sql)};
    });
}

async function applyQa(db,business,ocr) {
  await db.query('BEGIN');
  try {
    await db.query(`CREATE SCHEMA sobatnira;
      CREATE TABLE ${businessLedger}(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE ${ocrLedger}(name text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())`);
    for(const file of business) {
      await db.query(file.sql);
      await db.query(`INSERT INTO ${businessLedger}(name,checksum) VALUES($1,$2)`,[file.name,file.checksum]);
    }
    for(const file of ocr) {
      await db.query(file.sql);
      await db.query(`INSERT INTO ${ocrLedger}(name) VALUES($1)`,[file.name]);
    }
    await db.query('COMMIT');
  } catch(error) {await db.query('ROLLBACK');throw error;}
}

async function interruptQuery(tx,control) {
  const {rows:[{pid}]}=await tx.query('SELECT pg_backend_pid() AS pid');
  const cancelled=A.rejects(tx.query('SELECT pg_sleep(10)'),{code:'57014'});
  cancelled.catch(()=>{});
  for(let attempt=0;attempt<60;attempt++) {
    const {rowCount}=await control.query("SELECT 1 FROM pg_stat_activity WHERE pid=$1 AND wait_event='PgSleep'",[pid]);
    if(rowCount) {
      A.equal((await control.query('SELECT pg_cancel_backend($1) AS ok',[pid])).rows[0].ok,true);
      await cancelled;
      throw Object.assign(new Error('Synthetic migration statement cancellation'),{code:'57014'});
    }
    await delay(25);
  }
  await cancelled;
}

const instrument=(tx,control,matches)=>({async query(sql,params) {
  if(typeof sql==='string' && matches(sql)) await interruptQuery(tx,control);
  return tx.query(sql,params);
}});

// Needs the PR-05F harness database (pinned PostgreSQL 17.12 and full Git history), not a CI service container.
test('controlled cutover uses the actual QA histories and rolls back interrupted runner transactions',
  {skip:!origin || !/\/sobatnira_pr05f_[a-f0-9]+$/.test(new URL(origin).pathname),timeout:90000},async t=>{
    const url=new URL(origin);
    A.equal(url.hostname,'127.0.0.1');
    A.equal(url.search,'');
    A.match(url.pathname,/^\/sobatnira_pr05f_[a-f0-9]+$/);
    const admin=new Client({connectionString:url.href}); await admin.connect();
    try {
      const [{host,version}]=(await admin.query("SELECT host(inet_server_addr()) AS host,current_setting('server_version_num') AS version")).rows;
      A.equal(host,'127.0.0.1'); A.equal(version,'170012');
      const actualBusiness=qaMigrations(false), actualOcr=qaMigrations(true);
      A.equal(actualBusiness.length,27); A.equal(actualOcr.length,8);
      const currentBusiness=businessMigrationSources(), currentOcr=await Promise.all((await ocrMigrationFiles()).map(ocrMigrationSource));
      for(const file of actualOcr) A.equal(currentOcr.find(row=>row.name===file.name)?.checksum,file.checksum,file.name);
      for(const file of actualBusiness.slice(0,-1)) A.equal(currentBusiness.find(row=>row.name===file.name)?.checksum,file.checksum,file.name);
      const release024=currentBusiness.find(row=>row.name===release);

      async function fixture(run) {
        const name='sobatnira_preflight_f7_'+randomUUID().replaceAll('-','').slice(0,16);
        const target=new URL(url.href); target.pathname='/'+name;
        await admin.query('CREATE DATABASE '+name);
        const db=new Client({connectionString:target.href}), control=new Client({connectionString:target.href});
        const original=process.env.DATABASE_URL;
        process.env.DATABASE_URL=target.href;
        const ocr=new Database();
        try {
          await db.connect(); await control.connect();
          await db.query(`CREATE SCHEMA auth;
            CREATE TABLE auth.users(id uuid PRIMARY KEY,aud text,role text,email text,created_at timestamptz,updated_at timestamptz)`);
          await run(db,control,ocr,name);
        } finally {
          if(original===undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL=original;
          await ocr.onModuleDestroy(); await db.end(); await control.end();
          await admin.query('DROP DATABASE '+name);
        }
      }

      await t.test('actual QA business index collision and pre-checksum OCR history',()=>fixture(async(db,control,ocr,name)=>{
        await applyQa(db,actualBusiness,actualOcr);
        const readIndex=async()=>(await db.query(`SELECT c.oid::text,pg_relation_filenode(c.oid)::text AS filenode,
          pg_get_indexdef(c.oid) AS definition FROM pg_class c
          WHERE c.oid='sobatnira.production_snapshots_lot_latest_idx'::regclass`)).rows[0];
        const originalIndex=await readIndex();
        const businessBefore=await ledger(db,businessLedger), ocrBefore=await ledger(db,ocrLedger);
        const started=await inspectCutover(db,name,'fixture');
        A.equal(started.status,'BLOCKED');
        A.equal(started.index,'MATCH');
        A.ok(started.findings.includes('ocr_ledger_checksum_column'));
        await A.rejects(db.query(release024.sql),{code:'42P07'});

        await A.rejects(applyMigrations(instrument(db,control,sql=>sql.startsWith('LOCK TABLE sobatnira.production_calculation_snapshots'))),{code:'57014'});
        A.deepEqual(await ledger(db,businessLedger),businessBefore);
        A.equal((await db.query("SELECT to_regclass('sobatnira.production_batch_corrections') v")).rows[0].v,null);
        A.ok((await applyMigrations(db)).includes(release));
        A.deepEqual(await readIndex(),originalIndex);
        const current=await ledger(db,businessLedger);
        A.deepEqual(current.filter(row=>businessBefore.some(old=>old.name===row.name)),businessBefore);
        A.equal(current.find(row=>row.name===release).checksum,release024.checksum);
        A.deepEqual(await applyMigrations(db),[]);
        await A.rejects(ocr.migrate(),/reviewed checksum baseline/);
        A.deepEqual(await ledger(db,ocrLedger),ocrBefore);
        const transaction=ocr.transaction.bind(ocr);
        ocr.transaction=work=>transaction(tx=>work(instrument(tx,control,sql=>sql.startsWith('CREATE TABLE review_push_installations'))));
        await A.rejects(ocr.migrate(true),{code:'57014'});
        ocr.transaction=transaction;
        A.deepEqual(await ledger(db,ocrLedger),ocrBefore);
        A.equal((await db.query("SELECT to_regclass('public.media_uploads') v")).rows[0].v,null);
        await ocr.migrate(true);
        const finished=await ledger(db,ocrLedger);
        A.deepEqual(finished.map(({name,checksum})=>({name,checksum})),currentOcr.map(({name,checksum})=>({name,checksum})));
        A.deepEqual(finished.filter(row=>ocrBefore.some(old=>row.name===old.name)).map(({name,applied_at})=>({name,applied_at})),ocrBefore);
        await ocr.migrate();
        A.deepEqual(await ledger(db,ocrLedger),finished);
        A.deepEqual(await ledger(db,businessLedger),current);
        const ready=await inspectCutover(db,name,'fixture');
        A.equal(ready.status,'PASS');
        A.equal(ready.migrationStatus,'WARN');
        A.deepEqual(ready.pending,{business:0,ocr:0});
        const out=join(tmpdir(),'sobatnira-cutover-'+randomUUID()+'.json');
        try {
          const result=spawnSync(process.execPath,[resolve(__dirname,'../../dist/database/cutover-preflight.js'),
            '--target','fixture','--json',out],{encoding:'utf8',
            env:{...process.env,SOBATNIRA_PREFLIGHT_DATABASE_URL:process.env.DATABASE_URL}});
          A.equal(result.status,2);
          A.equal(result.stdout.trim(),'BLOCKED');
          const raw=readFileSync(out,'utf8'), report=JSON.parse(raw);
          A.equal(report.databaseStatus,'PASS');
          A.equal(report.processInventory,'NOT_RUN');
          A.equal(report.operationalApproval,'NOT_RUN');
          A.equal(report.readOnly,true);
          A.ok(!raw.includes('postgres://') && !raw.includes(name));
        } finally {
          try { unlinkSync(out); } catch(error) { if(error.code!=='ENOENT') throw error; }
        }
      }));

      await t.test('same-name table blocks compatibility and preserves both original ledgers',()=>fixture(async(db,_control,_ocr,name)=>{
        await applyQa(db,actualBusiness.slice(0,-1),actualOcr);
        await db.query('CREATE TABLE sobatnira.production_snapshots_lot_latest_idx (fixture int)');
        const businessBefore=await ledger(db,businessLedger), ocrBefore=await ledger(db,ocrLedger);
        await A.rejects(applyMigrations(db),MigrationCompatibilityError);
        A.deepEqual(await ledger(db,businessLedger),businessBefore);
        A.deepEqual(await ledger(db,ocrLedger),ocrBefore);
        A.equal((await inspectCutover(db,name,'fixture')).index,'CONFLICT');
      }));
    } finally { await admin.end(); }
  });
