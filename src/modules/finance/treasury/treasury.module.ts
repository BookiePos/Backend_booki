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
import { CUENTA_TESORERIA_REPOSITORY } from '../domain/repositories/cuenta-tesoreria.repository';
import { MOVIMIENTO_TESORERIA_REPOSITORY } from '../domain/repositories/movimiento-tesoreria.repository';
import { CuentaTesoreriaMongoRepository } from '../infrastructure/mongo/cuenta-tesoreria.mongo-repository';
import { MovimientoTesoreriaMongoRepository } from '../infrastructure/mongo/movimiento-tesoreria.mongo-repository';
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
    { provide: CUENTA_TESORERIA_REPOSITORY, useClass: CuentaTesoreriaMongoRepository },
    { provide: MOVIMIENTO_TESORERIA_REPOSITORY, useClass: MovimientoTesoreriaMongoRepository },
  ],
  exports: [TreasuryPostingService, CUENTA_TESORERIA_REPOSITORY, MOVIMIENTO_TESORERIA_REPOSITORY],
})
export class TreasuryModule {}
