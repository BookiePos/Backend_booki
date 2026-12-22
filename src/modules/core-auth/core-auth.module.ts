import { Module } from '@nestjs/common';
import { JwtModule, JwtModuleOptions } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import {
  jwtRefreshSecret,
  jwtSecret,
} from '../../shared/config/jwt-secrets';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import { APP_GUARD } from '@nestjs/core';
import { User, UserSchema } from './infrastructure/schemas/user.schema';
import { Role, RoleSchema } from './infrastructure/schemas/role.schema';
import {
  Invitation,
  InvitationSchema,
} from './infrastructure/schemas/invitation.schema';
import {
  RefreshToken,
  RefreshTokenSchema,
} from './infrastructure/schemas/refresh-token.schema';
import type { UserRepository } from './domain/repositories/user.repository';
import type { RoleRepository } from './domain/repositories/role.repository';
import type { InvitationRepository } from './domain/repositories/invitation.repository';
import type { RefreshTokenRepository } from './domain/repositories/refresh-token.repository';
import type { IntentosLoginRepository } from './domain/repositories/intentos-login.repository';
import { USER_REPOSITORY } from './domain/repositories/user.repository';
import { ROLE_REPOSITORY } from './domain/repositories/role.repository';
import { INVITATION_REPOSITORY } from './domain/repositories/invitation.repository';
import { REFRESH_TOKEN_REPOSITORY } from './domain/repositories/refresh-token.repository';
import { INTENTOS_LOGIN_REPOSITORY } from './domain/repositories/intentos-login.repository';
import { IntentosLoginMongoRepository } from './infrastructure/mongo/intentos-login.mongo-repository';
import { UserMongoRepository } from './infrastructure/mongo/user.mongo-repository';
import { RoleMongoRepository } from './infrastructure/mongo/role.mongo-repository';
import { InvitationMongoRepository } from './infrastructure/mongo/invitation.mongo-repository';
import { RefreshTokenMongoRepository } from './infrastructure/mongo/refresh-token.mongo-repository';
import { repositorio } from '../../shared/db/motor';
import { IntentosLoginPgRepository } from './infrastructure/postgres/intentos-login.pg-repository';
import { UserPgRepository } from './infrastructure/postgres/user.pg-repository';
import { RolePgRepository } from './infrastructure/postgres/role.pg-repository';
import { InvitationPgRepository } from './infrastructure/postgres/invitation.pg-repository';
import { RefreshTokenPgRepository } from './infrastructure/postgres/refresh-token.pg-repository';
import { ControlModule } from '../control/control.module';
import { SedesModule } from '../sedes/sedes.module';
import { UsersService } from './application/users.service';
import { RolesService } from './application/roles.service';
import { IntentosLoginService } from './application/intentos-login.service';
import { AuthService } from './application/auth.service';
import { RegistrationService } from './application/registration.service';
import { MailService } from './application/mail.service';
import { InvitationsService } from './application/invitations.service';
import { PasswordResetService } from './application/password-reset.service';
import { JwtStrategy } from './infrastructure/jwt.strategy';
import { AuthController } from './infrastructure/auth.controller';
import { UsersController } from './infrastructure/users.controller';
import { RolesController } from './infrastructure/roles.controller';
import { InvitationsController } from './infrastructure/invitations.controller';
import { JwtAuthGuard } from './infrastructure/guards/jwt-auth.guard';
import { PermissionsGuard } from './infrastructure/guards/permissions.guard';
import { FeatureGuard } from './infrastructure/guards/feature.guard';

@Module({
  imports: [
    PassportModule,
    ControlModule,
    SedesModule,
    TenantMongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      { name: Role.name, schema: RoleSchema },
      { name: Invitation.name, schema: InvitationSchema },
      { name: RefreshToken.name, schema: RefreshTokenSchema },
    ]),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService): JwtModuleOptions => {
        // Ítem 3.7: el secreto de refresh se lee al refrescar, no al arrancar.
        // Se valida aquí para que un entorno sin él (o con el mismo valor que
        // el de acceso) no arranque, en vez de fallar en el primer login.
        jwtRefreshSecret(config);
        return {
          secret: jwtSecret(config),
          signOptions: {
            expiresIn: config.get<string>('JWT_ACCESS_EXPIRES') ?? '15m',
          },
        } as JwtModuleOptions;
      },
    }),
  ],
  controllers: [
    AuthController,
    UsersController,
    RolesController,
    InvitationsController,
  ],
  providers: [
    repositorio<UserRepository>(USER_REPOSITORY, UserMongoRepository, UserPgRepository),
    repositorio<RoleRepository>(ROLE_REPOSITORY, RoleMongoRepository, RolePgRepository),
    repositorio<InvitationRepository>(INVITATION_REPOSITORY, InvitationMongoRepository, InvitationPgRepository),
    repositorio<RefreshTokenRepository>(REFRESH_TOKEN_REPOSITORY, RefreshTokenMongoRepository, RefreshTokenPgRepository),
    repositorio<IntentosLoginRepository>(INTENTOS_LOGIN_REPOSITORY, IntentosLoginMongoRepository, IntentosLoginPgRepository),
    UsersService,
    RolesService,
    AuthService,
    RegistrationService,
    MailService,
    InvitationsService,
    PasswordResetService,
    IntentosLoginService,
    JwtStrategy,
    // Guards globales: autenticación + permisos en toda la API.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_GUARD, useClass: FeatureGuard },
  ],
  exports: [UsersService, RolesService, MailService],
})
export class CoreAuthModule {}
