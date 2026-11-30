CREATE TABLE sobatnira.ai_execution_events (
  event_no bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id uuid NOT NULL UNIQUE,
  tenant_id uuid NOT NULL,
  factory_id uuid NOT NULL,
  execution_id uuid NOT NULL,
  task_id uuid NOT NULL,
  correlation_id uuid NOT NULL,
  document_id uuid,
  source_record_id uuid NOT NULL,
  capability text NOT NULL CHECK (capability IN ('capture','ocr','ocr_upstream','ocr_fixture','paddle','gemini','clarification','review',
    'whatsapp_notice','fcm','owner_query','analytics','report','report_notice','openrouter','owner_openrouter')),
  lifecycle_status text NOT NULL CHECK (lifecycle_status IN ('QUEUED','RUNNING','RETRYING','PENDING_REVIEW',
    'SUCCEEDED','FAILED','CANCELLED')),
  event_at timestamptz NOT NULL,
  attempt_number integer NOT NULL CHECK (attempt_number >= 0),
  duration_ms integer CHECK (duration_ms BETWEEN 0 AND 86400000),
  error_code text CHECK (error_code IN ('OCR_UNAVAILABLE','OCR_TIMEOUT','OCR_INVALID_JSON','INVALID_OCR_CONTRACT',
    'OCR_RATE_LIMITED','OCR_REQUEST_REJECTED','OCR_LEASE_EXHAUSTED','TIMEOUT','RATE_LIMITED',
    'SERVICE_UNAVAILABLE','HTTP_REJECTED','NETWORK_ERROR','INVALID_RESPONSE','EXECUTION_FAILED','DELIVERY_FAILED')),
  validation_status text CHECK (validation_status IN ('VERIFIED','NEEDS_CLARIFICATION','UNAVAILABLE')),
  human_review_status text CHECK (human_review_status IN ('REQUIRED','APPROVED','RETURNED','ANSWERED'))
);
CREATE INDEX ai_execution_events_timeline ON sobatnira.ai_execution_events(tenant_id,factory_id,execution_id,event_no);
CREATE TABLE sobatnira.ai_execution_heads (
  execution_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  factory_id uuid NOT NULL,
  document_id uuid,
  capability text NOT NULL,
  started_at timestamptz NOT NULL,
  latest_at timestamptz NOT NULL,
  latest_event bigint NOT NULL REFERENCES sobatnira.ai_execution_events,
  lifecycle_status text NOT NULL
);
CREATE INDEX ai_execution_heads_page ON sobatnira.ai_execution_heads(tenant_id,factory_id,started_at DESC,execution_id DESC);
CREATE INDEX ai_execution_heads_document ON sobatnira.ai_execution_heads(tenant_id,factory_id,document_id,started_at DESC,execution_id DESC);
ALTER TABLE sobatnira.ai_execution_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE sobatnira.ai_execution_heads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sobatnira.ai_execution_events,sobatnira.ai_execution_heads FROM PUBLIC,anon,authenticated;

CREATE TABLE sobatnira.ai_business_outbox (LIKE sobatnira.ai_execution_events INCLUDING CONSTRAINTS);
ALTER TABLE sobatnira.ai_business_outbox ALTER COLUMN event_no ADD GENERATED ALWAYS AS IDENTITY;
ALTER TABLE sobatnira.ai_business_outbox ADD PRIMARY KEY(event_no), ADD UNIQUE(event_id);
ALTER TABLE sobatnira.ai_business_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sobatnira.ai_business_outbox FROM PUBLIC,anon,authenticated;

CREATE FUNCTION sobatnira.ai_reject_history_change() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'AI execution history is append-only' USING ERRCODE='55000';
END $$;
CREATE TRIGGER ai_execution_events_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON sobatnira.ai_execution_events
FOR EACH STATEMENT EXECUTE FUNCTION sobatnira.ai_reject_history_change();

CREATE FUNCTION sobatnira.ai_project_execution() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  INSERT INTO sobatnira.ai_execution_heads AS h
    (execution_id,tenant_id,factory_id,document_id,capability,started_at,latest_at,latest_event,lifecycle_status)
  VALUES(NEW.execution_id,NEW.tenant_id,NEW.factory_id,NEW.document_id,NEW.capability,
    NEW.event_at,NEW.event_at,NEW.event_no,NEW.lifecycle_status)
  ON CONFLICT(execution_id) DO UPDATE SET
    started_at=least(h.started_at,excluded.started_at),
    latest_at=greatest(h.latest_at,excluded.latest_at),
    latest_event=CASE WHEN (excluded.latest_at,excluded.latest_event)>(h.latest_at,h.latest_event)
      THEN excluded.latest_event ELSE h.latest_event END,
    lifecycle_status=CASE WHEN (excluded.latest_at,excluded.latest_event)>(h.latest_at,h.latest_event)
      THEN excluded.lifecycle_status ELSE h.lifecycle_status END
  WHERE (h.tenant_id,h.factory_id,h.capability)=(excluded.tenant_id,excluded.factory_id,excluded.capability)
    AND h.document_id IS NOT DISTINCT FROM excluded.document_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Execution identity scope conflict' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ai_project_execution AFTER INSERT ON sobatnira.ai_execution_events
FOR EACH ROW EXECUTE FUNCTION sobatnira.ai_project_execution();

CREATE FUNCTION sobatnira.ai_report_transition() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE report sobatnira.report_exports%ROWTYPE; capability_name text; exec_id uuid; event_status text;
BEGIN
  IF TG_OP='UPDATE' AND (OLD.status,OLD.attempts)=(NEW.status,NEW.attempts) THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME='report_exports' THEN
    report:=NEW;
    capability_name:='report';
    exec_id:=report.id;
  ELSE
    SELECT * INTO STRICT report FROM sobatnira.report_exports WHERE id=NEW.report_id;
    capability_name:='report_notice';
    exec_id:=md5('report-notice:'||report.id)::uuid;
  END IF;
  event_status:=CASE NEW.status WHEN 'READY' THEN 'SUCCEEDED' WHEN 'SENT' THEN 'SUCCEEDED'
    WHEN 'PROCESSING' THEN 'RUNNING' WHEN 'QUEUED' THEN CASE WHEN NEW.attempts>0 THEN 'RETRYING' ELSE 'QUEUED' END
    ELSE 'FAILED' END;
  INSERT INTO sobatnira.ai_business_outbox(event_id,tenant_id,factory_id,execution_id,task_id,correlation_id,
    source_record_id,capability,lifecycle_status,event_at,attempt_number,error_code)
  VALUES(gen_random_uuid(),report.tenant_id,report.factory_id,exec_id,report.id,report.id,report.id,
    capability_name,event_status,clock_timestamp(),NEW.attempts,
    CASE WHEN event_status IN ('RETRYING','FAILED') THEN 'EXECUTION_FAILED' END);
  RETURN NEW;
END $$;
CREATE TRIGGER ai_report_transition AFTER INSERT OR UPDATE OF status,attempts ON sobatnira.report_exports
FOR EACH ROW EXECUTE FUNCTION sobatnira.ai_report_transition();
CREATE TRIGGER ai_report_notice_transition AFTER INSERT OR UPDATE OF status,attempts ON sobatnira.report_export_notices
FOR EACH ROW EXECUTE FUNCTION sobatnira.ai_report_transition();
