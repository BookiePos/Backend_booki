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
    { provide: EMPLEADO_REPOSITORY, useClass: EmpleadoMongoRepository },
    { provide: CARGO_REPOSITORY, useClass: CargoMongoRepository },
  ],
  // Los repositorios salen para que nómina y asistencia lean empleados y cargos
  // sin tocar sus modelos.
  exports: [EmployeesService, PositionsService, EMPLEADO_REPOSITORY, CARGO_REPOSITORY],
})
export class EmployeesModule {}
