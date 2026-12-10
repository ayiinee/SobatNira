ALTER TABLE sobatnira.lots ADD COLUMN version integer NOT NULL DEFAULT 1;

CREATE FUNCTION sobatnira.advance_lot_version() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;

CREATE TRIGGER advance_lot_version BEFORE UPDATE ON sobatnira.lots
FOR EACH ROW EXECUTE FUNCTION sobatnira.advance_lot_version();

ALTER TABLE sobatnira.juice_reservations
  ADD COLUMN confirmed_by uuid,
  ADD COLUMN confirmed_at timestamptz,
  ADD CONSTRAINT juice_reservation_confirmation_complete CHECK (
    (confirmed_by IS NULL) = (confirmed_at IS NULL)
  );
