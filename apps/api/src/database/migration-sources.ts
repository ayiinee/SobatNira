import { validateMigrationOrdinals } from './migration-ordinals';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';

export const MIGRATIONS_DIRECTORY = resolve(__dirname, '../../migrations');
const ocrDirectory = resolve(MIGRATIONS_DIRECTORY, 'ocr');

const normalize = (sql: string) => sql.replace(/\r\n/g, '\n');
export const migrationChecksum = (sql: string) => createHash('sha256').update(normalize(sql)).digest('hex');

export function businessMigrationSources() {
  const sources = readdirSync(MIGRATIONS_DIRECTORY).filter(name => /^\d+_[a-z0-9_]+\.sql$/.test(name)).sort().map(name => {
    const sql = normalize(readFileSync(resolve(MIGRATIONS_DIRECTORY, name), 'utf8'));
    return { name, sql, checksum: migrationChecksum(sql) };
  });
  validateMigrationOrdinals('business',sources);
  return sources;
}

export const ocrMigrationFiles = async () => {
  const names=(await readdir(ocrDirectory)).filter(name => /^\d+_.*\.sql$/.test(name)).sort();
  validateMigrationOrdinals('ocr',names.map(name=>({name,checksum:migrationChecksum(readFileSync(resolve(ocrDirectory,name),'utf8'))})));
  return names;
};

export async function ocrMigrationSource(name: string) {
  const sql = await readFile(resolve(ocrDirectory, name), 'utf8');
  return { name, sql, checksum: migrationChecksum(sql) };
}
