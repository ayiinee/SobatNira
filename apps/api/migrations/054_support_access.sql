-- Phase 4 support access: a factory owner grants the SobatNira team read-only access for 24 hours or 7 days, on their
-- own or in answer to a superadmin request (open for 72 hours). support_open checks the grant and records support.view
-- in one call; NestJS then reads as the granting owner. Same rules as 047-053: definer functions only, schema-qualified
-- names, errors returned as {"error": CODE}.
CREATE TABLE sobatnira.support_access_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES sobatnira.tenants(id),
  factory_id uuid NOT NULL REFERENCES sobatnira.factories(id),
  requested_by uuid NOT NULL REFERENCES sobatnira.platform_admins(user_id),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '72 hours',
  decided_at timestamptz,
  decided_by uuid REFERENCES auth.users(id),
  CHECK ((status = 'PENDING') = (decided_at IS NULL))
);
CREATE INDEX support_access_requests_factory_idx ON sobatnira.support_access_requests(factory_id, created_at DESC);

CREATE TABLE sobatnira.support_access_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES sobatnira.tenants(id),
  factory_id uuid NOT NULL REFERENCES sobatnira.factories(id),
  granted_by uuid NOT NULL REFERENCES auth.users(id),
  request_id uuid REFERENCES sobatnira.support_access_requests(id),
  duration text NOT NULL CHECK (duration IN ('24h', '7d')),
  starts_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revoked_by uuid REFERENCES auth.users(id),
  CHECK (expires_at > starts_at),
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);
CREATE INDEX support_access_grants_factory_idx ON sobatnira.support_access_grants(factory_id, expires_at DESC);

ALTER TABLE sobatnira.support_access_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE sobatnira.support_access_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sobatnira.support_access_requests FROM PUBLIC, anon, authenticated;
REVOKE ALL ON sobatnira.support_access_grants FROM PUBLIC, anon, authenticated;

-- Internal, no grant. Active owner of the factory; keep in step with ACTIVE_ACCESS_SQL in auth/access.sql.ts.
CREATE FUNCTION sobatnira.support_owner_ok(p_owner uuid, p_tenant uuid, p_factory uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM sobatnira.factory_memberships fm
    JOIN sobatnira.tenant_memberships tm ON tm.tenant_id = fm.tenant_id AND tm.user_id = fm.user_id
    JOIN sobatnira.factories f ON f.tenant_id = fm.tenant_id AND f.id = fm.factory_id
    JOIN sobatnira.tenants t ON t.id = fm.tenant_id
    WHERE fm.user_id = p_owner AND fm.tenant_id = p_tenant AND fm.factory_id = p_factory AND fm.role = 'owner'
      AND fm.is_active AND tm.is_active AND f.is_active AND t.is_active);
$$;

CREATE FUNCTION sobatnira.support_email(p_user uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT email FROM auth.users WHERE id = p_user;
$$;

CREATE FUNCTION sobatnira.support_owner_grant(p_owner uuid, p_tenant uuid, p_factory uuid, p_duration text, p_request uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_req sobatnira.support_access_requests;
  v_id uuid;
  v_expires timestamptz;
BEGIN
  IF p_duration NOT IN ('24h', '7d') THEN RAISE EXCEPTION 'invalid duration' USING ERRCODE = '22023'; END IF;
  -- Serialises grants per factory so at most one stays active.
  PERFORM 1 FROM sobatnira.factories WHERE id = p_factory AND tenant_id = p_tenant FOR UPDATE;
  IF NOT sobatnira.support_owner_ok(p_owner, p_tenant, p_factory) THEN RETURN jsonb_build_object('error', 'NOT_OWNER'); END IF;
  IF p_request IS NOT NULL THEN
    SELECT * INTO v_req FROM sobatnira.support_access_requests WHERE id = p_request AND factory_id = p_factory FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('error', 'REQUEST_NOT_FOUND'); END IF;
    IF v_req.status <> 'PENDING' OR v_req.expires_at <= now() THEN RETURN jsonb_build_object('error', 'REQUEST_CLOSED'); END IF;
    UPDATE sobatnira.support_access_requests SET status = 'APPROVED', decided_at = now(), decided_by = p_owner WHERE id = p_request;
  END IF;
  UPDATE sobatnira.support_access_grants SET revoked_at = now(), revoked_by = p_owner
  WHERE factory_id = p_factory AND revoked_at IS NULL AND expires_at > now();
  v_expires := now() + CASE p_duration WHEN '24h' THEN interval '24 hours' ELSE interval '7 days' END;
  INSERT INTO sobatnira.support_access_grants(tenant_id, factory_id, granted_by, request_id, duration, expires_at)
  VALUES (p_tenant, p_factory, p_owner, p_request, p_duration, v_expires) RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'grantId', v_id, 'expiresAt', v_expires);
END
$$;

CREATE FUNCTION sobatnira.support_owner_revoke(p_owner uuid, p_tenant uuid, p_factory uuid, p_grant uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_open boolean;
BEGIN
  IF NOT sobatnira.support_owner_ok(p_owner, p_tenant, p_factory) THEN RETURN jsonb_build_object('error', 'NOT_OWNER'); END IF;
  SELECT revoked_at IS NULL AND expires_at > now() INTO v_open
  FROM sobatnira.support_access_grants WHERE id = p_grant AND factory_id = p_factory FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'GRANT_NOT_FOUND'); END IF;
  IF v_open THEN
    UPDATE sobatnira.support_access_grants SET revoked_at = now(), revoked_by = p_owner WHERE id = p_grant;
  END IF;
  RETURN jsonb_build_object('ok', true, 'changed', v_open);
END
$$;

CREATE FUNCTION sobatnira.support_owner_reject(p_owner uuid, p_tenant uuid, p_factory uuid, p_request uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_req sobatnira.support_access_requests;
BEGIN
  IF NOT sobatnira.support_owner_ok(p_owner, p_tenant, p_factory) THEN RETURN jsonb_build_object('error', 'NOT_OWNER'); END IF;
  SELECT * INTO v_req FROM sobatnira.support_access_requests WHERE id = p_request AND factory_id = p_factory FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'REQUEST_NOT_FOUND'); END IF;
  IF v_req.status <> 'PENDING' OR v_req.expires_at <= now() THEN RETURN jsonb_build_object('error', 'REQUEST_CLOSED'); END IF;
  UPDATE sobatnira.support_access_requests SET status = 'REJECTED', decided_at = now(), decided_by = p_owner WHERE id = p_request;
  RETURN jsonb_build_object('ok', true);
END
$$;

CREATE FUNCTION sobatnira.support_owner_state(p_owner uuid, p_tenant uuid, p_factory uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NOT sobatnira.support_owner_ok(p_owner, p_tenant, p_factory) THEN RETURN jsonb_build_object('error', 'NOT_OWNER'); END IF;
  RETURN jsonb_build_object(
    'active', (SELECT jsonb_build_object('id', g.id, 'grantedAt', g.starts_at, 'expiresAt', g.expires_at, 'duration', g.duration)
      FROM sobatnira.support_access_grants g
      WHERE g.factory_id = p_factory AND g.revoked_at IS NULL AND g.expires_at > now()
      ORDER BY g.starts_at DESC LIMIT 1),
    'requests', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'requestedBy', sobatnira.support_email(r.requested_by),
        'reason', r.reason, 'createdAt', r.created_at, 'expiresAt', r.expires_at) ORDER BY r.created_at DESC)
      FROM sobatnira.support_access_requests r
      WHERE r.factory_id = p_factory AND r.status = 'PENDING' AND r.expires_at > now()), '[]'::jsonb));
END
$$;

CREATE FUNCTION sobatnira.support_owner_history(p_owner uuid, p_tenant uuid, p_factory uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NOT sobatnira.support_owner_ok(p_owner, p_tenant, p_factory) THEN RETURN jsonb_build_object('error', 'NOT_OWNER'); END IF;
  RETURN jsonb_build_object('items', COALESCE((SELECT jsonb_agg(jsonb_build_object('at', h.at, 'kind', h.kind,
      'actor', sobatnira.support_email(h.actor), 'detail', h.detail) ORDER BY h.at DESC) FROM (
    SELECT * FROM (
      SELECT e.created_at AS at, 'VIEWED' AS kind, e.actor_user_id AS actor, e.metadata->>'source' AS detail
      FROM sobatnira.platform_audit_events e WHERE e.target_factory_id = p_factory AND e.action = 'support.view'
      UNION ALL
      SELECT r.created_at, 'REQUESTED', r.requested_by, r.reason FROM sobatnira.support_access_requests r WHERE r.factory_id = p_factory
      UNION ALL
      SELECT r.decided_at, r.status, r.decided_by, NULL FROM sobatnira.support_access_requests r
      WHERE r.factory_id = p_factory AND r.decided_at IS NOT NULL
      UNION ALL
      SELECT g.starts_at, 'GRANTED', g.granted_by, g.duration FROM sobatnira.support_access_grants g WHERE g.factory_id = p_factory
      UNION ALL
      SELECT g.revoked_at, 'REVOKED', g.revoked_by, NULL FROM sobatnira.support_access_grants g
      WHERE g.factory_id = p_factory AND g.revoked_at IS NOT NULL
    ) all_events ORDER BY at DESC LIMIT 100) h), '[]'::jsonb));
END
$$;

CREATE FUNCTION sobatnira.platform_support_request(p_actor uuid, p_key uuid, p_hash text, p_factory uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_done jsonb := sobatnira.platform_request_replay(p_key, p_actor, 'platform_support_request', p_hash);
  v_tenant uuid;
  v_id uuid;
BEGIN
  IF v_done IS NOT NULL THEN RETURN v_done; END IF;
  SELECT tenant_id INTO v_tenant FROM sobatnira.factories WHERE id = p_factory FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'FACTORY_NOT_FOUND'); END IF;
  IF EXISTS (SELECT 1 FROM sobatnira.support_access_requests
             WHERE factory_id = p_factory AND status = 'PENDING' AND expires_at > now()) THEN
    RETURN jsonb_build_object('error', 'REQUEST_PENDING');
  END IF;
  INSERT INTO sobatnira.support_access_requests(tenant_id, factory_id, requested_by, reason)
  VALUES (v_tenant, p_factory, p_actor, btrim(p_reason)) RETURNING id INTO v_id;
  PERFORM sobatnira.record_platform_audit(p_actor, 'SUPPORT_REQUESTED', v_tenant, p_factory, btrim(p_reason),
    jsonb_build_object('requestId', v_id));
  RETURN sobatnira.platform_request_remember(p_key, p_actor, 'platform_support_request', p_hash,
    jsonb_build_object('ok', true, 'requestId', v_id));
END
$$;

CREATE FUNCTION sobatnira.platform_support_status(p_factory uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object(
    'factoryName', (SELECT f.name FROM sobatnira.factories f WHERE f.id = p_factory),
    'tenantName', (SELECT t.name FROM sobatnira.factories f JOIN sobatnira.tenants t ON t.id = f.tenant_id WHERE f.id = p_factory),
    'active', (SELECT jsonb_build_object('id', g.id, 'grantedBy', sobatnira.support_email(g.granted_by), 'grantedAt', g.starts_at,
        'expiresAt', g.expires_at, 'duration', g.duration)
      FROM sobatnira.support_access_grants g
      WHERE g.factory_id = p_factory AND g.revoked_at IS NULL AND g.expires_at > now()
        AND sobatnira.support_owner_ok(g.granted_by, g.tenant_id, g.factory_id)
      ORDER BY g.starts_at DESC LIMIT 1),
    'requests', COALESCE((SELECT jsonb_agg(x.j ORDER BY x.created_at DESC) FROM (
      SELECT r.created_at, jsonb_build_object('id', r.id, 'requestedBy', sobatnira.support_email(r.requested_by), 'reason', r.reason,
        'status', CASE WHEN r.status = 'PENDING' AND r.expires_at <= now() THEN 'EXPIRED' ELSE r.status END,
        'createdAt', r.created_at, 'expiresAt', r.expires_at, 'decidedAt', r.decided_at) AS j
      FROM sobatnira.support_access_requests r WHERE r.factory_id = p_factory
      ORDER BY r.created_at DESC LIMIT 20) x), '[]'::jsonb));
$$;

-- Returns NULL (and records nothing) unless an unexpired, unrevoked grant exists whose owner can still read the factory.
CREATE FUNCTION sobatnira.support_open(p_actor uuid, p_factory uuid, p_source text, p_ref text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_grant sobatnira.support_access_grants;
BEGIN
  SELECT * INTO v_grant FROM sobatnira.support_access_grants g
  WHERE g.factory_id = p_factory AND g.revoked_at IS NULL AND g.starts_at <= now() AND g.expires_at > now()
  ORDER BY g.starts_at DESC LIMIT 1;
  IF NOT FOUND OR NOT sobatnira.support_owner_ok(v_grant.granted_by, v_grant.tenant_id, p_factory) THEN RETURN NULL; END IF;
  PERFORM sobatnira.record_platform_audit(p_actor, 'support.view', v_grant.tenant_id, p_factory, NULL,
    jsonb_build_object('source', p_source, 'ref', p_ref, 'grantId', v_grant.id));
  RETURN jsonb_build_object('tenantId', v_grant.tenant_id, 'factoryId', p_factory, 'ownerId', v_grant.granted_by,
    'grantId', v_grant.id, 'expiresAt', v_grant.expires_at);
END
$$;

REVOKE ALL ON FUNCTION sobatnira.support_owner_ok(uuid,uuid,uuid), sobatnira.support_email(uuid),
  sobatnira.support_owner_grant(uuid,uuid,uuid,text,uuid), sobatnira.support_owner_revoke(uuid,uuid,uuid,uuid),
  sobatnira.support_owner_reject(uuid,uuid,uuid,uuid), sobatnira.support_owner_state(uuid,uuid,uuid),
  sobatnira.support_owner_history(uuid,uuid,uuid), sobatnira.platform_support_request(uuid,uuid,text,uuid,text),
  sobatnira.platform_support_status(uuid), sobatnira.support_open(uuid,uuid,text,text)
  FROM PUBLIC,anon,authenticated;
DO $grants$
BEGIN
  IF to_regrole('sobatnira_app') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION sobatnira.support_owner_grant(uuid,uuid,uuid,text,uuid),
      sobatnira.support_owner_revoke(uuid,uuid,uuid,uuid), sobatnira.support_owner_reject(uuid,uuid,uuid,uuid),
      sobatnira.support_owner_state(uuid,uuid,uuid), sobatnira.support_owner_history(uuid,uuid,uuid),
      sobatnira.platform_support_request(uuid,uuid,text,uuid,text), sobatnira.platform_support_status(uuid),
      sobatnira.support_open(uuid,uuid,text,text)
      TO sobatnira_app;
  END IF;
END
$grants$;
