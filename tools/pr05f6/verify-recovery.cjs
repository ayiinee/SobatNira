const A=require('node:assert/strict');
const {randomUUID:id}=require('node:crypto');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {join}=require('node:path');
const {pathToFileURL}=require('node:url');

const ms=since=>Number((performance.now()-since).toFixed(3));

async function restart(c,path,provider,method) {
  const script=`(async()=>{
    const {createApplication}=require('./apps/api/dist/application');
    const Worker=require('./apps/api/dist/'+process.argv[1])[process.argv[2]];
    const app=await createApplication({envFile:false,env:{...process.env,LOG_LEVEL:'silent'}});
    if (process.argv[2]==='DocumentProcessor') process.env.AI_EXECUTION_LEDGER_ENABLED='true';
    const external=global.fetch;
    global.fetch=(input,init)=>{
      const url=new URL(input instanceof Request?input.url:input);
      if(url.protocol!=='http:' || url.hostname!=='127.0.0.1') throw new Error('Only loopback fixture HTTP is allowed');
      return external(input,init);
    };
    try { console.log(JSON.stringify(await app.get(Worker)[process.argv[3]]())); }
    finally { await app.close(); }
  })().catch(error=>{console.error(error.name,error.message);process.exitCode=1});`;
  const start=performance.now();
  const child=spawn(process.execPath,['-e',script,path,provider,method],{cwd:c.root,
    env:{...process.env,AI_EXECUTION_LEDGER_ENABLED:'false',DOCUMENT_WORKER_ENABLED:'false',REPORT_EXPORT_ENABLED:'false'},
    stdio:['ignore','pipe','pipe'],windowsHide:true});
  const output=[], errors=[];
  child.stdout.on('data',chunk=>output.push(chunk));
  child.stderr.on('data',chunk=>errors.push(chunk));
  const timeout=setTimeout(()=>child.kill(),30_000);
  try {
    const [code]=await once(child,'close');
    A.equal(code,0,Buffer.concat(errors).toString());
    return {result:JSON.parse(Buffer.concat(output).toString().trim()),ms:ms(start)};
  } finally { clearTimeout(timeout); }
}

async function drain(c) {
  while (await c.ledger.drain()) {}
}

async function delivery(c) {
  const {http,wa,hdr,row,q,task,bridge}=c;
  const protocol={...hdr,'X-SobatNira-Dispatch-Protocol':'2'};
  const post=(path,body,headers=hdr)=>http(wa(path),{method:'POST',headers,body}).then(r=>r.value);
  await q(`INSERT INTO whatsapp_notices(revision_id,kind) VALUES($1,'ADMIN_RETURNED')
    ON CONFLICT(revision_id,kind) DO UPDATE SET status='QUEUED',attempts=0,available_at=clock_timestamp()`,[task.revision_id]);
  const first=(await post('notices/claim',undefined,protocol)).notice;
  A.ok(first.dispatch_v2);
  const expire=()=>q("UPDATE whatsapp_notices SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1",[first.id]);
  const begin=notice=>post('notices/'+notice.id+'/begin',{claim_token:notice.claim_token});
  await expire();
  const beginRecovery=performance.now();
  const claims=await Promise.all([post('notices/claim',undefined,protocol),post('notices/claim',undefined,protocol)]);
  const recoveryMs=ms(beginRecovery);
  const [replacement]=claims.flatMap(result=>result.notice?[result.notice]:[]);
  A.equal(claims.filter(result=>result.notice).length,1);
  A.notEqual(replacement.claim_token,first.claim_token);
  A.equal((await begin(first)).ready,false);
  A.equal((await begin(replacement)).ready,true);
  A.equal((await begin(replacement)).ready,false);
  await expire();
  A.deepEqual(await post('notices/claim',undefined,protocol),{notice:null});
  A.deepEqual(await row('SELECT status,provider_message_id FROM whatsapp_notices WHERE id=$1',[first.id]),
    {status:'UNKNOWN_DELIVERY',provider_message_id:null});
  await drain(c);
  const unknown=(await http(c.faPath+'/ai-executions?status=UNKNOWN_DELIVERY',{actor:'owner'})).value;
  A.ok(unknown.items.some(item=>item.execution_id===first.id));
  const receipt={claim_token:replacement.claim_token,outcome:'SENT',provider_message_id:'synthetic-late-receipt'};
  const complete=body=>post('notices/'+first.id+'/result',body);
  A.equal((await complete({...receipt,claim_token:first.claim_token})).acknowledged,false);
  A.equal((await complete(receipt)).acknowledged,true);
  A.equal((await complete(receipt)).acknowledged,true);
  A.equal((await complete({...receipt,provider_message_id:'different-receipt'})).acknowledged,false);
  await drain(c);
  const waEvents=(await q(`SELECT lifecycle_status FROM sobatnira.ai_execution_events WHERE execution_id=$1 ORDER BY event_no`,[first.id])).rows;
  A.equal(waEvents.filter(e=>e.lifecycle_status==='SUCCEEDED').length,1);

  const {createBridge}=await import(pathToFileURL(join(c.root,'apps/api/integrations/openclaw/index.mjs')));
  let sends=0, results=0;
  const localBridge=createBridge({apiUrl:c.base,token:c.token,mediaDir:c.stageDir,request:async (url,init)=>{
    const response=await fetch(url,init);
    if (new URL(url).pathname.endsWith('/complete') && ++results===1) {
      A.equal((await response.json()).recorded,true);
      throw new TypeError('synthetic lost local acknowledgement');
    }
    return response;
  },ownerAgent:true});
  const report=await row("SELECT id,artifacts FROM sobatnira.report_exports WHERE delivery_target IS NOT NULL");
  await q(`UPDATE sobatnira.report_export_notices SET status='QUEUED',attempts=0,available_at=clock_timestamp(),
    provider_receipt=NULL,dispatch_claim=NULL WHERE report_id=$1`,[report.id]);
  A.equal(await localBridge.deliverReportNotice(async ()=>{sends++;return 'synthetic-report-ack';}),true);
  A.equal(await bridge.deliverReportNotice(async ()=>{sends++;}),false);
  A.equal(sends,1);
  A.equal(results,2);

  const reportPath=c.faPath+'/report-exports/'+report.id+'/files/';
  const original={};
  for (const format of ['pdf','xlsx']) original[format]=c.sha((await http(reportPath+format,{actor:'owner'})).value);
  await q(`UPDATE sobatnira.report_exports SET status='PROCESSING',claim_token=$2,
    lease_until=clock_timestamp()-interval '1 second',finished_at=NULL,artifacts=NULL WHERE id=$1`,[report.id,id()]);
  const reportRestart=await restart(c,'production/report-exports','ReportExports','processOne');
  A.equal(reportRestart.result,true);
  for (const format of ['pdf','xlsx']) {
    const file=(await http(reportPath+format,{actor:'owner'})).value;
    A.equal(c.sha(file),report.artifacts[format].sha256);
    A.equal(c.sha(file),original[format]);
  }
  A.equal((await row('SELECT status FROM sobatnira.report_export_notices WHERE report_id=$1',[report.id])).status,'SENT');

  const afterPush=id();
  await q(`UPDATE review_push_deliveries SET status='SENDING',claim_id=$1,dispatch_claim=$1,dispatch_protocol=2,
    provider_receipt=NULL,available_at=clock_timestamp()-interval '1 second' WHERE task_id=$2`,[afterPush,task.id]);
  c.push.send=async()=>{A.fail('Expired, potentially dispatched FCM attempt was resent');};
  A.deepEqual(await Promise.all([c.push.processOne(),c.push.processOne()]),[false,false]);
  A.equal((await row('SELECT status FROM review_push_deliveries WHERE task_id=$1',[task.id])).status,'UNKNOWN_DELIVERY');
  await drain(c);
  const fcm=(await http(c.faPath+'/ai-executions?capability=fcm&status=UNKNOWN_DELIVERY',{actor:'owner'})).value;
  A.equal(fcm.counts.total,1);
  A.equal((await http(c.fbPath+'/ai-executions?capability=fcm',{actor:'other'})).value.counts.total,0);
  c.step('Durable dispatch fencing, late receipt, report restart and FCM ambiguity');
  return {whatsapp:{concurrentClaims:2,successfulClaims:1,terminalReceipts:1,recoveryMs},
    report:{sends,localCompletionAttempts:results,restartMs:reportRestart.ms,verifiedArtifacts:original},
    fcm:{concurrentPollers:2,resends:0,status:'UNKNOWN_DELIVERY'}};
}

async function poison(c) {
  const {q,row,ledger,http}=c;
  const documentB=id();
  await q("INSERT INTO public.source_documents(id,factory_id,document_type) VALUES($1,$2,'PRODUCTION_NOTE')",[documentB,c.fb]);
  const append=(event,factory,run,capability='ocr',state='QUEUED')=>q(`
    INSERT INTO public.ai_execution_outbox(event_id,factory_id,execution_id,task_id,correlation_id,source_record_id,
    capability,lifecycle_status,attempt_number,document_id) VALUES($1,$2,$3,$3,$3,$3,$4,$5,0,$6)`,
    [event,factory,run,capability,state,factory===c.fa?c.doc.document_id:documentB]);
  const issue=event=>row(`SELECT state,attempts,sqlstate,history FROM sobatnira.ai_execution_ingest_issues
    WHERE source='ocr' AND event_id=$1`,[event]);
  const count=async event=>(await row(`SELECT count(*)::int AS n FROM sobatnira.ai_execution_events WHERE event_id=$1`,[event])).n;
  const [bad,temporary,goodA,goodB,runA,runB]=Array.from({length:6},id);
  const sizes=()=>row(`SELECT pg_total_relation_size('sobatnira.ai_execution_events')::int events,
    pg_total_relation_size('sobatnira.ai_execution_ingest_issues')::int issues`);
  const before=await sizes();
  const memoryBefore=process.memoryUsage().rss;
  await append(bad,c.fa,id(),'invalid_fixture');
  await append(temporary,c.fa,id());
  await append(goodA,c.fa,runA);
  await append(goodB,c.fb,runB);
  await q(`CREATE FUNCTION pg_temp.continuity_fault() RETURNS trigger LANGUAGE plpgsql AS
    $$ BEGIN RAISE EXCEPTION 'Synthetic single-event failure'; END $$;
    CREATE TRIGGER continuity_fault BEFORE INSERT ON sobatnira.ai_execution_events
    FOR EACH ROW WHEN (NEW.event_id='${temporary}'::uuid) EXECUTE FUNCTION pg_temp.continuity_fault()`);
  const start=performance.now();
  const firstDrain=await Promise.all([ledger.drain(),ledger.drain()]);
  const concurrentDrainMs=ms(start);
  A.deepEqual(firstDrain.sort((a,b)=>a-b),[0,4]);
  A.equal(await count(goodA),1); A.equal(await count(goodB),1);
  A.equal((await issue(bad)).state,'DEAD_LETTER');
  A.equal((await issue(bad)).sqlstate,'23514');
  A.equal((await issue(temporary)).attempts,1);
  A.equal(await ledger.drain(),0);
  const view=async (factory,actor)=>(await http(factory+'/ai-executions',{actor})).value.ingest;
  A.deepEqual(await view(c.faPath,'owner'),{retrying:1,dead_letter:1});
  A.deepEqual(await view(c.fbPath,'other'),{retrying:0,dead_letter:0});
  const durations=[];
  for(let attempt=2;attempt<=3;attempt++) {
    await q("UPDATE sobatnira.ai_execution_ingest_issues SET retry_at=clock_timestamp() WHERE event_id=$1",[temporary]);
    const started=performance.now();
    const results=await Promise.all([ledger.drain(),ledger.drain()]);
    durations.push(ms(started));
    A.deepEqual(results.sort(),[0,1]);
    A.equal((await issue(temporary)).attempts,attempt);
  }
  A.equal((await issue(temporary)).state,'DEAD_LETTER');
  A.equal((await issue(temporary)).history.length,3);
  A.equal((await row('SELECT count(*)::int AS n FROM public.ai_execution_outbox WHERE event_id=ANY($1::uuid[])',
    [[bad,temporary]])).n,2);
  A.equal((await row("SELECT has_function_privilege('sobatnira_app','sobatnira.replay_ai_dead_letter(text,uuid)','EXECUTE') AS allowed")).allowed,false);
  await q('DROP TRIGGER continuity_fault ON sobatnira.ai_execution_events');
  A.equal((await row("SELECT sobatnira.replay_ai_dead_letter('ocr',$1) AS replayed",[temporary])).replayed,true);
  const recovery=await restart(c,'observability/execution-ledger','ExecutionLedger','drain');
  A.equal(recovery.result,1);
  A.deepEqual((await issue(temporary)).history.map(event=>event.state),['RETRYING','RETRYING','DEAD_LETTER','REPLAY','RECOVERED']);
  A.equal(await count(temporary),1);
  A.equal((await row("SELECT sobatnira.replay_ai_dead_letter('ocr',$1) AS replayed",[temporary])).replayed,false);
  const duplicateStart=performance.now();
  await append(goodA,c.fa,runA);
  A.equal(await ledger.drain(),1);
  const duplicateMs=ms(duplicateStart);
  A.equal(await count(goodA),1);
  await append(goodA,c.fa,runA,'ocr','SUCCEEDED');
  A.equal(await ledger.drain(),1);
  A.equal((await issue(goodA)).state,'DEAD_LETTER');
  A.equal((await row('SELECT lifecycle_status FROM sobatnira.ai_execution_events WHERE event_id=$1',[goodA])).lifecycle_status,'QUEUED');
  const providerRun=id();
  await append(id(),c.fa,providerRun,'gemini','SUCCEEDED');
  A.equal(await ledger.drain(),1);
  await append(id(),c.fa,providerRun,'gemini','RUNNING');
  A.equal(await ledger.drain(),1);
  A.equal((await row('SELECT lifecycle_status FROM sobatnira.ai_execution_heads WHERE execution_id=$1',[providerRun])).lifecycle_status,'SUCCEEDED');
  const disconnected=id();
  await append(disconnected,c.fa,id());
  await q(`CREATE FUNCTION pg_temp.continuity_disconnect() RETURNS trigger LANGUAGE plpgsql AS
    $$ BEGIN PERFORM pg_sleep(15); RETURN NEW; END $$;
    CREATE TRIGGER continuity_disconnect BEFORE INSERT ON sobatnira.ai_execution_events
    FOR EACH ROW WHEN (NEW.event_id='${disconnected}'::uuid) EXECUTE FUNCTION pg_temp.continuity_disconnect()`);
  const failure=A.rejects(ledger.drain());
  failure.catch(()=>{});
  try {
    let active;
    for(let attempt=0;attempt<50 && !active;attempt++) {
      active=await row(`SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND wait_event='PgSleep'
        AND query LIKE 'SELECT sobatnira.collect_ai_execution_events(%' AND pid<>pg_backend_pid()`);
      if (!active) await new Promise(resolve=>setTimeout(resolve,40));
    }
    A.ok(active,'Collector never entered the disposable connection fault');
    A.equal((await row('SELECT pg_terminate_backend($1) AS stopped',[active.pid])).stopped,true);
    await failure;
    A.equal(await count(disconnected),0);
    A.ok(await row('SELECT 1 FROM public.ai_execution_outbox WHERE event_id=$1',[disconnected]));
  } finally { await q('DROP TRIGGER continuity_disconnect ON sobatnira.ai_execution_events'); }
  const reconnect=performance.now();
  A.equal(await ledger.drain(),1);
  const connectionResetRecoveryMs=ms(reconnect);
  A.equal(await count(disconnected),1);
  c.step('Poison isolation, bounded retry, privileged replay and event-content conflicts');
  return {concurrentDrainMs,retryMs:durations,restartedCollectorMs:recovery.ms,duplicateMs,connectionResetRecoveryMs,
    lateStartPreservedTerminal:true,disconnectedTransactionRolledBack:true,
    bytesBefore:before,bytesAfter:await sizes(),rssBeforeBytes:memoryBefore,rssAfterBytes:process.memoryUsage().rss};
}

async function extraction(c) {
  const inbound={...c.event('continuity-photo','BARU'),media:[{path:join(c.stageDir,'truck.png'),contentType:'image/png'}]};
  A.match((await c.bridge.handle(inbound,{})).text,/Foto diterima/);
  const job=await c.row(`SELECT j.id,j.revision_id,r.document_id FROM document_jobs j
    JOIN document_revisions r ON r.id=j.revision_id WHERE j.status='QUEUED'`);
  A.ok(job);
  const originalRequest=id(), expiredClaim=id();
  await c.q(`UPDATE document_jobs SET status='PROCESSING',attempts=1,claim_token=$2,execution_request_id=$3,
    lease_until=clock_timestamp()-interval '1 second' WHERE id=$1`,[job.id,expiredClaim,originalRequest]);
  const endpoint='/internal/v1/ocr/observations/gemini';
  const checkpoint=(body,status=200)=>c.http(endpoint,{method:'POST',headers:{'X-Internal-Service-Token':c.ai},body,status});
  const identity={job:job.id,claim:expiredClaim,document:job.document_id,revision:job.revision_id,request:originalRequest,
    ordinal:1,phase:'start',duration:null,error:null};
  await checkpoint(identity,404);
  let first=true, observation;
  c.setExtractionHook(async request=>{
    if(!first) return;
    first=false;
    A.deepEqual(request.options,{checkpoint_gemini:true});
    A.equal(request.image.media_job_id,job.id);
    observation={...identity,claim:request.image.media_claim_id,request:request.request_id};
    await checkpoint({...observation,request:id()},404);
    await checkpoint({...observation,revision:id()},404);
    await checkpoint(observation);
    await checkpoint(observation);
    const finish={...observation,phase:'finish',duration:12,error:null};
    await checkpoint(finish);
    await checkpoint(finish);
    await checkpoint({...finish,duration:50},409);
    return 503;
  });
  const afterCrash=await restart(c,'documents/processing','DocumentProcessor','processOne');
  A.equal(afterCrash.result,true);
  c.setExtractionHook(undefined);
  A.deepEqual(await c.row('SELECT status,attempts FROM document_jobs WHERE id=$1',[job.id]),
    {status:'QUEUED',attempts:2});
  await checkpoint({...observation,phase:'finish',duration:12},404);
  await drain(c);
  const timeline=(await c.q(`SELECT lifecycle_status,attempt_number FROM sobatnira.ai_execution_events
    WHERE capability='gemini' AND source_record_id=$1 ORDER BY event_no`,[observation.request])).rows;
  A.deepEqual(timeline,[{lifecycle_status:'RUNNING',attempt_number:1},{lifecycle_status:'SUCCEEDED',attempt_number:1}]);
  A.equal((await c.row('SELECT error_code FROM extraction_attempts WHERE id=$1',[observation.request])).error_code,'OCR_UNAVAILABLE');
  A.equal(await c.worker.processOne(),false);
  await c.q('UPDATE document_jobs SET available_at=clock_timestamp() WHERE id=$1',[job.id]);
  const afterLoss=await restart(c,'documents/processing','DocumentProcessor','processOne');
  A.equal(afterLoss.result,true);
  A.deepEqual(await c.row('SELECT status,attempts FROM document_jobs WHERE id=$1',[job.id]),{status:'COMPLETED',attempts:3});
  c.step('OCR process restart, Gemini response loss and stale claim fencing');
  return {crashRecoveryMs:afterCrash.ms,retryAfterLostResponseMs:afterLoss.ms,geminiEvents:timeline};
}

async function verifyRecovery(c) {
  process.env.AI_EXECUTION_LEDGER_ENABLED='true';
  await drain(c);
  const dispatch=await delivery(c);
  const ingestion=await poison(c);
  const ocr=await extraction(c);
  return {dispatch,ingestion,ocr,fixtureOnly:true};
}

module.exports={verifyRecovery};
