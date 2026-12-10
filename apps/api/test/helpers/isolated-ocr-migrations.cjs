const assert=require('node:assert/strict');
const {ocrMigrationSource}=require('../../dist/database/migration-sources');
const SHARED_OCR_MIGRATION='016_production_read_cache.sql';
async function verifySharedOcrMigration(db){
 const source=await ocrMigrationSource(SHARED_OCR_MIGRATION);
 const result=await db.query(`SELECT checksum FROM public.sobatnira_migrations WHERE name=$1`,[SHARED_OCR_MIGRATION]);
 assert.equal(result.rows[0]?.checksum,source.checksum,'Migrate the disposable database public schema first');
 const triggers=await db.query(`SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid='public.document_revisions'::regclass
   AND tgname IN ('production_read_insert','production_read_update','production_read_delete','production_read_truncate') AND tgenabled='O'`);
 assert.equal(triggers.rows[0].n,4);
 return source;
}
async function prepareIsolatedOcrCache(db){
 const schema=(await db.query('SELECT current_schema() AS name')).rows[0].name;
 assert.match(schema,/^sobatnira_(blueprint|test|operator_test)_[a-f0-9]+$/);
 const source=await verifySharedOcrMigration(db);
 // This immutable migration targets public explicitly, not the private OCR fixture schema.
 // Record the already-verified shared dependency; do not recreate its public triggers.
 await db.query(`CREATE TABLE IF NOT EXISTS sobatnira_migrations(name text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now(),checksum text)`);
 await db.query(`INSERT INTO sobatnira_migrations(name,checksum) VALUES($1,$2) ON CONFLICT(name) DO NOTHING`,[SHARED_OCR_MIGRATION,source.checksum]);
}
module.exports={prepareIsolatedOcrCache,verifySharedOcrMigration,SHARED_OCR_MIGRATION};
