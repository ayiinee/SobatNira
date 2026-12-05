-- Fixed write operations for the application role. The deployment owner retains maintenance authority.
CREATE FUNCTION sobatnira.require_batch_actor(p_tenant uuid, p_factory uuid, p_actor uuid, p_admin_only boolean) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM sobatnira.factory_memberships fm
  JOIN sobatnira.tenant_memberships tm ON (tm.tenant_id,tm.user_id)=(fm.tenant_id,fm.user_id)
  JOIN sobatnira.factories f ON (f.tenant_id,f.id)=(fm.tenant_id,fm.factory_id)
  JOIN sobatnira.tenants t ON t.id=f.tenant_id
  WHERE (fm.tenant_id,fm.factory_id,fm.user_id)=(p_tenant,p_factory,p_actor)
    AND (fm.role='admin' OR (NOT p_admin_only AND fm.role='owner'))
    AND fm.is_active AND tm.is_active AND f.is_active AND t.is_active
  FOR SHARE OF fm,tm,f,t;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Missing active batch authority'; END IF;
END $$;

CREATE FUNCTION sobatnira.assert_batch_output(p_batch sobatnira.production_batches, p_grade text,
  p_weight numeric, p_verify_source boolean) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE note jsonb; selected_block jsonb; selected_row jsonb; n bigint;
BEGIN
  IF p_grade IS NULL OR p_grade !~ '^[A-Z0-9_-]{1,40}$' OR p_weight IS NULL
     OR p_weight <= 0 OR p_weight >= 'Infinity'::numeric
     OR p_weight IS DISTINCT FROM p_batch.physical_weight_kg THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='A batch requires one grade with the exact HASIL weight';
  END IF;
  IF NOT p_verify_source OR p_batch.source_document_id IS NULL THEN RETURN; END IF;

  -- Review and batch posting lock the same original document. The latest approved revision,
  -- rather than the latest upload, is authoritative here.
  PERFORM 1 FROM public.source_documents d
  WHERE (d.id,d.factory_id)=(p_batch.source_document_id,p_batch.factory_id) FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Batch source is outside the factory'; END IF;
  SELECT latest.extraction INTO note FROM sobatnira.milling_records m
  JOIN LATERAL (
    SELECT r.id,r.extraction FROM public.document_approvals a
    JOIN public.document_revisions r ON (r.id,r.document_id)=(a.revision_id,a.document_id)
    WHERE a.document_id=m.ocr_document_id ORDER BY r.version DESC LIMIT 1
  ) latest ON latest.id=p_batch.source_revision_id
  WHERE (m.tenant_id,m.factory_id,m.lot_id)=(p_batch.tenant_id,p_batch.factory_id,p_batch.lot_id)
    AND NOT m.is_synthetic AND (m.ocr_document_id,m.ocr_cane_label)=(p_batch.source_document_id,p_batch.source_block);
  IF jsonb_typeof(note->'cane_blocks') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Batch source revision is not approved for this lot and block';
  END IF;
  SELECT count(*), (jsonb_agg(block)->0) INTO n,selected_block FROM jsonb_array_elements(note->'cane_blocks') AS b(block)
  WHERE block#>>'{cane_label,status}'='READ' AND block#>>'{cane_label,normalized_value}'=p_batch.source_block;
  IF n<>1 OR jsonb_typeof(selected_block->'batches') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Batch source block is ambiguous';
  END IF;
  SELECT count(*), (jsonb_agg(row_value)->0) INTO n,selected_row
  FROM jsonb_array_elements(selected_block->'batches') AS b(row_value)
  WHERE row_value->>'row_reference'=p_batch.source_row;
  IF n<>1 OR (selected_row#>>'{output,grade,status}') IS DISTINCT FROM 'READ'
     OR jsonb_typeof(selected_row#>'{output,grade,normalized_value}') IS DISTINCT FROM 'string'
     OR (selected_row#>>'{output,hasil_kg,status}') IS DISTINCT FROM 'READ'
     OR (selected_row#>>'{output,hasil_kg,unit}') IS DISTINCT FROM 'kg'
     OR jsonb_typeof(selected_row#>'{output,hasil_kg,normalized_value}') IS DISTINCT FROM 'number'
     OR upper(btrim(selected_row#>>'{output,grade,normalized_value}')) IS DISTINCT FROM p_grade THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='GRADE and HASIL must reference one approved row';
  END IF;
  IF (selected_row#>>'{output,hasil_kg,normalized_value}')::numeric IS DISTINCT FROM p_weight THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Batch weight differs from approved HASIL';
  END IF;
END $$;

CREATE FUNCTION sobatnira.guard_final_batch_correction() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.status <> 'draft' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Final batch correction history is immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_final_batch_correction BEFORE UPDATE ON sobatnira.production_batch_corrections
FOR EACH ROW EXECUTE FUNCTION sobatnira.guard_final_batch_correction();

CREATE FUNCTION sobatnira.api_lock_batch(p_tenant uuid,p_factory uuid,p_id uuid,p_actor uuid,p_shared boolean)
RETURNS SETOF sobatnira.production_batches
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM sobatnira.require_batch_actor(p_tenant,p_factory,p_actor,p_shared IS NOT TRUE);
  IF p_shared THEN
    RETURN QUERY SELECT * FROM sobatnira.production_batches b
    WHERE (b.tenant_id,b.factory_id,b.id)=(p_tenant,p_factory,p_id) FOR SHARE;
  ELSE
    RETURN QUERY SELECT * FROM sobatnira.production_batches b
    WHERE (b.tenant_id,b.factory_id,b.id)=(p_tenant,p_factory,p_id) FOR UPDATE;
  END IF;
END $$;

CREATE FUNCTION sobatnira.api_create_batch(p_values jsonb,p_grade text,p_weight numeric,p_price numeric)
RETURNS SETOF sobatnira.production_batches
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE b sobatnira.production_batches;
BEGIN
  b := jsonb_populate_record(NULL::sobatnira.production_batches,p_values);
  PERFORM sobatnira.require_batch_actor(b.tenant_id,b.factory_id,b.created_by,true);
  PERFORM sobatnira.assert_batch_output(b,p_grade,p_weight,true);
  IF NOT EXISTS (SELECT 1 FROM sobatnira.milling_records m
    WHERE (m.tenant_id,m.factory_id,m.lot_id,m.is_synthetic)=(b.tenant_id,b.factory_id,b.lot_id,b.is_synthetic)
      AND m.occurred_at<=b.occurred_at)
    OR EXISTS (SELECT 1 FROM sobatnira.lot_closures c
    WHERE (c.tenant_id,c.factory_id,c.lot_id,c.is_synthetic)=(b.tenant_id,b.factory_id,b.lot_id,b.is_synthetic)
      AND c.reopened_at IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Batch requires open lot and prior milling';
  END IF;
  INSERT INTO sobatnira.production_batches(id,tenant_id,factory_id,lot_id,code,wok_number,occurred_at,
    quantity_ml,physical_weight_kg,is_synthetic,input_hash,created_by,source_document_id,source_revision_id,
    source_block,source_row,kind,master_references)
  VALUES(b.id,b.tenant_id,b.factory_id,b.lot_id,b.code,b.wok_number,b.occurred_at,
    b.quantity_ml,b.physical_weight_kg,b.is_synthetic,b.input_hash,b.created_by,b.source_document_id,
    b.source_revision_id,b.source_block,b.source_row,b.kind,b.master_references)
  RETURNING * INTO b;
  INSERT INTO sobatnira.batch_grade_results(batch_id,code,weight_kg,price_per_kg_rupiah)
  VALUES(b.id,p_grade,p_weight,p_price);
  INSERT INTO sobatnira.production_batch_events(batch_id,action,actor_id) VALUES(b.id,'created',b.created_by);
  RETURN NEXT b;
END $$;

CREATE FUNCTION sobatnira.api_transition_batch(p_tenant uuid,p_factory uuid,p_id uuid,p_actor uuid,p_status text)
RETURNS SETOF sobatnira.production_batches
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE b sobatnira.production_batches; n bigint; grade text; weight numeric; reserved numeric; valid boolean;
BEGIN
  SELECT * INTO b FROM sobatnira.api_lock_batch(p_tenant,p_factory,p_id,p_actor,false);
  IF NOT FOUND OR b.status<>'draft' OR p_status IS NULL OR p_status NOT IN ('approved','cancelled') THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Invalid batch state transition';
  END IF;
  IF p_status='approved' THEN
    SELECT count(*),min(g.code),min(g.weight_kg) INTO n,grade,weight
    FROM sobatnira.batch_grade_results g WHERE g.batch_id=p_id;
    IF n<>1 THEN RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Approval requires one selected grade'; END IF;
    PERFORM sobatnira.assert_batch_output(b,grade,weight,true);
    SELECT sum(r.quantity_ml),bool_and(r.state='consumed' AND r.lot_id=b.lot_id AND r.is_synthetic=b.is_synthetic)
    INTO reserved,valid FROM sobatnira.juice_reservations r
    WHERE (r.tenant_id,r.factory_id,r.batch_id)=(p_tenant,p_factory,p_id) AND r.state<>'released';
    IF valid IS NOT TRUE OR reserved IS DISTINCT FROM b.quantity_ml OR EXISTS (
      SELECT 1 FROM sobatnira.lot_closures c WHERE (c.tenant_id,c.factory_id,c.lot_id,c.is_synthetic)=
        (p_tenant,p_factory,b.lot_id,b.is_synthetic) AND c.reopened_at IS NULL) THEN
      RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Approval requires complete consumed reservations and open lot';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM sobatnira.juice_reservations r
    WHERE (r.tenant_id,r.factory_id,r.batch_id)=(p_tenant,p_factory,p_id) AND r.state<>'released') THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Cancellation requires released reservations';
  END IF;
  UPDATE sobatnira.production_batches x SET status=p_status,
    approved_by=CASE WHEN p_status='approved' THEN p_actor END,
    approved_at=CASE WHEN p_status='approved' THEN clock_timestamp() END
  WHERE x.id=p_id RETURNING * INTO b;
  INSERT INTO sobatnira.production_batch_events(batch_id,action,actor_id) VALUES(p_id,p_status,p_actor);
  RETURN NEXT b;
END $$;

CREATE FUNCTION sobatnira.api_finish_batch_correction(p_tenant uuid,p_factory uuid,p_batch uuid,p_actor uuid,
  p_correction uuid,p_version integer,p_target text) RETURNS SETOF sobatnira.production_batch_corrections
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE b sobatnira.production_batches; c sobatnira.production_batch_corrections; grade jsonb;
BEGIN
  SELECT * INTO b FROM sobatnira.api_lock_batch(p_tenant,p_factory,p_batch,p_actor,false);
  IF NOT FOUND OR b.status<>'approved' OR p_target IS NULL OR p_target NOT IN ('approved','discarded') THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Invalid batch correction transition';
  END IF;
  SELECT * INTO c FROM sobatnira.production_batch_corrections x
  WHERE (x.id,x.batch_id,x.version,x.status)=(p_correction,p_batch,p_version,'draft') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Batch correction is stale or missing'; END IF;
  IF p_target='approved' THEN
    IF jsonb_typeof(c.proposed_data->'grades') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Correction requires one selected grade';
    END IF;
    IF jsonb_array_length(c.proposed_data->'grades')<>1 THEN
      RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Correction requires one selected grade';
    END IF;
    grade := c.proposed_data#>'{grades,0}';
    b.physical_weight_kg := (c.proposed_data->>'physicalWeightKg')::numeric;
    PERFORM sobatnira.assert_batch_output(b,grade->>'code',(grade->>'weightKg')::numeric,false);
    UPDATE sobatnira.production_batches SET physical_weight_kg=b.physical_weight_kg WHERE id=p_batch;
    DELETE FROM sobatnira.batch_grade_results WHERE batch_id=p_batch;
    INSERT INTO sobatnira.batch_grade_results(batch_id,code,weight_kg,price_per_kg_rupiah)
    VALUES(p_batch,grade->>'code',(grade->>'weightKg')::numeric,(grade->>'pricePerKgRupiah')::numeric);
  END IF;
  UPDATE sobatnira.production_batch_corrections SET status=p_target,updated_by=p_actor,updated_at=clock_timestamp()
  WHERE id=p_correction RETURNING * INTO c;
  RETURN NEXT c;
END $$;

REVOKE ALL ON FUNCTION sobatnira.require_batch_actor(uuid,uuid,uuid,boolean),
  sobatnira.guard_final_batch_correction(),
  sobatnira.assert_batch_output(sobatnira.production_batches,text,numeric,boolean),
  sobatnira.api_lock_batch(uuid,uuid,uuid,uuid,boolean), sobatnira.api_create_batch(jsonb,text,numeric,numeric),
  sobatnira.api_transition_batch(uuid,uuid,uuid,uuid,text),
  sobatnira.api_finish_batch_correction(uuid,uuid,uuid,uuid,uuid,integer,text)
FROM PUBLIC,anon,authenticated;
