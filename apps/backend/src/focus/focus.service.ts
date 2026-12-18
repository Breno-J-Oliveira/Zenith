import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma.service';

const select = {
  id: true, taskId: true, createdAt: true, durationSeconds: true, task: { select: { title: true } },
} as const;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Injectable()
export class FocusService {
  constructor(private readonly db: PrismaService) {}

  history(userId: string) {
    return this.db.focusSession.findMany({
      where: { userId, task: { userId } }, select, take: 30,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  async record(userId: string, input: unknown) {
    const { taskId, requestId, durationSeconds } = (input ?? {}) as Record<string, unknown>;
    if (typeof taskId !== 'string' || !taskId.trim() || taskId.length > 256 ||
        typeof requestId !== 'string' || !uuid.test(requestId) ||
        typeof durationSeconds !== 'number' || !Number.isInteger(durationSeconds) ||
        durationSeconds < 1 || durationSeconds > 86400 || Object.keys(input as object).length !== 3) {
      throw new BadRequestException('Informe a tarefa, o identificador da sessão e a duração em segundos.');
    }

    const task = await this.db.task.findFirst({
      where: { id: taskId, userId, goalId: null, milestoneId: null, routineId: null }, select: { id: true },
    });
    if (!task) throw new NotFoundException('Tarefa pessoal não encontrada.');
    const id = createHash('sha256').update(JSON.stringify([userId, requestId.toLowerCase()])).digest('hex');
    try {
      return await this.db.focusSession.create({ data: { id, userId, taskId, durationSeconds }, select });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      const saved = await this.db.focusSession.findFirst({ where: { id, userId, taskId }, select });
      if (!saved || saved.durationSeconds !== durationSeconds) throw new ConflictException('Esta sessão já foi registrada.');
      return saved;
    }
  }
}
