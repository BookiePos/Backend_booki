import { Module } from '@nestjs/common';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import {
  Supplier,
  SupplierSchema,
} from './infrastructure/schemas/supplier.schema';
import { SuppliersService } from './application/suppliers.service';
import { SuppliersController } from './infrastructure/suppliers.controller';

import { PROVEEDOR_REPOSITORY, type ProveedorRepository } from './domain/repositories/proveedor.repository';
import { ProveedorMongoRepository } from './infrastructure/mongo/proveedor.mongo-repository';
import { ProveedorPgRepository } from './infrastructure/postgres/proveedor.pg-repository';
import { repositorio } from '../../shared/db/motor';

@Module({
  imports: [
    TenantMongooseModule.forFeature([
      { name: Supplier.name, schema: SupplierSchema },
    ]),
  ],
  controllers: [SuppliersController],
  providers: [
    SuppliersService,
    repositorio<ProveedorRepository>(PROVEEDOR_REPOSITORY, ProveedorMongoRepository, ProveedorPgRepository),
  ],
  exports: [SuppliersService],
})
export class SuppliersModule {}
