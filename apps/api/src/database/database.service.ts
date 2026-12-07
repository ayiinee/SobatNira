import { ConflictException, HttpException, Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import { BACKEND_CONFIG, BackendConfig } from '../config/backend.config';
import { performance } from 'node:perf_hooks';
import { databasePool, PoolMeasurements, samplePool } from './pool';
import { assertDatabaseAuthority } from './database-authority';
import { bindDatabasePrincipal, probeDatabasePrincipal } from '../auth/factory-principal';

export interface DatabaseSession {
  /** Memoized reads belong only to this repeatable-read, read-only transaction. */
  readonly readOnlyMemo?: Map<string, Promise<unknown>>;
  query<T extends QueryResultRow>(text: string, values: unknown[]): Promise<QueryResult<T>>;
}

function databaseFailure(error: unknown): never {
  if (error instanceof HttpException) throw error;
  const code = (error as { code?: string } | null)?.code;
  if (code && ['23505', '23503', '23514', '40001', '40P01', '55P03'].includes(code)) {
    throw new ConflictException('Data atau relasi berubah; muat ulang sebelum mengulangi operasi.');
  }
  throw new ServiceUnavailableException('Database belum tersedia atau operasi gagal.');
}

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private pool?: Pool;
  private reportingPool?: Pool;
  private readonly logger = new Logger(DatabaseService.name);
  private sampler?: NodeJS.Timeout;
  private reportingSampler?: NodeJS.Timeout;
  private readonly reportingMeasurements = new PoolMeasurements();
  private readonly measurements = new PoolMeasurements();
  poolStatistics() { return this.measurements.snapshot(this.pool); }
  reportingPoolStatistics() { return this.reportingMeasurements.snapshot(this.reportingPool); }
  get roleSeparated() { return this.config.postgresRoles !== undefined; }

  constructor(@Inject(BACKEND_CONFIG) private readonly config: BackendConfig) {}

  async onModuleInit() {
    if (!this.config.postgresRoles) return;
    await Promise.all([
      assertDatabaseAuthority(this.getPool(),'sobatnira_app'),
      assertDatabaseAuthority(this.getPool(true),'sobatnira_reporting'),
    ]);
    if (this.config.factoryAssertionKey) await Promise.all([
      probeDatabasePrincipal(this.getPool(),this.config.factoryAssertionKey),
      probeDatabasePrincipal(this.getPool(true),this.config.factoryAssertionKey),
    ]);
  }

  private getPool(readOnly=false): Pool {
    if (!this.config.postgres) throw new ServiceUnavailableException('Database belum dikonfigurasi.');
    if (readOnly && this.config.postgresRoles) {
      if (!this.reportingPool) {
        this.reportingPool = databasePool(this.config, 'reporting');
        this.reportingPool.on('error', () => {});
        this.reportingSampler = samplePool(this.reportingPool, this.reportingMeasurements,
          stats => this.logger.debug({ event: 'database_pool', pool: 'reporting', ...stats }));
      }
      return this.reportingPool;
    }
    if (!this.pool) {
      this.pool = databasePool(this.config, 'business');
      this.pool.on('error', () => {});
      this.sampler = samplePool(this.pool, this.measurements, stats => this.logger.debug({ event: 'database_pool', pool: 'business', ...stats }));
    }
    return this.pool;
  }

  async query<T extends QueryResultRow>(text: string, values: unknown[]): Promise<QueryResult<T>> {
    if (this.config.factoryAssertionKey) return this.runTransaction(tx=>tx.query<T>(text,values),false);
    let client: PoolClient | undefined;
    let failed = false;
    try {
      client = await this.measurements.connect(this.getPool());
      return await this.measurements.directQuery(() => client!.query<T>(text, values));
    } catch (error) { failed = true; return databaseFailure(error); }
    finally { client?.release(failed); }
  }

  async transaction<T>(work: (session: DatabaseSession) => Promise<T>): Promise<T> {
    return this.runTransaction(work,false);
  }

  async readOnlyTransaction<T>(work: (session: DatabaseSession) => Promise<T>): Promise<T> {
    return this.runTransaction(work,true);
  }

  private async runTransaction<T>(work: (session: DatabaseSession) => Promise<T>,readOnly:boolean): Promise<T> {
    const measurements = readOnly && this.roleSeparated ? this.reportingMeasurements : this.measurements;
    let client: PoolClient | undefined;
    let started: number | undefined;
    let failed = false;
    try {
      client = await measurements.connect(this.getPool(readOnly));
      started = performance.now();
      await client.query(readOnly ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
      if (this.config.factoryAssertionKey) await bindDatabasePrincipal(client,this.config.factoryAssertionKey);
      const result = await work({ query: (sql, values) => client!.query(sql, values),
        ...(readOnly ? { readOnlyMemo: new Map<string, Promise<unknown>>() } : {}) });
      await client.query('COMMIT');
      return result;
    } catch (error) {
      failed = true;
      if (client) {
        try { await client.query('ROLLBACK'); }
        catch { client.release(true); client = undefined; }
      }
      return databaseFailure(error);
    } finally { if (started !== undefined) measurements.transactionFinished(started, failed); client?.release(); }
  }

  async onModuleDestroy() {
    clearInterval(this.sampler);
    clearInterval(this.reportingSampler);
    await this.pool?.end();
    await this.reportingPool?.end();
  }
}
