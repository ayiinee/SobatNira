const test=require('node:test'),assert=require('node:assert/strict');
const {businessMigrationSources,ocrMigrationFiles,ocrMigrationSource}=require('../dist/database/migration-sources');
const {validateMigrationOrdinals}=require('../dist/database/migration-ordinals');
test('released merged migration identities stay unchanged; new collisions are rejected',async()=>{
 const business=businessMigrationSources();
 const ocr=[];for(const name of await ocrMigrationFiles())ocr.push({name,...await ocrMigrationSource(name)});
 for(const [kind,sources,pinned] of [['business',business,'045_production_read_cache.sql'],['business',business,'052_lot_version_and_juice_confirmation.sql'],['business',business,'052_platform_management.sql'],['ocr',ocr,'016_production_read_cache.sql']]) {
  assert.doesNotThrow(()=>validateMigrationOrdinals(kind,sources));
  assert.throws(()=>validateMigrationOrdinals(kind,[...sources,{name:'999_first.sql',checksum:'a'},{name:'999_second.sql',checksum:'b'}]),/Unexpected migration ordinal collision/);
  assert.throws(()=>validateMigrationOrdinals(kind,sources.map(s=>s.name===pinned?{...s,checksum:'changed'}:s)),/Released migration identity changed/);
  assert.throws(()=>validateMigrationOrdinals(kind,sources.filter(s=>s.name!==pinned)),/Released migration identity changed/);
 }
});
