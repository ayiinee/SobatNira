const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto'),sharp=require('sharp');
const {intakeFixture}=require('./intake-fixture.cjs');
const {r2Fixture}=require('../helpers/r2-fixture.cjs');
const {evidenceRequests}=require('./evidence-requests.cjs');
test('authorized preview hits private storage without rereading original; foreign and revoked access stay denied',async()=>{
 const r2=await r2Fixture();const f=await intakeFixture(false,{...r2.env,IMAGE_VARIANT_CACHE_ENABLED:'true'});
 try{
  const {upload,content}=evidenceRequests(f);
  const draft=await f.create();const bytes=await sharp({create:{width:64,height:48,channels:3,background:'white'}}).png().toBuffer();
  const photo=await upload(draft.body.id,bytes,{requestId:randomUUID()});assert.equal(photo.status,201);
  const path=photo.body.evidence.contentPath+'?variant=preview';
  let response=await content(path);assert.equal(response.status,200);const first=Buffer.from(await response.arrayBuffer());
  const originalReads=()=>r2.calls.filter(c=>c.method==='GET' && c.key.includes('/evidence/')).length;
  const reads=originalReads();response=await content(path);assert.deepEqual(Buffer.from(await response.arrayBuffer()),first);
  assert.equal(originalReads(),reads);assert.ok([...r2.objects.keys()].some(k=>k.startsWith('derived-images/v1/')));
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  const calls=r2.calls.length;
  assert.equal((await content(path.replace(f.root,f.otherRoot))).status,404);
  await f.client.query('UPDATE sobatnira.factory_memberships SET is_active=false WHERE user_id=$1 AND factory_id=$2',[f.ids.admin,f.ids.factory]);
  assert.equal((await content(path)).status,403);assert.equal(r2.calls.length,calls);
 }finally{await f.close();await r2.close();}
});
