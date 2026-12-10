import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { QuotaController } from './quota.controller';

@Module({ imports: [DatabaseModule], controllers: [QuotaController] })
export class QuotaModule {}
