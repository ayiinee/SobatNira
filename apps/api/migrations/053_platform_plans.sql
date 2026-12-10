-- Plans, subscriptions, quota alerts, overage, invoices and platform settings (Fase 3 "Kelola"). Same rules as 052:
-- definer functions only, idempotent writes returning {"ok":true,...} or {"error":CODE}, schema-qualified names.
-- Insert-if-absent paths are race-safe by constraint (ON CONFLICT or unique_violation handler), never by check-then-insert.
-- Nothing here blocks note intake: quota only produces alerts, overage records and the AI report limit.
CREATE TABLE sobatnira.plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9_]{2,30}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  note_quota int NOT NULL CHECK (note_quota > 0),
  ai_report_quota int NOT NULL CHECK (ai_report_quota >= 0),
  monthly_price numeric(18,2) NOT NULL CHECK (monthly_price >= 0),
  overage_note_price numeric(18,2) NOT NULL CHECK (overage_note_price >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE sobatnira.factory_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  factory_id uuid NOT NULL,
  plan_id uuid NOT NULL REFERENCES sobatnira.plans(id),
  status text NOT NULL CHECK (status IN ('TRIAL','ACTIVE','ENDED')),
  starts_on date NOT NULL,
  ends_on date CHECK (ends_on >= starts_on),
  created_by uuid NOT NULL REFERENCES sobatnira.platform_admins(user_id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id, factory_id) REFERENCES sobatnira.factories(tenant_id, id)
);
CREATE UNIQUE INDEX factory_subscriptions_one_open_idx ON sobatnira.factory_subscriptions (factory_id) WHERE status <> 'ENDED';

CREATE TABLE sobatnira.quota_alerts (
  factory_id uuid NOT NULL REFERENCES sobatnira.factories(id),
  period date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('NOTE','AI_REPORT')),
  threshold int NOT NULL,
  used int NOT NULL,
  quota int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (factory_id, period, kind, threshold)
);

CREATE TABLE sobatnira.overage_records (
  factory_id uuid NOT NULL REFERENCES sobatnira.factories(id),
  period date NOT NULL,
  plan_id uuid NOT NULL REFERENCES sobatnira.plans(id),
  note_quota int NOT NULL,
  notes_used int NOT NULL,
  overage_notes int NOT NULL,
  overage_note_price numeric(18,2) NOT NULL,
  amount numeric(18,2) NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (factory_id, period)
);

CREATE SEQUENCE sobatnira.invoice_number_seq;
CREATE TABLE sobatnira.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  tenant_id uuid NOT NULL,
  factory_id uuid NOT NULL,
  period date NOT NULL CHECK (period = date_trunc('month', period::timestamp)::date),
  amount numeric(18,2) NOT NULL CHECK (amount >= 0),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','ISSUED','PAID','VOID')),
  issued_at timestamptz,
  paid_at timestamptz,
  note text CHECK (char_length(note) <= 1000),
  created_by uuid NOT NULL REFERENCES sobatnira.platform_admins(user_id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id, factory_id) REFERENCES sobatnira.factories(tenant_id, id)
);
CREATE INDEX invoices_period_idx ON sobatnira.invoices (period, tenant_id);

ALTER TABLE sobatnira.plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE sobatnira.factory_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE sobatnira.quota_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE sobatnira.overage_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE sobatnira.invoices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sobatnira.plans, sobatnira.factory_subscriptions, sobatnira.quota_alerts, sobatnira.overage_records,
  sobatnira.invoices FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE sobatnira.invoice_number_seq FROM PUBLIC, anon, authenticated;

INSERT INTO sobatnira.platform_settings(key, value) VALUES ('quota_warning_percent', '80') ON CONFLICT DO NOTHING;

-- The AI report count reads report_exports per factory and month.
CREATE INDEX report_exports_agent_month_idx ON sobatnira.report_exports (factory_id, created_at)
  WHERE delivery_target IS NOT NULL;

-- Internal helper (no runtime grant): one row per factory for a Jakarta month. The running subscription is the one on
-- the reference date, by date window: a row marked ENDED by a later switch still covers its own [starts_on, ends_on],
-- so a future-dated switch and re-reading past months keep the old plan (newest start wins an overlap). Reference date: today for the current month, the last day of the month otherwise.
CREATE FUNCTION sobatnira.platform_quota_rows(p_month date, p_tenant uuid, p_factory uuid)
RETURNS TABLE(tenant_id uuid, factory_id uuid, is_active boolean, month date, plan_id uuid, note_quota int,
  overage_note_price numeric, notes_used int, ai_used int, level text, item jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  WITH d AS (
    SELECT m, CASE WHEN m = date_trunc('month', now() AT TIME ZONE 'Asia/Jakarta')::date
        THEN (now() AT TIME ZONE 'Asia/Jakarta')::date ELSE (m + interval '1 month')::date - 1 END ref,
      m::timestamp AT TIME ZONE 'Asia/Jakarta' t0, (m + interval '1 month')::timestamp AT TIME ZONE 'Asia/Jakarta' t1,
      COALESCE(sobatnira.platform_setting_int('quota_warning_percent'), 80) pct
    FROM (SELECT date_trunc('month', p_month::timestamp)::date m) x
  ), b AS (
    SELECT f.tenant_id, f.id factory_id, f.is_active, d.m, t.name tenant_name, f.name factory_name, d.pct,
      s.plan_id, s.status sub_status, s.code, s.pname, s.note_quota, s.ai_report_quota, s.overage_note_price,
      COALESCE((SELECT u.quantity::int FROM sobatnira.usage_monthly u
        WHERE u.factory_id=f.id AND u.month=d.m AND u.kind='NOTE_APPROVED'), 0) notes_used,
      (SELECT count(*)::int FROM sobatnira.report_exports r WHERE r.factory_id=f.id AND r.delivery_target IS NOT NULL
        AND r.created_at >= d.t0 AND r.created_at < d.t1) ai_used
    FROM d CROSS JOIN sobatnira.factories f JOIN sobatnira.tenants t ON t.id=f.tenant_id
    LEFT JOIN LATERAL (
      SELECT x.plan_id, x.status, p.code, p.name pname, p.note_quota, p.ai_report_quota, p.overage_note_price
      FROM sobatnira.factory_subscriptions x JOIN sobatnira.plans p ON p.id=x.plan_id
      WHERE x.factory_id=f.id AND (x.status IN ('TRIAL','ACTIVE') OR (x.status='ENDED' AND x.ends_on IS NOT NULL))
        AND x.starts_on <= d.ref
        AND (x.ends_on IS NULL OR x.ends_on >= d.ref)
      ORDER BY x.created_at DESC LIMIT 1) s ON true
    WHERE (p_tenant IS NULL OR f.tenant_id=p_tenant) AND (p_factory IS NULL OR f.id=p_factory)
  ), l AS (
    SELECT b.*,
      CASE WHEN b.plan_id IS NULL THEN NULL WHEN b.notes_used >= b.note_quota THEN 'EXCEEDED'
        WHEN b.notes_used * 100 >= b.note_quota * b.pct THEN 'WARNING' END nl,
      CASE WHEN b.plan_id IS NULL THEN NULL WHEN b.ai_used >= b.ai_report_quota THEN 'EXCEEDED'
        WHEN b.ai_used * 100 >= b.ai_report_quota * b.pct THEN 'WARNING' END al
    FROM b
  ), v AS (
    SELECT l.*, CASE WHEN 'EXCEEDED' IN (l.nl, l.al) THEN 'EXCEEDED' WHEN 'WARNING' IN (l.nl, l.al) THEN 'WARNING' END lv FROM l
  )
  SELECT v.tenant_id, v.factory_id, v.is_active, v.m, v.plan_id, v.note_quota, v.overage_note_price, v.notes_used, v.ai_used, v.lv,
    jsonb_build_object('tenantId', v.tenant_id, 'tenantName', v.tenant_name, 'factoryId', v.factory_id,
      'factoryName', v.factory_name,
      'plan', CASE WHEN v.plan_id IS NOT NULL THEN jsonb_build_object('id', v.plan_id, 'code', v.code, 'name', v.pname) END,
      'status', v.sub_status,
      'notes', jsonb_build_object('used', v.notes_used, 'quota', v.note_quota),
      'aiReports', jsonb_build_object('used', v.ai_used, 'quota', v.ai_report_quota),
      'overageNotes', CASE WHEN v.plan_id IS NOT NULL THEN greatest(v.notes_used - v.note_quota, 0) ELSE 0 END,
      'level', v.lv, 'notesLevel', v.nl, 'aiLevel', v.al)
  FROM v;
$$;

CREATE FUNCTION sobatnira.platform_plans()
RETURNS TABLE(id uuid, code text, name text, note_quota int, ai_report_quota int, monthly_price numeric,
  overage_note_price numeric, is_active boolean, created_at timestamptz, updated_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY SELECT p.id, p.code, p.name, p.note_quota, p.ai_report_quota, p.monthly_price, p.overage_note_price,
    p.is_active, p.created_at, p.updated_at FROM sobatnira.plans p ORDER BY p.code;
END
$$;

CREATE FUNCTION sobatnira.platform_quota(p_month date)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object('items', COALESCE(jsonb_agg(q.item ORDER BY q.item->>'tenantName', q.item->>'factoryName'), '[]'::jsonb))
  FROM sobatnira.platform_quota_rows(p_month, NULL, NULL) q WHERE q.is_active;
$$;

CREATE FUNCTION sobatnira.factory_quota(p_tenant uuid, p_factory uuid, p_month date)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT q.item - 'tenantName' FROM sobatnira.platform_quota_rows(p_month, p_tenant, p_factory) q;
$$;

-- NULL when the factory has no running subscription today; the AI report limit is enforced by the caller.
CREATE FUNCTION sobatnira.ai_report_quota_left(p_tenant uuid, p_factory uuid)
RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT greatest((q.item->'aiReports'->>'quota')::int - q.ai_used, 0)
  FROM sobatnira.platform_quota_rows((now() AT TIME ZONE 'Asia/Jakarta')::date, p_tenant, p_factory) q
  WHERE q.plan_id IS NOT NULL;
$$;

CREATE FUNCTION sobatnira.platform_invoices(p_month date, p_tenant uuid)
RETURNS TABLE(id uuid, number text, tenant_id uuid, tenant_name text, factory_id uuid, factory_name text, period date,
  amount numeric, status text, issued_at timestamptz, paid_at timestamptz, note text, created_at timestamptz,
  updated_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY SELECT i.id, i.number, i.tenant_id, t.name, i.factory_id, f.name, i.period, i.amount, i.status,
    i.issued_at, i.paid_at, i.note, i.created_at, i.updated_at
  FROM sobatnira.invoices i JOIN sobatnira.tenants t ON t.id=i.tenant_id JOIN sobatnira.factories f ON f.id=i.factory_id
  WHERE (p_month IS NULL OR i.period = date_trunc('month', p_month::timestamp)::date)
    AND (p_tenant IS NULL OR i.tenant_id=p_tenant)
  ORDER BY i.period DESC, i.number DESC;
END
$$;

CREATE FUNCTION sobatnira.platform_settings_list()
RETURNS TABLE(key text, value jsonb, updated_at timestamptz, updated_by_email text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY SELECT s.key, s.value, s.updated_at, u.email::text
  FROM sobatnira.platform_settings s LEFT JOIN auth.users u ON u.id=s.updated_by ORDER BY s.key;
END
$$;

-- p_id NULL creates. A code collision from a concurrent create or rename surfaces as unique_violation, answered CODE_TAKEN;
-- the sub-block rolls back only its own write.
CREATE FUNCTION sobatnira.platform_save_plan(p_actor uuid, p_key uuid, p_hash text, p_id uuid, p_code text, p_name text,
  p_note_quota int, p_ai_report_quota int, p_monthly_price numeric, p_overage_note_price numeric, p_is_active boolean,
  p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_done jsonb := sobatnira.platform_request_replay(p_key, p_actor, 'platform_save_plan', p_hash);
  v_id uuid := p_id;
  v_old sobatnira.plans%ROWTYPE;
  v_meta jsonb := jsonb_build_object('code', p_code, 'name', btrim(p_name), 'noteQuota', p_note_quota,
    'aiReportQuota', p_ai_report_quota, 'monthlyPrice', p_monthly_price::text,
    'overageNotePrice', p_overage_note_price::text, 'isActive', p_is_active);
  v_changed boolean := true;
BEGIN
  IF v_done IS NOT NULL THEN RETURN v_done; END IF;
  BEGIN
    IF p_id IS NULL THEN
      INSERT INTO sobatnira.plans(code, name, note_quota, ai_report_quota, monthly_price, overage_note_price, is_active)
      VALUES (p_code, btrim(p_name), p_note_quota, p_ai_report_quota, p_monthly_price, p_overage_note_price, p_is_active)
      RETURNING id INTO v_id;
      PERFORM sobatnira.record_platform_audit(p_actor, 'PLAN_CREATED', NULL, NULL, p_reason, v_meta);
    ELSE
      SELECT * INTO v_old FROM sobatnira.plans WHERE id=p_id FOR UPDATE;
      IF NOT FOUND THEN RETURN jsonb_build_object('error', 'PLAN_NOT_FOUND'); END IF;
      v_changed := (v_old.code, v_old.name, v_old.note_quota, v_old.ai_report_quota, v_old.monthly_price,
        v_old.overage_note_price, v_old.is_active)
        IS DISTINCT FROM (p_code, btrim(p_name), p_note_quota, p_ai_report_quota, p_monthly_price::numeric(18,2),
        p_overage_note_price::numeric(18,2), p_is_active);
      IF v_changed THEN
        UPDATE sobatnira.plans SET code=p_code, name=btrim(p_name), note_quota=p_note_quota,
          ai_report_quota=p_ai_report_quota, monthly_price=p_monthly_price, overage_note_price=p_overage_note_price,
          is_active=p_is_active, updated_at=clock_timestamp() WHERE id=p_id;
        PERFORM sobatnira.record_platform_audit(p_actor, 'PLAN_UPDATED', NULL, NULL, p_reason,
          v_meta || jsonb_build_object('planId', p_id));
      END IF;
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('error', 'CODE_TAKEN');
  END;
  RETURN sobatnira.platform_request_remember(p_key, p_actor, 'platform_save_plan', p_hash,
    jsonb_build_object('ok', true, 'planId', v_id, 'changed', v_changed));
END
$$;

-- The factory row is locked so two subscriptions for one factory serialize; the partial unique index backs it up.
-- An existing open subscription becomes ENDED the day before the new one starts (never earlier than its own start).
CREATE FUNCTION sobatnira.platform_subscribe_factory(p_actor uuid, p_key uuid, p_hash text, p_factory uuid, p_plan uuid,
  p_status text, p_starts_on date, p_ends_on date, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_done jsonb := sobatnira.platform_request_replay(p_key, p_actor, 'platform_subscribe_factory', p_hash);
  v_tenant uuid;
  v_plan_active boolean;
  v_code text;
  v_id uuid;
BEGIN
  IF v_done IS NOT NULL THEN RETURN v_done; END IF;
  SELECT tenant_id INTO v_tenant FROM sobatnira.factories WHERE id=p_factory FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'FACTORY_NOT_FOUND'); END IF;
  SELECT is_active, code INTO v_plan_active, v_code FROM sobatnira.plans WHERE id=p_plan;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'PLAN_NOT_FOUND'); END IF;
  IF NOT v_plan_active THEN RETURN jsonb_build_object('error', 'PLAN_INACTIVE'); END IF;
  UPDATE sobatnira.factory_subscriptions
    SET status='ENDED', ends_on=greatest(starts_on, least(COALESCE(ends_on, p_starts_on - 1), p_starts_on - 1))
    WHERE factory_id=p_factory AND status <> 'ENDED';
  INSERT INTO sobatnira.factory_subscriptions(tenant_id, factory_id, plan_id, status, starts_on, ends_on, created_by)
  VALUES (v_tenant, p_factory, p_plan, p_status, p_starts_on, p_ends_on, p_actor) RETURNING id INTO v_id;
  PERFORM sobatnira.record_platform_audit(p_actor, 'SUBSCRIPTION_SET', v_tenant, p_factory, p_reason,
    jsonb_build_object('planId', p_plan, 'planCode', v_code, 'status', p_status, 'startsOn', p_starts_on, 'endsOn', p_ends_on));
  RETURN sobatnira.platform_request_remember(p_key, p_actor, 'platform_subscribe_factory', p_hash,
    jsonb_build_object('ok', true, 'subscriptionId', v_id));
END
$$;

-- The number comes from a sequence: atomic, so concurrent creates never collide (gaps after a rollback are fine).
CREATE FUNCTION sobatnira.platform_create_invoice(p_actor uuid, p_key uuid, p_hash text, p_factory uuid, p_period date,
  p_amount numeric, p_note text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_done jsonb := sobatnira.platform_request_replay(p_key, p_actor, 'platform_create_invoice', p_hash);
  v_tenant uuid;
  v_period date := date_trunc('month', p_period::timestamp)::date;
  v_id uuid;
  v_number text;
  v_seq text := nextval('sobatnira.invoice_number_seq')::text;
BEGIN
  IF v_done IS NOT NULL THEN RETURN v_done; END IF;
  SELECT tenant_id INTO v_tenant FROM sobatnira.factories WHERE id=p_factory FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'FACTORY_NOT_FOUND'); END IF;
  v_number := 'SN-' || to_char(v_period, 'YYYYMM') || '-' || lpad(v_seq, greatest(5, length(v_seq)), '0');
  INSERT INTO sobatnira.invoices(number, tenant_id, factory_id, period, amount, note, created_by)
  VALUES (v_number, v_tenant, p_factory, v_period, p_amount, NULLIF(btrim(p_note), ''), p_actor) RETURNING id INTO v_id;
  PERFORM sobatnira.record_platform_audit(p_actor, 'INVOICE_CREATED', v_tenant, p_factory, p_reason,
    jsonb_build_object('invoiceId', v_id, 'number', v_number, 'period', v_period, 'amount', p_amount::text));
  RETURN sobatnira.platform_request_remember(p_key, p_actor, 'platform_create_invoice', p_hash,
    jsonb_build_object('ok', true, 'invoiceId', v_id, 'number', v_number));
END
$$;

-- p_status NULL keeps the status. Amount only changes while DRAFT; DRAFT->ISSUED, ISSUED->PAID, DRAFT|ISSUED->VOID.
CREATE FUNCTION sobatnira.platform_update_invoice(p_actor uuid, p_key uuid, p_hash text, p_id uuid, p_status text,
  p_amount numeric, p_note text, p_paid_at timestamptz, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_done jsonb := sobatnira.platform_request_replay(p_key, p_actor, 'platform_update_invoice', p_hash);
  i sobatnira.invoices%ROWTYPE;
  v_to text;
  v_amount boolean;
  v_note boolean;
  v_paid timestamptz;
BEGIN
  IF v_done IS NOT NULL THEN RETURN v_done; END IF;
  SELECT * INTO i FROM sobatnira.invoices WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'INVOICE_NOT_FOUND'); END IF;
  v_to := COALESCE(p_status, i.status);
  v_amount := p_amount IS NOT NULL AND p_amount IS DISTINCT FROM i.amount;
  v_note := p_note IS NOT NULL AND NULLIF(btrim(p_note), '') IS DISTINCT FROM i.note;
  IF v_to <> i.status AND NOT ((i.status, v_to) IN (('DRAFT','ISSUED'), ('ISSUED','PAID'), ('DRAFT','VOID'), ('ISSUED','VOID')))
    OR v_amount AND i.status <> 'DRAFT' THEN
    RETURN jsonb_build_object('error', 'INVALID_TRANSITION');
  END IF;
  IF v_to <> i.status OR v_amount OR v_note THEN
    UPDATE sobatnira.invoices SET status=v_to, amount=COALESCE(p_amount, amount),
      note=CASE WHEN p_note IS NULL THEN note ELSE NULLIF(btrim(p_note), '') END,
      issued_at=CASE WHEN v_to='ISSUED' AND i.status<>'ISSUED' THEN clock_timestamp() ELSE issued_at END,
      paid_at=CASE WHEN v_to='PAID' AND i.status<>'PAID' THEN COALESCE(p_paid_at, clock_timestamp()) ELSE paid_at END,
      updated_at=clock_timestamp() WHERE id=p_id RETURNING paid_at INTO v_paid;
    PERFORM sobatnira.record_platform_audit(p_actor, 'INVOICE_UPDATED', i.tenant_id, i.factory_id, p_reason,
      jsonb_build_object('invoiceId', p_id, 'from', i.status, 'to', v_to)
      || CASE WHEN v_amount THEN jsonb_build_object('amountFrom', i.amount::text, 'amountTo', p_amount::text) ELSE '{}'::jsonb END
      || CASE WHEN v_to='PAID' AND i.status<>'PAID' THEN jsonb_build_object('paidAt', v_paid) ELSE '{}'::jsonb END);
  END IF;
  RETURN sobatnira.platform_request_remember(p_key, p_actor, 'platform_update_invoice', p_hash,
    jsonb_build_object('ok', true, 'status', v_to, 'changed', v_to <> i.status OR v_amount OR v_note));
END
$$;

-- Settings are integers in a closed key set; every key is seeded by 048/053, the upsert only covers a deleted row.
CREATE FUNCTION sobatnira.platform_set_setting(p_actor uuid, p_key uuid, p_hash text, p_setting text, p_value jsonb,
  p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_done jsonb := sobatnira.platform_request_replay(p_key, p_actor, 'platform_set_setting', p_hash);
  v_min int;
  v_max int;
  v_old jsonb;
  v_changed boolean;
BEGIN
  IF v_done IS NOT NULL THEN RETURN v_done; END IF;
  SELECT r.lo, r.hi INTO v_min, v_max FROM (VALUES ('inactive_factory_days', 1, 90), ('photos_per_note_alarm', 1, 20),
    ('stuck_job_minutes', 1, 240), ('quota_warning_percent', 50, 99)) r(k, lo, hi) WHERE r.k=p_setting;
  IF NOT FOUND OR jsonb_typeof(p_value) IS DISTINCT FROM 'number' OR (p_value #>> '{}') !~ '^[0-9]{1,9}$'
    OR (p_value #>> '{}')::int NOT BETWEEN v_min AND v_max THEN
    RETURN jsonb_build_object('error', 'INVALID_SETTING');
  END IF;
  SELECT value INTO v_old FROM sobatnira.platform_settings WHERE key=p_setting FOR UPDATE;
  v_changed := v_old IS DISTINCT FROM p_value;
  IF v_changed THEN
    INSERT INTO sobatnira.platform_settings(key, value, updated_at, updated_by)
    VALUES (p_setting, p_value, clock_timestamp(), p_actor)
    ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=EXCLUDED.updated_at, updated_by=EXCLUDED.updated_by;
    PERFORM sobatnira.record_platform_audit(p_actor, 'SETTING_SET', NULL, NULL, p_reason,
      jsonb_build_object('key', p_setting, 'from', v_old, 'to', p_value));
  END IF;
  RETURN sobatnira.platform_request_remember(p_key, p_actor, 'platform_set_setting', p_hash,
    jsonb_build_object('ok', true, 'key', p_setting, 'value', p_value, 'changed', v_changed));
END
$$;

-- Returns the number of new alerts. A threshold counts as reached when used*100 >= quota*threshold; plans with a
-- zero quota (AI reports switched off) raise no alerts. Overage rows are upserted, so a rollup that raises the
-- count updates the amount.
CREATE FUNCTION sobatnira.platform_quota_evaluate(p_month date)
RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_month date := date_trunc('month', p_month::timestamp)::date;
  v_pct int := COALESCE(sobatnira.platform_setting_int('quota_warning_percent'), 80);
  v_n int;
BEGIN
  PERFORM pg_advisory_xact_lock(1397637710, 53);
  INSERT INTO sobatnira.quota_alerts(factory_id, period, kind, threshold, used, quota)
  SELECT q.factory_id, v_month, k.kind, th.t, k.used, k.quota
  FROM sobatnira.platform_quota_rows(v_month, NULL, NULL) q
  CROSS JOIN LATERAL (VALUES ('NOTE', q.notes_used, q.note_quota),
    ('AI_REPORT', q.ai_used, (q.item->'aiReports'->>'quota')::int)) k(kind, used, quota)
  CROSS JOIN (VALUES (v_pct), (100)) th(t)
  WHERE q.plan_id IS NOT NULL AND k.quota > 0 AND k.used * 100 >= k.quota * th.t
  ON CONFLICT (factory_id, period, kind, threshold) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  INSERT INTO sobatnira.overage_records(factory_id, period, plan_id, note_quota, notes_used, overage_notes,
    overage_note_price, amount)
  SELECT q.factory_id, v_month, q.plan_id, q.note_quota, q.notes_used, q.notes_used - q.note_quota, q.overage_note_price,
    (q.notes_used - q.note_quota) * q.overage_note_price
  FROM sobatnira.platform_quota_rows(v_month, NULL, NULL) q WHERE q.plan_id IS NOT NULL AND q.notes_used > q.note_quota
  ON CONFLICT (factory_id, period) DO UPDATE SET plan_id=EXCLUDED.plan_id, note_quota=EXCLUDED.note_quota,
    notes_used=EXCLUDED.notes_used, overage_notes=EXCLUDED.overage_notes,
    overage_note_price=EXCLUDED.overage_note_price, amount=EXCLUDED.amount, updated_at=clock_timestamp();
  RETURN v_n;
END
$$;

REVOKE ALL ON FUNCTION sobatnira.platform_quota_rows(date,uuid,uuid), sobatnira.platform_plans(),
  sobatnira.platform_quota(date), sobatnira.factory_quota(uuid,uuid,date), sobatnira.ai_report_quota_left(uuid,uuid),
  sobatnira.platform_invoices(date,uuid), sobatnira.platform_settings_list(),
  sobatnira.platform_save_plan(uuid,uuid,text,uuid,text,text,int,int,numeric,numeric,boolean,text),
  sobatnira.platform_subscribe_factory(uuid,uuid,text,uuid,uuid,text,date,date,text),
  sobatnira.platform_create_invoice(uuid,uuid,text,uuid,date,numeric,text,text),
  sobatnira.platform_update_invoice(uuid,uuid,text,uuid,text,numeric,text,timestamptz,text),
  sobatnira.platform_set_setting(uuid,uuid,text,text,jsonb,text), sobatnira.platform_quota_evaluate(date)
  FROM PUBLIC,anon,authenticated;
DO $grants$
BEGIN
  IF to_regrole('sobatnira_app') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION sobatnira.platform_plans(),
      sobatnira.platform_quota(date), sobatnira.factory_quota(uuid,uuid,date), sobatnira.ai_report_quota_left(uuid,uuid),
      sobatnira.platform_invoices(date,uuid), sobatnira.platform_settings_list(),
      sobatnira.platform_save_plan(uuid,uuid,text,uuid,text,text,int,int,numeric,numeric,boolean,text),
      sobatnira.platform_subscribe_factory(uuid,uuid,text,uuid,uuid,text,date,date,text),
      sobatnira.platform_create_invoice(uuid,uuid,text,uuid,date,numeric,text,text),
      sobatnira.platform_update_invoice(uuid,uuid,text,uuid,text,numeric,text,timestamptz,text),
      sobatnira.platform_set_setting(uuid,uuid,text,text,jsonb,text), sobatnira.platform_quota_evaluate(date)
      TO sobatnira_app;
  END IF;
END
$grants$;
