import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { addCivilDays, getCivilDate } from '../../../../packages/shared/src/civil-date';
import { PrismaService } from '../prisma.service';
import { isCivilDate } from '../common/is-civil-date';
import { occursOn } from './occurs-on';
import {
  Routine, CreateRoutineDTO, UpdateRoutineDTO,
  RoutineFrequency, Task, TaskStatus,
} from '../../../../packages/shared/src/types';

@Injectable()
export class RoutinesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(userId: string, dto: CreateRoutineDTO, tx: Prisma.TransactionClient = this.prisma): Promise<Routine> {
    const record = await tx.routine.create({
      data: {
        userId,
        title: dto.title,
        frequency: (dto.frequency || 'daily') as string,
        time: dto.time,
        duration: dto.duration || 60,
        active: true,
        adaptable: true,
      },
    });
    return this.toRoutine(record);
  }

  async findAll(userId: string, filter?: { active?: boolean }): Promise<Routine[]> {
    const records = await this.prisma.routine.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    return records.map(r => this.toRoutine(r)).filter(r => filter?.active === undefined || r.active === filter.active);
  }

  async findOne(userId: string, id: string, tx: Prisma.TransactionClient = this.prisma): Promise<Routine> {
    const record = await tx.routine.findFirst({ where: { id, userId } });
    if (!record) throw new NotFoundException(`Routine ${id} not found`);
    return this.toRoutine(record);
  }

  async update(userId: string, id: string, dto: UpdateRoutineDTO, tx: Prisma.TransactionClient = this.prisma): Promise<Routine> {
    await this.findOne(userId, id, tx); // ownership
    if (dto.resumeOn !== undefined && (dto.active !== false || !isCivilDate(dto.resumeOn) || dto.resumeOn <= getCivilDate())) {
      throw new BadRequestException('Para programar a retomada, pause a rotina com uma data futura válida.');
    }
    const record = await tx.routine.update({
      where: { id },
      data: {
        ...(dto.title !== undefined && { title: dto.title }),
        ...(dto.frequency !== undefined && { frequency: dto.frequency }),
        ...(dto.time !== undefined && { time: dto.time }),
        ...(dto.duration !== undefined && { duration: dto.duration }),
        ...(dto.active !== undefined && { active: dto.active, resumeOn: dto.resumeOn ?? null }),
        ...(dto.adaptable !== undefined && { adaptable: dto.adaptable }),
      },
    });
    return this.toRoutine(record);
  }

  async remove(userId: string, id: string): Promise<void> {
    const today = getCivilDate();
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.routine.deleteMany({ where: { id, userId } });
      if (!count) throw new NotFoundException(`Routine ${id} not found`);

      await tx.task.deleteMany({
        where: { userId, routineId: id, date: { gte: today }, completed: false, status: { not: 'COMPLETED' } },
      });
    });
  }

  async ensureUpcoming(userId: string, days = 7): Promise<{ created: number }> {
    this.validateDays(days);
    const today = getCivilDate();
    const routines = await this.findAll(userId, { active: true });
    let created = 0;
    for (const routine of routines) {
      created += (await this.generateForRoutine(userId, routine.id, days, today, true)).length;
    }
    return { created };
  }

  async generateTasks(userId: string, routineId: string, days: number = 7, tx?: Prisma.TransactionClient): Promise<Task[]> {
    this.validateDays(days);
    return this.generateForRoutine(userId, routineId, days, getCivilDate(), false, tx);
  }

  private validateDays(days: number) {
    if (!Number.isInteger(days) || days < 1 || days > 31) {
      throw new BadRequestException('Informe um número inteiro de dias entre 1 e 31.');
    }
  }

  // Evita que gerações da mesma série ocupem o pool SQLite esperando pela mesma escrita.
  private static readonly generationQueue = new Map<string, Promise<void>>();

  private async generateForRoutine(
    userId: string,
    routineId: string,
    days: number,
    from: string,
    automatic: boolean,
    transaction?: Prisma.TransactionClient,
  ): Promise<Task[]> {
    const generate = async (tx: Prisma.TransactionClient) => {
      // SQLite serializa as escritas. Adquire a trava antes de ler a série e as tarefas.
      const { count } = await tx.routine.updateMany({
        where: { id: routineId, userId, OR: [{ active: true }, { resumeOn: { lte: from } }] },
        data: { active: true, resumeOn: null },
      });
      if (!count) {
        if (automatic) return []; // A série pode ter sido pausada ou excluída.
        const owned = await tx.routine.findFirst({ where: { id: routineId, userId }, select: { id: true } });
        if (owned) throw new ConflictException('Retome a rotina antes de gerar novas tarefas.');
        throw new NotFoundException(`Routine ${routineId} not found`);
      }
      const routine = await tx.routine.findUniqueOrThrow({ where: { id: routineId } });
      return this.generateOccurrences(tx, userId, this.toRoutine(routine), days, from);
    };
    // Uma transação externa já pode deter a trava de escrita. Nunca espere pela fila nela.
    if (transaction) return generate(transaction);
    const queue = RoutinesService.generationQueue;
    const previous = queue.get(routineId);
    let release!: () => void;
    const current = new Promise<void>(resolve => { release = resolve; });
    queue.set(routineId, current);
    try {
      await previous;
      return await this.prisma.$transaction(generate);
    } finally {
      release();
      if (queue.get(routineId) === current) queue.delete(routineId);
    }
  }

  private async generateOccurrences(
    tx: Prisma.TransactionClient,
    userId: string,
    routine: Routine,
    days: number,
    from: string,
  ): Promise<Task[]> {
    const tasks: Task[] = [];
    const routineId = routine.id;
    const occurrencePrefix = `routine-occurrence-${routineId}-`;

    for (let i = 0; i < days; i++) {
      const dateStr = addCivilDays(from, i);
      if (!occursOn(routine, dateStr)) continue;

      // A data no ID é a data original da série e não muda ao reagendar.
      const id = `${occurrencePrefix}${dateStr}`;
      const existing = await tx.task.findFirst({
        where: {
          userId,
          routineId,
          OR: [
            { id },
            // Registros antigos só têm a data atual como referência.
            { date: dateStr, NOT: { id: { startsWith: occurrencePrefix } } },
          ],
        },
        select: { id: true },
      });
      if (existing) continue;

      const record = await tx.task.create({
        data: {
          id,
          userId,
          routineId,
          title: routine.title,
          date: dateStr,
          status: 'ACTIVE',
          completed: false,
          time: routine.time,
          duration: routine.duration,
        },
      });
      tasks.push(this.toRoutineTask(record));
    }

    return tasks;
  }

  async getGeneratedTasks(userId: string): Promise<Task[]> {
    const records = await this.prisma.task.findMany({
      where: { userId, routineId: { not: null }, status: { not: 'CANCELLED' } },
      orderBy: { date: 'asc' },
    });
    return records.map(r => this.toRoutineTask(r));
  }

  async getTasksForDate(userId: string, date: string, tx: Prisma.TransactionClient = this.prisma): Promise<Task[]> {
    const records = await tx.task.findMany({
      where: { userId, routineId: { not: null }, date, status: { not: 'CANCELLED' } },
      orderBy: { time: 'asc' },
    });
    return records.map(r => this.toRoutineTask(r));
  }

  async skipOccurrence(userId: string, id: string): Promise<void> {
    const where = { id, userId, routineId: { not: null } };
    const { count } = await this.prisma.task.updateMany({
      where: { ...where, completed: false, status: { not: 'COMPLETED' } },
      data: { status: 'CANCELLED', completed: false },
    });
    if (count) return;

    const occurrence = await this.prisma.task.findFirst({ where, select: { id: true } });
    if (!occurrence) throw new NotFoundException('Ocorrência de rotina não encontrada.');
    throw new ConflictException('Uma ocorrência concluída não pode ser pulada.');
  }

  async updateGeneratedTask(userId: string, id: string, updates: Partial<Task> & { time?: string }, tx: Prisma.TransactionClient = this.prisma): Promise<Task | null> {
    // Valida ownership
    const existing = await tx.task.findFirst({ where: { id, userId } });
    if (!existing) throw new NotFoundException(`Task ${id} not found`);

    const record = await tx.task.update({
      where: { id },
      data: {
        ...(updates.date !== undefined && { date: updates.date }),
        ...(updates.title !== undefined && { title: updates.title }),
        ...((updates as any).time !== undefined && { time: (updates as any).time }),
      },
    });
    return this.toRoutineTask(record);
  }

  private toRoutine(r: any): Routine {
    return {
      id: r.id,
      title: r.title,
      frequency: r.frequency as RoutineFrequency,
      time: r.time,
      duration: r.duration,
      active: r.active || (!!r.resumeOn && r.resumeOn <= getCivilDate()),
      resumeOn: !r.active && r.resumeOn > getCivilDate() ? r.resumeOn : undefined,
      adaptable: r.adaptable,
      createdAt: r.createdAt.toISOString(),
    };
  }

  private toRoutineTask(r: any): Task {
    return {
      id: r.id,
      title: r.title,
      date: r.date || undefined,
      status: r.status as TaskStatus,
      completed: r.completed,
      createdAt: r.createdAt.toISOString(),
      ...(r.routineId && { routineId: r.routineId }),
      ...(r.time && { time: r.time, duration: r.duration }),
    } as Task & { time?: string; duration?: number; routineId?: string };
  }
}
