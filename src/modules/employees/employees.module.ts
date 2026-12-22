import { Module } from '@nestjs/common';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import {
  Employee,
  EmployeeSchema,
} from './infrastructure/schemas/employee.schema';
import {
  Position,
  PositionSchema,
} from './infrastructure/schemas/position.schema';
import { EMPLEADO_REPOSITORY } from './domain/repositories/empleado.repository';
import { CARGO_REPOSITORY } from './domain/repositories/cargo.repository';
import { EmpleadoMongoRepository } from './infrastructure/mongo/empleado.mongo-repository';
import { CargoMongoRepository } from './infrastructure/mongo/cargo.mongo-repository';
import { CargoPgRepository } from './infrastructure/postgres/cargo.pg-repository';
import { EmpleadoPgRepository } from './infrastructure/postgres/empleado.pg-repository';
import type { EmpleadoRepository } from './domain/repositories/empleado.repository';
import type { CargoRepository } from './domain/repositories/cargo.repository';
import { repositorio } from '../../shared/db/motor';
import { EmployeesService } from './application/employees.service';
import { PositionsService } from './application/positions.service';
import { EmployeesController } from './infrastructure/employees.controller';
import { PositionsController } from './infrastructure/positions.controller';

@Module({
  imports: [
    TenantMongooseModule.forFeature([
      { name: Employee.name, schema: EmployeeSchema },
      { name: Position.name, schema: PositionSchema },
    ]),
  ],
  controllers: [EmployeesController, PositionsController],
  providers: [
    EmployeesService,
    PositionsService,
    repositorio<EmpleadoRepository>(EMPLEADO_REPOSITORY, EmpleadoMongoRepository, EmpleadoPgRepository),
    repositorio<CargoRepository>(CARGO_REPOSITORY, CargoMongoRepository, CargoPgRepository),
  ],
  // Los repositorios salen para que nómina y asistencia lean empleados y cargos
  // sin tocar sus modelos.
  exports: [EmployeesService, PositionsService, EMPLEADO_REPOSITORY, CARGO_REPOSITORY],
})
export class EmployeesModule {}
