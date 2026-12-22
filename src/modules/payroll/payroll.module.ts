import { Module } from '@nestjs/common';
import { repositorio } from '../../shared/db/motor';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import {
  PayrollSettings,
  PayrollSettingsSchema,
} from './infrastructure/schemas/payroll-settings.schema';
import {
  PayrollRun,
  PayrollRunSchema,
} from './infrastructure/schemas/payroll-run.schema';
import {
  PayrollDeduction,
  PayrollDeductionSchema,
} from './infrastructure/schemas/payroll-deduction.schema';
import { EmployeesModule } from '../employees/employees.module';
import { AttendanceModule } from '../attendance/attendance.module';
import { SedesModule } from '../sedes/sedes.module';
import { PARAMETROS_NOMINA_REPOSITORY } from './domain/repositories/parametros-nomina.repository';
import { CORRIDA_NOMINA_REPOSITORY } from './domain/repositories/corrida-nomina.repository';
import { DEDUCCION_NOMINA_REPOSITORY } from './domain/repositories/deduccion-nomina.repository';
import { NOVEDAD_NOMINA_REPOSITORY } from './domain/repositories/novedad-nomina.repository';
import { LIQUIDACION_REPOSITORY } from './domain/repositories/liquidacion.repository';
import { QUINCENA_NOMINA_REPOSITORY } from './domain/repositories/quincena-nomina.repository';
import { PAGO_PRESTACION_REPOSITORY } from './domain/repositories/pago-prestacion.repository';
import { ParametrosNominaMongoRepository } from './infrastructure/mongo/parametros-nomina.mongo-repository';
import { CorridaNominaMongoRepository } from './infrastructure/mongo/corrida-nomina.mongo-repository';
import { DeduccionNominaMongoRepository } from './infrastructure/mongo/deduccion-nomina.mongo-repository';
import { NovedadNominaMongoRepository } from './infrastructure/mongo/novedad-nomina.mongo-repository';
import { LiquidacionMongoRepository } from './infrastructure/mongo/liquidacion.mongo-repository';
import { QuincenaNominaMongoRepository } from './infrastructure/mongo/quincena-nomina.mongo-repository';
import { PagoPrestacionMongoRepository } from './infrastructure/mongo/pago-prestacion.mongo-repository';
import { ParametrosNominaPgRepository } from './infrastructure/postgres/parametros-nomina.pg-repository';
import { CorridaNominaPgRepository } from './infrastructure/postgres/corrida-nomina.pg-repository';
import { DeduccionNominaPgRepository } from './infrastructure/postgres/deduccion-nomina.pg-repository';
import { NovedadNominaPgRepository } from './infrastructure/postgres/novedad-nomina.pg-repository';
import { LiquidacionPgRepository } from './infrastructure/postgres/liquidacion.pg-repository';
import { QuincenaNominaPgRepository } from './infrastructure/postgres/quincena-nomina.pg-repository';
import { PagoPrestacionPgRepository } from './infrastructure/postgres/pago-prestacion.pg-repository';
import type { ParametrosNominaRepository } from './domain/repositories/parametros-nomina.repository';
import type { CorridaNominaRepository } from './domain/repositories/corrida-nomina.repository';
import type { DeduccionNominaRepository } from './domain/repositories/deduccion-nomina.repository';
import type { NovedadNominaRepository } from './domain/repositories/novedad-nomina.repository';
import type { LiquidacionRepository } from './domain/repositories/liquidacion.repository';
import type { QuincenaNominaRepository } from './domain/repositories/quincena-nomina.repository';
import type { PagoPrestacionRepository } from './domain/repositories/pago-prestacion.repository';
import { DOCUMENTO_NOMINA_REPOSITORY, type DocumentoNominaRepository } from '../einvoicing/domain/repositories/documento-nomina.repository';
import { DocumentoNominaMongoRepository } from '../einvoicing/infrastructure/mongo/documento-nomina.mongo-repository';
import { DocumentoNominaPgRepository } from '../einvoicing/infrastructure/postgres/documento-nomina.pg-repository';
import {
  PayrollEDocument,
  PayrollEDocumentSchema,
} from '../einvoicing/infrastructure/schemas/payroll-e-document.schema';
import {
  PayrollLiquidacion,
  PayrollLiquidacionSchema,
} from './infrastructure/schemas/payroll-liquidacion.schema';
import { PayrollNovedad, PayrollNovedadSchema } from './infrastructure/schemas/payroll-novedad.schema';
import {
  PayrollPagoPrestacion,
  PayrollPagoPrestacionSchema,
} from './infrastructure/schemas/payroll-pago-prestacion.schema';
import { PagosPrestacionesService } from './application/pagos-prestaciones.service';
import { QuincenaService } from './application/quincena.service';
import {
  PayrollQuincena,
  PayrollQuincenaSchema,
} from './infrastructure/schemas/payroll-quincena.schema';
import { CoreAuthModule } from '../core-auth/core-auth.module';
import { CoreParamsModule } from '../core-params/core-params.module';
import { CoreLedgerModule } from '../core-ledger/core-ledger.module';
import { PayrollService } from './application/payroll.service';
import { PayrollController } from './infrastructure/payroll.controller';

@Module({
  imports: [
    CoreAuthModule,
    CoreParamsModule,
    CoreLedgerModule,
    // Empleados, asistencia y sedes: por sus repositorios y servicios exportados, no por sus modelos.
    EmployeesModule,
    AttendanceModule,
    SedesModule,
    TenantMongooseModule.forFeature([
      { name: PayrollSettings.name, schema: PayrollSettingsSchema },
      { name: PayrollRun.name, schema: PayrollRunSchema },
      { name: PayrollDeduction.name, schema: PayrollDeductionSchema },
      { name: PayrollEDocument.name, schema: PayrollEDocumentSchema },
      { name: PayrollLiquidacion.name, schema: PayrollLiquidacionSchema },
      { name: PayrollNovedad.name, schema: PayrollNovedadSchema },
      { name: PayrollPagoPrestacion.name, schema: PayrollPagoPrestacionSchema },
      { name: PayrollQuincena.name, schema: PayrollQuincenaSchema },
    ]),
  ],
  controllers: [PayrollController],
  providers: [
    PayrollService,
    PagosPrestacionesService,
    QuincenaService,
    repositorio<ParametrosNominaRepository>(PARAMETROS_NOMINA_REPOSITORY, ParametrosNominaMongoRepository, ParametrosNominaPgRepository),
    repositorio<CorridaNominaRepository>(CORRIDA_NOMINA_REPOSITORY, CorridaNominaMongoRepository, CorridaNominaPgRepository),
    repositorio<DeduccionNominaRepository>(DEDUCCION_NOMINA_REPOSITORY, DeduccionNominaMongoRepository, DeduccionNominaPgRepository),
    repositorio<NovedadNominaRepository>(NOVEDAD_NOMINA_REPOSITORY, NovedadNominaMongoRepository, NovedadNominaPgRepository),
    repositorio<LiquidacionRepository>(LIQUIDACION_REPOSITORY, LiquidacionMongoRepository, LiquidacionPgRepository),
    repositorio<QuincenaNominaRepository>(QUINCENA_NOMINA_REPOSITORY, QuincenaNominaMongoRepository, QuincenaNominaPgRepository),
    repositorio<PagoPrestacionRepository>(PAGO_PRESTACION_REPOSITORY, PagoPrestacionMongoRepository, PagoPrestacionPgRepository),
    // La colilla y los pagos leen si el mes ya tiene nómina electrónica aceptada. El
    // repositorio es de einvoicing, pero se provee aquí (con el esquema que este módulo
    // ya registra): importar EinvoicingModule cerraría un ciclo (él importa a este).
    repositorio<DocumentoNominaRepository>(DOCUMENTO_NOMINA_REPOSITORY, DocumentoNominaMongoRepository, DocumentoNominaPgRepository),
  ],
  // Los repositorios salen para que finanzas y nómina electrónica lean corridas, quincenas,
  // liquidaciones y pagos sin tocar los modelos.
  exports: [
    PayrollService,
    CORRIDA_NOMINA_REPOSITORY,
    DEDUCCION_NOMINA_REPOSITORY,
    LIQUIDACION_REPOSITORY,
    QUINCENA_NOMINA_REPOSITORY,
    PAGO_PRESTACION_REPOSITORY,
  ],
})
export class PayrollModule {}
