const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {mobileClosureFixture}=require('./mobile-closure-fixture.cjs');

test('inventory activation, exact production, quality and correction reconcile without backfill',async()=>{
 const f=await mobileClosureFixture({consume:false});
 try{
  const root=f.root+'/production', stock=root+'/sugar';
  assert.equal((await f.request(root+'/masters','POST',{requestId:randomUUID(),kind:'grade',code:'A',version:0,name:'Grade A',active:true,reason:'Master sintetis'})).status,201);
  const opening={requestId:randomUUID(),version:0,reason:'Hitung fisik sintetis',items:[{gradeCode:'A',quality:'good',weightKg:'2.000001'}]};
  const receipt=await f.request(stock+'/opening','POST',opening);assert.equal(receipt.status,201,JSON.stringify(receipt.body));
  assert.deepEqual((await f.request(stock+'/opening','POST',opening)).body,receipt.body);
  assert.equal((await f.request(stock+'/opening','POST',{...opening,reason:'Isi berbeda'})).status,409);
  let state=(await f.request(stock)).body;assert.equal(state.sources[0].onHandKg,'2.000001');
  const source=state.sources[0].id;
  const classify={requestId:randomUUID(),version:state.version,reason:'Gula gagal sintetis',sourceId:source,quality:'failed',weightKg:'1'};
  assert.equal((await f.request(stock+'/quality','POST',classify)).status,201);
  assert.equal((await f.request(stock+'/adjustments','POST',{requestId:randomUUID(),version:classify.version,reason:'Versi usang',sourceId:source,direction:'subtract',weightKg:'1'})).status,409);
  state=(await f.request(stock)).body;
  assert.equal(state.sources.find(s=>s.quality==='failed').onHandKg,'1');
  assert.equal(state.sources.find(s=>s.quality==='good').onHandKg,'1.000001');
  assert.equal((await f.request(stock+'/adjustments','POST',{requestId:randomUUID(),version:state.version,reason:'Tidak boleh negatif',sourceId:source,direction:'subtract',weightKg:'2'})).status,409);
  const costs={caneCostRupiah:'100',operationalCostRupiah:'100',ingredientCostRupiah:'0',otherCostRupiah:'0'};
  assert.equal((await f.request(root+'/lots/'+f.ids.lot+'/costs','POST',costs)).status,200);
  const id=randomUUID(),body={id,lotId:f.ids.lot,code:'LEDGER',wokNumber:1,occurredAt:'2026-11-16T03:00:00Z',quantityMl:'10000',physicalWeightKg:'3',grades:[{code:'A',weightKg:'3',pricePerKgRupiah:'100'}]};
  assert.equal((await f.request(root+'/batches','POST',body)).status,201);
  assert.equal((await f.request(f.root+'/lots/'+f.ids.lot+'/juice/reservations','POST',{requestId:randomUUID(),batchId:id,quantityMl:'10000'})).status,201);
  assert.equal((await f.request(root+'/batches/'+id+'/approve','POST')).status,200);
  assert.equal((await f.request(root+'/batches/'+id+'/approve','POST')).status,200);
  state=(await f.request(stock)).body;assert.equal(state.sources.find(s=>s.batchId===id).onHandKg,'3');
  const correction=root+'/batches/'+id+'/corrections/'+randomUUID();
  assert.equal((await f.request(correction,'POST',{reason:'Koreksi berat sintetis'})).status,201);
  assert.equal((await f.request(correction,'PATCH',{version:1,physicalWeightKg:'2',grades:[{code:'A',weightKg:'2',pricePerKgRupiah:'100'}]})).status,200);
  assert.equal((await f.request(correction+'/approve','POST',{version:2})).status,200);
  assert.equal((await f.request(correction+'/approve','POST',{version:2})).status,200);
  state=(await f.request(stock)).body;assert.equal(state.sources.find(s=>s.batchId===id).onHandKg,'2');
  const history=(await f.request(stock+'/history')).body;assert.equal(history.items.length,5);
  const sum=(await f.client.query('SELECT sum(quantity_delta_kg)::text AS total FROM sobatnira.production_sugar_entries WHERE tenant_id=$1',[f.ids.tenant])).rows[0].total;
  assert.equal(Number(sum),4.000001);
  assert.equal((await f.request(stock+'/opening','POST',opening,'fixture-owner')).status,403);
  assert.equal((await f.request(f.siblingRoot+'/production/sugar')).body.active,false);
  assert.equal((await f.request(stock+'?synthetic=true')).body.active,false);
  assert.match(state.limitation,/Pengeluaran selain rework/);
 }finally{await f.close();}
});

test('pre-activation batches and their corrections never backfill the physical opening count',async()=>{
 const f=await mobileClosureFixture();
 try {
  const root=f.root+'/production',stock=root+'/sugar';
  assert.equal((await f.request(root+'/masters','POST',{requestId:randomUUID(),kind:'grade',code:'A',version:0,name:'Grade A',active:true,reason:'Master sintetis'})).status,201);
  const batch=(await f.request(root+'/batches?lotId='+f.ids.lot)).body.items[0].id;
  assert.equal((await f.request(stock+'/opening','POST',{requestId:randomUUID(),version:0,reason:'Hitung fisik setelah produksi lama',items:[{gradeCode:'A',quality:'good',weightKg:'5'}]})).status,201);
  const correction=root+'/batches/'+batch+'/corrections/'+randomUUID();
  assert.equal((await f.request(correction,'POST',{reason:'Koreksi hasil sebelum aktivasi'})).status,201);
  assert.equal((await f.request(correction,'PATCH',{version:1,physicalWeightKg:'29',grades:[{code:'A',weightKg:'29',pricePerKgRupiah:'20000'}]})).status,200);
  assert.equal((await f.request(correction+'/approve','POST',{version:2})).status,200);
  const state=(await f.request(stock)).body;
  assert.equal(state.sources.length,1);assert.equal(state.sources[0].onHandKg,'5');
  assert.equal((await f.request(stock+'/history')).body.items.length,1);
 }finally {await f.close();}
});

test('lot stock and history filter by sugar origin before pagination', async () => {
  const f = await mobileClosureFixture({ consume: false });
  try {
    const root = f.root + '/production';
    const stock = root + '/sugar';
    const lotId = f.ids.lot;
    assert.equal((await f.request(root + '/masters', 'POST', {
      requestId: randomUUID(), kind: 'grade', code: 'A', version: 0,
      name: 'Grade A', active: true, reason: 'Master sintetis',
    })).status, 201);
    assert.equal((await f.request(stock + '/opening', 'POST', {
      requestId: randomUUID(), version: 0, reason: 'Hitung fisik sintetis',
      items: [
        { gradeCode: 'A', quality: 'good', weightKg: '2.000001', originLotId: lotId },
        { gradeCode: 'A', quality: 'good', weightKg: '4', originLotId: f.ids.secondLot },
        { gradeCode: 'A', quality: 'good', weightKg: '8' },
      ],
    })).status, 201);
    const factory = (await f.request(stock)).body;
    const scoped = (await f.request(stock + '?lotId=' + lotId)).body;
    assert.equal(factory.sources.length, 3);
    assert.ok(factory.totals);
    assert.equal(scoped.lotId, lotId);
    assert.equal(scoped.totals, undefined);
    assert.equal(scoped.sources.length, 1);
    const source = scoped.sources[0];
    assert.equal(source.onHandKg, '2.000001');
    assert.equal((await f.request(stock + '/adjustments', 'POST', {
      requestId: randomUUID(), version: scoped.version, reason: 'Penyesuaian sintetis',
      sourceId: source.id, direction: 'add', weightKg: '0.1',
    })).status, 201);

    const history = stock + '/history?lotId=' + lotId + '&limit=1';
    const first = (await f.request(history)).body;
    const second = (await f.request(history + '&offset=1')).body;
    assert.deepEqual(first.items.map(row => row.sourceId), [source.id]);
    assert.deepEqual(second.items.map(row => row.sourceId), [source.id]);
    assert.notEqual(first.items[0].id, second.items[0].id);
    assert.equal(first.hasMore, true);
    assert.equal(second.hasMore, false);
    assert.equal((await f.request(stock + '/history')).body.items.length, 4);
    assert.equal((await f.request(stock + '/history?lotId=invalid')).status, 400);
    assert.equal((await f.request(f.siblingRoot + '/production/sugar?lotId=' + lotId)).status, 404);
    assert.equal((await f.request(f.siblingRoot + '/production/sugar/history?lotId=' + lotId)).status, 404);
  } finally {
    await f.close();
  }
});
