const A=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {join}=require('node:path');

async function verify(c) {
  const {db,runtime,reporting,ocr,key,req,pass}=c;
  const [tenant,a,tenantB,b,admin,owner,,,,central,unassigned]=c.ids;
  const foreign=c.ids[8];
  const {asFactoryUser,asService,bindDatabasePrincipal}=require(join(c.api,'dist/auth/factory-principal'));
  const routes=f=>`/tenants/${f===a?tenant:tenantB}/factories/${f}`;
  const proof=async (client,actor,factory,work)=>asFactoryUser(actor,factory,async()=>{
    await client.query('BEGIN'+(client===reporting?' READ ONLY':''));
    try {
      await bindDatabasePrincipal(client,key);
      const answer=await work(client);
      await client.query('COMMIT');
      return answer;
    } catch(error) { await client.query('ROLLBACK'); throw error; }
  });
  const row=(sql,args)=>db.query(sql,args).then(r=>r.rows[0]);

  for(const id of [foreign,central]) {
    await db.query("INSERT INTO auth.users(id,aud,role) VALUES($1,'authenticated','authenticated')",[id]);
  }
  await db.query("INSERT INTO sobatnira.factories(id,tenant_id,name) VALUES($1,$2,'Unassigned fixture')",[unassigned,tenantB]);
  await db.query('INSERT INTO sobatnira.tenant_memberships(tenant_id,user_id) VALUES($1,$2),($1,$3),($4,$3)',
    [tenantB,foreign,central,tenant]);
  await db.query("INSERT INTO sobatnira.factory_memberships(tenant_id,factory_id,user_id,role) VALUES($1,$2,$3,'owner'),($1,$2,$4,'admin'),($5,$6,$4,'admin')",
    [tenantB,b,foreign,central,tenant,a]);

  const rawTables=[
    [reporting,'sobatnira.factories'],[reporting,'sobatnira.production_batches'],
    [reporting,'sobatnira.ai_execution_events'],[runtime,'sobatnira.factories'],
    [runtime,'public.source_documents'],[ocr,'public.source_documents'],
  ];
  for(const [client,table] of rawTables) A.equal((await client.query('SELECT * FROM '+table)).rowCount,0,table);
  for(const client of [runtime,reporting,ocr]) {
    await A.rejects(client.query('SELECT signing_key FROM sobatnira.factory_isolation_key'),{code:'42501'});
    await A.rejects(client.query('SELECT sobatnira.request_assertion()'),{code:'42501'});
    await A.rejects(client.query('SELECT sobatnira.collect_before_factory_scope(1)'),{code:'42501'});
  }
  await A.rejects(runtime.query('SELECT sobatnira.collect_ai_execution_events(1)'),{code:'42501'});
  await A.rejects(reporting.query('SELECT * FROM sobatnira.api_lock_batch($1,$2,$3,$4,true)',
    [tenant,a,c.body.id,owner]),{code:'42501'});
  await reporting.query('BEGIN');
  try {
    await reporting.query('SET LOCAL row_security=off');
    await A.rejects(reporting.query('SELECT * FROM sobatnira.factories'),{code:'42501'});
  } finally { await reporting.query('ROLLBACK'); }
  pass('Raw restricted logins have no factory data or authority to bypass RLS and definer checks');

  const signed=await proof(runtime,admin,a,async client=>{
    const own=await client.query('SELECT id FROM sobatnira.factories ORDER BY id');
    A.deepEqual(own.rows,[{id:a}]);
    const foreignUpdate=await client.query("UPDATE sobatnira.factories SET branch_name='forbidden' WHERE id=$1",[b]);
    A.equal(foreignUpdate.rowCount,0);
    return (await client.query(`SELECT current_setting('sobatnira.request_payload') AS payload,
      current_setting('sobatnira.request_signature') AS signature`)).rows[0];
  });
  await A.rejects(proof(runtime,admin,a,client=>client.query('SELECT * FROM sobatnira.api_lock_batch($1,$2,$3,$4,true)',
    [tenant,a,c.body.id,owner])),{code:'42501'});
  await A.rejects(proof(runtime,admin,a,client=>client.query('SELECT * FROM sobatnira.api_lock_batch($1,$2,$3,$4,true)',
    [tenantB,b,c.body.id,admin])),{code:'42501'});
  const tampered=JSON.parse(signed.payload); tampered.actor=foreign; tampered.factory=b;
  for(const [client,payload] of [[runtime,signed.payload],[runtime,JSON.stringify(tampered)],[reporting,signed.payload]]) {
    await client.query('BEGIN');
    try {
      await client.query(`SELECT set_config('sobatnira.request_payload',$1,true),
        set_config('sobatnira.request_signature',$2,true),pg_current_xact_id()`,[payload,signed.signature]);
      A.equal((await client.query('SELECT * FROM sobatnira.factories')).rowCount,0);
      await A.rejects(client.query('SELECT sobatnira.assert_bound_request()'),{code:'42501'});
    } finally { await client.query('ROLLBACK'); }
  }
  await reporting.query('BEGIN');
  try {
    await A.rejects(asService('ocr_worker',()=>bindDatabasePrincipal(reporting,key)),{code:'42501'});
  } finally { await reporting.query('ROLLBACK'); }
  A.equal((await row('SELECT branch_name FROM sobatnira.factories WHERE id=$1',[b])).branch_name,null);
  pass('Signed same-factory SQL works and forged actor, forged factory, cross-login and replay proofs fail');

  const readFactory=async (who,f)=>req(routes(f),who);
  A.equal((await readFactory('owner',a)).status,200);
  A.equal((await readFactory('owner',b)).status,403);
  A.equal((await readFactory('foreign',a)).status,403);
  A.equal((await req(routes(a),'invalid')).status,401);
  A.equal((await req(routes(b)+'/profile','owner','PATCH',
    {version:1,displayCode:'BAD',branchName:'forbidden',supportPhone:null})).status,403);
  const ownReport=(await proof(reporting,owner,a,client=>client.query('SELECT id FROM sobatnira.factories ORDER BY id'))).rows;
  A.deepEqual(ownReport,[{id:a}]);
  const wrongReport=(await proof(reporting,owner,b,client=>client.query('SELECT id FROM sobatnira.factories'))).rows;
  A.deepEqual(wrongReport,[]);
  pass('Factory bearer permissions and reporting transactions deny explicit foreign selectors');

  await db.query('INSERT INTO sobatnira.tenant_memberships(tenant_id,user_id) VALUES($1,$2)',[tenantB,owner]);
  await db.query("INSERT INTO sobatnira.factory_memberships(tenant_id,factory_id,user_id,role) VALUES($1,$2,$3,'owner')",[tenantB,b,owner]);
  for(const user of ['owner','central']) {
    A.equal((await readFactory(user,a)).status,200);
    A.equal((await readFactory(user,b)).status,200);
    A.equal((await readFactory(user,unassigned)).status,403);
  }
  for(const identity of [owner,central]) {
    const assigned=(await proof(reporting,identity,undefined,client=>client.query('SELECT id FROM sobatnira.factories'))).rows;
    A.deepEqual(new Set(assigned.map(item=>item.id)),new Set([a,b]));
  }
  const overlap=await Promise.all(Array.from({length:24},(_,i)=>{
    const factory=i%2?a:b;
    return readFactory('owner',factory).then(result=>({result,factory}));
  }));
  for(const {result,factory} of overlap) { A.equal(result.status,200); A.equal(result.body.id,factory); }
  await db.query("UPDATE sobatnira.factory_memberships SET is_active=false WHERE factory_id=$1 AND user_id=$2",[b,owner]);
  A.equal((await readFactory('owner',b)).status,403);
  pass('Multi-factory owner and explicitly assigned central admin see only assignments under concurrent pooled traffic');

  const [foreignMedia,foreignDoc,job,claim,task]=Array.from({length:5},randomUUID);
  const foreignKey='b'.repeat(64), keyA=(await row('SELECT object_key FROM public.media_assets WHERE id=$1',[c.media])).object_key;
  await db.query("INSERT INTO public.media_assets(id,factory_id,object_key,mime_type,size_bytes,sha256) VALUES($1,$2,$3,'image/png',1,$3)",
    [foreignMedia,b,foreignKey]);
  await db.query("INSERT INTO public.source_documents(id,factory_id,document_type) VALUES($1,$2,'PRODUCTION_NOTE')",[foreignDoc,b]);
  await db.query('UPDATE public.source_documents SET current_revision_id=$2 WHERE id=$1',[c.document,c.revision]);
  await db.query("INSERT INTO public.document_jobs(id,revision_id,status,claim_token,lease_until,attempts) VALUES($1,$2,'PROCESSING',$3,now()+interval '1 minute',1)",
    [job,c.revision,claim]);
  await db.query("INSERT INTO public.admin_review_tasks(id,document_id,revision_id,status) VALUES($1,$2,$3,'MANUAL_REVIEW_REQUIRED')",
    [task,c.document,c.revision]);
  await db.query("INSERT INTO public.review_memberships(user_id,factory_id,role) VALUES($1,$2,'ADMIN')",[admin,a]);
  A.equal((await req('/api/v1/mobile/review-tasks/'+task,'foreign')).status,404);
  A.equal((await req('/api/v1/mobile/review-tasks/'+task+'/assets/'+c.media,'foreign')).status,404);
  const docs=await proof(runtime,admin,a,client=>client.query('SELECT id FROM public.source_documents'));
  A.ok(docs.rows.some(item=>item.id===c.document));
  A.ok(!docs.rows.some(item=>item.id===foreignDoc));
  const mediaRows=await proof(runtime,admin,a,client=>client.query('SELECT id FROM public.media_assets'));
  A.ok(mediaRows.rows.some(item=>item.id===c.media));
  A.ok(!mediaRows.rows.some(item=>item.id===foreignMedia));
  const address=await c.application.getUrl();
  const token='synthetic-only-factory-media-token';
  process.env.AI_SERVICE_INTERNAL_TOKEN=token;
  try {
    const serve=(object,headers={})=>fetch(address+'/internal/v1/ocr/media/'+object,
      {headers:{'X-Internal-Service-Token':token,...headers}});
    const headers={'X-Ocr-Job':job,'X-Ocr-Claim':claim};
    A.equal((await serve(foreignKey,headers)).status,404);
    A.equal((await serve(keyA)).status,404);
    A.equal((await serve(keyA,{...headers,'X-Ocr-Claim':randomUUID()})).status,404);
    await db.query("UPDATE public.document_jobs SET lease_until=now()-interval '1 second' WHERE id=$1",[job]);
    A.equal((await serve(keyA,headers)).status,404);
  } finally { delete process.env.AI_SERVICE_INTERNAL_TOKEN; }
  pass('Cross-factory review and media denied; OCR token requires exact live job, claim and object');
}

module.exports={verify};
