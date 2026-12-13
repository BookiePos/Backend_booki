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
import { BUSINESS_REPOSITORY } from './domain/repositories/business.repository';
import { DIRECTORY_REPOSITORY } from './domain/repositories/directory.repository';
import { PASSWORD_RESET_REPOSITORY } from './domain/repositories/password-reset.repository';
import { REGISTRO_PENDIENTE_REPOSITORY } from './domain/repositories/registro-pendiente.repository';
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
    { provide: BUSINESS_REPOSITORY, useClass: BusinessMongoRepository },
    { provide: DIRECTORY_REPOSITORY, useClass: DirectoryMongoRepository },
    { provide: PASSWORD_RESET_REPOSITORY, useClass: PasswordResetMongoRepository },
    {
      provide: REGISTRO_PENDIENTE_REPOSITORY,
      useClass: RegistroPendienteMongoRepository,
    },
  ],
  // core-auth consume los repositorios de recuperación de contraseña y de altas
  // pendientes por sus tokens. MongooseModule se sigue reexportando solo hasta
  // que core-auth deje de inyectar esos modelos.
  exports: [
    BusinessService,
    DirectoryService,
    PASSWORD_RESET_REPOSITORY,
    REGISTRO_PENDIENTE_REPOSITORY,
    MongooseModule,
  ],
})
export class ControlModule {}
