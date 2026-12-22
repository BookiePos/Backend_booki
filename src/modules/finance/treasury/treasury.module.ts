import { Module } from '@nestjs/common';
import { TenantMongooseModule } from '../../../shared/tenancy/tenant-mongoose.module';
import {
  FinanceAccount,
  FinanceAccountSchema,
} from '../infrastructure/schemas/finance-account.schema';
import {
  FinanceMovement,
  FinanceMovementSchema,
} from '../infrastructure/schemas/finance-movement.schema';
import { CUENTA_TESORERIA_REPOSITORY, type CuentaTesoreriaRepository } from '../domain/repositories/cuenta-tesoreria.repository';
import { MOVIMIENTO_TESORERIA_REPOSITORY, type MovimientoTesoreriaRepository } from '../domain/repositories/movimiento-tesoreria.repository';
import { CuentaTesoreriaMongoRepository } from '../infrastructure/mongo/cuenta-tesoreria.mongo-repository';
import { MovimientoTesoreriaMongoRepository } from '../infrastructure/mongo/movimiento-tesoreria.mongo-repository';
import { CuentaTesoreriaPgRepository } from '../infrastructure/postgres/cuenta-tesoreria.pg-repository';
import { MovimientoTesoreriaPgRepository } from '../infrastructure/postgres/movimiento-tesoreria.pg-repository';
import { repositorio } from '../../../shared/db/motor';
import { TreasuryPostingService } from './treasury-posting.service';

/**
 * Módulo liviano que expone `TreasuryPostingService` (auto-posteo a cuentas de
 * tesorería). Lo importan Finance (gastos/CxP/CxC) y Sales (ventas no-efectivo)
 * sin acoplar módulos pesados ni crear ciclos. Exporta también los
 * repositorios de cuentas y movimientos para que Finance no los duplique.
 */
@Module({
  imports: [
    TenantMongooseModule.forFeature([
      { name: FinanceAccount.name, schema: FinanceAccountSchema },
      { name: FinanceMovement.name, schema: FinanceMovementSchema },
    ]),
  ],
  providers: [
    TreasuryPostingService,
    repositorio<CuentaTesoreriaRepository>(CUENTA_TESORERIA_REPOSITORY, CuentaTesoreriaMongoRepository, CuentaTesoreriaPgRepository),
    repositorio<MovimientoTesoreriaRepository>(MOVIMIENTO_TESORERIA_REPOSITORY, MovimientoTesoreriaMongoRepository, MovimientoTesoreriaPgRepository),
  ],
  exports: [TreasuryPostingService, CUENTA_TESORERIA_REPOSITORY, MOVIMIENTO_TESORERIA_REPOSITORY],
})
export class TreasuryModule {}
