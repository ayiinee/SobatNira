const assert = require('node:assert/strict');
const test = require('node:test');
const { ReviewPush } = require('../dist/documents/review-push');

const selection = (intent = 'GUIDE_CONFIRMATION') => ({
  type: 'function', function: { name: 'select_help_intent', arguments: JSON.stringify({ intent }) },
});
const response = (...calls) => Response.json({ choices: [{ message: { tool_calls: calls } }] });
const valid = () => response(selection());

for (const [name, first, second, models, output] of [
  ['HTTP 429 recovers through the configured fallback', () => new Response(null,{status:429}), valid, 2, 'GUIDE_CONFIRMATION'],
  ['HTTP 500 and 503 exhaust the two-call budget', () => new Response(null,{status:500}), () => new Response(null,{status:503}), 2, undefined],
  ['HTTP 503 recovers through the configured fallback', () => new Response(null,{status:503}), valid, 2, 'GUIDE_CONFIRMATION'],
  ['network timeout and fallback failure', () => { throw new DOMException('fixture timeout','TimeoutError'); },
    () => { throw new TypeError('fixture unavailable'); }, 2, undefined],
  ['delayed body timeout after headers retries once', () => ({ok:true, json(){throw new DOMException('fixture timeout','TimeoutError');}}),
    valid, 2, 'GUIDE_CONFIRMATION'],
  ['invalid JSON fails closed', () => new Response('{'), valid, 1, undefined],
  ['missing structured fields fail closed', () => response({type:'function',function:{name:'select_help_intent',arguments:'{}'}}), valid, 1, undefined],
  ['duplicate tool responses fail closed', () => response(selection(),selection()), valid, 1, undefined],
  ['duplicate completion choices fail closed', () => Response.json({
    choices: Array.from({length:2}, () => ({message:{tool_calls:[selection()]}})),
  }), valid, 1, undefined],
  ['unknown actions fail closed', () => response(selection('APPROVE')), valid, 1, undefined],
  ['HTTP 401 does not repeat a rejected request', () => new Response(null,{status:401}), valid, 1, undefined],
]) {
  test('OpenRouter ' + name, async () => {
    const { createOperatorAgent } = await import('../integrations/openclaw/operator-agent.mjs');
    const calls = [];
    const agent = createOperatorAgent({
      key:'synthetic', model:'fixture/primary', fallbackModel:'fixture/fallback', providers:'fixture-provider',
      async request(url, opts) {
        assert.equal(new URL(url).hostname, 'openrouter.ai');
        assert.equal(opts.redirect, 'error');
        assert.ok(opts.signal instanceof AbortSignal);
        const payload = JSON.parse(opts.body);
        assert.deepEqual(payload.provider.only, ['fixture-provider']);
        assert.match(payload.messages[1].content, /\[EMAIL\]/);
        calls.push(payload.model);
        return (calls.length === 1 ? first : second)();
      },
    });
    assert.equal(await agent('Cara konfirmasi synthetic@example.invalid?'), output);
    assert.deepEqual(calls, ['fixture/primary','fixture/fallback'].slice(0,models));
  });
}

test('OpenRouter simultaneous requests keep fallback and outputs isolated', async () => {
  const { createOperatorAgent } = await import('../integrations/openclaw/operator-agent.mjs');
  const seen = new Map();
  const agent = createOperatorAgent({ key:'synthetic', model:'fixture/primary', fallbackModel:'fixture/fallback',
    providers:'fixture-provider', async request(_url, opts) {
      const { model, messages } = JSON.parse(opts.body);
      const input = messages[1].content;
      seen.set(input, [...(seen.get(input) ?? []), model]);
      await new Promise(resolve => setImmediate(resolve));
      if (input === 'first' && model === 'fixture/primary') return new Response(null,{status:429});
      return response(selection(input === 'first' ? 'RETAKE_PHOTO' : 'SHOW_DRAFT'));
    } });
  assert.deepEqual(await Promise.all([agent('first'),agent('second')]), ['RETAKE_PHOTO','SHOW_DRAFT']);
  assert.deepEqual(seen.get('first'), ['fixture/primary','fixture/fallback']);
  assert.deepEqual(seen.get('second'), ['fixture/primary']);
});

test('FCM adapter classifies terminal and retryable failures without transport retries', async t => {
  const flags = [
    [200, {name:'fixture-receipt'}, {receipt:'fixture-receipt'}], [200, undefined, 'UNKNOWN_DELIVERY'],
    [429, undefined, 'RETRY'], [500, undefined, 'UNKNOWN_DELIVERY'],
    [503, undefined, 'UNKNOWN_DELIVERY'], [403, undefined, 'FAILED'],
    [404, {error:{details:[{errorCode:'UNREGISTERED'}]}}, 'UNREGISTERED'], [null, undefined, 'UNKNOWN_DELIVERY'],
  ];
  const push = new ReviewPush({});
  let calls = 0;
  let index = 0;
  t.mock.method(push.google, 'getClient', async () => ({
    async request(options) {
      calls++;
      const [status,data] = flags[index];
      assert.equal(options.retry,false);
      assert.equal(options.timeout,8000);
      assert.deepEqual(options.data.message.data,{screen:'review'});
      if (status === null) throw new Error('synthetic timeout');
      return {status,data};
    },
  }));
  for (let i=0; i<flags.length; i++) {
    index = i;
    assert.deepEqual(await push.send('fixture-fcm', {installation_id:'a'.repeat(22)}), flags[i][2]);
  }
  assert.equal(calls, flags.length);
});

test('OpenRouter requires durable attempt start and completion before using a result or falling back', async () => {
  const { createOperatorAgent } = await import('../integrations/openclaw/operator-agent.mjs');
  let requests=0;
  const agent=createOperatorAgent({key:'synthetic',model:'fixture/primary',fallbackModel:'fixture/fallback',
    providers:'fixture-provider', request:async () => {
      requests++;
      return new Response(null,{status:429});
    }});
  assert.equal(await agent('Panduan?',async () => { throw new Error('fixture observation unavailable'); }),undefined);
  assert.equal(requests,0);
  const phases=[];
  assert.equal(await agent('Panduan?',async event => {
    phases.push(event.phase);
    if (event.phase==='finish') throw new Error('fixture completion unavailable');
  }),undefined);
  assert.equal(requests,1);
  assert.deepEqual(phases,['start','finish']);
});

test('Owner query withholds work or its result if the corresponding journal write fails', async t => {
  const {ExecutionLedger}=require('../dist/observability/execution-ledger');
  const {randomUUID}=require('node:crypto');
  const previous=process.env.AI_EXECUTION_LEDGER_ENABLED;
  process.env.AI_EXECUTION_LEDGER_ENABLED='true';
  t.after(()=>{
    if(previous===undefined) delete process.env.AI_EXECUTION_LEDGER_ENABLED;
    else process.env.AI_EXECUTION_LEDGER_ENABLED=previous;
  });
  const access={tenantId:randomUUID(),factoryId:randomUUID()};
  const scope=[access,'owner_query',randomUUID(),randomUUID()];
  let reads=0, unavailable='RUNNING';
  const states=[];
  const ledger=new ExecutionLedger({async query(_sql, [value]) {
    const state=JSON.parse(value).lifecycle_status;
    states.push(state);
    if (state===unavailable) throw new Error('synthetic journal failure');
  }});
  const operation=async()=>++reads;
  await assert.rejects(ledger.observeQuery(...scope,operation),/synthetic journal failure/);
  assert.equal(reads,0);
  unavailable='SUCCEEDED';
  await assert.rejects(ledger.observeQuery(...scope,operation),/synthetic journal failure/);
  assert.equal(reads,1);
  unavailable=undefined;
  assert.equal(await ledger.observeQuery(...scope,operation),2);
  assert.deepEqual(states,['RUNNING','RUNNING','SUCCEEDED','RUNNING','SUCCEEDED']);
});
