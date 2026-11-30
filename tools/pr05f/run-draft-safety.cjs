const A=require('node:assert/strict'), fs=require('node:fs/promises');
const {resolve,join,dirname,basename}=require('node:path'),{pathToFileURL}=require('node:url');
const {randomUUID:id,createHash}=require('node:crypto'),{createServer}=require('node:http'),{once}=require('node:events');
const root=resolve(__dirname,'../..'), api=join(root,'apps/api'), dist=p=>require(join(api,'dist',p)), dep=p=>require(join(api,'node_modules',p));
const isolationFixture=process.argv.includes('--claim-isolation');
const dbname=(isolationFixture?'sobatnira_preflight_f7a_':'sobatnira_e2e_')+id().replaceAll('-','').slice(0,12);
const fixtureConfig=resolve(process.argv[2] || join(root,'.tmp/pr05f/cluster.json'));
const evidenceDir=dirname(fixtureConfig);
const nativePython=process.argv[3]==='--ledger'?undefined:process.argv[3];
const ledgerFixture=process.argv.includes('--ledger');
const browserFixture=process.argv.includes('--browser');
const continuityFixture=process.argv.includes('--continuity');
const cutoverFixture=process.argv.includes('--cutover');
const isolatedFixture=process.argv.includes('--isolation');
const separatedFixture=isolatedFixture || process.argv.includes('--authorities');
const authorities=separatedFixture && require('../pr05f4/fixture-authorities.cjs');
const officialBaseline=new Set();
let injectedOcrStatus, onContinuityExtraction;
let mediaDir, stageDir, roleFixtureProducer;
const sha=b=>createHash('sha256').update(b).digest('hex');
const [ta,tb,fa,fb,lot,supplier]=Array.from({length:6},id);
const actors={admin:id(),owner:id(),other:id()};
const phone='+12025550101', otherPhone='+12025550102', ownerPhone='+12025550103', time=Date.parse('2026-11-16T05:00:00Z');
const token='synthetic-only-whatsapp-adapter-token', ai='synthetic-only-ocr-service-token-32', hdr={'X-Internal-Service-Token':token};
const faPath='/tenants/'+ta+'/factories/'+fa, fbPath='/tenants/'+tb+'/factories/'+fb;
const period={from:'2026-11-16T00:00:00.000Z',before:'2026-11-17T00:00:00.000Z'};
const E={checks:[],http:[],commands:[],ocr:[]};
const timings={api:[],agent:[],ocrQueue:[],provider:[]};
const measure=async (group, operation)=> {
 const start=performance.now();
 try{return await operation();}
 finally{timings[group].push(Number((performance.now()-start).toFixed(3)));}
};
const quote=s=>s.split('.').map(c=>'"'+c+'"').join('.');
let admin,db,app,mock,base,bridge,photo,doc,blob,task,guard=[], stage='bootstrap', calls=0;
const step=(name,data={})=>{E.checks.push({name,status:'PASS',...data});console.log('PASS '+name);};
const q=(s,p)=>db.query(s,p), row=async(s,p)=>(await q(s,p)).rows[0], count=async t=>(await row('SELECT count(*)::int n FROM '+quote(t))).n;
const wa=s=>'/internal/v1/whatsapp/'+s, mobile=s=>'/api/v1/mobile/'+s;
async function http(path,{method='GET',actor,headers={},body,status=200}={}){
 if(actor) headers={...headers,Authorization:'Bearer '+actor};
 if(body && !(body instanceof FormData)){headers={...headers,'Content-Type':'application/json'};body=JSON.stringify(body);}
 const r=await measure('api',()=>fetch(base+path,{method,headers,body}));
 E.http.push({method,path:path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi,':uuid'),status:r.status});
 A.equal(r.status,status,method+' '+path+' '+(r.status===status?'':await r.clone().text()));
 const bytes=Buffer.from(await r.arrayBuffer());
 return {value:r.headers.get('content-type')?.includes('application/json')?JSON.parse(bytes):bytes,headers:r.headers};
}
const event=(messageId,body,replyToId,sender=phone)=>({messageId,body,replyToId,senderId:sender,conversationId:sender,timestamp:time});
async function say(...input){const r=await measure('agent',()=>bridge.handle(event(...input),{}));E.commands.push({message:input[0],reply:r.text});return r.text;}
async function status(rev){return (await http(wa('documents/'+doc.document_id+'/revisions/'+rev),{headers:{...hdr,'X-Operator-Phone':phone}})).value;}
async function setup(){
 A.deepEqual(Object.keys(process.env).filter(n=>/^(DATABASE|TEST_DATABASE|PGHOST|PGSERVICE|SUPABASE|GEMINI|OPENROUTER|R2_|WHATSAPP|AI_SERVICE|SOBATNIRA|ANDROID_REVIEW_PUSH|GOOGLE_APPLICATION_CREDENTIALS|REPORT_EXPORT|OWNER_AGENT|REDIS)/i.test(n)),[]);
 const fixture=JSON.parse(await fs.readFile(fixtureConfig,'utf8')), port=fixture.port;
 A.ok(Number.isInteger(port)&&port>1024&&port<=65535);
 A.match(basename(dirname(fixture.data)),/^sobatnira-pr05f-[0-9a-f]{32}$/);
 mediaDir=join(dirname(fixture.data),dbname,'media');
 stageDir=join(dirname(fixture.data),dbname,'staging');
 const url='postgres://synthetic_admin@127.0.0.1:'+port+'/';
 const {Client}=dep('pg');
 admin=new Client({connectionString:url+'postgres'});await admin.connect();
 const cluster=(await admin.query('SHOW data_directory')).rows[0].data_directory;
 A.equal(resolve(cluster).toLowerCase(),resolve(fixture.data).toLowerCase());
 await admin.query('CREATE DATABASE '+quote(dbname)); E.db={host:'127.0.0.1',port,dbname,checkedCluster:true};
 db=new Client({connectionString:url+dbname});await db.connect();
 await admin.query("DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF; IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF; END $$");
 await q("CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY,aud text,role text,email text,created_at timestamptz,updated_at timestamptz)");
 mock=createServer((req,res)=>{
   const reply=(status,value)=>res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(value));
   (async()=>{
     if(req.url==='/auth/v1/user'){
       const user=req.headers.authorization?.slice(7);
       return reply(Object.hasOwn(actors,user)?200:401,{id:actors[user],aud:'authenticated'});
     }
     A.equal(req.method,'POST'); A.equal(req.url,'/internal/v1/ocr/extract'); A.equal(req.headers['x-internal-service-token'],ai);
     if(injectedOcrStatus) {
       const status=injectedOcrStatus;
       injectedOcrStatus=undefined;
       req.resume();
       return reply(status,{});
     }
     const chunks=[];for await(const chunk of req)chunks.push(chunk);
     const x=JSON.parse(Buffer.concat(chunks));
     A.equal(x.factory_id,fa);A.equal(x.schema_version,'1.0.0');A.equal(x.template_version,'1.0.0');A.equal(x.image.mime_type,'image/png');
     const override=await onContinuityExtraction?.(x);
     if(override) return reply(override,{});
     const original=await fetch(base+'/internal/v1/ocr/media/'+x.image.object_key,{headers:{'X-Internal-Service-Token':ai,
       ...(x.image.media_job_id?{'X-Ocr-Job':x.image.media_job_id,'X-Ocr-Claim':x.image.media_claim_id}:{})}});
     A.equal(original.status,200);A.deepEqual(Buffer.from(await original.arrayBuffer()),photo);
     E.ocr.push({attempt:++calls,revision:x.revision_id,status:calls===1?503:200});
     if(calls===1) return reply(503,{});
     const note=JSON.parse(await fs.readFile(join(root,'docs/ai/examples/truck-arrival-note.example.json')));
     for(const [field,v] of Object.entries({arrival_date:'2026-11-16',
       supplier_name:nativePython?'DEMO':'PEMASOK SINTETIS',vehicle_number:nativePython?'SIM-018':'UJI-01',
       brix:18,cane_type:'BL',net_weight_kg:1250})){
       Object.assign(note.header[field],{raw_value:String(v),normalized_value:v,status:'READ',evidence:[
         {asset_id:x.image.asset_id,page_index:0,coordinate_space:'ORIGINAL_IMAGE_NORMALIZED',bbox:[.1,.2,.3,.04]}]});
     }
     Object.assign(note.header.net_weight_kg,{raw_value:'12?0',normalized_value:null,status:'AMBIGUOUS'});
     const {request_id,document_id,revision_id,submission_id,schema_version,template_version}=x;
     reply(200,{request_id,document_id,revision_id,submission_id,schema_version,template_version,source_asset_id:x.image.asset_id,
       document_type:note.document_type,status:'PARTIAL',extraction:note,issues:[
         {code:'AMBIGUOUS_FIELD',severity:'WARNING',field_path:'header.net_weight_kg',message:'Berat perlu diperiksa.'}],
       processing:{ocr_engine:'SYNTHETIC',started_at:'2026-11-16T05:00:00Z',duration_ms:1,source_sha256:sha(photo),
         ...(ledgerFixture?{vision_attempts:[{duration_ms:1,error_code:'RATE_LIMITED'},{duration_ms:2,error_code:null}]}:{})}});
   })().catch(e=>{E.stubError=e.message;reply(500,{});});
 });mock.listen(0,'127.0.0.1');await once(mock,'listening');
 const origin='http://127.0.0.1:'+mock.address().port, rf=global.fetch;
 global.fetch=(request,options)=>{
   const target=new URL(request instanceof Request?request.url:request);
   A.equal(target.protocol,'http:');A.equal(target.hostname,'127.0.0.1');
   return rf(request,{...options,redirect:'error',signal:options?.signal??AbortSignal.timeout(10000)});
 };
 Object.assign(process.env,{DATABASE_URL:url+dbname,SUPABASE_URL:origin,SUPABASE_PUBLISHABLE_KEY:'synthetic-key',
   AI_SERVICE_BASE_URL:origin,AI_SERVICE_INTERNAL_TOKEN:ai,WHATSAPP_ADAPTER_INTERNAL_TOKEN:token,DOCUMENT_MEDIA_DIR:mediaDir,
   DOCUMENT_WORKER_ENABLED:'false',OWNER_AGENT_ENABLED:'true',REPORT_EXPORT_ENABLED:'false',
   ANDROID_REVIEW_PUSH_ENABLED:'true',ANDROID_REVIEW_PUSH_PROJECT_ID:'synthetic-project'});
 stage='Clean migrations and replay';
 const {applyMigrations,assertBusinessMigrationsApplied}=dist('database/migrations');
 const authority=authorities ? await authorities.provision({admin,db,url:url+dbname,api}) : null;
 const deploy=authority?.migration ?? db;
 const {Database}=dist('documents/database'), migrator=new Database(authority?.config);
 try{
   const business=await applyMigrations(deploy);
   A.deepEqual(business.slice(-3),['037_signed_factory_scope.sql','038_execution_ingest_recovery.sql',
     '039_report_delivery_continuity.sql']);
   A.deepEqual(await applyMigrations(deploy),[]);await assertBusinessMigrationsApplied(deploy);
   await migrator.migrate();await migrator.migrate();await migrator.assertMigrationsApplied();
   const ocr=(await deploy.query('SELECT name,checksum FROM sobatnira_migrations ORDER BY name')).rows;
   A.equal(ocr.length,14);A.ok(ocr.every(r=>/^[a-f0-9]{64}$/.test(r.checksum)));
   await deploy.query("UPDATE sobatnira_migrations SET checksum=NULL WHERE name='001_document_intake.sql'");
   await A.rejects(migrator.assertMigrationsApplied(),/pending|changed/);
   await A.rejects(migrator.migrate(),/requires reviewed checksum baseline/);
   await migrator.migrate(true);await migrator.assertMigrationsApplied();
   if(authority) {
     await authority.activate();
     if(isolatedFixture) await require('../pr05f5/fixture-isolation.cjs').isolate(authority,api);
     Object.assign(process.env,authority.runtime);
     roleFixtureProducer=authorities.producer(dep('pg').Client,url+dbname);
     E.databaseAuthority=isolatedFixture?'factory-isolated':'separated';
   }
   E.migrations={business,ocr:ocr.map(r=>r.name),checksumBaselineTest:true};
 }finally{await migrator.onModuleDestroy();await authority?.migration.end();}
 step(stage,{business:E.migrations.business.length,ocr:E.migrations.ocr.length});
 stage='Two factories and official-write guard';
 await q("CREATE FUNCTION public.reject_official_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Acceptance forbids official writes to %.%',TG_TABLE_SCHEMA,TG_TABLE_NAME; END; $$");
 guard=(await q("SELECT schemaname || '.' || tablename AS name FROM pg_tables WHERE (schemaname='public' AND tablename='document_approvals') OR (schemaname='sobatnira' AND tablename ~ '^(intake_records$|milling_records$|.*stock.*|.*ledger.*|.*batch.*|.*reservation.*|juice_transfers$|lot_closures$|lot_production_costs$|production_(calculation_snapshots|cost_corrections|inventory_.*|sugar_.*|output_allocations)$)') ORDER BY name")).rows.map(r=>r.name);
 for(const t of guard) await q('CREATE TRIGGER audit_no_official_write AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON '+quote(t)+' FOR EACH STATEMENT EXECUTE FUNCTION public.reject_official_write()');
 for(const name of ['public.document_approvals','sobatnira.production_batches','sobatnira.production_sugar_entries']) A.ok(guard.includes(name));
 await A.rejects(q('DELETE FROM document_approvals WHERE false'),/forbids official writes/);
 for(const [label,tenant,factory] of [['A',ta,fa],['B',tb,fb]]){
   await q('INSERT INTO sobatnira.tenants(id,name) VALUES($1,$2)',[tenant,'Synthetic tenant '+label]);
   await q('INSERT INTO sobatnira.factories(id,tenant_id,name) VALUES($1,$2,$3)',[factory,tenant,'Synthetic factory '+label]);
 }
 for(const [name,t,f,role] of [['admin',ta,fa,'admin'],['owner',ta,fa,'owner'],['other',tb,fb,'owner']]){
   const u=actors[name];await q("INSERT INTO auth.users VALUES($1,'authenticated','authenticated',$2,now(),now())",[u,name+'@example.invalid']);
   await q('INSERT INTO sobatnira.tenant_memberships(tenant_id,user_id) VALUES($1,$2)',[t,u]);
   await q('INSERT INTO sobatnira.factory_memberships(tenant_id,factory_id,user_id,role) VALUES($1,$2,$3,$4)',[t,f,u,role]);
   await q('INSERT INTO review_memberships(user_id,factory_id,role) VALUES($1,$2,$3)',[u,f,role.toUpperCase()]);
 }
 await q("INSERT INTO operator_contacts(factory_id,display_name,phone_e164) VALUES ($1,'Operator A',$2),($3,'Operator B',$4)",[fa,phone,fb,otherPhone]);
 await q("INSERT INTO sobatnira.suppliers(id,tenant_id,name) VALUES($1,$2,'PEMASOK SINTETIS')",[supplier,ta]);
 await q("INSERT INTO sobatnira.lots(id,tenant_id,factory_id,supplier_id,received_at,display_code) VALUES($1,$2,$3,$4,'2026-11-16T02:00:00Z','LOT-UJI-A')",[lot,ta,fa,supplier]);
 await fs.mkdir(mediaDir,{recursive:true});await fs.mkdir(stageDir,{recursive:true});
 photo=await fs.readFile(join(root,'apps/ai/fixtures/acceptance/truck.png'));
 const staged=join(stageDir,'truck.png');await fs.writeFile(staged,photo,{mode:0o600});
 E.fixture={sha256:sha(photo),bytes:photo.length,factories:2,tenants:2,users:3};
 app=await dist('application').createApplication({envFile:false,env:{...process.env,LOG_LEVEL:'silent'}});
 await app.listen(0,'127.0.0.1');base=await app.getUrl();
 const {createBridge}=await import(pathToFileURL(join(api,'integrations/openclaw/index.mjs')));
 bridge=createBridge({apiUrl:base,token,mediaDir:stageDir,ownerAgent:true});
 step(stage,{guardedTables:guard.length});return staged;
}
async function capture(){
 const staged=await setup();
 stage='NestJS readiness contract';
 await http(wa('ready'),{status:401});
 await http(wa('ready'),{status:503,headers:hdr});
 process.env.DOCUMENT_WORKER_ENABLED='true';
 try {
   const ready=await http(wa('ready'),{headers:hdr});
   A.equal(ready.value.component,'sobatnira-whatsapp-intake');
 } finally {process.env.DOCUMENT_WORKER_ENABLED='false';}
 step(stage,{authRequired:401,workerDisabled:503,migrationsVerified:200,workerDrivenManually:true});
 stage='Capture and inbound replay';
 const inbound={...event('photo-1','BARU'),media:[{path:staged,contentType:'image/png'}]};
 for(const expected of [/Foto diterima/,/sudah tercatat/]) A.match((await bridge.handle(inbound,{})).text,expected);
 A.equal(calls,0);
 doc=await row('SELECT d.id document_id,r.id revision_id,m.object_key,m.id asset_id FROM source_documents d JOIN document_revisions r ON r.document_id=d.id JOIN document_submissions s ON s.id=r.submission_id JOIN media_assets m ON m.id=s.media_asset_id');
 blob=doc.asset_id;E.document=doc;
 for(const t of ['source_documents','document_submissions','document_revisions','document_jobs','media_assets','whatsapp_inbound_messages']) A.equal(await count(t),1);
 A.equal((await row('SELECT attached_asset_id FROM media_uploads')).attached_asset_id,blob);
 const body=new FormData();
 body.set('event',JSON.stringify({provider:'BAILEYS',provider_message_id:'photo-1',chat_id:phone,sender_phone_e164:phone,provider_timestamp:new Date(time).toISOString(),message_type:'IMAGE',caption:'BARU',quoted_message_id:null,media_mime_type:'image/png'}));
 body.set('media',new Blob([await fs.readFile(join(root,'apps/ai/fixtures/acceptance/manual.png'))],{type:'image/png'}),'nota');
 const conflict=await http(wa('inbound'),{method:'POST',status:409,headers:{...hdr,'Idempotency-Key':'baileys:photo-1'},body});
 A.equal(conflict.value.message,'IDEMPOTENCY_MISMATCH');
 await http('/internal/v1/ocr/media/'+doc.object_key,{status:401});
 A.equal(await count('document_jobs'),1);
 step(stage,{duplicateSubmissions:0,changedPayload:409,ocrBeforeAck:calls});

 stage='Queue, retry and OCR evidence';
 const worker=app.get(dist('documents/processing').DocumentProcessor);
 A.equal(await measure('ocrQueue',()=>worker.processOne()),true);
 A.deepEqual(await row('SELECT status,attempts,available_at>now() AS backoff,claim_token FROM document_jobs'),{status:'QUEUED',attempts:1,backoff:true,claim_token:null});
 A.equal(await worker.processOne(),false);
 await q("UPDATE document_jobs SET available_at=now() WHERE status='QUEUED'");
 A.deepEqual((await measure('ocrQueue',()=>Promise.all([worker.processOne(),worker.processOne()]))).sort(),[false,true]);
 A.deepEqual(await row('SELECT status,attempts,claim_token FROM document_jobs'),{status:'COMPLETED',attempts:2,claim_token:null});
 E.attempts=(await q('SELECT attempt,error_code FROM extraction_attempts ORDER BY attempt')).rows;
 A.deepEqual(E.attempts,[{attempt:1,error_code:'OCR_UNAVAILABLE'},{attempt:2,error_code:null}]);
 A.equal(E.stubError,undefined);
 const first=await status(doc.revision_id);
 A.equal(first.processing_status,'NEEDS_CLARIFICATION');
 A.equal(first.pending_question.field_path,'header.net_weight_kg');
 A.equal(first.extraction.header.net_weight_kg.status,'AMBIGUOUS');
 A.equal(first.extraction.header.net_weight_kg.evidence[0].asset_id,blob);
 step(stage,{jobCount:1,attempts:2,field:first.pending_question.field_path});

 stage='Revision-bound clarification and confirmation';
 const send=receipt=>async ({to,replyToId})=>{A.equal(to,phone);A.equal(replyToId,'photo-1');return receipt;};
 A.equal(await bridge.deliverNotice(send('draft-v1')),true);
 A.match(await say('early','KONFIRMASI','draft-v1'),/Masih ada data/);
 A.match(await say('wrong-factory','JAWAB 1250','draft-v1',otherPhone),/Balas ringkasan otomatis/);
 A.equal(await count('admin_review_tasks'),0);
 A.match(await say('answer','JAWAB 1250','draft-v1'),/Jawaban tersimpan/);
 const active=(await row('SELECT current_revision_id FROM source_documents')).current_revision_id;
 A.notEqual(active,doc.revision_id);
 A.match(await say('stale','JAWAB 987','draft-v1'),/Balas ringkasan otomatis/);
 const current=(await status(active)).extraction.header.net_weight_kg;
 A.equal(current.normalized_value,1250);A.equal(current.source,'OPERATOR_CORRECTION');A.equal(current.evidence[0].asset_id,blob);
 A.equal(await bridge.deliverNotice(send('draft-v2')),true);
 const installation='A'.repeat(22);
 A.equal((await http(mobile('review-push'),{method:'PUT',actor:'admin',body:{installation_id:installation,factory_id:fa}})).value.acknowledged,true);
 await http(mobile('review-push'),{method:'PUT',actor:'other',status:403,body:{installation_id:'B'.repeat(22),factory_id:fa}});
 for(let n=0;n<2;n++) A.match(await say('confirm','KONFIRMASI','draft-v2'),/masuk antrean admin/);
 task=await row('SELECT id,document_id,revision_id,status FROM admin_review_tasks');
 A.deepEqual([task.document_id,task.revision_id,task.status],[doc.document_id,active,'PENDING_VALIDATION']);
 A.equal(await count('operator_confirmations'),1);A.equal(await count('admin_review_tasks'),1);A.equal(await count('document_jobs'),1);
 A.equal(await count('document_revisions'),2);
 step(stage,{finalState:task.status,reviewTasks:1,revisions:2});

 stage='Review access, notifications and mocked FCM retry';
 const queue=async actor=>(await http(mobile('review-tasks?factory_id='+fa),{actor})).value.items.map(r=>r.id);
 A.deepEqual(await queue('admin'),[task.id]);A.deepEqual(await queue('other'),[]);
 const detail=mobile('review-tasks/'+task.id), asset=detail+'/assets/'+blob;
 for(const actor of ['admin','owner']){
   const r=(await http(detail,{actor})).value;
   A.equal(r.current_revision_id,active);A.equal(r.revisions.length,2);A.equal(r.intake,null);
   const original=await http(asset,{actor});A.equal(original.headers.get('cache-control'),'private, no-store');A.deepEqual(original.value,photo);
 }
 for(const path of [asset,detail])await http(path,{actor:'other',status:404});
 await http(detail,{status:401});
 const unread=async actor=>(await http(mobile('review-notifications?factory_id='+fa),{actor})).value.unread_count;
 A.equal(await unread('admin'),1);A.equal(await unread('owner'),0);A.equal(await unread('other'),0);
 const push=app.get(dist('documents/review-push').ReviewPush);
 let pushCalls=0;
 push.google.getClient=async()=>({request:async options=>{
   A.equal(options.url,'https://fcm.googleapis.com/v1/projects/synthetic-project/messages:send');
   A.equal(options.data.message.fid,installation);A.deepEqual(options.data.message.data,{screen:'review'});
   return ++pushCalls===1?{status:429}:{status:200,data:{name:'fixture-fcm-receipt'}};
 }});
 A.equal(await push.processOne(),true);
 A.deepEqual(await row('SELECT status,attempts FROM review_push_deliveries'),{status:'QUEUED',attempts:1});
 await q("UPDATE review_push_deliveries SET available_at=now() WHERE status='QUEUED'");
 A.equal(await push.processOne(),true);
 A.deepEqual(await row('SELECT status,attempts FROM review_push_deliveries'),{status:'SENT',attempts:2});
 A.equal(pushCalls,2);
 await http(mobile('review-notifications/'+task.id+'/read'),{actor:'admin',method:'PATCH',body:{revision_id:active}});
 A.equal(await unread('admin'),0);
 A.equal((await row("SELECT count(*)::int n FROM audit_events WHERE action='REVIEW_OPENED'")).n,1);
 step(stage,{anonymous:401,crossScope:404,notificationBefore:1,after:0,pushStub:[429,200]});

 stage='Local media reconciliation';
 const {MediaStorage}=dist('documents/media'),s=app.get(MediaStorage), database=app.get(dist('documents/database').Database);
 const {reconcileMedia}=dist('documents/reconcile-media');
 const orphan=sha('old-orphan'),fresh=sha('fresh'),manifest=sha('manifest-only');
 for(const key of [orphan,fresh,manifest])await s.put(key,'image/png',photo);
 const old=new Date(Date.now()-25*3600*1000);
 for(const key of [orphan,doc.object_key,manifest]) await fs.utimes(join(mediaDir,key),old,old);
 await q('INSERT INTO media_uploads(object_key,factory_id,mime_type,size_bytes,sha256) VALUES($1,$2,$3,$4,$5)',[manifest,fa,'image/png',photo.length,sha(photo)]);
 A.deepEqual(await reconcileMedia(database,s),{candidates:1,removed:0,mode:'report'});
 A.ok((await fs.stat(join(mediaDir,orphan))).isFile());
 A.deepEqual(await reconcileMedia(database,s,true),{candidates:1,removed:1,mode:'cleanup'});
 await A.rejects(fs.stat(join(mediaDir,orphan)),{code:'ENOENT'});
 for(const key of [doc.object_key,fresh,manifest])A.ok((await fs.stat(join(mediaDir,key))).isFile());
 step(stage,{candidates:1,removed:1,retained:['attached','fresh','manifest-only']});
}
async function reads(){
 stage='Traceability, Analytics, Production Data and batch reads';
 const cap=async(operation,args,{scope=faPath,actor='owner',status=200}={})=>
   (await http(scope+'/capabilities/query',{actor,status,method:'POST',body:{operation,arguments:args,
     correlation_id:'22222222-2222-4222-8222-222222222222'}})).value;
 const line=await cap('get_document_lineage',{documentId:doc.document_id});
 A.deepEqual(line.result.revisions.map(r=>r.version),[2,1]);A.ok(line.result.revisions.every(r=>r.approved_at===null));
 A.equal(line.result.revisions[1].attempts_count,2);
 A.equal((await cap('get_document_lineage',{documentId:doc.document_id,beforeVersion:2})).result.revisions.length,1);
 await cap('get_document_lineage',{documentId:doc.document_id},{actor:'other',scope:fbPath,status:404});
 await cap('get_document_lineage',{documentId:doc.document_id},{actor:'other',status:403});
 await cap('get_document_lineage',{documentId:doc.document_id},{actor:'admin',status:403});
 const lotResult=await cap('get_lot_traceability',{lotId:lot});
 A.deepEqual(lotResult.missing_relations,['approved_intake','approved_milling']);
 const nonexistent=id();
 await cap('get_batch_traceability',{batchId:nonexistent},{status:404});
 A.equal((await cap('get_material_contributions',{lotId:lot})).data_status,'no_data');
 A.equal((await cap('get_lot_contribution_summary',{lotId:lot})).result.pageConsumedQuantityMl,'0');
 for(const op of ['get_production_summary','get_grade_distribution','get_production_metrics','get_production_insight','get_report_snapshot']){
   const current=await cap(op,op==='get_production_insight'?{...period,contributionBasis:'consumed_nira_by_lot_received_at'}:period);
   A.equal(current.data_status,'no_data',op);A.equal(current.correlation_id,'22222222-2222-4222-8222-222222222222');
 }
 A.equal((await cap('compare_production_periods',{first:period,second:period})).data_status,'no_data');
 await cap('get_production_summary',{...period,factoryId:fb},{status:400});
 const bp=faPath+'/production/batches';
 const batches=(await http(bp,{actor:'owner'})).value;A.deepEqual(batches.items??batches,[]);
 await http(bp+'/'+nonexistent,{actor:'owner',status:404});await http(bp,{actor:'other',status:403});
 const prod=(await http(faPath+'/production/production-report?'+new URLSearchParams(period),{actor:'admin'})).value;
 const capReport=(await cap('get_report_snapshot',period)).result;
 A.deepEqual(prod.totals,capReport.totals);A.deepEqual(prod.items,capReport.items);
 step(stage,{lineage:[2,1],lotRelations:lotResult.missing_relations,analyticStatus:'no_data',batchMatch:false});

 stage='Owner chat and report worker PDF/XLSX';
 process.env.REPORT_EXPORT_ENABLED='true';
 const session=(await http(faPath+'/owner-agent/sessions',{actor:'owner',method:'POST',status:201,body:{phone:ownerPhone}})).value;
 const ownerSay=async(messageId,body)=>(await bridge.handle(event(messageId,body,undefined,ownerPhone),{})).text;
 A.match(await ownerSay('owner-link','SAMBUNG '+session.code),/Sesi owner tersambung/);
 A.match(await ownerSay('owner-summary','ASISTEN produksi 2026-11-16'),/0|belum|Tidak ada/i);
 for(let n=0;n<2;n++)A.match(await ownerSay('owner-report','ASISTEN buat laporan 2026-11-16'),/sedang diproses/);
 A.equal(await count('sobatnira.report_exports'),1);
 const report=await row('SELECT id,status FROM sobatnira.report_exports');
 A.equal(report.status,'QUEUED');
 const path=faPath+'/report-exports', ownerPath=path+'/'+report.id;
 await http(ownerPath+'/files/pdf',{actor:'owner',status:409});
 const worker=app.get(dist('production/report-exports').ReportExports);
 A.equal(await worker.processOne(),true);
 const saved=(await http(ownerPath+'/snapshot',{actor:'owner'})).value;
 A.equal(saved.status,'READY');A.deepEqual(saved.snapshot.totals,prod.totals);
 const pdf=(await http(ownerPath+'/files/pdf',{actor:'owner'})).value, xlsx=(await http(ownerPath+'/files/xlsx',{actor:'owner'})).value;
 A.ok((await dep('pdf-lib').PDFDocument.load(pdf)).getPageCount()>0);
 const workbook=new (dep('exceljs').Workbook)();await workbook.xlsx.load(xlsx);A.ok(workbook.worksheets.length>=2);
 await http(ownerPath+'/files/pdf',{actor:'admin',status:404});
 await http(ownerPath+'/files/pdf',{actor:'other',status:403});
 await http(fbPath+'/report-exports/'+report.id+'/files/pdf',{actor:'other',status:404});
 A.equal(await bridge.deliverReportNotice(async ({to,replyToId,text})=>{
   A.equal(to,ownerPhone);A.equal(replyToId,'owner-report');A.match(text,/PDF dan XLSX/);return 'fake-report-receipt';
 }),true);
 A.deepEqual(await row('SELECT status,provider_receipt FROM sobatnira.report_export_notices'),{status:'SENT',provider_receipt:'fake-report-receipt'});
 const key=id(), params={actor:'admin',method:'POST',status:202,headers:{'Idempotency-Key':key},body:period};
 const adminReport=(await http(path,params)).value;
 A.equal((await http(path,params)).value.id,adminReport.id);
 await http(path,{...params,status:409,body:{...period,grade:'A'}});
 A.equal(await worker.processOne(),true);
 await http(path+'/'+adminReport.id+'/files/pdf',{actor:'admin'});
 await http(path+'/'+adminReport.id,{actor:'owner',status:404});
 step(stage,{ownerReportReady:true,adminHttpReport:202,notice:'SENT',pdfSHA:sha(pdf),xlsxSHA:sha(xlsx)});
}
async function official(){
 const counts={};for(const t of guard)counts[t]=await count(t);
 E.officialFinal=counts;
 A.ok(Object.entries(counts).every(([table,n])=>n===Number(officialBaseline.has(table))));
}
(async()=>{
 try{
   const started=Date.now();
   await capture();await reads();
   stage='Agent write boundary';
   await http(mobile('documents/'+doc.document_id+'/validate'),{method:'POST',headers:hdr,status:401,body:{}});
   await http(faPath+'/production/batches',{actor:'owner',method:'POST',status:403,body:{}});
   const rejected=await http(wa('owner-agent'),{method:'POST',headers:hdr,status:400,
     body:{phone:ownerPhone,chat:ownerPhone,action:'approve',messageId:'forbidden-synthetic'}});
   A.ok(rejected.value);
   const {createOperatorAgent}=await import(pathToFileURL(join(api,'integrations/openclaw/operator-agent.mjs')));
   let providerCalls=0;
   const adapter=createOperatorAgent({
     key:'fixture-only',model:'test/primary-v1',fallbackModel:'test/fallback-v1',providers:'test-provider',
     request:async()=> (++providerCalls % 2) ? new Response('',{status:429}) : Response.json({choices:[{
       message:{tool_calls:[{type:'function',function:{name:'select_help_intent',arguments:'{"intent":"GUIDE_CONFIRMATION"}'}}]},
     }]}),
   });
   for(let i=0;i<10;i++) A.equal(await measure('provider',()=>adapter('Cara konfirmasi draf?')),'GUIDE_CONFIRMATION');
   A.equal(providerCalls,20);
   step(stage,{reviewsRequireBearer:401,ownerBatchWrite:403,unknownAgentTool:400,providerCalls});
   stage='Factory deactivation behavior';
   await q('UPDATE sobatnira.factories SET is_active=false WHERE id=$1',[fa]);
   try {
     await http(mobile('review-tasks/'+task.id),{actor:'admin',status:404});
     await http(faPath+'/capabilities/query',{actor:'owner',method:'POST',status:403,body:{operation:'get_production_summary',arguments:period}});
     await http(wa('documents/'+doc.document_id+'/revisions/'+task.revision_id),
       {status:404,headers:{...hdr,'X-Operator-Phone':phone}});
     A.match(await say('inactive-status','STATUS'),/Belum ada|rujukan|Balas/i);
     step(stage,{review:404,ownerCapability:403,operatorStatus:404,operatorContactStillActive:true});
   } finally {await q('UPDATE sobatnira.factories SET is_active=true WHERE id=$1',[fa]);}
   stage='Final database invariant';
   await official();
   E.finalCounts={};
   for(const t of ['source_documents','document_submissions','document_revisions','document_jobs','extraction_attempts','operator_confirmations',
     'admin_review_tasks','admin_review_notifications','review_push_deliveries','sobatnira.report_exports'])E.finalCounts[t]=await count(t);
   A.equal(E.finalCounts.document_jobs,1);A.equal(E.finalCounts.admin_review_tasks,1);
   A.equal((await row('SELECT status FROM admin_review_tasks')).status,'PENDING_VALIDATION');
   step(stage,{officialRows:0,protectedTables:guard.length});
   const { display }=require('../pr05f2/native-journey.cjs');
   const truckAttempt=await row(`SELECT j.id AS job,a.id,a.completed_at FROM extraction_attempts a
     JOIN document_jobs j ON j.id=a.job_id WHERE j.revision_id=$1 AND a.error_code IS NULL`,[doc.revision_id]);
   E.executions=[display('DocumentProcessor', 'Synthetic HTTP OCR fixture', truckAttempt.job, truckAttempt.id,
     doc.revision_id, 'Generated truck fixture', 'Second attempt completed after HTTP 503',
     ['ocr-attempt-record','truck-clarification'], 'Revision and source digest matched',
     'Authorized draft confirmation exercised', started, +truckAttempt.completed_at, 1, 'COMPLETED', 'ocr_unavailable')];
   if(nativePython) {
     const { runNativeJourney }=require('../pr05f2/native-journey.cjs');
     E.native = await runNativeJourney({
       root, evidenceDir, stageDir, python:nativePython, base, ai, bridge, http, row, q, wa, mobile,
       faPath, period, event, phone, ownerPhone, hdr, doc, blob, task, guard, quote, count, lot, step,
       setStage:name=>{stage=name;},
       injectOcrFault:code=>{injectedOcrStatus=code;},
       worker:app.get(dist('documents/processing').DocumentProcessor),
       exporter:app.get(dist('production/report-exports').ReportExports),
       inboundText:messageId=>({provider:'BAILEYS',provider_message_id:messageId,chat_id:phone,
         sender_phone_e164:phone,provider_timestamp:new Date(time).toISOString(),message_type:'TEXT'}),
       approveFixture:async()=>{
         await http(mobile('documents/'+doc.document_id+'/validate'), {method:'POST',actor:'admin',
           headers:{'Idempotency-Key':id()},body:{revision_id:task.revision_id,expected_version:2,
             decision:'VALIDATED',lot_id:lot,supplier_id:supplier}});
         for(const table of ['public.document_approvals','sobatnira.intake_records','sobatnira.sugarcane_stock_movements'])
           officialBaseline.add(table);
       },
     });
   }
   if(ledgerFixture) {
     const {verifyLedger,holdBrowserFixture}=require('../pr05f3/verify-ledger.cjs');
     stage='Execution ledger reliability and security';
     const context={root,evidenceDir,base,token,stageDir,event,ownerPhone,phone,faPath,fbPath,fa,fb,hdr,
       http,row,q,doc,step,native:E.native,tenant:ta,factory:fa,
       ledger:app.get(dist('observability/execution-ledger').ExecutionLedger),
       serviceDb:app.get(dist('database/database.service').DatabaseService),
       fixtureProducer:roleFixtureProducer};
     if (isolationFixture) {
       stage='PR-05F7A FCM runtime authority and cutover';
       const {verifyClaimIsolation}=require('../pr05f7a/verify-claim-isolation.cjs');
       E.claimIsolation=await verifyClaimIsolation({...context,app,dbname,actors,task,otherTenant:tb,
         push:app.get(dist('documents/review-push').ReviewPush)});
     } else if (cutoverFixture) {
       stage='PR-05F7 controlled cutover';
       const {verifyCutover}=require('../pr05f7/verify-cutover.cjs');
       E.cutover=await verifyCutover({...context,app,bridge,wa,task,dbname,actors,
         push:app.get(dist('documents/review-push').ReviewPush),
         inspect:dist('database/cutover-preflight').inspectCutover});
     } else if (continuityFixture) {
       stage='PR-05F6 recovery fault injection';
       const {verifyRecovery}=require('../pr05f6/verify-recovery.cjs');
       E.continuity=await verifyRecovery({...context,app,bridge,wa,ai,task,actors,sha,period,
         setExtractionHook: hook=>{onContinuityExtraction=hook;},
         push:app.get(dist('documents/review-push').ReviewPush),
         worker:app.get(dist('documents/processing').DocumentProcessor)});
     } else {
       E.ledger=await verifyLedger(context);
     }
     if(browserFixture) {
       stage='Owner dashboard fixture';
       if (!continuityFixture) {
         await q(`INSERT INTO public.ai_execution_outbox(factory_id,execution_id,task_id,correlation_id,document_id,
           source_record_id,capability,lifecycle_status,attempt_number)
           SELECT $1,gen_random_uuid(),$2,$2,$2,$2,capability,status,1
           FROM (VALUES ('whatsapp_notice','UNKNOWN_DELIVERY'),('invalid_fixture','QUEUED')) f(capability,status)`,
         [fa,doc.document_id]);
         A.equal(await context.ledger.drain(),2);
       }
       await holdBrowserFixture(context);
       step(stage);
     }
   }
 }catch(e){console.error(e);E.checks.push({name:stage,status:'FAIL',error:e.message});process.exitCode=1;}
 finally{
   try{
     if(db)await official();
     if(app)await app.close();
     if(mock)await new Promise(resolve=>mock.close(resolve));
     if(db)await db.end();
     if(E.db){await admin.query('DROP DATABASE '+quote(dbname));E.db.dropped=true;}
   }catch(e){console.error(e);E.cleanupError=e.message;process.exitCode=1;}
   finally{
     if(admin)await admin.end();
     E.timingsMs=timings;
     E.peakRssKiB=process.resourceUsage().maxRSS;
     await fs.writeFile(join(evidenceDir,nativePython?'native-e2e-result.json':'draft-safety-result.json'),JSON.stringify(E,null,2));
   }
 }
})();
