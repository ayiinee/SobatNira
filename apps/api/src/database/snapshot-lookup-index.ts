import type { DatabaseSession } from './database.service';

export const SNAPSHOT_LOOKUP_MIGRATION = '024_production_snapshot_lot_lookup.sql';
export const SNAPSHOT_LOOKUP_CHECKSUM = '4c815e0e56ef9e7c47dc754ca09e8a32cf5d200642b450be8d3490963569d344';
export const SNAPSHOT_LOOKUP_INDEX = 'production_snapshots_lot_latest_idx';
export const SNAPSHOT_LOOKUP_DEFINITION = `CREATE INDEX ${SNAPSHOT_LOOKUP_INDEX} ON sobatnira.production_calculation_snapshots` +
  ' USING btree (tenant_id, factory_id, is_synthetic, lot_id, approved_at DESC, id DESC)';

export async function inspectSnapshotLookup(db: DatabaseSession) {
  const { rows: [index] } = await db.query<{
    kind: string; valid: boolean | null; ready: boolean | null; live: boolean | null; definition: string | null;
  }>(`
    SELECT c.relkind AS kind, i.indisvalid AS valid, i.indisready AS ready, i.indislive AS live,
      pg_catalog.pg_get_indexdef(i.indexrelid, 0, false) AS definition
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_catalog.pg_index i ON i.indexrelid = c.oid
    WHERE n.nspname = 'sobatnira' AND c.relname = $1`, [SNAPSHOT_LOOKUP_INDEX]);
  return index;
}

export function isSnapshotLookupUsable(index: Awaited<ReturnType<typeof inspectSnapshotLookup>> | undefined) {
  return index?.kind === 'i' && index.valid === true && index.ready === true && index.live === true;
}
