-- The identity of a cane delivery, created once when the operator confirms its receipt.
CREATE TABLE kloter_codes (
  document_id uuid PRIMARY KEY REFERENCES source_documents,
  factory_id uuid NOT NULL,
  code text NOT NULL CHECK (code ~ '^[A-Z]{3}-[0-9]{6}-[0-9]+[A-Z]$'),
  supplier_key text NOT NULL,
  receipt_date date NOT NULL,
  arrived_at timestamptz NOT NULL,
  arrival_estimated boolean NOT NULL,
  operator_id uuid NOT NULL REFERENCES operator_contacts,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (factory_id, code)
);
ALTER TABLE kloter_codes ENABLE ROW LEVEL SECURITY;
