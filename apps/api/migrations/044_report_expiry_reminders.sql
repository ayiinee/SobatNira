CREATE TABLE sobatnira.report_expiry_reminder_views (
  report_id uuid NOT NULL REFERENCES sobatnira.report_exports(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  stage integer NOT NULL CHECK (stage IN (1,3,7)),
  shown_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (report_id,user_id,stage)
);
ALTER TABLE sobatnira.report_expiry_reminder_views ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sobatnira.report_expiry_reminder_views FROM PUBLIC,anon,authenticated;
CREATE POLICY reminder_actor ON sobatnira.report_expiry_reminder_views USING (
  NOT sobatnira.factory_isolation_active() OR
  EXISTS (SELECT 1 FROM sobatnira.report_exports r WHERE r.id=report_id
    AND r.requested_by=user_id AND sobatnira.scope_actor(user_id,r.factory_id))
);
DO $$
BEGIN
  IF to_regrole('sobatnira_app') IS NOT NULL THEN
    GRANT SELECT,INSERT ON sobatnira.report_expiry_reminder_views TO sobatnira_app;
  END IF;
END
$$;
