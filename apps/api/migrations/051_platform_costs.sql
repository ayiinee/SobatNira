-- Platform usage, variable cost and cost-rate functions. Usage reads the monthly rollup; cost is computed per event
-- from usage_events with the rate in force on the event's Jakarta date, so rates are never applied retroactively.
-- Same rules as 048-050: definer functions only, schema-qualified names.
CREATE FUNCTION sobatnira.platform_usage(p_factory uuid, p_month date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_month date := date_trunc('month', p_month)::date;
BEGIN
  RETURN jsonb_build_object(
    -- Last sweep of any factory: the rollup rewrites every row from p_since's month on each sweep.
    'capturedAt', (SELECT max(m.refreshed_at) FROM sobatnira.usage_monthly m),
    'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('factoryId', x.factory_id, 'factoryName', x.factory_name,
        'tenantId', x.tenant_id, 'tenantName', x.tenant_name, 'kind', x.kind, 'quantity', x.quantity, 'events', x.events)
        ORDER BY x.tenant_name, x.factory_name, x.kind)
      FROM (SELECT u.factory_id, f.name factory_name, u.tenant_id, t.name tenant_name, u.kind, u.quantity, u.events
        FROM sobatnira.usage_monthly u JOIN sobatnira.factories f ON f.id=u.factory_id
        JOIN sobatnira.tenants t ON t.id=u.tenant_id
        WHERE u.month=v_month AND (p_factory IS NULL OR u.factory_id=p_factory)) x), '[]'::jsonb),
    'trend', COALESCE((SELECT jsonb_agg(jsonb_build_object('month', to_char(y.month, 'YYYY-MM'), 'kind', y.kind,
        'quantity', y.quantity) ORDER BY y.month, y.kind)
      FROM (SELECT u.month, u.kind, sum(u.quantity) quantity FROM sobatnira.usage_monthly u
        WHERE u.month BETWEEN (v_month - interval '5 months')::date AND v_month
          AND (p_factory IS NULL OR u.factory_id=p_factory)
        GROUP BY u.month, u.kind) y), '[]'::jsonb));
END
$$;

CREATE FUNCTION sobatnira.platform_costs(p_tenant uuid, p_month date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_from timestamptz := date_trunc('month', p_month)::timestamp AT TIME ZONE 'Asia/Jakarta';
  v_to timestamptz := (date_trunc('month', p_month) + interval '1 month')::timestamp AT TIME ZONE 'Asia/Jakarta';
BEGIN
  RETURN (
    WITH ev AS (
      SELECT e.tenant_id, e.factory_id, e.kind, e.quantity, r.unit_cost
      FROM sobatnira.usage_events e
      LEFT JOIN LATERAL (SELECT c.unit_cost FROM sobatnira.cost_rates c
        WHERE c.kind=e.kind AND c.effective_from <= (e.occurred_at AT TIME ZONE 'Asia/Jakarta')::date
        ORDER BY c.effective_from DESC LIMIT 1) r ON true
      WHERE e.occurred_at >= v_from AND e.occurred_at < v_to AND (p_tenant IS NULL OR e.tenant_id=p_tenant)
    ), k AS (
      SELECT tenant_id, factory_id, kind, sum(quantity) quantity,
        CASE WHEN count(unit_cost) > 0 THEN sum(quantity * unit_cost) END cost,
        count(*) > count(unit_cost) missing
      FROM ev WHERE kind NOT IN ('NOTE_APPROVED','AI_REPORT') GROUP BY 1, 2, 3
    ), f AS (
      SELECT ev.tenant_id, ev.factory_id,
        COALESCE(sum(ev.quantity) FILTER (WHERE ev.kind='NOTE_APPROVED'), 0) notes
      FROM ev GROUP BY 1, 2
    ), items AS (
      SELECT t.name tenant_name, fa.name factory_name, f.tenant_id, f.factory_id, f.notes,
        COALESCE((SELECT sum(k.cost) FROM k WHERE k.factory_id=f.factory_id), 0) cost,
        (SELECT jsonb_agg(jsonb_build_object('kind', k.kind, 'quantity', k.quantity, 'cost', k.cost) ORDER BY k.kind)
          FROM k WHERE k.factory_id=f.factory_id) by_kind,
        (SELECT jsonb_agg(k.kind ORDER BY k.kind) FROM k WHERE k.factory_id=f.factory_id AND k.missing) missing
      FROM f JOIN sobatnira.factories fa ON fa.id=f.factory_id JOIN sobatnira.tenants t ON t.id=f.tenant_id
    )
    SELECT jsonb_build_object('currency', 'IDR',
      'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('tenantId', i.tenant_id, 'tenantName', i.tenant_name,
          'factoryId', i.factory_id, 'factoryName', i.factory_name, 'approvedNotes', i.notes, 'variableCost', i.cost,
          'costPerNote', CASE WHEN i.notes > 0 THEN i.cost / i.notes END,
          'byKind', COALESCE(i.by_kind, '[]'::jsonb), 'missingRates', COALESCE(i.missing, '[]'::jsonb))
          ORDER BY i.tenant_name, i.factory_name) FROM items i), '[]'::jsonb),
      'totals', jsonb_build_object('approvedNotes', COALESCE((SELECT sum(notes) FROM items), 0),
        'variableCost', COALESCE((SELECT sum(cost) FROM items), 0),
        'costPerNote', (SELECT CASE WHEN sum(notes) > 0 THEN sum(cost) / sum(notes) END FROM items),
        'missingRates', COALESCE((SELECT jsonb_agg(DISTINCT k.kind) FROM k WHERE k.missing), '[]'::jsonb)))
  );
END
$$;

CREATE FUNCTION sobatnira.platform_cost_rates()
RETURNS TABLE(kind text, unit_cost numeric, currency text, effective_from date, created_at timestamptz,
  created_by_email text, current boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  SELECT r.kind, r.unit_cost, r.currency, r.effective_from, r.created_at, u.email::text,
    r.effective_from = max(r.effective_from) FILTER (WHERE r.effective_from <= (now() AT TIME ZONE 'Asia/Jakarta')::date)
      OVER (PARTITION BY r.kind)
  FROM sobatnira.cost_rates r LEFT JOIN auth.users u ON u.id=r.created_by
  ORDER BY r.kind, r.effective_from DESC;
END
$$;

-- unique_violation (duplicate kind and date) and check_violation (unknown kind) propagate to the caller.
CREATE FUNCTION sobatnira.platform_set_cost_rate(p_actor uuid, p_kind text, p_unit_cost numeric,
  p_effective_from date, p_reason text)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  INSERT INTO sobatnira.cost_rates(kind, unit_cost, effective_from, created_by)
  VALUES (p_kind, p_unit_cost, p_effective_from, p_actor);
  PERFORM sobatnira.record_platform_audit(p_actor, 'COST_RATE_SET', NULL, NULL, p_reason,
    jsonb_build_object('kind', p_kind, 'unitCost', p_unit_cost::text, 'effectiveFrom', p_effective_from));
END
$$;

REVOKE ALL ON FUNCTION sobatnira.platform_usage(uuid,date), sobatnira.platform_costs(uuid,date),
  sobatnira.platform_cost_rates(), sobatnira.platform_set_cost_rate(uuid,text,numeric,date,text)
  FROM PUBLIC,anon,authenticated;
DO $grants$
BEGIN
  IF to_regrole('sobatnira_app') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION sobatnira.platform_usage(uuid,date), sobatnira.platform_costs(uuid,date),
      sobatnira.platform_cost_rates(), sobatnira.platform_set_cost_rate(uuid,text,numeric,date,text)
      TO sobatnira_app;
  END IF;
END
$grants$;
