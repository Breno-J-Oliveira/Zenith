import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

// Identificador de compatibilidade para desenvolvimento e chamadas legadas.
export const MOCK_USER_ID = 'user-dev-1';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit {
  private readonly logger = new Logger(PrismaService.name);

  async onModuleInit() {
    await this.$connect();

    if (process.env.NODE_ENV === 'production' || process.env.ZENITH_TEST_BACKEND === 'true') return;

    const existing = await this.user.findUnique({ where: { id: MOCK_USER_ID } });
    if (!existing) {
      await this.user.create({
        data: {
          id: MOCK_USER_ID,
          email: 'dev@zenith.app',
          name: 'Dev User',
          theme: 'red',
        },
      });
      this.logger.log(`User mock ${MOCK_USER_ID} criado (modo dev/compatibilidade)`);
    } else {
      this.logger.log(`PrismaService conectado — user mock ${MOCK_USER_ID} já existe`);
    }
  }
}
