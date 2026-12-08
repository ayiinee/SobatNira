const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { documentFixture, pageNote, truckNote } = require('../integration/document-fixture.cjs');

const OWNER = '+12025550111', ADMIN = '+12025550112';
const makmur = { sticker: ['2026-11-16', 'Kebun Makmur', 9500], rows: [[1, '19:40', 82], [2, '20:15', 80]] };
const rejo = { sticker: ['2026-11-16', 'Kebun Rejo', 8640], rows: [[3, '21:10', 81], [4, '21:55', 79]] };
const [MKM, REJ] = ['MKM-161126-1A', 'REJ-161126-1A'];

/** The document flow with WhatsApp for admins and owners switched on. */
async function rolesFixture(t, { make = documentFixture } = {}) {
  process.env.WHATSAPP_ROLES_ENABLED = 'true';
  t.after(() => { delete process.env.WHATSAPP_ROLES_ENABLED; });
  const f = await make(t);
  const { WhatsAppLinks } = require('../../dist/whatsapp/links.js');
  const links = f.app.get(WhatsAppLinks);
  const link = async (as, phone, at) => {
    const { body } = await f.api('whatsapp-link', { as, method: 'POST', body: { phone }, at });
    return links.connect(phone, body.code);
  };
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
  return { ...f, links, link, accessOf, truck, page, validate, giveBack, approve, book, milling };
}

module.exports = { ADMIN, MKM, OWNER, REJ, makmur, pageNote, rejo, rolesFixture, truckNote };
