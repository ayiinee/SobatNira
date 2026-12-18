import { BadRequestException, Body, Controller, Get, Header, Param, Post, Query } from '@nestjs/common';
import { CurrentFactory, FactoryRoles } from '../auth/auth.decorators';
import { FACTORY_SCOPE_CTE } from '../auth/access.sql';
import { FactoryAccess } from '../auth/auth.types';
import { DatabaseService, DatabaseSession } from '../database/database.service';
import { found, object, scopeValues, text, uuid } from '../production/production.dto';
import { lockRetentionTenant, reportContentDue, reportHold } from './report-retention';
import { OPERATIONAL_ARCHIVE_MONTHS, OPERATIONAL_REVIEW_YEARS, reportSchedule, RETENTION_POLICY_VERSION } from './retention-policy';

const closedArchive = `FROM authorized_scope a JOIN sobatnira.lot_closures c
  ON (c.tenant_id,c.factory_id)=(a."tenantId",a."factoryId")
  JOIN sobatnira.lots l ON (l.tenant_id,l.factory_id,l.id)=(c.tenant_id,c.factory_id,c.lot_id)
  WHERE a.role='owner' AND NOT c.is_synthetic AND c.reopened_at IS NULL
    AND c.closed_at <= clock_timestamp()-make_interval(months => ${OPERATIONAL_ARCHIVE_MONTHS})`;

@Controller('tenants/:tenantId/factories/:factoryId/retention')
@FactoryRoles('owner')
export class RetentionController {
  constructor(private readonly db: DatabaseService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async overview(@CurrentFactory() access: FactoryAccess) {
    const { rows: [inventory] } = await this.db.query(`WITH ${FACTORY_SCOPE_CTE}
      SELECT count(r.id) FILTER (WHERE r.retention_started_at IS NULL)::int AS "legacyReports",
        count(r.id) FILTER (WHERE ${reportContentDue} AND NOT ${reportHold}
          AND NOT EXISTS (SELECT 1 FROM sobatnira.report_export_notices n WHERE n.report_id=r.id
            AND n.status='PROCESSING' AND n.lease_until>clock_timestamp()))::int AS "dueReports",
        count(r.id) FILTER (WHERE r.content_purged_at IS NOT NULL)::int AS "purgedReports",
        count(r.id) FILTER (WHERE ${reportContentDue} AND ${reportHold})::int AS "heldReports"
      FROM authorized_scope a LEFT JOIN sobatnira.report_exports r
        ON (r.tenant_id,r.factory_id)=(a."tenantId",a."factoryId")
      WHERE a.role='owner' GROUP BY a."factoryId"`, scopeValues(access));
    return {
      policyVersion: RETENTION_POLICY_VERSION,
      reportSchedule,
      reportCleanupEnabled: process.env.RETENTION_REPORT_PURGE_ENABLED === 'true' &&
        process.env.RETENTION_PILOT_TENANT_ID?.toLowerCase() === access.tenantId.toLowerCase(),
      inventory: found(inventory),
    };
  }

  @Get('holds')
  @Header('Cache-Control', 'private, no-store')
  async holds(@CurrentFactory() access: FactoryAccess) {
    const { rows } = await this.db.query(`WITH ${FACTORY_SCOPE_CTE}
      SELECT h.id,h.document_id AS "documentId",h.case_reference AS "caseReference",h.created_at AS "createdAt",
        CASE WHEN h.factory_id IS NULL THEN 'tenant' WHEN h.document_id IS NULL THEN 'factory' ELSE 'document' END AS scope,
        h.factory_id IS NOT NULL OR sobatnira.retention_is_company_owner(a."tenantId",a."userId") AS "canRelease"
      FROM authorized_scope a JOIN sobatnira.retention_holds h ON h.tenant_id=a."tenantId"
        AND (h.factory_id IS NULL OR h.factory_id=a."factoryId")
      WHERE a.role='owner' AND h.released_at IS NULL ORDER BY h.created_at DESC,h.id LIMIT 100`, scopeValues(access));
    return { holds: rows };
  }

  @Get('archives')
  @Header('Cache-Control', 'private, no-store')
  async archives(@CurrentFactory() access: FactoryAccess, @Query('afterClosureId') cursor?: string) {
    const after = cursor === undefined ? null : uuid(cursor, 'afterClosureId');
    const { rows } = await this.db.query(`WITH ${FACTORY_SCOPE_CTE}
      SELECT c.id AS "closureId",c.lot_id AS "lotId",l.display_code AS "displayCode",
        c.closed_at AS "closedAt",c.closed_at+make_interval(years => ${OPERATIONAL_REVIEW_YEARS}) AS "reviewAt",
        CASE WHEN c.closed_at <= clock_timestamp()-make_interval(years => ${OPERATIONAL_REVIEW_YEARS})
          THEN 'CLASSIFICATION_REQUIRED' ELSE 'ARCHIVED' END AS status
      ${closedArchive} AND ($4::uuid IS NULL OR c.id>$4)
      ORDER BY c.id LIMIT 51`, [...scopeValues(access), after]);
    const archives = rows.slice(0, 50);
    return { archives, nextClosureId: rows.length > 50 ? archives.at(-1)?.closureId : null };
  }

  @Get('archives/:lotId')
  @Header('Cache-Control', 'private, no-store')
  async archive(@CurrentFactory() access: FactoryAccess, @Param('lotId') id: string) {
    const { rows: [record] } = await this.db.query(`WITH ${FACTORY_SCOPE_CTE}, archive AS (
        SELECT c.id,c.tenant_id,c.factory_id,c.lot_id,c.closed_at,l.display_code
        ${closedArchive} AND c.lot_id=$4
      )
      SELECT a.id AS "closureId",a.lot_id AS "lotId",a.display_code AS "displayCode",a.closed_at AS "closedAt",
        ARRAY(SELECT i.ocr_document_id FROM sobatnira.intake_records i
          WHERE (i.tenant_id,i.factory_id,i.lot_id)=(a.tenant_id,a.factory_id,a.lot_id)
            AND NOT i.is_synthetic ORDER BY i.ocr_document_id) AS "intakeDocumentIds",
        ARRAY(SELECT m.ocr_document_id FROM sobatnira.milling_records m
          WHERE (m.tenant_id,m.factory_id,m.lot_id)=(a.tenant_id,a.factory_id,a.lot_id)
            AND NOT m.is_synthetic ORDER BY m.ocr_document_id) AS "millingDocumentIds",
        ARRAY(SELECT b.id FROM sobatnira.production_batches b
          WHERE (b.tenant_id,b.factory_id,b.lot_id)=(a.tenant_id,a.factory_id,a.lot_id)
            AND NOT b.is_synthetic AND b.status='approved' ORDER BY b.id) AS "batchIds"
      FROM archive a`, [...scopeValues(access), uuid(id, 'lotId')]);
    return found(record);
  }

  @Post('holds')
  @Header('Cache-Control', 'private, no-store')
  async hold(@CurrentFactory() access: FactoryAccess, @Body() input: unknown) {
    const body = object(input, ['caseReference', 'documentId', 'scope']);
    const reference = text(body.caseReference, 'Rujukan perkara', 120);
    const documentId = body.documentId === undefined ? null : uuid(body.documentId, 'documentId');
    const tenantWide = body.scope === 'tenant';
    if (body.scope !== undefined && body.scope !== 'tenant' && body.scope !== 'factory' || tenantWide && documentId) {
      throw new BadRequestException('Cakupan penahanan tidak sesuai.');
    }
    return this.changeHold(access, async tx => {
      if (documentId) {
        const keys = [access.tenantId, access.factoryId, documentId];
        const { rows: [document] } = await tx.query<{ found: boolean; ocr: boolean }>(`
          SELECT EXISTS (SELECT 1 FROM sobatnira.intake_documents d WHERE (d.tenant_id,d.factory_id,d.id)=($1,$2,$3))
            OR EXISTS (SELECT 1 FROM sobatnira.milling_documents d WHERE (d.tenant_id,d.factory_id,d.id)=($1,$2,$3)) AS found,
            to_regclass('public.source_documents') IS NOT NULL AS ocr`, keys);
        if (!document.found) {
          const source = document.ocr && (await tx.query(
            'SELECT 1 FROM public.source_documents WHERE (factory_id,id)=($1,$2)', keys.slice(1))).rowCount;
          found(source || undefined);
        }
      }
      const { rows: [hold] } = await tx.query(`WITH ${FACTORY_SCOPE_CTE}
        INSERT INTO sobatnira.retention_holds(tenant_id,factory_id,document_id,case_reference,created_by)
        SELECT a."tenantId",CASE WHEN $6 THEN NULL ELSE a."factoryId" END,$4,$5,a."userId"
        FROM authorized_scope a WHERE a.role='owner'
          AND (NOT $6 OR sobatnira.retention_is_company_owner(a."tenantId",a."userId"))
        RETURNING id,created_at AS "createdAt"`, [...scopeValues(access), documentId, reference, tenantWide]);
      return found(hold);
    });
  }

  @Post('holds/:id/release')
  @Header('Cache-Control', 'private, no-store')
  async release(@CurrentFactory() access: FactoryAccess, @Param('id') id: string) {
    const holdId = uuid(id);
    return this.changeHold(access, async tx => {
      const { rows: [hold] } = await tx.query(`WITH ${FACTORY_SCOPE_CTE}
        UPDATE sobatnira.retention_holds h SET released_at=clock_timestamp(),released_by=a."userId"
        FROM authorized_scope a WHERE h.tenant_id=a."tenantId" AND (h.factory_id=a."factoryId" OR
          (h.factory_id IS NULL AND sobatnira.retention_is_company_owner(a."tenantId",a."userId")))
          AND a.role='owner' AND h.id=$4 AND h.released_at IS NULL
        RETURNING h.id,h.released_at AS "releasedAt"`, [...scopeValues(access), holdId]);
      return found(hold);
    });
  }

  private changeHold<T>(access: FactoryAccess, work: (tx: DatabaseSession) => Promise<T>) {
    return this.db.transaction(async tx => {
      await tx.query(lockRetentionTenant, [access.tenantId]);
      return work(tx);
    });
  }
}
