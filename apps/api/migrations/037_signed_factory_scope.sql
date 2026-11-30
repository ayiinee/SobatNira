CREATE TABLE sobatnira.factory_isolation_key (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  signing_key bytea NOT NULL CHECK (octet_length(signing_key)=32)
);
ALTER TABLE sobatnira.factory_isolation_key ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sobatnira.factory_isolation_key FROM PUBLIC,anon,authenticated;

CREATE FUNCTION sobatnira.factory_isolation_active() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM sobatnira.factory_isolation_key WHERE singleton);
$$;

-- session_user survives SECURITY DEFINER. SET LOCAL is only a transport for the signed fields.
CREATE FUNCTION sobatnira.request_assertion() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  payload text := current_setting('sobatnira.request_payload',true);
  signature text := current_setting('sobatnira.request_signature',true);
  secret bytea; proof jsonb; kind text;
BEGIN
  IF payload IS NULL OR octet_length(payload)>2048 OR signature IS NULL OR signature !~ '^[a-f0-9]{64}$'
     OR pg_current_xact_id_if_assigned() IS NULL THEN RETURN NULL; END IF;
  SELECT signing_key INTO secret FROM sobatnira.factory_isolation_key WHERE singleton;
  IF secret IS NULL OR
    public.hmac(decode(signature,'hex'),secret,'sha256') <>
    public.hmac(public.hmac(convert_to(payload,'UTF8'),secret,'sha256'),secret,'sha256')
  THEN RETURN NULL; END IF;
  proof:=payload::jsonb;
  IF proof->>'v' IS DISTINCT FROM '1' OR proof->>'login' IS DISTINCT FROM session_user::text OR
     proof->>'pid' IS DISTINCT FROM pg_backend_pid()::text OR
     proof->>'transaction' IS DISTINCT FROM pg_current_xact_id_if_assigned()::text THEN RETURN NULL; END IF;
  kind:=proof->>'kind';
  IF (kind='probe' AND (pg_has_role(session_user,to_regrole('sobatnira_app'),'USAGE')
      OR pg_has_role(session_user,to_regrole('sobatnira_ocr'),'USAGE')
      OR pg_has_role(session_user,to_regrole('sobatnira_reporting'),'USAGE')))
     OR (kind='user' AND (pg_has_role(session_user,to_regrole('sobatnira_app'),'USAGE')
      OR pg_has_role(session_user,to_regrole('sobatnira_reporting'),'USAGE')))
     OR (kind='ocr_worker' AND pg_has_role(session_user,to_regrole('sobatnira_ocr'),'USAGE'))
     OR (kind IN ('adapter','media','export','push','collector','reconcile') AND pg_has_role(session_user,to_regrole('sobatnira_app'),'USAGE'))
  THEN RETURN proof; END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION sobatnira.assert_bound_request() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF sobatnira.request_assertion() IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Invalid database request identity';
  END IF;
END $$;

CREATE FUNCTION sobatnira.scope_factory(p_factory uuid,p_services text[]) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE proof jsonb:=sobatnira.request_assertion();
BEGIN
  IF proof IS NULL OR p_factory IS NULL THEN RETURN false; END IF;
  IF proof->>'kind'<>'user' THEN RETURN proof->>'kind'=ANY(p_services); END IF;
  IF proof ? 'factory' AND (proof->>'factory')::uuid IS DISTINCT FROM p_factory THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1 FROM sobatnira.factory_memberships fm
    JOIN sobatnira.tenant_memberships tm ON (tm.user_id,tm.tenant_id)=(fm.user_id,fm.tenant_id)
    JOIN sobatnira.factories f ON (f.id,f.tenant_id)=(fm.factory_id,fm.tenant_id)
    JOIN sobatnira.tenants t ON t.id=f.tenant_id
    WHERE fm.factory_id=p_factory AND fm.user_id=(proof->>'actor')::uuid
      AND fm.is_active AND tm.is_active AND f.is_active AND t.is_active);
END $$;

CREATE FUNCTION sobatnira.scope_factory_pair(p_factory uuid,p_tenant uuid,p_services text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT sobatnira.scope_factory(p_factory,p_services) AND EXISTS (
    SELECT 1 FROM sobatnira.factories f WHERE (f.id,f.tenant_id)=(p_factory,p_tenant));
$$;

CREATE FUNCTION sobatnira.scope_tenant(p_tenant uuid,p_services text[]) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE proof jsonb:=sobatnira.request_assertion();
BEGIN
  IF proof IS NULL OR p_tenant IS NULL THEN RETURN false; END IF;
  IF proof->>'kind'<>'user' THEN RETURN proof->>'kind'=ANY(p_services); END IF;
  RETURN EXISTS (SELECT 1 FROM sobatnira.factories f
    WHERE f.tenant_id=p_tenant AND sobatnira.scope_factory(f.id,ARRAY[]::text[]));
END $$;

-- Only the boolean scope predicates are executable by service identities.
CREATE FUNCTION sobatnira.reference_factory(p_kind text,p_id uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE f uuid;
BEGIN
  CASE p_kind
  WHEN 'batch' THEN SELECT factory_id INTO f FROM sobatnira.production_batches WHERE id=p_id;
  WHEN 'report' THEN SELECT factory_id INTO f FROM sobatnira.report_exports WHERE id=p_id;
  WHEN 'operator' THEN SELECT factory_id INTO f FROM public.operator_contacts WHERE id=p_id;
  WHEN 'inbound' THEN
    SELECT o.factory_id INTO f FROM public.whatsapp_inbound_messages m JOIN public.operator_contacts o ON o.id=m.operator_id WHERE m.id=p_id;
  WHEN 'document' THEN SELECT factory_id INTO f FROM public.source_documents WHERE id=p_id;
  WHEN 'revision' THEN
    SELECT d.factory_id INTO f FROM public.document_revisions r JOIN public.source_documents d ON d.id=r.document_id WHERE r.id=p_id;
  WHEN 'job' THEN
    SELECT d.factory_id INTO f FROM public.document_jobs j JOIN public.document_revisions r ON r.id=j.revision_id
    JOIN public.source_documents d ON d.id=r.document_id WHERE j.id=p_id;
  WHEN 'review' THEN
    SELECT d.factory_id INTO f FROM public.admin_review_tasks a JOIN public.source_documents d ON d.id=a.document_id WHERE a.id=p_id;
  WHEN 'media' THEN SELECT factory_id INTO f FROM public.media_assets WHERE id=p_id;
  ELSE RETURN NULL;
  END CASE;
  RETURN f;
END $$;

CREATE FUNCTION sobatnira.scope_reference(p_kind text,p_id uuid,p_services text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT sobatnira.scope_factory(sobatnira.reference_factory(p_kind,p_id),p_services);
$$;

CREATE FUNCTION sobatnira.scope_submission(p_document uuid,p_inbound uuid,p_media uuid,p_services text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT sobatnira.scope_factory(f,p_services) AND f=sobatnira.reference_factory('inbound',p_inbound)
    AND f=sobatnira.reference_factory('media',p_media)
  FROM (SELECT sobatnira.reference_factory('document',p_document) AS f) source;
$$;

CREATE FUNCTION sobatnira.scope_actor(p_actor uuid,p_factory uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE proof jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM sobatnira.factory_isolation_key WHERE singleton) THEN RETURN true; END IF;
  proof:=sobatnira.request_assertion();
  RETURN COALESCE(proof->>'kind'='user' AND (proof->>'actor')::uuid=p_actor
    AND sobatnira.scope_factory(p_factory,ARRAY[]::text[]),false);
END $$;

CREATE OR REPLACE FUNCTION sobatnira.require_batch_actor(p_tenant uuid,p_factory uuid,p_actor uuid,p_admin_only boolean)
RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NOT sobatnira.scope_actor(p_actor,p_factory) THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Invalid batch request identity';
  END IF;
  PERFORM 1 FROM sobatnira.factory_memberships fm
  JOIN sobatnira.tenant_memberships tm ON (tm.tenant_id,tm.user_id)=(fm.tenant_id,fm.user_id)
  JOIN sobatnira.factories f ON (f.tenant_id,f.id)=(fm.tenant_id,fm.factory_id)
  JOIN sobatnira.tenants t ON t.id=f.tenant_id
  WHERE (fm.tenant_id,fm.factory_id,fm.user_id)=(p_tenant,p_factory,p_actor)
    AND (fm.role='admin' OR (NOT p_admin_only AND fm.role='owner'))
    AND fm.is_active AND tm.is_active AND f.is_active AND t.is_active
  FOR SHARE OF fm,tm,f,t;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Missing active batch authority'; END IF;
END $$;

ALTER FUNCTION sobatnira.collect_ai_execution_events(integer) RENAME TO collect_before_factory_scope;
CREATE FUNCTION sobatnira.collect_ai_execution_events(p_limit integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM sobatnira.factory_isolation_key WHERE singleton)
    AND (sobatnira.request_assertion()->>'kind') IS DISTINCT FROM 'collector'
  THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Collector identity required'; END IF;
  RETURN sobatnira.collect_before_factory_scope(p_limit);
END $$;

ALTER FUNCTION sobatnira.lookup_admin_invitee(uuid,uuid,uuid,text) RENAME TO lookup_before_factory_scope;
CREATE FUNCTION sobatnira.lookup_admin_invitee(p_tenant uuid,p_factory uuid,p_owner uuid,p_email text)
RETURNS TABLE(id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT found.id FROM sobatnira.lookup_before_factory_scope(p_tenant,p_factory,p_owner,p_email) found
  WHERE sobatnira.scope_actor(p_owner,p_factory);
$$;

CREATE FUNCTION sobatnira.list_scoped_factory_members(p_user uuid,p_tenant uuid,p_factory uuid)
RETURNS TABLE("userId" uuid,email text,role text,"isActive" boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT fm.user_id,u.email::text,fm.role,(fm.is_active AND tm.is_active)
  FROM sobatnira.factory_memberships fm
  JOIN sobatnira.tenant_memberships tm ON (tm.tenant_id,tm.user_id)=(fm.tenant_id,fm.user_id)
  LEFT JOIN auth.users u ON u.id=fm.user_id
  WHERE (fm.tenant_id,fm.factory_id)=(p_tenant,p_factory)
    AND sobatnira.scope_actor(p_user,p_factory)
    AND EXISTS (SELECT 1 FROM sobatnira.factory_memberships me
      JOIN sobatnira.tenant_memberships mt ON (mt.tenant_id,mt.user_id)=(me.tenant_id,me.user_id)
      JOIN sobatnira.factories f ON (f.tenant_id,f.id)=(me.tenant_id,me.factory_id)
      JOIN sobatnira.tenants t ON t.id=f.tenant_id
      WHERE (me.user_id,me.tenant_id,me.factory_id)=(p_user,p_tenant,p_factory)
        AND me.role='owner' AND me.is_active AND mt.is_active AND f.is_active AND t.is_active)
  ORDER BY fm.user_id;
$$;

REVOKE ALL ON FUNCTION sobatnira.request_assertion(),sobatnira.assert_bound_request(),
  sobatnira.scope_actor(uuid,uuid),sobatnira.scope_factory(uuid,text[]),sobatnira.scope_tenant(uuid,text[]),
  sobatnira.factory_isolation_active(),sobatnira.scope_factory_pair(uuid,uuid,text[]),
  sobatnira.reference_factory(text,uuid),sobatnira.scope_reference(text,uuid,text[]),
  sobatnira.scope_submission(uuid,uuid,uuid,text[]),sobatnira.collect_ai_execution_events(integer),
  sobatnira.collect_before_factory_scope(integer),sobatnira.lookup_admin_invitee(uuid,uuid,uuid,text),
  sobatnira.lookup_before_factory_scope(uuid,uuid,uuid,text),sobatnira.list_scoped_factory_members(uuid,uuid,uuid)
FROM PUBLIC,anon,authenticated;
DO $grants$
BEGIN
  IF to_regrole('sobatnira_app') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION sobatnira.collect_before_factory_scope(integer),
      sobatnira.lookup_before_factory_scope(uuid,uuid,uuid,text) FROM sobatnira_app;
    GRANT EXECUTE ON FUNCTION sobatnira.collect_ai_execution_events(integer),
      sobatnira.lookup_admin_invitee(uuid,uuid,uuid,text),sobatnira.list_scoped_factory_members(uuid,uuid,uuid),
      sobatnira.factory_isolation_active()
      TO sobatnira_app;
  END IF;
END
$grants$;
