import { Module } from '@nestjs/common';
import { repositorio } from '../../shared/db/motor';
import { ParametroPgRepository } from './infrastructure/postgres/parametro.pg-repository';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import {
  Parameter,
  ParameterSchema,
} from './infrastructure/schemas/parameter.schema';
import { CoreAuthModule } from '../core-auth/core-auth.module';
import { ParamsService } from './application/params.service';
import { ParamsController } from './infrastructure/params.controller';
import type { ParametroRepository } from './domain/repositories/parametro.repository';
import { PARAMETRO_REPOSITORY } from './domain/repositories/parametro.repository';
import { ParametroMongoRepository } from './infrastructure/mongo/parametro.mongo-repository';

@Module({
  imports: [
    CoreAuthModule,
    TenantMongooseModule.forFeature([
      { name: Parameter.name, schema: ParameterSchema },
    ]),
  ],
  controllers: [ParamsController],
  providers: [
    ParamsService,
    repositorio<ParametroRepository>(PARAMETRO_REPOSITORY, ParametroMongoRepository, ParametroPgRepository),
  ],
  exports: [ParamsService],
})
export class CoreParamsModule {}
