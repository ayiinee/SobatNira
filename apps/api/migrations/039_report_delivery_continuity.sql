ALTER TABLE sobatnira.ai_execution_events DROP CONSTRAINT ai_execution_events_lifecycle_status_check;
ALTER TABLE sobatnira.ai_execution_events ADD CONSTRAINT ai_execution_events_lifecycle_status_check
  CHECK (lifecycle_status IN ('QUEUED','RUNNING','RETRYING','PENDING_REVIEW','SUCCEEDED','FAILED','CANCELLED','UNKNOWN_DELIVERY'));
ALTER TABLE sobatnira.ai_business_outbox DROP CONSTRAINT ai_execution_events_lifecycle_status_check;
ALTER TABLE sobatnira.ai_business_outbox ADD CONSTRAINT ai_execution_events_lifecycle_status_check
  CHECK (lifecycle_status IN ('QUEUED','RUNNING','RETRYING','PENDING_REVIEW','SUCCEEDED','FAILED','CANCELLED','UNKNOWN_DELIVERY'));

ALTER TABLE sobatnira.report_export_notices DROP CONSTRAINT report_export_notices_status_check;
ALTER TABLE sobatnira.report_export_notices ADD CONSTRAINT report_export_notices_status_check
  CHECK (status IN ('QUEUED','PROCESSING','SENT','FAILED','UNKNOWN_DELIVERY'));
ALTER TABLE sobatnira.report_export_notices ADD COLUMN dispatch_claim uuid,
  ADD COLUMN dispatch_protocol smallint NOT NULL DEFAULT 1 CHECK (dispatch_protocol IN (1,2));

CREATE OR REPLACE FUNCTION sobatnira.ai_report_transition() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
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
    WHEN 'UNKNOWN_DELIVERY' THEN 'UNKNOWN_DELIVERY' WHEN 'PROCESSING' THEN 'RUNNING'
    WHEN 'QUEUED' THEN CASE WHEN NEW.attempts>0 THEN 'RETRYING' ELSE 'QUEUED' END ELSE 'FAILED' END;
  INSERT INTO sobatnira.ai_business_outbox(event_id,tenant_id,factory_id,execution_id,task_id,correlation_id,
    source_record_id,capability,lifecycle_status,event_at,attempt_number,error_code)
  VALUES(gen_random_uuid(),report.tenant_id,report.factory_id,exec_id,report.id,report.id,report.id,
    capability_name,event_status,clock_timestamp(),NEW.attempts,
    CASE WHEN event_status IN ('RETRYING','FAILED') THEN 'EXECUTION_FAILED'
      WHEN event_status='UNKNOWN_DELIVERY' THEN 'DELIVERY_FAILED' END);
  RETURN NEW;
END $$;

CREATE FUNCTION sobatnira.record_gemini_observation(p_job uuid,p_claim uuid,p_document uuid,p_revision uuid,p_request uuid,
  p_ordinal int,p_phase text,p_duration int,p_error text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF sobatnira.factory_isolation_active() AND (sobatnira.request_assertion()->>'kind') IS DISTINCT FROM 'media' THEN
    RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='OCR observation identity required';
  END IF;
  RETURN public.ai_record_gemini_observation(p_job,p_claim,p_document,p_revision,p_request,p_ordinal,p_phase,p_duration,p_error);
END $$;
REVOKE ALL ON FUNCTION sobatnira.record_gemini_observation(uuid,uuid,uuid,uuid,uuid,int,text,int,text)
FROM PUBLIC,anon,authenticated;
DO $roles$
BEGIN
  IF to_regrole('sobatnira_app') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION sobatnira.record_gemini_observation(uuid,uuid,uuid,uuid,uuid,int,text,int,text)
    TO sobatnira_app;
  END IF;
END
$roles$;

-- A late provider-start observation is evidence, but cannot reopen its completed attempt.
CREATE OR REPLACE FUNCTION sobatnira.ai_project_execution() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE preserve_terminal boolean;
BEGIN
  SELECT NEW.capability IN ('analytics','owner_query','openrouter','owner_openrouter','langflow','gemini')
    AND h.lifecycle_status IN ('SUCCEEDED','FAILED','CANCELLED') AND NEW.lifecycle_status IN ('RUNNING','QUEUED','RETRYING')
    INTO preserve_terminal FROM sobatnira.ai_execution_heads h WHERE h.execution_id=NEW.execution_id;
  INSERT INTO sobatnira.ai_execution_heads AS h
    (execution_id,tenant_id,factory_id,document_id,capability,started_at,latest_at,latest_event,lifecycle_status)
  VALUES(NEW.execution_id,NEW.tenant_id,NEW.factory_id,NEW.document_id,NEW.capability,
    NEW.event_at,NEW.event_at,NEW.event_no,NEW.lifecycle_status)
  ON CONFLICT(execution_id) DO UPDATE SET
    started_at=least(h.started_at,excluded.started_at),
    latest_at=CASE WHEN preserve_terminal THEN h.latest_at ELSE greatest(h.latest_at,excluded.latest_at) END,
    latest_event=CASE WHEN preserve_terminal IS NOT TRUE AND (excluded.latest_at,excluded.latest_event)>(h.latest_at,h.latest_event)
      THEN excluded.latest_event ELSE h.latest_event END,
    lifecycle_status=CASE WHEN preserve_terminal IS NOT TRUE AND (excluded.latest_at,excluded.latest_event)>(h.latest_at,h.latest_event)
      THEN excluded.lifecycle_status ELSE h.lifecycle_status END
  WHERE (h.tenant_id,h.factory_id,h.capability)=(excluded.tenant_id,excluded.factory_id,excluded.capability)
    AND h.document_id IS NOT DISTINCT FROM excluded.document_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Execution identity scope conflict' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
