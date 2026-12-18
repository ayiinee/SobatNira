-- Platform revenue (Fase 5 Overview): MRR, paying tenants, logo churn and NRR per Jakarta month, plus gross margin per
-- tenant for the last month. Same rules as 051/053: definer functions only, schema-qualified names, money as text.

-- Internal helper (no runtime grant): paying factories for a Jakarta month with their plan price.
-- Keep in step with platform_quota_rows (053): same reference date (today for the current month, the last day of the
-- month otherwise) and the same date-window rule for the running subscription (newest created_at wins an overlap).
-- A factory pays when that row is not TRIAL and both the factory and its tenant are active (current flags, not history).
-- shortcut: a TRIAL row closed by a plan switch becomes ENDED and counts as paying for its old window; add a
-- was_trial marker on factory_subscriptions if trials need to stay out of past months.
CREATE FUNCTION sobatnira.platform_paying_factories(p_month date)
RETURNS TABLE(tenant_id uuid, factory_id uuid, monthly_price numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  WITH d AS (
    SELECT CASE WHEN m = date_trunc('month', now() AT TIME ZONE 'Asia/Jakarta')::date
        THEN (now() AT TIME ZONE 'Asia/Jakarta')::date ELSE (m + interval '1 month')::date - 1 END ref
    FROM (SELECT date_trunc('month', p_month::timestamp)::date m) x
  )
  SELECT f.tenant_id, f.id, s.monthly_price
  FROM d CROSS JOIN sobatnira.factories f JOIN sobatnira.tenants t ON t.id=f.tenant_id
  JOIN LATERAL (
    SELECT x.status, p.monthly_price
    FROM sobatnira.factory_subscriptions x JOIN sobatnira.plans p ON p.id=x.plan_id
    WHERE x.factory_id=f.id AND (x.status IN ('TRIAL','ACTIVE') OR (x.status='ENDED' AND x.ends_on IS NOT NULL))
      AND x.starts_on <= d.ref
      AND (x.ends_on IS NULL OR x.ends_on >= d.ref)
    ORDER BY x.created_at DESC LIMIT 1) s ON true
  WHERE f.is_active AND t.is_active AND s.status <> 'TRIAL';
$$;

-- Months run from p_from to p_to (any day of each month). Logo churn and NRR compare with the month before; both are
-- NULL when that month had no paying tenant (NRR also when its MRR was 0). Tenant rows are for p_to's month: MRR,
-- ISSUED+PAID invoices, and variable cost from platform_costs (same numbers as the Biaya screen).
CREATE FUNCTION sobatnira.platform_revenue(p_from date, p_to date)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  WITH r AS (
    SELECT date_trunc('month', p_from::timestamp)::date m0, date_trunc('month', p_to::timestamp)::date m1
  ), pt AS (
    SELECT g.m::date m, p.tenant_id, sum(p.monthly_price) mrr
    FROM r CROSS JOIN generate_series((r.m0 - interval '1 month')::timestamp, r.m1::timestamp, interval '1 month') g(m)
    CROSS JOIN LATERAL sobatnira.platform_paying_factories(g.m::date) p
    GROUP BY 1, 2
  ), mo AS (
    SELECT g.m::date m, (g.m - interval '1 month')::date pm
    FROM r CROSS JOIN generate_series(r.m0::timestamp, r.m1::timestamp, interval '1 month') g(m)
  ), ms AS (
    SELECT mo.m,
      COALESCE((SELECT sum(c.mrr) FROM pt c WHERE c.m=mo.m), 0) mrr,
      (SELECT count(*) FROM pt c WHERE c.m=mo.m) paying,
      (SELECT count(*) FROM pt p WHERE p.m=mo.pm) prev_n,
      (SELECT count(*) FROM pt p WHERE p.m=mo.pm
        AND NOT EXISTS (SELECT 1 FROM pt c WHERE c.m=mo.m AND c.tenant_id=p.tenant_id)) churned,
      (SELECT sum(p.mrr) FROM pt p WHERE p.m=mo.pm) prev_mrr,
      (SELECT COALESCE(sum(c.mrr), 0) FROM pt p JOIN pt c ON c.tenant_id=p.tenant_id AND c.m=mo.m WHERE p.m=mo.pm) kept_mrr
    FROM mo
  ), cost AS (
    SELECT (i->>'tenantId')::uuid tenant_id, sum((i->>'variableCost')::numeric) amount
    FROM jsonb_array_elements(sobatnira.platform_costs(NULL, p_to)->'items') i GROUP BY 1
  ), inv AS (
    SELECT i.tenant_id, sum(i.amount) amount FROM r JOIN sobatnira.invoices i ON i.period=r.m1
    WHERE i.status IN ('ISSUED','PAID') GROUP BY 1
  ), cur AS (
    SELECT pt.tenant_id, pt.mrr FROM r JOIN pt ON pt.m=r.m1
  ), tn AS (
    SELECT u.tenant_id, t.name, COALESCE(l.mrr, 0) mrr, COALESCE(v.amount, 0) invoiced, COALESCE(c.amount, 0) cost
    FROM (SELECT tenant_id FROM cur UNION SELECT tenant_id FROM inv UNION SELECT tenant_id FROM cost) u
    JOIN sobatnira.tenants t ON t.id=u.tenant_id
    LEFT JOIN cur l ON l.tenant_id=u.tenant_id LEFT JOIN inv v ON v.tenant_id=u.tenant_id
    LEFT JOIN cost c ON c.tenant_id=u.tenant_id
  )
  SELECT jsonb_build_object('currency', 'IDR',
    'months', COALESCE((SELECT jsonb_agg(jsonb_build_object('month', to_char(ms.m, 'YYYY-MM'),
        'mrr', ms.mrr::numeric(18,2)::text, 'payingTenants', ms.paying, 'churnedTenants', ms.churned,
        'logoChurn', (ms.churned::numeric / NULLIF(ms.prev_n, 0))::float8,
        'nrr', (ms.kept_mrr / NULLIF(ms.prev_mrr, 0))::float8) ORDER BY ms.m) FROM ms), '[]'::jsonb),
    'tenants', COALESCE((SELECT jsonb_agg(jsonb_build_object('tenantId', tn.tenant_id, 'tenantName', tn.name,
        'mrr', tn.mrr::numeric(18,2)::text, 'invoiced', tn.invoiced::numeric(18,2)::text,
        'variableCost', tn.cost::numeric(18,2)::text, 'grossMargin', (tn.invoiced - tn.cost)::numeric(18,2)::text)
        ORDER BY tn.name, tn.tenant_id) FROM tn), '[]'::jsonb));
$$;

REVOKE ALL ON FUNCTION sobatnira.platform_paying_factories(date), sobatnira.platform_revenue(date,date)
  FROM PUBLIC,anon,authenticated;
DO $grants$
BEGIN
  IF to_regrole('sobatnira_app') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION sobatnira.platform_revenue(date,date) TO sobatnira_app;
  END IF;
END
$grants$;
