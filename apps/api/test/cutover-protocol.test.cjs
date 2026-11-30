const A=require('node:assert/strict');
const test=require('node:test');

for(const method of ['deliverNotice','deliverReportNotice']) {
  test(`${method} rejects a peer without protocol negotiation before a claim`,async()=>{
    const {createBridge}=await import('../integrations/openclaw/index.mjs');
    for(const response of [Response.json({}, {status:404}),Response.json({version:1})]) {
      const calls=[];
      const bridge=createBridge({apiUrl:'http://127.0.0.1:1',token:'synthetic',request:async (url,options)=>{
        calls.push([url.pathname,options.method??'GET']);
        return response;
      }});
      await A.rejects(bridge[method](()=>A.fail('An old server cannot authorize dispatch')));
      A.deepEqual(calls,[['/internal/v1/whatsapp/notices/protocol','GET']]);
    }
  });

  test(`${method} rejects a legacy lease returned by a different instance after negotiation`,async()=>{
    const {createBridge}=await import('../integrations/openclaw/index.mjs');
    const calls=[];
    const bridge=createBridge({apiUrl:'http://127.0.0.1:1',token:'synthetic',request:async (url,options)=>{
      calls.push([url.pathname,options.method??'GET']);
      if(calls.length===1) return Response.json({version:2});
      A.equal(options.headers['X-SobatNira-Dispatch-Protocol'],'2');
      return Response.json({notice:{dispatch_v2:false}});
    }});
    await A.rejects(bridge[method](()=>A.fail('A legacy lease must not send')));
    A.equal(calls.length,2);
    A.equal(calls[1][1],'POST');
    A.match(calls[1][0],/\/notices\/claim$/);
  });
}
