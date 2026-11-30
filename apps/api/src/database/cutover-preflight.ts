import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { Client } from 'pg';
import type { DatabaseSession } from './database.service';
import { preflightConnection, verifyFixtureIdentity } from './preflight';
import { buildMigrationInventory, emptyPreflightReport, inspectMigrationPreflight, type PreflightTarget } from './migration-preflight';
import { assessCutoverEvidence, cutoverDatabaseFingerprint, emptyEvidence, parseCutoverTrust, readCutoverFile } from './cutover-evidence';

const queues = [
  { name: 'ocr', table: 'public.document_jobs', state: 'PROCESSING', expiry: 'lease_until', delivery: false },
  { name: 'reports', table: 'sobatnira.report_exports', state: 'PROCESSING', expiry: 'lease_until', delivery: false },
  { name: 'whatsapp', table: 'public.whatsapp_notices', state: 'SENDING', expiry: 'lease_until', delivery: true },
  { name: 'report_notices', table: 'sobatnira.report_export_notices', state: 'PROCESSING', expiry: 'lease_until', delivery: true },
  { name: 'fcm', table: 'public.review_push_deliveries', state: 'SENDING', expiry: 'available_at', delivery: true },
] as const;

type Queue = {
  name: typeof queues[number]['name']; state: 'PRESENT'|'ABSENT'|'INCOMPATIBLE';
  queued: number; active: number; expired: number; legacyActive: number;
  legacyExpired: number; markedExpired: number; ambiguousExpired: number; legacyQueuedRetries: number;
  unknown: number; missingDeadline: number;
};

export function emptyCutoverReport(target: PreflightTarget) {
  return { schemaVersion:1 as const, target, checkedAt:new Date().toISOString(),
    status:'BLOCKED' as 'PASS'|'BLOCKED'|'FAIL', readOnly:false,
    databaseStatus:'BLOCKED' as 'PASS'|'BLOCKED'|'FAIL',
    migrationStatus:null as 'PASS'|'WARN'|'FAIL'|'BLOCKED'|null, inventorySha256:null as string|null,
    pending:{business:0,ocr:0}, index:null as string|null, pgVersion:null as number|null, queues:[] as Queue[],
    findings:[] as string[], ...emptyEvidence(),
    activeDatabaseSessions:null as {active:number; applicationActive:number; applicationUnclassified:number}|null,
    fcmClaimIsolation:'NOT_RUN' as 'PASS'|'BLOCKED'|'NOT_RUN',
    activeLegacyClaims:null as number|null, expiredAmbiguousFcm:null as number|null, pendingReceiptReconciliation:null as number|null };
}

export async function inspectCutover(db: DatabaseSession, database: string, target: PreflightTarget, expectedRoles?:string[]) {
  const result=emptyCutoverReport(target);
  const migration=emptyPreflightReport(target);
  await inspectMigrationPreflight(db,database,migration,await buildMigrationInventory(),async () => {
    // An RLS-filtered view of a queue cannot establish that all workers have drained.
    await db.query('SET LOCAL row_security=off',[]);
    for (const q of queues) {
      const {rows:[shape]}=await db.query<{relkind:string; columns:string[]}>(`
        SELECT c.relkind, ARRAY(SELECT a.attname::text FROM pg_attribute a
          WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped) AS columns
        FROM pg_class c WHERE c.oid=to_regclass($1)`,[q.table]);
      if (shape?.relkind!=='r' || !['status',q.expiry].every(field=>shape.columns.includes(field))) {
        result.queues.push({name:q.name,state:shape?'INCOMPATIBLE':'ABSENT',queued:0,active:0,expired:0,
          legacyActive:0,legacyExpired:0,markedExpired:0,ambiguousExpired:0,legacyQueuedRetries:0,unknown:0,missingDeadline:0});
        continue;
      }
      const legacy=q.delivery ? (shape.columns.includes('dispatch_protocol')?'dispatch_protocol=1':'true') : 'false';
      const marked=q.delivery && shape.columns.includes('dispatch_claim')?'dispatch_claim IS NOT NULL':'false';
      const legacyRetry=q.name==='fcm' && shape.columns.includes('attempts')?`status='QUEUED' AND attempts>0 AND ${legacy}`:'false';
      const {rows:[counts]}=await db.query<Omit<Queue,'name'|'state'>>(`
        SELECT count(*) FILTER (WHERE status='QUEUED')::int AS queued,
          count(*) FILTER (WHERE status=$1 AND ${q.expiry}>now())::int AS active,
          count(*) FILTER (WHERE status=$1 AND ${q.expiry}<=now())::int AS expired,
          count(*) FILTER (WHERE status=$1 AND ${q.expiry}>now() AND ${legacy})::int AS "legacyActive",
          count(*) FILTER (WHERE status=$1 AND ${q.expiry}<=now() AND ${legacy})::int AS "legacyExpired",
          count(*) FILTER (WHERE status=$1 AND ${q.expiry}<=now() AND ${marked})::int AS "markedExpired",
          count(*) FILTER (WHERE status=$1 AND ${q.expiry}<=now() AND ((${legacy}) OR (${marked})))::int AS "ambiguousExpired",
          count(*) FILTER (WHERE ${legacyRetry})::int AS "legacyQueuedRetries",
          count(*) FILTER (WHERE status='UNKNOWN_DELIVERY')::int AS unknown,
          count(*) FILTER (WHERE status=$1 AND ${q.expiry} IS NULL)::int AS "missingDeadline"
        FROM ${q.table}`,[q.state]);
      result.queues.push({name:q.name,state:'PRESENT',...counts});
    }
    const {rows:[sessions]}=await db.query<NonNullable<typeof result.activeDatabaseSessions>>(`
      SELECT count(*) FILTER (WHERE state='active')::int AS active,
        count(*) FILTER (WHERE state='active' AND usename=ANY($1::text[]))::int AS "applicationActive",
        count(*) FILTER (WHERE state IS NULL AND usename=ANY($1::text[]))::int AS "applicationUnclassified"
      FROM pg_stat_activity WHERE datname=current_database() AND backend_type='client backend' AND pid<>pg_backend_pid()`,
    [expectedRoles??[]]);
    result.activeDatabaseSessions=sessions;
    if (expectedRoles && result.queues.some(queue=>queue.name==='fcm' && queue.state==='PRESENT')) {
      const {rows:[scope]}=await db.query<{available:boolean}>(
        "SELECT to_regprocedure('sobatnira.factory_isolation_active()') IS NOT NULL AS available",[]);
      if (!scope.available) { result.fcmClaimIsolation='BLOCKED'; return; }
      const {rows:[acl]}=await db.query<{roles:string[]; protected:boolean}>(`
        WITH RECURSIVE app_group(oid) AS (
          SELECT to_regrole('sobatnira_app')::oid
          UNION
          SELECT membership.member FROM pg_auth_members membership JOIN app_group g ON g.oid=membership.roleid
        ), app_logins AS (
          SELECT r.oid,r.rolname FROM pg_roles r JOIN app_group g USING(oid) WHERE r.rolcanlogin
        )
        SELECT ARRAY(SELECT rolname::text FROM app_logins ORDER BY rolname) AS roles,
          to_regprocedure('public.review_push_claim(uuid)') IS NOT NULL
          AND to_regprocedure('public.review_push_begin(text,uuid,uuid,uuid,uuid)') IS NOT NULL
          AND to_regprocedure('public.review_push_finish(text,uuid,uuid,uuid,uuid,text,text)') IS NOT NULL
          AND to_regprocedure('public.review_push_revoke(text,uuid)') IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM app_logins l JOIN pg_roles r ON r.oid=l.oid OR pg_has_role(l.oid,r.oid,'SET')
            WHERE has_table_privilege(r.oid,to_regclass('public.review_push_deliveries'),'UPDATE,DELETE,TRUNCATE,TRIGGER')
              OR has_any_column_privilege(r.oid,to_regclass('public.review_push_deliveries'),'UPDATE')
              OR has_table_privilege(r.oid,to_regclass('public.review_push_installations'),'DELETE')
              OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolreplication
          )
          AND sobatnira.factory_isolation_active() AS protected`,[]);
      result.fcmClaimIsolation=acl.protected && acl.roles.length===expectedRoles.length &&
        expectedRoles.every(role=>acl.roles.includes(role))?'PASS':'BLOCKED';
    }
  });
  result.readOnly=migration.database?.readOnly===true;
  result.pgVersion=migration.database?.serverVersionNumber??null;
  result.migrationStatus=migration.status;
  result.inventorySha256=migration.inventory?.sha256??null;
  result.pending={business:migration.ledgers?.business.pending.length??0,ocr:migration.ledgers?.ocr.pending.length??0};
  result.index=migration.index?.status??null;
  result.findings=migration.findings.filter(finding=>finding.status!=='WARN').map(finding=>finding.code);
  if (result.pending.business || result.pending.ocr) result.findings.push('MIGRATIONS_PENDING');
  if (result.queues.some(queue=>queue.state!=='PRESENT')) result.findings.push('QUEUE_SCHEMA_UNAVAILABLE');
  if (result.queues.some(queue=>queue.active>0 || queue.missingDeadline>0)) result.findings.push('DRAIN_INCOMPLETE');
  if (result.queues.length) result.activeLegacyClaims=result.queues.reduce((count,queue)=>count+queue.legacyActive,0);
  const fcm=result.queues.find(queue=>queue.name==='fcm'&&queue.state==='PRESENT');
  if (fcm) {
    result.expiredAmbiguousFcm=fcm.ambiguousExpired;
    result.pendingReceiptReconciliation=fcm.unknown+fcm.ambiguousExpired+fcm.legacyQueuedRetries;
  }
  result.databaseStatus=migration.status==='FAIL'?'FAIL':result.findings.length?'BLOCKED':'PASS';
  result.status=result.databaseStatus;
  return result;
}

async function main() {
  const {values}=parseArgs({options:{target:{type:'string'},json:{type:'string'},trust:{type:'string'},
    inventory:{type:'string'},approval:{type:'string'}}});
  const target=values.target;
  if ((target!=='fixture' && target!=='staging') || !values.json) {
    console.error('Usage: cutover-preflight --target fixture|staging --json <new-file> [--trust <file> --inventory <file> --approval <file>]');
    return 2;
  }
  const config=preflightConnection(target,process.env);
  let result=emptyCutoverReport(target);
  if (!config?.database) result.findings.push('TARGET_CONFIGURATION');
  else {
    let trust:ReturnType<typeof parseCutoverTrust>|undefined;
    let evidence=emptyEvidence();
    try {
      const raw=await readCutoverFile(values.trust);
      if (raw) {
        trust=parseCutoverTrust(raw,process.env.SOBATNIRA_CUTOVER_TRUST_SHA256,target,cutoverDatabaseFingerprint(target,config));
        evidence=assessCutoverEvidence(trust,await readCutoverFile(values.inventory),await readCutoverFile(values.approval));
      }
    } catch {
      evidence.processInventory='BLOCKED';
      evidence.evidenceFindings.push('EVIDENCE_OR_TRUST_UNVERIFIABLE');
    }
    const client=new Client(config);
    client.on('error',()=>{});
    try {
      await client.connect();
      if (await verifyFixtureIdentity(client,target,config,process.env)) {
        result=await inspectCutover(client,config.database,target,trust?.applicationRoles);
      } else result.findings.push('FIXTURE_IDENTITY_UNVERIFIED');
    } catch {
      result.status='FAIL';
      result.databaseStatus='FAIL';
      result.findings.push('INSPECTION_UNAVAILABLE');
    } finally { await client.end(); }
    Object.assign(result,evidence);
    if (result.processInventory!=='PASS') result.findings.push('INDEPENDENT_INVENTORY_REQUIRED');
    if (result.operationalApproval!=='PASS') result.findings.push('SIGNED_APPROVAL_REQUIRED');
    if (result.fcmClaimIsolation!=='PASS') result.findings.push('FCM_DATABASE_ISOLATION_UNVERIFIED');
    if (result.status==='PASS' && result.findings.length) result.status='BLOCKED';
  }
  await writeFile(values.json,JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600});
  console.log(result.status);
  return {PASS:0,BLOCKED:2,FAIL:3}[result.status];
}

if (require.main===module) void main().then(code=>{process.exitCode=code;}).catch(()=>{
  console.error('Controlled cutover preflight could not complete.');
  process.exitCode=3;
});
