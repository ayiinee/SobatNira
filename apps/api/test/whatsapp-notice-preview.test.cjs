const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { existsSync } = require('node:fs');

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

// A bridge whose API answers one OCR_RESULT notice with a pending question; preview decides each image.
async function run({ preview = () => new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }), sendMedia } = {}) {
  const { createBridge } = await import('../integrations/openclaw/index.mjs');
  const notice = { id: randomUUID(), revision_id: randomUUID(), document_id: randomUUID(), claim_token: randomUUID(),
    kind: 'OCR_RESULT', phone_e164: '+620000000001', reply_to_id: 'photo-1', dispatch_v2: true };
  const events = [], results = [], observed = [], files = [];
  const bridge = createBridge({ apiUrl: 'http://127.0.0.1', token: 'fixture', previewTimeoutMs: 50,
    observe: event => observed.push(event),
    async request(url, options) {
      const path = url.pathname;
      if (path.endsWith('notices/protocol')) return Response.json({ version: 2 });
      if (path.endsWith('notices/claim')) return Response.json({ notice });
      if (path.endsWith('/begin')) return Response.json({ ready: true });
      if (path.endsWith('/result')) { results.push(JSON.parse(options.body)); events.push('result'); return Response.json({ acknowledged: true }); }
      if (path.endsWith('/preview')) {
        assert.equal(options.headers['X-Operator-Phone'], notice.phone_e164);
        return preview(url.searchParams.get('view'), options);
      }
      return Response.json({ id: notice.revision_id, document_id: notice.document_id, version: 1, processing_status: 'NEEDS_CLARIFICATION',
        operator_status: 'PENDING', extraction: null, issues: [], question_count: 1,
        pending_question: { id: 'q1', field_path: 'header.production_date' } });
    } });
  const sentMedia = sendMedia ?? (async message => {
    files.push(message.path);
    assert.ok(existsSync(message.path));
    events.push(`media:${message.path.match(/(overview|question)\.jpg$/)[1]}:${message.replyToId}`);
    return 'media-receipt';
  });
  await bridge.deliverNotice(async message => { events.push(`text:${message.replyToId}`); return 'text-receipt'; }, sentMedia);
  return { events, results, observed, files };
}

test('OCR notice sends overview and question images before the text', async () => {
  const { events, results, files, observed } = await run();
  assert.deepEqual(events, ['media:overview:photo-1', 'media:question:photo-1', 'text:photo-1', 'result']);
  assert.equal(results[0].outcome, 'SENT');
  assert.equal(results[0].provider_message_id, 'text-receipt');
  assert.ok(files.every(file => !existsSync(file)), 'temporary images removed');
  assert.ok(observed.some(event => event.event === 'whatsapp_notice_preview'));
});

test('preview failures never block the text', async () => {
  const cases = {
    missing: { preview: () => new Response(null, { status: 404 }) },
    rejected: { sendMedia: async () => { throw new Error('provider down'); } },
    stalled: { preview: (view, options) => new Promise((resolve, reject) =>
      options.signal.addEventListener('abort', () => reject(options.signal.reason))) },
  };
  for (const [name, setup] of Object.entries(cases)) {
    const { events, results } = await run(setup);
    assert.equal(events.filter(event => event.startsWith('text:')).length, 1, name);
    assert.equal(results.length, 1, name);
    assert.equal(results[0].outcome, 'SENT', name);
  }
});
