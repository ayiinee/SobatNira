-- One approval can add juice to several kloters of the same page, also on the first version of the sheet a kloter continues on.
ALTER TABLE sobatnira.stock_reconciliations
  DROP CONSTRAINT stock_reconciliations_revision_id_key,
  ADD CONSTRAINT stock_reconciliations_revision_lot_key UNIQUE (revision_id, lot_id, material),
  DROP CONSTRAINT stock_reconciliations_revision_version_check,
  ADD CONSTRAINT stock_reconciliations_revision_version_check CHECK (revision_version > 0);
