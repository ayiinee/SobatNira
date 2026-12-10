-- Platform (superadmin) read model. Runtime roles get no table grant; these definer functions are the only
-- read path. They never return note content, full phone numbers, production figures or margins.
-- plpgsql + dynamic SQL for public.* because the OCR tables come from a separate runner and may not exist yet.
CREATE TABLE sobatnira.platform_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES sobatnira.platform_admins(user_id)
);
ALTER TABLE sobatnira.platform_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sobatnira.platform_settings FROM PUBLIC, anon, authenticated;
INSERT INTO sobatnira.platform_settings(key, value) VALUES
  ('inactive_factory_days', '3'), ('photos_per_note_alarm', '4'), ('stuck_job_minutes', '15');

DO $idx$
BEGIN
  IF to_regclass('public.document_approvals') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS document_approvals_document_approved_idx
      ON public.document_approvals(document_id, approved_at);
  END IF;
END
$idx$;

CREATE FUNCTION sobatnira.platform_setting_int(p_key text)
RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT (value #>> '{}')::int FROM sobatnira.platform_settings WHERE key=p_key;
$$;

-- Internal helper (no runtime grant): latest approved note per factory. Empty when OCR tables are absent.
CREATE FUNCTION sobatnira.platform_factory_approvals()
RETURNS TABLE(factory_id uuid, last_approved_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF to_regclass('public.document_approvals') IS NULL OR to_regclass('public.source_documents') IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY EXECUTE 'SELECT d.factory_id, max(a.approved_at)
    FROM public.document_approvals a JOIN public.source_documents d ON d.id=a.document_id GROUP BY d.factory_id';
END
$$;

CREATE FUNCTION sobatnira.platform_tenants(p_after_created timestamptz, p_after_id uuid, p_limit int)
RETURNS TABLE(id uuid, name text, is_active boolean, created_at timestamptz, factories jsonb, last_approved_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  WITH la AS (SELECT * FROM sobatnira.platform_factory_approvals())
  SELECT t.id, t.name, t.is_active, t.created_at,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'isActive', f.is_active,
        'lastApprovedAt', la.last_approved_at) ORDER BY f.name, f.id)
      FROM sobatnira.factories f LEFT JOIN la ON la.factory_id=f.id WHERE f.tenant_id=t.id), '[]'::jsonb),
    (SELECT max(la.last_approved_at) FROM sobatnira.factories f JOIN la ON la.factory_id=f.id WHERE f.tenant_id=t.id)
  FROM sobatnira.tenants t
  WHERE (p_after_created IS NULL OR p_after_id IS NULL OR (t.created_at, t.id) < (p_after_created, p_after_id))
  ORDER BY t.created_at DESC, t.id DESC
  LIMIT greatest(1, least(COALESCE(p_limit, 50), 101));
END
$$;

CREATE FUNCTION sobatnira.platform_tenant(p_id uuid)
RETURNS TABLE(id uuid, name text, is_active boolean, created_at timestamptz, factories jsonb,
  last_approved_at timestamptz, member_count int)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  WITH la AS (SELECT * FROM sobatnira.platform_factory_approvals())
  SELECT t.id, t.name, t.is_active, t.created_at,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'isActive', f.is_active,
        'lastApprovedAt', la.last_approved_at) ORDER BY f.name, f.id)
      FROM sobatnira.factories f LEFT JOIN la ON la.factory_id=f.id WHERE f.tenant_id=t.id), '[]'::jsonb),
    (SELECT max(la.last_approved_at) FROM sobatnira.factories f JOIN la ON la.factory_id=f.id WHERE f.tenant_id=t.id),
    (SELECT count(*)::int FROM sobatnira.tenant_memberships tm WHERE tm.tenant_id=t.id AND tm.is_active)
  FROM sobatnira.tenants t WHERE t.id=p_id;
END
$$;

CREATE FUNCTION sobatnira.platform_factory_users(p_factory uuid)
RETURNS TABLE(kind text, user_id uuid, display text, role text, is_active boolean, review_active boolean,
  last_activity_at timestamptz, mismatch boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
#variable_conflict use_column
BEGIN
  IF to_regclass('public.review_memberships') IS NOT NULL THEN
    RETURN QUERY EXECUTE 'SELECT ''member'', fm.user_id, u.email::text, fm.role, fm.is_active, rm.active,
        u.last_sign_in_at,
        (fm.is_active IS DISTINCT FROM COALESCE(rm.active, false) OR (rm.role IS NOT NULL AND upper(fm.role) <> rm.role))
      FROM sobatnira.factory_memberships fm JOIN auth.users u ON u.id=fm.user_id
      LEFT JOIN public.review_memberships rm ON rm.user_id=fm.user_id AND rm.factory_id=fm.factory_id
      WHERE fm.factory_id=$1 ORDER BY fm.role, u.email' USING p_factory;
  ELSE
    RETURN QUERY SELECT 'member', fm.user_id, u.email::text, fm.role, fm.is_active, NULL::boolean,
        u.last_sign_in_at, fm.is_active
      FROM sobatnira.factory_memberships fm JOIN auth.users u ON u.id=fm.user_id
      WHERE fm.factory_id=p_factory ORDER BY fm.role, u.email;
  END IF;
  IF to_regclass('public.operator_contacts') IS NOT NULL AND to_regclass('public.whatsapp_inbound_messages') IS NOT NULL THEN
    RETURN QUERY EXECUTE 'SELECT ''operator'', o.id, o.display_name || '' ('' || ''+'' ||
        left(regexp_replace(o.phone_e164, ''\D'', '''', ''g''), 2) || ''•••'' || right(o.phone_e164, 4) || '')'',
        ''operator'', o.active, NULL::boolean,
        (SELECT max(m.received_at) FROM public.whatsapp_inbound_messages m WHERE m.operator_id=o.id), false
      FROM public.operator_contacts o WHERE o.factory_id=$1 ORDER BY o.display_name, o.id' USING p_factory;
  END IF;
END
$$;

CREATE FUNCTION sobatnira.platform_audit(p_tenant uuid, p_from timestamptz, p_to timestamptz,
  p_before_id bigint, p_limit int)
RETURNS TABLE(id bigint, actor_email text, action text, target_tenant_id uuid, target_factory_id uuid,
  reason text, metadata jsonb, created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  SELECT e.id, u.email::text, e.action, e.target_tenant_id, e.target_factory_id, e.reason, e.metadata, e.created_at
  FROM sobatnira.platform_audit_events e LEFT JOIN auth.users u ON u.id=e.actor_user_id
  WHERE (p_tenant IS NULL OR e.target_tenant_id=p_tenant)
    AND (p_from IS NULL OR e.created_at >= p_from) AND (p_to IS NULL OR e.created_at < p_to)
    AND (p_before_id IS NULL OR e.id < p_before_id)
  ORDER BY e.id DESC
  LIMIT greatest(1, least(COALESCE(p_limit, 50), 101));
END
$$;

REVOKE ALL ON FUNCTION sobatnira.platform_setting_int(text), sobatnira.platform_factory_approvals(),
  sobatnira.platform_tenants(timestamptz,uuid,int), sobatnira.platform_tenant(uuid),
  sobatnira.platform_factory_users(uuid), sobatnira.platform_audit(uuid,timestamptz,timestamptz,bigint,int)
  FROM PUBLIC,anon,authenticated;
DO $grants$
BEGIN
  IF to_regrole('sobatnira_app') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION sobatnira.platform_setting_int(text),
      sobatnira.platform_tenants(timestamptz,uuid,int), sobatnira.platform_tenant(uuid),
      sobatnira.platform_factory_users(uuid), sobatnira.platform_audit(uuid,timestamptz,timestamptz,bigint,int)
      TO sobatnira_app;
  END IF;
END
$grants$;
