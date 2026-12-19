import { DocumentoElectronicoMongoRepository } from '../infrastructure/mongo/documento-electronico.mongo-repository';
import { DocumentoNominaMongoRepository } from '../infrastructure/mongo/documento-nomina.mongo-repository';
import { EmisorFiscalMongoRepository } from '../infrastructure/mongo/emisor-fiscal.mongo-repository';
import { FolioMongoRepository } from '../infrastructure/mongo/folio.mongo-repository';
import {
  HabilitacionFacturaMongoRepository,
  HabilitacionNominaMongoRepository,
} from '../infrastructure/mongo/habilitacion.mongo-repository';

/**
 * Los specs de los servicios siguen usando sus modelos falsos: estos envoltorios
 * los ponen detrás del repositorio Mongo real, así que se prueba el servicio con
 * las mismas consultas que llegan a la base.
 */
export const repoDocumentos = (model: unknown) => new DocumentoElectronicoMongoRepository(model as never);
export const repoDocumentosNomina = (model: unknown) => new DocumentoNominaMongoRepository(model as never);
export const repoEmisores = (model: unknown) => new EmisorFiscalMongoRepository(model as never);
export const repoFolios = (counters: unknown) => new FolioMongoRepository(counters as never);
export const repoHabilitacionFactura = (model: unknown) => new HabilitacionFacturaMongoRepository(model as never);
export const repoHabilitacionNomina = (model: unknown) => new HabilitacionNominaMongoRepository(model as never);

// Repositorios ajenos que usan los servicios de einvoicing (sedes y nómina).
export { SedeMongoRepository } from '../../sedes/infrastructure/mongo/sede.mongo-repository';
export { CorridaNominaMongoRepository } from '../../payroll/infrastructure/mongo/corrida-nomina.mongo-repository';
export { DeduccionNominaMongoRepository } from '../../payroll/infrastructure/mongo/deduccion-nomina.mongo-repository';
export { LiquidacionMongoRepository } from '../../payroll/infrastructure/mongo/liquidacion.mongo-repository';
export { PagoPrestacionMongoRepository } from '../../payroll/infrastructure/mongo/pago-prestacion.mongo-repository';
export { QuincenaNominaMongoRepository } from '../../payroll/infrastructure/mongo/quincena-nomina.mongo-repository';
import { SedeMongoRepository as Sedes } from '../../sedes/infrastructure/mongo/sede.mongo-repository';
export const repoSedes = (model: unknown) => new Sedes(model as never);
