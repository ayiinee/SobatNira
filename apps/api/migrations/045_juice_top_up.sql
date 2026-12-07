-- One approval can add juice to several kloters of the same page.
ALTER TABLE sobatnira.stock_reconciliations
  DROP CONSTRAINT stock_reconciliations_revision_id_key,
  ADD CONSTRAINT stock_reconciliations_revision_lot_key UNIQUE (revision_id, lot_id, material);
