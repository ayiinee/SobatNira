const assert = require('node:assert/strict');
const { readFileSync, writeFileSync, existsSync } = require('node:fs');
const { join, resolve } = require('node:path');

const root = resolve(__dirname, '../..');
const evidence = resolve(process.argv[2] || join(root, '.tmp/pr05f'));
const read = name => readFileSync(join(evidence, name), 'utf8').replace(/^\uFEFF/, '');
const db = JSON.parse(read('draft-safety-result.json'));
const probe = JSON.parse(read('contract-probe.json'));
const gemini = JSON.parse(read('gemini-profile.json'));
const api = read('api-tests.log');
const python = read('python-tests.log');
const lab = read('lab-tests.log');

for (const text of ['progressive photos preserve same-wajan IDs', 'intake candidates use both signed identities',
  'OpenClaw owner session, official answers and recoverable report exports', 'multi-grade drafts are accepted',
  'OpenRouter gives read-only guidance on verified quotes', 'fail 0']) assert.ok(api.includes(text), text);
assert.match(python, /Ran \d+ tests[\s\S]*\bOK\b/);
assert.match(lab, /Ran \d+ tests[\s\S]*\bOK\b/);
assert.ok(python.includes('test_request_emits_digest_and_uses_grouped_candidate_evidence'));
assert.ok(lab.includes('test_view_is_read_only_and_preserves_all_five_statuses'));
assert.ok(db.checks.every(check => check.status === 'PASS'));
assert.ok(db.checks.some(check => check.name === 'Agent write boundary'));
assert.ok(Object.values(db.officialFinal).length >= 27 && Object.values(db.officialFinal).every(value => value === 0));
const native = existsSync(join(evidence, 'native-paddle.json')) ? JSON.parse(read('native-paddle.json')) : null;

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return Number((sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2).toFixed(3));
}

function row(id, name, status, provider, input, output, artifact, extra = {}) {
  return { id, name, status, provider, provider_status: status, execution_id: artifact ? 'pr05f-' + id : null,
    input, output, evidence: artifact ? [artifact] : [], confidence: null,
    validation: status === 'PASS' ? 'Validated on synthetic fixtures' : 'See verification limits',
    human_review: 'Depends on workflow', error: null, duration_ms: null, ...extra };
}

const cases = [
  row('capture','Capture and duplicate handling','PASS','Fake WhatsApp transport','Synthetic PNG and replay','One submission and one OCR job; changed payload rejected','draft-safety',{human_review:'Required after extraction'}),
  row('ocr','Classification and structured extraction','PASS','Paddle tokens and HTTP stub','Truck, production, unknown, and ambiguous notes','Versioned draft envelope; unknown routes to manual review','python-tests',{human_review:'Required for ambiguous or manual drafts'}),
  row('paddle','Native OCR smoke',native ? native.exit === 0 ? 'PASS' : 'FAIL' : 'NOT_RUN','Local PaddleOCR','Generated text and cached model files',native?.exit === 0 ? 'Synthetic digits recognized offline' : 'Native execution unverified',native ? 'native-paddle' : null,{duration_ms:native?.elapsed_ms ?? null}),
  row('progressive','Progressive notes and batch row identity','PASS','NestJS revision service','Revision photos and reused wajan','Document linkage and row IDs survive correction and replay','api-tests'),
  row('kloter','Authenticated intake candidates','PASS','NestJS and PostgreSQL','Synthetic signed matching and foreign factory records','Permitted same-scope candidates attached; ambiguous cases retained','api-tests',{human_review:'Required for ambiguous matching'}),
  row('lab-pair','GRADE and HASIL annotation pairing','PASS','PR-05D2 validation','Two-pass review with wrong-row challenge','Wrong-row evidence rejected in the annotation lab','lab-tests'),
  row('runtime-pair','GRADE and HASIL runtime evidence',probe.crossRowGeometry,'NestJS OCR envelope','Valid same-image boxes in distinct physical rows',probe.crossRowGeometry==='FAIL'?'Envelope accepted and no output clarification was requested':'Inconsistent geometry rejected or routed for clarification','contract-probe',{error:probe.crossRowGeometry==='FAIL'?'cross_row_evidence_accepted':null,human_review:'Resolve runtime gate before using the draft as proof'}),
  row('single-grade','Exactly one grade in official batch drafts','FAIL','NestJS production API','Synthetic authorized multi-grade draft with a note row','Existing batch API accepted the draft; product rule differs','api-tests',{error:'multi_grade_draft_accepted',human_review:'Confirm policy before changing the business API'}),
  row('evidence','Original image identity and evidence','PASS','Private local media and AJV','Image SHA-256, source boxes, and foreign-asset evidence','Original bytes verified; hash, bounds and foreign-asset errors rejected','api-tests'),
  row('review','Human review, correction, and notifications','PASS','NestJS and mock FCM','Ambiguity, stale quote, retry, and two factories','One review task; scoped evidence and mocked delivery recovery','draft-safety',{human_review:'Required; approval remains a separate authorized action'}),
  row('queue','OCR queue and retry','PASS','PostgreSQL and stub FastAPI','HTTP 503 then recovery with concurrent claims','One claim won; two recorded attempts and completed job','draft-safety',{duration_ms:median(db.timingsMs.ocrQueue)}),
  row('router','Agent routing and lifecycle','PASS','OpenClaw bridge with SDK mock','Account-scoped events and explicit commands','Revision and owner operations route through fixed contracts','api-tests',{duration_ms:median(db.timingsMs.agent)}),
  row('openrouter','OpenRouter adapter','PASS','Mock OpenRouter','Guidance request with primary 429','Bounded fallback and strict enum result','draft-safety',{duration_ms:median(db.timingsMs.provider)}),
  row('gemini','Gemini selective crop adapter','PASS','Mock Gemini Direct','Synthetic crop and typed candidate response','Bounded crop, disagreement handling and typed response verified','python-tests',{duration_ms:Number(gemini.median_ms.toFixed(3))}),
  row('owner','Conversational owner assistant','PASS','NestJS and fake OpenClaw transport','Pairing, scoped read, report command','Authorized query and report; grant and scope restrictions verified','api-tests'),
  row('writes','Agent business write boundary','PASS','NestJS and guarded PostgreSQL','Unauthorized validation, batch creation and agent action','401, 403 and 400; protected tables remained empty','draft-safety',{human_review:'Required for official business actions'}),
  row('trace','Production traceability','PASS','NestJS and PostgreSQL','Synthetic material attribution and lineage','Scoped facts returned; missing and inconsistent inputs held','api-tests'),
  row('analytics','Analytics and report data','PASS','NestJS and PostgreSQL','Synthetic summaries, grades, periods and ranking','Source snapshot and exact metrics; incomplete ranking withheld','api-tests'),
  row('export','Report export and recovery','PASS','NestJS PDF and XLSX workers','Frozen synthetic snapshot and storage/receipt retry','PDF and XLSX verified, requester scope enforced, mock receipt stored','draft-safety'),
  row('cache','Raster and catalog caches','PASS','In-process cache and fake Redis','Exact image replays and isolated catalog keys','Raster miss, hit, hit, miss; key/scope invalidation covered','python-tests'),
  row('langflow','Langflow proof-of-concept contract','PASS','Loopback REST stub','Owner access and equivalent read result','Parity and fail-closed behavior verified in isolated stub','api-tests'),
  row('dashboard','AI laboratory dashboard','PASS','PR-05D2 FastAPI lab','Reviewed synthetic capability metadata','Read-only view and all five statuses verified by route tests','lab-tests'),
  row('field','Prospective field photos and holdout','BLOCKED','PR-05D dataset gate','No separately authorized field sample','Synthetic output cannot establish prospective accuracy',null,{human_review:'Authorize and annotate an independent field set'}),
  row('live','External providers and device transport','NOT_RUN','Gemini, OpenRouter, Baileys, R2, Supabase and FCM','No live execution authorized','No live calls or operational messages',null),
  row('flutter-live','Connected Flutter browser flow','NOT_RUN','Existing Flutter application','Production-style connected client','Review API tested; Flutter browser validation outside this run',null),
  row('registry','General agent registry and model write tools','NOT_IMPLEMENTED','No registered generic agent framework','Existing SDK plugin and fixed enum commands','No independent registry or autonomous write tool found',null),
  row('direct-openai','Direct OpenAI adapter','NOT_IMPLEMENTED','No direct OpenAI adapter','Provider source inventory','OpenRouter uses its own compatible HTTP interface',null),
];

writeFileSync(join(root, 'PR05F_CAPABILITY_MATRIX.json'), JSON.stringify({
  schema_version:1, scope:'SYNTHETIC_LOCAL', capabilities:cases,
}, null, 2) + '\n');
