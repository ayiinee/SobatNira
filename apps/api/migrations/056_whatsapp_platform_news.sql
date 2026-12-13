-- WhatsApp news for owners about plan quota alerts and support access. The scheduler reads them per factory.
ALTER TABLE sobatnira.whatsapp_news DROP CONSTRAINT whatsapp_news_kind_check;
ALTER TABLE sobatnira.whatsapp_news ADD CONSTRAINT whatsapp_news_kind_check CHECK (kind IN
  ('TRUCK_IN','COOKING','LOT_DONE','NOTE_OLD','CANE_WAITING','NO_REPORT','SUMMARY','QUOTA','SUPPORT'));
ALTER TABLE sobatnira.whatsapp_links DROP CONSTRAINT whatsapp_links_muted_check;
ALTER TABLE sobatnira.whatsapp_links ADD CONSTRAINT whatsapp_links_muted_check CHECK (muted <@
  ARRAY['TRUCK_IN','COOKING','LOT_DONE','NOTE_OLD','CANE_WAITING','NO_REPORT','SUMMARY','QUOTA','SUPPORT']);

CREATE INDEX platform_audit_events_support_view_idx ON sobatnira.platform_audit_events
  (target_factory_id, (metadata->>'grantId'), created_at) WHERE action = 'support.view';

-- Events up to now() that happened at or after p_since. Grants the owner made themselves are not news.
CREATE FUNCTION sobatnira.whatsapp_platform_news(p_factory uuid, p_since timestamptz)
RETURNS TABLE(kind text, dedupe_key text, data jsonb, occurred_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT 'QUOTA'::text, q.period::text || ':' || q.kind || ':' || q.threshold,
    jsonb_build_object('event', 'QUOTA', 'quotaKind', q.kind, 'threshold', q.threshold, 'used', q.used,
      'quota', q.quota, 'period', q.period::text), q.created_at
  FROM sobatnira.quota_alerts q
  WHERE q.factory_id = p_factory AND q.created_at >= p_since AND q.created_at <= now()
  UNION ALL
  SELECT 'SUPPORT', 'requested:' || r.id,
    jsonb_build_object('event', 'REQUESTED', 'reason', r.reason, 'expiresAt', r.expires_at), r.created_at
  FROM sobatnira.support_access_requests r
  WHERE r.factory_id = p_factory AND r.status = 'PENDING' AND r.expires_at > now()
    AND r.created_at >= p_since AND r.created_at <= now()
  UNION ALL
  SELECT 'SUPPORT', 'opened:' || f.grant_id,
    jsonb_build_object('event', 'OPENED', 'expiresAt', f.expires_at), f.created_at
  FROM (
    -- First view over all views of grants that can still matter, so a later view is never taken as the first.
    SELECT DISTINCT ON (g.id) g.id AS grant_id, g.expires_at, e.created_at
    FROM sobatnira.support_access_grants g
    JOIN sobatnira.platform_audit_events e ON e.action = 'support.view' AND e.target_factory_id = p_factory
      AND e.metadata->>'grantId' = g.id::text
    WHERE g.factory_id = p_factory AND g.expires_at >= p_since
    ORDER BY g.id, e.created_at, e.id
  ) f
  WHERE f.created_at >= p_since AND f.created_at <= now()
  UNION ALL
  SELECT 'SUPPORT', 'ended:' || g.id,
    jsonb_build_object('event', 'ENDED', 'revoked', g.revoked_at IS NOT NULL, 'views', (
      SELECT count(*)::int FROM sobatnira.platform_audit_events e
      WHERE e.action = 'support.view' AND e.target_factory_id = p_factory AND e.metadata->>'grantId' = g.id::text)),
    COALESCE(g.revoked_at, g.expires_at)
  FROM sobatnira.support_access_grants g
  WHERE g.factory_id = p_factory AND COALESCE(g.revoked_at, g.expires_at) BETWEEN p_since AND now()
    AND NOT EXISTS (SELECT 1 FROM sobatnira.support_access_grants n
      WHERE n.factory_id = p_factory AND n.id <> g.id AND n.starts_at = g.revoked_at);
$$;

REVOKE ALL ON FUNCTION sobatnira.whatsapp_platform_news(uuid,timestamptz) FROM PUBLIC,anon,authenticated;
DO $grants$
BEGIN
  IF to_regrole('sobatnira_app') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION sobatnira.whatsapp_platform_news(uuid,timestamptz) TO sobatnira_app;
  END IF;
END
$grants$;
