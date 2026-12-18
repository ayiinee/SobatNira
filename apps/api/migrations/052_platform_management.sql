-- Platform write functions for tenants, factories, suspension and memberships. Every write takes an idempotency key:
-- the success response is stored in platform_requests, so a retry with the same key and request replays it without
-- effects. Errors are returned as {"error": CODE} (never stored, never raised) and the HTTP mapping lives in NestJS.
-- Same rules as 047-051: definer functions only, schema-qualified names, public.* OCR tables only through guarded SQL.
CREATE TABLE sobatnira.platform_requests (
  idempotency_key uuid PRIMARY KEY,
  actor_user_id uuid NOT NULL REFERENCES sobatnira.platform_admins(user_id),
  action text NOT NULL,
  request_hash text NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE sobatnira.platform_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sobatnira.platform_requests FROM PUBLIC, anon, authenticated;

-- Internal helpers, no grant: only the write functions below call them.
CREATE FUNCTION sobatnira.platform_request_replay(p_key uuid, p_actor uuid, p_action text, p_hash text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  r sobatnira.platform_requests%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(1397637710, hashtext(p_key::text));
  SELECT * INTO r FROM sobatnira.platform_requests WHERE idempotency_key=p_key;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF (r.actor_user_id, r.action, r.request_hash) = (p_actor, p_action, p_hash) THEN RETURN r.response; END IF;
  RETURN jsonb_build_object('error', 'KEY_REUSED');
END
$$;

CREATE FUNCTION sobatnira.platform_request_remember(p_key uuid, p_actor uuid, p_action text, p_hash text,
  p_response jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  INSERT INTO sobatnira.platform_requests(idempotency_key, actor_user_id, action, request_hash, response)
  VALUES (p_key, p_actor, p_action, p_hash, p_response);
  RETURN p_response;
END
$$;

-- Same answer as replay but lock-free, for routes that must know before calling an external service (invitations).
CREATE FUNCTION sobatnira.platform_request_lookup(p_key uuid, p_actor uuid, p_action text, p_hash text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT CASE WHEN (r.actor_user_id, r.action, r.request_hash) = (p_actor, p_action, p_hash)
    THEN r.response ELSE jsonb_build_object('error', 'KEY_REUSED') END
  FROM sobatnira.platform_requests r WHERE r.idempotency_key=p_key;
$$;

CREATE FUNCTION sobatnira.platform_find_auth_user(p_email text)
RETURNS TABLE(id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT u.id FROM auth.users u WHERE lower(u.email)=lower(btrim(p_email)) LIMIT 2;
$$;

CREATE FUNCTION sobatnira.platform_create_tenant(p_actor uuid, p_key uuid, p_hash text, p_name text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_done jsonb := sobatnira.platform_request_replay(p_key, p_actor, 'platform_create_tenant', p_hash);
  v_id uuid;
BEGIN
  IF v_done IS NOT NULL THEN RETURN v_done; END IF;
  INSERT INTO sobatnira.tenants(name) VALUES (btrim(p_name)) RETURNING id INTO v_id;
  PERFORM sobatnira.record_platform_audit(p_actor, 'TENANT_CREATED', v_id, NULL, p_reason,
    jsonb_build_object('name', btrim(p_name)));
  RETURN sobatnira.platform_request_remember(p_key, p_actor, 'platform_create_tenant', p_hash,
    jsonb_build_object('ok', true, 'tenantId', v_id));
END
$$;

CREATE FUNCTION sobatnira.platform_create_factory(p_actor uuid, p_key uuid, p_hash text, p_tenant uuid, p_name text,
  p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_done jsonb := sobatnira.platform_request_replay(p_key, p_actor, 'platform_create_factory', p_hash);
  v_id uuid;
BEGIN
  IF v_done IS NOT NULL THEN RETURN v_done; END IF;
  PERFORM 1 FROM sobatnira.tenants WHERE id=p_tenant FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'TENANT_NOT_FOUND'); END IF;
  INSERT INTO sobatnira.factories(tenant_id, name) VALUES (p_tenant, btrim(p_name)) RETURNING id INTO v_id;
  PERFORM sobatnira.record_platform_audit(p_actor, 'FACTORY_CREATED', p_tenant, v_id, p_reason,
    jsonb_build_object('name', btrim(p_name)));
  RETURN sobatnira.platform_request_remember(p_key, p_actor, 'platform_create_factory', p_hash,
    jsonb_build_object('ok', true, 'factoryId', v_id));
END
$$;

CREATE FUNCTION sobatnira.platform_set_tenant_active(p_actor uuid, p_key uuid, p_hash text, p_tenant uuid,
  p_active boolean, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_done jsonb := sobatnira.platform_request_replay(p_key, p_actor, 'platform_set_tenant_active', p_hash);
  v_was boolean;
  v_changed boolean;
BEGIN
  IF v_done IS NOT NULL THEN RETURN v_done; END IF;
  SELECT is_active INTO v_was FROM sobatnira.tenants WHERE id=p_tenant FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'TENANT_NOT_FOUND'); END IF;
  v_changed := v_was IS DISTINCT FROM p_active;
  IF v_changed THEN
    UPDATE sobatnira.tenants SET is_active=p_active WHERE id=p_tenant;
    PERFORM sobatnira.record_platform_audit(p_actor, CASE WHEN p_active THEN 'TENANT_ACTIVATED' ELSE 'TENANT_SUSPENDED' END,
      p_tenant, NULL, p_reason, '{}'::jsonb);
  END IF;
  RETURN sobatnira.platform_request_remember(p_key, p_actor, 'platform_set_tenant_active', p_hash,
    jsonb_build_object('ok', true, 'isActive', p_active, 'changed', v_changed));
END
$$;

CREATE FUNCTION sobatnira.platform_set_factory_active(p_actor uuid, p_key uuid, p_hash text, p_factory uuid,
  p_active boolean, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_done jsonb := sobatnira.platform_request_replay(p_key, p_actor, 'platform_set_factory_active', p_hash);
  v_tenant uuid;
  v_was boolean;
  v_changed boolean;
BEGIN
  IF v_done IS NOT NULL THEN RETURN v_done; END IF;
  SELECT tenant_id, is_active INTO v_tenant, v_was FROM sobatnira.factories WHERE id=p_factory FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'FACTORY_NOT_FOUND'); END IF;
  v_changed := v_was IS DISTINCT FROM p_active;
  IF v_changed THEN
    UPDATE sobatnira.factories SET is_active=p_active WHERE id=p_factory;
    PERFORM sobatnira.record_platform_audit(p_actor, CASE WHEN p_active THEN 'FACTORY_ACTIVATED' ELSE 'FACTORY_SUSPENDED' END,
      v_tenant, p_factory, p_reason, '{}'::jsonb);
  END IF;
  RETURN sobatnira.platform_request_remember(p_key, p_actor, 'platform_set_factory_active', p_hash,
    jsonb_build_object('ok', true, 'isActive', p_active, 'changed', v_changed));
END
$$;

-- review_memberships (OCR runner, public schema) mirrors the factory role in upper case. Locked before
-- factory_memberships, as access.repository.ts does.
CREATE FUNCTION sobatnira.platform_add_member(p_actor uuid, p_key uuid, p_hash text, p_factory uuid, p_user uuid,
  p_role text, p_invited boolean, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_done jsonb := sobatnira.platform_request_replay(p_key, p_actor, 'platform_add_member', p_hash);
  v_tenant uuid;
  v_role text;
  v_active boolean;
  v_changed boolean := false;
  v_rows int;
BEGIN
  IF v_done IS NOT NULL THEN RETURN v_done; END IF;
  -- Different keys for the same (factory, user) must serialize: the row locks below lock nothing for a new member.
  PERFORM pg_advisory_xact_lock(hashtextextended('sobatnira:member:' || p_factory::text || ':' || p_user::text, 0));
  SELECT tenant_id INTO v_tenant FROM sobatnira.factories WHERE id=p_factory;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'FACTORY_NOT_FOUND'); END IF;
  IF EXISTS (SELECT 1 FROM sobatnira.platform_admins WHERE user_id=p_user) THEN
    RETURN jsonb_build_object('error', 'PLATFORM_ADMIN');
  END IF;
  IF to_regclass('public.review_memberships') IS NOT NULL THEN
    EXECUTE 'SELECT 1 FROM public.review_memberships WHERE factory_id=$1 AND user_id=$2 FOR UPDATE' USING p_factory, p_user;
  END IF;
  SELECT role, is_active INTO v_role, v_active FROM sobatnira.factory_memberships
    WHERE factory_id=p_factory AND user_id=p_user FOR UPDATE;
  IF FOUND THEN
    IF v_role <> p_role THEN RETURN jsonb_build_object('error', 'ROLE_CONFLICT'); END IF;
    IF NOT v_active THEN RETURN jsonb_build_object('error', 'MEMBER_INACTIVE'); END IF;
    -- Re-invite repairs a missing or inactive review membership (flagged "Akses review tidak sinkron").
    IF to_regclass('public.review_memberships') IS NOT NULL THEN
      EXECUTE 'INSERT INTO public.review_memberships(factory_id, user_id, role, active) VALUES ($1, $2, $3, true)
        ON CONFLICT (user_id, factory_id) DO UPDATE SET role=EXCLUDED.role, active=true
        WHERE public.review_memberships.role IS DISTINCT FROM EXCLUDED.role OR NOT public.review_memberships.active'
        USING p_factory, p_user, upper(p_role);
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows > 0 THEN
        v_changed := true;
        PERFORM sobatnira.record_platform_audit(p_actor, 'MEMBER_ADDED', v_tenant, p_factory, p_reason,
          jsonb_build_object('userId', p_user, 'role', p_role, 'invited', p_invited, 'repaired', true));
      END IF;
    END IF;
  ELSE
    v_changed := true;
    INSERT INTO sobatnira.tenant_memberships(tenant_id, user_id) VALUES (v_tenant, p_user)
      ON CONFLICT (tenant_id, user_id) DO UPDATE SET is_active=true;
    INSERT INTO sobatnira.factory_memberships(tenant_id, factory_id, user_id, role)
      VALUES (v_tenant, p_factory, p_user, p_role);
    IF to_regclass('public.review_memberships') IS NOT NULL THEN
      EXECUTE 'INSERT INTO public.review_memberships(factory_id, user_id, role, active) VALUES ($1, $2, $3, true)
        ON CONFLICT (user_id, factory_id) DO UPDATE SET role=EXCLUDED.role, active=true'
        USING p_factory, p_user, upper(p_role);
    END IF;
    PERFORM sobatnira.record_platform_audit(p_actor, 'MEMBER_ADDED', v_tenant, p_factory, p_reason,
      jsonb_build_object('userId', p_user, 'role', p_role, 'invited', p_invited));
  END IF;
  RETURN sobatnira.platform_request_remember(p_key, p_actor, 'platform_add_member', p_hash,
    jsonb_build_object('ok', true, 'userId', p_user, 'role', p_role, 'isActive', true, 'changed', v_changed));
END
$$;

CREATE FUNCTION sobatnira.platform_set_member_active(p_actor uuid, p_key uuid, p_hash text, p_factory uuid,
  p_user uuid, p_active boolean, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_done jsonb := sobatnira.platform_request_replay(p_key, p_actor, 'platform_set_member_active', p_hash);
  v_tenant uuid;
  v_role text;
  v_was boolean;
  v_changed boolean;
BEGIN
  IF v_done IS NOT NULL THEN RETURN v_done; END IF;
  IF to_regclass('public.review_memberships') IS NOT NULL THEN
    EXECUTE 'SELECT 1 FROM public.review_memberships WHERE factory_id=$1 AND user_id=$2 FOR UPDATE' USING p_factory, p_user;
  END IF;
  SELECT tenant_id, role, is_active INTO v_tenant, v_role, v_was FROM sobatnira.factory_memberships
    WHERE factory_id=p_factory AND user_id=p_user FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'MEMBER_NOT_FOUND'); END IF;
  v_changed := v_was IS DISTINCT FROM p_active;
  IF v_changed THEN
    UPDATE sobatnira.factory_memberships SET is_active=p_active WHERE factory_id=p_factory AND user_id=p_user;
    IF p_active THEN
      UPDATE sobatnira.tenant_memberships SET is_active=true WHERE tenant_id=v_tenant AND user_id=p_user;
    END IF;
    IF to_regclass('public.review_memberships') IS NOT NULL THEN
      EXECUTE 'INSERT INTO public.review_memberships(factory_id, user_id, role, active) VALUES ($1, $2, $3, $4)
        ON CONFLICT (user_id, factory_id) DO UPDATE SET role=EXCLUDED.role, active=EXCLUDED.active'
        USING p_factory, p_user, upper(v_role), p_active;
    END IF;
    PERFORM sobatnira.record_platform_audit(p_actor, CASE WHEN p_active THEN 'MEMBER_ACTIVATED' ELSE 'MEMBER_DEACTIVATED' END,
      v_tenant, p_factory, p_reason, jsonb_build_object('userId', p_user, 'role', v_role));
  END IF;
  IF NOT p_active THEN
    -- Same effects as revoke_factory_employee_channels (046), for either role and without an owner actor.
    UPDATE sobatnira.owner_agent_sessions SET revoked_at=clock_timestamp()
      WHERE (tenant_id, factory_id, user_id)=(v_tenant, p_factory, p_user) AND revoked_at IS NULL;
    UPDATE sobatnira.whatsapp_links SET revoked_at=clock_timestamp()
      WHERE (tenant_id, factory_id, user_id)=(v_tenant, p_factory, p_user) AND revoked_at IS NULL;
    IF to_regclass('public.review_push_installations') IS NOT NULL THEN
      EXECUTE 'DELETE FROM public.review_push_installations WHERE factory_id=$1 AND user_id=$2' USING p_factory, p_user;
    END IF;
  END IF;
  RETURN sobatnira.platform_request_remember(p_key, p_actor, 'platform_set_member_active', p_hash,
    jsonb_build_object('ok', true, 'userId', p_user, 'role', v_role, 'isActive', p_active, 'changed', v_changed));
END
$$;

REVOKE ALL ON FUNCTION sobatnira.platform_request_replay(uuid,uuid,text,text),
  sobatnira.platform_request_remember(uuid,uuid,text,text,jsonb),
  sobatnira.platform_request_lookup(uuid,uuid,text,text), sobatnira.platform_find_auth_user(text),
  sobatnira.platform_create_tenant(uuid,uuid,text,text,text),
  sobatnira.platform_create_factory(uuid,uuid,text,uuid,text,text),
  sobatnira.platform_set_tenant_active(uuid,uuid,text,uuid,boolean,text),
  sobatnira.platform_set_factory_active(uuid,uuid,text,uuid,boolean,text),
  sobatnira.platform_add_member(uuid,uuid,text,uuid,uuid,text,boolean,text),
  sobatnira.platform_set_member_active(uuid,uuid,text,uuid,uuid,boolean,text)
  FROM PUBLIC,anon,authenticated;
DO $grants$
BEGIN
  IF to_regrole('sobatnira_app') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION sobatnira.platform_request_lookup(uuid,uuid,text,text),
      sobatnira.platform_find_auth_user(text),
      sobatnira.platform_create_tenant(uuid,uuid,text,text,text),
      sobatnira.platform_create_factory(uuid,uuid,text,uuid,text,text),
      sobatnira.platform_set_tenant_active(uuid,uuid,text,uuid,boolean,text),
      sobatnira.platform_set_factory_active(uuid,uuid,text,uuid,boolean,text),
      sobatnira.platform_add_member(uuid,uuid,text,uuid,uuid,text,boolean,text),
      sobatnira.platform_set_member_active(uuid,uuid,text,uuid,uuid,boolean,text)
      TO sobatnira_app;
  END IF;
END
$grants$;
