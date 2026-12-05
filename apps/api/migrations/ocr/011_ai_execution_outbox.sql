-- This source journal is self-contained so the OCR runner can execute independently.
CREATE TABLE ai_execution_outbox (
  sequence_no bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  factory_id uuid NOT NULL,
  execution_id uuid NOT NULL,
  task_id uuid NOT NULL,
  correlation_id uuid NOT NULL,
  document_id uuid NOT NULL,
  source_record_id uuid NOT NULL,
  capability text NOT NULL,
  lifecycle_status text NOT NULL,
  event_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  attempt_number integer NOT NULL,
  duration_ms integer,
  error_code text,
  validation_status text,
  human_review_status text
);
ALTER TABLE ai_execution_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ai_execution_outbox FROM PUBLIC;

CREATE FUNCTION ai_capture_document_transition() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  doc uuid; revision uuid; factory uuid; task uuid; execution uuid; source_id uuid;
  capability_name text; state text; n integer:=0; error_name text; validation text; review text;
  inference_ms integer; observed timestamptz:=clock_timestamp(); event jsonb; vision_n integer:=0;
BEGIN
  CASE TG_TABLE_NAME
  WHEN 'document_jobs' THEN
    IF TG_OP='UPDATE' AND (NEW.status,NEW.attempts)=(OLD.status,OLD.attempts) THEN RETURN NEW; END IF;
    revision:=NEW.revision_id; task:=NEW.id; execution:=NEW.id; source_id:=NEW.id;
    capability_name:='ocr'; n:=NEW.attempts;
    state:=CASE NEW.status WHEN 'PROCESSING' THEN 'RUNNING' WHEN 'FAILED' THEN 'FAILED'
      WHEN 'COMPLETED' THEN 'SUCCEEDED' ELSE CASE WHEN n>0 THEN 'RETRYING' ELSE 'QUEUED' END END;
    IF state='SUCCEEDED' AND EXISTS (SELECT 1 FROM source_documents d JOIN document_revisions r
      ON r.document_id=d.id WHERE r.id=revision AND d.current_revision_id IS DISTINCT FROM revision) THEN state:='CANCELLED'; END IF;
    IF state='SUCCEEDED' THEN
      IF EXISTS (SELECT 1 FROM document_revisions WHERE id=revision AND processing_status IN
        ('NEEDS_CLARIFICATION','MANUAL_REVIEW_REQUIRED')) THEN
        state:='PENDING_REVIEW'; validation:='NEEDS_CLARIFICATION'; review:='REQUIRED';
      ELSE validation:='VERIFIED'; END IF;
    END IF;
  WHEN 'extraction_attempts' THEN
    SELECT revision_id INTO STRICT revision FROM document_jobs WHERE id=NEW.job_id;
    task:=NEW.job_id; execution:=NEW.id; source_id:=NEW.id; n:=NEW.attempt;
    capability_name:=CASE WHEN NEW.envelope IS NULL THEN 'ocr_upstream'
      WHEN NEW.envelope #>> '{processing,ocr_engine}'='PADDLEOCR' THEN 'paddle' ELSE 'ocr_fixture' END;
    error_name:=NEW.error_code; observed:=NEW.completed_at;
    IF (NEW.envelope #>> '{processing,infer_parse_duration_ms}') ~ '^[0-9]{1,8}$' THEN
      inference_ms:=least(86400000,(NEW.envelope #>> '{processing,infer_parse_duration_ms}')::integer);
    END IF;
    state:=CASE WHEN error_name IS NOT NULL OR NEW.envelope->>'status'='FAILED' THEN 'FAILED'
      WHEN NEW.envelope->>'status'='COMPLETED' THEN 'SUCCEEDED' ELSE 'PENDING_REVIEW' END;
    validation:=CASE state WHEN 'PENDING_REVIEW' THEN 'NEEDS_CLARIFICATION' WHEN 'FAILED' THEN 'UNAVAILABLE' END;
    IF state='PENDING_REVIEW' THEN review:='REQUIRED'; END IF;
  WHEN 'clarification_requests' THEN
    IF TG_OP='UPDATE' AND NEW.status=OLD.status THEN RETURN NEW; END IF;
    revision:=NEW.revision_id; task:=NEW.id; execution:=NEW.id; source_id:=NEW.id;
    capability_name:='clarification';
    state:=CASE NEW.status WHEN 'ANSWERED' THEN 'SUCCEEDED' WHEN 'OPEN' THEN 'PENDING_REVIEW' ELSE 'CANCELLED' END;
    review:=CASE NEW.status WHEN 'ANSWERED' THEN 'ANSWERED' WHEN 'OPEN' THEN 'REQUIRED' END;
  WHEN 'admin_review_tasks' THEN
    IF TG_OP='UPDATE' AND (NEW.status,NEW.revision_id)=(OLD.status,OLD.revision_id) THEN RETURN NEW; END IF;
    revision:=NEW.revision_id; task:=NEW.id; execution:=NEW.id; source_id:=NEW.id;
    capability_name:='review';
    state:=CASE NEW.status WHEN 'VALIDATED' THEN 'SUCCEEDED' WHEN 'SUPERSEDED' THEN 'CANCELLED' ELSE 'PENDING_REVIEW' END;
    review:=CASE NEW.status WHEN 'VALIDATED' THEN 'APPROVED' WHEN 'RETURNED_FOR_CORRECTION' THEN 'RETURNED'
      WHEN 'SUPERSEDED' THEN NULL ELSE 'REQUIRED' END;
  WHEN 'whatsapp_notices' THEN
    IF TG_OP='UPDATE' AND (NEW.status,NEW.attempts)=(OLD.status,OLD.attempts) THEN RETURN NEW; END IF;
    revision:=NEW.revision_id; task:=revision; execution:=NEW.id; source_id:=NEW.id;
    capability_name:='whatsapp_notice'; n:=NEW.attempts;
    state:=CASE NEW.status WHEN 'SENT' THEN 'SUCCEEDED' WHEN 'FAILED' THEN 'FAILED' WHEN 'SENDING' THEN 'RUNNING'
      WHEN 'CANCELLED' THEN 'CANCELLED' ELSE CASE WHEN n>0 THEN 'RETRYING' ELSE 'QUEUED' END END;
  WHEN 'review_push_deliveries' THEN
    IF TG_OP='UPDATE' AND (NEW.status,NEW.attempts)=(OLD.status,OLD.attempts) THEN RETURN NEW; END IF;
    SELECT revision_id INTO STRICT revision FROM admin_review_tasks WHERE id=NEW.task_id;
    task:=NEW.task_id;
    execution:=md5('fcm:'||task||':'||NEW.registration_id)::uuid; source_id:=task;
    capability_name:='fcm'; n:=NEW.attempts;
    state:=CASE NEW.status WHEN 'SENT' THEN 'SUCCEEDED' WHEN 'FAILED' THEN 'FAILED' WHEN 'SENDING' THEN 'RUNNING'
      WHEN 'SKIPPED' THEN 'CANCELLED' ELSE CASE WHEN n>0 THEN 'RETRYING' ELSE 'QUEUED' END END;
  WHEN 'whatsapp_inbound_messages' THEN
    IF NEW.event->>'message_type' IS DISTINCT FROM 'IMAGE' OR
       (NEW.outcome->>'revision_id') IS NULL OR (TG_OP='UPDATE' AND OLD.outcome IS NOT NULL) THEN RETURN NEW; END IF;
    revision:=(NEW.outcome->>'revision_id')::uuid; task:=revision; execution:=NEW.id; source_id:=NEW.id;
    capability_name:='capture'; state:='SUCCEEDED';
  END CASE;
  SELECT d.id,d.factory_id INTO doc,factory FROM document_revisions r JOIN source_documents d ON d.id=r.document_id
    WHERE r.id=revision;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF capability_name IN ('whatsapp_notice','fcm') AND state IN ('RETRYING','FAILED') THEN error_name:='DELIVERY_FAILED'; END IF;
  IF error_name IS NOT NULL AND error_name NOT IN ('OCR_UNAVAILABLE','OCR_TIMEOUT','OCR_INVALID_JSON',
    'INVALID_OCR_CONTRACT','OCR_RATE_LIMITED','OCR_REQUEST_REJECTED','OCR_LEASE_EXHAUSTED','DELIVERY_FAILED')
    THEN error_name:='EXECUTION_FAILED'; END IF;
  INSERT INTO ai_execution_outbox(factory_id,execution_id,task_id,correlation_id,document_id,
    source_record_id,capability,lifecycle_status,event_at,attempt_number,error_code,duration_ms,validation_status,human_review_status)
  VALUES(factory,execution,task,doc,doc,source_id,capability_name,state,observed,n,error_name,inference_ms,validation,review);
  IF TG_TABLE_NAME='extraction_attempts' THEN
   IF jsonb_typeof(NEW.envelope #> '{processing,vision_attempts}')='array' THEN
    FOR event IN SELECT value FROM jsonb_array_elements(NEW.envelope #> '{processing,vision_attempts}') LIMIT 3 LOOP
      vision_n:=vision_n+1;
      error_name:=event->>'error_code';
      IF error_name IS NOT NULL AND error_name NOT IN ('TIMEOUT','RATE_LIMITED','SERVICE_UNAVAILABLE',
        'HTTP_REJECTED','NETWORK_ERROR','INVALID_RESPONSE') THEN error_name:='INVALID_RESPONSE'; END IF;
      inference_ms:=NULL;
      IF (event->>'duration_ms') ~ '^[0-9]{1,8}$' THEN inference_ms:=least(86400000,(event->>'duration_ms')::integer); END IF;
      INSERT INTO ai_execution_outbox(factory_id,execution_id,task_id,correlation_id,document_id,
        source_record_id,capability,lifecycle_status,event_at,attempt_number,error_code,duration_ms,human_review_status)
      VALUES(factory,md5(source_id||':gemini:'||vision_n)::uuid,task,doc,doc,source_id,'gemini',
        CASE WHEN error_name IS NULL THEN 'SUCCEEDED' ELSE 'FAILED' END,observed,vision_n,error_name,inference_ms,'REQUIRED');
    END LOOP;
   END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER ai_capture_job AFTER INSERT OR UPDATE OF status,attempts ON document_jobs
FOR EACH ROW EXECUTE FUNCTION ai_capture_document_transition();
CREATE TRIGGER ai_capture_attempt AFTER INSERT ON extraction_attempts
FOR EACH ROW EXECUTE FUNCTION ai_capture_document_transition();
CREATE TRIGGER ai_capture_clarification AFTER INSERT OR UPDATE OF status ON clarification_requests
FOR EACH ROW EXECUTE FUNCTION ai_capture_document_transition();
CREATE TRIGGER ai_capture_review AFTER INSERT OR UPDATE OF status,revision_id ON admin_review_tasks
FOR EACH ROW EXECUTE FUNCTION ai_capture_document_transition();
CREATE TRIGGER ai_capture_notice AFTER INSERT OR UPDATE OF status,attempts ON whatsapp_notices
FOR EACH ROW EXECUTE FUNCTION ai_capture_document_transition();
CREATE TRIGGER ai_capture_push AFTER INSERT OR UPDATE OF status,attempts ON review_push_deliveries
FOR EACH ROW EXECUTE FUNCTION ai_capture_document_transition();
CREATE TRIGGER ai_capture_inbound AFTER UPDATE OF outcome ON whatsapp_inbound_messages
FOR EACH ROW EXECUTE FUNCTION ai_capture_document_transition();
