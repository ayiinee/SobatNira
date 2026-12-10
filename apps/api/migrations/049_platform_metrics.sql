-- Platform (superadmin) metrics: adoption funnel, AI/OCR quality and job queues. Same rules as 048: definer
-- functions are the only read path, public.* (OCR runner) tables are reached through guarded dynamic SQL, and
-- no result carries note content, envelopes or phone numbers. A note's approval is its first document_approvals
-- row; the revision of that row decides whether the approved note was corrected.

-- One row per corrected field of an extraction. Array indexes collapse to '*' so fields aggregate across rows.
CREATE FUNCTION sobatnira.platform_corrected_fields(p_extraction jsonb)
RETURNS TABLE(path text, source text)
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
  WITH RECURSIVE walk(path, value) AS (
    SELECT NULL::text, p_extraction
    UNION ALL
    SELECT CASE WHEN w.path IS NULL THEN c.key ELSE w.path || '.' || c.key END, c.value
    FROM walk w CROSS JOIN LATERAL (
      SELECT e.key, e.value FROM jsonb_each(CASE WHEN jsonb_typeof(w.value)='object' THEN w.value ELSE '{}' END) e
      UNION ALL
      SELECT '*', a.value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(w.value)='array' THEN w.value ELSE '[]' END) a
    ) c
  )
  SELECT w.path, w.value->>'source' FROM walk w
  WHERE jsonb_typeof(w.value)='object' AND w.value->>'source' IN ('ADMIN_CORRECTION','OPERATOR_CORRECTION')
  ORDER BY 1, 2;
$$;

CREATE FUNCTION sobatnira.platform_adoption(p_from timestamptz, p_to timestamptz)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_ocr jsonb := '{}';
  v_days int := sobatnira.platform_setting_int('inactive_factory_days');
BEGIN
  IF to_regclass('public.document_approvals') IS NOT NULL AND to_regclass('public.source_documents') IS NOT NULL
     AND to_regclass('public.document_submissions') IS NOT NULL AND to_regclass('public.document_revisions') IS NOT NULL
     AND to_regclass('public.document_jobs') IS NOT NULL THEN
    EXECUTE $q$
      WITH first AS (
        SELECT DISTINCT ON (a.document_id) a.document_id, a.revision_id, a.approved_at
        FROM public.document_approvals a ORDER BY a.document_id, a.approved_at, a.revision_id
      ), docs AS (
        SELECT fa.*, d.factory_id FROM first fa JOIN public.source_documents d ON d.id=fa.document_id
      ), approved AS (
        SELECT x.factory_id, count(*)::int approved,
          count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.document_revisions r
            CROSS JOIN LATERAL sobatnira.platform_corrected_fields(r.extraction) c
            WHERE r.id=x.revision_id AND c.source='ADMIN_CORRECTION'))::int revised,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM x.approved_at - (
            SELECT min(s.created_at) FROM public.document_submissions s WHERE s.document_id=x.document_id)) / 60) median
        FROM docs x WHERE x.approved_at >= $1 AND x.approved_at < $2 GROUP BY x.factory_id
      ), photos AS (
        SELECT d.factory_id, count(*)::int n FROM public.document_submissions s
        JOIN public.source_documents d ON d.id=s.document_id
        WHERE s.created_at >= $1 AND s.created_at < $2 GROUP BY 1
      ), drafts AS (
        -- Documents (the funnel's unit, like photos), not revisions: one with a completed OCR job on an extracted revision.
        SELECT d.factory_id, count(DISTINCT r.document_id)::int n FROM public.document_revisions r
        JOIN public.source_documents d ON d.id=r.document_id
        WHERE r.extraction IS NOT NULL AND r.created_at >= $1 AND r.created_at < $2
          AND EXISTS (SELECT 1 FROM public.document_jobs j WHERE j.revision_id=r.id AND j.status='COMPLETED') GROUP BY 1
      ), firsts AS (
        SELECT factory_id, min(approved_at) first_at FROM docs GROUP BY 1
      ), weekly AS (
        SELECT DISTINCT d.factory_id FROM public.document_approvals a JOIN public.source_documents d ON d.id=a.document_id
        WHERE a.approved_at >= now() - interval '7 days' AND a.approved_at < now()
      ), ids AS (
        SELECT factory_id FROM approved UNION SELECT factory_id FROM photos UNION SELECT factory_id FROM drafts
        UNION SELECT factory_id FROM firsts
      )
      SELECT COALESCE(jsonb_object_agg(ids.factory_id, jsonb_build_object(
        'photos', COALESCE(p.n, 0), 'drafts', COALESCE(dr.n, 0), 'approved', COALESCE(ap.approved, 0),
        'revisedByAdmin', COALESCE(ap.revised, 0), 'medianMinutesToApprove', ap.median,
        'firstApprovedAt', fi.first_at, 'weeklyActive', w.factory_id IS NOT NULL)), '{}')
      FROM ids LEFT JOIN approved ap USING (factory_id) LEFT JOIN photos p USING (factory_id)
      LEFT JOIN drafts dr USING (factory_id) LEFT JOIN firsts fi USING (factory_id) LEFT JOIN weekly w USING (factory_id)
    $q$ INTO v_ocr USING p_from, p_to;
  END IF;

  RETURN (
    WITH f AS (
      SELECT f.id, f.name, f.is_active, f.tenant_id, t.name tenant_name, t.created_at tenant_created_at,
        COALESCE(v_ocr->(f.id::text), '{}') m, la.last_approved_at
      FROM sobatnira.factories f JOIN sobatnira.tenants t ON t.id=f.tenant_id
      LEFT JOIN sobatnira.platform_factory_approvals() la ON la.factory_id=f.id
    ), activation AS (
      SELECT tenant_id, min((m->>'firstApprovedAt')::timestamptz) first_at FROM f GROUP BY 1
    ), reports AS (
      SELECT r.factory_id, count(*) FILTER (WHERE r.delivery_target IS NOT NULL)::int agent, count(*)::int total
      FROM sobatnira.report_exports r WHERE r.created_at >= p_from AND r.created_at < p_to GROUP BY 1
    ), sessions AS (
      SELECT s.factory_id, count(*)::int n FROM sobatnira.owner_agent_sessions s
      WHERE s.bound_at >= p_from AND s.bound_at < p_to GROUP BY 1
    )
    SELECT jsonb_build_object(
      'weeklyActiveFactories', (SELECT count(*)::int FROM f WHERE f.is_active AND (f.m->>'weeklyActive')::boolean),
      'factories', COALESCE(jsonb_agg(jsonb_build_object(
        'factoryId', f.id, 'factoryName', f.name, 'tenantId', f.tenant_id, 'tenantName', f.tenant_name,
        'photos', COALESCE((f.m->>'photos')::int, 0), 'drafts', COALESCE((f.m->>'drafts')::int, 0),
        'revisedByAdmin', COALESCE((f.m->>'revisedByAdmin')::int, 0), 'approved', COALESCE((f.m->>'approved')::int, 0),
        'medianMinutesToApprove', f.m->'medianMinutesToApprove',
        'agentReports', COALESCE(r.agent, 0), 'totalReports', COALESCE(r.total, 0),
        'ownerAgentSessions', COALESCE(s.n, 0),
        'activationDays', round((extract(epoch FROM ac.first_at - f.tenant_created_at) / 86400)::numeric, 1),
        'lastApprovedAt', f.last_approved_at,
        'inactive', f.is_active AND (f.last_approved_at IS NULL OR f.last_approved_at < now() - make_interval(days => v_days))
      ) ORDER BY f.tenant_name, f.name, f.id), '[]'))
    FROM f JOIN activation ac ON ac.tenant_id=f.tenant_id
    LEFT JOIN reports r ON r.factory_id=f.id LEFT JOIN sessions s ON s.factory_id=f.id
  );
END
$$;

CREATE FUNCTION sobatnira.platform_ai_quality(p_from timestamptz, p_to timestamptz, p_document_type text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_alarm int := sobatnira.platform_setting_int('photos_per_note_alarm');
  v jsonb;
BEGIN
  IF to_regclass('public.document_approvals') IS NULL OR to_regclass('public.source_documents') IS NULL
     OR to_regclass('public.document_submissions') IS NULL OR to_regclass('public.document_revisions') IS NULL
     OR to_regclass('public.document_jobs') IS NULL OR to_regclass('public.extraction_attempts') IS NULL THEN
    RETURN jsonb_build_object('approved', 0, 'approvedWithoutCorrection', 0, 'adminCorrected', 0, 'operatorCorrected', 0,
      'topCorrectedFields', '[]'::jsonb, 'attempts', 0, 'failedAttempts', 0, 'failedJobs', 0,
      'latencyP50Ms', NULL, 'latencyP95Ms', NULL, 'geminiFallbackShare', NULL,
      'photosPerApprovedNote', NULL, 'photosAlarm', false, 'factoriesOverPhotoAlarm', '[]'::jsonb);
  END IF;
  EXECUTE $q$
    WITH first AS (
      SELECT DISTINCT ON (a.document_id) a.document_id, a.revision_id, a.approved_at
      FROM public.document_approvals a ORDER BY a.document_id, a.approved_at, a.revision_id
    ), approved AS (
      SELECT fa.document_id, fa.revision_id, d.factory_id, d.document_type,
        (SELECT count(*) FROM public.document_submissions s WHERE s.document_id=fa.document_id) photos
      FROM first fa JOIN public.source_documents d ON d.id=fa.document_id
      WHERE fa.approved_at >= $1 AND fa.approved_at < $2 AND ($3::text IS NULL OR d.document_type=$3)
    ), fields AS (
      SELECT a.document_id, a.document_type, c.path, c.source FROM approved a
      JOIN public.document_revisions r ON r.id=a.revision_id
      CROSS JOIN LATERAL sobatnira.platform_corrected_fields(r.extraction) c
    ), ranked AS (
      SELECT document_type, path,
        count(DISTINCT document_id) FILTER (WHERE source='ADMIN_CORRECTION')::int admin,
        count(DISTINCT document_id) FILTER (WHERE source='OPERATOR_CORRECTION')::int operator,
        row_number() OVER (PARTITION BY document_type ORDER BY count(DISTINCT document_id) DESC, path) rn
      FROM fields GROUP BY 1, 2
    ), attempts AS (
      SELECT x.error_code, (x.envelope->'processing'->>'duration_ms')::int duration_ms,
        (x.envelope->'processing'->>'reread_attempts')::int > 0 fallback, x.envelope IS NOT NULL has_envelope
      FROM public.extraction_attempts x JOIN public.document_jobs j ON j.id=x.job_id
      JOIN public.document_revisions r ON r.id=j.revision_id JOIN public.source_documents d ON d.id=r.document_id
      WHERE x.completed_at >= $1 AND x.completed_at < $2 AND ($3::text IS NULL OR d.document_type=$3)
    ), failed_jobs AS (
      -- Jobs carry no timestamp of their own; a failed job falls in the range of its last attempt.
      SELECT count(*)::int n FROM public.document_jobs j
      JOIN public.document_revisions r ON r.id=j.revision_id JOIN public.source_documents d ON d.id=r.document_id
      CROSS JOIN LATERAL (SELECT max(x.completed_at) at FROM public.extraction_attempts x WHERE x.job_id=j.id) l
      WHERE j.status='FAILED' AND l.at >= $1 AND l.at < $2 AND ($3::text IS NULL OR d.document_type=$3)
    ), per_factory AS (
      SELECT a.factory_id, round(sum(a.photos)::numeric / count(*), 2) photos_per_note FROM approved a GROUP BY 1
    ), totals AS (
      SELECT round(sum(photos)::numeric / NULLIF(count(*), 0), 2) photos_per_note FROM approved
    )
    SELECT jsonb_build_object(
      'approved', (SELECT count(*)::int FROM approved),
      'approvedWithoutCorrection', (SELECT count(*)::int FROM approved a
        WHERE NOT EXISTS (SELECT 1 FROM fields f WHERE f.document_id=a.document_id)),
      'adminCorrected', (SELECT count(DISTINCT document_id)::int FROM fields WHERE source='ADMIN_CORRECTION'),
      'operatorCorrected', (SELECT count(DISTINCT document_id)::int FROM fields WHERE source='OPERATOR_CORRECTION'),
      'topCorrectedFields', COALESCE((SELECT jsonb_agg(jsonb_build_object('documentType', document_type, 'path', path,
        'admin', admin, 'operator', operator) ORDER BY document_type, rn) FROM ranked WHERE rn <= 10), '[]'),
      'attempts', (SELECT count(*)::int FROM attempts),
      'failedAttempts', (SELECT count(*)::int FROM attempts WHERE error_code IS NOT NULL),
      'failedJobs', (SELECT n FROM failed_jobs),
      'latencyP50Ms', (SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms))::int FROM attempts WHERE has_envelope),
      'latencyP95Ms', (SELECT round(percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms))::int FROM attempts WHERE has_envelope),
      'geminiFallbackShare', (SELECT (count(*) FILTER (WHERE fallback))::numeric / NULLIF(count(*), 0) FROM attempts WHERE has_envelope),
      'photosPerApprovedNote', (SELECT photos_per_note FROM totals),
      'photosAlarm', COALESCE((SELECT photos_per_note > $4 FROM totals), false),
      'factoriesOverPhotoAlarm', COALESCE((SELECT jsonb_agg(jsonb_build_object('factoryId', p.factory_id,
          'factoryName', f.name, 'photosPerNote', p.photos_per_note) ORDER BY p.photos_per_note DESC, f.name, p.factory_id)
        FROM per_factory p JOIN sobatnira.factories f ON f.id=p.factory_id WHERE p.photos_per_note > $4), '[]'))
  $q$ INTO v USING p_from, p_to, p_document_type, v_alarm;
  RETURN v;
END
$$;

-- stuck = QUEUED with available_at older than stuck_job_minutes, or in flight (PROCESSING, SENDING) with an expired lease.
CREATE FUNCTION sobatnira.platform_queues()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_cutoff timestamptz := now() - make_interval(mins => sobatnira.platform_setting_int('stuck_job_minutes'));
  v_ocr jsonb;
  v_notices jsonb := '{"queued":0,"stuck":0}';
BEGIN
  IF to_regclass('public.document_jobs') IS NOT NULL AND to_regclass('public.extraction_attempts') IS NOT NULL THEN
    EXECUTE $q$
      SELECT jsonb_build_object(
        'queued', count(*) FILTER (WHERE j.status='QUEUED'),
        'processing', count(*) FILTER (WHERE j.status='PROCESSING'),
        'stuck', count(*) FILTER (WHERE (j.status='QUEUED' AND j.available_at < $1)
          OR (j.status='PROCESSING' AND j.lease_until IS NOT NULL AND j.lease_until <= now())),
        'failedRecent', COALESCE((SELECT jsonb_agg(jsonb_build_object('jobId', x.id, 'at', x.at, 'errorCode', x.error_code)
            ORDER BY x.at DESC, x.id)
          FROM (SELECT fj.id, COALESCE(l.completed_at, fj.available_at) at, l.error_code
            FROM public.document_jobs fj
            LEFT JOIN LATERAL (SELECT a.completed_at, a.error_code FROM public.extraction_attempts a
              WHERE a.job_id=fj.id ORDER BY a.attempt DESC LIMIT 1) l ON true
            WHERE fj.status='FAILED' ORDER BY 2 DESC, fj.id LIMIT 10) x), '[]'))
      FROM public.document_jobs j WHERE j.status IN ('QUEUED','PROCESSING')
    $q$ INTO v_ocr USING v_cutoff;
  END IF;
  IF to_regclass('public.whatsapp_notices') IS NOT NULL THEN
    EXECUTE $q$
      SELECT jsonb_build_object('queued', count(*) FILTER (WHERE status='QUEUED'), 'stuck', count(*) FILTER (WHERE (status='QUEUED' AND available_at < $1)
        OR (status='SENDING' AND lease_until IS NOT NULL AND lease_until <= now())))
      FROM public.whatsapp_notices WHERE status IN ('QUEUED','SENDING')
    $q$ INTO v_notices USING v_cutoff;
  END IF;
  RETURN jsonb_build_object(
    'ocr', v_ocr,
    -- Notices have no sent timestamp; lastSentAt comes from sobatnira.whatsapp_messages only.
    'whatsapp', (SELECT jsonb_build_object(
        'queued', (v_notices->>'queued')::int + count(*) FILTER (WHERE m.status='QUEUED'),
        'stuck', (v_notices->>'stuck')::int + count(*) FILTER (WHERE (m.status='QUEUED' AND m.available_at < v_cutoff)
          OR (m.status='SENDING' AND m.lease_until IS NOT NULL AND m.lease_until <= now())),
        'lastSentAt', (SELECT max(s.sent_at) FROM sobatnira.whatsapp_messages s WHERE s.status='SENT'))
      FROM sobatnira.whatsapp_messages m WHERE m.status IN ('QUEUED','SENDING')),
    'reports', (SELECT jsonb_build_object(
        'queued', count(*) FILTER (WHERE r.status='QUEUED'),
        'stuck', count(*) FILTER (WHERE (r.status='QUEUED' AND r.available_at < v_cutoff)
          OR (r.status='PROCESSING' AND r.lease_until IS NOT NULL AND r.lease_until <= now())),
        'failedRecent', COALESCE((SELECT jsonb_agg(jsonb_build_object('reportId', x.id, 'at', x.at) ORDER BY x.at DESC, x.id)
          FROM (SELECT fr.id, COALESCE(fr.finished_at, fr.created_at) at FROM sobatnira.report_exports fr
            WHERE fr.status='FAILED' ORDER BY 2 DESC, fr.id LIMIT 10) x), '[]'))
      FROM sobatnira.report_exports r WHERE r.status IN ('QUEUED','PROCESSING')));
END
$$;

REVOKE ALL ON FUNCTION sobatnira.platform_corrected_fields(jsonb),
  sobatnira.platform_adoption(timestamptz,timestamptz), sobatnira.platform_ai_quality(timestamptz,timestamptz,text),
  sobatnira.platform_queues()
  FROM PUBLIC,anon,authenticated;
DO $grants$
BEGIN
  IF to_regrole('sobatnira_app') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION sobatnira.platform_adoption(timestamptz,timestamptz),
      sobatnira.platform_ai_quality(timestamptz,timestamptz,text), sobatnira.platform_queues()
      TO sobatnira_app;
  END IF;
END
$grants$;
