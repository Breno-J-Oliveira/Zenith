import { BadRequestException, ForbiddenException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma.service';
import { UploadsService } from '../uploads/uploads.service';
import { ZenithAuthClient } from './zenith-auth-client';
import type { ZenithUser } from './current-user.decorator';

export function subjectHash(id: string) {
  return createHash('sha256').update(id).digest('hex');
}

@Injectable()
export class AccountClosureService implements OnModuleInit {
  private readonly logger = new Logger(AccountClosureService.name);

  constructor(private readonly db: PrismaService, private readonly uploads: UploadsService, private readonly nexus: ZenithAuthClient) {}

  async onModuleInit() {
    const pending = await this.db.closedAccount.findMany({ where: { cleanupPending: true } });
    for (const row of pending) await this.cleanup(row.subjectHash);
  }

  async close(user: ZenithUser, body: { confirmation?: unknown; password?: unknown }) {
    if (body?.confirmation !== 'EXCLUIR ZENITH' || typeof body.password !== 'string' || !body.password || body.password.length > 128) {
      throw new BadRequestException('Confirme a exclusão e informe sua senha atual.');
    }
    // Reautenticação isolada. Nunca entregar tokens temporários ao navegador.
    try {
      const tokens = await this.nexus.client.login({ email: user.email, password: body.password });
      try {
        await this.nexus.assertActiveSession(tokens.accessToken, user.id);
      } finally {
        await this.nexus.client.logout(tokens.refreshToken, tokens.accessToken);
      }
    } catch {
      throw new ForbiddenException('Não foi possível reconfirmar sua identidade. A conta foi mantida.');
    }

    const hash = subjectHash(user.id);
    const where = { userId: user.id };
    await this.db.$transaction([
      this.db.closedAccount.create({ data: { subjectHash: hash } }),
      this.db.agentProposal.deleteMany({ where }),
      this.db.chatThread.deleteMany({ where }),
      this.db.notification.deleteMany({ where }),
      this.db.user.delete({ where: { id: user.id } }),
    ]);
    return { closed: true, cleanupPending: !(await this.cleanup(hash)) };
  }

  private async cleanup(hash: string) {
    try {
      await this.uploads.removeAccountFilesByHash(hash);
      await this.db.closedAccount.update({ where: { subjectHash: hash }, data: { cleanupPending: false } });
      return true;
    } catch {
      this.logger.warn('Limpeza de anexos pendente. Nova tentativa ao iniciar a API.');
      return false;
    }
  }
}
