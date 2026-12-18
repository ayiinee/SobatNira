const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { optionalField, validNote } = require('../dist/documents/contracts');

const example = name => JSON.parse(readFileSync(resolve(__dirname, '../../../docs/ai/examples', `${name}.example.json`), 'utf8'));

test('notes follow the factory forms and older notes stay valid', () => {
  const truck = example('truck-arrival-note');
  assert.equal('receiving_operator' in truck.header, false);
  assert.equal(validNote(truck, 'TRUCK_ARRIVAL_NOTE'), true);
  assert.equal(validNote({ ...truck, header: { ...truck.header, receiving_operator: truck.header.supplier_name } }, 'TRUCK_ARRIVAL_NOTE'), true);

  const page = example('production-note-progressive-update');
  const [block] = page.cane_blocks;
  assert.deepEqual(Object.keys(block.sticker), ['receipt_date', 'supplier_name', 'brix', 'cane_type', 'net_weight_kg']);
  assert.deepEqual(Object.keys(block.section), ['production_date', 'shift', 'chef']);
  assert.equal(validNote(page, 'PRODUCTION_NOTE'), true);
  const changed = over => validNote({ ...page, cane_blocks: [{ ...block, ...over }] }, 'PRODUCTION_NOTE');
  assert.equal(changed({ slot: undefined, sticker: undefined, section: undefined }), true);
  assert.equal(changed({ slot: 7 }), false);
  assert.equal(changed({ batches: [{ ...block.batches[0], slot: 31 }] }), false);
  const tambah = { ...block.batches[0].output.hasil_kg, normalized_value: 'lima', status: 'READ' };
  assert.equal(changed({ batches: [{ ...block.batches[0], output: { ...block.batches[0].output, tambah_kg: tambah } }] }), false);
});

test('only fields that decide the record can hold it back', () => {
  for (const path of ['header.brix', 'header.vehicle_number', 'cane_blocks.0.sticker.net_weight_kg', 'cane_blocks.0.section.chef',
    'cane_blocks.0.batches.1.cooking.gamping', 'cane_blocks.0.batches.1.cooking.isi_kg', 'cane_blocks.0.batches.1.output.tambah_kg']) {
    assert.equal(optionalField(path), true, path);
  }
  for (const path of ['header.net_weight_kg', 'header.production_date', 'cane_blocks.0.section.production_date', 'cane_blocks.0.cane_label', 'cane_blocks.0.batches.1.pan_number',
    'cane_blocks.0.batches.1.cooking.jam_turun', 'cane_blocks.0.batches.1.output.grade', 'cane_blocks.0.batches.1.output.hasil_kg']) {
    assert.equal(optionalField(path), false, path);
  }
});
