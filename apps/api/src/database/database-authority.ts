import { ServiceUnavailableException } from '@nestjs/common';
import { Pool } from 'pg';

type RuntimeGroup = 'sobatnira_app' | 'sobatnira_ocr' | 'sobatnira_reporting';

export async function assertDatabaseAuthority(pool: Pool, group: RuntimeGroup) {
  try {
    const { rows: [result] } = await pool.query<{allowed:boolean}>(`
      SELECT session_user=current_user
        AND pg_has_role(session_user,to_regrole($1),'USAGE')
        AND NOT has_database_privilege(session_user,current_database(),'CREATE,TEMP')
        AND NOT EXISTS (
          SELECT 1 FROM pg_namespace n WHERE n.nspname NOT LIKE 'pg_temp_%'
            AND has_schema_privilege(session_user,n.oid,'CREATE'))
        AND NOT EXISTS (
          SELECT 1 FROM pg_roles r WHERE (r.rolname=session_user OR pg_has_role(session_user,r.oid,'MEMBER'))
            AND (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls
              OR left(r.rolname,3)='pg_'
              OR (r.rolname=ANY($2::text[]) AND r.rolname<>$1)))
        AND NOT EXISTS (
          SELECT 1 FROM pg_database d WHERE d.datname=current_database() AND pg_has_role(session_user,d.datdba,'MEMBER'))
        AND NOT EXISTS (
          SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname IN ('sobatnira','public') AND pg_has_role(session_user,c.relowner,'MEMBER'))
        AND NOT EXISTS (
          SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
          WHERE n.nspname IN ('sobatnira','public') AND pg_has_role(session_user,p.proowner,'MEMBER'))
        AND ($1<>'sobatnira_app' OR NOT EXISTS (
          SELECT 1 FROM pg_roles r
          WHERE (r.rolname=session_user OR pg_has_role(session_user,r.oid,'SET'))
            AND (has_table_privilege(r.oid,to_regclass('public.review_push_deliveries'),'UPDATE,DELETE,TRUNCATE,TRIGGER')
              OR has_any_column_privilege(r.oid,to_regclass('public.review_push_deliveries'),'UPDATE')
              OR has_table_privilege(r.oid,to_regclass('public.review_push_installations'),'DELETE'))))
        AND NOT EXISTS (
          SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE c.relkind IN ('r','p','v','m','f') AND (
            ($1='sobatnira_reporting' AND n.nspname IN ('sobatnira','public','auth'))
            OR ($1='sobatnira_app' AND (n.nspname,c.relname) IN (
              ('sobatnira','production_batches'),('sobatnira','batch_grade_results'),
              ('sobatnira','production_batch_events'),('sobatnira','ai_execution_events'),
              ('sobatnira','ai_execution_heads'),('sobatnira','_migrations'),('public','sobatnira_migrations'),
              ('public','ai_execution_outbox'),('auth','users')))
            OR ($1='sobatnira_ocr' AND (n.nspname='sobatnira' OR
              (n.nspname,c.relname) IN (('public','document_approvals'),('public','sobatnira_migrations'),
              ('public','ai_execution_outbox'),('auth','users')))))
          AND (has_table_privilege(session_user,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')
            OR has_any_column_privilege(session_user,c.oid,'INSERT,UPDATE')))
        AS allowed`, [group,['sobatnira_app','sobatnira_ocr','sobatnira_reporting','sobatnira_deploy',
          'sobatnira_cutover_authority']]);
    if (result?.allowed === true) return;
  } catch { /* Keep server details and connection parameters out of startup logs. */ }
  throw new ServiceUnavailableException(`Database role separation verification failed for ${group}.`);
}
