import { AsyncLocalStorage } from 'node:async_hooks';
import { createHmac } from 'node:crypto';
import { Pool, PoolClient } from 'pg';

export type ServicePrincipal = 'adapter' | 'media' | 'ocr_worker' | 'export' | 'push' | 'collector' | 'reconcile';
type Principal = { kind:'user'; actor:string; factory?:string } | { kind:ServicePrincipal|'probe' };
const request = new AsyncLocalStorage<{principal?:Principal}>();

export function requestIdentity<T>(work:()=>T):T {
  return request.run({},work);
}

export function verifiedUser(actor:string, factory?:string) {
  const context=request.getStore();
  if (context) context.principal={kind:'user',actor:actor.toLowerCase(),factory:factory?.toLowerCase()};
}

export function verifiedAdapter() {
  const context=request.getStore();
  if (context) context.principal={kind:'adapter'};
}

export function asFactoryUser<T>(actor:string,factory:string | undefined,work:()=>T):T {
  return request.run({principal:{kind:'user',actor:actor.toLowerCase(),factory:factory?.toLowerCase()}},work);
}

export function asService<T>(kind:ServicePrincipal,work:()=>T):T {
  return request.run({principal:{kind}},work);
}

export async function bindDatabasePrincipal(client:PoolClient,key:string, principal=request.getStore()?.principal) {
  if (!principal) return;
  const {rows:[bound]}=await client.query<{pid:number;login:string;transaction:string}>(
    'SELECT pg_backend_pid() AS pid, session_user::text AS login, pg_current_xact_id()::text AS transaction');
  const value=JSON.stringify({v:1,...principal,...bound});
  const mac=createHmac('sha256',Buffer.from(key,'hex')).update(value).digest('hex');
  await client.query(`SELECT set_config('sobatnira.request_payload',$1,true),
    set_config('sobatnira.request_signature',$2,true)`,[value,mac]);
  await client.query('SELECT sobatnira.assert_bound_request()');
}

export async function probeDatabasePrincipal(pool:Pool,key:string) {
  const client=await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    await bindDatabasePrincipal(client,key,{kind:'probe'});
    await client.query('ROLLBACK');
  } catch {
    await client.query('ROLLBACK').catch(()=>{});
    throw new Error('PostgreSQL: Factory identity configuration was not verified.');
  } finally { client.release(); }
}
