const A=require('node:assert/strict');
const {execFileSync,spawn}=require('node:child_process');
const {randomUUID:id,createHash,generateKeyPairSync,sign}=require('node:crypto');
const {readFile,writeFile}=require('node:fs/promises');
const {join}=require('node:path');
const {once}=require('node:events');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

async function child(args,env,cwd) {
  const processHandle=spawn(process.execPath,args,{env,cwd,windowsHide:true,stdio:['ignore','ignore','pipe']});
  let errors='';
  processHandle.stderr.on('data',chunk=>{errors+=chunk;});
  const timer=setTimeout(()=>processHandle.kill(),25_000);
  try {
    const [code]=await once(processHandle,'close');
    A.equal(errors,'');
    return code;
  } finally { clearTimeout(timer); }
}

async function addOtherFactory(c) {
  const [user,operator,message,media,document,submission,revision,task,registration]=Array.from({length:9},id);
  const installation='B'.repeat(22);
  await c.q("INSERT INTO auth.users VALUES($1,'authenticated','authenticated','synthetic-b@example.invalid',now(),now())",[user]);
  await c.q('INSERT INTO sobatnira.tenant_memberships(tenant_id,user_id) VALUES($1,$2)',[c.otherTenant,user]);
  await c.q("INSERT INTO sobatnira.factory_memberships(tenant_id,factory_id,user_id,role) VALUES($1,$2,$3,'admin')",[c.otherTenant,c.fb,user]);
  await c.q("INSERT INTO review_memberships(user_id,factory_id,role) VALUES($1,$2,'ADMIN')",[user,c.fb]);
  await c.q("INSERT INTO operator_contacts(id,factory_id,display_name,phone_e164) VALUES($1,$2,'Synthetic B','+12025550198')",[operator,c.fb]);
  await c.q("INSERT INTO whatsapp_inbound_messages(id,operator_id,provider_message_id,event,fingerprint) VALUES($1::uuid,$2,$1::text,'{}','synthetic')",[message,operator]);
  await c.q("INSERT INTO media_assets(id,factory_id,object_key,mime_type,size_bytes,sha256) VALUES($1::uuid,$2,$1::text,'image/png',1,'synthetic')",[media,c.fb]);
  await c.q("INSERT INTO source_documents(id,factory_id,document_type) VALUES($1,$2,'PRODUCTION_NOTE')",[document,c.fb]);
  await c.q('INSERT INTO document_submissions(id,document_id,inbound_message_id,media_asset_id) VALUES($1,$2,$3,$4)',[submission,document,message,media]);
  await c.q('INSERT INTO document_revisions(id,document_id,submission_id,version) VALUES($1,$2,$3,1)',[revision,document,submission]);
  await c.q('UPDATE source_documents SET current_revision_id=$2 WHERE id=$1',[document,revision]);
  await c.q("INSERT INTO admin_review_tasks(id,document_id,revision_id,status) VALUES($1,$2,$3,'PENDING_VALIDATION')",[task,document,revision]);
  await c.q("INSERT INTO admin_review_notifications(user_id,task_id) VALUES($1,$2) ON CONFLICT DO NOTHING",[user,task]);
  await c.q('INSERT INTO review_push_installations(installation_id,user_id,factory_id,registration_id) VALUES($1,$2,$3,$4)',[installation,user,c.fb,registration]);
  await c.q('INSERT INTO review_push_deliveries(installation_id,user_id,task_id,registration_id) VALUES($1,$2,$3,$4)',[installation,user,task,registration]);
  return {task,user,installation};
}

async function verifyClaimIsolation(c) {
  const dist=name=>require(join(c.root,'apps/api/dist',name));
  const {Client}=require(join(c.root,'apps/api/node_modules/pg'));
  const {bindDatabasePrincipal}=dist('auth/factory-principal');
  const {inspectCutover}=dist('database/cutover-preflight');
  const {cutoverDatabaseFingerprint}=dist('database/cutover-evidence');
  const {preflightConnection}=dist('database/preflight');
  const runtime=process.env.DATABASE_URL;
  const runtimeRole=new URL(runtime).username;
  const key=process.env.DATABASE_FACTORY_ASSERTION_KEY;
  const authenticated=async (operation,principal={kind:'push'},commit=true)=>{
    const db=new Client({connectionString:runtime});
    await db.connect();
    try {
      await db.query('BEGIN');
      if(principal) await bindDatabasePrincipal(db,key,principal);
      const result=await operation(db);
      await db.query(commit?'COMMIT':'ROLLBACK');
      return result;
    } finally { await db.end(); }
  };
  const query=(sql,args,principal)=>authenticated(db=>db.query(sql,args),principal);
  const legacySource=execFileSync('git',['show','c071e545ba19896acb457229d105975677b24348:apps/api/src/documents/review-push.ts'],
    {cwd:c.root,encoding:'utf8'});
  const oldClaim=/`(WITH candidate AS \([\s\S]+?RETURNING p\.\*)`/.exec(legacySource)?.[1];
  const oldComplete=/`(UPDATE review_push_deliveries SET status=\$5[\s\S]+?WHERE \(installation_id,user_id,task_id,claim_id\)=\(\$1,\$2,\$3,\$4\))`/.exec(legacySource)?.[1];
  A.ok(oldClaim && oldComplete);
  const task=c.task.id;
  const {installation_id:installation,user_id:user,registration_id:registration}=await c.row(
    'SELECT installation_id,user_id,registration_id FROM review_push_deliveries WHERE task_id=$1',[task]);
  const reset=async (nonce,marker=null,version=2)=>{
    await c.q('UPDATE admin_review_notifications SET read_at=NULL WHERE task_id=$1',[task]);
    await c.q(`UPDATE review_push_deliveries SET status='SENDING',claim_id=$2,dispatch_claim=$3,dispatch_protocol=$4,
      provider_receipt=NULL,available_at=clock_timestamp()-interval '1 second',attempts=1 WHERE task_id=$1`,[task,nonce,marker,version]);
  };
  const expire=()=>c.q("UPDATE review_push_deliveries SET available_at=clock_timestamp()-interval '1 second' WHERE task_id=$1",[task]);
  const read=()=>c.row('SELECT status,claim_id,dispatch_claim,provider_receipt FROM review_push_deliveries WHERE task_id=$1',[task]);
  const claimSql='SELECT * FROM public.review_push_claim($1)';
  const claim=async nonce=>(await query(claimSql,[nonce])).rows;
  const begin=async nonce=>(await query('SELECT public.review_push_begin($1,$2,$3,$4,$5) ok',
    [installation,user,task,registration,nonce])).rows[0].ok;
  const finish=async (nonce,outcome,receipt=null,reg=registration)=>(await query(
    'SELECT public.review_push_finish($1,$2,$3,$4,$5,$6,$7) ok',[installation,user,task,reg,nonce,outcome,receipt])).rows[0].ok;

  const [old,next,competitor]=[id(),id(),id()];
  await reset(old);
  await A.rejects(query(oldClaim,[id()]),{code:'42501'});
  A.equal((await read()).claim_id,old);
  const racing=await Promise.allSettled([query(oldClaim,[id()]),claim(next),claim(competitor)]);
  A.equal(racing[0].reason?.code,'42501');
  A.equal(racing.slice(1).flatMap(result=>result.value).length,1);
  const winner=(await read()).claim_id;
  A.ok(winner===next || winner===competitor);
  await A.rejects(query(oldComplete,[installation,user,task,old,'SENT',0]),{code:'42501'});
  await A.rejects(query('DELETE FROM review_push_installations WHERE installation_id=$1 AND registration_id=$2',
    [installation,registration]),{code:'42501'});
  await A.rejects(query('SELECT review_push_revoke($1,$2)',[installation,user]),{code:'42501'});
  A.equal(await begin(old),false);
  A.equal(await finish(old,'SENT','stale-evidence'),false);
  A.equal(await begin(winner),true);
  A.equal(await begin(winner),false);
  await expire();
  const pending=await inspectCutover({query:c.q},c.dbname,'fixture',[runtimeRole]);
  A.equal(pending.expiredAmbiguousFcm,1);
  A.equal(pending.pendingReceiptReconciliation,1);
  await A.rejects(query(oldClaim,[id()]),{code:'42501'});
  A.equal((await read()).claim_id,winner);
  A.equal((await claim(id())).length,0);
  A.equal((await read()).status,'UNKNOWN_DELIVERY');
  A.equal(await finish(winner,'FAILED'),false);
  A.equal(await finish(winner,'SENT'),false);
  A.equal(await finish(winner,'SENT','fixture-fcm-receipt',id()),false);
  A.deepEqual(await Promise.all([finish(winner,'SENT','fixture-fcm-receipt'),finish(winner,'SENT','fixture-fcm-receipt')]),[true,true]);
  A.equal(await finish(winner,'SENT','different-receipt'),false);
  A.equal(await finish(winner,'UNKNOWN_DELIVERY'),false);
  A.equal((await read()).provider_receipt,'fixture-fcm-receipt');
  c.step('Legacy direct writes denied; one current claim and one terminal receipt');

  // A journal-authorized worker can restart with no retained provider result.
  const abandoned=id();
  await reset(abandoned,null,1);
  const restart=`(async()=>{
    const {createApplication}=require('./apps/api/dist/application');
    const {ReviewPush}=require('./apps/api/dist/documents/review-push');
    const app=await createApplication({envFile:false,env:{...process.env,LOG_LEVEL:'silent'}});
    try {
      const worker=app.get(ReviewPush);
      worker.send=async()=>{throw new Error('Ambiguous delivery was resent');};
      if(await worker.processOne()) throw new Error('A restarted worker reclaimed the ambiguous row');
    } finally { await app.close(); }
  })().catch(()=>{process.exitCode=1;});`;
  A.equal(await child(['-e',restart],{...process.env,DOCUMENT_WORKER_ENABLED:'false',
    AI_EXECUTION_LEDGER_ENABLED:'false',REPORT_EXPORT_ENABLED:'false'},c.root),0);
  A.equal((await read()).status,'UNKNOWN_DELIVERY');
  const previousSend=c.push.send;
  c.push.send=async()=>A.fail('A restarted poller resent an ambiguous attempt');
  try {
    A.deepEqual(await Promise.all([c.push.processOne(),c.push.processOne()]),[false,false]);
    A.equal((await read()).status,'UNKNOWN_DELIVERY');
    A.equal((await read()).dispatch_claim,abandoned);
    await c.q(`UPDATE review_push_deliveries SET status='QUEUED',claim_id=NULL,dispatch_claim=NULL,
      available_at=clock_timestamp()+interval '60 seconds' WHERE task_id=$1`,[task]);
    const queuedLegacy=await inspectCutover({query:c.q},c.dbname,'fixture',[runtimeRole]);
    A.equal(queuedLegacy.pendingReceiptReconciliation,1);
    A.equal(await c.push.processOne(),false);
    A.equal((await read()).status,'UNKNOWN_DELIVERY');
  } finally { c.push.send=previousSend; }
  const other=await addOtherFactory(c);
  await reset(id());
  await A.rejects(query(claimSql,[id()],{kind:'user',actor:user,factory:c.fa}),{code:'42501'});
  await A.rejects(query(claimSql,[id()],null),{code:'42501'});
  const discarded=id();
  A.equal((await authenticated(db=>db.query(claimSql,[discarded]),{kind:'push'},false)).rowCount,1);
  const leases=(await Promise.all([claim(id()),claim(id())])).flat();
  A.equal(leases.length,2);
  A.deepEqual(leases.map(d=>d.task_id).sort(),[task,other.task].sort());
  A.ok(leases.every(d=>d.claim_id!==discarded));
  const sends=[];
  for(const lease of leases) {
    const [a,b,d,e,f]=[lease.installation_id,lease.user_id,lease.task_id,lease.registration_id,lease.claim_id];
    const marker=await query('SELECT public.review_push_begin($1,$2,$3,$4,$5) ok',[a,b,d,e,f]);
    A.equal(marker.rows[0].ok,true);
    sends.push(d);
    const settled=await query('SELECT public.review_push_finish($1,$2,$3,$4,$5,$6,$7) ok',
      [a,b,d,e,f,'SENT','fixture-two-factory-'+sends.length]);
    A.equal(settled.rows[0].ok,true);
  }
  c.step('Restart quarantine, rollback recovery and two-factory claims without leaked worker authority');

  const inspected=await inspectCutover({query:c.q},c.dbname,'fixture',[runtimeRole]);
  A.equal(inspected.fcmClaimIsolation,'PASS');
  await c.q('GRANT UPDATE (status) ON public.review_push_deliveries TO '+runtimeRole);
  try {
    const drift=await inspectCutover({query:c.q},c.dbname,'fixture',[runtimeRole]);
    A.equal(drift.fcmClaimIsolation,'BLOCKED');
  } finally { await c.q('REVOKE UPDATE (status) ON public.review_push_deliveries FROM '+runtimeRole); }

  const testTarget=new URL(runtime); testTarget.username='synthetic_admin';
  const env={...process.env,SOBATNIRA_PREFLIGHT_DATABASE_URL:testTarget.href};
  const binding={target:'fixture',environment:'synthetic-local',cohort:'review-push-current',
    databaseFingerprint:cutoverDatabaseFingerprint('fixture',preflightConnection('fixture',env))};
  const inventoryKey=generateKeyPairSync('ed25519'), approvalKey=generateKeyPairSync('ed25519');
  const publicBytes=key=>key.export({type:'spki',format:'der'}).toString('base64url');
  const current='sha256:'+'a'.repeat(64), legacy='sha256:'+'b'.repeat(64);
  const trust=Buffer.from(JSON.stringify({schemaVersion:1,...binding,currentVersion:current,legacyVersions:[legacy],
    applicationRoles:[runtimeRole],inventoryPublicKey:publicBytes(inventoryKey.publicKey),approvalPublicKey:publicBytes(approvalKey.publicKey)}));
  env.SOBATNIRA_CUTOVER_TRUST_SHA256=sha(trust);
  const trustPath=join(c.evidenceDir,'synthetic-trust.json');
  await writeFile(trustPath,trust,{flag:'wx'});
  const checkedAt=Date.now()-5000;
  const payload={schemaVersion:1,...binding,coverageComplete:true,checkedAt,legacyShutdownAt:checkedAt-1000,
    processes:[{id:'legacy-fixture',version:legacy,protocol:1,state:'STOPPED'},
      {id:'current-fixture',version:current,protocol:2,state:'READY'}]};
  const seal=(object,key)=>{
    const bytes=Buffer.from(JSON.stringify(object));
    return {digest:sha(bytes),file:JSON.stringify({payload:bytes.toString('base64url'),signature:sign(null,bytes,key).toString('base64url')})};
  };
  const inventory=seal(payload,inventoryKey.privateKey);
  const approvalFor=(digest,key=approvalKey.privateKey)=>seal({schemaVersion:1,...binding,inventorySha256:digest,
    decision:'APPROVED',checkedAt:checkedAt+1000},key);
  const approval=approvalFor(inventory.digest);
  const run=async (name,expected,inputs={})=>{
    const report=join(c.evidenceDir,'gate-'+name+'.json');
    const args=[join(c.root,'apps/api/dist/database/cutover-preflight.js'),'--target','fixture','--json',report];
    if(inputs.trust!==false) args.push('--trust',trustPath);
    for(const kind of ['inventory','approval']) if(inputs[kind]) {
      const path=join(c.evidenceDir,'synthetic-'+name+'-'+kind+'.json');
      await writeFile(path,inputs[kind].file,{flag:'wx'});
      args.push('--'+kind,path);
    }
    A.equal(await child(args,env,c.root),expected);
    const output=await readFile(report,'utf8');
    A.ok(!output.includes('postgres://') && !output.includes(c.dbname) && !output.includes(runtimeRole));
    return JSON.parse(output);
  };
  A.equal((await run('missing',2)).processInventory,'NOT_RUN');
  A.equal((await run('no-trust',2,{trust:false,inventory,approval})).processInventory,'NOT_RUN');
  A.equal((await run('mismatch',2,{inventory:seal({...payload,cohort:'another-cohort'},inventoryKey.privateKey)})).processInventory,'BLOCKED');
  A.equal((await run('database-mismatch',2,{inventory:seal({...payload,databaseFingerprint:'0'.repeat(64)},inventoryKey.privateKey)})).processInventory,'BLOCKED');
  A.equal((await run('partial',2,{inventory:seal({...payload,coverageComplete:false},inventoryKey.privateKey)})).processInventory,'BLOCKED');
  A.equal((await run('expired',2,{inventory:seal({...payload,checkedAt:checkedAt-20*60_000,
    legacyShutdownAt:checkedAt-20*60_000},inventoryKey.privateKey)})).processInventory,'BLOCKED');
  A.equal((await run('forged',2,{inventory:seal(payload,approvalKey.privateKey)})).processInventory,'BLOCKED');
  const mixed=seal({...payload,processes:[{...payload.processes[0],state:'RUNNING'},payload.processes[1]]},inventoryKey.privateKey);
  A.equal((await run('mixed',2,{inventory:mixed,approval:approvalFor(mixed.digest)})).legacyPresent,true);
  A.equal((await run('no-approval',2,{inventory})).operationalApproval,'NOT_RUN');
  A.equal((await run('bad-approval',2,{inventory,approval:approvalFor(inventory.digest,inventoryKey.privateKey)})).operationalApproval,'BLOCKED');
  const verified=await run('verified',0,{inventory,approval});
  A.equal(verified.status,'PASS');
  A.equal(verified.processInventory,'PASS');
  A.equal(verified.operationalApproval,'PASS');
  A.equal(verified.fcmClaimIsolation,'PASS');
  A.equal(verified.activeLegacyClaims,0);
  A.equal(verified.pendingReceiptReconciliation,0);
  c.step('Independent inventory and authorization signatures verified against the fenced database');

  while(await c.ledger.drain()) {}
  const phases=(await c.q("SELECT lifecycle_status FROM sobatnira.ai_execution_events WHERE capability='fcm' AND source_record_id=$1 ORDER BY event_no",[task])).rows;
  A.ok(phases.some(p=>p.lifecycle_status==='UNKNOWN_DELIVERY'));
  A.equal(phases.at(-1).lifecycle_status,'SUCCEEDED');
  return {legacyDenied:true,ids:[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16],
    concurrentFactories:2,duplicateUnknownSends:0,cutoverGate:'PASS',reconciliation:'PASS'};
}

module.exports={verifyClaimIsolation};
