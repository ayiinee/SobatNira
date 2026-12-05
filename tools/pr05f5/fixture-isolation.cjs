const { randomBytes } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');

async function isolate(authority,api) {
  const key=randomBytes(32).toString('hex');
  const db=authority.migration;
  await db.query('BEGIN');
  try {
    await db.query(await readFile(join(api,'scripts/database-factory-isolation.sql'),'utf8'));
    await db.query("INSERT INTO sobatnira.factory_isolation_key(signing_key) VALUES (decode($1,'hex'))",[key]);
    await db.query('COMMIT');
  } catch (error) { await db.query('ROLLBACK'); throw error; }
  Object.assign(authority.runtime,{DATABASE_FACTORY_ISOLATION:'true',DATABASE_FACTORY_ASSERTION_KEY:key});
  return key;
}

module.exports={isolate};
