CREATE FUNCTION sobatnira.collect_ai_execution_events(p_limit integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE ocr_count integer; business_count integer;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 250 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Invalid execution drain size';
  END IF;
  IF NOT pg_try_advisory_xact_lock(1397637710,3) THEN RETURN 0; END IF;
  WITH source AS MATERIALIZED (
    SELECT o.*,f.tenant_id FROM public.ai_execution_outbox o
    JOIN sobatnira.factories f ON f.id=o.factory_id
    ORDER BY o.sequence_no LIMIT p_limit FOR UPDATE OF o SKIP LOCKED
  ), added AS (
    INSERT INTO sobatnira.ai_execution_events(event_id,tenant_id,factory_id,execution_id,task_id,correlation_id,
      document_id,source_record_id,capability,lifecycle_status,event_at,attempt_number,duration_ms,error_code,
      validation_status,human_review_status)
    SELECT event_id,tenant_id,factory_id,execution_id,task_id,correlation_id,document_id,source_record_id,
      capability,lifecycle_status,event_at,attempt_number,duration_ms,error_code,validation_status,human_review_status
    FROM source ORDER BY sequence_no ON CONFLICT(event_id) DO NOTHING
  )
  DELETE FROM public.ai_execution_outbox o USING source WHERE o.sequence_no=source.sequence_no;
  GET DIAGNOSTICS ocr_count = ROW_COUNT;

  WITH source AS MATERIALIZED (
    SELECT * FROM sobatnira.ai_business_outbox ORDER BY event_no LIMIT p_limit FOR UPDATE SKIP LOCKED
  ), added AS (
    INSERT INTO sobatnira.ai_execution_events(event_id,tenant_id,factory_id,execution_id,task_id,correlation_id,
      document_id,source_record_id,capability,lifecycle_status,event_at,attempt_number,duration_ms,error_code,
      validation_status,human_review_status)
    SELECT event_id,tenant_id,factory_id,execution_id,task_id,correlation_id,document_id,source_record_id,
      capability,lifecycle_status,event_at,attempt_number,duration_ms,error_code,validation_status,human_review_status
    FROM source ORDER BY event_no ON CONFLICT(event_id) DO NOTHING
  )
  DELETE FROM sobatnira.ai_business_outbox o USING source WHERE o.event_no=source.event_no;
  GET DIAGNOSTICS business_count = ROW_COUNT;
  RETURN ocr_count+business_count;
END $$;
REVOKE ALL ON FUNCTION sobatnira.collect_ai_execution_events(integer) FROM PUBLIC,anon,authenticated;

-- Catalog writers can invalidate the derived generation without permission to edit it directly.
ALTER FUNCTION sobatnira.bump_catalog_cache_version() SECURITY DEFINER;
ALTER FUNCTION sobatnira.bump_catalog_cache_truncate() SECURITY DEFINER;

-- The existing owner invitation path needs exact lookup, not a general auth.users grant.
CREATE FUNCTION sobatnira.lookup_admin_invitee(p_tenant uuid,p_factory uuid,p_owner uuid,p_email text)
RETURNS TABLE(id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT u.id FROM auth.users u
  WHERE lower(u.email)=p_email AND EXISTS (
    SELECT FROM sobatnira.factory_memberships fm
    JOIN sobatnira.tenant_memberships tm USING (tenant_id,user_id)
    JOIN sobatnira.factories f ON (f.tenant_id,f.id)=(fm.tenant_id,fm.factory_id)
    JOIN sobatnira.tenants t ON t.id=f.tenant_id
    WHERE (fm.tenant_id,fm.factory_id,fm.user_id)=(p_tenant,p_factory,p_owner)
      AND fm.role='owner' AND fm.is_active AND tm.is_active AND f.is_active AND t.is_active
  )
  LIMIT 2;
$$;
REVOKE ALL ON FUNCTION sobatnira.lookup_admin_invitee(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated;
