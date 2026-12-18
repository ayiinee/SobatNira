const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const { documentFixture, pageNote, truckNote } = require('../integration/document-fixture.cjs');

const OWNER = '+12025550111', ADMIN = '+12025550112';
const makmur = { sticker: ['2026-11-16', 'Kebun Makmur', 9500], rows: [[1, '19:40', 82], [2, '20:15', 80]] };
const rejo = { sticker: ['2026-11-16', 'Kebun Rejo', 8640], rows: [[3, '21:10', 81], [4, '21:55', 79]] };
const [MKM, REJ] = ['MKM-161126-1A', 'REJ-161126-1A'];

/** The document flow with WhatsApp for admins and owners switched on. */
async function rolesFixture(t, { make = documentFixture } = {}) {
  process.env.WHATSAPP_ROLES_ENABLED = 'true';
  t.after(() => { delete process.env.WHATSAPP_ROLES_ENABLED; });
  // Numbers, queue and schedule span every factory of the database, so test files that use them take turns.
  const turn = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await turn.connect();
  await turn.query("SELECT pg_advisory_lock(hashtext('whatsapp-roles-tests'))");
  // Numbers left behind by an interrupted run.
  await turn.query('UPDATE sobatnira.whatsapp_links SET revoked_at=now() WHERE revoked_at IS NULL');
  // A failed fixture must still free the lock, else the process and every other WhatsApp test file wait forever.
  const f = await make(t).catch(async error => { await turn.end(); throw error; });
  // After hooks run in order, so the lock is freed only after the fixture has cleaned up.
  t.after(() => turn.end());
  const { WhatsAppLinks } = require('../../dist/whatsapp/links.js');
  const links = f.app.get(WhatsAppLinks);
  const link = async (as, phone, at) => {
    const { body } = await f.api('whatsapp-link', { as, method: 'POST', body: { phone }, at });
    return asAdapter(() => links.connect(phone, body.code));
  };
  const { asService } = require('../../dist/auth/factory-principal.js');
  const asAdapter = work => asService('adapter', work);
  const accessOf = role => ({ userId: role === 'owner' ? f.owner : f.reviewer, tenantId: f.tenant, tenantName: 'Synthetic blueprint tenant',
    factoryId: f.factory, factoryName: 'Synthetic factory', role });
  /** Photo and KIRIM of one receipt; the same moment for both. */
  const truck = async ({ sticker: [date, supplier, weight] }, at) => {
    const target = await f.send(truckNote({ date, supplier, weight }), { at });
    const sent = await f.act(target, 'CONFIRM', {}, { at });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    return target;
  };
  const page = async (sections, at, date) => {
    const target = await f.send(pageNote(sections, date), { at });
    // A later photo of a known page moves to that page's document.
    const { rows: [sheet] } = await f.admin.query(`SELECT document_id FROM ${f.schema}.document_revisions WHERE id=$1`, [target.revision_id]);
    Object.assign(target, sheet);
    const sent = await f.act(target, 'CONFIRM', {}, { at });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    return { ...target, ...sent.body };
  };
  const validate = async (target, body) => {
    const task = await f.task(target);
    const result = await f.mobile(`documents/${target.document_id}/validate`, 'POST', { revision_id: task.revision_id,
      expected_version: task.version, decision: 'VALIDATED', ...body });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body;
  };
  const giveBack = async (target, followUp = true) => {
    const task = await f.task(target);
    const result = await f.mobile(`documents/${target.document_id}/return`, 'POST', { revision_id: task.revision_id,
      expected_version: task.version, reason_code: 'DATA_MISMATCH', comment: 'Periksa lagi', request_operator_follow_up: followUp });
    assert.equal(result.status, 200, JSON.stringify(result.body));
  };
  /** A receipt the admin approves into a new lot named after its kloter code. */
  const approve = async (target, supplier) => {
    const { kloter } = await f.status(target);
    const id = randomUUID();
    await f.admin.query('INSERT INTO sobatnira.lots(id,tenant_id,factory_id,supplier_id,received_at,display_code) VALUES ($1,$2,$3,$4,$5,$6)',
      [id, f.tenant, f.factory, f.suppliers[supplier], kloter.arrived_at, kloter.code]);
    await validate(target, { lot_id: id, supplier_id: f.suppliers[supplier] });
    return { id, code: kloter.code };
  };
  const book = async (sticker, at) => approve(await truck(sticker, at), sticker.sticker[1]);
  const milling = (lot, occurred_at) => ({ cane_label: lot.code, lot_id: lot.id, occurred_at, juice_produced_liters: '230' });
  /** Approved batches of one lot, each with its kilograms per grade. */
  const cooked = async (lot, batches) => {
    for (const [index, grades] of batches.entries()) {
      const id = randomUUID(), total = Object.values(grades).reduce((sum, kg) => sum + kg, 0);
      await f.admin.query(`INSERT INTO sobatnira.production_batches(id,tenant_id,factory_id,lot_id,code,wok_number,occurred_at,quantity_ml,
          physical_weight_kg,status,input_hash,created_by,approved_by,approved_at)
        VALUES ($1,$2,$3,$4,$5,$6,'2026-11-16T20:00:00+07:00',115000,$7,'approved',$8,$9,$9,now())`,
      [id, f.tenant, f.factory, lot.id, `BATCH-${id.slice(0, 8)}`, index + 1, total, 'a'.repeat(64), f.reviewer]);
      for (const [code, kg] of Object.entries(grades)) {
        await f.admin.query('INSERT INTO sobatnira.batch_grade_results(batch_id,code,weight_kg,price_per_kg_rupiah) VALUES ($1,$2,$3,15000)', [id, code, kg]);
      }
    }
  };
  return { ...f, asAdapter, truckNote, cooked, links, link, accessOf, truck, page, validate, giveBack, approve, book, milling };
}

module.exports = { ADMIN, MKM, OWNER, REJ, makmur, pageNote, rejo, rolesFixture, truckNote };
