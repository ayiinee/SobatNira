const assert = require('node:assert/strict');
const test = require('node:test');
const { Client } = require('pg');
const { loadConfiguration } = require('../../dist/config/backend.config');
const { postgresClientOptions } = require('../../dist/database/postgres.config');
const { Database } = require('../../dist/documents/database');
const { PlatformReadRepository } = require('../../dist/platform/platform-read.repository');

test('platform read repository runs the metric SQL functions', async () => {
  const config = loadConfiguration();
  assert.ok(config.postgres, 'DATABASE_URL is required for this explicit integration test');
  assert.ok(['127.0.0.1', '[::1]', 'localhost'].includes(new URL(config.postgres.url).hostname),
    'Use a disposable loopback PostgreSQL server');
  const db = new Database();
  try { await db.migrate(); } finally { await db.onModuleDestroy(); }
  const client = new Client(postgresClientOptions(config));
  client.on('error', () => {});
  try {
    await client.connect();
    await client.query('BEGIN');
    const repo = new PlatformReadRepository({ query: (sql, values) => client.query(sql, values) });
    const range = { from: new Date('2026-11-01T00:00:00Z'), to: new Date('2026-12-01T00:00:00Z') };
    const adoption = await repo.adoption(range);
    assert.ok(Array.isArray(adoption.factories));
    const quality = await repo.aiQuality(range, null);
    assert.equal(typeof quality, 'object');
    await repo.aiQuality(range, 'PRODUCTION_NOTE');
    const queues = await repo.queues();
    assert.equal(typeof queues, 'object');
    assert.ok(queues && !Array.isArray(queues));
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    await client.end();
  }
});
