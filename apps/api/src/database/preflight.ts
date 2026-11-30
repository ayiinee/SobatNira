import { writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Client, ClientConfig } from 'pg';
import { addFinding, buildMigrationInventory, emptyPreflightReport, formatPreflightMarkdown,
  inspectMigrationPreflight, PreflightTarget } from './migration-preflight';

const exitCodes = { PASS: 0, WARN: 1, BLOCKED: 2, FAIL: 3 };
const productionLabel = /(?:^|[._-])(?:prod|production|prd|live)(?:$|[._-])/i;

export function preflightConnection(target: PreflightTarget, env: NodeJS.ProcessEnv): ClientConfig | undefined {
  try {
    const url = new URL(env.SOBATNIRA_PREFLIGHT_DATABASE_URL ?? '');
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.username || url.search || url.hash) return;
    const database = decodeURIComponent(url.pathname.slice(1));
    const user = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    const port = Number(url.port || '5432');
    if (!/^[a-z0-9_.-]{1,63}$/i.test(database) || !/^[a-z0-9_.@-]{1,128}$/i.test(user) ||
        /[\u0000-\u001f\u007f]/.test(password) || port < 1 || port > 65535) return;
    if (target === 'fixture') {
      if (!['127.0.0.1', '::1'].includes(host) || !/^sobatnira_preflight_[a-z0-9_]+$/.test(database)) return;
    } else {
      const approvedHost = env.SOBATNIRA_PREFLIGHT_STAGING_HOST?.toLowerCase();
      // Exact allowlist values come from a separate staging inventory, not from the connection URL.
      if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(host) || isIP(host) || productionLabel.test(host) ||
          productionLabel.test(database) || !password || host !== approvedHost ||
          String(port) !== env.SOBATNIRA_PREFLIGHT_STAGING_PORT ||
          database !== env.SOBATNIRA_PREFLIGHT_STAGING_DATABASE) return;
    }
    return { host, port, database, user, password, ssl: target === 'staging' ? { rejectUnauthorized: true } : false,
      application_name: 'sobatnira-migration-preflight',
      options: '-c default_transaction_read_only=on -c search_path=pg_catalog',
      connectionTimeoutMillis: 5000, statement_timeout: 5000, query_timeout: 6000 };
  } catch {
    return;
  }
}

async function main() {
  let target: PreflightTarget, jsonPath: string, markdownPath: string;
  try {
    const { values } = parseArgs({ options: {
      target: { type: 'string' }, json: { type: 'string' }, markdown: { type: 'string' },
    } });
    if ((values.target !== 'staging' && values.target !== 'fixture') || !values.json || !values.markdown) throw new Error();
    target = values.target;
    jsonPath = resolve(values.json);
    markdownPath = resolve(values.markdown);
    if (jsonPath === markdownPath) throw new Error();
  } catch {
    console.error('Usage: db:preflight -- --target staging|fixture --json <new-file> --markdown <new-file>');
    return exitCodes.BLOCKED;
  }

  const report = emptyPreflightReport(target);
  try {
    report.inventory = await buildMigrationInventory();
    const config = preflightConnection(target, process.env);
    if (!config) {
      addFinding(report, 'BLOCKED', 'target_configuration', 'Explicit target configuration is missing or outside the allowed scope.');
    } else {
      const client = new Client(config);
      client.on('error', () => {});
      try {
        await client.connect();
        await inspectMigrationPreflight(client, config.database!, report, report.inventory);
      } finally {
        await client.end();
      }
    }
  } catch {
    addFinding(report, 'FAIL', 'inspection_failed', 'The inventory or database inspection could not complete. Check the local files, connection and read permissions.');
  }

  try {
    await writeFile(jsonPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await writeFile(markdownPath, formatPreflightMarkdown(report), { flag: 'wx', mode: 0o600 });
  } catch {
    console.error('FAIL — Could not write both reports. Use distinct new paths in existing directories.');
    return exitCodes.FAIL;
  }
  console.log(report.status);
  return exitCodes[report.status];
}

if (require.main === module) void main().then(code => { process.exitCode = code; }).catch(() => {
  console.error('FAIL — Preflight could not complete.');
  process.exitCode = exitCodes.FAIL;
});
