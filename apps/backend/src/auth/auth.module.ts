import { AccountClosureService } from './account-closure.service';
import { UploadsModule } from '../uploads/uploads.module';
/**
 * AuthModule — Módulo global de autenticação do Zenith.
 *
 * Exporta:
 *  - NexusAuthGuard (para uso em controllers com @UseGuards)
 *  - Public (decorator)
 *  - CurrentUser (decorator)
 *  - JwksService
 *  - UserSyncService
 *  - ZenithAuthClient (wrapper do SDK)
 *  - AuthController (rotas /auth/*)
 *
 * Registado como módulo global (Global) para que o guard e os
 * decorators fiquem disponíveis em todos os controllers sem imports
 * explícitos.
 */

import { Global, Module } from '@nestjs/common';
import { JwksService } from './jwks.service';
import { UserSyncService } from './user-sync.service';
import { AuthController } from './auth.controller';
import { ZenithAuthClient } from './zenith-auth-client';
import { NexusAuthGuard } from './auth.guard';

@Global()
@Module({
  imports: [UploadsModule],
  controllers: [AuthController],
  providers: [
    AccountClosureService,
    JwksService,
    UserSyncService,
    NexusAuthGuard,
    ZenithAuthClient,
  ],
  exports: [
    JwksService,
    UserSyncService,
    NexusAuthGuard,
    ZenithAuthClient,
  ],
})
export class AuthModule {}
