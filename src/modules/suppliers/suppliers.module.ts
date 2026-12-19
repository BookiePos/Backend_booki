import { Module } from '@nestjs/common';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import {
  Supplier,
  SupplierSchema,
} from './infrastructure/schemas/supplier.schema';
import { SuppliersService } from './application/suppliers.service';
import { SuppliersController } from './infrastructure/suppliers.controller';

import { PROVEEDOR_REPOSITORY } from './domain/repositories/proveedor.repository';
import { ProveedorMongoRepository } from './infrastructure/mongo/proveedor.mongo-repository';

@Module({
  imports: [
    TenantMongooseModule.forFeature([
      { name: Supplier.name, schema: SupplierSchema },
    ]),
  ],
  controllers: [SuppliersController],
  providers: [
    SuppliersService,
    { provide: PROVEEDOR_REPOSITORY, useClass: ProveedorMongoRepository },
  ],
  exports: [SuppliersService],
})
export class SuppliersModule {}
