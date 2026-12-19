-- Tenant list and detail show, per factory, whether it is active (approved note within inactive_factory_days)
-- and how many members have review access out of sync with their factory role (same rule as platform_factory_users).

-- Internal helper (no runtime grant).
CREATE FUNCTION sobatnira.platform_factory_access_mismatches()
RETURNS TABLE(factory_id uuid, mismatches int)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF to_regclass('public.review_memberships') IS NULL THEN
    RETURN QUERY SELECT fm.factory_id, count(*) FILTER (WHERE fm.is_active)::int
      FROM sobatnira.factory_memberships fm GROUP BY fm.factory_id;
    RETURN;
  END IF;
  RETURN QUERY EXECUTE 'SELECT fm.factory_id, count(*) FILTER (WHERE
        fm.is_active IS DISTINCT FROM COALESCE(rm.active, false) OR (rm.role IS NOT NULL AND upper(fm.role) <> rm.role))::int
      FROM sobatnira.factory_memberships fm
      LEFT JOIN public.review_memberships rm ON rm.user_id=fm.user_id AND rm.factory_id=fm.factory_id
      GROUP BY fm.factory_id';
END
$$;

CREATE OR REPLACE FUNCTION sobatnira.platform_tenants(p_after_created timestamptz, p_after_id uuid, p_limit int)
RETURNS TABLE(id uuid, name text, is_active boolean, created_at timestamptz, factories jsonb, last_approved_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_days int := sobatnira.platform_setting_int('inactive_factory_days');
BEGIN
  RETURN QUERY
  WITH la AS (SELECT * FROM sobatnira.platform_factory_approvals()),
    mm AS (SELECT * FROM sobatnira.platform_factory_access_mismatches())
  SELECT t.id, t.name, t.is_active, t.created_at,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'isActive', f.is_active,
        'lastApprovedAt', la.last_approved_at,
        'inactive', f.is_active AND (la.last_approved_at IS NULL OR la.last_approved_at < now() - make_interval(days => v_days)),
        'accessMismatches', COALESCE(mm.mismatches, 0)) ORDER BY f.name, f.id)
      FROM sobatnira.factories f LEFT JOIN la ON la.factory_id=f.id LEFT JOIN mm ON mm.factory_id=f.id
      WHERE f.tenant_id=t.id), '[]'::jsonb),
    (SELECT max(la.last_approved_at) FROM sobatnira.factories f JOIN la ON la.factory_id=f.id WHERE f.tenant_id=t.id)
  FROM sobatnira.tenants t
  WHERE (p_after_created IS NULL OR p_after_id IS NULL OR (t.created_at, t.id) < (p_after_created, p_after_id))
  ORDER BY t.created_at DESC, t.id DESC
  LIMIT greatest(1, least(COALESCE(p_limit, 50), 101));
END
$$;

CREATE OR REPLACE FUNCTION sobatnira.platform_tenant(p_id uuid)
RETURNS TABLE(id uuid, name text, is_active boolean, created_at timestamptz, factories jsonb,
  last_approved_at timestamptz, member_count int)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_days int := sobatnira.platform_setting_int('inactive_factory_days');
BEGIN
  RETURN QUERY
  WITH la AS (SELECT * FROM sobatnira.platform_factory_approvals()),
    mm AS (SELECT * FROM sobatnira.platform_factory_access_mismatches())
  SELECT t.id, t.name, t.is_active, t.created_at,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'isActive', f.is_active,
        'lastApprovedAt', la.last_approved_at,
        'inactive', f.is_active AND (la.last_approved_at IS NULL OR la.last_approved_at < now() - make_interval(days => v_days)),
        'accessMismatches', COALESCE(mm.mismatches, 0)) ORDER BY f.name, f.id)
      FROM sobatnira.factories f LEFT JOIN la ON la.factory_id=f.id LEFT JOIN mm ON mm.factory_id=f.id
      WHERE f.tenant_id=t.id), '[]'::jsonb),
    (SELECT max(la.last_approved_at) FROM sobatnira.factories f JOIN la ON la.factory_id=f.id WHERE f.tenant_id=t.id),
    (SELECT count(*)::int FROM sobatnira.tenant_memberships tm WHERE tm.tenant_id=t.id AND tm.is_active)
  FROM sobatnira.tenants t WHERE t.id=p_id;
END
$$;

REVOKE ALL ON FUNCTION sobatnira.platform_factory_access_mismatches() FROM PUBLIC, anon, authenticated;
