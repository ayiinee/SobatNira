import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional, ServiceUnavailableException } from '@nestjs/common';
import { performance } from 'node:perf_hooks';
import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import { BACKEND_CONFIG, BackendConfig, loadConfiguration } from '../config/backend.config';
import { databasePool, PoolMeasurements, samplePool } from '../database/pool';

import { ocrMigrationFiles, ocrMigrationSource } from '../database/migration-sources';
import { assertDatabaseAuthority } from '../database/database-authority';
import { bindDatabasePrincipal, probeDatabasePrincipal } from '../auth/factory-principal';

export { migrationChecksum } from '../database/migration-sources';

@Injectable()
export class Database implements OnModuleDestroy {
  private readonly logger = new Logger(Database.name);
  private pool?: Pool;
  private sampler?: NodeJS.Timeout;
  private readonly measurements = new PoolMeasurements();
  private localConfig?: BackendConfig;
  constructor(@Optional() @Inject(BACKEND_CONFIG) protected readonly backend?: BackendConfig) {}
  protected kind: 'documents' | 'ocr-worker' = 'documents';
  private get config() { return this.backend ?? (this.localConfig ??= loadConfiguration({envFile:false})); }
  get factoryIsolation() { return !!this.config.factoryAssertionKey; }
  poolStatistics() { return this.measurements.snapshot(this.pool); }

  protected connection() {
    if (this.pool) return this.pool;
    const config = this.config;
    if (!config.postgres) {
      throw new ServiceUnavailableException('Database dokumen belum dikonfigurasi');
    }
    const pool = databasePool(config, this.kind);
    // pg discards failed idle connections and opens replacements on demand.
    pool.on('error', () => this.logger.warn('Koneksi idle database dokumen terputus.'));
    this.sampler = samplePool(pool, this.measurements, stats => this.logger.debug({ event: 'database_pool', pool: 'documents', ...stats }));
    this.pool = pool;
    return pool;
  }

  async query<T extends QueryResultRow = QueryResultRow>(sql: string, args?: unknown[]): Promise<QueryResult<T>> {
    if (this.factoryIsolation) return this.transaction(client=>client.query<T>(sql,args));
    const client = await this.measurements.connect(this.connection());
    let failed = false;
    try { return await this.measurements.directQuery(() => client.query<T>(sql, args)); }
    catch (error) { failed = true; throw error; }
    finally { client.release(failed); }
  }

  async transaction<T>(operation: (client: PoolClient) => Promise<T>, readOnly=false): Promise<T> {
    const client = await this.measurements.connect(this.connection());
    const started = performance.now();
    let broken = false;
    let failed = false;
    try {
      await client.query(readOnly ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
      if (this.config.factoryAssertionKey) await bindDatabasePrincipal(client,this.config.factoryAssertionKey);
      const result = await operation(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      failed = true;
      await client.query('ROLLBACK').catch(() => { broken = true; });
      throw error;
    } finally {
      this.measurements.transactionFinished(started, failed);
      client.release(broken);
    }
  }

  async migrate(baseline = false) {
    const files = await ocrMigrationFiles();
    await this.transaction(async (db) => {
      await db.query("SELECT pg_advisory_xact_lock(hashtext('sobatnira_schema_migrations'))");
      await db.query('CREATE TABLE IF NOT EXISTS sobatnira_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
      await db.query('ALTER TABLE sobatnira_migrations ADD COLUMN IF NOT EXISTS checksum text');
      const { rows } = await db.query<{ name: string; checksum: string | null }>('SELECT name,checksum FROM sobatnira_migrations');
      const applied = new Map(rows.map(row => [row.name, row.checksum]));
      for (const file of files) {
        const { sql, checksum } = await ocrMigrationSource(file);
        if (applied.has(file)) {
          if (applied.get(file) === null && baseline) {
            await db.query('UPDATE sobatnira_migrations SET checksum=$2 WHERE name=$1 AND checksum IS NULL', [file, checksum]);
          } else if (applied.get(file) !== checksum) throw new Error('OCR migration changed or requires reviewed checksum baseline');
          continue;
        }
        await db.query(sql);
        await db.query('INSERT INTO sobatnira_migrations (name,checksum) VALUES ($1,$2)', [file, checksum]);
      }
    });
  }

  async assertMigrationsApplied() {
    const files = await ocrMigrationFiles();
    const { rows } = await this.query<{ name: string; checksum: string }>('SELECT name,checksum FROM sobatnira_migrations');
    const applied = new Map(rows.map(row => [row.name, row.checksum]));
    for (const name of files) {
      if (applied.get(name) !== (await ocrMigrationSource(name)).checksum)
        throw new Error('OCR migrations are pending, changed, or require reviewed checksum baseline');
    }
  }

  async onModuleDestroy() {
    clearInterval(this.sampler);
    await this.pool?.end();
  }
}

@Injectable()
export class OcrWorkerDatabase extends Database implements OnModuleInit {
  constructor(@Inject(BACKEND_CONFIG) backend: BackendConfig) { super(backend); }
  protected override kind = 'ocr-worker' as const;
  async onModuleInit() {
    if (this.backend?.postgresRoles) await assertDatabaseAuthority(this.connection(),'sobatnira_ocr');
    if (this.backend?.factoryAssertionKey) await probeDatabasePrincipal(this.connection(),this.backend.factoryAssertionKey);
  }
}
