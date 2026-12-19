const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { pageNote, cell } = require('./integration/document-fixture.cjs');
const { fields } = require('../dist/documents/contracts');
const { previewBoxes, renderPreview } = require('../dist/documents/notice-preview');

const copy = import('../integrations/openclaw/operator-copy.mjs');
const at = (field, asset, bbox) => Object.assign(field, { evidence: [{ asset_id: asset, coordinate_space: 'ORIGINAL_IMAGE_NORMALIZED', bbox }] });

// Every field boxed on asset A along the page, one on asset B.
function boxedNote() {
  const note = pageNote([{ sticker: ['2026-11-17', 'P. Ari Fin', 9100], rows: [[1, '19:25', 257], [2, '19:45', 257]] }], '2026-11-17');
  let y = 0.05;
  for (const [, field] of fields(note)) { at(field, 'A', [0.1, y, 0.1, 0.02]); y += 0.025; }
  note.header.production_date = at(cell('production_date', '2026-11-17', 'AMBIGUOUS'), 'A', [0.6, 0.02, 0.1, 0.02]);
  note.cane_blocks[0].batches[1].output.hasil_kg.confidence = 0.5;
  at(note.header.chef, 'B', [0.5, 0.5, 0.1, 0.1]);
  return note;
}

test('previewBoxes keeps only evidence of the revision asset and tones like the text', async () => {
  const { fieldTone } = await copy;
  const note = boxedNote();
  const boxes = previewBoxes(note, 'A', 'overview');
  assert.ok(!boxes.some(box => box.bbox[0] === 0.5), 'asset B box drawn');
  const stickerLabel = path => /^cane_blocks\.(\d+)\.cane_label$/.test(path) && note.cane_blocks[path.split('.')[1]].sticker;
  const expected = fields(note).filter(([path, field]) => !stickerLabel(path) && field.evidence.some(item => item.asset_id === 'A') && fieldTone(field))
    .map(([, field]) => fieldTone(field));
  assert.deepEqual(boxes.map(box => box.tone), expected);
  assert.ok(boxes.some(box => box.tone === 'unread') && boxes.some(box => box.tone === 'unsure'));
  const pan = note.cane_blocks[0].batches[1].pan_number.evidence[0].bbox;
  assert.equal(boxes.find(box => box.bbox === pan).label, '2');
});

test('question view focuses the pending field and is empty without evidence', () => {
  const note = boxedNote();
  assert.deepEqual(previewBoxes(note, 'A', 'question', 'header.production_date'),
    [{ bbox: [0.6, 0.02, 0.1, 0.02], tone: 'focus' }]);
  note.header.shift.evidence = [];
  assert.deepEqual(previewBoxes(note, 'A', 'question', 'header.shift'), []);
  assert.deepEqual(previewBoxes(note, 'A', 'question', null), []);
  note.cane_blocks[0].cane_label.evidence = [];
  const [sticker] = previewBoxes(note, 'A', 'question', 'cane_blocks.0.cane_label');
  const parts = Object.values(note.cane_blocks[0].sticker).map(field => field.evidence[0].bbox);
  assert.equal(sticker.tone, 'focus');
  assert.ok(Math.abs(sticker.bbox[1] - Math.min(...parts.map(b => b[1]))) < 1e-9);
  assert.ok(Math.abs(sticker.bbox[1] + sticker.bbox[3] - Math.max(...parts.map(b => b[1] + b[3]))) < 1e-9);
});

const white = (width, height, orientation) => {
  const image = sharp({ create: { width, height, channels: 3, background: '#ffffff' } });
  return (orientation ? image.jpeg().withMetadata({ orientation }) : image.png()).toBuffer();
};

test('renderPreview crops, colours and orients', async () => {
  const box = { bbox: [0.4, 0.4, 0.1, 0.1], tone: 'ok', label: '1' };
  const out = await renderPreview(await white(2000, 1000), [box], 'overview');
  const meta = await sharp(out).metadata();
  assert.equal(meta.format, 'jpeg');
  assert.ok(meta.width <= 1280);
  // Crop is the box plus 4% of the photo on each side: x 720..1080, y 360..640 in source pixels.
  const scale = meta.width / 360;
  const { data, info } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
  const px = (x, y) => data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3);
  const [r, g, b] = px(Math.round(80 * scale), Math.round((40 + 50) * scale));
  assert.ok(g > r + 40 && g > b + 40, `edge pixel ${r},${g},${b}`);

  const turned = await sharp(await renderPreview(await white(2000, 1000, 6), [box], 'overview')).metadata();
  assert.ok(turned.height > turned.width, `${turned.width}x${turned.height}`);
  assert.ok(!turned.orientation || turned.orientation === 1);

  const zoom = await sharp(await renderPreview(await white(4000, 3000), [{ bbox: [0.5, 0.5, 0.02, 0.01], tone: 'focus' }], 'question')).metadata();
  assert.ok(zoom.width <= 1024);
});

test('the kloter code of a pasted sticker gets no box of its own', () => {
  const note = pageNote([{ sticker: ['2026-11-17', 'P. Ari Fin', 9100], rows: [[1, '19:25', 257]] }], '2026-11-17');
  for (const [, field] of fields(note)) field.evidence = [{ asset_id: 'a', coordinate_space: 'ORIGINAL_IMAGE_NORMALIZED', bbox: [0.1, 0.1, 0.1, 0.02] }];
  note.cane_blocks[0].cane_label = cell('cane_label', 'TGL PROD. : 17-11-', 'ILLEGIBLE');
  note.cane_blocks[0].cane_label.evidence = [{ asset_id: 'a', coordinate_space: 'ORIGINAL_IMAGE_NORMALIZED', bbox: [0.5, 0.5, 0.1, 0.02] }];
  assert.equal(previewBoxes(note, 'a', 'overview').some(box => box.bbox[0] === 0.5), false);
});
