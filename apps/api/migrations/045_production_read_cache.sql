-- Commit-coupled invalidation for masters, report summaries and owner insights.
ALTER TABLE sobatnira.catalog_cache_versions DROP CONSTRAINT catalog_cache_versions_catalog_check;
ALTER TABLE sobatnira.catalog_cache_versions ADD CONSTRAINT catalog_cache_versions_catalog_check
  CHECK(catalog IN ('suppliers','cane_types','production_reads'));

-- Trigger-only SECURITY DEFINER: runtime roles cannot alter cache generations directly.
CREATE FUNCTION sobatnira.bump_production_read_cache() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,sobatnira AS $$
DECLARE source text; tenants text; relation_name text;
BEGIN
  IF TG_OP='TRUNCATE' THEN
    UPDATE sobatnira.catalog_cache_versions SET generation=gen_random_uuid() WHERE catalog='production_reads';
    RETURN NULL;
  END IF;
  source := CASE TG_OP WHEN 'INSERT' THEN 'SELECT * FROM new_read_rows'
    WHEN 'DELETE' THEN 'SELECT * FROM old_read_rows'
    ELSE 'SELECT * FROM old_read_rows UNION ALL SELECT * FROM new_read_rows' END;
  IF TG_ARGV[0]='grades' THEN
    tenants := 'SELECT DISTINCT b.tenant_id FROM ('||source||') r JOIN sobatnira.production_batches b ON b.id=r.batch_id';
  ELSIF TG_ARGV[0]='revisions' THEN
    tenants := 'SELECT DISTINCT f.tenant_id FROM ('||source||') r JOIN public.source_documents d ON d.id=r.document_id JOIN sobatnira.factories f ON f.id=d.factory_id';
  ELSE
    tenants := 'SELECT DISTINCT tenant_id FROM ('||source||') r';
  END IF;
  EXECUTE 'INSERT INTO sobatnira.catalog_cache_versions(tenant_id,catalog) SELECT tenant_id,''production_reads'' FROM ('||tenants||') t '
    ||'ON CONFLICT(tenant_id,catalog) DO UPDATE SET generation=gen_random_uuid()';
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION sobatnira.bump_production_read_cache() FROM PUBLIC,anon,authenticated;

DO $$
DECLARE tab text; mode text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['factories','suppliers','lots','intake_records','milling_records',
    'stock_reconciliations','lot_closures','production_calculation_snapshots','production_batches',
    'batch_grade_results','lot_production_costs','juice_reservations','production_rework_reservations',
    'production_sugar_sources','owner_targets','production_master_versions'] LOOP
    mode := CASE WHEN tab='batch_grade_results' THEN 'grades' ELSE 'tenant' END;
    EXECUTE format('CREATE TRIGGER production_read_insert AFTER INSERT ON sobatnira.%I REFERENCING NEW TABLE AS new_read_rows FOR EACH STATEMENT EXECUTE FUNCTION sobatnira.bump_production_read_cache(%L)',tab,mode);
    EXECUTE format('CREATE TRIGGER production_read_update AFTER UPDATE ON sobatnira.%I REFERENCING OLD TABLE AS old_read_rows NEW TABLE AS new_read_rows FOR EACH STATEMENT EXECUTE FUNCTION sobatnira.bump_production_read_cache(%L)',tab,mode);
    EXECUTE format('CREATE TRIGGER production_read_delete AFTER DELETE ON sobatnira.%I REFERENCING OLD TABLE AS old_read_rows FOR EACH STATEMENT EXECUTE FUNCTION sobatnira.bump_production_read_cache(%L)',tab,mode);
    EXECUTE format('CREATE TRIGGER production_read_truncate AFTER TRUNCATE ON sobatnira.%I FOR EACH STATEMENT EXECUTE FUNCTION sobatnira.bump_production_read_cache(%L)',tab,mode);
  END LOOP;
END;
$$;
