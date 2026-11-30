const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {readFile,writeFile}=require('node:fs/promises');
const {createServer}=require('node:http');
const {once}=require('node:events');
const {join,resolve,dirname,basename}=require('node:path');
const {provision,roles,login}=require('./fixture-authorities.cjs');
const {isolate}=require('../pr05f5/fixture-isolation.cjs');
const isolated=process.argv.includes('--isolation');

const api=resolve(__dirname,'../../apps/api');
const {Client}=require(join(api,'node_modules/pg'));
const {applyMigrations}=require(join(api,'dist/database/migrations'));
const {createApplication}=require(join(api,'dist/application'));
const {DatabaseService}=require(join(api,'dist/database/database.service'));
const {assertDatabaseAuthority}=require(join(api,'dist/database/database-authority'));
const {Database,OcrWorkerDatabase}=require(join(api,'dist/documents/database'));
const {TruckIntake}=require(join(api,'dist/documents/truck-intake'));
const {MillingRepository}=require(join(api,'dist/milling/milling.repository'));
const {asFactoryUser,bindDatabasePrincipal}=require(join(api,'dist/auth/factory-principal'));

const evidence={checks:[]};
function pass(name,result={}) {
  evidence.checks.push({name,status:'PASS',...result});
  console.log('PASS '+name);
}

async function run(db,connections,application,origin,ids,key) {
  const [runtime,ocr,reporting]=connections;
  const [tenant,factory,foreignTenant,foreignFactory,admin,owner,lot,supplier]=ids;
  const req=async (path,token='admin',method='GET',body)=>{
    const response=await fetch(origin+path,{method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},
      body:body===undefined?undefined:JSON.stringify(body)});
    return {status:response.status,body:await response.json()};
  };
  const root='/tenants/'+tenant+'/factories/'+factory;
  const production=root+'/production';
  const post=(path,body,token='admin')=>req(production+path,token,'POST',body);
  const expectCode=(pending,code)=>assert.rejects(pending,{code});
  const signed=(sql,values,actor=admin)=>!key ? runtime.query(sql,values) : asFactoryUser(actor,factory,async()=>{
    await runtime.query('BEGIN');
    try {
      await bindDatabasePrincipal(runtime,key);
      const result=await runtime.query(sql,values);
      await runtime.query('COMMIT');
      return result;
    } catch(error) { await runtime.query('ROLLBACK'); throw error; }
  });
  const check=async (pending,status)=>{
    const result=await pending;
    assert.equal(result.status,status,JSON.stringify(result.body));
    return result.body;
  };

  for (const [i,group] of ['sobatnira_app','sobatnira_ocr','sobatnira_reporting'].entries()) {
    await assertDatabaseAuthority(connections[i],group);
    for (const sql of ['CREATE SCHEMA synthetic_forbidden','CREATE TABLE public.synthetic_forbidden(id integer)',
      'CREATE TEMP TABLE synthetic_forbidden(id integer)','ALTER TABLE sobatnira.production_batches DISABLE TRIGGER ALL',
      'SET ROLE sobatnira_deploy','TRUNCATE sobatnira.ai_execution_events',
      'UPDATE sobatnira._migrations SET checksum=NULL WHERE false']) {
      await expectCode(connections[i].query(sql),'42501');
    }
  }
  await assert.rejects(assertDatabaseAuthority(db,'sobatnira_app'),/role separation verification failed/);
  await db.query('GRANT UPDATE (status) ON sobatnira.production_batches TO sobatnira_app');
  try { await assert.rejects(assertDatabaseAuthority(runtime,'sobatnira_app'),/role separation verification failed/); }
  finally { await db.query('REVOKE UPDATE (status) ON sobatnira.production_batches FROM sobatnira_app'); }
  const runtimeUser=(await application.get(DatabaseService).query('SELECT current_user AS login',[])).rows[0].login;
  const workerUser=(await application.get(OcrWorkerDatabase).query('SELECT current_user AS login')).rows[0].login;
  const appReader=await application.get(DatabaseService).readOnlyTransaction(async reader=>{
    const {rows:[session]}=await reader.query("SELECT current_user AS login, current_setting('transaction_read_only') AS readonly",[]);
    return session;
  });
  assert.equal(runtimeUser,roles.app[0]);
  assert.equal(workerUser,roles.ocr[0]);
  assert.deepEqual(appReader,{login:roles.reporting[0],readonly:'on'});
  pass('Runtime DDL, migration ledger and role escalation denied',{runtimeUser,workerUser,appReader});

  for(const sql of [
    'INSERT INTO sobatnira.production_batches(id) VALUES (gen_random_uuid())',
    'UPDATE sobatnira.production_batches SET status=\'approved\' WHERE false',
    'INSERT INTO sobatnira.batch_grade_results(batch_id,code,weight_kg,price_per_kg_rupiah) VALUES (gen_random_uuid(),\'A\',1,1)',
    'UPDATE sobatnira.batch_grade_results SET weight_kg=9 WHERE false',
    'DELETE FROM sobatnira.batch_grade_results WHERE false',
    'UPDATE sobatnira.production_batch_events SET action=\'approved\' WHERE false',
    'UPDATE sobatnira.production_batch_corrections SET status=\'approved\' WHERE false',
    'INSERT INTO sobatnira.ai_execution_events(event_id) VALUES (gen_random_uuid())',
    'DELETE FROM public.ai_execution_outbox WHERE false',
    'SELECT sobatnira.require_batch_actor(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),true)',
  ]) await expectCode(runtime.query(sql),'42501');
  for(const sql of [
    'INSERT INTO public.document_approvals(document_id) VALUES(gen_random_uuid())',
    'UPDATE public.source_documents SET current_revision_id=NULL WHERE false',
    'UPDATE public.document_jobs SET revision_id=NULL WHERE false',
    'INSERT INTO sobatnira.sugarcane_stock_movements(id) VALUES(gen_random_uuid())',
    'SELECT sobatnira.collect_ai_execution_events(1)',
  ]) await expectCode(ocr.query(sql),'42501');
  for(const sql of [
    'UPDATE sobatnira.production_batches SET status=\'approved\' WHERE false',
    'SELECT * FROM public.document_revisions',
    'SELECT * FROM auth.users',
    'SELECT sobatnira.collect_ai_execution_events(1)',
  ]) await expectCode(reporting.query(sql),'42501');
  await expectCode(runtime.query('SELECT nextval(\'sobatnira.ai_execution_events_event_no_seq\')'),'42501');
  await expectCode(runtime.query('SELECT email FROM auth.users'),'42501');
  await expectCode(signed("UPDATE sobatnira.tenants SET name='forbidden' WHERE id=$1",[tenant]),'42501');
  await expectCode(signed("UPDATE sobatnira.factory_memberships SET is_active=false WHERE user_id=$1",[owner]),'42501');
  const candidate=randomUUID(), email='pr05f4-invitee@example.invalid';
  await db.query("INSERT INTO auth.users(id,aud,role,email) VALUES($1,'authenticated','authenticated',$2)",[candidate,email]);
  await expectCode(runtime.query("INSERT INTO sobatnira.factory_memberships(tenant_id,factory_id,user_id,role) VALUES($1,$2,$3,'owner')",
    [tenant,factory,candidate]),'42501');
  await check(req(root+'/memberships/admin','owner','POST',{email}),201);
  await check(req(root+'/memberships/'+candidate,'owner','PATCH',{isActive:false}),200);
  const rawReportingFactories=(await reporting.query('SELECT count(*)::int AS total FROM sobatnira.factories')).rows[0].total;
  assert.equal(rawReportingFactories,key?0:2);
  evidence.boundaries={directReportingFactoryCount:rawReportingFactories};
  pass('Protected business SQL, ledger tables, worker approval and reporting writes denied');
  pass('Scoped owner invitation and admin disable passed while direct owner promotion and auth table read were denied');

  const scope={tenantId:tenant,factoryId:factory,userId:admin,role:'admin'};
  const milling=application.get(MillingRepository);
  await asFactoryUser(admin,factory,()=>milling.mutate(scope,async tx=>{
    await application.get(TruckIntake).post(tx,{userId:admin,factoryId:factory,lotId:lot,supplierId:supplier,
      documentId:randomUUID(),revisionId:randomUUID(),note:{document_type:'TRUCK_ARRIVAL_NOTE',header:{
        cane_type:{status:'READ',normalized_value:'DEMO'},net_weight_kg:{status:'READ',unit:'kg',normalized_value:1000}}}});
    await milling.lot(tx,scope,lot);
    const intake=await milling.intakeAndBalance(tx,scope,lot,false);
    await milling.postMilling(tx,scope,{lotId:lot,occurredAt:'2026-11-16T02:00:00Z',juiceProducedLiters:'250',
      reportedBatches:[]},intake,{synthetic:false,ocrDocumentId:randomUUID(),ocrRevisionId:randomUUID(),caneLabel:'DEMO'});
  }));
  const [document,revision,submission,operator,message,media,stale]=Array.from({length:7},randomUUID);
  const field=(normalized_value,unit=null)=>({status:'READ',normalized_value,unit});
  const note={cane_blocks:[{cane_label:field('DEMO'),batches:[
    {row_reference:'row-A',output:{grade:field('A'),hasil_kg:field(10,'kg')}},
    {row_reference:'row-B',output:{grade:field('B'),hasil_kg:field(13,'kg')}},
  ]}]};
  await db.query("INSERT INTO operator_contacts(id,factory_id,display_name,phone_e164) VALUES($1,$2,'Synthetic','+12025550125')",[operator,factory]);
  await db.query("INSERT INTO whatsapp_inbound_messages(id,operator_id,provider_message_id,event,fingerprint) VALUES($1::uuid,$2,$1::text,'{}','synthetic')",[message,operator]);
  await db.query("INSERT INTO media_assets(id,factory_id,object_key,mime_type,size_bytes,sha256) VALUES($1::uuid,$2,$1::text,'image/png',1,'synthetic')",[media,factory]);
  await db.query("INSERT INTO source_documents(id,factory_id,document_type) VALUES($1,$2,'PRODUCTION_NOTE')",[document,factory]);
  await db.query('INSERT INTO document_submissions(id,document_id,inbound_message_id,media_asset_id) VALUES($1,$2,$3,$4)',[submission,document,message,media]);
  await db.query('INSERT INTO document_revisions(id,document_id,submission_id,version,extraction) VALUES($1,$2,$3,1,$4),($5,$2,$3,2,$4)',[stale,document,submission,note,revision]);
  await db.query('INSERT INTO document_approvals(document_id,revision_id,user_id) VALUES($1,$2,$3),($1,$4,$3)',[document,stale,admin,revision]);
  await db.query('UPDATE sobatnira.milling_records SET ocr_document_id=$1,ocr_revision_id=$2 WHERE lot_id=$3',[document,revision,lot]);
  if(key) assert.equal((await ocr.query("UPDATE public.document_revisions SET operator_status='CONFIRMED' WHERE id=$1",[revision])).rowCount,0);
  else await expectCode(ocr.query("UPDATE public.document_revisions SET operator_status='CONFIRMED' WHERE id=$1",[revision]),'42501');
  await expectCode(ocr.query("INSERT INTO public.admin_review_tasks(document_id,revision_id,status) VALUES($1,$2,'VALIDATED')",[document,revision]),'42501');

  const direct=(data,grade='A',weight='10',price='100')=>signed(
    'SELECT * FROM sobatnira.api_create_batch($1,$2,$3,$4)',[data,grade,weight,price]);
  const batchValues={id:randomUUID(),tenant_id:tenant,factory_id:factory,lot_id:lot,code:'DIRECT-RULE',
    wok_number:1,occurred_at:'2026-11-16T03:00:00Z',quantity_ml:10000,physical_weight_kg:10,is_synthetic:false,
    input_hash:'synthetic-hash',created_by:admin,source_document_id:document,source_revision_id:revision,
    source_block:'DEMO',source_row:'row-A',kind:'normal'};
  await expectCode(direct(batchValues,'A','9'),'23514');
  await expectCode(direct({...batchValues,source_row:'row-B'}),'23514');
  await expectCode(direct({...batchValues,source_revision_id:stale}),'23514');
  await expectCode(direct({...batchValues,source_document_id:randomUUID()}),'23514');
  await expectCode(direct({...batchValues,tenant_id:foreignTenant,factory_id:foreignFactory}),'42501');
  await expectCode(direct({...batchValues,created_by:owner}),'42501');
  await expectCode(direct(batchValues,'A','10','-1'),'23514');
  for(const [table,column] of [['production_batches','id'],['batch_grade_results','batch_id'],['production_batch_events','batch_id']]) {
    assert.equal((await db.query('SELECT 1 FROM sobatnira.'+table+' WHERE '+column+'=$1',[batchValues.id])).rowCount,0);
  }
  await check(req('/tenants/'+foreignTenant+'/factories/'+foreignFactory+'/production/batches','owner'),403);
  pass('Unequal weight, wrong document and revision, different row, wrong factory and failed grade rolled back');

  const body={id:randomUUID(),lotId:lot,code:'STRICT-ROW',wokNumber:1,occurredAt:'2026-11-16T03:00:00Z',
    quantityMl:'10000',physicalWeightKg:'10',grades:[{code:'A',weightKg:'10',pricePerKgRupiah:'100'}],
    source:{documentId:document,revisionId:revision,block:'DEMO',rowReference:'row-A'}};
  const same=await Promise.all([post('/batches',body),post('/batches',body)]);
  assert.deepEqual(same.map(item=>item.status),[201,201]);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM sobatnira.production_batch_events WHERE batch_id=$1 AND action='created'",[body.id])).rows[0].n,1);
  await expectCode(direct(batchValues),'23505');
  const competing=await Promise.all(['BATCH-B-1','BATCH-B-2'].map(code=>post('/batches',
    {...body,id:randomUUID(),code,physicalWeightKg:'13',grades:[{code:'B',weightKg:'13',pricePerKgRupiah:'100'}],
      source:{...body.source,rowReference:'row-B'}})));
  assert.deepEqual(competing.map(item=>item.status).sort(),[201,409]);
  await check(post('/lots/'+lot+'/costs',{caneCostRupiah:'100',operationalCostRupiah:'0',ingredientCostRupiah:'0',otherCostRupiah:'0'}),200);
  await check(req(root+'/lots/'+lot+'/juice/reservations','admin','POST',{requestId:randomUUID(),batchId:body.id,quantityMl:'10000'}),201);
  await check(post('/batches/'+body.id+'/approve'),200);
  const summary=await check(req(production+'/production-report?view=summary','owner'),200);
  assert.equal(summary.totals.finalSugarKg,'10');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM sobatnira.production_calculation_snapshots WHERE batch_id=$1',[body.id])).rows[0].n,1);
  pass('Authorized NestJS production and reporting, idempotent replay and concurrent source duplicate');

  const correctionId=randomUUID(), correctionPath='/batches/'+body.id+'/corrections/'+correctionId;
  await check(post(correctionPath,{reason:'Synthetic denied owner correction'},'owner'),403);
  const correction=await check(post(correctionPath,{reason:'Synthetic authorized correction'}),201);
  assert.equal(correction.status,'draft');
  const invalid={physicalWeightKg:'10',grades:[{code:'A',weightKg:'9',pricePerKgRupiah:'100'},
    {code:'B',weightKg:'1',pricePerKgRupiah:'100'}]};
  await signed('UPDATE sobatnira.production_batch_corrections SET proposed_data=$2 WHERE id=$1',[correctionId,invalid]);
  await expectCode(signed("SELECT * FROM sobatnira.api_finish_batch_correction($1,$2,$3,$4,$5,$6,'approved')",
    [tenant,factory,body.id,admin,correctionId,correction.version]),'23514');
  const proposed={physicalWeightKg:'11',grades:[{code:'A',weightKg:'11',pricePerKgRupiah:'100'}]};
  const saved=await check(req(production+correctionPath,'admin','PATCH',{version:correction.version,...proposed}),200);
  const approved=await check(post(correctionPath+'/approve',{version:saved.version}),200);
  assert.equal(approved.status,'approved');
  assert.equal(approved.before_data.physicalWeightKg,'10');
  assert.equal(approved.proposed_data.physicalWeightKg,'11');
  await expectCode(signed('UPDATE sobatnira.production_batch_corrections SET proposed_data=$2 WHERE id=$1',[correctionId,invalid]),'23514');
  const legacy=randomUUID();
  await db.query(`INSERT INTO sobatnira.production_batches(id,tenant_id,factory_id,lot_id,code,wok_number,
    occurred_at,quantity_ml,physical_weight_kg,input_hash,created_by,status,approved_by,approved_at)
    VALUES($1,$2,$3,$4,'LEGACY',1,'2026-11-16T03:00:00Z',1000,10,'historical-fixture',$5,'approved',$5,now())`,
  [legacy,tenant,factory,lot,admin]);
  await db.query("INSERT INTO sobatnira.batch_grade_results VALUES($1,'A',8,100),($1,'B',2,100)",[legacy]);
  const prior=await check(req(production+'/batches/'+legacy,'owner'),200);
  assert.deepEqual(prior.grades.map(item=>item.code).sort(),['A','B']);
  pass('Historical multi-grade detail, invalid correction, authorized correction and immutable approved history');
  if(key) await require('../pr05f5/assertions.cjs').verify({db,runtime,ocr,reporting,application,req,ids,key,document,revision,media,
    services:connections,body,pass,evidence,api});
}

async function main() {
  assert.deepEqual(Object.keys(process.env).filter(key=>/^(DATABASE|TEST_DATABASE|PGHOST|PGSERVICE|SUPABASE|R2_|GEMINI|OPENROUTER|WHATSAPP|AI_SERVICE|SOBATNIRA|NODE_ENV)/i.test(key)),[]);
  const target=resolve(process.argv[2]);
  const cluster=JSON.parse(await readFile(target,'utf8'));
  assert.match(basename(dirname(cluster.data)),/^sobatnira-pr05f-[a-f0-9]{32}$/);
  assert.ok(Number.isInteger(cluster.port)&&cluster.port>=1024&&cluster.port<=65535);
  const name='sobatnira_pr05f4_'+randomUUID().replaceAll('-','').slice(0,16);
  const origin='postgres://synthetic_admin@127.0.0.1:'+cluster.port+'/';
  const url=origin+name;
  const admin=new Client({connectionString:origin+'postgres'});
  const ids=Array.from({length:11},randomUUID);
  const [tenant,factory,foreignTenant,foreignFactory,actor,owner,lot,supplier]=ids;
  const auth=createServer((req,res)=>{
    const fixture={admin:actor,owner,foreign:ids[8],central:ids[9]};
    const user=fixture[req.headers.authorization?.slice(7)];
    res.writeHead(user?200:401,{'content-type':'application/json'});
    res.end(JSON.stringify(user?{id:user,aud:'authenticated'}:{}));
  });
  const db=new Client({connectionString:url}), services=[];
  let application, authority, migrator, created=false;
  try {
    await admin.connect();
    const {rows:[identity]}=await admin.query("SELECT host(inet_server_addr()) AS host,current_setting('data_directory') AS path");
    assert.equal(identity.host,'127.0.0.1');
    assert.equal(resolve(identity.path).toLowerCase(),resolve(cluster.data).toLowerCase());
    await admin.query("DO $$ BEGIN IF to_regrole('anon') IS NULL THEN CREATE ROLE anon NOLOGIN; END IF; IF to_regrole('authenticated') IS NULL THEN CREATE ROLE authenticated NOLOGIN; END IF; END $$");
    await admin.query('CREATE DATABASE '+name); created=true;
    await db.connect();
    await db.query('CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY,aud text,role text,email text,created_at timestamptz,updated_at timestamptz)');
    authority=await provision({admin,db,url,api});
    migrator=new Database(authority.config);
    const migrations=await applyMigrations(authority.migration);
    assert.equal(migrations.at(-1),'039_report_delivery_continuity.sql');
    await migrator.migrate(); await migrator.assertMigrationsApplied();
    assert.deepEqual(await applyMigrations(authority.migration),[]);
    await authority.activate(); await authority.activate();
    const key=isolated?await isolate(authority,api):undefined;
    const catalogue=(sql,params)=>db.query(sql,params).then(result=>result.rows);
    evidence.database={
      version:(await catalogue('SHOW server_version'))[0].server_version,
      owner:(await catalogue("SELECT pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname=current_database()"))[0].owner,
      schemas:await catalogue("SELECT nspname,pg_get_userbyid(nspowner) AS owner FROM pg_namespace WHERE nspname IN ('auth','public','sobatnira') ORDER BY 1"),
      relations:await catalogue(`SELECT n.nspname,c.relname,c.relkind,c.relrowsecurity AS rls,pg_get_userbyid(c.relowner) AS owner,
        c.relacl::text FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname IN ('sobatnira','public','auth') AND c.relkind IN ('r','v','S') ORDER BY 1,2`),
      columns:await catalogue("SELECT grantee,table_schema,table_name,column_name,privilege_type FROM information_schema.column_privileges WHERE grantee='sobatnira_ocr' AND privilege_type='UPDATE' ORDER BY 1,2,3,4"),
      routines:await catalogue(`SELECT n.nspname,p.proname, pg_get_function_identity_arguments(p.oid) AS arguments,
        pg_get_userbyid(p.proowner) AS owner,p.prosecdef AS security_definer,p.proacl::text FROM pg_proc p JOIN pg_namespace n
        ON n.oid=p.pronamespace WHERE n.nspname IN ('sobatnira','public') AND p.prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql') ORDER BY 1,2`),
      defaults:await catalogue("SELECT pg_get_userbyid(defaclrole) AS owner,defaclobjtype,defaclacl::text FROM pg_default_acl"),
      roles:await catalogue("SELECT rolname,rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls FROM pg_roles WHERE rolname LIKE 'sobatnira_%' OR rolname LIKE 'synthetic_pr05f4_%' ORDER BY 1"),
      memberships:await catalogue("SELECT pg_get_userbyid(member) AS member,pg_get_userbyid(roleid) AS role,admin_option,inherit_option,set_option FROM pg_auth_members WHERE pg_get_userbyid(member) LIKE 'synthetic_pr05f4_%' ORDER BY 1"),
    };
    pass('Non-superuser deployment applied both migration ledgers and replayed role grants',{business:migrations.length});
    await db.query("INSERT INTO auth.users(id,aud,role) VALUES($1,'authenticated','authenticated'),($2,'authenticated','authenticated')",[actor,owner]);
    await db.query("INSERT INTO sobatnira.tenants(id,name) VALUES($1,'Synthetic A'),($2,'Synthetic B')",[tenant,foreignTenant]);
    await db.query("INSERT INTO sobatnira.factories(id,tenant_id,name) VALUES($1,$2,'Synthetic A'),($3,$4,'Synthetic B')",[factory,tenant,foreignFactory,foreignTenant]);
    await db.query("INSERT INTO sobatnira.tenant_memberships(tenant_id,user_id) VALUES($1,$2),($1,$3)",[tenant,actor,owner]);
    await db.query("INSERT INTO sobatnira.factory_memberships(tenant_id,factory_id,user_id,role) VALUES($1,$2,$3,'admin'),($1,$2,$4,'owner')",[tenant,factory,actor,owner]);
    await db.query("INSERT INTO sobatnira.suppliers(id,tenant_id,name) VALUES($1,$2,'Synthetic supplier')",[supplier,tenant]);
    await db.query("INSERT INTO sobatnira.lots(id,tenant_id,factory_id,supplier_id,received_at) VALUES($1,$2,$3,$4,'2026-11-16T01:00:00Z')",[lot,tenant,factory,supplier]);
    for(const role of ['app','ocr','reporting']) {
      const client=new Client({connectionString:login(url,roles[role][0])});
      await client.connect(); services.push(client);
    }
    auth.listen(0,'127.0.0.1'); await once(auth,'listening');
    const authEnv={SUPABASE_URL:'http://127.0.0.1:'+auth.address().port,SUPABASE_PUBLISHABLE_KEY:'synthetic-only'};
    if (isolated) Object.assign(process.env,authEnv);
    application=await createApplication({envFile:false,env:{...authority.runtime,...authEnv,LOG_LEVEL:'silent'}});
    await application.listen(0,'127.0.0.1');
    await run(db,services,application,await application.getUrl(),ids,key);
    if (isolated) {
      const {inspectSecurity}=require(join(api,'dist/database/security-preflight'));
      const reader='synthetic_pr05f5_catalog';
      if (!(await admin.query('SELECT 1 FROM pg_roles WHERE rolname=$1',[reader])).rowCount)
        await admin.query('CREATE ROLE '+reader+' LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS');
      await db.query('GRANT CONNECT ON DATABASE '+name+' TO '+reader);
      const auditor=new Client({connectionString:login(url,reader),options:'-c default_transaction_read_only=on'});
      try {
        await auditor.connect();
        await assert.rejects(auditor.query('CREATE TABLE public.forbidden_fixture(id int)'),{code:'25006'});
        const result=await inspectSecurity(auditor,'fixture',reader);
        await writeFile(join(dirname(target),'security-preflight-fixture.json'),JSON.stringify(result,null,2));
        assert.equal(result.status,'PASS',JSON.stringify(result.findings));
        assert.equal((await inspectSecurity(db,'fixture','synthetic_admin')).status,'BLOCKED');
        await db.query('GRANT USAGE ON SCHEMA auth TO '+roles.reporting[0]+'; GRANT SELECT ON auth.users TO '+roles.reporting[0]);
        try {
          const drift=await inspectSecurity(auditor,'fixture',reader);
          assert.equal(drift.status,'BLOCKED');
          assert.ok(drift.findings.some(f=>f.code==='RUNTIME_RELATION_NOT_SCOPED'));
        } finally {
          await db.query('REVOKE USAGE ON SCHEMA auth FROM '+roles.reporting[0]+'; REVOKE SELECT ON auth.users FROM '+roles.reporting[0]);
        }
        pass('Catalog preflight ran read-only and detected direct login grants and a privileged reader');
      } finally { await auditor.end(); }
    }
  } catch (error) {
    evidence.checks.push({status:'FAIL',error:error.message});
    throw error;
  } finally {
    try {
      await application?.close();
      if(auth.listening){auth.closeAllConnections();await new Promise(resolve=>auth.close(resolve));}
      await Promise.all(services.map(client=>client.end()));
      await migrator?.onModuleDestroy(); await authority?.migration.end();
      await db.end();
      if(created) {await admin.query('DROP DATABASE '+name); evidence.dropped=true;}
    } finally {
      await admin.end();
      await writeFile(join(dirname(target),'security-results.json'),JSON.stringify(evidence,null,2));
    }
  }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
