import { Controller, Get, Query } from '@nestjs/common';
import { CurrentFactory, FactoryRoles } from '../auth/auth.decorators';
import { FactoryAccess } from '../auth/auth.types';
import { DatabaseService } from '../database/database.service';
import { parseMonth } from '../platform/platform-query';

@Controller('tenants/:tenantId/factories/:factoryId/quota')
export class QuotaController {
  constructor(private readonly db: DatabaseService) {}

  @Get()
  @FactoryRoles('owner')
  async quota(@CurrentFactory() access: FactoryAccess, @Query('month') month?: string) {
    const m = parseMonth(month).toISOString().slice(0, 7);
    const { rows: [row] } = await this.db.query<{ q: { plan: { code: string; name: string } | null } & Record<string, unknown> }>(
      'SELECT sobatnira.factory_quota($1::uuid,$2::uuid,$3::date) AS q', [access.tenantId, access.factoryId, `${m}-01`]);
    const { q } = row;
    return { month: m, plan: q.plan && { code: q.plan.code, name: q.plan.name }, notes: q.notes, aiReports: q.aiReports,
      overageNotes: q.overageNotes, level: q.level,
      notesLevel: q.notesLevel, aiLevel: q.aiLevel };
  }
}
