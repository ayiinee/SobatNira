CREATE FUNCTION sobatnira.revoke_factory_employee_channels(
  p_tenant uuid,p_factory uuid,p_owner uuid,p_employee uuid
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NOT sobatnira.scope_actor(p_owner,p_factory) OR NOT EXISTS (
    SELECT 1 FROM sobatnira.factory_memberships fm
    JOIN sobatnira.tenant_memberships tm ON (tm.tenant_id,tm.user_id)=(fm.tenant_id,fm.user_id)
    JOIN sobatnira.factories f ON (f.tenant_id,f.id)=(fm.tenant_id,fm.factory_id)
    JOIN sobatnira.tenants t ON t.id=f.tenant_id
    WHERE (fm.tenant_id,fm.factory_id,fm.user_id)=(p_tenant,p_factory,p_owner)
      AND fm.role='owner' AND fm.is_active AND tm.is_active AND f.is_active AND t.is_active
  ) OR NOT EXISTS (
    SELECT 1 FROM sobatnira.factory_memberships
    WHERE (tenant_id,factory_id,user_id)=(p_tenant,p_factory,p_employee) AND role='admin' AND NOT is_active
  ) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Inactive employee and active owner required'; END IF;

  UPDATE sobatnira.owner_agent_sessions SET revoked_at=clock_timestamp()
    WHERE (tenant_id,factory_id,user_id)=(p_tenant,p_factory,p_employee) AND revoked_at IS NULL;
  IF to_regclass('public.review_push_installations') IS NOT NULL THEN
    DELETE FROM public.review_push_installations WHERE (factory_id,user_id)=(p_factory,p_employee);
  END IF;
END
$$;
REVOKE ALL ON FUNCTION sobatnira.revoke_factory_employee_channels(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
  IF to_regrole('sobatnira_app') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION sobatnira.revoke_factory_employee_channels(uuid,uuid,uuid,uuid) TO sobatnira_app;
  END IF;
END
$$;
