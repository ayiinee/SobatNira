-- Targets an owner sets for the insight workspace; one value per metric per factory.
CREATE TABLE sobatnira.owner_targets (
 tenant_id uuid NOT NULL, factory_id uuid NOT NULL,
 metric text NOT NULL CHECK(metric IN ('rendemen','top_grade_share','margin_per_kg_sugar','wait_hours')),
 value numeric NOT NULL CHECK(value>=0 AND value<'Infinity'::numeric),
 updated_by uuid NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,factory_id,metric),
 FOREIGN KEY(tenant_id,factory_id) REFERENCES sobatnira.factories(tenant_id,id)
);
ALTER TABLE sobatnira.owner_targets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sobatnira.owner_targets FROM PUBLIC,anon,authenticated;
