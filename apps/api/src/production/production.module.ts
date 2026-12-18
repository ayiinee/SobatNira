import { ProductionMasters, ProductionMastersController } from './masters';
import { ProductionRework, ProductionReworkController } from './rework';
import { SugarInventory, SugarInventoryController } from './sugar-inventory';
import { Batches, BatchesController } from './batches';
import { CostCorrections, CostCorrectionsController } from './cost-corrections';
import { JuiceRepository } from '../juice/juice.repository';
import { Module } from '@nestjs/common';
import { CaneTypesController } from '../cane-types/cane-types.controller';
import { CaneTypesRepository } from '../cane-types/cane-types.repository';
import { DatabaseModule } from '../database/database.module';
import { LotsController } from '../lots/lots.controller';
import { LotsRepository } from '../lots/lots.repository';
import { SuppliersController } from '../suppliers/suppliers.controller';
import { SuppliersRepository } from '../suppliers/suppliers.repository';
import { ProductionHistoryRepository } from './production.repository';
import { CalculationController } from './calculation.controller';
import { Capabilities, CapabilitiesController } from './capabilities';
import { OwnerAssistant, OwnerAssistantController } from './assistant';
import { Insights, InsightsController } from './insights';
import { OcrDocumentsModule } from '../documents/ocr-documents.module';
import { AuthModule } from '../auth/auth.module';
import { OwnerAgentController, OwnerAgentSessionController, OwnerAgentSessions } from './owner-agent';
import { ReportExports, ReportExportsController } from './report-exports';
import { ReportDelivery } from './report-delivery';
import { CatalogCache } from '../cache/catalog-cache';
import { ExecutionLedger, ExecutionLedgerController } from '../observability/execution-ledger';
import { LangflowObservationsController } from '../observability/langflow-observations';
import { ReportRetention } from '../storage/report-retention';
import { RetentionController } from '../storage/retention.controller';
import { OrphanRetention } from '../storage/orphan-retention';

@Module({
  imports: [DatabaseModule, AuthModule, OcrDocumentsModule],
  controllers: [ProductionMastersController, ProductionReworkController, SugarInventoryController, CostCorrectionsController, SuppliersController, LotsController, CaneTypesController, CalculationController, BatchesController,
    CapabilitiesController, OwnerAssistantController, InsightsController, OwnerAgentController, OwnerAgentSessionController, ReportExportsController, ExecutionLedgerController,
    LangflowObservationsController, RetentionController],
  providers: [ProductionMasters, ProductionRework, SugarInventory, CostCorrections, SuppliersRepository, LotsRepository, CaneTypesRepository, ProductionHistoryRepository, Batches, JuiceRepository,
    Capabilities, OwnerAssistant, Insights, OwnerAgentSessions, ReportExports, ReportDelivery, CatalogCache, ExecutionLedger,
    ReportRetention, OrphanRetention],
  exports: [Capabilities, Insights, OwnerAssistant, ReportExports, Batches],
})
export class ProductionModule {}
