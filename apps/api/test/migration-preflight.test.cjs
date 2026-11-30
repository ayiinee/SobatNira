const test = require('node:test');
const assert = require('node:assert/strict');
const { preflightConnection } = require('../dist/database/preflight');
const { buildMigrationInventory } = require('../dist/database/migration-preflight');
const { migrationChecksum } = require('../dist/database/migration-sources');

const staging = {
  SOBATNIRA_PREFLIGHT_DATABASE_URL: 'postgres://read_staging:secret@db.staging.example.invalid:5440/postgres',
  SOBATNIRA_PREFLIGHT_STAGING_HOST: 'db.staging.example.invalid',
  SOBATNIRA_PREFLIGHT_STAGING_PORT: '5440',
  SOBATNIRA_PREFLIGHT_STAGING_DATABASE: 'postgres',
};

test('preflight requires its own exact staging endpoint and verified TLS configuration', () => {
  assert.equal(preflightConnection('staging', { DATABASE_URL: staging.SOBATNIRA_PREFLIGHT_DATABASE_URL }), undefined);
  assert.equal(preflightConnection('staging', { ...staging, SOBATNIRA_PREFLIGHT_STAGING_PORT: '5432' }), undefined);
  assert.equal(preflightConnection('staging', { ...staging, SOBATNIRA_PREFLIGHT_STAGING_DATABASE: 'another_database' }), undefined);
  assert.equal(preflightConnection('staging', { ...staging, SOBATNIRA_PREFLIGHT_STAGING_HOST: 'different.staging.example.invalid' }), undefined);
  const accepted = preflightConnection('staging', { ...staging, PGOPTIONS: '-c default_transaction_read_only=off' });
  assert.equal(accepted.host, 'db.staging.example.invalid');
  assert.equal(accepted.port, 5440);
  assert.deepEqual(accepted.ssl, { rejectUnauthorized: true });
  assert.match(accepted.options, /default_transaction_read_only=on/);
  assert.equal(preflightConnection('staging', {
    ...staging, SOBATNIRA_PREFLIGHT_DATABASE_URL: staging.SOBATNIRA_PREFLIGHT_DATABASE_URL + '?sslmode=disable',
  }), undefined);
  assert.equal(preflightConnection('staging', {
    ...staging, SOBATNIRA_PREFLIGHT_STAGING_HOST: 'db.prod.example.invalid',
    SOBATNIRA_PREFLIGHT_DATABASE_URL: staging.SOBATNIRA_PREFLIGHT_DATABASE_URL.replace('.staging.', '.prod.'),
  }), undefined);
  assert.equal(preflightConnection('staging', {
    ...staging, SOBATNIRA_PREFLIGHT_STAGING_DATABASE: 'production',
    SOBATNIRA_PREFLIGHT_DATABASE_URL: staging.SOBATNIRA_PREFLIGHT_DATABASE_URL.replace(/\/postgres$/, '/production'),
  }), undefined);
});

test('fixture connection accepts only literal loopback and the disposable database prefix', () => {
  assert.equal(preflightConnection('fixture', staging), undefined);
  assert.equal(preflightConnection('fixture', { SOBATNIRA_PREFLIGHT_DATABASE_URL: 'postgres://user@127.0.0.1/postgres' }), undefined);
  const allowed = preflightConnection('fixture', {
    SOBATNIRA_PREFLIGHT_DATABASE_URL: 'postgres://user@127.0.0.1:5433/sobatnira_preflight_test',
  });
  assert.equal(allowed.host, '127.0.0.1');
  assert.equal(allowed.ssl, false);
});

test('preflight inventories full filenames with normalized SHA-256, retaining legacy ordinals', async () => {
  assert.equal(migrationChecksum('SELECT 1;\r\n'), migrationChecksum('SELECT 1;\n'));
  assert.notEqual(migrationChecksum('SELECT 1;'), migrationChecksum('SELECT 1;\n'));
  const inventory = await buildMigrationInventory();
  assert.deepEqual(inventory.business.slice(0, 2).map(m => m.name), ['001_access.sql', '001_b1_production.sql']);
  assert.equal(inventory.ocr[0].name, '001_document_intake.sql');
  assert.equal(inventory.business.find(m => m.name === '024_production_snapshot_lot_lookup.sql').checksum,
    '4c815e0e56ef9e7c47dc754ca09e8a32cf5d200642b450be8d3490963569d344');
  assert.equal(inventory.sha256, migrationChecksum(JSON.stringify({ business: inventory.business, ocr: inventory.ocr })));
});
