import { Module } from '@nestjs/common';
import { repositorio } from '../../shared/db/motor';
import { TarifaImpuestoPgRepository } from './infrastructure/postgres/tarifa-impuesto.pg-repository';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import {
  TaxRate,
  TaxRateSchema,
} from './infrastructure/schemas/tax-rate.schema';
import { CoreAuthModule } from '../core-auth/core-auth.module';
import { TaxService } from './application/tax.service';
import { TaxController } from './infrastructure/tax.controller';
import type { TarifaImpuestoRepository } from './domain/repositories/tarifa-impuesto.repository';
import { TARIFA_IMPUESTO_REPOSITORY } from './domain/repositories/tarifa-impuesto.repository';
import { TarifaImpuestoMongoRepository } from './infrastructure/mongo/tarifa-impuesto.mongo-repository';

@Module({
  imports: [
    CoreAuthModule,
    TenantMongooseModule.forFeature([{ name: TaxRate.name, schema: TaxRateSchema }]),
  ],
  controllers: [TaxController],
  providers: [
    TaxService,
    repositorio<TarifaImpuestoRepository>(TARIFA_IMPUESTO_REPOSITORY, TarifaImpuestoMongoRepository, TarifaImpuestoPgRepository),
  ],
  exports: [TaxService],
})
export class CoreTaxModule {}
