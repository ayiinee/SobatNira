import { BadRequestException, Controller, ForbiddenException, Get, Header, Injectable, Logger,
  NotFoundException, OnModuleDestroy, OnModuleInit, Param, Query } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { ACTIVE_ACCESS_SQL } from '../auth/access.sql';
import { CurrentFactory, FactoryRoles } from '../auth/auth.decorators';
import { FactoryAccess } from '../auth/auth.types';
import { DatabaseService, DatabaseSession } from '../database/database.service';
import { AdaptivePoller } from '../documents/adaptive-poller';
import { object, timestamp, uuid } from '../production/production.dto';
import { asService } from '../auth/factory-principal';

const catalog = {
  capture: ['OpenClaw Operator', 'WhatsApp', 'whatsapp_inbound_messages', 'Photo intake'],
  ocr: ['DocumentProcessor', 'FastAPI', 'document_jobs', 'Document extraction'],
  ocr_upstream: ['DocumentProcessor', 'FastAPI', 'extraction_attempts', 'OCR transport attempt'],
  ocr_fixture: ['DocumentProcessor', 'Synthetic OCR', 'extraction_attempts', 'Fixture OCR attempt'],
  paddle: ['DocumentProcessor', 'PaddleOCR', 'extraction_attempts', 'OCR service attempt'],
  gemini: ['DocumentProcessor', 'Gemini', 'extraction_attempts', 'Selective crop reread'],
  clarification: ['OpenClaw Operator', 'Human review', 'clarification_requests', 'Revision clarification'],
  review: ['SobatNira Review', 'Human review', 'admin_review_tasks', 'Authorized document review'],
  whatsapp_notice: ['OpenClaw Operator', 'WhatsApp', 'whatsapp_notices', 'Revision notice delivery'],
  fcm: ['ReviewPush', 'FCM', 'review_push_deliveries', 'Review notification delivery'],
  owner_query: ['Owner Assistant', 'NestJS', 'owner_request', 'Scoped owner read'],
  analytics: ['Analytics', 'NestJS', 'owner_request', 'Scoped production analytics'],
  report: ['ReportExports', 'NestJS PDF/XLSX', 'report_exports', 'Private export generation'],
  report_notice: ['Owner Assistant', 'WhatsApp', 'report_export_notices', 'Report notice delivery'],
  openrouter: ['OpenClaw Operator', 'OpenRouter', 'openrouter_attempt', 'Operator help classification'],
  owner_openrouter: ['Owner Assistant', 'OpenRouter', 'openrouter_attempt', 'Owner tool routing or narration'],
  openclaw_help: ['OpenClaw Operator', 'Local OpenClaw', 'openclaw_help_message', 'Operator guidance'],
  langflow: ['Langflow Adapter', 'Local Langflow', 'langflow_flows', 'Local production insight flow'],
} as const;
type Capability = keyof typeof catalog;
const terminal = ['SUCCEEDED','FAILED','CANCELLED'];
const statuses = ['QUEUED','RUNNING','RETRYING','PENDING_REVIEW','UNKNOWN_DELIVERY',...terminal];
export const executionLedgerEnabled = () => process.env.AI_EXECUTION_LEDGER_ENABLED === 'true';

export function uuidFromDigest(hex: string) {
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-8${hex.slice(17,20)}-${hex.slice(20,32)}`;
}

export function executionEventId(source: string, identifiers: readonly string[]) {
  return uuidFromDigest(createHash('sha256').update(JSON.stringify([source, ...identifiers])).digest('hex'));
}
const scope = (access: FactoryAccess) => [access.userId,access.tenantId,access.factoryId];
const sourceFields = 'event_no,event_id,execution_id,task_id,correlation_id,document_id,source_record_id,capability,' +
  'lifecycle_status,event_at,attempt_number,duration_ms,error_code,validation_status,human_review_status';
const safeEventFields = sourceFields.split(',').map(name => 'e.' + name).join(',');
const sqlScope = `WITH authorized AS (${ACTIVE_ACCESS_SQL}
  AND fm.tenant_id=$2 AND fm.factory_id=$3 AND fm.role='owner')`;

function number(value: unknown, max: number, fallback: number) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d{1,9}$/.test(value) || Number(value)>max || Number(value)<1)
    throw new BadRequestException('Parameter halaman tidak valid.');
  return Number(value);
}

function display(row: Record<string, any>) {
  const [agent_name, provider, source_system, summary] = catalog[row.capability as Capability];
  const end = terminal.includes(row.lifecycle_status) ? row.event_at : null;
  const start = row.started_at ?? (row.duration_ms == null ? row.event_at :
    new Date(+new Date(row.event_at) - row.duration_ms));
  const duration = row.duration_ms ?? (end && row.started_at ?
    Math.max(0, +new Date(end)-+new Date(row.started_at)) : null);
  const { cursor_at: _cursor, ...event } = row;
  return { ...event, agent_name, provider, source_system, started_at:start, completed_at:end, duration_ms:duration,
    evidence_references: [{ source_system, source_record_id:row.source_record_id }],
    input_summary: summary, output_summary: row.lifecycle_status };
}

function cursor(raw: unknown): [string | null,string | null] {
  if (raw === undefined) return [null,null];
  if (typeof raw !== 'string' || raw.length>180 || !/^[A-Za-z0-9_-]+$/.test(raw))
    throw new BadRequestException('Cursor tidak valid.');
  const [at,id,extra] = Buffer.from(raw,'base64url').toString().split('|');
  if (extra !== undefined || !at || !Number.isFinite(Date.parse(at))) throw new BadRequestException('Cursor tidak valid.');
  return [at,uuid(id)];
}

@Injectable()
export class ExecutionLedger implements OnModuleInit, OnModuleDestroy {
  private poller?: AdaptivePoller;
  private readonly logger = new Logger(ExecutionLedger.name);
  constructor(private readonly db: DatabaseService) {}

  onModuleInit() {
    if (!executionLedgerEnabled()) return;
    this.poller = new AdaptivePoller(async () => (await this.drain()) > 0, { minMs: 250, maxMs: 5000 },
      () => this.logger.warn('Antrean observabilitas AI belum dapat diproses.'));
    this.poller.start();
  }
  async onModuleDestroy() { await this.poller?.stop(); }

  drain(limit=250) {
    return asService('collector',()=>this.db.transaction(async tx => {
      await tx.query("SET LOCAL lock_timeout = '1s'; SET LOCAL statement_timeout = '10s'", []);
      const { rows: [result] } = await tx.query<{drained:number}>(
        'SELECT sobatnira.collect_ai_execution_events($1) AS drained',[limit]);
      return result.drained;
    }));
  }

  async observeQuery<T>(access: FactoryAccess, capability: 'analytics'|'owner_query', request: string, correlation: string,
    operation: () => Promise<T>): Promise<T> {
    if (!executionLedgerEnabled()) return operation();
    const run = randomUUID(), started = new Date();
    const append = (phase: 'start'|'finish', state: string, duration: number|null, error: string|null) =>
      this.record(access, { event:executionEventId('owner-query',[run,phase]),run,task:request,correlation,
        source:request,capability,state,at:new Date(),attempt:1,duration,error });
    await append('start','RUNNING',null,null);
    let answer:T;
    try {
      answer = await operation();
    } catch (error) {
      await append('finish','FAILED',Date.now()-+started,'EXECUTION_FAILED')
        .catch(() => this.logger.warn('Observasi terminal permintaan AI belum tersimpan.'));
      throw error;
    }
    await append('finish','SUCCEEDED',Date.now()-+started,null);
    return answer;
  }

  record(access: Pick<FactoryAccess,'tenantId'|'factoryId'>, details: {
    event:string;run:string;task:string;correlation:string;source:string;document?:string;
    capability:Capability;state:string;at:Date;attempt:number;duration:number|null;error:string|null;
  }) {
    const d=details;
    return this.db.query('SELECT sobatnira.record_ai_observation($1::jsonb)',[JSON.stringify({
      event_id:d.event, tenant_id:access.tenantId, factory_id:access.factoryId, execution_id:d.run, task_id:d.task,
      correlation_id:d.correlation, source_record_id:d.source, document_id:d.document??null, capability:d.capability,
      lifecycle_status:d.state, event_at:d.at, attempt_number:d.attempt, duration_ms:d.duration, error_code:d.error,
    })]);
  }

  private async read<T>(access: FactoryAccess, work: (tx: DatabaseSession) => Promise<T>) {
    if (!executionLedgerEnabled()) throw new NotFoundException();
    if (access.role!=='owner') throw new ForbiddenException();
    return this.db.readOnlyTransaction(async tx => {
      if (!(await tx.query(`${sqlScope} SELECT 1 FROM authorized`, scope(access))).rowCount) throw new ForbiddenException();
      return work(tx);
    });
  }

  list(access: FactoryAccess, input: unknown) {
    const q=object(input,['agent','provider','status','capability','from','before','document','cursor','limit']);
    const [at,id]=cursor(q.cursor);
    const limit=number(q.limit,100,25);
    const from=q.from===undefined?null:timestamp(q.from,'from');
    const before=q.before===undefined?null:timestamp(q.before,'before');
    if(from && before && from>=before) throw new BadRequestException('Rentang waktu tidak valid.');
    if(q.status!==undefined && (typeof q.status!=='string' || !statuses.includes(q.status)))
      throw new BadRequestException('Status eksekusi tidak valid.');
    const eligible=Object.entries(catalog).filter(([key,[agent,provider]]) =>
      (q.capability===undefined || q.capability===key) && (q.agent===undefined || q.agent===agent) &&
      (q.provider===undefined || q.provider===provider)).map(([key])=>key);
    const document=q.document===undefined?null:uuid(q.document);
    const args=[access.tenantId,access.factoryId,eligible,q.status??null,from,before,document];
    const filters=`h.tenant_id=$1 AND h.factory_id=$2 AND h.capability=ANY($3::text[])
      AND ($4::text IS NULL OR h.lifecycle_status=$4) AND ($5::timestamptz IS NULL OR h.started_at >= $5)
      AND ($6::timestamptz IS NULL OR h.started_at<$6) AND ($7::uuid IS NULL OR h.document_id=$7)`;
    return this.read(access,async tx=>{
      const groups=(await tx.query(`SELECT h.capability,h.lifecycle_status,count(*)::int AS n
        FROM sobatnira.ai_execution_heads h WHERE ${filters} GROUP BY 1,2`,args)).rows;
      const {rows}=await tx.query(`SELECT ${safeEventFields},h.started_at,h.started_at::text AS cursor_at
        FROM sobatnira.ai_execution_heads h JOIN sobatnira.ai_execution_events e ON e.event_no=h.latest_event
        WHERE ${filters} AND ($8::timestamptz IS NULL OR (h.started_at,h.execution_id)<($8,$9::uuid))
        ORDER BY h.started_at DESC,h.execution_id DESC LIMIT $10`,[...args,at,id,limit+1]);
      const counts={total:0,success:0,failed:0,pending:0,cancelled:0};
      const groupStatus=(index:0|1)=>Object.fromEntries([...new Set(Object.values(catalog).map(row=>row[index]))]
        .map(name=>[name,groups.filter(g=>catalog[g.capability as Capability][index]===name)
          .reduce<Record<string,number>>((result,g)=>({...result,[g.lifecycle_status]:(result[g.lifecycle_status]??0)+g.n}),{})]));
      for (const g of groups) {
        const key=g.lifecycle_status==='SUCCEEDED'?'success':g.lifecycle_status==='FAILED'?'failed':
          g.lifecycle_status==='CANCELLED'?'cancelled':'pending';
        counts[key]+=g.n;
        counts.total+=g.n;
      }
      const page=rows.slice(0,limit), last=page.at(-1);
      const {rows:[ingest]}=await tx.query(`SELECT count(*) FILTER (WHERE state='RETRYING')::int AS retrying,
        count(*) FILTER (WHERE state='DEAD_LETTER')::int AS dead_letter
        FROM sobatnira.ai_execution_ingest_issues WHERE tenant_id=$1 AND factory_id=$2`,[access.tenantId,access.factoryId]);
      return { items:page.map(display), counts, agents:groupStatus(0), providers:groupStatus(1),
        ingest, capabilities:Object.keys(catalog), next_cursor:rows.length>limit ?
          Buffer.from(last!.cursor_at+'|'+last!.execution_id).toString('base64url'):null };
    });
  }

  timeline(access: FactoryAccess, value: string, input: unknown) {
    const id=uuid(value), q=object(input,['after','limit','document']);
    const limit=number(q.limit,100,50);
    const after=q.after===undefined?'0':q.after;
    if(typeof after!=='string' || !/^\d{1,18}$/.test(after)) throw new BadRequestException('Cursor tidak valid.');
    const document=q.document===undefined?null:uuid(q.document);
    return this.read(access,async tx=>{
      const args=[access.tenantId,access.factoryId,id,document];
      const predicates='tenant_id=$1 AND factory_id=$2 AND execution_id=$3 AND ($4::uuid IS NULL OR document_id=$4)';
      if(!(await tx.query(`SELECT 1 FROM sobatnira.ai_execution_heads WHERE ${predicates}`,args)).rowCount)
        throw new NotFoundException();
      const {rows}=await tx.query(`SELECT ${sourceFields} FROM sobatnira.ai_execution_events WHERE ${predicates}
        AND event_no>$5 ORDER BY event_no LIMIT $6`,[...args,after,limit+1]);
      const items=rows.slice(0,limit);
      return { items:items.map(display),next_cursor:rows.length>limit?items.at(-1)!.event_no:null };
    });
  }
}

@Controller('tenants/:tenantId/factories/:factoryId/ai-executions')
@FactoryRoles('owner')
export class ExecutionLedgerController {
  constructor(private readonly ledger: ExecutionLedger) {}
  @Header('Cache-Control','private, no-store')
  @Get() list(@CurrentFactory() access:FactoryAccess,@Query() query:unknown) { return this.ledger.list(access,query); }
  @Header('Cache-Control','private, no-store')
  @Get(':executionId') timeline(@CurrentFactory() access:FactoryAccess,@Param('executionId') id:string,
    @Query() query:unknown) { return this.ledger.timeline(access,id,query); }
}
