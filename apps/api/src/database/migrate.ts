import { Client } from 'pg';
import { ConfigurationError, loadMigrationConfiguration } from '../config/backend.config';
import { applyMigrations, MigrationCompatibilityError } from './migrations';
import { postgresClientOptions } from './postgres.config';

async function main() {
  const config = loadMigrationConfiguration();
  if (!config.postgres) throw new ConfigurationError(['DATABASE_URL']);
  const client = new Client(postgresClientOptions(config));
  client.on('error', () => {});
  try {
    await client.connect();
    const applied = await applyMigrations(client);
    console.log(applied.length ? `Migrasi berhasil: ${applied.join(', ')}` : 'Database sudah menggunakan migrasi terbaru.');
  } finally { await client.end(); }
}

void main().catch((error: unknown) => {
  console.error(error instanceof ConfigurationError || error instanceof MigrationCompatibilityError ? error.message :
    'Migrasi gagal dan transaksi dibatalkan. Periksa koneksi, izin database, skema dan checksum migrasi.');
  process.exitCode = 1;
});
