CREATE TABLE sobatnira.ai_execution_ingest_issues (
  source text NOT NULL CHECK (source IN ('ocr','business')),
  event_id uuid NOT NULL,
  tenant_id uuid,
  factory_id uuid NOT NULL,
  execution_id uuid NOT NULL,
  state text NOT NULL CHECK (state IN ('RETRYING','DEAD_LETTER','RECOVERED')),
  attempts integer NOT NULL CHECK (attempts BETWEEN 0 AND 3),
  retry_at timestamptz,
  sqlstate text NOT NULL CHECK (sqlstate ~ '^[0-9A-Z]{5}$'),
  history jsonb NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (source,event_id)
);
ALTER TABLE sobatnira.ai_execution_ingest_issues ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sobatnira.ai_execution_ingest_issues FROM PUBLIC,anon,authenticated;
CREATE INDEX ai_execution_ingest_issues_scope ON sobatnira.ai_execution_ingest_issues(tenant_id,factory_id,state);

CREATE FUNCTION sobatnira.ai_ingest_payloads(p_source text,p_events jsonb) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  INSERT INTO sobatnira.ai_execution_events(event_id,tenant_id,factory_id,execution_id,task_id,correlation_id,
    document_id,source_record_id,capability,lifecycle_status,event_at,attempt_number,duration_ms,error_code,
    validation_status,human_review_status)
  SELECT r.event_id,r.tenant_id,r.factory_id,r.execution_id,r.task_id,r.correlation_id,r.document_id,r.source_record_id,
    r.capability,r.lifecycle_status,r.event_at,r.attempt_number,r.duration_ms,r.error_code,r.validation_status,r.human_review_status
  FROM jsonb_array_elements(p_events) WITH ORDINALITY AS e(payload,seq)
  CROSS JOIN LATERAL jsonb_populate_record(NULL::sobatnira.ai_execution_events,e.payload) r
  ORDER BY e.seq ON CONFLICT(event_id) DO NOTHING;
  IF p_source='ocr' THEN
    DELETE FROM public.ai_execution_outbox WHERE event_id IN (SELECT (value->>'event_id')::uuid FROM jsonb_array_elements(p_events));
  ELSE
    DELETE FROM sobatnira.ai_business_outbox WHERE event_id IN (SELECT (value->>'event_id')::uuid FROM jsonb_array_elements(p_events));
  END IF;
  UPDATE sobatnira.ai_execution_ingest_issues SET state='RECOVERED',retry_at=NULL,changed_at=clock_timestamp(),
    history=history||jsonb_build_array(jsonb_build_object('state','RECOVERED','at',clock_timestamp()))
  WHERE source=p_source AND state='RETRYING'
    AND event_id IN (SELECT (value->>'event_id')::uuid FROM jsonb_array_elements(p_events));
END $$;

CREATE FUNCTION sobatnira.ai_reject_conflicting_event() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE previous jsonb;
BEGIN
  SELECT to_jsonb(e)-ARRAY['event_no','event_at'] INTO previous
    FROM sobatnira.ai_execution_events e WHERE event_id=NEW.event_id;
  IF FOUND AND previous IS DISTINCT FROM to_jsonb(NEW)-ARRAY['event_no','event_at'] THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Execution event ID reused with different payload';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ai_execution_event_content BEFORE INSERT ON sobatnira.ai_execution_events
FOR EACH ROW EXECUTE FUNCTION sobatnira.ai_reject_conflicting_event();

CREATE FUNCTION sobatnira.ai_consume_ingest_batch(p_source text,p_events jsonb) RETURNS integer
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE event jsonb; code text; permanent boolean; n integer; final_state text; when_due timestamptz;
BEGIN
  IF p_events IS NULL THEN RETURN 0; END IF;
  BEGIN
    PERFORM sobatnira.ai_ingest_payloads(p_source,p_events);
    RETURN jsonb_array_length(p_events);
  EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available OR raise_exception THEN
    -- Split only when a selected item failed. Systemic transaction failures propagate to the poller.
    NULL;
  END;
  FOR event IN SELECT value FROM jsonb_array_elements(p_events) LOOP
    BEGIN
      PERFORM sobatnira.ai_ingest_payloads(p_source,jsonb_build_array(event));
    EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available OR raise_exception THEN
      GET STACKED DIAGNOSTICS code = RETURNED_SQLSTATE;
      permanent:=left(code,2) IN ('22','23');
      SELECT attempts INTO n FROM sobatnira.ai_execution_ingest_issues
      WHERE source=p_source AND event_id=(event->>'event_id')::uuid;
      n:=coalesce(n,0)+1;
      final_state:=CASE WHEN permanent OR n>=3 THEN 'DEAD_LETTER' ELSE 'RETRYING' END;
      when_due:=CASE WHEN final_state='RETRYING' THEN clock_timestamp()+make_interval(secs=>5*power(2,n-1)) END;
      INSERT INTO sobatnira.ai_execution_ingest_issues AS j(source,event_id,tenant_id,factory_id,execution_id,state,
        attempts,retry_at,sqlstate,history)
      VALUES(p_source,(event->>'event_id')::uuid,(event->>'tenant_id')::uuid,(event->>'factory_id')::uuid,
        (event->>'execution_id')::uuid,final_state,n,when_due,code,
        jsonb_build_array(jsonb_build_object('state',final_state,'code',code,'attempt',n,'at',clock_timestamp())))
      ON CONFLICT(source,event_id) DO UPDATE SET state=excluded.state,attempts=excluded.attempts,retry_at=excluded.retry_at,
        sqlstate=excluded.sqlstate,history=j.history||excluded.history,changed_at=clock_timestamp();
    END;
  END LOOP;
  RETURN jsonb_array_length(p_events);
END $$;

CREATE OR REPLACE FUNCTION sobatnira.collect_before_factory_scope(p_limit integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE ocr_events jsonb; business_events jsonb; ocr_count integer;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 250 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Invalid execution drain size';
  END IF;
  IF NOT pg_try_advisory_xact_lock(1397637710,3) THEN RETURN 0; END IF;
  SELECT jsonb_agg(to_jsonb(source) ORDER BY sequence_no) INTO ocr_events FROM (
    SELECT o.*,f.tenant_id FROM public.ai_execution_outbox o
    LEFT JOIN sobatnira.factories f ON f.id=o.factory_id
    LEFT JOIN sobatnira.ai_execution_ingest_issues j ON (j.source,j.event_id)=('ocr',o.event_id)
    WHERE j.state IS NULL OR (j.state='RETRYING' AND j.retry_at<=clock_timestamp())
    ORDER BY o.sequence_no LIMIT p_limit FOR UPDATE OF o SKIP LOCKED
  ) source;
  SELECT jsonb_agg(to_jsonb(source) ORDER BY event_no) INTO business_events FROM (
    SELECT o.* FROM sobatnira.ai_business_outbox o
    LEFT JOIN sobatnira.ai_execution_ingest_issues j ON (j.source,j.event_id)=('business',o.event_id)
    WHERE j.state IS NULL OR (j.state='RETRYING' AND j.retry_at<=clock_timestamp())
    ORDER BY o.event_no LIMIT p_limit FOR UPDATE OF o SKIP LOCKED
  ) source;
  ocr_count:=sobatnira.ai_consume_ingest_batch('ocr',ocr_events);
  RETURN ocr_count+sobatnira.ai_consume_ingest_batch('business',business_events);
END $$;

CREATE FUNCTION sobatnira.replay_ai_dead_letter(p_source text,p_event uuid) RETURNS boolean
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(1397637710,3);
  UPDATE sobatnira.ai_execution_ingest_issues SET state='RETRYING',attempts=0,retry_at=clock_timestamp(),
    changed_at=clock_timestamp(),history=history||jsonb_build_array(jsonb_build_object('state','REPLAY','at',clock_timestamp()))
  WHERE source=p_source AND event_id=p_event AND state='DEAD_LETTER';
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION sobatnira.ai_ingest_payloads(text,jsonb),sobatnira.ai_consume_ingest_batch(text,jsonb),
  sobatnira.replay_ai_dead_letter(text,uuid),sobatnira.ai_reject_conflicting_event() FROM PUBLIC,anon,authenticated;

CREATE FUNCTION sobatnira.record_ai_observation(p_event jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE e sobatnira.ai_business_outbox; previous jsonb; expected jsonb;
BEGIN
  e:=jsonb_populate_record(NULL::sobatnira.ai_business_outbox,p_event);
  IF sobatnira.factory_isolation_active() AND NOT sobatnira.scope_factory_pair(
    e.factory_id,e.tenant_id,ARRAY['adapter']::text[]) THEN
    RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Observation scope denied';
  END IF;
  IF e.event_id IS NULL OR e.capability NOT IN ('analytics','owner_query','openrouter','owner_openrouter','openclaw_help','langflow')
    OR e.lifecycle_status NOT IN ('RUNNING','SUCCEEDED','FAILED') THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Invalid observation identity';
  END IF;
  IF e.document_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.source_documents d WHERE (d.id,d.factory_id)=(e.document_id,e.factory_id)
  ) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Observation document scope conflicts with factory';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('ai-observation:'||e.event_id,0));
  SELECT to_jsonb(b)-ARRAY['event_no','event_at'] INTO previous FROM sobatnira.ai_business_outbox b WHERE b.event_id=e.event_id;
  IF NOT FOUND THEN
    SELECT to_jsonb(b)-ARRAY['event_no','event_at'] INTO previous FROM sobatnira.ai_execution_events b WHERE b.event_id=e.event_id;
  END IF;
  IF FOUND THEN
    expected:=to_jsonb(e)-ARRAY['event_no','event_at'];
    -- Deterministic template help measures each replay locally; retain the first timing.
    IF e.capability='openclaw_help' THEN
      expected:=expected-'duration_ms';
      previous:=previous-'duration_ms';
    END IF;
    IF previous IS DISTINCT FROM expected THEN
      RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Observation ID reused with different payload';
    END IF;
    RETURN;
  END IF;
  INSERT INTO sobatnira.ai_business_outbox(event_id,tenant_id,factory_id,execution_id,task_id,correlation_id,
    document_id,source_record_id,capability,lifecycle_status,event_at,attempt_number,duration_ms,error_code)
  VALUES(e.event_id,e.tenant_id,e.factory_id,e.execution_id,e.task_id,e.correlation_id,e.document_id,e.source_record_id,
    e.capability,e.lifecycle_status,e.event_at,e.attempt_number,e.duration_ms,e.error_code);
END $$;
REVOKE ALL ON FUNCTION sobatnira.record_ai_observation(jsonb) FROM PUBLIC,anon,authenticated;

DO $roles$
BEGIN
  IF to_regrole('sobatnira_app') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION sobatnira.record_ai_observation(jsonb) TO sobatnira_app;
  END IF;
  IF to_regrole('sobatnira_reporting') IS NOT NULL THEN
    GRANT SELECT ON sobatnira.ai_execution_ingest_issues TO sobatnira_reporting;
    CREATE POLICY authority_sobatnira_reporting ON sobatnira.ai_execution_ingest_issues
      FOR SELECT TO sobatnira_reporting USING (true);
    IF sobatnira.factory_isolation_active() THEN
      CREATE POLICY factory_isolation ON sobatnira.ai_execution_ingest_issues AS RESTRICTIVE TO sobatnira_reporting
        USING (sobatnira.scope_factory_pair(factory_id,tenant_id,ARRAY[]::text[]));
    END IF;
  END IF;
END
$roles$;
