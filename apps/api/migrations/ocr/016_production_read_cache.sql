-- Apply business migration 045 first. OCR extraction supplies chef/shift to insights.
CREATE TRIGGER production_read_insert AFTER INSERT ON public.document_revisions
REFERENCING NEW TABLE AS new_read_rows FOR EACH STATEMENT EXECUTE FUNCTION sobatnira.bump_production_read_cache('revisions');
CREATE TRIGGER production_read_update AFTER UPDATE ON public.document_revisions
REFERENCING OLD TABLE AS old_read_rows NEW TABLE AS new_read_rows FOR EACH STATEMENT EXECUTE FUNCTION sobatnira.bump_production_read_cache('revisions');
CREATE TRIGGER production_read_delete AFTER DELETE ON public.document_revisions
REFERENCING OLD TABLE AS old_read_rows FOR EACH STATEMENT EXECUTE FUNCTION sobatnira.bump_production_read_cache('revisions');
CREATE TRIGGER production_read_truncate AFTER TRUNCATE ON public.document_revisions
FOR EACH STATEMENT EXECUTE FUNCTION sobatnira.bump_production_read_cache('revisions');
