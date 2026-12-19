import { Module } from '@nestjs/common';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import {
  Customer,
  CustomerSchema,
} from './infrastructure/schemas/customer.schema';
import { CoreAuthModule } from '../core-auth/core-auth.module';
import { CustomersService } from './application/customers.service';
import { CustomersController } from './infrastructure/customers.controller';

import { CLIENTE_REPOSITORY } from './domain/repositories/cliente.repository';
import { ClienteMongoRepository } from './infrastructure/mongo/cliente.mongo-repository';

@Module({
  imports: [
    CoreAuthModule,
    TenantMongooseModule.forFeature([{ name: Customer.name, schema: CustomerSchema }]),
  ],
  controllers: [CustomersController],
  providers: [
    CustomersService,
    { provide: CLIENTE_REPOSITORY, useClass: ClienteMongoRepository },
  ],
  exports: [CustomersService],
})
export class CustomersModule {}
