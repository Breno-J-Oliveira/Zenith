import { subjectHash } from './account-closure.service';
/**
 * UserSyncService — Sincroniza o user do NexusAuth com o User do Zenith.
 *
 * Cada request autenticado garante que existe um User no Zenith com:
 *  - id = sub (do JWT) — ex: "usr_abc123"
 *  - email = email (do JWT)
 *  - name = email (fallback) ou "Usuário Nexus" (fallback final)
 *  - theme = "red" (default)
 *
 * O ID é estável entre requests porque vem do `sub` do JWT — não muda
 * a cada login, só se a conta NexusAuth for recriada.
 *
 * A primeira chamada cria; as seguintes são no-op (upsert).
 */

import { ForbiddenException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { NexusJwtPayload } from './jwks.service';

@Injectable()
export class UserSyncService implements OnModuleInit {
  private readonly logger = new Logger(UserSyncService.name);

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    this.logger.log('UserSyncService pronto — usuários do NexusAuth serão sincronizados on-demand');
  }

  /**
   * Garante que existe um User no Zenith para o `sub` do JWT.
   * Retorna o user criado/encontrado.
   */
  async syncFromJwt(payload: NexusJwtPayload): Promise<{ id: string; email: string; name: string; theme: string }> {
    const id = payload.sub;
    const email = payload.email;
    const name = deriveName(payload);

    // Leituras simultâneas da página Hoje não devem competir com a geração de rotinas
    // pela trava de escrita do SQLite. O encerramento apaga o usuário na mesma transação.
    const current = await this.prisma.user.findUnique({
      where: { id }, select: { id: true, email: true, name: true, theme: true },
    });
    if (current && current.email === email) return current;

    const user = await this.prisma.$transaction(async tx => {
      const synced = await tx.user.upsert({
        where: { id },
        create: { id, email, name, theme: 'red' },
        update: { email },
      });
      // O upsert adquire a trava de escrita antes da consulta. O bloqueio reverte a criação.
      if (await tx.closedAccount.findUnique({ where: { subjectHash: subjectHash(id) } })) {
        throw new ForbiddenException('Conta Zenith encerrada.');
      }
      return synced;
    });

    return {
      id: user.id,
      email: user.email,
      name: user.name,
      theme: user.theme,
    };
  }
}

function deriveName(payload: NexusJwtPayload): string {
  // NexusAuth guarda o nome no email local-part como fallback
  const local = payload.email.split('@')[0];
  return local || 'Usuário';
}
