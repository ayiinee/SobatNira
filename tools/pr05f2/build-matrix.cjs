const assert = require('node:assert/strict');
const { readFileSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');

const root = resolve(__dirname, '../..');
const evidence = resolve(process.argv[2] ?? join(root, '.tmp/pr05f2'));
const json = name => JSON.parse(readFileSync(join(evidence, name), 'utf8'));
const draft = json('draft-safety-result.json');
const journey = json('native-run/native-e2e-result.json');
const suites = {
  db: readFileSync(join(evidence, 'postgres-suite/api-tests.log'), 'utf8'),
  python: readFileSync(join(evidence, 'python-tests.log'), 'utf8'),
};
assert.match(suites.db, /fail 0/);
assert.match(suites.db, /duplicate completion choices fail closed/);
assert.match(suites.db, /approved note rows remain unique/);
assert.match(suites.db, /POC-01 REST harness checks parity/);
assert.match(suites.python, /^OK\s*$/m);
assert.ok(draft.checks.length >= 13 && draft.checks.every(check => check.status === 'PASS'));
assert.ok(Object.values(draft.officialFinal).every(rows => rows === 0));
const nativePassed = Boolean(journey.native && journey.checks.every(check => check.status === 'PASS') && journey.db.dropped);
const executions = [...draft.executions, ...(journey.native?.executions ?? [])];

const capabilities = [];
function add(id, name, status, provider, provider_status, input, output, proof, validation, human,
  execution = null, error = null) {
  capabilities.push({ id, name, status, provider, provider_status, execution_id: execution?.execution_id ?? null,
    input, output, evidence: proof, confidence: null, validation, human_review: human,
    error, duration_ms: execution?.duration_ms ?? null });
}
const native = executions.find(row => row.provider === 'FastAPI and PaddleOCR CPU');
const pending = executions.find(row => row.agent === 'OpenClaw Operator');
const report = executions.find(row => row.agent === 'Owner Assistant');
add('openclaw', 'OpenClaw bridge and routing', 'PASS', 'Local bridge invocation', 'PASS',
  'Synthetic transport events', 'Scoped intake and owner commands routed', ['draft-safety', 'db-regression'],
  'No arbitrary tool execution or recursively called agent', 'Required for official writes');
add('task-history', 'OCR task ownership and persistence', 'PASS', 'NestJS and disposable PostgreSQL', 'PASS',
  'Duplicate deliveries and competing claims', 'One active job, bounded retries and stored attempt history',
  ['ocr-attempt-record', 'db-regression'], 'Claims and revisions fenced', 'Ambiguous drafts held', executions[0]);
add('openrouter', 'OpenRouter intent and narration', 'PASS', 'Scripted OpenRouter HTTP responses', 'PASS',
  'Provider fault matrix', 'Allowlisted enum or safe help fallback', ['provider-fault-tests'],
  'Maximum two calls and rejected duplicate output', 'No business writes');
add('gemini', 'Gemini selective reread', 'PASS', 'Scripted Gemini HTTP responses', 'PASS',
  'Invalid and rate-limited rereads', 'Classified faults preserve the Paddle candidate', ['provider-fault-tests'],
  'Three rereads per document maximum', 'Candidate disagreements require review');
add('paddle-native', 'Native production OCR journey', nativePassed ? 'PASS' : 'FAIL', 'Local FastAPI and PaddleOCR CPU',
  nativePassed ? 'PASS' : 'FAIL', 'Generated ruled sheet', nativePassed ? 'Extracted rows via HTTP from the real worker' :
  'Connected native acceptance did not finish successfully', ['native-journey'], 'Original media digest and physical row gate',
  'Uncertain row remains subject to clarification', native, nativePassed ? null : 'native_journey_incomplete');
add('human-review', 'Operator clarification and review queue', 'PASS', 'NestJS review and synthetic bridge', 'PASS',
  'Synthetic OCR ambiguity', 'Revision-bound corrections create one pending task', ['clarification-history','db-regression'],
  'Stale revisions and other factories denied', 'Authorized review mandatory', pending);
add('fcm', 'Android review notification', 'PASS', 'Mock FCM client', 'PASS',
  '429, service errors and invalid registrations', 'Scoped retry and terminal classification', ['draft-safety','provider-fault-tests'],
  'Notification carries screen only', 'Review remains in NestJS');
add('owner', 'Owner Assistant and analytics', 'PASS', 'Scoped NestJS read API', 'PASS',
  'Bound synthetic owner session', 'Traceability and persisted report results', ['owner-regression','report-snapshot'],
  'Other factory and unsupported approval denied', 'No agent official approval', report);
add('pdf-xlsx', 'Private PDF and XLSX export', 'PASS', 'Local report worker', 'PASS',
  'Idempotent dated request', 'Private downloadable files and bounded notice', ['pdf-artifact','xlsx-artifact'],
  'Pending draft excluded from official totals', 'Human approval still required', report);
add('langflow', 'Langflow insight adapter POC', 'PASS', 'Mock NestJS response', 'PASS',
  'Synthetic insight request', 'Framework-independent adapter contract tested', ['langflow-contract'],
  'Standalone Langflow runtime not exercised', 'Read-only insight');
add('lab', 'Read-only execution display contract', 'PASS', 'FastAPI lab and synthetic matrix', 'PASS',
  'Sanitized execution metadata', 'Capabilities and per-run evidence shown', ['dashboard-api-tests'],
  'Rejects private references and duplicate execution IDs', 'Read-only');
add('runtime-role', 'Deployment least-privilege verification', 'BLOCKED', 'Deployment-specific database role', 'NOT_RUN',
  'Configured credential authority inspected in source', 'Effective deployment grants unknown', [],
  'Privileged direct SQL can bypass application gates', 'Requires isolated credential review');
add('live-providers', 'Live external provider acceptance', 'NOT_RUN', 'WhatsApp, OpenRouter, Gemini and FCM', 'NOT_RUN',
  'No live authorization', 'Local fixtures exercised the contracts', [], 'Operational load and delivery unverified', 'Outside local scope');
add('production-media', 'Connected R2 media acceptance', 'NOT_RUN', 'Private R2', 'NOT_RUN',
  'Local private disk was used', 'No staging bucket result', [], 'Connected bucket policy unverified', 'Outside local scope');
add('global-ledger', 'Universal agent execution ledger', 'NOT_IMPLEMENTED', 'Existing per-domain records', 'NOT_IMPLEMENTED',
  'Orchestration source inspection', 'Document, report and receipt history use separate tables', [],
  'No unified durable history for every model classification', 'Domain workflows retain authorization');
add('direct-openai', 'Direct OpenAI adapter', 'NOT_IMPLEMENTED', 'None', 'NOT_IMPLEMENTED',
  'Repository inventory', 'Pinned OpenRouter and Gemini paths are present', [], 'No direct API client entry point', 'Outside existing architecture');
writeFileSync(join(root, 'PR05F2_CAPABILITY_MATRIX.json'),
  JSON.stringify({ schema_version:1, scope:'SYNTHETIC_LOCAL', capabilities, executions }, null, 2)+'\n');
