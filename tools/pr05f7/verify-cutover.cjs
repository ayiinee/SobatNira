const A=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto');
const {readFile,writeFile}=require('node:fs/promises');
const {join}=require('node:path');
const {pathToFileURL}=require('node:url');

async function verifiedBridge(root) {
  const previous=process.env.PR05F6_VERIFY_TREE??join(root,'../../pr05f6-agent-reliability/SobatNira');
  const relative='apps/api/integrations/openclaw/index.mjs';
  const source=join(previous,relative);
  const rows=(await readFile(join(previous,'PR05F6_SHA256SUMS.txt'),'utf8')).split(/\r?\n/);
  const recorded=rows.find(line=>line.endsWith('  '+relative));
  A.ok(recorded);
  A.equal(createHash('sha256').update(await readFile(source)).digest('hex'),recorded.slice(0,64));
  return (await import(pathToFileURL(source))).createBridge;
}

async function verifyCutover(c) {
  const {wa,hdr,http,q,row,task,inspect,dbname,ledger,push}=c;
  const protocol={...hdr,'X-SobatNira-Dispatch-Protocol':'2'};
  const post=(path,body,headers=hdr,status=200)=>http(wa(path),{method:'POST',headers,body,status}).then(response=>response.value);
  const snapshot=()=>inspect({query:q},dbname,'fixture');
  const queue=(report,name)=>report.queues.find(item=>item.name===name);
  const file=(name,value)=>writeFile(join(c.evidenceDir,name),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
  const {Client}=require(join(c.root,'apps/api/node_modules/pg'));
  const scopedReader=new Client({connectionString:process.env.DATABASE_URL});
  await scopedReader.connect();
  try {
    await A.rejects(inspect(scopedReader,dbname,'fixture'),{code:'42501'});
  } finally { await scopedReader.end(); }
  const report=await row("SELECT id FROM sobatnira.report_exports WHERE delivery_target IS NOT NULL");
  const notice=await row('SELECT id FROM whatsapp_notices WHERE revision_id=$1',[task.revision_id]);
  const seedLegacy=async(waClaim,reportClaim)=>{
    await q(`UPDATE whatsapp_notices SET status='SENDING',attempts=1,dispatch_protocol=1,
      claim_token=$2,dispatch_claim=NULL,provider_message_id=NULL,question_id=NULL,
      lease_until=clock_timestamp()+interval '30 seconds' WHERE id=$1`,[notice.id,waClaim]);
    await q(`UPDATE sobatnira.report_export_notices SET status='PROCESSING',attempts=1,dispatch_protocol=1,
      claim_token=$2,dispatch_claim=NULL,provider_receipt=NULL,
      lease_until=clock_timestamp()+interval '30 seconds' WHERE report_id=$1`,[report.id,reportClaim]);
  };
  const claim=()=>post('notices/claim',undefined,protocol);
  const reportClaim=()=>post('owner-agent/notices/claim',undefined,protocol);
  const settle=(claim_token,outcome,provider_message_id)=>post('notices/'+notice.id+'/result',
    {claim_token,outcome,provider_message_id});
  const reportSettle=(claim,receipt)=>post('owner-agent/notices/complete',{reportId:report.id,claim,receipt});

  await http(wa('notices/protocol'),{status:401});
  const advertised=await http(wa('notices/protocol'),{headers:hdr});
  A.deepEqual(advertised.value,{version:2});
  A.equal(advertised.headers.get('cache-control'),'private, no-store');
  const [lease,reportLease]=[randomUUID(),randomUUID()];
  await seedLegacy(lease,reportLease);
  const active=await snapshot();
  A.equal(active.status,'BLOCKED');
  A.ok(active.findings.includes('DRAIN_INCOMPLETE'));
  A.equal(queue(active,'whatsapp').legacyActive,1);
  A.equal(queue(active,'report_notices').legacyActive,1);
  await file('preflight-blocked.json',active);
  await post('notices/claim',undefined,hdr,426);
  await post('owner-agent/notices/claim',undefined,{...hdr,'X-SobatNira-Dispatch-Protocol':'1'},426);
  A.deepEqual(await claim(),{notice:null});
  A.deepEqual(await reportClaim(),{notice:null});
  A.deepEqual(await settle(lease,'SENT','active-synthetic-wa'),{acknowledged:true});
  A.deepEqual(await reportSettle(reportLease,'active-synthetic-report'),{recorded:true});

  const [expired,expiredReport]=[randomUUID(),randomUUID()];
  await seedLegacy(expired,expiredReport);
  await q("UPDATE whatsapp_notices SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1",[notice.id]);
  await q("UPDATE sobatnira.report_export_notices SET lease_until=clock_timestamp()-interval '1 second' WHERE report_id=$1",[report.id]);
  const expiredSnapshot=await snapshot();
  A.equal(expiredSnapshot.status,'PASS');
  A.equal(queue(expiredSnapshot,'whatsapp').legacyExpired,1);
  A.equal(queue(expiredSnapshot,'report_notices').legacyExpired,1);
  await file('preflight-drained.json',expiredSnapshot);
  A.deepEqual(await claim(),{notice:null});
  A.deepEqual(await reportClaim(),{notice:null});
  const unknown=await snapshot();
  A.equal(queue(unknown,'whatsapp').unknown,1);
  A.equal(queue(unknown,'report_notices').unknown,1);
  await file('preflight-uncertain.json',unknown);
  A.deepEqual(await settle(expired,'RETRY'),{acknowledged:false});
  A.deepEqual(await settle(expired,'CANCELLED'),{acknowledged:false});
  A.deepEqual(await reportSettle(expiredReport,null),{recorded:false});
  A.deepEqual(await settle(lease,'SENT','stale-wa'),{acknowledged:false});
  A.deepEqual(await reportSettle(reportLease,'stale-report'),{recorded:false});
  A.deepEqual(await Promise.all([settle(expired,'SENT','late-synthetic-wa'),settle(expired,'SENT','late-synthetic-wa')]),
    [{acknowledged:true},{acknowledged:true}]);
  A.deepEqual(await Promise.all([reportSettle(expiredReport,'late-synthetic-report'),reportSettle(expiredReport,'late-synthetic-report')]),
    [{recorded:true},{recorded:true}]);
  A.deepEqual(await settle(expired,'SENT','different-wa'),{acknowledged:false});
  A.deepEqual(await reportSettle(expiredReport,'different-report'),{recorded:false});
  A.deepEqual(await row('SELECT status,provider_message_id FROM whatsapp_notices WHERE id=$1',[notice.id]),
    {status:'SENT',provider_message_id:'late-synthetic-wa'});
  A.deepEqual(await row('SELECT status,provider_receipt FROM sobatnira.report_export_notices WHERE report_id=$1',[report.id]),
    {status:'SENT',provider_receipt:'late-synthetic-report'});
  c.step('Protocol-1 drain, expiry and concurrent evidence-only reconciliation');

  const previous=await verifiedBridge(c.root);
  const bridge=previous({apiUrl:c.base,token:c.token,mediaDir:c.stageDir,ownerAgent:true});
  await q(`UPDATE sobatnira.report_export_notices SET status='QUEUED',attempts=0,dispatch_claim=NULL,
    available_at=clock_timestamp(),provider_receipt=NULL WHERE report_id=$1`,[report.id]);
  let oldSends=0;
  A.equal(await bridge.deliverReportNotice(async()=>{oldSends++;return 'synthetic-f6-to-f7';}),true);
  A.equal(await bridge.deliverReportNotice(()=>A.fail('Duplicate report send')),false);
  A.equal(oldSends,1);
  A.equal((await row('SELECT dispatch_protocol FROM sobatnira.report_export_notices WHERE report_id=$1',[report.id])).dispatch_protocol,2);
  c.step('Verified F6 protocol-2 adapter sends once through the F7 backend');

  // Keep the prior worker in flight while the next poller observes nominal lease expiry.
  await q('UPDATE admin_review_notifications SET read_at=NULL WHERE task_id=$1',[task.id]);
  await q(`UPDATE review_push_deliveries SET status='QUEUED',attempts=0,available_at=clock_timestamp(),
    expires_at=clock_timestamp()+interval '15 minutes',dispatch_claim=NULL,provider_receipt=NULL WHERE task_id=$1`,[task.id]);
  let sendCount=0, reached;
  const entered=new Promise(resolve=>{reached=resolve;});
  let deliver;
  const receipt=new Promise(resolve=>{deliver=resolve;});
  const priorSend=push.send.bind(push);
  push.send=async()=>{sendCount++;reached();return receipt;};
  const inFlight=push.processOne();
  inFlight.catch(()=>{});
  try {
    await Promise.race([entered,inFlight.then(()=>A.fail('Push worker did not enter the provider stub'))]);
    await q("UPDATE review_push_deliveries SET available_at=clock_timestamp()-interval '1 second' WHERE task_id=$1",[task.id]);
    const markers=await snapshot();
    A.equal(queue(markers,'fcm').markedExpired,1);
    A.equal((await row("SELECT count(*)::int n FROM review_push_deliveries WHERE status IN ('QUEUED','SENDING') AND available_at<=now()")).n,1,
      'An old poller predicate would select a possibly dispatched row');
    A.deepEqual(await Promise.all([push.processOne(),push.processOne()]),[false,false]);
    A.equal((await row('SELECT status FROM review_push_deliveries WHERE task_id=$1',[task.id])).status,'UNKNOWN_DELIVERY');
    deliver({receipt:'projects/synthetic-project/messages/accepted-receipt'});
    A.equal(await inFlight,true);
    A.equal(sendCount,1);
    A.deepEqual(await row('SELECT status,provider_receipt FROM review_push_deliveries WHERE task_id=$1',[task.id]),
      {status:'SENT',provider_receipt:'projects/synthetic-project/messages/accepted-receipt'});
  } finally {
    deliver('UNKNOWN_DELIVERY');
    push.send=priorSend;
    await inFlight.catch(()=>{});
  }
  process.env.AI_EXECUTION_LEDGER_ENABLED='true';
  while(await ledger.drain()) {}
  const fcm=(await q(`SELECT lifecycle_status FROM sobatnira.ai_execution_events WHERE capability='fcm' AND source_record_id=$1
    ORDER BY event_no`,[task.id])).rows.map(item=>item.lifecycle_status);
  A.ok(fcm.includes('UNKNOWN_DELIVERY'));
  A.equal(fcm.at(-1),'SUCCEEDED');
  const settled=await snapshot();
  A.equal(settled.status,'PASS');
  A.equal(queue(settled,'whatsapp').unknown+queue(settled,'report_notices').unknown+queue(settled,'fcm').unknown,0);
  await file('preflight-settled.json',settled);
  c.step('FCM matched late response settled without a second request');
  return {legacyDrained:true,receiptRace:true,oldBridgeSends:oldSends,fcmSendCount:sendCount,
    unsafeOldDatabasePredicate:true,processInventory:'NOT_RUN'};
}

module.exports={verifyCutover};
