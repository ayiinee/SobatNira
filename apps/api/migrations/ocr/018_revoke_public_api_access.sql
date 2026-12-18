-- Supabase default privileges grant anon and authenticated directly, so the earlier REVOKE ... FROM PUBLIC left
-- these backend-only functions and the migration ledger reachable through PostgREST. The ledger keeps RLS off
-- because the cutover preflight requires unrestricted row visibility; like sobatnira._migrations it relies on ACLs.
DO $revoke$
DECLARE s text:=current_schema(); r text; signature text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    CONTINUE WHEN to_regrole(r) IS NULL;
    FOREACH signature IN ARRAY ARRAY['ai_capture_document_transition()',
      'ai_record_gemini_observation(uuid,uuid,uuid,uuid,uuid,int,text,int,text)',
      'assert_review_push_worker()','review_push_claim(uuid)','review_push_begin(text,uuid,uuid,uuid,uuid)',
      'review_push_finish(text,uuid,uuid,uuid,uuid,text,text)','review_push_revoke(text,uuid)',
      'attach_photo_to_sheet(uuid,uuid)']
    LOOP
      EXECUTE format('REVOKE ALL ON FUNCTION %I.%s FROM %I',s,signature,r);
    END LOOP;
    IF to_regclass(format('%I.sobatnira_migrations',s)) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON TABLE %I.sobatnira_migrations FROM %I',s,r);
    END IF;
  END LOOP;
END
$revoke$;
