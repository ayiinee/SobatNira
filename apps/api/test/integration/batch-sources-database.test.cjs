const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {Database}=require('../../dist/documents/database');
const {Insights}=require('../../dist/production/insights');
const {mobileClosureFixture}=require('./mobile-closure-fixture.cjs');

test('approved note rows remain unique across revisions and persist one grade with its HASIL',async()=>{
 const db=new Database();try{await db.migrate();}finally{await db.onModuleDestroy();}
 const f=await mobileClosureFixture({consume:false});
 try{
  const [document,revision,submission,operator,message,media]=Array.from({length:6},()=>randomUUID());
  await f.client.query("INSERT INTO operator_contacts(id,factory_id,display_name,phone_e164) VALUES($1,$2,'Synthetic source','+628'||floor(random()*100000000000)::bigint::text)",[operator,f.ids.factory]);
  await f.client.query("INSERT INTO whatsapp_inbound_messages(id,operator_id,provider_message_id,event,fingerprint) VALUES($1::uuid,$2,$1::text,'{}','synthetic')",[message,operator]);
  await f.client.query("INSERT INTO media_assets(id,factory_id,object_key,mime_type,size_bytes,sha256) VALUES($1::uuid,$2,$1::text,'image/png',1,'synthetic')",[media,f.ids.factory]);
  await f.client.query("INSERT INTO source_documents(id,factory_id,document_type) VALUES($1,$2,'PRODUCTION_NOTE')",[document,f.ids.factory]);
  await f.client.query('INSERT INTO document_submissions(id,document_id,inbound_message_id,media_asset_id) VALUES($1,$2,$3,$4)',[submission,document,message,media]);
  const field=(v,unit=null)=>({status:'READ',normalized_value:v,unit});
  const note={cane_blocks:[{cane_label:field('DEMO'),batches:[1,2].map(n=>({row_reference:'row-'+n,pan_number:field(1),output:{grade:field('A'),hasil_kg:field(10,'kg')},cooking:{isi_kg:field(100,'kg')}}))}]};
  await f.client.query('INSERT INTO document_revisions(id,document_id,submission_id,version,extraction) VALUES($1,$2,$3,1,$4)',[revision,document,submission,note]);
  await f.client.query('INSERT INTO document_approvals(document_id,revision_id,user_id) VALUES($1,$2,$3)',[document,revision,f.ids.admin]);
  await f.client.query('UPDATE sobatnira.milling_records SET ocr_document_id=$1,ocr_revision_id=$2 WHERE lot_id=$3',[document,revision,f.ids.lot]);
  const root=f.root+'/production';
  const rows=await f.request(root+'/lots/'+f.ids.lot+'/batch-sources');
  assert.equal(rows.status,200,JSON.stringify(rows.body));assert.equal(rows.body.items.length,2);
  const body={id:randomUUID(),lotId:f.ids.lot,code:'NOTE-ROW',wokNumber:1,occurredAt:'2026-11-16T03:00:00Z',quantityMl:'10000',physicalWeightKg:'10',grades:[{code:'A',weightKg:'10',pricePerKgRupiah:'100'}],source:rows.body.items[0].source};
  const post = (value) => f.request(root+'/batches','POST',value);
  const gradeB = {code:'B',weightKg:'2',pricePerKgRupiah:'50'};
  assert.equal((await post({...body,grades:[{...body.grades[0],weightKg:'8'},gradeB]})).status,400);
  assert.equal((await post({...body,grades:[]})).status,400);
  assert.equal((await post({...body,grades:[{...body.grades[0],weightKg:'9'}]})).status,400);
  assert.equal((await post({...body,grades:[{...body.grades[0],code:'B'}]})).status,409);
  assert.equal((await post({...body,physicalWeightKg:'9',grades:[{...body.grades[0],weightKg:'9'}]})).status,409);
  assert.equal((await f.client.query('SELECT id FROM sobatnira.production_batches WHERE id=$1',[body.id])).rowCount,0);
  for (const response of [await post(body),await post(body)]) {
    assert.equal(response.status,201,JSON.stringify(response.body));
    assert.equal(response.body.id,body.id);
  }
  assert.deepEqual((await f.client.query('SELECT code, weight_kg::text FROM sobatnira.batch_grade_results WHERE batch_id=$1',[body.id])).rows,
    [{code:'A',weight_kg:'10'}]);
  assert.equal((await f.request(root+'/batches','POST',{...body,id:randomUUID(),code:'DUPLICATE'})).status,409);
  const repeatedWok = {...body,id:randomUUID(),code:'OTHER-PHYSICAL-ROW',source:rows.body.items[1].source};
  assert.equal((await post(repeatedWok)).status,201);
  assert.notEqual(repeatedWok.id,body.id);
  // Reproduce data written before this contract. Reads stay intact. A new
  // approval must never choose a grade or consume a reservation on its own.
  await f.client.query('UPDATE sobatnira.batch_grade_results SET weight_kg=8 WHERE batch_id=$1',[repeatedWok.id]);
  await f.client.query("INSERT INTO sobatnira.batch_grade_results VALUES($1,'B',2,50)",[repeatedWok.id]);
  const legacy = await f.request(root+'/batches/'+repeatedWok.id);
  assert.equal(legacy.status,200);
  assert.deepEqual(legacy.body.grades.map(g=>g.code),['A','B']);
  assert.equal((await f.request(root+'/batches/'+repeatedWok.id+'/approve','POST')).status,400);
  assert.equal((await f.request(root+'/batches/'+repeatedWok.id)).body.status,'draft');
  assert.equal((await f.client.query('SELECT id FROM sobatnira.production_calculation_snapshots WHERE batch_id=$1',[repeatedWok.id])).rowCount,0);
  const next=randomUUID();await f.client.query('INSERT INTO document_revisions(id,document_id,submission_id,version,extraction) VALUES($1,$2,$3,2,$4)',[next,document,submission,note]);
  await f.client.query('INSERT INTO document_approvals(document_id,revision_id,user_id) VALUES($1,$2,$3)',[document,next,f.ids.admin]);
  assert.equal((await f.request(root+'/batches/'+body.id+'/approve','POST')).status,409);
  assert.equal((await f.request(root+'/batches/'+body.id+'/cancel','POST')).status,200);
  assert.equal((await f.request(root+'/batches','POST',{...body,id:randomUUID(),code:'LATEST',source:{...body.source,revisionId:next}})).status,201);
  const changed=randomUUID(),renamed=structuredClone(note);renamed.cane_blocks[0].batches[0].row_reference='renamed-row';
  await f.client.query('INSERT INTO document_revisions(id,document_id,submission_id,version,extraction) VALUES($1,$2,$3,3,$4)',[changed,document,submission,renamed]);
  await f.client.query('INSERT INTO document_approvals(document_id,revision_id,user_id) VALUES($1,$2,$3)',[document,changed,f.ids.admin]);
  assert.equal((await f.request(root+'/lots/'+f.ids.lot+'/batch-sources')).status,409);
  assert.equal((await f.request(root+'/batches','POST',{...body,id:randomUUID(),code:'RENAMED',source:{...body.source,revisionId:changed,rowReference:'renamed-row'}})).status,409);
 }finally{await f.close();}
});

test('a rejected grade insert rolls back batch identity and event, allowing retry',async()=>{
 const f=await mobileClosureFixture({consume:false});
 try {
  const body={id:randomUUID(),lotId:f.ids.lot,code:'PAIR-ATOMIC',wokNumber:1,
    occurredAt:'2026-11-16T03:00:00Z',quantityMl:'10000',physicalWeightKg:'10',
    grades:[{code:'ATOMIC',weightKg:'10',pricePerKgRupiah:'100'}]};
  const path=f.root+'/production/batches';
  await f.client.query(`
    CREATE FUNCTION sobatnira.pr05f1_reject_grade() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Synthetic grade-write failure'; END; $$;
    CREATE TRIGGER pr05f1_reject_grade BEFORE INSERT ON sobatnira.batch_grade_results
    FOR EACH ROW WHEN (NEW.code='ATOMIC') EXECUTE FUNCTION sobatnira.pr05f1_reject_grade()`);
  try {
    assert.equal((await f.request(path,'POST',body)).status,500);
    for(const [table,key] of [['production_batches','id'],['batch_grade_results','batch_id'],['production_batch_events','batch_id']]) {
      assert.equal((await f.client.query(`SELECT 1 FROM sobatnira.${table} WHERE ${key}=$1`,[body.id])).rowCount,0);
    }
  } finally {
    await f.client.query('DROP TRIGGER pr05f1_reject_grade ON sobatnira.batch_grade_results; DROP FUNCTION sobatnira.pr05f1_reject_grade()');
  }
  assert.equal((await f.request(path,'POST',body)).status,201);
 } finally { await f.close(); }
});

test('a kloter added to an approved page is a batch source with its own chef and day',async()=>{
 const f=await mobileClosureFixture();
 try{
  const [document,first,second,submission,operator,message,media]=Array.from({length:7},()=>randomUUID());
  const q=(sql,values)=>f.client.query(sql,values);
  await q("INSERT INTO operator_contacts(id,factory_id,display_name,phone_e164) VALUES($1,$2,'Synthetic section','+628'||floor(random()*100000000000)::bigint::text)",[operator,f.ids.factory]);
  await q("INSERT INTO whatsapp_inbound_messages(id,operator_id,provider_message_id,event,fingerprint) VALUES($1::uuid,$2,$1::text,'{}','synthetic')",[message,operator]);
  await q("INSERT INTO media_assets(id,factory_id,object_key,mime_type,size_bytes,sha256) VALUES($1::uuid,$2,$1::text,'image/png',1,'synthetic')",[media,f.ids.factory]);
  await q("INSERT INTO source_documents(id,factory_id,document_type) VALUES($1,$2,'PRODUCTION_NOTE')",[document,f.ids.factory]);
  await q('INSERT INTO document_submissions(id,document_id,inbound_message_id,media_asset_id) VALUES($1,$2,$3,$4)',[submission,document,message,media]);
  const field=(v,unit=null)=>({status:'READ',normalized_value:v,unit});
  const block=(label,chef)=>({cane_label:field(label),section:{production_date:field('2026-11-16'),shift:field('MALAM'),chef:field(chef)},
    batches:['23:20','00:40'].map((time,n)=>({row_reference:'row-'+n,pan_number:field(1),output:{grade:field('A'),hasil_kg:field(30,'kg')},cooking:{jam_turun:field(time)}}))});
  const header={production_date:field('2026-11-01'),shift:field('PAGI'),chef:field('HEADER')};
  for(const [index,[id,blocks]] of [[first,[block('OTHER','A')]],[second,[block('OTHER','A'),block('DEMO','B')]]].entries()){
    await q('INSERT INTO document_revisions(id,document_id,submission_id,version,extraction) VALUES($1,$2,$3,$4,$5)',[id,document,submission,index+1,{header,cane_blocks:blocks}]);
    await q('INSERT INTO document_approvals(document_id,revision_id,user_id) VALUES($1,$2,$3)',[document,id,f.ids.admin]);
  }
  await q('UPDATE sobatnira.milling_records SET ocr_document_id=$1,ocr_revision_id=$2 WHERE lot_id=$3',[document,second,f.ids.lot]);
  const rows=await f.request(f.root+'/production/lots/'+f.ids.lot+'/batch-sources');
  assert.equal(rows.status,200,JSON.stringify(rows.body));
  assert.deepEqual(rows.body.items.map(row=>row.finishDate),['2026-11-16','2026-11-17']);

  await q("UPDATE sobatnira.production_batches SET source_document_id=$1,source_revision_id=$2,source_block='DEMO',source_row='row-0' WHERE lot_id=$3",[document,second,f.ids.lot]);
  const milling=(await q('SELECT id,tenant_id FROM sobatnira.milling_records WHERE lot_id=$1',[f.ids.lot])).rows[0];
  await q(`INSERT INTO sobatnira.stock_reconciliations(tenant_id,factory_id,lot_id,material,milling_record_id,document_id,previous_revision_id,
    revision_id,revision_version,quantity_before,quantity_after,reason,actor_id) VALUES($1,$2,$3,'juice',$4,$5,$6,$7,2,250,300,'Synthetic',$8)`,
  [milling.tenant_id,f.ids.factory,f.ids.lot,milling.id,document,first,second,f.ids.admin]);
  const access={userId:f.ids.admin,tenantId:f.ids.tenant,factoryId:f.ids.factory,role:'admin'};
  const [fact]=(await f.app.get(Insights).facts(access,'2000-01-01','2100-01-01',false)).filter(lot=>lot.id===f.ids.lot);
  assert.deepEqual([fact.batches[0].chef,fact.batches[0].shift,fact.juiceLiters],['B','MALAM',300]);
 }finally{await f.close();}
});
