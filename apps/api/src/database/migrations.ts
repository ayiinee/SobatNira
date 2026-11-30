import { Client } from 'pg';
import type { DatabaseSession } from './database.service';
import { businessMigrationSources } from './migration-sources';
import { inspectSnapshotLookup, isSnapshotLookupUsable, SNAPSHOT_LOOKUP_CHECKSUM, SNAPSHOT_LOOKUP_DEFINITION,
  SNAPSHOT_LOOKUP_INDEX, SNAPSHOT_LOOKUP_MIGRATION } from './snapshot-lookup-index';

export { MIGRATIONS_DIRECTORY } from './migration-sources';

export class MigrationCompatibilityError extends Error {}

async function existingSnapshotLookupMatches(client: Client): Promise<boolean> {
  // Serialize with index maintenance on this table while inspecting and recording the migration.
  await client.query('LOCK TABLE sobatnira.production_calculation_snapshots IN SHARE UPDATE EXCLUSIVE MODE');
  const index = await inspectSnapshotLookup(client);
  if (!index) return false;
  if (!isSnapshotLookupUsable(index) || index.definition !== SNAPSHOT_LOOKUP_DEFINITION) {
    throw new MigrationCompatibilityError(
      `Existing sobatnira.${SNAPSHOT_LOOKUP_INDEX} is not a usable index matching ${SNAPSHOT_LOOKUP_MIGRATION}.`);
  }
  return true;
}

export async function assertBusinessMigrationsApplied(db: DatabaseSession) {
  const { rows } = await db.query<{ name: string; checksum: string }>('SELECT name, checksum FROM sobatnira._migrations', []);
  const applied = new Map(rows.map(({ name, checksum }) => [name, checksum]));
  if (businessMigrationSources().some(({ name, checksum }) => applied.get(name) !== checksum)) {
    throw new Error('Business migrations are missing or differ from the applied versions');
  }
}

export async function applyMigrations(client: Client): Promise<string[]> {
  const applied: string[] = [];
  await client.query('BEGIN');
  try {
    await client.query('SELECT pg_advisory_xact_lock(1397637710, 1)');
    const { rows: [schema] } = await client.query("SELECT to_regnamespace('sobatnira') IS NOT NULL AS present");
    if (!schema.present) await client.query('CREATE SCHEMA IF NOT EXISTS sobatnira');
    await client.query('REVOKE ALL ON SCHEMA sobatnira FROM PUBLIC, anon, authenticated');
    await client.query(`CREATE TABLE IF NOT EXISTS sobatnira._migrations (
      name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    await client.query('REVOKE ALL ON sobatnira._migrations FROM PUBLIC, anon, authenticated');
    for (const { name, sql, checksum } of businessMigrationSources()) {
      const previous = await client.query<{ checksum: string }>(
        'SELECT checksum FROM sobatnira._migrations WHERE name = $1', [name],
      );
      if (previous.rows.length) {
        if (previous.rows[0].checksum !== checksum) throw new Error('Applied migration was modified.');
        continue;
      }
      // The QA migration created this same index under a different filename. Adopt only the
      // effect of the original release migration and record its unchanged source checksum.
      const adopted = name === SNAPSHOT_LOOKUP_MIGRATION && checksum === SNAPSHOT_LOOKUP_CHECKSUM &&
        await existingSnapshotLookupMatches(client);
      if (!adopted) await client.query(sql);
      await client.query('INSERT INTO sobatnira._migrations(name, checksum) VALUES ($1, $2)', [name, checksum]);
      applied.push(name);
    }
    await client.query('COMMIT');
    return applied;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}
