import { Module } from '@nestjs/common';
import { repositorio } from '../../shared/db/motor';
import { SedePgRepository } from './infrastructure/postgres/sede.pg-repository';
import { EmisorDeSedePgRepository } from './infrastructure/postgres/emisor-de-sede.pg-repository';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import { Sede, SedeSchema } from './infrastructure/schemas/sede.schema';
import { SedesService } from './application/sedes.service';
import { SedesController } from './infrastructure/sedes.controller';
import { EmisorDeSedeService } from './application/emisor-de-sede.service';
import type { SedeRepository } from './domain/repositories/sede.repository';
import type { EmisorDeSedeRepository } from './domain/repositories/emisor-de-sede.repository';
import { SEDE_REPOSITORY } from './domain/repositories/sede.repository';
import { EMISOR_DE_SEDE_REPOSITORY } from './domain/repositories/emisor-de-sede.repository';
import { SedeMongoRepository } from './infrastructure/mongo/sede.mongo-repository';
import { EmisorDeSedeMongoRepository } from './infrastructure/mongo/emisor-de-sede.mongo-repository';
import {
  FiscalEmitter,
  FiscalEmitterSchema,
} from '../einvoicing/infrastructure/schemas/fiscal-emitter.schema';

@Module({
  imports: [
    // El emisor fiscal se registra también aquí (como la sede en einvoicing):
    // importar EinvoicingModule sería un ciclo, porque él importa este módulo.
    TenantMongooseModule.forFeature([
      { name: Sede.name, schema: SedeSchema },
      { name: FiscalEmitter.name, schema: FiscalEmitterSchema },
    ]),
  ],
  controllers: [SedesController],
  providers: [
    SedesService,
    EmisorDeSedeService,
    repositorio<SedeRepository>(SEDE_REPOSITORY, SedeMongoRepository, SedePgRepository),
    repositorio<EmisorDeSedeRepository>(EMISOR_DE_SEDE_REPOSITORY, EmisorDeSedeMongoRepository, EmisorDeSedePgRepository),
  ],
  // SEDE_REPOSITORY: facturación electrónica lee y enlaza las sedes de cada emisor fiscal.
  exports: [SedesService, SEDE_REPOSITORY],
})
export class SedesModule {}
