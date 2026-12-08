-- Apply in the same transaction as inserting the separately provisioned assertion key.
-- The PostgreSQL deployment identity owns this activation. Runtime cannot run it.
GRANT EXECUTE ON FUNCTION sobatnira.assert_bound_request(),sobatnira.scope_factory(uuid,text[]),
  sobatnira.scope_tenant(uuid,text[]),sobatnira.scope_reference(text,uuid,text[]),
  sobatnira.scope_submission(uuid,uuid,uuid,text[]),sobatnira.scope_factory_pair(uuid,uuid,text[])
TO sobatnira_app,sobatnira_ocr,sobatnira_reporting;

DO $policies$
DECLARE rel record; predicate text; services text[]; group_name text; role_list text;
BEGIN
  -- Cover each relation to which PR-05F4 granted a service role data access.
  FOR rel IN SELECT n.nspname AS ns,c.relname AS name,c.oid AS oid,c.relrowsecurity AS rls,
      EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=c.oid AND attname='factory_id' AND NOT attisdropped) AS factory,
      EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=c.oid AND attname='tenant_id' AND NOT attisdropped) AS tenant
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN ('sobatnira','public') AND c.relkind='r' AND c.relname NOT IN ('_migrations','sobatnira_migrations')
      AND EXISTS (SELECT 1 FROM unnest(ARRAY['sobatnira_app','sobatnira_ocr','sobatnira_reporting']) AS g(name)
        WHERE has_table_privilege(g.name,c.oid,'SELECT,INSERT,UPDATE,DELETE') OR
          has_any_column_privilege(g.name,c.oid,'SELECT,INSERT,UPDATE'))
    ORDER BY n.nspname,c.relname
  LOOP
    services := CASE
      WHEN rel.ns='sobatnira' AND rel.name='factories' THEN ARRAY['adapter','media','export','push','ocr_worker','reconcile']
      WHEN rel.ns='sobatnira' AND rel.name IN ('tenants','factory_memberships','tenant_memberships')
        THEN ARRAY['adapter','media','export','push','ocr_worker']
      WHEN rel.ns='sobatnira' AND rel.name IN ('intake_records','milling_records','suppliers') THEN ARRAY['ocr_worker']
      WHEN rel.ns='sobatnira' AND rel.name='lots' THEN ARRAY['adapter','ocr_worker']
      WHEN rel.ns='sobatnira' AND rel.name IN ('owner_agent_sessions','whatsapp_links','whatsapp_news',
        'whatsapp_deliveries','whatsapp_messages','whatsapp_requests','whatsapp_unanswered') THEN ARRAY['adapter']
      WHEN rel.ns='sobatnira' AND rel.name IN ('report_exports','report_export_notices','ai_business_outbox')
        THEN ARRAY['adapter','export']
      WHEN rel.ns='public' AND rel.name IN ('source_documents','admin_review_tasks','review_memberships')
        THEN ARRAY['adapter','ocr_worker','media','push']
      WHEN rel.ns='public' AND rel.name='media_assets' THEN ARRAY['adapter','ocr_worker','media','reconcile']
      WHEN rel.ns='public' AND rel.name='media_uploads' THEN ARRAY['adapter','reconcile']
      WHEN rel.ns='sobatnira' AND rel.name='retention_orphan_marks' THEN ARRAY['reconcile']
      WHEN rel.ns='sobatnira' AND rel.name='retention_purge_events' THEN ARRAY['export','reconcile']
      WHEN rel.ns='sobatnira' AND rel.name='retention_holds' THEN ARRAY['export','reconcile']
      WHEN rel.ns='public' AND rel.name IN ('document_submissions','document_revisions','document_jobs')
        THEN ARRAY['adapter','ocr_worker','media']
      WHEN rel.ns='public' AND rel.name IN ('extraction_attempts','clarification_requests','audit_events','whatsapp_notices','kloter_codes')
        THEN ARRAY['adapter','ocr_worker']
      WHEN rel.ns='public' AND rel.name IN ('review_push_installations','review_push_deliveries','admin_review_notifications')
        THEN ARRAY['adapter','push']
      WHEN rel.ns='public' AND rel.name IN ('operator_contacts','operator_contact_events','whatsapp_inbound_messages',
        'operator_confirmations') THEN ARRAY['adapter']
      WHEN rel.ns='public' AND rel.name='document_approvals' THEN ARRAY['ocr_worker']
      ELSE ARRAY[]::text[]
    END;

    predicate := CASE
      WHEN rel.ns='sobatnira' AND rel.name='factories' THEN 'sobatnira.scope_factory(id,%L::text[])'
      WHEN rel.ns='sobatnira' AND rel.name='tenants' THEN 'sobatnira.scope_tenant(id,%L::text[])'
      WHEN rel.ns='sobatnira' AND rel.name IN ('batch_grade_results','production_batch_events','production_batch_corrections')
        THEN 'sobatnira.scope_reference(''batch'',batch_id,%L::text[])'
      WHEN rel.ns='sobatnira' AND rel.name IN ('report_export_notices','report_expiry_reminder_views')
        THEN 'sobatnira.scope_reference(''report'',report_id,%L::text[])'
      WHEN rel.ns='sobatnira' AND rel.name='retention_holds'
        THEN 'CASE WHEN factory_id IS NULL THEN sobatnira.scope_tenant(tenant_id,%1$L::text[])
          ELSE sobatnira.scope_factory_pair(factory_id,tenant_id,%1$L::text[]) END'
      WHEN rel.ns='sobatnira' AND rel.factory AND rel.tenant
        THEN 'sobatnira.scope_factory_pair(factory_id,tenant_id,%L::text[])'
      WHEN rel.factory THEN 'sobatnira.scope_factory(factory_id,%L::text[])'
      WHEN rel.ns='sobatnira' AND rel.tenant THEN 'sobatnira.scope_tenant(tenant_id,%L::text[])'
      WHEN rel.ns='public' AND rel.name='document_submissions'
        THEN 'sobatnira.scope_submission(document_id,inbound_message_id,media_asset_id,%L::text[])'
      WHEN rel.ns='public' AND rel.name IN ('whatsapp_inbound_messages','operator_contact_events')
        THEN 'sobatnira.scope_reference(''operator'',operator_id,%L::text[])'
      WHEN rel.ns='public' AND rel.name IN ('document_revisions','admin_review_tasks','document_approvals','audit_events')
        THEN 'sobatnira.scope_reference(''document'',document_id,%L::text[])'
      WHEN rel.ns='public' AND rel.name IN ('document_jobs','clarification_requests','operator_confirmations','whatsapp_notices')
        THEN 'sobatnira.scope_reference(''revision'',revision_id,%L::text[])'
      WHEN rel.ns='public' AND rel.name='extraction_attempts'
        THEN 'sobatnira.scope_reference(''job'',job_id,%L::text[])'
      WHEN rel.ns='public' AND rel.name IN ('admin_review_notifications','review_push_deliveries')
        THEN 'sobatnira.scope_reference(''review'',task_id,%L::text[])'
      WHEN rel.ns='public' AND rel.name='mobile_review_actions'
        THEN 'sobatnira.scope_reference(''revision'',(outcome->>''revision_id'')::uuid,%L::text[])'
      ELSE NULL
    END;
    IF predicate IS NULL THEN
      RAISE EXCEPTION 'No factory classification for service relation %.%',rel.ns,rel.name;
    END IF;
    predicate := format(predicate,services);
    role_list := 'sobatnira_app,sobatnira_ocr,sobatnira_reporting';
    IF NOT rel.rls THEN
      -- The previous ACL remains the per-operation grant for relations that did not use RLS.
      EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY',rel.ns,rel.name);
      EXECUTE format('CREATE POLICY authority_existing_acl ON %I.%I TO %s USING (true) WITH CHECK (true)',
        rel.ns,rel.name,role_list);
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS factory_isolation ON %I.%I',rel.ns,rel.name);
    EXECUTE format('CREATE POLICY factory_isolation ON %I.%I AS RESTRICTIVE TO %s USING (%s) WITH CHECK (%s)',
      rel.ns,rel.name,role_list,predicate,predicate);
  END LOOP;
END
$policies$;

-- Ordinary PostgreSQL views run with the owner's RLS privileges by default.
ALTER VIEW sobatnira.cane_stock_entries SET (security_invoker=true);
ALTER VIEW sobatnira.juice_produced_entries SET (security_invoker=true);
ALTER VIEW sobatnira.juice_balance_entries SET (security_invoker=true);
