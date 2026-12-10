-- Platform usage metering. Events are derived by a sweep over the source tables that the intake, review, OCR,
-- WhatsApp and report paths already write, keyed by the source row id, so a sweep is idempotent, a failed sweep
-- never blocks those paths and a NULL p_since backfills history. source_ref holds source ids only, never note
-- content. Same rules as 048/049: definer functions only, public.* (OCR runner) tables through guarded dynamic SQL.
CREATE TABLE sobatnira.usage_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL,
  factory_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('NOTE_APPROVED','AI_REPORT','PHOTO','OCR_PAGE','GEMINI_CALL','GEMINI_TOKENS',
    'WHATSAPP_MESSAGE','STORAGE_GB_DAY')),
  quantity numeric NOT NULL CHECK (quantity >= 0),
  idempotency_key text NOT NULL UNIQUE,
  occurred_at timestamptz NOT NULL,
  source_ref jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX usage_events_factory_occurred_idx ON sobatnira.usage_events (factory_id, occurred_at);

-- Rates are never overwritten: a correction is a new row with a later effective_from.
CREATE TABLE sobatnira.cost_rates (
  kind text NOT NULL CHECK (kind IN ('PHOTO','OCR_PAGE','GEMINI_CALL','GEMINI_TOKENS','WHATSAPP_MESSAGE','STORAGE_GB_DAY')),
  unit_cost numeric(18,6) NOT NULL CHECK (unit_cost >= 0),
  currency text NOT NULL DEFAULT 'IDR' CHECK (currency='IDR'),
  effective_from date NOT NULL,
  created_by uuid REFERENCES sobatnira.platform_admins(user_id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (kind, effective_from)
);

-- Month = calendar month in Asia/Jakarta of occurred_at.
CREATE TABLE sobatnira.usage_monthly (
  tenant_id uuid NOT NULL,
  factory_id uuid NOT NULL,
  month date NOT NULL,
  kind text NOT NULL,
  quantity numeric NOT NULL,
  events int NOT NULL,
  refreshed_at timestamptz NOT NULL,
  PRIMARY KEY (factory_id, month, kind)
);

ALTER TABLE sobatnira.usage_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE sobatnira.cost_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE sobatnira.usage_monthly ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sobatnira.usage_events, sobatnira.cost_rates, sobatnira.usage_monthly FROM PUBLIC, anon, authenticated;

-- Returns the number of new events. p_since NULL sweeps everything (backfill); otherwise only source rows at or
-- after p_since. Storage is a once-per-Jakarta-day snapshot of photo bytes, taken on every call and never backfilled.
-- Factories missing from sobatnira.factories are skipped; the tenant always comes from sobatnira.factories.
CREATE FUNCTION sobatnira.platform_usage_capture(p_since timestamptz)
RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_n int;
  v_total int := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(1397637710, 50);

  IF to_regclass('public.document_approvals') IS NOT NULL AND to_regclass('public.source_documents') IS NOT NULL THEN
    EXECUTE $q$
      INSERT INTO sobatnira.usage_events(tenant_id, factory_id, kind, quantity, idempotency_key, occurred_at, source_ref)
      SELECT f.tenant_id, f.id, 'NOTE_APPROVED', 1, 'note:' || a.document_id, a.first_at,
        jsonb_build_object('documentId', a.document_id)
      FROM (SELECT document_id, min(approved_at) first_at FROM public.document_approvals GROUP BY 1
        HAVING $1::timestamptz IS NULL OR min(approved_at) >= $1) a
      JOIN public.source_documents d ON d.id=a.document_id JOIN sobatnira.factories f ON f.id=d.factory_id
      ON CONFLICT (idempotency_key) DO NOTHING
    $q$ USING p_since;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_total := v_total + v_n;
  END IF;

  INSERT INTO sobatnira.usage_events(tenant_id, factory_id, kind, quantity, idempotency_key, occurred_at, source_ref)
  SELECT f.tenant_id, f.id, 'AI_REPORT', 1, 'report:' || r.id, r.created_at, jsonb_build_object('reportId', r.id)
  FROM sobatnira.report_exports r JOIN sobatnira.factories f ON f.id=r.factory_id
  WHERE r.delivery_target IS NOT NULL AND (p_since IS NULL OR r.created_at >= p_since)
  ON CONFLICT (idempotency_key) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_total := v_total + v_n;

  IF to_regclass('public.document_submissions') IS NOT NULL AND to_regclass('public.source_documents') IS NOT NULL THEN
    EXECUTE $q$
      INSERT INTO sobatnira.usage_events(tenant_id, factory_id, kind, quantity, idempotency_key, occurred_at, source_ref)
      SELECT f.tenant_id, f.id, 'PHOTO', 1, 'photo:' || s.id, s.created_at, jsonb_build_object('submissionId', s.id)
      FROM public.document_submissions s JOIN public.source_documents d ON d.id=s.document_id
      JOIN sobatnira.factories f ON f.id=d.factory_id
      WHERE $1::timestamptz IS NULL OR s.created_at >= $1
      ON CONFLICT (idempotency_key) DO NOTHING
    $q$ USING p_since;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_total := v_total + v_n;
  END IF;

  -- One page per attempt with an envelope; Gemini calls and tokens only when above zero. Section vision makes one
  -- call per crop but reports reread_attempts=1, so calls = the larger of rereads and measured responses. Every
  -- envelope number is read only when it is a JSON number, so one malformed envelope cannot abort the sweep.
  IF to_regclass('public.extraction_attempts') IS NOT NULL AND to_regclass('public.document_jobs') IS NOT NULL
     AND to_regclass('public.document_revisions') IS NOT NULL AND to_regclass('public.source_documents') IS NOT NULL THEN
    EXECUTE $q$
      INSERT INTO sobatnira.usage_events(tenant_id, factory_id, kind, quantity, idempotency_key, occurred_at, source_ref)
      SELECT f.tenant_id, f.id, v.kind, v.qty, v.prefix || x.id, x.completed_at, jsonb_build_object('attemptId', x.id)
      FROM public.extraction_attempts x JOIN public.document_jobs j ON j.id=x.job_id
      JOIN public.document_revisions r ON r.id=j.revision_id JOIN public.source_documents d ON d.id=r.document_id
      JOIN sobatnira.factories f ON f.id=d.factory_id
      CROSS JOIN LATERAL (SELECT x.envelope->'processing' p) e
      CROSS JOIN LATERAL (VALUES
        ('OCR_PAGE', 'ocr:', 1::numeric),
        ('GEMINI_CALL', 'gemini:', GREATEST(
          CASE WHEN jsonb_typeof(e.p->'reread_attempts')='number' THEN (e.p->>'reread_attempts')::numeric END,
          CASE WHEN jsonb_typeof(e.p->'token_usage'->'responses_measured')='number'
            THEN (e.p->'token_usage'->>'responses_measured')::numeric END)),
        ('GEMINI_TOKENS', 'tokens:',
          CASE WHEN jsonb_typeof(e.p->'token_usage'->'total_tokens')='number'
            THEN (e.p->'token_usage'->>'total_tokens')::numeric END)
      ) v(kind, prefix, qty)
      WHERE x.envelope IS NOT NULL AND v.qty > 0 AND ($1::timestamptz IS NULL OR x.completed_at >= $1)
      ON CONFLICT (idempotency_key) DO NOTHING
    $q$ USING p_since;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_total := v_total + v_n;
  END IF;

  INSERT INTO sobatnira.usage_events(tenant_id, factory_id, kind, quantity, idempotency_key, occurred_at, source_ref)
  SELECT f.tenant_id, f.id, 'WHATSAPP_MESSAGE', 1, 'wa:' || m.id, m.sent_at, jsonb_build_object('messageId', m.id)
  FROM sobatnira.whatsapp_messages m JOIN sobatnira.factories f ON f.id=m.factory_id
  WHERE m.status='SENT' AND m.sent_at IS NOT NULL AND (p_since IS NULL OR m.sent_at >= p_since)
  ON CONFLICT (idempotency_key) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_total := v_total + v_n;

  -- shortcut: whatsapp_notices has no created_at or sent timestamp, so available_at (last scheduled send) stands in;
  -- switch to a real sent_at if the OCR runner ever adds one. A re-queued notice reuses its row id, so the key also
  -- carries the provider message id to count each send.
  IF to_regclass('public.whatsapp_notices') IS NOT NULL AND to_regclass('public.document_revisions') IS NOT NULL
     AND to_regclass('public.source_documents') IS NOT NULL THEN
    EXECUTE $q$
      INSERT INTO sobatnira.usage_events(tenant_id, factory_id, kind, quantity, idempotency_key, occurred_at, source_ref)
      SELECT f.tenant_id, f.id, 'WHATSAPP_MESSAGE', 1, 'notice:' || n.id || ':' || COALESCE(n.provider_message_id, ''),
        n.available_at, jsonb_build_object('noticeId', n.id)
      FROM public.whatsapp_notices n JOIN public.document_revisions r ON r.id=n.revision_id
      JOIN public.source_documents d ON d.id=r.document_id JOIN sobatnira.factories f ON f.id=d.factory_id
      WHERE n.status='SENT' AND ($1::timestamptz IS NULL OR n.available_at >= $1)
      ON CONFLICT (idempotency_key) DO NOTHING
    $q$ USING p_since;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_total := v_total + v_n;
  END IF;

  IF to_regclass('public.media_assets') IS NOT NULL THEN
    EXECUTE $q$
      INSERT INTO sobatnira.usage_events(tenant_id, factory_id, kind, quantity, idempotency_key, occurred_at, source_ref)
      SELECT f.tenant_id, f.id, 'STORAGE_GB_DAY', m.bytes / 1e9,
        'storage:' || f.id || ':' || to_char(now() AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD'), now(),
        jsonb_build_object('factoryId', f.id)
      FROM (SELECT factory_id, sum(size_bytes) bytes FROM public.media_assets GROUP BY 1) m
      JOIN sobatnira.factories f ON f.id=m.factory_id
      ON CONFLICT (idempotency_key) DO NOTHING
    $q$;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_total := v_total + v_n;
  END IF;

  RETURN v_total;
END
$$;

-- Recomputes usage_monthly for every Jakarta month from the month of p_since (NULL = all months): delete, then
-- insert from usage_events. Returns the number of rollup rows written.
CREATE FUNCTION sobatnira.platform_usage_rollup(p_since timestamptz)
RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_month date := date_trunc('month', p_since AT TIME ZONE 'Asia/Jakarta')::date;
  v_n int;
BEGIN
  PERFORM pg_advisory_xact_lock(1397637710, 50);
  DELETE FROM sobatnira.usage_monthly u WHERE v_month IS NULL OR u.month >= v_month;
  INSERT INTO sobatnira.usage_monthly(tenant_id, factory_id, month, kind, quantity, events, refreshed_at)
  SELECT e.tenant_id, e.factory_id, date_trunc('month', e.occurred_at AT TIME ZONE 'Asia/Jakarta')::date, e.kind,
    sum(e.quantity), count(*)::int, clock_timestamp()
  FROM sobatnira.usage_events e
  WHERE v_month IS NULL OR e.occurred_at >= v_month::timestamp AT TIME ZONE 'Asia/Jakarta'
  GROUP BY 1, 2, 3, 4;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$$;

REVOKE ALL ON FUNCTION sobatnira.platform_usage_capture(timestamptz), sobatnira.platform_usage_rollup(timestamptz)
  FROM PUBLIC,anon,authenticated;
DO $grants$
BEGIN
  IF to_regrole('sobatnira_app') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION sobatnira.platform_usage_capture(timestamptz), sobatnira.platform_usage_rollup(timestamptz)
      TO sobatnira_app;
  END IF;
END
$grants$;
