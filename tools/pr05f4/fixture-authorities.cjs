const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');

const roles={
  deploy:['synthetic_pr05f4_deploy','sobatnira_deploy'],
  app:['synthetic_pr05f4_app','sobatnira_app'],
  ocr:['synthetic_pr05f4_ocr','sobatnira_ocr'],
  reporting:['synthetic_pr05f4_reporting','sobatnira_reporting'],
};

function login(url, username) {
  const endpoint=new URL(url);
  assert.equal(endpoint.hostname,'127.0.0.1');
  assert.match(endpoint.pathname,/^\/sobatnira_(e2e_|pr05f_|pr05f4_|preflight_f7a_)[a-f0-9_]+$/);
  endpoint.username=username;
  return endpoint.href;
}

async function provision({admin,db,url,api}) {
  const {Client}=require(join(api,'node_modules/pg'));
  const {loadMigrationConfiguration}=require(join(api,'dist/config/backend.config'));
  const {postgresClientOptions}=require(join(api,'dist/database/postgres.config'));
  const script=name=>readFile(join(api,'scripts',name),'utf8');
  const {rows:[scope]}=await db.query("SELECT current_database() AS name,host(inet_server_addr()) AS host, current_setting('server_version_num') AS version");
  assert.equal(scope.host,'127.0.0.1');
  assert.equal(scope.version,'170012');
  assert.equal(new URL(url).pathname,'/'+scope.name);
  await db.query(await script('database-authority-bootstrap.sql'));
  for (const [user,group] of Object.values(roles)) {
    const {rows}=await admin.query('SELECT 1 FROM pg_roles WHERE rolname=$1',[user]);
    if (!rows.length) {
      await admin.query('CREATE ROLE '+user+' LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS IN ROLE '+group);
    }
  }
  const runtime={DATABASE_ROLE_SEPARATION:'true',DATABASE_URL:login(url,roles.app[0]),
    DATABASE_OCR_URL:login(url,roles.ocr[0]),DATABASE_REPORTING_URL:login(url,roles.reporting[0])};
  const config=loadMigrationConfiguration({envFile:false,env:{DATABASE_ROLE_SEPARATION:'true',
    DATABASE_MIGRATION_URL:login(url,roles.deploy[0])}});
  const migration=new Client(postgresClientOptions(config));
  await migration.connect();
  try {
    const {rows:[role]}=await migration.query('SELECT current_user AS effective,session_user AS login');
    assert.deepEqual(role,{effective:roles.deploy[1],login:roles.deploy[0]});
  } catch (error) { await migration.end(); throw error; }
  return {migration,config,runtime,async activate(){
    await migration.query(await script('database-runtime-grants.sql'));
  }};
}

function producer(Client,url) {
  login(url,'synthetic_admin');
  return {async query(sql,values) {
    const client=new Client({connectionString:url});
    await client.connect();
    try { return await client.query(sql,values); }
    finally { await client.end(); }
  }};
}

module.exports={provision,producer,roles,login};
