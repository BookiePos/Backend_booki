import { Module } from '@nestjs/common';
import { repositorio } from '../../shared/db/motor';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import {
  LedgerAccount,
  LedgerAccountSchema,
} from './infrastructure/schemas/ledger-account.schema';
import {
  JournalEntry,
  JournalEntrySchema,
} from './infrastructure/schemas/journal-entry.schema';
import {
  LedgerPendiente,
  LedgerPendienteSchema,
} from './infrastructure/schemas/ledger-pendiente.schema';
import {
  Counter,
  CounterSchema,
} from '../sales/infrastructure/schemas/counter.schema';
import { CoreAuthModule } from '../core-auth/core-auth.module';
import { LedgerService } from './application/ledger.service';
import { LedgerPostingService } from './application/ledger-posting.service';
import { LedgerConciliacionService } from './application/ledger-conciliacion.service';
import { CierreAnualService } from './application/cierre-anual.service';
import { LedgerController } from './infrastructure/ledger.controller';
import { ASIENTO_REPOSITORY, type AsientoRepository } from './domain/repositories/asiento.repository';
import { CUENTA_CONTABLE_REPOSITORY, type CuentaContableRepository } from './domain/repositories/cuenta-contable.repository';
import { PENDIENTE_CONCILIACION_REPOSITORY, type PendienteConciliacionRepository } from './domain/repositories/pendiente-conciliacion.repository';
import { AsientoMongoRepository } from './infrastructure/mongo/asiento.mongo-repository';
import { CuentaContableMongoRepository } from './infrastructure/mongo/cuenta-contable.mongo-repository';
import { PendienteConciliacionMongoRepository } from './infrastructure/mongo/pendiente-conciliacion.mongo-repository';
import { AsientoPgRepository } from './infrastructure/postgres/asiento.pg-repository';
import { CuentaContablePgRepository } from './infrastructure/postgres/cuenta-contable.pg-repository';
import { PendienteConciliacionPgRepository } from './infrastructure/postgres/pendiente-conciliacion.pg-repository';

@Module({
  imports: [
    CoreAuthModule,
    TenantMongooseModule.forFeature([
      { name: LedgerAccount.name, schema: LedgerAccountSchema },
      { name: JournalEntry.name, schema: JournalEntrySchema },
      { name: LedgerPendiente.name, schema: LedgerPendienteSchema },
      { name: Counter.name, schema: CounterSchema },
    ]),
  ],
  controllers: [LedgerController],
  providers: [
    LedgerService,
    LedgerPostingService,
    LedgerConciliacionService,
    CierreAnualService,
    repositorio<AsientoRepository>(ASIENTO_REPOSITORY, AsientoMongoRepository, AsientoPgRepository),
    repositorio<CuentaContableRepository>(CUENTA_CONTABLE_REPOSITORY, CuentaContableMongoRepository, CuentaContablePgRepository),
    repositorio<PendienteConciliacionRepository>(
      PENDIENTE_CONCILIACION_REPOSITORY,
      PendienteConciliacionMongoRepository,
      PendienteConciliacionPgRepository,
    ),
  ],
  exports: [LedgerService, LedgerPostingService, LedgerConciliacionService],
})
export class CoreLedgerModule {}
