-- Run as sobatnira_deploy after both migration runners, with ON_ERROR_STOP.
-- A policy supplies row visibility for the trusted backend role; the ACL still
-- limits operations. NestJS verifies the end-user and factory on every request.
BEGIN;
GRANT USAGE ON SCHEMA sobatnira TO sobatnira_app,sobatnira_ocr,sobatnira_reporting;
REVOKE INSERT, UPDATE ON public.review_push_deliveries FROM sobatnira_app;
REVOKE DELETE ON public.review_push_installations FROM sobatnira_app;
DO $grants$
DECLARE entry record; relation text; qualified text; policy_name text;
BEGIN
  FOR entry IN SELECT * FROM (VALUES
    ('sobatnira_app','sobatnira','SELECT',ARRAY[
      '_migrations','production_batches','batch_grade_results','production_batch_events',
      'catalog_cache_versions','cane_stock_entries','juice_produced_entries','batch_nira_contributions']),
    ('sobatnira_app','sobatnira','SELECT',ARRAY['tenants','factories','tenant_memberships','factory_memberships']),
    ('sobatnira_app','sobatnira','SELECT, INSERT, UPDATE',ARRAY[
      'suppliers','lots','intake_documents','intake_records',
      'milling_documents','juice_reservations','lot_closures','cane_types','lot_production_costs',
      'owner_agent_sessions','report_exports','report_export_notices','production_cost_corrections',
      'production_inventory_state','production_sugar_sources','production_rework_reservations',
      'whatsapp_links','whatsapp_news','whatsapp_deliveries','whatsapp_messages','whatsapp_requests']),
    ('sobatnira_app','sobatnira','SELECT, INSERT, UPDATE, DELETE',ARRAY['owner_targets','whatsapp_unanswered']),
    ('sobatnira_app','sobatnira','SELECT, INSERT',ARRAY[
      'production_audit_events','intake_document_revisions','sugarcane_stock_movements',
      'intake_document_events','intake_evidence','milling_document_revisions','milling_records',
      'juice_stock_movements','milling_document_events','juice_transfers','stock_reconciliations',
      'production_calculation_snapshots','factory_admin_events','production_inventory_requests',
      'production_sugar_entries','production_output_allocations','production_master_versions',
      'production_master_requests']),
    ('sobatnira_app','sobatnira','SELECT',ARRAY['production_batch_corrections','juice_balance_entries']),
    ('sobatnira_app','sobatnira','INSERT, SELECT(event_id)',ARRAY['ai_business_outbox']),
    ('sobatnira_app','public','SELECT',ARRAY['sobatnira_migrations','extraction_attempts']),
    ('sobatnira_app','public','SELECT, INSERT',ARRAY['media_assets','document_submissions',
      'operator_confirmations','document_approvals','mobile_review_actions','audit_events','operator_contact_events',
      'kloter_codes']),
    ('sobatnira_app','public','SELECT, INSERT, UPDATE',ARRAY['operator_contacts','review_memberships',
      'whatsapp_inbound_messages','source_documents','document_revisions','document_jobs','clarification_requests',
      'admin_review_tasks','admin_review_notifications','whatsapp_notices','media_uploads']),
    ('sobatnira_app','public','SELECT, INSERT(installation_id,user_id,task_id,registration_id)',ARRAY['review_push_deliveries']),
    ('sobatnira_app','public','SELECT, INSERT, UPDATE',ARRAY['review_push_installations']),
    ('sobatnira_ocr','sobatnira','SELECT',ARRAY['milling_records','tenants','factories','intake_records','suppliers','lots']),
    ('sobatnira_ocr','public','SELECT',ARRAY['document_submissions','media_assets','document_approvals','kloter_codes']),
    ('sobatnira_ocr','public','SELECT, UPDATE',ARRAY['document_jobs','document_revisions','source_documents']),
    ('sobatnira_ocr','public','INSERT',ARRAY['admin_review_tasks']),
    ('sobatnira_ocr','public','INSERT, SELECT(document_id,revision_id,action,details)',ARRAY['audit_events']),
    ('sobatnira_ocr','public','SELECT, INSERT',ARRAY['whatsapp_notices','extraction_attempts','clarification_requests']),
    ('sobatnira_reporting','sobatnira','SELECT',ARRAY['tenants','factories','tenant_memberships',
      'factory_memberships','ai_execution_events','ai_execution_heads','ai_execution_ingest_issues','lots','suppliers','intake_records',
      'milling_records','stock_reconciliations','lot_closures','production_calculation_snapshots','production_batches',
      'batch_grade_results','juice_reservations','production_rework_reservations','production_sugar_sources',
      'production_sugar_entries','production_inventory_state','owner_targets']),
    ('sobatnira_reporting','public','SELECT',ARRAY['document_revisions'])
  ) AS grants(role_name,schema_name,permissions,relations) LOOP
    FOREACH relation IN ARRAY entry.relations LOOP
      qualified := format('%I.%I',entry.schema_name,relation);
      IF to_regclass(qualified) IS NULL THEN RAISE EXCEPTION 'Missing expected relation %', qualified; END IF;
      EXECUTE format('GRANT %s ON %s TO %I',entry.permissions,qualified,entry.role_name);
      IF (SELECT relrowsecurity FROM pg_class WHERE oid=to_regclass(qualified)) THEN
        policy_name := 'authority_' || entry.role_name;
        EXECUTE format('DROP POLICY IF EXISTS %I ON %s',policy_name,qualified);
        IF entry.permissions='SELECT' THEN
          EXECUTE format('CREATE POLICY %I ON %s FOR SELECT TO %I USING (true)',policy_name,qualified,entry.role_name);
        ELSE
          EXECUTE format('CREATE POLICY %I ON %s TO %I USING (true) WITH CHECK (true)',policy_name,qualified,entry.role_name);
        END IF;
      END IF;
    END LOOP;
  END LOOP;
END
$grants$;

-- A locking SELECT needs an UPDATE ACL on at least one column. WITH CHECK
-- forbids actual mutations of those lock-only rows.
GRANT UPDATE (name) ON sobatnira.tenants TO sobatnira_app;
GRANT UPDATE (is_active) ON sobatnira.tenant_memberships TO sobatnira_app;
GRANT INSERT (tenant_id,user_id) ON sobatnira.tenant_memberships TO sobatnira_app;
GRANT UPDATE (display_code,branch_name,support_phone_e164,profile_version) ON sobatnira.factories TO sobatnira_app;
GRANT INSERT (tenant_id,factory_id,user_id,role), UPDATE (is_active) ON sobatnira.factory_memberships TO sobatnira_app;
DROP POLICY IF EXISTS authority_app_lock ON sobatnira.tenants;
CREATE POLICY authority_app_lock ON sobatnira.tenants FOR UPDATE TO sobatnira_app USING (true) WITH CHECK (false);
DROP POLICY IF EXISTS authority_app_lock ON sobatnira.tenant_memberships;
CREATE POLICY authority_app_lock ON sobatnira.tenant_memberships FOR UPDATE TO sobatnira_app USING (true) WITH CHECK (false);
DROP POLICY IF EXISTS authority_app_add ON sobatnira.tenant_memberships;
CREATE POLICY authority_app_add ON sobatnira.tenant_memberships FOR INSERT TO sobatnira_app WITH CHECK (is_active);
DROP POLICY IF EXISTS authority_app_profile ON sobatnira.factories;
CREATE POLICY authority_app_profile ON sobatnira.factories FOR UPDATE TO sobatnira_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS authority_app_admin_update ON sobatnira.factory_memberships;
CREATE POLICY authority_app_admin_update ON sobatnira.factory_memberships FOR UPDATE TO sobatnira_app
  USING (true) WITH CHECK (role='admin');
DROP POLICY IF EXISTS authority_app_admin_add ON sobatnira.factory_memberships;
CREATE POLICY authority_app_admin_add ON sobatnira.factory_memberships FOR INSERT TO sobatnira_app
  WITH CHECK (role='admin' AND is_active);

-- These grants do not let the OCR worker promote an extraction or change linkage.
REVOKE UPDATE ON public.document_revisions,public.source_documents FROM sobatnira_ocr;
GRANT UPDATE (extraction,issues,processing_status,operator_status) ON public.document_revisions TO sobatnira_ocr;
GRANT UPDATE (document_type) ON public.source_documents TO sobatnira_ocr;
REVOKE UPDATE ON public.document_jobs FROM sobatnira_ocr;
GRANT EXECUTE ON FUNCTION public.review_push_claim(uuid),public.review_push_begin(text,uuid,uuid,uuid,uuid),
  public.review_push_finish(text,uuid,uuid,uuid,uuid,text,text),public.review_push_revoke(text,uuid) TO sobatnira_app;
GRANT EXECUTE ON FUNCTION public.attach_photo_to_sheet(uuid,uuid) TO sobatnira_ocr;
GRANT UPDATE (status,attempts,available_at,lease_until,claim_token,execution_request_id) ON public.document_jobs TO sobatnira_ocr;
DROP POLICY authority_sobatnira_ocr ON public.document_revisions;
DROP POLICY IF EXISTS authority_sobatnira_ocr_read ON public.document_revisions;
CREATE POLICY authority_sobatnira_ocr_read ON public.document_revisions
  FOR SELECT TO sobatnira_ocr USING (true);
CREATE POLICY authority_sobatnira_ocr ON public.document_revisions FOR UPDATE TO sobatnira_ocr
  USING (operator_status<>'CONFIRMED') WITH CHECK (operator_status IN ('NOT_REQUESTED','PENDING'));
ALTER POLICY authority_sobatnira_ocr ON public.admin_review_tasks WITH CHECK (status='MANUAL_REVIEW_REQUIRED');
ALTER POLICY authority_sobatnira_ocr ON public.clarification_requests WITH CHECK (status='OPEN');
ALTER POLICY authority_sobatnira_ocr ON public.whatsapp_notices
  WITH CHECK (kind='OCR_RESULT' AND status='QUEUED' AND provider_message_id IS NULL AND attempts=0);
DROP POLICY authority_sobatnira_ocr ON public.audit_events;
DROP POLICY IF EXISTS authority_sobatnira_ocr_read ON public.audit_events;
CREATE POLICY authority_sobatnira_ocr_read ON public.audit_events FOR SELECT TO sobatnira_ocr
  USING (action='OPERATOR_DOCUMENT_TYPE_SELECTED');
CREATE POLICY authority_sobatnira_ocr ON public.audit_events FOR INSERT TO sobatnira_ocr
  WITH CHECK (actor_id IS NULL AND action IN ('OCR_SUPERSEDED','OCR_RETRY_SCHEDULED',
    'FAILED_FINAL','MANUAL_REVIEW_REQUIRED','EXTRACTED','NEEDS_CLARIFICATION'));

-- SELECT FOR SHARE needs an UPDATE privilege. Application authorization still
-- owns tenant membership and factory changes. Use an existing lock-only function
-- for batches to avoid adding any runtime UPDATE privilege to the batch tables.
GRANT INSERT (id,batch_id,reason,before_data,proposed_data,created_by,updated_by),
  UPDATE (proposed_data,version,updated_by,updated_at)
ON sobatnira.production_batch_corrections TO sobatnira_app;
DROP POLICY IF EXISTS authority_sobatnira_app ON sobatnira.production_batch_corrections;
CREATE POLICY authority_sobatnira_app ON sobatnira.production_batch_corrections
  TO sobatnira_app USING (true) WITH CHECK (true);

GRANT EXECUTE ON FUNCTION sobatnira.api_lock_batch(uuid,uuid,uuid,uuid,boolean),
  sobatnira.api_create_batch(jsonb,text,numeric,numeric),
  sobatnira.api_transition_batch(uuid,uuid,uuid,uuid,text),
  sobatnira.api_finish_batch_correction(uuid,uuid,uuid,uuid,uuid,integer,text),
  sobatnira.collect_ai_execution_events(integer),sobatnira.record_ai_observation(jsonb),
  sobatnira.record_gemini_observation(uuid,uuid,uuid,uuid,uuid,int,text,int,text),
  sobatnira.lookup_admin_invitee(uuid,uuid,uuid,text),
  sobatnira.platform_access(uuid),sobatnira.record_platform_audit(uuid,text,uuid,uuid,text,jsonb),
  sobatnira.platform_setting_int(text),sobatnira.platform_tenants(timestamptz,uuid,int),sobatnira.platform_tenant(uuid),
  sobatnira.platform_factory_users(uuid),sobatnira.platform_audit(uuid,timestamptz,timestamptz,bigint,int),
  sobatnira.platform_adoption(timestamptz,timestamptz),sobatnira.platform_ai_quality(timestamptz,timestamptz,text),
  sobatnira.platform_queues(),
  sobatnira.platform_usage_capture(timestamptz),sobatnira.platform_usage_rollup(timestamptz),
  sobatnira.platform_usage(uuid,date),sobatnira.platform_costs(uuid,date),sobatnira.platform_cost_rates(),
  sobatnira.platform_set_cost_rate(uuid,text,numeric,date,text),
  sobatnira.platform_request_lookup(uuid,uuid,text,text),sobatnira.platform_find_auth_user(text),
  sobatnira.platform_create_tenant(uuid,uuid,text,text,text),
  sobatnira.platform_create_factory(uuid,uuid,text,uuid,text,text),
  sobatnira.platform_set_tenant_active(uuid,uuid,text,uuid,boolean,text),
  sobatnira.platform_set_factory_active(uuid,uuid,text,uuid,boolean,text),
  sobatnira.platform_add_member(uuid,uuid,text,uuid,uuid,text,boolean,text),
  sobatnira.platform_set_member_active(uuid,uuid,text,uuid,uuid,boolean,text),
  sobatnira.platform_plans(),sobatnira.platform_quota(date),sobatnira.factory_quota(uuid,uuid,date),
  sobatnira.ai_report_quota_left(uuid,uuid),sobatnira.platform_invoices(date,uuid),sobatnira.platform_settings_list(),
  sobatnira.platform_save_plan(uuid,uuid,text,uuid,text,text,int,int,numeric,numeric,boolean,text),
  sobatnira.platform_subscribe_factory(uuid,uuid,text,uuid,uuid,text,date,date,text),
  sobatnira.platform_create_invoice(uuid,uuid,text,uuid,date,numeric,text,text),
  sobatnira.platform_update_invoice(uuid,uuid,text,uuid,text,numeric,text,timestamptz,text),
  sobatnira.platform_set_setting(uuid,uuid,text,text,jsonb,text),sobatnira.platform_quota_evaluate(date),
  sobatnira.platform_revenue(date,date),
  sobatnira.support_owner_grant(uuid,uuid,uuid,text,uuid),sobatnira.support_owner_revoke(uuid,uuid,uuid,uuid),
  sobatnira.support_owner_reject(uuid,uuid,uuid,uuid),sobatnira.support_owner_state(uuid,uuid,uuid),
  sobatnira.support_owner_history(uuid,uuid,uuid),sobatnira.platform_support_request(uuid,uuid,text,uuid,text),
  sobatnira.platform_support_status(uuid),sobatnira.support_open(uuid,uuid,text,text),
  sobatnira.whatsapp_platform_news(uuid,timestamptz)
TO sobatnira_app;

-- Cutover activation authority (business migration 040). Only the activation runner group may call the
-- two transitions. Trust enrollment stays with the deployment owner; runtime groups get nothing here.
REVOKE ALL ON SCHEMA sobatnira_control FROM PUBLIC,sobatnira_app,sobatnira_ocr,sobatnira_reporting;
GRANT USAGE ON SCHEMA sobatnira_control TO sobatnira_cutover_authority;
GRANT EXECUTE ON FUNCTION
  sobatnira_control.cutover_consume(uuid,uuid,text,text,text,text,text,text,text,text,text,timestamptz),
  sobatnira_control.cutover_confirm(uuid,text)
TO sobatnira_cutover_authority;
COMMIT;
