const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const sharp = require('sharp');
const { NotFoundException, ServiceUnavailableException } = require('@nestjs/common');
const { pageNote } = require('./integration/document-fixture.cjs');
const { fields } = require('../dist/documents/contracts');
const { Intake } = require('../dist/documents/intake');

const ASSET = '11111111-1111-4111-8111-111111111111';
const DOC = '22222222-2222-4222-8222-222222222222';
const REV = '33333333-3333-4333-8333-333333333333';

async function setup({ question = null, tamper = false, parent = null, answered = false, current = REV } = {}) {
  const photo = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#ffffff' } }).png().toBuffer();
  const note = pageNote([{ sticker: ['2026-11-17', 'P. Ari Fin', 9100], rows: [[1, '19:25', 257]] }], '2026-11-17');
  let y = 0.05;
  for (const [, field] of fields(note)) {
    field.evidence = [{ asset_id: ASSET, coordinate_space: 'ORIGINAL_IMAGE_NORMALIZED', bbox: [0.1, y, 0.1, 0.02] }];
    y += 0.03;
  }
  const asset = { id: ASSET, object_key: 'a'.repeat(64), mime_type: 'image/png', size_bytes: photo.length,
    sha256: createHash('sha256').update(photo).digest('hex') };
  const queries = [];
  const db = { query: async (sql, values) => {
    queries.push(values);
    return { rows: sql.includes('document_revisions') ? (answered ? [{ shown: 1 }] : []) : [asset] };
  } };
  const media = { verifiedRead: async (key, expected) => {
    assert.equal(key, asset.object_key);
    if (tamper || expected.sha256 !== asset.sha256) throw new ServiceUnavailableException('Ukuran media tersimpan tidak valid');
    return photo;
  } };
  const intake = new Intake(db, media);
  const calls = [];
  intake.status = async (phone, document, revision) => {
    calls.push([phone, document, revision]);
    if (phone !== '+620000000001') throw new NotFoundException('Revisi aktif tidak ditemukan');
    return { id: current, submission_id: 'sub', parent_revision_id: parent, extraction: note, pending_question: question };
  };
  return { intake, calls, queries };
}

test('operator gets an overview preview of their own revision', async () => {
  const { intake, calls, queries } = await setup();
  const jpeg = await intake.preview('+620000000001', DOC, REV, 'overview');
  assert.deepEqual([...jpeg.subarray(0, 2)], [0xff, 0xd8]);
  assert.deepEqual(calls, [['+620000000001', DOC, REV]]);
  assert.deepEqual(queries, [['sub']]);
  await assert.rejects(intake.preview('+620000000002', DOC, REV, 'overview'), NotFoundException);
  assert.equal(await intake.preview('+620000000001', DOC, REV, 'question'), null);
});

test('question preview zooms the pending field', async () => {
  const { intake } = await setup({ question: { id: 'q', field_path: 'header.production_date' } });
  const jpeg = await intake.preview('+620000000001', DOC, REV, 'question');
  assert.equal((await sharp(jpeg).metadata()).format, 'jpeg');
});

test('preview refuses a photo whose bytes no longer match', async () => {
  const { intake } = await setup({ tamper: true });
  await assert.rejects(intake.preview('+620000000001', DOC, REV, 'overview'), ServiceUnavailableException);
});

test('an answer to a question does not send the whole photo again', async () => {
  const question = { id: 'q', field_path: 'header.production_date' };
  const answered = await setup({ question, parent: 'p', answered: true });
  assert.equal(await answered.intake.preview('+620000000001', DOC, REV, 'overview'), null);
  assert.ok(await answered.intake.preview('+620000000001', DOC, REV, 'question'));
  // A retry after a failed reading, or a new photo, never showed the page: the overview goes out.
  const retried = await setup({ question, parent: 'p', answered: false });
  assert.ok(await retried.intake.preview('+620000000001', DOC, REV, 'overview'));
});

test('a revision that moved on in the meantime gets no preview', async () => {
  const { intake } = await setup({ question: { id: 'q', field_path: 'header.production_date' }, current: '44444444-4444-4444-8444-444444444444' });
  assert.equal(await intake.preview('+620000000001', DOC, REV, 'question'), null);
});
