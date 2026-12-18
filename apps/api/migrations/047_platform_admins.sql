-- Platform (superadmin) access lives outside tenant/factory memberships.
CREATE TABLE sobatnira.platform_admins (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'superadmin' CHECK (role IN ('superadmin')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sobatnira.platform_audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id uuid NOT NULL REFERENCES sobatnira.platform_admins(user_id),
  action text NOT NULL CHECK (length(btrim(action)) BETWEEN 1 AND 100),
  target_tenant_id uuid REFERENCES sobatnira.tenants(id),
  target_factory_id uuid REFERENCES sobatnira.factories(id),
  reason text CHECK (reason IS NULL OR length(reason) <= 1000),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX platform_audit_events_created_idx ON sobatnira.platform_audit_events(created_at DESC);

ALTER TABLE sobatnira.platform_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE sobatnira.platform_audit_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sobatnira.platform_admins FROM PUBLIC, anon, authenticated;
REVOKE ALL ON sobatnira.platform_audit_events FROM PUBLIC, anon, authenticated;

-- Runtime roles get no table grant (factory isolation classifies every service relation).
-- These definer functions are the only runtime paths: one read gate and one append-only audit insert.
-- "Active factory member" must match ACTIVE_ACCESS_SQL in apps/api/src/auth/access.sql.ts.
CREATE FUNCTION sobatnira.platform_access(p_user_id uuid)
RETURNS TABLE("userId" uuid,role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT pa.user_id,pa.role FROM sobatnira.platform_admins pa
  WHERE pa.user_id=p_user_id AND pa.is_active
    AND NOT EXISTS (
      SELECT 1 FROM sobatnira.factory_memberships fm
      JOIN sobatnira.tenant_memberships tm ON tm.tenant_id=fm.tenant_id AND tm.user_id=fm.user_id
      JOIN sobatnira.factories f ON f.tenant_id=fm.tenant_id AND f.id=fm.factory_id
      JOIN sobatnira.tenants t ON t.id=fm.tenant_id
      WHERE fm.user_id=p_user_id AND fm.is_active AND tm.is_active AND f.is_active AND t.is_active);
$$;

CREATE FUNCTION sobatnira.record_platform_audit(p_actor uuid,p_action text,p_tenant uuid,p_factory uuid,
  p_reason text,p_metadata jsonb)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  INSERT INTO sobatnira.platform_audit_events(actor_user_id,action,target_tenant_id,target_factory_id,reason,metadata)
  VALUES (p_actor,p_action,p_tenant,p_factory,p_reason,COALESCE(p_metadata,'{}'::jsonb));
$$;

REVOKE ALL ON FUNCTION sobatnira.platform_access(uuid),
  sobatnira.record_platform_audit(uuid,text,uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
DO $grants$
BEGIN
  IF to_regrole('sobatnira_app') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION sobatnira.platform_access(uuid),
      sobatnira.record_platform_audit(uuid,text,uuid,uuid,text,jsonb) TO sobatnira_app;
  END IF;
END
$grants$;
