import { Module } from '@nestjs/common';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import {
  FinanceCategory,
  FinanceCategorySchema,
} from './infrastructure/schemas/finance-category.schema';
import {
  FinanceExpense,
  FinanceExpenseSchema,
} from './infrastructure/schemas/finance-expense.schema';
import {
  FinancePayable,
  FinancePayableSchema,
} from './infrastructure/schemas/finance-payable.schema';
import {
  FinanceRecurringExpense,
  FinanceRecurringExpenseSchema,
} from './infrastructure/schemas/finance-recurring-expense.schema';
import {
  FinanceReceivable,
  FinanceReceivableSchema,
} from './infrastructure/schemas/finance-receivable.schema';
import {
  FinanceAccount,
  FinanceAccountSchema,
} from './infrastructure/schemas/finance-account.schema';
import {
  FinanceMovement,
  FinanceMovementSchema,
} from './infrastructure/schemas/finance-movement.schema';
import {
  FinanceBudget,
  FinanceBudgetSchema,
} from './infrastructure/schemas/finance-budget.schema';
import { SedesModule } from '../sedes/sedes.module';
import { InventoryModule } from '../inventory/inventory.module';
import { CoreAuthModule } from '../core-auth/core-auth.module';
import { CajaModule } from '../caja/caja.module';
import { SalesModule } from '../sales/sales.module';
import { PayrollModule } from '../payroll/payroll.module';
import { CoreLedgerModule } from '../core-ledger/core-ledger.module';
import { CustomersModule } from '../customers/customers.module';
import { ControlModule } from '../control/control.module';
import { CoreParamsModule } from '../core-params/core-params.module';
import { TreasuryModule } from './treasury/treasury.module';
import { FinanceService } from './application/finance.service';
import { PaymentReconciliationService } from './application/payment-reconciliation.service';
import {
  PaymentSettlement,
  PaymentSettlementSchema,
} from './infrastructure/schemas/payment-settlement.schema';
import { RecurringExpenseScheduler } from './application/recurring-expense.scheduler';
import { CATEGORIA_FINANZAS_REPOSITORY } from './domain/repositories/categoria-finanzas.repository';
import { GASTO_REPOSITORY } from './domain/repositories/gasto.repository';
import { GASTO_RECURRENTE_REPOSITORY } from './domain/repositories/gasto-recurrente.repository';
import { CUENTA_PAGAR_REPOSITORY } from './domain/repositories/cuenta-pagar.repository';
import { CUENTA_COBRAR_REPOSITORY } from './domain/repositories/cuenta-cobrar.repository';
import { PRESUPUESTO_REPOSITORY } from './domain/repositories/presupuesto.repository';
import { CONCILIACION_PAGO_REPOSITORY } from './domain/repositories/conciliacion-pago.repository';
import { CategoriaFinanzasMongoRepository } from './infrastructure/mongo/categoria-finanzas.mongo-repository';
import { GastoMongoRepository } from './infrastructure/mongo/gasto.mongo-repository';
import { GastoRecurrenteMongoRepository } from './infrastructure/mongo/gasto-recurrente.mongo-repository';
import { CuentaPagarMongoRepository } from './infrastructure/mongo/cuenta-pagar.mongo-repository';
import { CuentaCobrarMongoRepository } from './infrastructure/mongo/cuenta-cobrar.mongo-repository';
import { PresupuestoMongoRepository } from './infrastructure/mongo/presupuesto.mongo-repository';
import { ConciliacionPagoMongoRepository } from './infrastructure/mongo/conciliacion-pago.mongo-repository';
import { FinanceController } from './infrastructure/finance.controller';

@Module({
  imports: [
    CoreAuthModule,
    CajaModule,
    CoreLedgerModule,
    CustomersModule,
    ControlModule,
    CoreParamsModule,
    // Sedes (responsabilidad de IVA) e inventario (costo estándar): por sus
    // servicios y repositorios exportados, no por sus modelos.
    SedesModule,
    InventoryModule,
    // Ventas y corridas de nómina (el «Real», los KPIs y la conciliación las leen):
    // por sus repositorios exportados. Ninguno importa a finanzas, así que no hay ciclo.
    SalesModule,
    PayrollModule,
    // Cuentas y movimientos de tesorería: sus repositorios salen de aquí.
    TreasuryModule,
    TenantMongooseModule.forFeature([
      { name: FinanceCategory.name, schema: FinanceCategorySchema },
      { name: FinanceExpense.name, schema: FinanceExpenseSchema },
      { name: FinancePayable.name, schema: FinancePayableSchema },
      {
        name: FinanceRecurringExpense.name,
        schema: FinanceRecurringExpenseSchema,
      },
      { name: FinanceReceivable.name, schema: FinanceReceivableSchema },
      { name: FinanceAccount.name, schema: FinanceAccountSchema },
      { name: FinanceMovement.name, schema: FinanceMovementSchema },
      { name: FinanceBudget.name, schema: FinanceBudgetSchema },
      { name: PaymentSettlement.name, schema: PaymentSettlementSchema },
    ]),
  ],
  controllers: [FinanceController],
  providers: [
    FinanceService,
    PaymentReconciliationService,
    RecurringExpenseScheduler,
    { provide: CATEGORIA_FINANZAS_REPOSITORY, useClass: CategoriaFinanzasMongoRepository },
    { provide: GASTO_REPOSITORY, useClass: GastoMongoRepository },
    { provide: GASTO_RECURRENTE_REPOSITORY, useClass: GastoRecurrenteMongoRepository },
    { provide: CUENTA_PAGAR_REPOSITORY, useClass: CuentaPagarMongoRepository },
    { provide: CUENTA_COBRAR_REPOSITORY, useClass: CuentaCobrarMongoRepository },
    { provide: PRESUPUESTO_REPOSITORY, useClass: PresupuestoMongoRepository },
    { provide: CONCILIACION_PAGO_REPOSITORY, useClass: ConciliacionPagoMongoRepository },
  ],
  // Lo usa el módulo de facturas por foto para registrar los renglones que no
  // son mercancía (fletes, servicios).
  // El scheduler se exporta para que CronModule lo dispare desde Vercel Cron.
  // CUENTA_PAGAR_REPOSITORY: la recepción de compras crea la CxP por él.
  exports: [FinanceService, RecurringExpenseScheduler, CUENTA_PAGAR_REPOSITORY, CUENTA_COBRAR_REPOSITORY],
})
export class FinanceModule {}
