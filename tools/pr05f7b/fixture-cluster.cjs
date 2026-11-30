// Disposable PostgreSQL launcher for PR-05F7B fixtures.
//
//   node tools/pr05f7b/fixture-cluster.cjs start <parent-dir>   creates <parent>/sobatnira-pr05f-<hex>/
//   node tools/pr05f7b/fixture-cluster.cjs stop  <cluster.json>
//
// The launcher owns the cluster it creates. It starts the server on loopback with a random cluster_name
// and writes fixture-descriptor.json next to cluster.json. Fixture preflights accept a connection only
// when the server and its data directory report that same name and port
// (SOBATNIRA_PREFLIGHT_FIXTURE_DESCRIPTOR). Set SOBATNIRA_PG_BIN to the PostgreSQL bin directory.
const { spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { createServer } = require('node:net');
const { basename, dirname, join, resolve } = require('node:path');

const bin = name => join(process.env.SOBATNIRA_PG_BIN || '', process.platform === 'win32' ? name + '.exe' : name);

function run(name, args, detached = false) {
  // A started postmaster inherits stdio, so `pg_ctl start` must not wait on pipes it never closes.
  const result = spawnSync(bin(name), args, { encoding: 'utf8', windowsHide: true, timeout: 120_000,
    stdio: detached ? 'ignore' : 'pipe' });
  if (result.error || result.status !== 0) {
    throw new Error(`${name} failed: ${result.error?.message ?? ''}${result.stderr ?? ''}`.trim());
  }
  return result.stdout;
}

const freePort = () => new Promise((resolvePort, reject) => {
  const server = createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolvePort(port));
  });
});

async function start(parent) {
  if (!process.env.SOBATNIRA_PG_BIN) throw new Error('Set SOBATNIRA_PG_BIN to the PostgreSQL bin directory');
  const root = join(resolve(parent), 'sobatnira-pr05f-' + randomBytes(16).toString('hex'));
  const data = join(root, 'data');
  mkdirSync(root, { recursive: false });
  run('initdb', ['-D', data, '-U', 'synthetic_admin', '--auth=trust', '-E', 'UTF8', '--locale=C']);
  const port = await freePort();
  const clusterName = 'sobatnira_fixture_' + randomBytes(16).toString('hex');
  // Small, synthetic-only footprint: no autovacuum, few connections.
  run('pg_ctl', ['-D', data, '-l', join(root, 'postgres.log'), '-w', '-o',
    `-p ${port} -c listen_addresses=127.0.0.1 -c cluster_name=${clusterName} ` +
    '-c shared_buffers=16MB -c max_connections=30 -c autovacuum=off', 'start'], true);
  const cluster = join(root, 'cluster.json');
  writeFileSync(cluster, JSON.stringify({ port, data }, null, 2) + '\n', { flag: 'wx' });
  writeFileSync(join(root, 'fixture-descriptor.json'),
    JSON.stringify({ schemaVersion: 1, port, clusterName, dataDirectory: data }, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(cluster + '\n');
}

function stop(clusterFile) {
  const { data } = JSON.parse(readFileSync(clusterFile, 'utf8'));
  // Refuse to stop anything this launcher did not create.
  if (!/^sobatnira-pr05f-[0-9a-f]{32}$/.test(basename(dirname(data)))) throw new Error('Not a launcher-owned cluster');
  run('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
}

const [command, path] = process.argv.slice(2);
Promise.resolve(command === 'start' && path ? start(path) : command === 'stop' && path ? stop(path)
  : Promise.reject(new Error('Usage: fixture-cluster.cjs start <parent-dir> | stop <cluster.json>')))
  .catch(error => { console.error(error.message); process.exitCode = 1; });
