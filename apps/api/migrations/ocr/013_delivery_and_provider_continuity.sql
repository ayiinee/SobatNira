ALTER TABLE whatsapp_notices DROP CONSTRAINT whatsapp_notices_status_check;
ALTER TABLE whatsapp_notices ADD CONSTRAINT whatsapp_notices_status_check
  CHECK (status IN ('QUEUED','SENDING','SENT','FAILED','CANCELLED','UNKNOWN_DELIVERY'));
ALTER TABLE whatsapp_notices ADD COLUMN dispatch_claim uuid,
  ADD COLUMN dispatch_protocol smallint NOT NULL DEFAULT 1 CHECK (dispatch_protocol IN (1,2));

ALTER TABLE review_push_deliveries DROP CONSTRAINT review_push_deliveries_status_check;
ALTER TABLE review_push_deliveries ADD CONSTRAINT review_push_deliveries_status_check
  CHECK (status IN ('QUEUED','SENDING','SENT','FAILED','SKIPPED','UNKNOWN_DELIVERY'));
ALTER TABLE review_push_deliveries ADD COLUMN dispatch_claim uuid,
  ADD COLUMN dispatch_protocol smallint NOT NULL DEFAULT 1 CHECK (dispatch_protocol IN (1,2)),
  ADD COLUMN provider_receipt text CHECK (provider_receipt IS NULL OR length(provider_receipt) BETWEEN 1 AND 255);

ALTER TABLE document_jobs ADD COLUMN execution_request_id uuid;

CREATE OR REPLACE FUNCTION ai_capture_document_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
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
    state:=CASE NEW.status WHEN 'SENT' THEN 'SUCCEEDED' WHEN 'UNKNOWN_DELIVERY' THEN 'UNKNOWN_DELIVERY'
      WHEN 'FAILED' THEN 'FAILED' WHEN 'SENDING' THEN 'RUNNING'
      WHEN 'CANCELLED' THEN 'CANCELLED' ELSE CASE WHEN n>0 THEN 'RETRYING' ELSE 'QUEUED' END END;
  WHEN 'review_push_deliveries' THEN
    IF TG_OP='UPDATE' AND (NEW.status,NEW.attempts)=(OLD.status,OLD.attempts) THEN RETURN NEW; END IF;
    SELECT revision_id INTO STRICT revision FROM admin_review_tasks WHERE id=NEW.task_id;
    task:=NEW.task_id;
    execution:=md5('fcm:'||task||':'||NEW.registration_id)::uuid; source_id:=task;
    capability_name:='fcm'; n:=NEW.attempts;
    state:=CASE NEW.status WHEN 'SENT' THEN 'SUCCEEDED' WHEN 'UNKNOWN_DELIVERY' THEN 'UNKNOWN_DELIVERY'
      WHEN 'FAILED' THEN 'FAILED' WHEN 'SENDING' THEN 'RUNNING'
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
  IF capability_name IN ('whatsapp_notice','fcm') AND state IN ('RETRYING','FAILED','UNKNOWN_DELIVERY') THEN error_name:='DELIVERY_FAILED'; END IF;
  IF error_name IS NOT NULL AND error_name NOT IN ('OCR_UNAVAILABLE','OCR_TIMEOUT','OCR_INVALID_JSON',
    'INVALID_OCR_CONTRACT','OCR_RATE_LIMITED','OCR_REQUEST_REJECTED','OCR_LEASE_EXHAUSTED','DELIVERY_FAILED')
    THEN error_name:='EXECUTION_FAILED'; END IF;
  INSERT INTO ai_execution_outbox(factory_id,execution_id,task_id,correlation_id,document_id,
    source_record_id,capability,lifecycle_status,event_at,attempt_number,error_code,duration_ms,validation_status,human_review_status)
  VALUES(factory,execution,task,doc,doc,source_id,capability_name,state,observed,n,error_name,inference_ms,validation,review);
  IF TG_TABLE_NAME='extraction_attempts' THEN
   IF NEW.envelope #>> '{processing,vision_checkpointed}' IS DISTINCT FROM 'true'
      AND jsonb_typeof(NEW.envelope #> '{processing,vision_attempts}')='array' THEN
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

CREATE FUNCTION ai_record_gemini_observation(p_job uuid,p_claim uuid,p_document uuid,p_revision uuid,p_request uuid,
  p_ordinal int,p_phase text,p_duration int,p_error text) RETURNS boolean
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE factory uuid; execution uuid; event uuid; state text; previous record;
BEGIN
  IF p_ordinal IS NULL OR p_ordinal NOT BETWEEN 1 AND 3 OR p_phase IS NULL OR p_phase NOT IN ('start','finish')
     OR (p_phase='start' AND (p_duration IS NOT NULL OR p_error IS NOT NULL))
     OR (p_phase='finish' AND (p_duration IS NULL OR p_duration NOT BETWEEN 0 AND 60000))
     OR (p_error IS NOT NULL AND p_error NOT IN ('TIMEOUT','RATE_LIMITED','SERVICE_UNAVAILABLE',
       'HTTP_REJECTED','NETWORK_ERROR','INVALID_RESPONSE')) THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Invalid OCR provider observation';
  END IF;
  SELECT d.factory_id INTO factory FROM document_jobs j JOIN document_revisions r ON r.id=j.revision_id
  JOIN source_documents d ON (d.id,d.current_revision_id)=(r.document_id,r.id)
  WHERE (j.id,j.claim_token,d.id,r.id)=(p_job,p_claim,p_document,p_revision)
    AND j.execution_request_id=p_request
    AND j.status='PROCESSING' AND j.lease_until>clock_timestamp() FOR SHARE OF j,d;
  IF NOT FOUND THEN RETURN false; END IF;
  execution:=md5(p_request||':gemini:'||p_ordinal)::uuid;
  event:=md5(execution||':'||p_phase)::uuid;
  state:=CASE WHEN p_phase='start' THEN 'RUNNING' WHEN p_error IS NULL THEN 'SUCCEEDED' ELSE 'FAILED' END;
  PERFORM pg_advisory_xact_lock(hashtextextended('gemini-observation:'||execution,0));
  SELECT o.lifecycle_status,o.duration_ms,o.error_code INTO previous FROM ai_execution_outbox o WHERE o.event_id=event;
  IF NOT FOUND AND to_regclass('sobatnira.ai_execution_events') IS NOT NULL THEN
    SELECT e.lifecycle_status,e.duration_ms,e.error_code INTO previous FROM sobatnira.ai_execution_events e WHERE e.event_id=event;
  END IF;
  IF FOUND THEN
    IF (previous.lifecycle_status,previous.duration_ms,previous.error_code) IS DISTINCT FROM (state,p_duration,p_error) THEN
      RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Gemini observation ID reused with different payload';
    END IF;
    RETURN true;
  END IF;
  INSERT INTO ai_execution_outbox(event_id,factory_id,execution_id,task_id,correlation_id,document_id,
    source_record_id,capability,lifecycle_status,attempt_number,error_code,duration_ms,human_review_status)
  VALUES(event,factory,execution,p_job,p_document,p_document,p_request,'gemini',state,p_ordinal,p_error,p_duration,'REQUIRED')
  ON CONFLICT(event_id) DO NOTHING;
  RETURN true;
END $$;

DO $paths$
DECLARE source_schema text:=current_schema();
BEGIN
  EXECUTE format('ALTER FUNCTION %I.ai_capture_document_transition() SET search_path TO pg_catalog,%I,pg_temp',
    source_schema,source_schema);
  EXECUTE format('ALTER FUNCTION %I.ai_record_gemini_observation(uuid,uuid,uuid,uuid,uuid,int,text,int,text) SET search_path TO pg_catalog,%I,pg_temp',
    source_schema,source_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.ai_record_gemini_observation(uuid,uuid,uuid,uuid,uuid,int,text,int,text) FROM PUBLIC',source_schema);
  IF source_schema='public' AND to_regrole('sobatnira_ocr') IS NOT NULL THEN
    GRANT UPDATE (execution_request_id) ON public.document_jobs TO sobatnira_ocr;
  END IF;
END
$paths$;
