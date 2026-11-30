-- The OCR runner supports an isolated schema in addition to its standard public namespace.
DO $authority$
DECLARE source_schema text := current_schema();
BEGIN
  EXECUTE format('ALTER FUNCTION %I.ai_capture_document_transition() SECURITY DEFINER',source_schema);
  EXECUTE format('ALTER FUNCTION %I.ai_capture_document_transition() SET search_path TO pg_catalog,%I,pg_temp',
    source_schema,source_schema);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.ai_capture_document_transition() FROM PUBLIC',source_schema);
END
$authority$;
