import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { isCivilDate } from '../common/is-civil-date';

export interface DayPlan {
  date: string;
  capacityMinutes: number;
  priorities: string[];
  revision: number;
}

function validDate(date: unknown): asserts date is string {
  if (!isCivilDate(date)) throw new BadRequestException('Informe uma data válida.');
}

@Injectable()
export class DayPlanService {
  constructor(private readonly prisma: PrismaService) {}

  async read(userId: string, date: string): Promise<DayPlan> {
    validDate(date);
    const record = await this.prisma.dayPlan.findUnique({ where: { userId_date: { userId, date } } });
    if (!record) return { date, capacityMinutes: 480, priorities: [], revision: 0 };
    const ids = JSON.parse(record.priorities) as string[];
    const tasks = await this.prisma.task.findMany({ where: { userId, id: { in: ids }, date, status: { not: 'CANCELLED' } }, select: { id: true } });
    const available = new Set(tasks.map(task => task.id));
    return { date, capacityMinutes: record.capacityMinutes, priorities: ids.filter(id => available.has(id)), revision: record.revision };
  }

  async save(userId: string, date: string, body: unknown): Promise<DayPlan> {
    validDate(date);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('Plano inválido.');
    const input = body as Record<string, unknown>;
    const { capacityMinutes, priorities, revision } = input;
    if (Object.keys(input).some(key => !['capacityMinutes', 'priorities', 'revision'].includes(key)) ||
        !Number.isInteger(capacityMinutes) || Number(capacityMinutes) < 0 || Number(capacityMinutes) > 1440 ||
        !Number.isSafeInteger(revision) || Number(revision) < 0 || Number(revision) > 2147483646 ||
        !Array.isArray(priorities) || priorities.length > 3 || priorities.some(id => typeof id !== 'string' || !id.trim()) ||
        new Set(priorities).size !== priorities.length) {
      throw new BadRequestException('Escolha até três tarefas distintas e de 0 a 1440 minutos disponíveis.');
    }
    try {
      return await this.prisma.$transaction(async tx => {
        const tasks = await tx.task.findMany({ where: { userId, id: { in: priorities }, date, status: { not: 'CANCELLED' } }, select: { id: true } });
        if (tasks.length !== priorities.length) throw new BadRequestException('As prioridades devem pertencer ao seu dia. Atualize a página.');
        const data = { capacityMinutes: Number(capacityMinutes), priorities: JSON.stringify(priorities) };
        if (revision === 0) {
          await tx.dayPlan.create({ data: { ...data, userId, date } });
        } else {
          const result = await tx.dayPlan.updateMany({ where: { userId, date, revision: Number(revision) }, data: { ...data, revision: { increment: 1 } } });
          if (!result.count) throw new ConflictException('O plano mudou em outra aba. Recarregue antes de salvar.');
        }
        return { date, capacityMinutes: Number(capacityMinutes), priorities: priorities as string[], revision: Number(revision) + 1 };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('O plano mudou em outra aba. Recarregue antes de salvar.');
      }
      throw error;
    }
  }
}
