-- A photo that shows a page already in the system becomes the next version of that page.
-- The photo keeps its message and file, so its submission and revisions move with their references.
DO $cascade$
DECLARE c record;
BEGIN
  FOR c IN SELECT k.conrelid::regclass AS relation,k.conname AS name,pg_get_constraintdef(k.oid) AS definition
    FROM pg_constraint k WHERE k.contype='f' AND k.confupdtype='a' AND array_length(k.conkey,1)=2
      AND k.conrelid IN ('document_revisions'::regclass,'admin_review_tasks'::regclass,'audit_events'::regclass)
      AND k.confrelid IN ('document_submissions'::regclass,'document_revisions'::regclass)
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I',c.relation,c.name);
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s ON UPDATE CASCADE',c.relation,c.name,c.definition);
  END LOOP;
END $cascade$;

-- Returns the photo's new version, or NULL when the page is being read or already has a newer photo.
CREATE FUNCTION attach_photo_to_sheet(p_revision uuid,p_target uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
DECLARE source record; target record; moved record; top integer; latest integer;
BEGIN
  IF to_regprocedure('sobatnira.factory_isolation_active()') IS NOT NULL THEN
    IF sobatnira.factory_isolation_active() AND (sobatnira.request_assertion()->>'kind') IS DISTINCT FROM 'ocr_worker' THEN
      RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='OCR worker identity required';
    END IF;
  END IF;
  SELECT d.id,d.factory_id,r.submission_id,m.id AS message_id,(m.event->>'provider_timestamp')::timestamptz AS sent_at INTO source
    FROM document_revisions r JOIN source_documents d ON d.id=r.document_id AND d.current_revision_id=r.id
    JOIN document_submissions s ON s.id=r.submission_id JOIN whatsapp_inbound_messages m ON m.id=s.inbound_message_id
    WHERE r.id=p_revision AND r.processing_status='PROCESSING' FOR UPDATE OF d;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM document_submissions WHERE document_id=source.id AND id<>source.submission_id) THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Photo is not being read on its own document';
  END IF;
  SELECT d.id,d.factory_id,d.document_type,d.current_revision_id INTO target FROM source_documents d WHERE d.id=p_target FOR UPDATE;
  IF NOT FOUND OR target.id=source.id OR target.factory_id<>source.factory_id OR target.document_type<>'PRODUCTION_NOTE' THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Page is not a production note of this factory';
  END IF;
  IF EXISTS (SELECT 1 FROM document_revisions WHERE id=target.current_revision_id AND processing_status IN ('QUEUED','PROCESSING'))
    OR EXISTS (SELECT 1 FROM document_submissions s JOIN whatsapp_inbound_messages m ON m.id=s.inbound_message_id
      WHERE s.document_id=target.id AND (m.event->>'provider_timestamp')::timestamptz>source.sent_at) THEN RETURN NULL; END IF;

  SELECT max(version) INTO top FROM document_revisions WHERE document_id=target.id;
  UPDATE source_documents SET current_revision_id=NULL WHERE id=source.id;
  FOR moved IN SELECT id,version FROM document_revisions WHERE document_id=source.id ORDER BY version DESC LOOP
    UPDATE document_revisions SET version=top+moved.version WHERE id=moved.id;
  END LOOP;
  UPDATE document_submissions SET document_id=target.id WHERE id=source.submission_id;
  UPDATE document_revisions SET parent_revision_id=target.current_revision_id
    WHERE submission_id=source.submission_id AND parent_revision_id IS NULL;
  UPDATE clarification_requests SET status='CLOSED' WHERE revision_id=target.current_revision_id AND status='OPEN';
  UPDATE admin_review_tasks SET status='SUPERSEDED' WHERE document_id=target.id
    AND status IN ('PENDING_VALIDATION','MANUAL_REVIEW_REQUIRED');
  UPDATE source_documents SET current_revision_id=p_revision WHERE id=target.id;
  UPDATE whatsapp_inbound_messages SET outcome=outcome || jsonb_build_object('document_id',target.id) WHERE id=source.message_id;
  INSERT INTO audit_events (document_id,revision_id,action,details)
    VALUES (target.id,p_revision,'PHOTO_ATTACHED',jsonb_build_object('source_document_id',source.id));
  SELECT version INTO latest FROM document_revisions WHERE id=p_revision;
  RETURN latest;
END $$;

DO $permissions$
DECLARE s text:=current_schema();
BEGIN
  EXECUTE format('REVOKE ALL ON FUNCTION %I.attach_photo_to_sheet(uuid,uuid) FROM PUBLIC',s);
  EXECUTE format('ALTER FUNCTION %I.attach_photo_to_sheet(uuid,uuid) SET search_path TO pg_catalog,%I,pg_temp',s,s);
  IF s='public' AND to_regrole('sobatnira_ocr') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION public.attach_photo_to_sheet(uuid,uuid) TO sobatnira_ocr;
  END IF;
END
$permissions$;
