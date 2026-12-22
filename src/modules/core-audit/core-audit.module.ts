import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { repositorio } from '../../shared/db/motor';
import { RegistroAuditoriaPgRepository } from './infrastructure/postgres/registro-auditoria.pg-repository';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import {
  AuditLog,
  AuditLogSchema,
} from './infrastructure/schemas/audit-log.schema';
import { CoreAuthModule } from '../core-auth/core-auth.module';
import { AuditService } from './application/audit.service';
import { AuditController } from './infrastructure/audit.controller';
import { AuditInterceptor } from './infrastructure/audit.interceptor';
import type { RegistroAuditoriaRepository } from './domain/repositories/registro-auditoria.repository';
import { REGISTRO_AUDITORIA_REPOSITORY } from './domain/repositories/registro-auditoria.repository';
import { RegistroAuditoriaMongoRepository } from './infrastructure/mongo/registro-auditoria.mongo-repository';

/**
 * Auditoría inmutable. Registra un interceptor GLOBAL (APP_INTERCEPTOR) que
 * captura toda escritura del sistema; el controlador solo expone la consulta.
 */
@Module({
  imports: [
    CoreAuthModule,
    TenantMongooseModule.forFeature([
      { name: AuditLog.name, schema: AuditLogSchema },
    ]),
  ],
  controllers: [AuditController],
  providers: [
    AuditService,
    repositorio<RegistroAuditoriaRepository>(REGISTRO_AUDITORIA_REPOSITORY, RegistroAuditoriaMongoRepository, RegistroAuditoriaPgRepository),
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
  exports: [AuditService],
})
export class CoreAuditModule {}
