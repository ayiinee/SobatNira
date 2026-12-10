const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { basename, join } = require('node:path');
const { test } = require('node:test');

const OWNER = '+12025550111';
const failure = status => Object.assign(new Error('x'), { status });
const note = (attachment = false, more = {}) => ({ id: randomUUID(), claim_token: randomUUID(), to: OWNER, text: 'Halo', reply_to_id: null, attachment, ...more });

async function fixture(t, { answer = {}, queue = [], file = { bytes: Buffer.from('png'), name: 'grafik.png' }, ready = true } = {}) {
  const { createRoles } = await import('../integrations/openclaw/roles.mjs');
  const tempDir = mkdtempSync(join(tmpdir(), 'roles-test-'));
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const calls = [], sent = [];
  let time = Date.now();
  const transport = { receipt: 'wa-1', fail: null, beforeDispatch: false };
  const roles = createRoles({ tempDir, now: () => time,
    async call(path, options = {}) {
      calls.push([path, options.body ? JSON.parse(options.body) : null, options]);
      if (path === 'roles/messages') { if (answer instanceof Error) throw answer; return answer; }
      if (path.endsWith('/claim')) return { message: queue.shift() ?? null };
      if (path.endsWith('/begin')) return { ready };
      return { acknowledged: true };
    },
    async download() { if (file instanceof Error) throw file; return file; },
    async send({ onDispatch, ...message }) {
      if (transport.offline) throw new Error('No active WhatsApp Web listener');
      sent.push(message); onDispatch();
      if (transport.fail) throw transport.fail;
      return transport.receipt;
    },
    async sendMedia({ onDispatch, ...message }) {
      if (transport.offline) throw new Error('No active WhatsApp Web listener');
      sent.push({ ...message, name: basename(message.path), content: readFileSync(message.path, 'utf8') });
      if (!transport.beforeDispatch) onDispatch();
      if (transport.fail) { const error = transport.fail; transport.fail = null; throw error; }
      return transport.receipt;
    } });
  const result = () => calls.findLast(([path]) => path.endsWith('/result'))?.[1];
  const event = (text, more = {}) => ({ phone: OWNER, messageId: 'in-1', quote: null, text, media: false, ...more });
  return { roles, calls, sent, transport, tempDir, result, event, later: ms => { time += ms; } };
}

test('a reply is sent through the claim and quotes the question', async t => {
  const message = note(); delete message.to;
  const f = await fixture(t, { answer: { target: 'chat', message } });
  assert.deepEqual(await f.roles.route(f.event('stok', { quote: 'q-1' })), { sent: true });
  assert.deepEqual(f.calls[0][1], { phone: OWNER, chat: OWNER, message_id: 'in-1', quoted_message_id: 'q-1', text: 'stok', media: false });
  assert.deepEqual(f.sent, [{ to: OWNER, text: 'Halo', replyToId: 'in-1' }]);
  assert.deepEqual(f.result(), { claim_token: message.claim_token, outcome: 'SENT', provider_message_id: 'wa-1' });
});

test('answers without a saved message, and answered ones', async t => {
  assert.deepEqual(await (await fixture(t, { answer: { target: 'chat', text: 'Diputus' } })).roles.route({ phone: OWNER, messageId: 'a', text: 'PUTUS' }), { text: 'Diputus', sent: false });
  assert.deepEqual(await (await fixture(t, { answer: { target: 'chat', message: null } })).roles.route({ phone: OWNER, messageId: 'a', text: 'stok' }), { sent: true });
  assert.equal(await (await fixture(t, { answer: { target: 'operator' } })).roles.route({ phone: OWNER, messageId: 'a', text: 'halo' }), 'operator');
});

test('operator work goes on when the new route fails', async t => {
  for (const error of [failure(500), failure(503), failure(undefined)]) {
    const f = await fixture(t, { answer: error });
    for (const text of ['STATUS', 'kirim', 'UBAH 2 HASIL 26', 'JAWAB 5', '82', '19:40']) assert.equal(await f.roles.route(f.event(text)), 'operator', text);
    assert.equal(await f.roles.route(f.event('', { media: true })), 'operator');
    assert.match((await f.roles.route(f.event('stok tebu berapa'))).text, /gangguan/);
    assert.ok(f.calls.every(([, , options]) => options.signal), 'every call has a time limit');
  }
  // The API has the feature switched off, or does not know it yet.
  const off = await fixture(t, { answer: failure(404) });
  assert.equal(await off.roles.route(off.event('halo')), 'operator');
});

test('a picture carries the text and leaves no file behind', async t => {
  const f = await fixture(t, { queue: [note(true), note(true)] });
  assert.equal(await f.roles.deliver(), true);
  assert.deepEqual([f.sent[0].text, f.sent[0].name, f.sent[0].content], ['Halo', 'grafik.png', 'png']);
  f.transport.fail = new Error('socket');
  await f.roles.deliver();
  assert.equal(f.sent.length, 2, 'a send that may have arrived is not repeated');
  assert.equal(f.result().outcome, 'UNKNOWN_DELIVERY');
  assert.deepEqual(readdirSync(f.tempDir), []);
  assert.equal(await f.roles.deliver(), false);
});

test('without its picture the text still goes out', async t => {
  const missing = await fixture(t, { queue: [note(true)], file: failure(404) });
  await missing.roles.deliver();
  assert.match(missing.sent[0].text, /^Halo\n\nLampiran/);
  assert.equal(missing.result().outcome, 'SENT');
  const refused = await fixture(t, { queue: [note(true)] });
  Object.assign(refused.transport, { fail: new Error('not allowed'), beforeDispatch: true });
  await refused.roles.deliver();
  assert.match(refused.sent[1].text, /^Halo\n\nLampiran/);
  assert.equal(refused.result().outcome, 'SENT');
  assert.deepEqual(readdirSync(refused.tempDir), []);
});

test('a message WhatsApp never got is reported for another attempt', async t => {
  const f = await fixture(t, { queue: [note(), note(true), note()] });
  f.transport.offline = true;
  for (const kind of ['text', 'picture']) {
    await f.roles.deliver();
    assert.deepEqual([f.sent, f.result().outcome], [[], 'RETRY'], kind);
  }
  Object.assign(f.transport, { offline: false, fail: new Error('socket') });
  await f.roles.deliver();
  assert.equal(f.result().outcome, 'UNKNOWN_DELIVERY', 'handed over, so it may have arrived');
});

test('only commands and photos of operators have the short time limit', async t => {
  const limits = [];
  t.mock.method(AbortSignal, 'timeout', ms => { limits.push(ms); return new AbortController().signal; });
  const f = await fixture(t, { answer: { target: 'chat', message: null } });
  for (const text of ['STATUS', '2', 'stok']) await f.roles.route(f.event(text));
  assert.deepEqual(limits, [5_000, 14_000, 14_000]);
});

test('no receipt is an uncertain delivery, and a refused begin sends nothing', async t => {
  const f = await fixture(t, { queue: [note()] });
  f.transport.receipt = undefined;
  await f.roles.deliver();
  assert.equal(f.result().outcome, 'UNKNOWN_DELIVERY');
  const g = await fixture(t, { queue: [note()], ready: false });
  await g.roles.deliver();
  assert.deepEqual([g.sent, g.result()], [[], undefined]);
});

test('a stranger is answered once a day and the photo is asked to be deleted', async t => {
  const f = await fixture(t, { answer: { target: 'stranger' } });
  const first = await f.roles.route(f.event('', { media: true }));
  assert.match(first.text, /belum terdaftar/);
  assert.equal((await f.roles.route(f.event('halo'))).text, undefined);
  f.later(24 * 3_600_000 + 1);
  assert.match((await f.roles.route(f.event('halo'))).text, /belum terdaftar/);
});

test('only staged files are deleted', async t => {
  const { discardStaged } = await import('../integrations/openclaw/roles.mjs');
  const root = mkdtempSync(join(tmpdir(), 'staged-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const media = join(root, 'media'), inside = join(media, 'inbound', 'a.jpg'), outside = join(root, 'b.jpg');
  mkdirSync(join(media, 'inbound'), { recursive: true });
  writeFileSync(inside, 'a'); writeFileSync(outside, 'b');
  await discardStaged(media, [{ path: inside }, { path: outside }, { path: join(media, '..', 'b.jpg') }, { path: media }, { path: join(media, 'none.jpg') }, {}]);
  assert.deepEqual([existsSync(inside), existsSync(outside)], [false, true]);
});

test('operator notices go first and never wait for roles messages', async () => {
  const { createTurns } = await import('../integrations/openclaw/roles.mjs');
  const order = [];
  const turns = createTurns(async () => { order.push('operator'); }, async () => { order.push('roles'); return new Promise(() => {}); });
  turns.next(); await new Promise(setImmediate);
  turns.next(); await new Promise(setImmediate);
  assert.deepEqual(order, ['operator', 'roles', 'operator']);
  const only = []; const without = createTurns(async () => { only.push('operator'); });
  without.next(); await without.idle();
  assert.deepEqual(only, ['operator']);
});

test('the plugin uses the new route only when it is switched on', async t => {
  const { default: plugin } = await import('../integrations/openclaw/index.mjs');
  const root = mkdtempSync(join(tmpdir(), 'plugin-'));
  const names = ['SOBATNIRA_API_URL', 'WHATSAPP_ADAPTER_INTERNAL_TOKEN', 'SOBATNIRA_MODE', 'WHATSAPP_ROLES_ENABLED', 'OWNER_AGENT_ENABLED'], before = names.map(name => process.env[name]);
  t.after(() => { rmSync(root, { recursive: true, force: true }); names.forEach((name, index) => before[index] === undefined ? delete process.env[name] : process.env[name] = before[index]); });
  Object.assign(process.env, { SOBATNIRA_API_URL: 'http://127.0.0.1', WHATSAPP_ADAPTER_INTERNAL_TOKEN: 'x'.repeat(32), SOBATNIRA_MODE: 'local', OWNER_AGENT_ENABLED: 'true' });
  const paths = [];
  let down = false;
  t.mock.method(globalThis, 'fetch', async url => { if (down) throw new Error('down'); paths.push(url.pathname); return Response.json(url.pathname.endsWith('roles/messages') ? { target: 'stranger' } : { items: [] }); });
  for (const enabled of ['false', 'true']) {
    process.env.WHATSAPP_ROLES_ENABLED = enabled;
    paths.length = 0;
    let dispatch; const sent = [], photo = join(root, 'p.jpg');
    writeFileSync(photo, 'x');
    plugin.register({ config: {}, pluginConfig: { accountId: 'work', mediaDir: root }, logger: { warn() {} }, registerService() {},
      on(name, callback) { if (name === 'reply_dispatch') dispatch = callback; }, runtime: { channel: { outbound: { loadAdapter() {} } } } });
    const say = ctx => dispatch({ ctx: { MessageSid: randomUUID(), Timestamp: Date.now(), SenderE164: OWNER, ...ctx }, originatingChannel: 'whatsapp', originatingAccountId: 'work',
      originatingChatType: 'direct', sendPolicy: 'allow' }, { recordProcessed() {}, dispatcher: { sendFinalReply({ text }) { sent.push(text); return true; }, getQueuedCounts: () => ({}) } });
    await say({ BodyForCommands: 'halo' });
    assert.equal(paths.some(path => path.includes('/roles/')), enabled === 'true');
    assert.equal(sent.length, 1);
    if (enabled === 'true') {
      await say({ BodyForCommands: '', media: [{ path: photo, contentType: 'image/jpeg' }] });
      assert.equal(existsSync(photo), false);
      assert.equal(sent.length, 1);
      paths.length = 0;
      await say({ BodyForCommands: 'ASISTEN stok' });
      assert.ok(paths.length && paths.every(path => path.endsWith('roles/messages')), 'this route replaces the earlier assistant');
      down = true;
      writeFileSync(photo, 'x');
      await say({ BodyForCommands: '', media: [{ path: photo, contentType: 'image/jpeg' }] });
      assert.equal(existsSync(photo), false, 'nobody could say whose photo this is');
    }
  }
});

test("owner-agent 409 AI_REPORT_QUOTA_EXHAUSTED replies 'Kuota laporan AI bulan ini sudah terpakai. Laporan baru bisa dibuat lagi bulan depan atau setelah paket ditambah.'", async () => {
  const { createBridge } = await import('../integrations/openclaw/index.mjs');
  const bridge = createBridge({ apiUrl: 'http://127.0.0.1', token: 'synthetic', mediaDir: tmpdir(), ownerAgent: true,
    request: async () => Response.json({ message: 'AI_REPORT_QUOTA_EXHAUSTED' }, { status: 409 }) });
  const { text } = await bridge.handle({ senderId: OWNER, conversationId: OWNER, messageId: 'q-1', timestamp: Date.now(),
    body: 'ASISTEN buat laporan kemarin' }, {});
  assert.equal(text, 'Kuota laporan AI bulan ini sudah terpakai. Laporan baru bisa dibuat lagi bulan depan atau setelah paket ditambah.');
});
