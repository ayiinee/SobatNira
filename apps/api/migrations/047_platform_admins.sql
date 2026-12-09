-- Platform (superadmin) access lives outside tenant/factory memberships.
CREATE TABLE sobatnira.platform_admins (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'superadmin' CHECK (role IN ('superadmin')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sobatnira.platform_audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id uuid NOT NULL REFERENCES sobatnira.platform_admins(user_id),
  action text NOT NULL CHECK (length(btrim(action)) BETWEEN 1 AND 100),
  target_tenant_id uuid REFERENCES sobatnira.tenants(id),
  target_factory_id uuid REFERENCES sobatnira.factories(id),
  reason text CHECK (reason IS NULL OR length(reason) <= 1000),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX platform_audit_events_created_idx ON sobatnira.platform_audit_events(created_at DESC);

ALTER TABLE sobatnira.platform_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE sobatnira.platform_audit_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sobatnira.platform_admins FROM PUBLIC, anon, authenticated;
REVOKE ALL ON sobatnira.platform_audit_events FROM PUBLIC, anon, authenticated;
