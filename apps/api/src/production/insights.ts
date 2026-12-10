import { CatalogCache } from '../cache/catalog-cache';
import { Optional } from '@nestjs/common';
import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Injectable, Post, Query } from '@nestjs/common';
import { QueryResult, QueryResultRow } from 'pg';
import { FACTORY_SCOPE_CTE } from '../auth/access.sql';
import { CurrentFactory, FactoryRoles } from '../auth/auth.decorators';
import { FactoryAccess } from '../auth/auth.types';
import { DatabaseService } from '../database/database.service';
import { object, scopeValues, timestamp } from './production.dto';
import { BatchFact, breakdown, briefing, DIMENSIONS, findings, flow, kpis, LotFact, simulationInputs, Target,
  TARGET_LABELS, TargetMetric, trend, gradePrices, formatTarget } from './insights-metrics';

const MAX_LOTS = 1500;
const DAY = 86_400_000;
const METRICS = Object.keys(TARGET_LABELS) as TargetMetric[];
type Query = { query<T extends QueryResultRow = any>(sql: string, args?: unknown[]): Promise<QueryResult<T>> };
type Row = Omit<LotFact, 'batches' | 'caneKg' | 'juiceLiters' | 'brix' | 'sugarKg' | 'valueRupiah' | 'costRupiah' |
  'marginRupiah' | 'caneCostRupiah'> & { caneKg: string; juiceLiters: string | null; brix: string | null;
  calculation: Record<string, any> | null; batches: Array<Omit<BatchFact, 'weightKg' | 'grades'> & { weightKg: string;
    grades: Array<{ code: string; weightKg: string; pricePerKg: string }> | null }> };

const noteValue = (key: 'chef' | 'shift') => `COALESCE(${['n.section', "r.extraction->'header'"].map(source =>
  `CASE WHEN ${source} #>> '{${key},status}'='READ' THEN NULLIF(btrim(${source} #>> '{${key},normalized_value}'),'') END`).join()})`;
const num = (value: unknown) => value === null || value === undefined || value === '' ? null : Number(value);
const label = (from: number, before: number) => {
  const days = Math.round((before - from) / DAY);
  const date = (time: number) => new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short' })
    .format(new Date(time));
  return days <= 1 ? date(from) : `${date(from)} – ${date(before - 1)}`;
};

export function toFact(row: Row): LotFact {
  const c = row.calculation;
  return { ...row, caneKg: Number(row.caneKg), juiceLiters: num(row.juiceLiters), brix: num(row.brix),
    sugarKg: num(c?.finalSugarKg), valueRupiah: num(c?.productionValueRupiah), costRupiah: num(c?.totalCostRupiah),
    marginRupiah: num(c?.productionMarginRupiah), caneCostRupiah: num(c?.costs?.caneRupiah),
    batches: (row.batches ?? []).map(batch => ({ ...batch, weightKg: Number(batch.weightKg),
      grades: (batch.grades ?? []).map(grade => ({ code: grade.code, weightKg: Number(grade.weightKg),
        pricePerKg: Number(grade.pricePerKg) })) })) };
}

@Injectable()
export class Insights {
  constructor(private readonly db: DatabaseService, @Optional() private readonly cache?: CatalogCache) {}

  private owner(access: FactoryAccess) {
    if (access.role !== 'owner') throw new ForbiddenException('Akses owner diperlukan.');
  }

  // One read of the official facts per lot: receipt, milling, latest calculation and approved batches.
  // Chef and shift come from the note section each batch was booked from, else from the note header.
  async facts(access: FactoryAccess, from: string, before: string, synthetic: boolean, db: Query = this.db): Promise<LotFact[]> {
    const { rows } = await db.query<Row>(`WITH ${FACTORY_SCOPE_CTE}
      SELECT l.id, COALESCE(l.display_code,left(l.id::text,8)) AS code, s.id AS "supplierId", s.name AS supplier,
        i.cane_type_code AS "caneType", i.brix::text AS brix, l.received_at AS "receivedAt", m.occurred_at AS "milledAt",
        i.net_weight_kg::text AS "caneKg", COALESCE(mc.quantity_after,m.juice_produced_liters)::text AS "juiceLiters", p.output_snapshot AS calculation,
        EXISTS(SELECT 1 FROM sobatnira.lot_closures c WHERE (c.tenant_id,c.factory_id,c.lot_id,c.is_synthetic)
          =(l.tenant_id,l.factory_id,l.id,i.is_synthetic) AND c.reopened_at IS NULL) AS closed,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('id',b.id,'code',b.code,'lotId',b.lot_id,'wok',b.wok_number,
            'occurredAt',b.occurred_at,'weightKg',b.physical_weight_kg::text,
            'chef',${noteValue('chef')},'shift',${noteValue('shift')},
            'grades',(SELECT jsonb_agg(jsonb_build_object('code',g.code,'weightKg',g.weight_kg::text,
              'pricePerKg',g.price_per_kg_rupiah::text) ORDER BY g.code) FROM sobatnira.batch_grade_results g WHERE g.batch_id=b.id))
            ORDER BY b.occurred_at,b.id)
          FROM sobatnira.production_batches b
          LEFT JOIN public.document_revisions r ON r.id=b.source_revision_id
          LEFT JOIN LATERAL (SELECT block->'section' AS section FROM jsonb_array_elements(
              CASE WHEN jsonb_typeof(r.extraction->'cane_blocks')='array' THEN r.extraction->'cane_blocks' END) AS blocks(block)
            WHERE block#>>'{cane_label,normalized_value}'=b.source_block LIMIT 1) n ON true
          WHERE (b.tenant_id,b.factory_id,b.lot_id,b.is_synthetic)=(l.tenant_id,l.factory_id,l.id,i.is_synthetic)
            AND b.status='approved'),'[]'::jsonb) AS batches
      FROM sobatnira.lots l
      JOIN authorized_scope a ON a."tenantId"=l.tenant_id AND a."factoryId"=l.factory_id
      JOIN sobatnira.suppliers s ON s.id=l.supplier_id AND s.tenant_id=l.tenant_id
      JOIN sobatnira.intake_records i ON (i.tenant_id,i.factory_id,i.lot_id)=(l.tenant_id,l.factory_id,l.id) AND i.is_synthetic=$4
      LEFT JOIN sobatnira.milling_records m ON (m.tenant_id,m.factory_id,m.lot_id)=(l.tenant_id,l.factory_id,l.id) AND m.is_synthetic=$4
      LEFT JOIN LATERAL (SELECT quantity_after FROM sobatnira.stock_reconciliations WHERE milling_record_id=m.id
        ORDER BY created_at DESC LIMIT 1) mc ON true
      LEFT JOIN LATERAL (SELECT output_snapshot FROM sobatnira.production_calculation_snapshots
        WHERE (tenant_id,factory_id,lot_id,is_synthetic)=(l.tenant_id,l.factory_id,l.id,$4)
        ORDER BY approved_at DESC,id DESC LIMIT 1) p ON true
      WHERE l.received_at>=$5 AND l.received_at<$6
      ORDER BY l.received_at,l.id LIMIT ${MAX_LOTS + 1}`, [...scopeValues(access), synthetic, from, before]);
    if (rows.length > MAX_LOTS) throw new BadRequestException(`Persempit periode: maksimum ${MAX_LOTS} kloter.`);
    return rows.map(toFact);
  }

  async targets(access: FactoryAccess, db: Query = this.db): Promise<Target[]> {
    this.owner(access);
    const { rows } = await db.query<{ metric: TargetMetric; value: string }>(`WITH ${FACTORY_SCOPE_CTE}
      SELECT t.metric,t.value::text AS value FROM sobatnira.owner_targets t
      JOIN authorized_scope a ON a."tenantId"=t.tenant_id AND a."factoryId"=t.factory_id ORDER BY t.metric`, scopeValues(access));
    return rows.map(row => ({ metric: row.metric, value: Number(row.value) }));
  }

  async saveTargets(access: FactoryAccess, input: unknown) {
    this.owner(access);
    const body = object(input, ['targets']);
    if (!Array.isArray(body.targets) || body.targets.length > METRICS.length) throw new BadRequestException('targets wajib berupa daftar.');
    const targets = body.targets.map(item => {
      const entry = object(item, ['metric', 'value']);
      const value = entry.value === null ? null : Number(entry.value);
      if (!METRICS.includes(entry.metric as TargetMetric) || (value !== null && (!Number.isFinite(value) || value < 0 ||
        (entry.metric !== 'margin_per_kg_sugar' && entry.metric !== 'wait_hours' && value > 100)))) {
        throw new BadRequestException('Target tidak valid.');
      }
      return { metric: entry.metric as TargetMetric, value };
    });
    return this.db.transaction(async db => {
      for (const { metric, value } of targets) {
        if (value === null) {
          await db.query(`WITH ${FACTORY_SCOPE_CTE} DELETE FROM sobatnira.owner_targets t USING authorized_scope a
            WHERE a."tenantId"=t.tenant_id AND a."factoryId"=t.factory_id AND t.metric=$4`, [...scopeValues(access), metric]);
        } else {
          await db.query(`WITH ${FACTORY_SCOPE_CTE} INSERT INTO sobatnira.owner_targets (tenant_id,factory_id,metric,value,updated_by)
            SELECT a."tenantId",a."factoryId",$4,$5,$1 FROM authorized_scope a
            ON CONFLICT (tenant_id,factory_id,metric) DO UPDATE SET value=EXCLUDED.value,updated_by=EXCLUDED.updated_by,
              updated_at=clock_timestamp()`, [...scopeValues(access), metric, value]);
        }
      }
      return { targets: await this.targets(access, db) };
    });
  }

  async report(access: FactoryAccess, input: unknown, db: Query = this.db) {
    this.owner(access);
    const q = object(input, ['from', 'before', 'synthetic']);
    if (!this.cache?.productionEnabled || db !== this.db) return this.freshReport(access,q,db);
    return this.cache.production(access,'insights',q,()=>this.db.readOnlyTransaction(reader=>this.freshReport(access,q,reader)),
      value=>!!value && typeof value==='object' && !!(value as any).kpis && Array.isArray((value as any).lots), true);
  }
  private async freshReport(access: FactoryAccess, input: unknown, db: Query) {
    this.owner(access);
    const q = object(input, ['from', 'before', 'synthetic']);
    const from = timestamp(q.from, 'from'), before = timestamp(q.before, 'before');
    const start = Date.parse(from), end = Date.parse(before);
    if (end <= start || end - start > 366 * DAY) throw new BadRequestException('Periode maksimum 366 hari.');
    if (q.synthetic !== undefined && !['true', 'false'].includes(String(q.synthetic))) throw new BadRequestException('synthetic tidak valid.');
    const synthetic = String(q.synthetic) === 'true';
    const previousFrom = new Date(start - (end - start)).toISOString();
    const [lots, previous, targets] = await Promise.all([this.facts(access, from, before, synthetic, db),
      this.facts(access, previousFrom, from, synthetic, db), this.targets(access, db)]);
    const top = gradePrices(lots)[0]?.code ?? gradePrices(previous)[0]?.code ?? null;
    const current = kpis(lots, top), earlier = kpis(previous, top);
    const found = findings(lots, previous, targets);
    const batches = lots.flatMap(lot => lot.batches);
    const share = (count: number, total: number) => total ? Math.round(count / total * 100) : null;
    const values = { rendemen: current.rendemen, top_grade_share: current.topGradeShare,
      margin_per_kg_sugar: current.marginPerKgSugar, wait_hours: current.waitHours };
    return {
      period: { from, before, label: label(start, end), days: Math.round((end - start) / DAY) },
      previous: { from: previousFrom, before: from, label: label(start - (end - start), start) },
      kpis: { current, previous: earlier }, flow: flow(lots),
      breakdowns: Object.fromEntries(DIMENSIONS.map(dimension => [dimension, breakdown(lots, dimension, top)])),
      trend: trend(lots), findings: found, briefing: briefing(lots, previous, found, label(start, end).toLowerCase()),
      coverage: { chef: share(batches.filter(batch => batch.chef).length, batches.length),
        shift: share(batches.filter(batch => batch.shift).length, batches.length),
        brix: share(lots.filter(lot => lot.brix !== null).length, lots.length) },
      targets: targets.map(target => {
        const value = values[target.metric];
        const met = value === null ? null : target.metric === 'wait_hours' ? value <= target.value : value >= target.value;
        return { ...target, label: TARGET_LABELS[target.metric], current: value, met,
          text: value === null ? null : formatTarget(target.metric, value), targetText: formatTarget(target.metric, target.value) };
      }),
      simulation: simulationInputs(lots, Math.round((end - start) / DAY)),
      lots: lots.map(({ batches: lotBatches, ...lot }) => ({ ...lot, batches: lotBatches.length })),
      data_status: !lots.length ? 'no_data' : current.openLots ? 'partial' : 'complete',
    };
  }
}

@Controller('tenants/:tenantId/factories/:factoryId/production/insights')
@FactoryRoles('owner')
export class InsightsController {
  constructor(private readonly insights: Insights) {}

  @Get()
  report(@CurrentFactory() access: FactoryAccess, @Query() query: unknown) { return this.insights.report(access, query); }

  @Get('targets')
  async targets(@CurrentFactory() access: FactoryAccess) { return { targets: await this.insights.targets(access) }; }

  @Post('targets')
  @HttpCode(200)
  saveTargets(@CurrentFactory() access: FactoryAccess, @Body() body: unknown) { return this.insights.saveTargets(access, body); }
}
