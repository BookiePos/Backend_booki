import { Module } from '@nestjs/common';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import {
  AttendanceRecord,
  AttendanceRecordSchema,
} from './infrastructure/schemas/attendance-record.schema';
import {
  AttendanceEditRequest,
  AttendanceEditRequestSchema,
} from './infrastructure/schemas/attendance-edit-request.schema';
import { EmployeesModule } from '../employees/employees.module';
import { SedesModule } from '../sedes/sedes.module';
import { ASISTENCIA_REPOSITORY } from './domain/repositories/asistencia.repository';
import { SOLICITUD_EDICION_REPOSITORY } from './domain/repositories/solicitud-edicion.repository';
import { AsistenciaMongoRepository } from './infrastructure/mongo/asistencia.mongo-repository';
import { SolicitudEdicionMongoRepository } from './infrastructure/mongo/solicitud-edicion.mongo-repository';
import { AttendanceService } from './application/attendance.service';
import { AttendanceController } from './infrastructure/attendance.controller';

@Module({
  imports: [
    // Empleados y sedes: por su repositorio y su servicio exportados, no por sus modelos.
    EmployeesModule,
    SedesModule,
    TenantMongooseModule.forFeature([
      { name: AttendanceRecord.name, schema: AttendanceRecordSchema },
      {
        name: AttendanceEditRequest.name,
        schema: AttendanceEditRequestSchema,
      },
    ]),
  ],
  controllers: [AttendanceController],
  providers: [
    AttendanceService,
    { provide: ASISTENCIA_REPOSITORY, useClass: AsistenciaMongoRepository },
    { provide: SOLICITUD_EDICION_REPOSITORY, useClass: SolicitudEdicionMongoRepository },
  ],
  // El repositorio de asistencia sale para que nómina lea los turnos sin tocar el modelo.
  exports: [AttendanceService, ASISTENCIA_REPOSITORY],
})
export class AttendanceModule {}
