const test=require('node:test'),assert=require('node:assert/strict');
const {mkdir,mkdtemp,readdir,writeFile,rm}=require('node:fs/promises');
const {resolve}=require('node:path');const {createHash}=require('node:crypto');const sharp=require('sharp');
const {ImageVariantCache}=require('../dist/evidence/image-variant-cache');
test('private variants persist across instances, isolate scope/source/variant and recover from corrupt cache',async()=>{
 const root=resolve(__dirname,'../../../.tmp');await mkdir(root,{recursive:true});const directory=await mkdtemp(resolve(root,'variant-cache-test-'));
 const before=process.env.DOCUMENT_MEDIA_DIR,mode=process.env.SOBATNIRA_MODE;
 process.env.DOCUMENT_MEDIA_DIR=directory;process.env.SOBATNIRA_MODE='local';
 const config={imageVariantCache:true,environment:'test',timeoutMs:1000};
 const cache=new ImageVariantCache(config),restart=new ImageVariantCache(config);
 try{
  const bytes=await sharp({create:{width:400,height:500,channels:3,background:'white'}}).png().toBuffer();
  const source={sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,mime:'image/png'};
  let loads=0;const load=async()=>{loads++;return bytes;};
  const first=await cache.render('tenant/factory',source,'preview',load);
  const hit=await restart.render('tenant/factory',source,'preview',load);
  assert.deepEqual(hit.bytes,first.bytes);assert.equal(loads,1);assert.equal(restart.statistics().hit,1);
  await cache.render('other/factory',source,'preview',load);
  await cache.render('tenant/factory',source,'thumbnail',load);assert.equal(loads,3);
  await cache.render('tenant/factory',source,'original',load);assert.equal(loads,4);
  const files=await readdir(resolve(directory,'derived-images/v1'));
  for(const file of files)await writeFile(resolve(directory,'derived-images/v1',file),Buffer.from('corrupt'));
  await cache.render('tenant/factory',source,'preview',load);assert.equal(loads,5);assert.ok(cache.statistics().error>0);
  cache.get=async()=>{throw Error('storage outage')};cache.put=async()=>{throw Error('storage outage')};
  assert.equal((await cache.render('tenant/factory',source,'thumbnail',load)).mime,'image/webp');
  await assert.rejects(cache.render('tenant/factory',{...source,sha256:'0'.repeat(64)},'preview',load));
 }finally{
  cache.onModuleDestroy();restart.onModuleDestroy();
  if(before===undefined)delete process.env.DOCUMENT_MEDIA_DIR;else process.env.DOCUMENT_MEDIA_DIR=before;
  if(mode===undefined)delete process.env.SOBATNIRA_MODE;else process.env.SOBATNIRA_MODE=mode;
  await rm(directory,{recursive:true,force:true});
 }
});
