import { Database } from './database';
import { loadMigrationConfiguration } from '../config/backend.config';

async function main() {
  const baseline = process.argv.includes('--baseline-reviewed');
  if (baseline && process.env.OCR_MIGRATION_BASELINE_REVIEWED !== 'true')
    throw new Error('Baseline memerlukan review schema dan OCR_MIGRATION_BASELINE_REVIEWED=true.');
  const db = new Database(loadMigrationConfiguration({envFile:false}));
  try {
    await db.migrate(baseline);
    console.log('Migrasi SobatNira selesai');
  } finally { await db.onModuleDestroy(); }
}

void main().catch(() => {
  console.error('Migrasi SobatNira gagal. Periksa konfigurasi dan log database.');
  process.exitCode = 1;
});
