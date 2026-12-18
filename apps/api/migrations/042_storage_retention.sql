-- Existing exports stay outside the schedule until a reviewed backfill is approved.
ALTER TABLE sobatnira.report_exports
  ADD COLUMN retention_started_at timestamptz,
  ADD COLUMN retention_retry_at timestamptz,
  ADD COLUMN content_purged_at timestamptz;
ALTER TABLE sobatnira.report_exports ALTER COLUMN retention_started_at SET DEFAULT clock_timestamp();

CREATE INDEX report_exports_retention_idx ON sobatnira.report_exports (finished_at, id)
  WHERE retention_started_at IS NOT NULL AND finished_at IS NOT NULL AND content_purged_at IS NULL
    AND status IN ('READY', 'FAILED');
CREATE INDEX report_exports_retention_metadata_idx ON sobatnira.report_exports (finished_at, id)
  WHERE content_purged_at IS NOT NULL;

CREATE TABLE sobatnira.retention_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES sobatnira.tenants(id),
  factory_id uuid,
  document_id uuid,
  case_reference text NOT NULL CHECK (length(case_reference) BETWEEN 1 AND 120),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  released_by uuid,
  released_at timestamptz,
  FOREIGN KEY (tenant_id, factory_id) REFERENCES sobatnira.factories(tenant_id, id),
  CHECK (document_id IS NULL OR factory_id IS NOT NULL),
  CHECK ((released_at IS NULL) = (released_by IS NULL))
);
CREATE INDEX retention_active_holds_idx ON sobatnira.retention_holds (tenant_id, factory_id, document_id)
  WHERE released_at IS NULL;
ALTER TABLE sobatnira.retention_holds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sobatnira.retention_holds FROM PUBLIC, anon, authenticated;

-- A factory owner cannot unilaterally act for a multi-factory company.
CREATE FUNCTION sobatnira.retention_is_company_owner(p_tenant uuid,p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT (NOT sobatnira.factory_isolation_active() OR
      coalesce(sobatnira.request_assertion()->>'kind'='user'
        AND sobatnira.request_assertion()->>'actor'=p_user::text,false))
    AND EXISTS (SELECT 1 FROM sobatnira.tenants t JOIN sobatnira.tenant_memberships tm ON tm.tenant_id=t.id
      WHERE t.id=p_tenant AND tm.user_id=p_user AND t.is_active AND tm.is_active)
    AND EXISTS (SELECT 1 FROM sobatnira.factories WHERE tenant_id=p_tenant AND is_active)
    AND NOT EXISTS (SELECT 1 FROM sobatnira.factories f WHERE f.tenant_id=p_tenant AND f.is_active
      AND NOT EXISTS (SELECT 1 FROM sobatnira.factory_memberships fm
        WHERE (fm.tenant_id,fm.factory_id,fm.user_id)=(p_tenant,f.id,p_user) AND fm.is_active AND fm.role='owner'));
$$;
REVOKE ALL ON FUNCTION sobatnira.retention_is_company_owner(uuid,uuid) FROM PUBLIC, anon, authenticated;

CREATE POLICY retention_hold_read ON sobatnira.retention_holds FOR SELECT USING (
  NOT sobatnira.factory_isolation_active() OR
  (factory_id IS NULL AND sobatnira.scope_tenant(tenant_id, ARRAY['export','reconcile'])) OR
  (factory_id IS NOT NULL AND sobatnira.scope_factory_pair(factory_id, tenant_id, ARRAY['export','reconcile']))
);
CREATE POLICY retention_hold_create ON sobatnira.retention_holds FOR INSERT WITH CHECK (
  (factory_id IS NOT NULL AND sobatnira.scope_actor(created_by, factory_id)) OR
  (factory_id IS NULL AND sobatnira.retention_is_company_owner(tenant_id,created_by))
);
CREATE POLICY retention_hold_release ON sobatnira.retention_holds FOR UPDATE USING (
  NOT sobatnira.factory_isolation_active() OR
  (factory_id IS NOT NULL AND sobatnira.scope_factory_pair(factory_id,tenant_id,ARRAY[]::text[])) OR
  (factory_id IS NULL AND sobatnira.scope_tenant(tenant_id,ARRAY[]::text[]))
) WITH CHECK (
  (factory_id IS NOT NULL AND sobatnira.scope_actor(released_by, factory_id)) OR
  (factory_id IS NULL AND sobatnira.retention_is_company_owner(tenant_id,released_by))
);

CREATE TABLE sobatnira.retention_purge_events (
  resource_id uuid NOT NULL,
  category text NOT NULL CHECK (category IN ('report')),
  tenant_id uuid NOT NULL REFERENCES sobatnira.tenants(id),
  factory_id uuid NOT NULL,
  policy_version text NOT NULL,
  purged_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (category, resource_id),
  FOREIGN KEY (tenant_id, factory_id) REFERENCES sobatnira.factories(tenant_id, id)
);
ALTER TABLE sobatnira.retention_purge_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sobatnira.retention_purge_events FROM PUBLIC, anon, authenticated;
CREATE POLICY retention_purge_service ON sobatnira.retention_purge_events USING (
  NOT sobatnira.factory_isolation_active() OR
  sobatnira.scope_factory_pair(factory_id, tenant_id, ARRAY['export','reconcile'])
);

CREATE TABLE sobatnira.retention_orphan_marks (
  object_key text PRIMARY KEY CHECK (object_key ~ '^[a-f0-9]{64}$'),
  tenant_id uuid NOT NULL,
  factory_id uuid NOT NULL,
  last_attempt_at timestamptz NOT NULL,
  modified_at timestamptz NOT NULL,
  etag text,
  marked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  purged_at timestamptz,
  FOREIGN KEY (tenant_id, factory_id) REFERENCES sobatnira.factories(tenant_id, id)
);
ALTER TABLE sobatnira.retention_orphan_marks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sobatnira.retention_orphan_marks FROM PUBLIC, anon, authenticated;
CREATE POLICY retention_orphan_service ON sobatnira.retention_orphan_marks USING (
  NOT sobatnira.factory_isolation_active() OR
  sobatnira.scope_factory_pair(factory_id, tenant_id, ARRAY['reconcile'])
);

CREATE FUNCTION sobatnira.retention_forget_report(p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE report sobatnira.report_exports%ROWTYPE;
BEGIN
  IF sobatnira.factory_isolation_active() AND
    (sobatnira.request_assertion()->>'kind') IS DISTINCT FROM 'export' THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Export identity required';
  END IF;
  SELECT * INTO report FROM sobatnira.report_exports WHERE id=p_id AND content_purged_at IS NOT NULL
    AND finished_at <= clock_timestamp() - interval '2160 hours' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('sobatnira:retention:'||report.tenant_id::text,0));
  IF EXISTS (SELECT 1 FROM sobatnira.retention_holds h WHERE h.tenant_id=report.tenant_id AND h.released_at IS NULL
      AND (h.factory_id IS NULL OR h.factory_id=report.factory_id)) THEN RETURN false; END IF;
  DELETE FROM sobatnira.report_export_notices WHERE report_id=p_id;
  DELETE FROM sobatnira.report_exports WHERE id=p_id;
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION sobatnira.retention_forget_report(uuid) FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF to_regrole('sobatnira_app') IS NOT NULL THEN
    GRANT SELECT, INSERT, UPDATE(released_at,released_by) ON sobatnira.retention_holds TO sobatnira_app;
    GRANT SELECT, INSERT ON sobatnira.retention_purge_events TO sobatnira_app;
    GRANT SELECT, INSERT, UPDATE ON sobatnira.retention_orphan_marks TO sobatnira_app;
    GRANT EXECUTE ON FUNCTION sobatnira.retention_forget_report(uuid),
      sobatnira.retention_is_company_owner(uuid,uuid),
      sobatnira.scope_tenant(uuid,text[]),sobatnira.scope_factory_pair(uuid,uuid,text[]),
      sobatnira.scope_actor(uuid,uuid) TO sobatnira_app;
  END IF;
END
$$;
