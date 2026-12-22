import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CONTROL_CONNECTION } from './domain/control.constants';
import {
  Business,
  BusinessSchema,
} from './infrastructure/schemas/business.schema';
import {
  BusinessDirectory,
  BusinessDirectorySchema,
} from './infrastructure/schemas/business-directory.schema';
import {
  PasswordReset,
  PasswordResetSchema,
} from './infrastructure/schemas/password-reset.schema';
import {
  RegistroPendiente,
  RegistroPendienteSchema,
} from './infrastructure/schemas/registro-pendiente.schema';
import { BusinessService } from './application/business.service';
import { DirectoryService } from './application/directory.service';
import type { BusinessRepository } from './domain/repositories/business.repository';
import type { DirectoryRepository } from './domain/repositories/directory.repository';
import type { PasswordResetRepository } from './domain/repositories/password-reset.repository';
import type { RegistroPendienteRepository } from './domain/repositories/registro-pendiente.repository';
import { BUSINESS_REPOSITORY } from './domain/repositories/business.repository';
import { DIRECTORY_REPOSITORY } from './domain/repositories/directory.repository';
import { PASSWORD_RESET_REPOSITORY } from './domain/repositories/password-reset.repository';
import { REGISTRO_PENDIENTE_REPOSITORY } from './domain/repositories/registro-pendiente.repository';
import { repositorio } from '../../shared/db/motor';
import { BusinessPgRepository } from './infrastructure/postgres/business.pg-repository';
import { DirectoryPgRepository } from './infrastructure/postgres/directory.pg-repository';
import { PasswordResetPgRepository } from './infrastructure/postgres/password-reset.pg-repository';
import { RegistroPendientePgRepository } from './infrastructure/postgres/registro-pendiente.pg-repository';
import { BusinessMongoRepository } from './infrastructure/mongo/business.mongo-repository';
import { DirectoryMongoRepository } from './infrastructure/mongo/directory.mongo-repository';
import { PasswordResetMongoRepository } from './infrastructure/mongo/password-reset.mongo-repository';
import { RegistroPendienteMongoRepository } from './infrastructure/mongo/registro-pendiente.mongo-repository';

/**
 * Control-plane: registro de empresas y directorio email → empresa. Sus modelos
 * viven en la conexión `control` (base `bookipos_control`), NO en la base de
 * ninguna empresa. Exporta los servicios para que la auth los use al registrar
 * y enrutar el login.
 */
@Module({
  imports: [
    MongooseModule.forFeature(
      [
        { name: Business.name, schema: BusinessSchema },
        { name: BusinessDirectory.name, schema: BusinessDirectorySchema },
        { name: PasswordReset.name, schema: PasswordResetSchema },
        { name: RegistroPendiente.name, schema: RegistroPendienteSchema },
      ],
      CONTROL_CONNECTION,
    ),
  ],
  providers: [
    BusinessService,
    DirectoryService,
    repositorio<BusinessRepository>(BUSINESS_REPOSITORY, BusinessMongoRepository, BusinessPgRepository),
    repositorio<DirectoryRepository>(DIRECTORY_REPOSITORY, DirectoryMongoRepository, DirectoryPgRepository),
    repositorio<PasswordResetRepository>(PASSWORD_RESET_REPOSITORY, PasswordResetMongoRepository, PasswordResetPgRepository),
    repositorio<RegistroPendienteRepository>(
      REGISTRO_PENDIENTE_REPOSITORY,
      RegistroPendienteMongoRepository,
      RegistroPendientePgRepository,
    ),
  ],
  // core-auth consume los repositorios de recuperación de contraseña y de altas
  // pendientes por sus tokens; los modelos ya no salen de este módulo.
  exports: [
    BusinessService,
    DirectoryService,
    PASSWORD_RESET_REPOSITORY,
    REGISTRO_PENDIENTE_REPOSITORY,
  ],
})
export class ControlModule {}
