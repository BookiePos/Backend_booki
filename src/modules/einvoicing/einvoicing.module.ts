import { Module } from '@nestjs/common';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import {
  ElectronicDocument,
  ElectronicDocumentSchema,
} from './infrastructure/schemas/electronic-document.schema';
import {
  Counter,
  CounterSchema,
} from '../sales/infrastructure/schemas/counter.schema';
import {
  FiscalEmitter,
  FiscalEmitterSchema,
} from './infrastructure/schemas/fiscal-emitter.schema';
import {
  PayrollEDocument,
  PayrollEDocumentSchema,
} from './infrastructure/schemas/payroll-e-document.schema';
import { PayrollHabilitacion, PayrollHabilitacionSchema } from './infrastructure/schemas/payroll-habilitacion.schema';
import { PayrollModule } from '../payroll/payroll.module';
import { DOCUMENTO_ELECTRONICO_REPOSITORY, type DocumentoElectronicoRepository } from './domain/repositories/documento-electronico.repository';
import { DOCUMENTO_NOMINA_REPOSITORY, type DocumentoNominaRepository } from './domain/repositories/documento-nomina.repository';
import { EMISOR_FISCAL_REPOSITORY, type EmisorFiscalRepository } from './domain/repositories/emisor-fiscal.repository';
import { FOLIO_REPOSITORY, type FolioRepository } from './domain/repositories/folio.repository';
import {
  HABILITACION_FACTURA_REPOSITORY,
  HABILITACION_NOMINA_REPOSITORY,
  type HabilitacionFacturaRepository,
  type HabilitacionNominaRepository,
} from './domain/repositories/habilitacion.repository';
import { DocumentoElectronicoMongoRepository } from './infrastructure/mongo/documento-electronico.mongo-repository';
import { DocumentoNominaMongoRepository } from './infrastructure/mongo/documento-nomina.mongo-repository';
import { EmisorFiscalMongoRepository } from './infrastructure/mongo/emisor-fiscal.mongo-repository';
import { FolioMongoRepository } from './infrastructure/mongo/folio.mongo-repository';
import {
  HabilitacionFacturaMongoRepository,
  HabilitacionNominaMongoRepository,
} from './infrastructure/mongo/habilitacion.mongo-repository';
import { DocumentoElectronicoPgRepository } from './infrastructure/postgres/documento-electronico.pg-repository';
import { DocumentoNominaPgRepository } from './infrastructure/postgres/documento-nomina.pg-repository';
import { EmisorFiscalPgRepository } from './infrastructure/postgres/emisor-fiscal.pg-repository';
import { FolioPgRepository } from './infrastructure/postgres/folio.pg-repository';
import {
  HabilitacionFacturaPgRepository,
  HabilitacionNominaPgRepository,
} from './infrastructure/postgres/habilitacion.pg-repository';
import { repositorio } from '../../shared/db/motor';
import { EmployeesModule } from '../employees/employees.module';
import { NominaPeriodoService } from './application/nomina-periodo.service';
import { HabilitacionNominaService } from './application/habilitacion-nomina.service';
import { HabilitacionFacturaService } from './application/habilitacion-factura.service';
import { EinvoicingHabilitacion, EinvoicingHabilitacionSchema } from './infrastructure/schemas/einvoicing-habilitacion.schema';
import { EinvoicingService } from './application/einvoicing.service';
import { FiscalEmittersService } from './application/fiscal-emitters.service';
import { CertificadoEmisorService } from './application/certificado-emisor.service';
import { TransmisionDianService } from './application/transmision-dian.service';
import {
  ARMADOR_XML_DIAN,
  FIRMANTE_DIAN,
  FirmanteP12,
  PROVEEDOR_TRANSMISOR_DIAN,
  PROVEEDOR_TRANSMISOR_NOMINA,
  ProveedorTransmisorNomina,
  ProveedorTransmisorPorEmisor,
} from './application/transmision-dian.puertos';
import { ReconsultaDianService } from './application/reconsulta-dian.service';
import { NotasColgadasBarrido } from './application/notas-colgadas.barrido';
import { ContingenciaBarrido } from './application/contingencia.barrido';
import { NominaElectronicaService } from './application/nomina-electronica.service';
import { ArmadorUblFactura } from './application/armador-ubl';
import { DocumentoFeVistaService } from './application/documento-fe-vista.service';
import { RangosDianService } from './application/rangos-dian.service';
import { CoreAuthModule } from '../core-auth/core-auth.module';
import { CoreParamsModule } from '../core-params/core-params.module';
import { EntregaDianService } from './application/entrega-dian.service';
import { EmisionDocumentoFiscalDian } from './application/emision-documento-fiscal.adaptador';
import { EMISION_DOCUMENTO_FISCAL } from '../sales/application/emision-documento-fiscal.puerto';
import { ENTREGA_DIAN } from './application/entrega-dian.puerto';
import { StorageModule } from '../../shared/storage/storage.module';
import { CoreAuditModule } from '../core-audit/core-audit.module';
import { EinvoicingController } from './infrastructure/einvoicing.controller';
import { SalesModule } from '../sales/sales.module';
import { SedesModule } from '../sedes/sedes.module';
import { ControlModule } from '../control/control.module';

@Module({
  imports: [
    TenantMongooseModule.forFeature([
      { name: ElectronicDocument.name, schema: ElectronicDocumentSchema },
      { name: PayrollEDocument.name, schema: PayrollEDocumentSchema },
      { name: PayrollHabilitacion.name, schema: PayrollHabilitacionSchema },
      { name: EinvoicingHabilitacion.name, schema: EinvoicingHabilitacionSchema },
      { name: Counter.name, schema: CounterSchema },
      { name: FiscalEmitter.name, schema: FiscalEmitterSchema },
    ]),
    SalesModule,
    // Nómina por periodo: corridas, deducciones, liquidaciones, pagos y quincenas por sus repositorios.
    PayrollModule,
    EmployeesModule,
    SedesModule,
    ControlModule,
    StorageModule,
    CoreAuditModule,
    CoreAuthModule,
    CoreParamsModule,
  ],
  controllers: [EinvoicingController],
  providers: [
    repositorio<DocumentoElectronicoRepository>(DOCUMENTO_ELECTRONICO_REPOSITORY, DocumentoElectronicoMongoRepository, DocumentoElectronicoPgRepository),
    repositorio<DocumentoNominaRepository>(DOCUMENTO_NOMINA_REPOSITORY, DocumentoNominaMongoRepository, DocumentoNominaPgRepository),
    repositorio<EmisorFiscalRepository>(EMISOR_FISCAL_REPOSITORY, EmisorFiscalMongoRepository, EmisorFiscalPgRepository),
    repositorio<FolioRepository>(FOLIO_REPOSITORY, FolioMongoRepository, FolioPgRepository),
    repositorio<HabilitacionFacturaRepository>(HABILITACION_FACTURA_REPOSITORY, HabilitacionFacturaMongoRepository, HabilitacionFacturaPgRepository),
    repositorio<HabilitacionNominaRepository>(HABILITACION_NOMINA_REPOSITORY, HabilitacionNominaMongoRepository, HabilitacionNominaPgRepository),
    EinvoicingService,
    FiscalEmittersService,
    CertificadoEmisorService,
    TransmisionDianService,
    // Fase 5A: el builder UBL arma la factura de venta; los demás tipos siguen en 501. El
    // proveedor arma DirectoDian con el .p12 del emisor; TRANSPORTE_HTTP_DIAN es opcional (sin él, fetch).
    { provide: ARMADOR_XML_DIAN, useClass: ArmadorUblFactura },
    { provide: FIRMANTE_DIAN, useClass: FirmanteP12 },
    { provide: PROVEEDOR_TRANSMISOR_DIAN, useClass: ProveedorTransmisorPorEmisor },
    // Nómina electrónica: firma, persistencia y transmisión con credenciales de NÓMINA.
    NominaElectronicaService,
    NominaPeriodoService,
    HabilitacionNominaService,
    HabilitacionFacturaService,
    ReconsultaDianService,
    NotasColgadasBarrido,
    ContingenciaBarrido,
    { provide: PROVEEDOR_TRANSMISOR_NOMINA, useClass: ProveedorTransmisorNomina },
    // Fase 5B: entrega al adquiriente (PDF + AttachedDocument/ZIP) tras `accepted`.
    EntregaDianService,
    DocumentoFeVistaService,
    RangosDianService,
    { provide: ENTREGA_DIAN, useExisting: EntregaDianService },
    // Fase 7 (PR 7B): el cobro pide el documento fiscal por este puerto. Ventas
    // lo resuelve con ModuleRef (este módulo ya importa SalesModule).
    { provide: EMISION_DOCUMENTO_FISCAL, useClass: EmisionDocumentoFiscalDian },
  ],
  exports: [
    EinvoicingService,
    FiscalEmittersService,
    CertificadoEmisorService,
    TransmisionDianService,
    NominaElectronicaService,
    ReconsultaDianService,
    NotasColgadasBarrido,
    ContingenciaBarrido,
  ],
})
export class EinvoicingModule {}
