import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { ClientConfig } from 'pg';
import type { PreflightTarget } from './migration-preflight';

const ttl=15*60_000;
const digest=/^[a-f0-9]{64}$/;
const artifact=/^sha256:[a-f0-9]{64}$/;
const label=/^[a-z0-9][a-z0-9_.:-]{0,79}$/i;
const base64=/^[A-Za-z0-9_-]+$/;
type Status='PASS'|'BLOCKED'|'NOT_RUN';
type Process={id:string; version:string; protocol:1|2; state:'STOPPED'|'READY'|'RUNNING'};
type Binding={target:PreflightTarget; environment:string; cohort:string; databaseFingerprint:string};
type Trust=Binding & { currentVersion:string; legacyVersions:string[]; applicationRoles:string[];
  inventoryKey:KeyObject; approvalKey:KeyObject; trustSha256:string };
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const approvalKeys=['schemaVersion','target','environment','cohort','databaseFingerprint','inventorySha256','checkedAt','decision'];
// Version 2 approvals also name a one-time approval ID, the release artifact and the enrolled trust policy.
const activationApprovalKeys=[...approvalKeys,'approvalId','artifact','trustSha256'];

const hash=(bytes:string|Buffer)=>createHash('sha256').update(bytes).digest('hex');
const invalid=()=>{ throw new Error('Invalid cutover evidence'); };
function record(input:unknown,keys:string[]) {
  if (!input || typeof input!=='object' || Array.isArray(input)) return invalid();
  const value=input as Record<string,unknown>;
  if (Object.keys(value).length!==keys.length || !keys.every(key=>Object.hasOwn(value,key))) return invalid();
  return value;
}
function bounded(value:unknown,pattern:RegExp) {
  if (typeof value!=='string' || !pattern.test(value)) return invalid();
  return value;
}
function list<T>(input:unknown,read:(input:unknown)=>T,limit:number) {
  if (!Array.isArray(input) || input.length>limit) return invalid();
  return input.map(read);
}
function key(input:unknown) {
  const bytes=Buffer.from(bounded(input,/^[A-Za-z0-9_-]{55,70}$/),'base64url');
  const parsed=createPublicKey({key:bytes,format:'der',type:'spki'});
  if(parsed.asymmetricKeyType!=='ed25519') return invalid();
  return parsed;
}
function fresh(value:unknown,now:number) {
  if (typeof value!=='number' || !Number.isSafeInteger(value) || value>now || now-value>ttl) return invalid();
  return value;
}
function matchBinding(record:Record<string,unknown>,trust:Binding) {
  if(record.target!==trust.target || record.environment!==trust.environment || record.cohort!==trust.cohort ||
    record.databaseFingerprint!==trust.databaseFingerprint) return invalid();
}

export const cutoverDatabaseFingerprint=(target:PreflightTarget, config:ClientConfig)=>
  hash(JSON.stringify([target,config.host,config.port,config.database]));

export function parseCutoverTrust(raw:Buffer,pin:string|undefined,target:PreflightTarget,fingerprint:string):Trust {
  if (!pin || !digest.test(pin) || hash(raw)!==pin) return invalid();
  const t=record(JSON.parse(raw.toString('utf8')),['schemaVersion','target','environment','cohort','databaseFingerprint',
    'currentVersion','legacyVersions','applicationRoles','inventoryPublicKey','approvalPublicKey']);
  if(t.schemaVersion!==1 || t.target!==target || t.databaseFingerprint!==fingerprint) return invalid();
  const legacyVersions=list(t.legacyVersions,v=>bounded(v,artifact),16);
  const applicationRoles=list(t.applicationRoles,v=>bounded(v,/^[a-z_][a-z0-9_]{0,62}$/),16);
  const currentVersion=bounded(t.currentVersion,artifact);
  const inventoryKey=key(t.inventoryPublicKey), approvalKey=key(t.approvalPublicKey);
  if (!legacyVersions.length || legacyVersions.includes(currentVersion) || !applicationRoles.length ||
    new Set(legacyVersions).size!==legacyVersions.length || new Set(applicationRoles).size!==applicationRoles.length ||
    inventoryKey.equals(approvalKey)) return invalid();
  return {target,environment:bounded(t.environment,label),cohort:bounded(t.cohort,label),databaseFingerprint:fingerprint,
    currentVersion,legacyVersions,applicationRoles,inventoryKey,approvalKey,trustSha256:pin};
}

function openEvidence(raw:Buffer,key:KeyObject) {
  const envelope=record(JSON.parse(raw.toString('utf8')),['payload','signature']);
  const payload=Buffer.from(bounded(envelope.payload,base64),'base64url');
  const signature=Buffer.from(bounded(envelope.signature,/^[A-Za-z0-9_-]{86}$/),'base64url');
  if (!verify(null,payload,key,signature)) return invalid();
  return {payload:JSON.parse(payload.toString('utf8')) as unknown, sha256:hash(payload)};
}

export function emptyEvidence() {
  return {processInventory:'NOT_RUN' as Status,operationalApproval:'NOT_RUN' as Status,
    expectedWorkerVersions:null as {protocol2:string; legacy:string[]}|null,
    observedProcesses:[] as Process[], legacyPresent:null as boolean|null, protocol2Present:null as boolean|null,
    shutdownEvidence:null as {verifiedAt:string; inventorySha256:string; environment:string; cohort:string}|null,
    evidenceFindings:[] as string[]};
}

type ApprovalDetails={approvalSha256:string; inventorySha256:string; approvalId:string|null; artifact:string|null;
  expiresAt:number};

function openApproval(trust:Trust,raw:Buffer,inventorySha256:string,observedAt:number[],now:number):ApprovalDetails {
  const opened=openEvidence(raw,trust.approvalKey);
  const version=(opened.payload as {schemaVersion?:unknown}|null)?.schemaVersion;
  const a=record(opened.payload,version===2?activationApprovalKeys:approvalKeys);
  matchBinding(a,trust);
  if((a.schemaVersion!==1 && a.schemaVersion!==2) || a.inventorySha256!==inventorySha256 || a.decision!=='APPROVED') return invalid();
  const checkedAt=fresh(a.checkedAt,now);
  if(observedAt.some(time=>checkedAt<time)) return invalid();
  let approvalId:string|null=null, release:string|null=null;
  if(a.schemaVersion===2) {
    approvalId=bounded(a.approvalId,uuid);
    release=bounded(a.artifact,artifact);
    if(release!==trust.currentVersion || a.trustSha256!==trust.trustSha256) return invalid();
  }
  // The pair is only as fresh as its oldest observation.
  return {approvalSha256:opened.sha256,inventorySha256,approvalId,artifact:release,
    expiresAt:Math.min(checkedAt,...observedAt)+ttl};
}

export function assessCutoverEvidence(trust:Trust,inventory?:Buffer,approval?:Buffer,now=Date.now()) {
  return evaluateCutoverEvidence(trust,inventory,approval,now).result;
}

// The activation runner needs the approval identity in addition to the readiness result.
export function assessActivationEvidence(trust:Trust,inventory:Buffer,approval:Buffer,now=Date.now()) {
  const {result,approval:details}=evaluateCutoverEvidence(trust,inventory,approval,now);
  if(result.processInventory!=='PASS' || result.operationalApproval!=='PASS' || !details) return {result,activation:null};
  if(!details.approvalId || !details.artifact) {
    result.evidenceFindings.push('ACTIVATION_APPROVAL_REQUIRED');
    return {result,activation:null};
  }
  return {result,activation:{...details,approvalId:details.approvalId,artifact:details.artifact,
    trustSha256:trust.trustSha256,target:trust.target,environment:trust.environment,cohort:trust.cohort,
    databaseFingerprint:trust.databaseFingerprint}};
}

function evaluateCutoverEvidence(trust:Trust,inventory:Buffer|undefined,approval:Buffer|undefined,now:number) {
  const result=emptyEvidence();
  let details:ApprovalDetails|null=null;
  result.expectedWorkerVersions={protocol2:trust.currentVersion,legacy:trust.legacyVersions};
  if (!inventory) return {result,approval:details};
  result.processInventory='BLOCKED';
  let inventoryHash:string, checkedAt:number, shutdownAt:number;
  try {
    const evidence=openEvidence(inventory,trust.inventoryKey);
    inventoryHash=evidence.sha256;
    const i=record(evidence.payload,['schemaVersion','target','environment','cohort','databaseFingerprint',
      'checkedAt','legacyShutdownAt','coverageComplete','processes']);
    matchBinding(i,trust);
    if(i.schemaVersion!==1 || i.coverageComplete!==true) return invalid();
    checkedAt=fresh(i.checkedAt,now);
    shutdownAt=fresh(i.legacyShutdownAt,now);
    if(shutdownAt>checkedAt) return invalid();
    const processes=list(i.processes,entry=>{
      const p=record(entry,['id','version','protocol','state']);
      if ((p.protocol!==1 && p.protocol!==2) || (p.state!=='READY' && p.state!=='RUNNING' && p.state!=='STOPPED')) return invalid();
      return {id:bounded(p.id,label),version:bounded(p.version,artifact),protocol:p.protocol,state:p.state} satisfies Process;
    },128);
    if (new Set(processes.map(p=>p.id)).size!==processes.length) return invalid();
    result.observedProcesses=processes;
    const eligible=processes.filter(p=>p.state!=='STOPPED');
    result.legacyPresent=eligible.some(p=>p.protocol===1 || trust.legacyVersions.includes(p.version));
    result.protocol2Present=eligible.some(p=>p.protocol===2 && p.version===trust.currentVersion);
    if (result.legacyPresent || !result.protocol2Present || eligible.some(p=>p.version!==trust.currentVersion || p.protocol!==2)) {
      result.evidenceFindings.push('WORKER_COHORT_MISMATCH');
      return {result,approval:details};
    }
    result.shutdownEvidence={verifiedAt:new Date(shutdownAt).toISOString(),inventorySha256:inventoryHash,
      environment:trust.environment,cohort:trust.cohort};
    result.processInventory='PASS';
  } catch {
    result.evidenceFindings.push('PROCESS_INVENTORY_UNVERIFIABLE');
    return {result,approval:details};
  }
  if (!approval) return {result,approval:details};
  result.operationalApproval='BLOCKED';
  try {
    details=openApproval(trust,approval,inventoryHash,[checkedAt,shutdownAt],now);
    result.operationalApproval='PASS';
  } catch { result.evidenceFindings.push('ROLLOUT_APPROVAL_UNVERIFIABLE'); }
  return {result,approval:details};
}

export async function readCutoverFile(path?:string) {
  if (!path) return undefined;
  const bytes=await readFile(path);
  if (bytes.length>64*1024) return invalid();
  return bytes;
}
