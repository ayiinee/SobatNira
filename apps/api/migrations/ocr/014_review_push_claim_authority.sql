-- The dispatch worker uses three narrow transitions. Direct runtime UPDATE is retired.
CREATE FUNCTION assert_review_push_worker() RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF to_regprocedure('sobatnira.factory_isolation_active()') IS NOT NULL THEN
    IF sobatnira.factory_isolation_active()
      AND (sobatnira.request_assertion()->>'kind') IS DISTINCT FROM 'push' THEN
      RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Review push worker identity required';
    END IF;
  END IF;
END $$;

CREATE FUNCTION review_push_claim(p_claim uuid)
RETURNS TABLE(installation_id text,user_id uuid,task_id uuid,registration_id uuid,claim_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
BEGIN
  PERFORM assert_review_push_worker();
  IF p_claim IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Missing FCM claim identity';
  END IF;
  WITH expired AS (
    SELECT p.installation_id,p.user_id,p.task_id FROM review_push_deliveries p
    WHERE (p.status='SENDING' AND p.available_at<=clock_timestamp()
      AND (p.dispatch_protocol=1 OR p.dispatch_claim IS NOT NULL))
      OR (p.status='QUEUED' AND p.dispatch_protocol=1 AND p.attempts>0)
    ORDER BY p.available_at,p.task_id,p.user_id,p.installation_id LIMIT 100 FOR UPDATE SKIP LOCKED
  )
  UPDATE review_push_deliveries p SET status='UNKNOWN_DELIVERY',
    dispatch_claim=coalesce(p.dispatch_claim,p.claim_id),claim_id=NULL
  FROM expired e WHERE (p.installation_id,p.user_id,p.task_id)=(e.installation_id,e.user_id,e.task_id);
  RETURN QUERY WITH candidate AS (
    SELECT p.installation_id,p.user_id,p.task_id FROM review_push_deliveries p
    WHERE p.available_at<=clock_timestamp() AND p.dispatch_claim IS NULL
      AND ((p.status='QUEUED' AND (p.dispatch_protocol=2 OR p.attempts=0))
        OR (p.status='SENDING' AND p.dispatch_protocol=2 AND p.claim_id IS DISTINCT FROM p_claim))
    ORDER BY p.available_at,p.task_id,p.user_id,p.installation_id LIMIT 1 FOR UPDATE SKIP LOCKED
  )
  UPDATE review_push_deliveries p SET status='SENDING',available_at=clock_timestamp()+interval '90 seconds',
      claim_id=p_claim,dispatch_protocol=2,dispatch_claim=NULL
    FROM candidate c WHERE (p.installation_id,p.user_id,p.task_id)=(c.installation_id,c.user_id,c.task_id)
  RETURNING p.installation_id,p.user_id,p.task_id,p.registration_id,p.claim_id;
END $$;

CREATE FUNCTION review_push_begin(p_installation text,p_user uuid,p_task uuid,p_registration uuid,p_claim uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
BEGIN
  PERFORM assert_review_push_worker();
  UPDATE review_push_deliveries p SET attempts=p.attempts+1,dispatch_claim=p_claim
  FROM review_push_installations i,admin_review_notifications n,admin_review_tasks t,source_documents d,review_memberships a
  WHERE (p.installation_id,p.user_id,p.task_id,p.registration_id,p.claim_id)=
    (p_installation,p_user,p_task,p_registration,p_claim)
    AND p.attempts<3 AND p.expires_at>clock_timestamp() AND p.status='SENDING'
    AND p.available_at>clock_timestamp() AND p.dispatch_protocol=2 AND p.dispatch_claim IS NULL
    AND (i.installation_id,i.user_id,i.registration_id)=(p.installation_id,p.user_id,p.registration_id)
    AND i.refreshed_at>now()-interval '30 days' AND (n.task_id,n.user_id)=(p.task_id,p.user_id) AND n.read_at IS NULL
    AND t.id=p.task_id AND t.status='PENDING_VALIDATION' AND d.id=t.document_id AND d.current_revision_id=t.revision_id
    AND i.factory_id=d.factory_id AND a.factory_id=d.factory_id AND a.user_id=p.user_id AND a.active AND a.role='ADMIN'
    AND EXISTS (
      SELECT 1 FROM sobatnira.factory_memberships fm
      JOIN sobatnira.tenant_memberships tm ON (tm.tenant_id,tm.user_id)=(fm.tenant_id,fm.user_id)
      JOIN sobatnira.factories f ON (f.id,f.tenant_id)=(fm.factory_id,fm.tenant_id)
      JOIN sobatnira.tenants tenant ON tenant.id=f.tenant_id
      WHERE (fm.user_id,fm.factory_id)=(a.user_id,a.factory_id) AND upper(fm.role)=a.role
        AND fm.is_active AND tm.is_active AND f.is_active AND tenant.is_active
    );
  RETURN FOUND;
END $$;

CREATE FUNCTION review_push_finish(p_installation text,p_user uuid,p_task uuid,p_registration uuid,p_claim uuid,
  p_outcome text,p_receipt text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
BEGIN
  PERFORM assert_review_push_worker();
  IF p_outcome IS NULL OR p_outcome NOT IN ('SENT','RETRY','FAILED','UNREGISTERED','UNKNOWN_DELIVERY','SKIPPED')
    OR (p_outcome='SENT' AND (p_receipt IS NULL OR length(btrim(p_receipt))=0 OR length(p_receipt)>255))
    OR (p_outcome<>'SENT' AND p_receipt IS NOT NULL) THEN RETURN false; END IF;

  UPDATE review_push_deliveries p SET
    status=CASE p_outcome WHEN 'RETRY' THEN CASE WHEN p.attempts<3 THEN 'QUEUED' ELSE 'FAILED' END
      WHEN 'UNREGISTERED' THEN 'FAILED' ELSE p_outcome END,
    claim_id=NULL,available_at=clock_timestamp()+make_interval(secs=>30*power(2,greatest(p.attempts-1,0))),
    provider_receipt=p_receipt,dispatch_claim=CASE WHEN p_outcome IN ('SENT','UNKNOWN_DELIVERY') THEN p_claim END
  WHERE (p.installation_id,p.user_id,p.task_id,p.registration_id)=(p_installation,p_user,p_task,p_registration)
    AND ((p_outcome='SENT' AND p.dispatch_claim=p_claim
        AND ((p.status='SENDING' AND p.claim_id=p_claim) OR p.status='UNKNOWN_DELIVERY'))
      OR (p_outcome<>'SENT' AND p.status='SENDING' AND p.dispatch_protocol=2 AND p.claim_id=p_claim
        AND p.available_at>clock_timestamp()
        AND ((p_outcome='SKIPPED' AND p.dispatch_claim IS NULL)
          OR (p_outcome<>'SKIPPED' AND p.dispatch_claim=p_claim))));
  IF FOUND THEN
    IF p_outcome='UNREGISTERED' THEN
      DELETE FROM review_push_installations i
      WHERE (i.installation_id,i.user_id,i.registration_id)=(p_installation,p_user,p_registration);
    END IF;
    RETURN true;
  END IF;
  RETURN p_outcome='SENT' AND EXISTS (
    SELECT 1 FROM review_push_deliveries p
    WHERE (p.installation_id,p.user_id,p.task_id,p.registration_id)=(p_installation,p_user,p_task,p_registration)
      AND p.status='SENT' AND p.dispatch_claim=p_claim AND p.provider_receipt=p_receipt);
END $$;

CREATE FUNCTION review_push_revoke(p_installation text,p_user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
DECLARE isolated boolean:=false;
BEGIN
  IF to_regprocedure('sobatnira.factory_isolation_active()') IS NOT NULL THEN
    isolated:=sobatnira.factory_isolation_active();
  END IF;
  IF isolated THEN
    IF (sobatnira.request_assertion()->>'kind') IS DISTINCT FROM 'user' OR
      (sobatnira.request_assertion()->>'actor') IS DISTINCT FROM p_user::text THEN
      RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Review installation actor required';
    END IF;
    DELETE FROM review_push_installations i WHERE i.installation_id=p_installation AND i.user_id=p_user
      AND sobatnira.scope_factory(i.factory_id,ARRAY[]::text[]);
  ELSE
    DELETE FROM review_push_installations WHERE installation_id=p_installation AND user_id=p_user;
  END IF;
END $$;

DO $permissions$
DECLARE s text:=current_schema(); signature text;
BEGIN
  FOREACH signature IN ARRAY ARRAY['assert_review_push_worker()', 'review_push_claim(uuid)',
    'review_push_begin(text,uuid,uuid,uuid,uuid)', 'review_push_finish(text,uuid,uuid,uuid,uuid,text,text)',
    'review_push_revoke(text,uuid)']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %I.%s FROM PUBLIC',s,signature);
    IF signature<>'assert_review_push_worker()' THEN
      EXECUTE format('ALTER FUNCTION %I.%s SET search_path TO pg_catalog,%I,pg_temp',s,signature,s);
      IF s='public' AND to_regrole('sobatnira_app') IS NOT NULL THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION %I.%s TO sobatnira_app',s,signature);
      END IF;
    END IF;
  END LOOP;
  EXECUTE format('REVOKE UPDATE ON TABLE %I.review_push_deliveries FROM PUBLIC',s);
  EXECUTE format('REVOKE DELETE ON TABLE %I.review_push_installations FROM PUBLIC',s);
  IF s='public' AND to_regrole('sobatnira_app') IS NOT NULL THEN
    REVOKE INSERT, UPDATE ON public.review_push_deliveries FROM sobatnira_app;
    REVOKE DELETE ON public.review_push_installations FROM sobatnira_app;
    GRANT INSERT (installation_id,user_id,task_id,registration_id) ON public.review_push_deliveries TO sobatnira_app;
  END IF;
END
$permissions$;
