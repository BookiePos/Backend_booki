import { Module } from '@nestjs/common';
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
import { ASIENTO_REPOSITORY } from './domain/repositories/asiento.repository';
import { CUENTA_CONTABLE_REPOSITORY } from './domain/repositories/cuenta-contable.repository';
import { PENDIENTE_CONCILIACION_REPOSITORY } from './domain/repositories/pendiente-conciliacion.repository';
import { AsientoMongoRepository } from './infrastructure/mongo/asiento.mongo-repository';
import { CuentaContableMongoRepository } from './infrastructure/mongo/cuenta-contable.mongo-repository';
import { PendienteConciliacionMongoRepository } from './infrastructure/mongo/pendiente-conciliacion.mongo-repository';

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
    { provide: ASIENTO_REPOSITORY, useClass: AsientoMongoRepository },
    { provide: CUENTA_CONTABLE_REPOSITORY, useClass: CuentaContableMongoRepository },
    {
      provide: PENDIENTE_CONCILIACION_REPOSITORY,
      useClass: PendienteConciliacionMongoRepository,
    },
  ],
  exports: [LedgerService, LedgerPostingService, LedgerConciliacionService],
})
export class CoreLedgerModule {}
