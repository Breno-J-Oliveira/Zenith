import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { addCivilDays, getCivilDate } from '../../../../packages/shared/src/civil-date';
import { PrismaService } from '../prisma.service';
import { occursOn } from './occurs-on';
import {
  Routine, CreateRoutineDTO, UpdateRoutineDTO,
  RoutineFrequency, Task, TaskStatus,
} from '../../../../packages/shared/src/types';

@Injectable()
export class RoutinesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(userId: string, dto: CreateRoutineDTO): Promise<Routine> {
    const record = await this.prisma.routine.create({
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
      where: {
        userId,
        ...(filter?.active !== undefined && { active: filter.active }),
      },
      orderBy: { createdAt: 'desc' },
    });
    return records.map(r => this.toRoutine(r));
  }

  async findOne(userId: string, id: string): Promise<Routine> {
    const record = await this.prisma.routine.findFirst({ where: { id, userId } });
    if (!record) throw new NotFoundException(`Routine ${id} not found`);
    return this.toRoutine(record);
  }

  async update(userId: string, id: string, dto: UpdateRoutineDTO): Promise<Routine> {
    await this.findOne(userId, id); // ownership
    const record = await this.prisma.routine.update({
      where: { id },
      data: {
        ...(dto.title !== undefined && { title: dto.title }),
        ...(dto.frequency !== undefined && { frequency: dto.frequency }),
        ...(dto.time !== undefined && { time: dto.time }),
        ...(dto.duration !== undefined && { duration: dto.duration }),
        ...(dto.active !== undefined && { active: dto.active }),
        ...(dto.adaptable !== undefined && { adaptable: dto.adaptable }),
      },
    });
    return this.toRoutine(record);
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.findOne(userId, id); // ownership
    await this.prisma.task.deleteMany({ where: { userId, routineId: id } });
    await this.prisma.routine.delete({ where: { id } });
  }

  async ensureUpcoming(userId: string, days = 7): Promise<{ created: number }> {
    this.validateDays(days);
    const today = getCivilDate();
    const routines = await this.findAll(userId, { active: true });
    let created = 0;
    for (const routine of routines) {
      created += (await this.generateOccurrences(userId, routine, days, today)).length;
    }
    return { created };
  }

  async generateTasks(userId: string, routineId: string, days: number = 7): Promise<Task[]> {
    this.validateDays(days);
    const routine = await this.findOne(userId, routineId); // ownership
    return this.generateOccurrences(userId, routine, days, getCivilDate());
  }

  private validateDays(days: number) {
    if (!Number.isInteger(days) || days < 1 || days > 31) {
      throw new BadRequestException('Informe um número inteiro de dias entre 1 e 31.');
    }
  }

  private async generateOccurrences(userId: string, routine: Routine, days: number, from: string): Promise<Task[]> {
    const tasks: Task[] = [];
    const routineId = routine.id;
    const occurrencePrefix = `routine-occurrence-${routineId}-`;

    for (let i = 0; i < days; i++) {
      const dateStr = addCivilDays(from, i);
      if (!occursOn(routine, dateStr)) continue;

      // A data no ID é a data original da série e não muda ao reagendar.
      const id = `${occurrencePrefix}${dateStr}`;
      const existing = await this.prisma.task.findFirst({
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

      try {
        const record = await this.prisma.task.create({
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
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
          throw error;
        }
        // Outro processo pode ter inserido a ocorrência após a consulta.
        const concurrent = await this.prisma.task.findUnique({
          where: { id, userId, routineId },
          select: { id: true },
        });
        if (!concurrent) throw error;
      }
    }

    return tasks;
  }

  async getGeneratedTasks(userId: string): Promise<Task[]> {
    const records = await this.prisma.task.findMany({
      where: { userId, routineId: { not: null } },
      orderBy: { date: 'asc' },
    });
    return records.map(r => this.toRoutineTask(r));
  }

  async getTasksForDate(userId: string, date: string): Promise<Task[]> {
    const records = await this.prisma.task.findMany({
      where: { userId, routineId: { not: null }, date },
      orderBy: { time: 'asc' },
    });
    return records.map(r => this.toRoutineTask(r));
  }

  async updateGeneratedTask(userId: string, id: string, updates: Partial<Task> & { time?: string }): Promise<Task | null> {
    // Valida ownership
    const existing = await this.prisma.task.findFirst({ where: { id, userId } });
    if (!existing) throw new NotFoundException(`Task ${id} not found`);

    const record = await this.prisma.task.update({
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
      active: r.active,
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
