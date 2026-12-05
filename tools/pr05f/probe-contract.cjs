const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const { fields, readEnvelope } = require(path.join(root, 'apps/api/dist/documents/contracts'));
const { operatorChecks } = require(path.join(root, 'apps/api/dist/documents/operator-readiness'));

const note = require(path.join(root, 'docs/ai/examples/production-note-progressive-update.example.json'));
const ids = Object.fromEntries(['request_id', 'document_id', 'submission_id', 'revision_id', 'source_asset_id']
  .map(name => [name, randomUUID()]));
const box = (y) => ({ asset_id: ids.source_asset_id, coordinate_space: 'ORIGINAL_IMAGE_NORMALIZED', bbox: [.2, y, .05, .03] });
for (const [, field] of fields(note)) field.evidence = field.evidence.map(() => box(.2));
const row = note.cane_blocks[0].batches[0];
Object.assign(row.output.grade, { raw_value: 'AP', normalized_value: 'AP', status: 'READ', evidence: [box(.2)] });
Object.assign(row.output.hasil_kg, { raw_value: '25', normalized_value: 25, status: 'READ', evidence: [box(.75)] });
const sourceHash = 'a'.repeat(64);
const envelope = { ...ids, schema_version: '1.0.0', document_type: 'PRODUCTION_NOTE', status: 'COMPLETED',
  extraction: note, issues: [], processing: { ocr_engine: 'SYNTHETIC', started_at: '2026-11-16T03:30:00Z',
    duration_ms: 1, source_sha256: sourceHash } };
assert.equal(row.output.grade.evidence[0].asset_id, row.output.hasil_kg.evidence[0].asset_id);
assert.ok(row.output.grade.evidence[0].bbox[1] + row.output.grade.evidence[0].bbox[3] < row.output.hasil_kg.evidence[0].bbox[1]);

let accepted = false, clarification = false;
try {
  const extracted = readEnvelope(envelope, ids, sourceHash);
  accepted = true;
  const { questions, documentBlocked } = operatorChecks(extracted.extraction, extracted.issues);
  clarification = documentBlocked || [...questions.keys()].some(key => key.startsWith('cane_blocks.0.batches.0.output.'));
} catch (error) {
  if (error.message !== 'INVALID_OCR_CONTRACT') throw error;
}
process.stdout.write(JSON.stringify({ crossRowGeometry: accepted && !clarification ? 'FAIL' : 'PASS',
  envelopeAccepted: accepted, outputClarification: clarification }) + '\n');
