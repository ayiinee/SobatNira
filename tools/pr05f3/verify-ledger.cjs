const A=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {createServer}=require('node:http');
const {writeFile,access}=require('node:fs/promises');
const {join}=require('node:path');
const {pathToFileURL}=require('node:url');
const {setTimeout:delay}=require('node:timers/promises');

async function restartedConsumer(c) {
  const script=`(async()=>{
    const {createApplication}=require('./apps/api/dist/application');
    const {ExecutionLedger}=require('./apps/api/dist/observability/execution-ledger');
    const app=await createApplication({envFile:false,env:{...process.env,LOG_LEVEL:'silent'}});
    try { console.log(await app.get(ExecutionLedger).drain()); }
    finally { await app.close(); }
  })().catch(()=>{process.exitCode=1});`;
  const child=spawn(process.execPath,['-e',script],{cwd:c.root,
    env:{...process.env,AI_EXECUTION_LEDGER_ENABLED:'false'},stdio:['ignore','pipe','pipe'],windowsHide:true});
  let output='';
  child.stdout.on('data',chunk=>{output+=chunk;});
  const timeout=setTimeout(()=>child.kill(),15_000);
  try {
    const [code]=await once(child,'close');
    A.equal(code,0,'Restarted consumer process did not finish');
    return Number(output.trim());
  } finally { clearTimeout(timeout); }
}

async function verifyLangflow(c, secret) {
  const {runLangflow}=await import(pathToFileURL(join(c.root,'tools/langflow-poc/production-insight.mjs')));
  const flowId=randomUUID(), request=randomUUID(), path=c.faPath+'/langflow-execution-observations';
  const first={request,flow:flowId,phase:'start',duration:null,error:null};
  const gatewaySecret='synthetic-test-langflow-gateway-secret';
  const headers={'x-poc-secret':gatewaySecret};
  const owner={actor:'owner',method:'POST',headers};
  await c.http(path,{...owner,status:404,body:first});
  process.env.SOBATNIRA_POC_GATEWAY_SECRET=gatewaySecret;
  await c.http(path,{method:'POST',headers,status:401,body:first});
  await c.http(path,{...owner,actor:'admin',status:403,body:first});
  await c.http(c.fbPath+'/langflow-execution-observations',{...owner,status:403,body:first});
  await c.http(path,{...owner,headers:{},status:403,body:first});
  await c.http(path,{...owner,status:400,body:{...first,flow:'invalid'}});
  await c.http(path,{...owner,status:400,body:{...first,prompt:secret}});
  for(let delivery=0;delivery<2;delivery++) await c.http(path,{...owner,body:first});

  let mode='ok', calls=0;
  const transport=createServer(async (req,res)=>{
    calls++;
    const valid=req.method==='POST' && req.url==='/api/v1/run/'+flowId &&
      req.headers['x-api-key']==='synthetic-flow-key' && (await new Response(req).json()).output_type==='chat';
    res.writeHead(valid?200:400,{'content-type':'application/json'}).end(JSON.stringify({
      outputs:[{outputs:[{results:{message:{text:mode==='ok'?JSON.stringify({fixture:secret}):secret}}}]}],
    }));
  });
  transport.listen(0,'127.0.0.1');
  await once(transport,'listening');
  try {
    const config={apiOrigin:c.base,tenantId:c.tenant,factoryId:c.factory,ownerToken:'owner',flowId,gatewaySecret,
      langflowOrigin:`http://127.0.0.1:${transport.address().port}`,langflowKey:'synthetic-flow-key',executionObservations:true};
    A.deepEqual(await runLangflow(config),{fixture:secret});
    mode='invalid';
    await A.rejects(runLangflow(config),error=>/sesuai kontrak/.test(error.message) && !error.message.includes(secret));
    A.equal(calls,2);
    return {flowId,request};
  } finally { await new Promise(resolve=>transport.close(resolve)); }
}

async function verifyLedger(c) {
  process.env.AI_EXECUTION_LEDGER_ENABLED='true';
  const root=c.faPath+'/ai-executions';
  const {http,row,q,ledger}=c;
  const {createBridge}=await import(pathToFileURL(join(c.root,'apps/api/integrations/openclaw/index.mjs')));
  const {createOperatorAgent}=await import(pathToFileURL(join(c.root,'apps/api/integrations/openclaw/operator-agent.mjs')));
  const {createOwnerNarrator}=await import(pathToFileURL(join(c.root,'apps/api/integrations/openclaw/owner-agent.mjs')));
  const {AdapterGuard}=require(join(c.root,'apps/api/dist/documents/ocr-documents.module'));
  A.ok(AdapterGuard);
  let providerCalls=0, observations=0, helpReceipts=0;
  const scripted=name=>({key:'synthetic-only',model:'fixture/primary',fallbackModel:'fixture/fallback',providers:'fixture',
    async request() {
      providerCalls++;
      if(providerCalls===1) return new Response(null,{status:429});
      return Response.json({choices:[{message:{tool_calls:[{type:'function',function:{name,arguments:
        JSON.stringify({intent:name==='select_help_intent'?'SHOW_DRAFT':'RINGKAS'})}}]}}]});
    }});
  const bridge=createBridge({apiUrl:c.base,token:c.token,mediaDir:c.stageDir,ownerAgent:true,executionTelemetry:true,
    classifyIntent:createOperatorAgent(scripted('select_help_intent')),
    narrateOwnerResult:createOwnerNarrator(scripted('select_owner_explanation')),
    async request(url,options){
      const result=await fetch(url,options);
      if(url.pathname.endsWith('/provider-observation')) {
        observations++;
        A.equal(result.status,200);
        const duplicate=await fetch(url,options);
        A.equal(duplicate.status,200);
      }
      if(url.pathname.endsWith('/help-observation') && result.ok) helpReceipts++;
      return result;
    }});
  const secret='synthetic-secret-never-store@example.invalid';
  await bridge.handle(c.event('ledger-help','Bagaimana membaca draf '+secret,'draft-v2'),{});
  await bridge.handle(c.event('ledger-owner','ASISTEN jelaskan produksi 2026-11-16 '+secret,undefined,c.ownerPhone),{});
  await bridge.handle(c.event('ledger-lineage','ASISTEN telusuri dokumen '+c.doc.document_id,undefined,c.ownerPhone),{});
  const plain=c.event('ledger-plain-help','BANTUAN');
  const helpPath='/internal/v1/whatsapp/owner-agent/help-observation';
  await http(helpPath,{method:'POST',headers:c.hdr,body:{phone:c.phone,message:plain.messageId,duration:1}});
  const plainReply=await bridge.handle(plain,{});
  A.deepEqual(await bridge.handle(plain,{}),plainReply);
  await bridge.handle(c.event('ledger-unknown-help','BANTUAN',undefined,'+12025550111'),{});
  await bridge.handle({...plain,conversationId:'12345@g.us'},{});
  A.equal(helpReceipts,2);
  await http(helpPath,{method:'POST',status:401,
    body:{phone:c.phone,message:plain.messageId,duration:0}});
  const langflow=await verifyLangflow(c,secret);
  A.equal(providerCalls,3);
  A.equal(observations,6);
  const before=await row('SELECT count(*)::int AS n FROM ai_execution_outbox');
  A.ok(before.n>0);
  A.ok(await ledger.drain()>0);
  A.equal((await row('SELECT count(*)::int AS n FROM ai_execution_outbox')).n,0);
  const capabilityKinds=(await q('SELECT DISTINCT capability FROM sobatnira.ai_execution_events ORDER BY capability')).rows.map(r=>r.capability);
  for(const cap of ['capture','ocr','ocr_upstream','ocr_fixture','gemini','clarification','review','fcm','analytics',
    'owner_query','report','report_notice','whatsapp_notice','openrouter','owner_openrouter','openclaw_help','langflow'])
    A.ok(capabilityKinds.includes(cap),cap);
  if(c.native) A.ok(capabilityKinds.includes('paddle'));
  const providerRuns=(await q(`SELECT execution_id,task_id,max(attempt_number)::int AS attempt,count(*)::int AS n
    FROM sobatnira.ai_execution_events WHERE capability IN ('openrouter','owner_openrouter')
    GROUP BY execution_id,task_id ORDER BY attempt`)).rows;
  A.equal(providerRuns.length,3);
  A.deepEqual(providerRuns.map(r=>r.n),[2,2,2]);
  A.equal(new Set(providerRuns.map(r=>r.task_id)).size,2);
  const owner={actor:'owner'};
  const flows=(await http(root+'?capability=langflow',owner)).value.items;
  A.equal(flows.length,3);
  A.deepEqual(flows.map(e=>e.lifecycle_status).sort(),['FAILED','RUNNING','SUCCEEDED']);
  A.ok(flows.every(e=>e.evidence_references[0].source_record_id===langflow.flowId));
  for(const flow of flows) {
    const history=(await http(root+'/'+flow.execution_id,owner)).value.items;
    A.equal(history.length,flow.task_id===langflow.request?1:2);
    A.equal(history[0].lifecycle_status,'RUNNING');
    if(flow.lifecycle_status==='FAILED') A.equal(history[1].error_code,'INVALID_RESPONSE');
    A.ok(!JSON.stringify(history).includes(secret));
    A.ok(!JSON.stringify(history).includes('synthetic-flow-key'));
  }
  const help=(await http(root+'?capability=openclaw_help',owner)).value.items;
  A.equal(help.length,1);
  A.equal(help[0].lifecycle_status,'SUCCEEDED');
  A.equal(help[0].duration_ms,1);
  await http(helpPath,{method:'POST',headers:c.hdr,body:{phone:c.phone,message:plain.messageId,duration:2}});
  A.ok(!JSON.stringify(help).includes(plain.messageId));
  c.step('Langflow attempt lifecycle and scoped deterministic OpenClaw help',{flows:flows.length,help:help.length});
  await http(root,{status:401});
  await http(root,{actor:'admin',status:403});
  await http(root,{actor:'other',status:403});
  await http(root,{...owner,method:'POST',status:404,body:{}});
  await http(root+'/not-a-uuid',{...owner,status:400});
  await http(root+'/'+randomUUID(),{...owner,status:404});
  const list=(await http(root+'?limit=100',owner)).value;
  A.equal(list.counts.total,(await row('SELECT count(*)::int AS n FROM sobatnira.ai_execution_heads WHERE factory_id=$1',[c.fa])).n);
  A.ok(list.counts.total>=capabilityKinds.length);
  A.ok(list.counts.pending>0 && list.counts.failed>0 && list.counts.success>0);
  A.ok(list.providers.OpenRouter.SUCCEEDED>=1);
  const serialized=JSON.stringify(list);
  for(const disallowed of [secret,'Bearer ','source_sha256','artifact_key','installation_id','phone_e164','raw_ocr','data:image']) {
    A.ok(!serialized.includes(disallowed),disallowed);
  }
  const doc=list.items.find(item=>item.document_id===c.doc.document_id && item.capability==='ocr');
  A.ok(doc);
  await http(root+'/'+doc.execution_id+'?document='+randomUUID(),{...owner,status:404});
  if(c.native) {
    const other=await row('SELECT document_id FROM document_revisions WHERE id=$1',[c.native.revisionId]);
    await http(root+'/'+doc.execution_id+'?document='+other.document_id,{...owner,status:404});
  }
  await http(c.fbPath+'/ai-executions/'+doc.execution_id,{actor:'other',status:404});
  const timeline=(await http(root+'/'+doc.execution_id+'?limit=2',owner)).value;
  A.deepEqual(timeline.items.map(e=>e.lifecycle_status),['QUEUED','RUNNING']);
  const next=(await http(root+'/'+doc.execution_id+'?after='+timeline.next_cursor,owner)).value;
  A.ok(next.items.some(e=>e.lifecycle_status==='RETRYING'));
  A.equal(next.items.at(-1).lifecycle_status,'PENDING_REVIEW');
  const bad={kind:'operator',phone:c.phone,chat:c.phone,document:randomUUID(),revision:randomUUID(),
    run:randomUUID(),task:randomUUID(),attempt:1,phase:'start',duration:null,error:null};
  const providerPath='/internal/v1/whatsapp/owner-agent/provider-observation';
  await http(providerPath,{method:'POST',body:bad,status:401});
  await http(providerPath,{method:'POST',headers:c.hdr,body:bad,status:404});
  await http(providerPath,{method:'POST',headers:c.hdr,body:{...bad,prompt:secret},status:400});
  const active=(await row('SELECT current_revision_id AS id FROM source_documents WHERE id=$1',[c.doc.document_id])).id;
  const same={...bad,document:c.doc.document_id,revision:active};
  await http(providerPath,{method:'POST',headers:c.hdr,body:same});
  await http(providerPath,{method:'POST',headers:c.hdr,body:{...same,attempt:2},status:409});
  A.equal(await ledger.drain(),1);
  await http(providerPath,{method:'POST',headers:c.hdr,body:same});
  await http(providerPath,{method:'POST',headers:c.hdr,body:{...same,attempt:2},status:409});
  A.equal(await ledger.drain(),0);
  const running=(await http(root+'/'+bad.run,owner)).value;
  A.equal(running.items.length,1);
  A.equal(running.items[0].lifecycle_status,'RUNNING');
  A.equal(running.items[0].completed_at,null);
  const filter=new URLSearchParams({agent:'Owner Assistant',provider:'OpenRouter',status:'SUCCEEDED'});
  A.equal((await http(root+'?'+filter,owner)).value.counts.total,1);
  A.equal((await http(root+'?before=2000-01-01T00:00:00Z',owner)).value.counts.total,0);

  const roles=await row(`SELECT
    has_table_privilege('anon','sobatnira.ai_execution_events','SELECT') AS anonymous_read,
    has_table_privilege('authenticated','sobatnira.ai_execution_events','INSERT') AS user_append,
    (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AS fixture_superuser`);
  A.deepEqual(roles,{anonymous_read:false,user_append:false,fixture_superuser:true});
  for(const sql of ['UPDATE sobatnira.ai_execution_events SET attempt_number=0 WHERE false',
    'DELETE FROM sobatnira.ai_execution_events WHERE false',
    'TRUNCATE sobatnira.ai_execution_heads, sobatnira.ai_execution_events']) {
    await A.rejects(q(sql),{code:'55000'});
  }
  await q('BEGIN');
  try {
    await q('ALTER TABLE sobatnira.ai_execution_events DISABLE TRIGGER ai_execution_events_immutable');
    const bypass=await q('UPDATE sobatnira.ai_execution_events SET duration_ms=NULL WHERE execution_id=$1',[doc.execution_id]);
    A.ok(bypass.rowCount>0);
  } finally { await q('ROLLBACK'); }
  c.step('Scoped persisted history, provider dedupe and SQL privilege audit',
    { providerCalls, observations, coverage:capabilityKinds, heads:list.counts.total });

  const fixture=randomUUID(), document=randomUUID(), event=randomUUID();
  await q("INSERT INTO source_documents(id,factory_id,document_type) VALUES($1,$2,'PRODUCTION_NOTE')",[document,c.fb]);
  const append=`INSERT INTO ai_execution_outbox(event_id,factory_id,execution_id,task_id,correlation_id,document_id,
    source_record_id,capability,lifecycle_status,attempt_number)
    VALUES($1,$2,$3,$3,$3,$4,$3,'ocr','QUEUED',0)`;
  await q(append,[event,c.fb,fixture,document]);
  await q(`CREATE FUNCTION pg_temp.fixture_ledger_fault() RETURNS trigger LANGUAGE plpgsql AS
    $$ BEGIN RAISE EXCEPTION 'Synthetic target unavailable' USING ERRCODE='58000'; END $$;
    CREATE TRIGGER fixture_ledger_fault BEFORE INSERT ON sobatnira.ai_execution_events
    FOR EACH ROW WHEN (NEW.event_id='${event}'::uuid) EXECUTE FUNCTION pg_temp.fixture_ledger_fault()`);
  try {
    await A.rejects(ledger.drain());
    A.equal((await row('SELECT count(*)::int AS n FROM ai_execution_outbox WHERE event_id=$1',[event])).n,1);
  } finally { await q('DROP TRIGGER fixture_ledger_fault ON sobatnira.ai_execution_events'); }
  A.equal(await restartedConsumer(c),1);
  await q(append,[event,c.fb,fixture,document]);
  A.equal(await ledger.drain(),1);
  A.equal((await row('SELECT count(*)::int AS n FROM sobatnira.ai_execution_events WHERE event_id=$1',[event])).n,1);

  const volume=10_000;
  const journalSize=()=>row(`SELECT pg_total_relation_size('sobatnira.ai_execution_events')::int AS events,
    pg_total_relation_size('sobatnira.ai_execution_heads')::int AS heads`);
  const journalBefore=await journalSize();
  const memoryStart=process.memoryUsage().rss;
  const rssStartPeak=process.resourceUsage().maxRSS;
  const producer=performance.now();
  const generate=`WITH runs AS MATERIALIZED (SELECT gen_random_uuid() AS id FROM generate_series(1,$3::int))
    INSERT INTO ai_execution_outbox(factory_id,execution_id,task_id,correlation_id,document_id,
      source_record_id,capability,lifecycle_status,attempt_number)
    SELECT $1,id,id,id,$2,id,'ocr',stage,1 FROM runs CROSS JOIN (VALUES ('RUNNING'),('SUCCEEDED')) v(stage)
    ORDER BY id,stage`;
  await Promise.all([
    (c.fixtureProducer??c.serviceDb).query(generate,[c.fb,document,volume/4]),
    (c.fixtureProducer??c.serviceDb).query(generate,[c.fb,document,volume/4]),
  ]);
  const produceMs=performance.now()-producer;
  await delay(350);
  A.equal((await row('SELECT count(*)::int AS n FROM ai_execution_outbox')).n,volume);
  const ingestStart=performance.now(), batches=[];
  let transferred=0;
  while(transferred<volume) {
    const start=performance.now();
    const count=await ledger.drain();
    A.ok(count>0);
    batches.push(performance.now()-start);
    transferred+=count;
  }
  const ingestMs=performance.now()-ingestStart;
  const journalAfter=await journalSize();
  const paged=c.fbPath+'/ai-executions?limit=100';
  const readStart=performance.now();
  const large=(await http(paged,{actor:'other'})).value;
  const listMs=performance.now()-readStart;
  A.equal(large.counts.total,volume/2+1);
  A.equal(large.items.length,100);
  A.ok(large.next_cursor);
  const cursorStart=performance.now();
  const page2=(await http(paged+'&cursor='+encodeURIComponent(large.next_cursor),{actor:'other'})).value;
  const page2Ms=performance.now()-cursorStart;
  A.equal(page2.items.length,100);
  A.equal(new Set([...large.items,...page2.items].map(item=>item.execution_id)).size,200);
  const timelineStart=performance.now();
  A.equal((await http(c.fbPath+'/ai-executions/'+large.items[0].execution_id,{actor:'other'})).value.items.length,2);
  const timelineMs=performance.now()-timelineStart;
  const automatic=randomUUID();
  await q(append,[automatic,c.fb,randomUUID(),document]);
  ledger.onModuleInit();
  let consumed=false;
  for(let attempt=0;attempt<30 && !consumed;attempt++) {
    await delay(100);
    consumed=(await row('SELECT EXISTS(SELECT 1 FROM sobatnira.ai_execution_events WHERE event_id=$1) AS present',[automatic])).present;
  }
  A.ok(consumed,'Adaptive collector did not publish a committed source event');
  c.step('Persistence fault, restart, slow-consumer backlog and bounded owner pagination',{transferred});
  const ordered=[...batches].sort((a,b)=>a-b);
  return { capabilityKinds,observations,providerRuns:providerRuns.length,counts:list.counts,
    security:{sameFactoryOtherDocument:true,otherFactory:true,roles,privilegedTriggerBypass:true},
    performance:{volume,produceMs,ingestMs,eventsPerSecond:volume/(ingestMs/1000),batchCount:batches.length,
      batchMedianMs:ordered[Math.floor(ordered.length/2)],batchMaxMs:ordered.at(-1),
      listMs,page2Ms,timelineMs,journalBefore,journalAfter,rssStartBytes:memoryStart,rssEndBytes:process.memoryUsage().rss,
      rssPeakStartKiB:rssStartPeak,rssPeakEndKiB:process.resourceUsage().maxRSS}};
}

async function holdBrowserFixture(c) {
  const stop=join(c.evidenceDir,'browser.done');
  await writeFile(join(c.evidenceDir,'dashboard-fixture.json'),JSON.stringify({
    origin:c.base,tenant:c.tenant,factory:c.factory,
  }));
  for(let i=0;i<1200;i++) {
    if(await access(stop).then(()=>true,()=>false)) return;
    await delay(500);
  }
  throw new Error('Dashboard fixture wait expired');
}
module.exports={verifyLedger,holdBrowserFixture};
