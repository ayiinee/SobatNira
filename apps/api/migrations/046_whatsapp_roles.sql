-- WhatsApp for admins and owners: linked numbers, factory news, outgoing messages and requests.
CREATE TABLE sobatnira.whatsapp_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  factory_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users (id),
  phone_digest text NOT NULL CHECK (phone_digest ~ '^[0-9a-f]{64}$'),
  phone_sealed text NOT NULL,
  code_digest text NOT NULL CHECK (code_digest ~ '^[0-9a-f]{64}$'),
  code_expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  bound_at timestamptz,
  revoked_at timestamptz,
  chosen_at timestamptz,
  muted text[] NOT NULL DEFAULT '{}' CHECK (muted <@
    ARRAY['TRUCK_IN','COOKING','LOT_DONE','NOTE_OLD','CANE_WAITING','NO_REPORT','SUMMARY']),
  quiet_start time DEFAULT '22:30',
  quiet_end time DEFAULT '05:30',
  last_news_at timestamptz,
  CHECK ((quiet_start IS NULL AND quiet_end IS NULL) OR
    (quiet_start IS NOT NULL AND quiet_end IS NOT NULL AND quiet_start <> quiet_end)),
  UNIQUE (tenant_id, factory_id, id),
  FOREIGN KEY (tenant_id, factory_id) REFERENCES sobatnira.factories (tenant_id, id)
);
CREATE UNIQUE INDEX whatsapp_links_one_per_member ON sobatnira.whatsapp_links (factory_id, user_id)
  WHERE bound_at IS NOT NULL AND revoked_at IS NULL;
CREATE INDEX whatsapp_links_phone ON sobatnira.whatsapp_links (phone_digest);

CREATE TABLE sobatnira.whatsapp_news (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  factory_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('TRUCK_IN','COOKING','LOT_DONE','NOTE_OLD','CANE_WAITING','NO_REPORT','SUMMARY')),
  dedupe_key text NOT NULL CHECK (length(dedupe_key) BETWEEN 1 AND 200),
  data jsonb NOT NULL,
  occurred_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (factory_id, kind, dedupe_key),
  UNIQUE (tenant_id, factory_id, id),
  FOREIGN KEY (tenant_id, factory_id) REFERENCES sobatnira.factories (tenant_id, id)
);

-- The state machine is the one of whatsapp_notices. operator_id names an operator_contacts row of the OCR track.
CREATE TABLE sobatnira.whatsapp_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  factory_id uuid NOT NULL,
  link_id uuid,
  operator_id uuid,
  kind text NOT NULL CHECK (kind IN ('NEWS','SUMMARY','REPLY','REQUEST','REQUEST_ANSWER','OPERATOR_REMINDER')),
  text text NOT NULL,
  context jsonb NOT NULL DEFAULT '{}',
  choices jsonb NOT NULL DEFAULT '[]',
  attachment jsonb,
  -- The question a reply belongs to; a repeated delivery of that question finds the same row.
  inbound_message_id text CHECK (length(inbound_message_id) BETWEEN 1 AND 255),
  status text NOT NULL DEFAULT 'QUEUED'
    CHECK (status IN ('QUEUED','SENDING','SENT','FAILED','CANCELLED','UNKNOWN_DELIVERY')),
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  claim_token uuid,
  dispatch_claim uuid,
  lease_until timestamptz,
  provider_message_id text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at timestamptz,
  CHECK (num_nonnulls(link_id, operator_id) = 1),
  UNIQUE (link_id, inbound_message_id),
  UNIQUE (tenant_id, factory_id, id),
  FOREIGN KEY (tenant_id, factory_id) REFERENCES sobatnira.factories (tenant_id, id),
  FOREIGN KEY (tenant_id, factory_id, link_id) REFERENCES sobatnira.whatsapp_links (tenant_id, factory_id, id)
);
CREATE INDEX whatsapp_messages_queue ON sobatnira.whatsapp_messages (available_at) WHERE status IN ('QUEUED','SENDING');
CREATE INDEX whatsapp_messages_receipt ON sobatnira.whatsapp_messages (provider_message_id);
CREATE INDEX whatsapp_messages_recent ON sobatnira.whatsapp_messages (link_id, created_at DESC);

CREATE TABLE sobatnira.whatsapp_deliveries (
  tenant_id uuid NOT NULL,
  factory_id uuid NOT NULL,
  link_id uuid NOT NULL,
  news_id uuid NOT NULL,
  message_id uuid,
  -- Muted by the receiver, or a summary replaced by a newer one.
  dropped_at timestamptz,
  PRIMARY KEY (link_id, news_id),
  FOREIGN KEY (tenant_id, factory_id, link_id) REFERENCES sobatnira.whatsapp_links (tenant_id, factory_id, id),
  FOREIGN KEY (tenant_id, factory_id, news_id) REFERENCES sobatnira.whatsapp_news (tenant_id, factory_id, id),
  FOREIGN KEY (tenant_id, factory_id, message_id) REFERENCES sobatnira.whatsapp_messages (tenant_id, factory_id, id)
);
CREATE INDEX whatsapp_deliveries_pending ON sobatnira.whatsapp_deliveries (link_id)
  WHERE message_id IS NULL AND dropped_at IS NULL;

CREATE TABLE sobatnira.whatsapp_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  factory_id uuid NOT NULL,
  link_id uuid NOT NULL,
  note text NOT NULL CHECK (length(note) BETWEEN 1 AND 500),
  context jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  answered_at timestamptz,
  answered_by uuid,
  answer text CHECK (length(answer) BETWEEN 1 AND 500),
  reminded_at timestamptz,
  FOREIGN KEY (tenant_id, factory_id, link_id) REFERENCES sobatnira.whatsapp_links (tenant_id, factory_id, id),
  FOREIGN KEY (tenant_id, factory_id, answered_by) REFERENCES sobatnira.whatsapp_links (tenant_id, factory_id, id)
);
CREATE INDEX whatsapp_requests_open ON sobatnira.whatsapp_requests (created_at)
  WHERE answered_at IS NULL AND reminded_at IS NULL;

-- Redacted questions nobody could answer, kept 30 days to find missing topics.
CREATE TABLE sobatnira.whatsapp_unanswered (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  factory_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('admin','owner')),
  question text NOT NULL CHECK (length(question) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id, factory_id) REFERENCES sobatnira.factories (tenant_id, id)
);
CREATE INDEX whatsapp_unanswered_age ON sobatnira.whatsapp_unanswered (created_at);

ALTER TABLE sobatnira.whatsapp_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE sobatnira.whatsapp_news ENABLE ROW LEVEL SECURITY;
ALTER TABLE sobatnira.whatsapp_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE sobatnira.whatsapp_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE sobatnira.whatsapp_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE sobatnira.whatsapp_unanswered ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sobatnira.whatsapp_links, sobatnira.whatsapp_news, sobatnira.whatsapp_messages,
  sobatnira.whatsapp_deliveries, sobatnira.whatsapp_requests, sobatnira.whatsapp_unanswered
FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION sobatnira.revoke_factory_employee_channels(
  p_tenant uuid,p_factory uuid,p_owner uuid,p_employee uuid
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NOT sobatnira.scope_actor(p_owner,p_factory) OR NOT EXISTS (
    SELECT 1 FROM sobatnira.factory_memberships fm
    JOIN sobatnira.tenant_memberships tm ON (tm.tenant_id,tm.user_id)=(fm.tenant_id,fm.user_id)
    JOIN sobatnira.factories f ON (f.tenant_id,f.id)=(fm.tenant_id,fm.factory_id)
    JOIN sobatnira.tenants t ON t.id=f.tenant_id
    WHERE (fm.tenant_id,fm.factory_id,fm.user_id)=(p_tenant,p_factory,p_owner)
      AND fm.role='owner' AND fm.is_active AND tm.is_active AND f.is_active AND t.is_active
  ) OR NOT EXISTS (
    SELECT 1 FROM sobatnira.factory_memberships
    WHERE (tenant_id,factory_id,user_id)=(p_tenant,p_factory,p_employee) AND role='admin' AND NOT is_active
  ) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Inactive employee and active owner required'; END IF;

  UPDATE sobatnira.owner_agent_sessions SET revoked_at=clock_timestamp()
    WHERE (tenant_id,factory_id,user_id)=(p_tenant,p_factory,p_employee) AND revoked_at IS NULL;
  UPDATE sobatnira.whatsapp_links SET revoked_at=clock_timestamp()
    WHERE (tenant_id,factory_id,user_id)=(p_tenant,p_factory,p_employee) AND revoked_at IS NULL;
  IF to_regclass('public.review_push_installations') IS NOT NULL THEN
    DELETE FROM public.review_push_installations WHERE (factory_id,user_id)=(p_factory,p_employee);
  END IF;
END
$$;
