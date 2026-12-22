import { Module } from '@nestjs/common';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import {
  Customer,
  CustomerSchema,
} from './infrastructure/schemas/customer.schema';
import { CoreAuthModule } from '../core-auth/core-auth.module';
import { CustomersService } from './application/customers.service';
import { CustomersController } from './infrastructure/customers.controller';

import { CLIENTE_REPOSITORY, type ClienteRepository } from './domain/repositories/cliente.repository';
import { ClienteMongoRepository } from './infrastructure/mongo/cliente.mongo-repository';
import { ClientePgRepository } from './infrastructure/postgres/cliente.pg-repository';
import { repositorio } from '../../shared/db/motor';

@Module({
  imports: [
    CoreAuthModule,
    TenantMongooseModule.forFeature([{ name: Customer.name, schema: CustomerSchema }]),
  ],
  controllers: [CustomersController],
  providers: [
    CustomersService,
    repositorio<ClienteRepository>(CLIENTE_REPOSITORY, ClienteMongoRepository, ClientePgRepository),
  ],
  exports: [CustomersService],
})
export class CustomersModule {}
