import { Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { AgentService } from './agent.service';
import { AgentProposalService } from './agent-proposal.service';

/**
 * ChatService — gerencia threads e mensagens do chat com a IA.
 *
 * A "inteligência" do agente (function calling, raciocínio, etc.) vive no
 * AgentService. Este service só cuida de:
 *  - CRUD de threads
 *  - Persistência de mensagens
 *  - Conversão do histórico (Prisma) para o formato esperado pelo Gemini
 *  - Delegar o processamento para o AgentService
 *
 * Usa a identidade autenticada em todo o fluxo da conversa.
 */
@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly agentService: AgentService,
    private readonly proposals: AgentProposalService,
  ) {}

  // ─── THREADS ──────────────────────────────────────────────

  async getThreads(userId: string) {
    return this.prisma.chatThread.findMany({
      where: { userId },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
          take: 1,
        },
        _count: { select: { messages: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async getThread(userId: string, id: string) {
    const thread = await this.prisma.chatThread.findFirst({
      where: { id, userId },
      include: {
        messages: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!thread) throw new NotFoundException('Thread não encontrada');
    return { ...thread, proposals: await this.proposals.list(userId, id) };
  }

  async createThread(userId: string, title?: string) {
    return this.prisma.chatThread.create({
      data: {
        userId,
        title: title || 'Nova conversa',
      },
    });
  }

  async deleteThread(userId: string, id: string) {
    // Verifica ownership antes de deletar
    const thread = await this.prisma.chatThread.findFirst({
      where: { id, userId },
    });
    if (!thread) throw new NotFoundException('Thread não encontrada');
    return this.prisma.chatThread.delete({ where: { id } });
  }

  // ─── MENSAGENS ────────────────────────────────────────────

  async sendMessage(userId: string, threadId: string, content: string) {
    const trimmed = typeof content === 'string' ? content.trim() : '';
    if (!trimmed || trimmed.length > 4000) {
      throw new BadRequestException('Informe uma mensagem de 1 a 4000 caracteres.');
    }
    const thread = await this.prisma.chatThread.findFirst({
      where: { id: threadId, userId },
      include: {
        messages: {
          where: { role: { in: ['user', 'assistant'] } },
          orderBy: { createdAt: 'desc' }, take: 6,
        },
      },
    });
    if (!thread) throw new NotFoundException('Thread não encontrada');

    const userMessage = await this.prisma.chatMessage.create({
      data: { threadId, role: 'user', content: trimmed },
    });
    const history = thread.messages.reverse().map(m => ({
      role: (m.role === 'user' ? 'user' : 'model') as 'user' | 'model',
      parts: [{ text: m.content }],
    }));
    let result;
    try {
      result = await this.agentService.process(userId, threadId, trimmed, history);
    } catch {
      this.logger.warn('Falha ao preparar operações do assistente.');
      result = { text: 'O assistente está temporariamente indisponível.', proposals: [] };
    }
    const assistantMessage = await this.prisma.chatMessage.create({
      data: { threadId, role: 'assistant', content: result.text },
    });
    await this.prisma.chatThread.update({ where: { id: threadId }, data: { updatedAt: new Date() } });
    return { userMessage, assistantMessage, proposals: result.proposals };
  }
}
