import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Client } from 'pg';
import { preflightConnection, verifyFixtureIdentity } from './preflight';

const groups=['sobatnira_deploy','sobatnira_app','sobatnira_ocr','sobatnira_reporting'];
type Target='fixture'|'staging';
export type Finding={status:'BLOCKED'|'FAIL'; code:string};
export type SecurityPreflight={target:Target;status:'PASS'|'BLOCKED'|'FAIL'|'NOT_RUN';
  findings:Finding[]; inventory?:Record<string,unknown>};

export async function inspectSecurity(client:Client,target:Target,approvedReader:string):Promise<SecurityPreflight> {
  const result:SecurityPreflight={target,status:'PASS',findings:[]};
  const read=async (sql:string, params:unknown[]=[]) => (await client.query(sql,params)).rows;
  const blocked=(code:string)=>result.findings.push({status:'BLOCKED',code});
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const [reader]=await read(`SELECT session_user AS login,current_setting('transaction_read_only')='on' AS read_only,
      NOT EXISTS(SELECT FROM pg_roles r WHERE (r.rolname=session_user OR pg_has_role(session_user,r.oid,'MEMBER'))
        AND (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls
          OR r.rolname=ANY($1::text[]) OR left(r.rolname,3)='pg_'))
      AND NOT has_database_privilege(session_user,current_database(),'CREATE,TEMP')
      AND NOT EXISTS (SELECT FROM pg_database d
        WHERE d.datname=current_database() AND pg_has_role(session_user,d.datdba,'MEMBER'))
      AND NOT EXISTS (SELECT FROM pg_namespace n WHERE n.nspname IN ('sobatnira','public','auth')
        AND has_schema_privilege(session_user,n.oid,'CREATE'))
      AND NOT EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname IN ('sobatnira','public','auth') AND c.relkind IN ('r','p','v','m','f')
        AND (has_table_privilege(session_user,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')
          OR has_any_column_privilege(session_user,c.oid,'INSERT,UPDATE'))) AS restricted`,[groups]);
    if(reader.login!==approvedReader || !reader.read_only || !reader.restricted) {
      blocked('STAGING_READER_NOT_RESTRICTED');
      return {...result,status:'BLOCKED'};
    }
    const [db]=await read(`SELECT pg_get_userbyid(datdba) AS owner,
      current_setting('server_version_num') AS version FROM pg_database WHERE datname=current_database()`);
    const targetRoles=`WITH RECURSIVE target_roles(oid) AS (
      SELECT oid FROM pg_roles WHERE rolname=ANY($1)
      UNION SELECT m.member FROM pg_auth_members m JOIN target_roles r ON r.oid=m.roleid)`;
    const roles=await read(`${targetRoles} SELECT rolname AS name,rolcanlogin AS login,
      pg_has_role(oid,to_regrole('sobatnira_deploy'),'MEMBER') IS TRUE AS deployment,
      EXISTS(SELECT FROM pg_roles privilege WHERE
        (privilege.oid=pg_roles.oid OR pg_has_role(pg_roles.oid,privilege.oid,'MEMBER')) AND
        (privilege.rolsuper OR privilege.rolcreatedb OR privilege.rolcreaterole
          OR privilege.rolreplication OR privilege.rolbypassrls OR left(privilege.rolname,3)='pg_')) AS administrative,
      has_database_privilege(oid,current_database(),'CREATE') AS database_create,
      has_database_privilege(oid,current_database(),'TEMP') AS temporary,
      EXISTS(SELECT FROM pg_namespace n WHERE n.nspname IN ('sobatnira','public','auth')
        AND has_schema_privilege(pg_roles.oid,n.oid,'CREATE')) AS schema_create
      FROM pg_roles WHERE oid IN (SELECT oid FROM target_roles) ORDER BY 1`,[groups]);
    const memberships=await read(`${targetRoles} SELECT pg_get_userbyid(member) AS member,pg_get_userbyid(roleid) AS role,
      admin_option,inherit_option,set_option FROM pg_auth_members WHERE member IN (SELECT oid FROM target_roles)
      ORDER BY 1,2`,[groups]);
    const schemas=await read(`SELECT nspname AS schema,pg_get_userbyid(nspowner) AS owner,nspacl::text AS acl
      FROM pg_namespace WHERE nspname IN ('sobatnira','public','auth') ORDER BY 1`);
    const relations=await read(`SELECT n.nspname AS schema,c.relname AS name,c.relkind AS kind,
      pg_get_userbyid(c.relowner) AS owner,c.relacl::text AS acl,c.relrowsecurity AS rls,c.relforcerowsecurity AS forced,
      coalesce(c.reloptions @> ARRAY['security_invoker=true'],false) AS invoker,
      EXISTS(SELECT FROM pg_policy p WHERE p.polrelid=c.oid AND p.polname='factory_isolation'
        AND NOT p.polpermissive) AS isolated
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname IN ('sobatnira','public','auth') AND c.relkind IN ('r','p','v','m','S') ORDER BY 1,2`);
    const privileges=await read(`${targetRoles} SELECT p.rolname AS role,n.nspname AS schema,c.relname AS name,c.relkind AS kind,
      pg_has_role(p.oid,to_regrole('sobatnira_reporting'),'MEMBER') IS TRUE AS reporting,
      has_any_column_privilege(p.oid,c.oid,'SELECT') AS reads,
      has_table_privilege(p.oid,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER') OR
        has_any_column_privilege(p.oid,c.oid,'INSERT,UPDATE') AS writes
      FROM pg_roles p CROSS JOIN pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE p.oid IN (SELECT oid FROM target_roles)
        AND pg_has_role(p.oid,to_regrole('sobatnira_deploy'),'MEMBER') IS NOT TRUE
        AND n.nspname IN ('sobatnira','public','auth') AND c.relkind IN ('r','p','v','m')
        AND (has_table_privilege(p.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')
          OR has_any_column_privilege(p.oid,c.oid,'SELECT,INSERT,UPDATE')) ORDER BY 1,2,3`,[groups]);
    const columns=await read(`SELECT n.nspname AS schema,c.relname AS relation,a.attname AS column,a.attacl::text AS acl
      FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname IN ('sobatnira','public','auth') AND a.attnum>0 AND NOT a.attisdropped
        AND a.attacl IS NOT NULL ORDER BY 1,2,3`);
    const functions=await read(`${targetRoles} SELECT n.nspname AS schema,p.proname AS name,
      pg_get_function_identity_arguments(p.oid) AS arguments,p.prosecdef AS definer,
      pg_get_userbyid(p.proowner) AS owner,p.proacl::text AS acl,
      EXISTS(SELECT 1 FROM pg_roles r WHERE r.oid IN (SELECT oid FROM target_roles)
        AND pg_has_role(r.oid,to_regrole('sobatnira_reporting'),'MEMBER') IS TRUE AND
        has_function_privilege(r.oid,p.oid,'EXECUTE')) AS reporting_executes
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname IN ('sobatnira','public','auth') ORDER BY 1,2,3`,[groups]);
    const defaults=await read(`SELECT pg_get_userbyid(defaclrole) AS owner,defaclobjtype AS kind,
      defaclnamespace::regnamespace::text AS schema,defaclacl::text AS acl FROM pg_default_acl ORDER BY 1,2,3`);
    const policies=await read(`SELECT schemaname AS schema,tablename AS relation,policyname AS name,permissive,
      roles,cmd,qual IS NOT NULL AS using_present,with_check IS NOT NULL AS check_present
      FROM pg_policies WHERE schemaname IN ('sobatnira','public','auth') ORDER BY 1,2,3`);
    result.inventory={database:db,roles,memberships,schemas,relations,privileges,columns,functions,defaults,policies};
    if(groups.some(name=>!roles.some(row=>row.name===name))) blocked('ROLE_GROUP_MISSING');
    if(roles.some(row=>row.administrative || (groups.includes(row.name)&&row.login) ||
      (!row.deployment && (row.name===db.owner || schemas.some(schema=>schema.owner===row.name) ||
        relations.some(relation=>relation.owner===row.name))))) blocked('UNSAFE_RUNTIME_AUTHORITY');
    if(roles.some(row=>!row.deployment&&(row.database_create||row.temporary||row.schema_create)))
      blocked('RUNTIME_DATABASE_CREATION_GRANT');
    const roleMap=new Map<string,Set<string>>();
    for(const membership of memberships) if(groups.includes(membership.role)) {
      const assigned=roleMap.get(membership.member)??new Set<string>();
      assigned.add(membership.role); roleMap.set(membership.member,assigned);
    }
    if([...roleMap.values()].some(assigned=>assigned.size!==1)) blocked('ROLE_GROUPS_NOT_SEPARATED');
    for(const privilege of privileges) {
      const row=relations.find(r=>r.schema===privilege.schema&&r.name===privilege.name);
      if(['_migrations','sobatnira_migrations'].includes(privilege.name) && !privilege.writes) continue;
      if(!row || (!row.invoker && (!row.rls || !row.isolated))) blocked('RUNTIME_RELATION_NOT_SCOPED');
      if(privilege.reporting&&privilege.writes) blocked('REPORTING_WRITE_GRANT');
      if(privilege.name==='factory_isolation_key') blocked('RUNTIME_KEY_ACCESS');
    }
    if(!relations.some(row=>row.schema==='sobatnira'&&row.name==='factory_isolation_key'&&row.rls))
      blocked('FACTORY_ASSERTION_SCHEMA_MISSING');
    if(functions.some(f=>f.definer&&f.reporting_executes&&!['assert_bound_request','scope_factory',
      'scope_tenant','scope_reference','scope_submission','scope_factory_pair'].includes(f.name))) blocked('REPORTING_DEFINER_EXECUTE_GRANT');
    if(result.findings.length) result.status='BLOCKED';
    result.findings=[...new Map(result.findings.map(f=>[f.code,f])).values()];
    return result;
  } finally { await client.query('ROLLBACK'); }
}

export function securityPreflightTarget(target:Target,env:NodeJS.ProcessEnv) {
  const config=preflightConnection(target,{
    SOBATNIRA_PREFLIGHT_DATABASE_URL:env.SOBATNIRA_SECURITY_PREFLIGHT_DATABASE_URL,
    SOBATNIRA_PREFLIGHT_STAGING_HOST:env.SOBATNIRA_SECURITY_PREFLIGHT_STAGING_HOST,
    SOBATNIRA_PREFLIGHT_STAGING_PORT:env.SOBATNIRA_SECURITY_PREFLIGHT_STAGING_PORT,
    SOBATNIRA_PREFLIGHT_STAGING_DATABASE:env.SOBATNIRA_SECURITY_PREFLIGHT_STAGING_DATABASE,
  });
  return config && config.user===env.SOBATNIRA_SECURITY_PREFLIGHT_APPROVED_READER ? config : undefined;
}

async function main() {
  const {values}=parseArgs({options:{target:{type:'string'},json:{type:'string'}}});
  if((values.target!=='fixture'&&values.target!=='staging') || !values.json) {
    console.error('Usage: security-preflight --target staging|fixture --json <new-file>');
    return 2;
  }
  const target=values.target;
  const config=securityPreflightTarget(target,process.env);
  let report:SecurityPreflight={target,status:'NOT_RUN',findings:[]};
  if(config) {
    const client=new Client(config);
    client.on('error',()=>{});
    try {
      await client.connect();
      report=await verifyFixtureIdentity(client,target,config,process.env)
        ? await inspectSecurity(client,target,config.user!)
        : {target,status:'BLOCKED',findings:[{status:'BLOCKED',code:'FIXTURE_IDENTITY_UNVERIFIED'}]};
    } catch { report={target,status:'FAIL',findings:[{status:'FAIL',code:'CATALOG_INSPECTION_FAILED'}]}; }
    finally { await client.end(); }
  }
  await writeFile(resolve(values.json),JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
  console.log(report.status);
  return report.status==='PASS'?0:report.status==='FAIL'?3:2;
}

if(require.main===module) void main().then(code=>{process.exitCode=code;}).catch(()=>{
  console.error('Security preflight did not complete.');
  process.exitCode=3;
});
