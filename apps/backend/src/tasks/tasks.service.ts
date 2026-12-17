import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { GoalsService } from '../goals/goals.service';
import { PrismaService } from '../prisma.service';
import { isCivilDate } from '../common/is-civil-date';
import { TASK_STATUSES } from './task.dto';
import {
  Task, CreateTaskDTO, UpdateTaskDTO, TaskStatus,
} from '../../../../packages/shared/src/types';

const PERSONAL_TASK = { goalId: null, milestoneId: null, routineId: null } as const;
const REQUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_TITLE_LENGTH = 200;
const MAX_OVERDUE_TASKS = 200;

function isBody(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

@Injectable()
export class TasksService {
  constructor(
    private readonly goalsService: GoalsService,
    private readonly prisma: PrismaService,
  ) {}

  async create(userId: string, dto: CreateTaskDTO, tx: Prisma.TransactionClient = this.prisma): Promise<Task> {
    // Se goalId for fornecido, valida ownership
    if (dto.goalId) {
      await this.goalsService.findOne(userId, dto.goalId, tx);
    }
    const record = await tx.task.create({
      data: {
        userId,
        goalId: dto.goalId || null,
        milestoneId: dto.milestoneId || null,
        title: dto.title,
        description: dto.description || null,
        date: dto.date || null,
        status: 'ACTIVE',
        completed: false,
      },
    });
    return this.toTask(record);
  }

  async capture(userId: string, body: unknown): Promise<Task> {
    if (!isBody(body) || Object.keys(body).length !== 2 || typeof body.title !== 'string' ||
        typeof body.requestId !== 'string' || body.requestId.length !== 36 ||
        !REQUEST_ID_PATTERN.test(body.requestId)) {
      throw new BadRequestException('Informe um título e um requestId UUID válido.');
    }

    const title = body.title.trim();
    if (!title || title.length > MAX_TITLE_LENGTH) {
      throw new BadRequestException(`O título deve ter de 1 a ${MAX_TITLE_LENGTH} caracteres.`);
    }

    // O índice único de Task.id arbitra requisições concorrentes, inclusive após um timeout.
    const key = JSON.stringify([userId, body.requestId.toLowerCase()]);
    const id = `capture_${createHash('sha256').update(key).digest('hex')}`;

    try {
      const record = await this.prisma.task.create({ data: { id, userId, title } });
      return this.toTask(record);
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      const existing = await this.prisma.task.findFirst({ where: { id, userId, ...PERSONAL_TASK } });
      if (!existing) throw error;
      return this.toTask(existing);
    }
  }

  async findPersonal(userId: string, from: unknown): Promise<{
    inbox: Task[];
    upcoming: Task[];
    overdue: Task[];
    overdueTotal?: number;
  }> {
    if (!isCivilDate(from)) throw new BadRequestException('A data inicial deve ser válida no formato AAAA-MM-DD.');

    const scope = { userId, ...PERSONAL_TASK };
    const orderBy: Prisma.TaskOrderByWithRelationInput[] = [{ date: 'asc' }, { createdAt: 'desc' }, { id: 'asc' }];
    const overdueWhere = { ...scope, status: 'ACTIVE', completed: false, date: { lt: from } };
    const [records, overdueRecords, overdueTotal] = await this.prisma.$transaction([
      this.prisma.task.findMany({
        where: {
          ...scope,
          OR: [
            { date: null, status: 'ACTIVE', completed: false },
            { date: { gte: from } },
          ],
        },
        orderBy,
      }),
      this.prisma.task.findMany({ where: overdueWhere, orderBy, take: MAX_OVERDUE_TASKS }),
      this.prisma.task.count({ where: overdueWhere }),
    ]);

    const inbox: Task[] = [];
    const upcoming: Task[] = [];
    for (const record of records) {
      const list = record.date === null ? inbox : upcoming;
      list.push(this.toTask(record));
    }
    return {
      inbox,
      upcoming,
      overdue: overdueRecords.map(record => this.toTask(record)),
      ...(overdueTotal > MAX_OVERDUE_TASKS && { overdueTotal }),
    };
  }

  async updatePersonal(userId: string, id: string, body: unknown): Promise<Task> {
    if (!isBody(body) || Object.keys(body).length !== 1) {
      throw new BadRequestException('Envie apenas a data ou o estado de conclusão.');
    }

    let data: Prisma.TaskUpdateInput;
    if (body.date === null || isCivilDate(body.date)) {
      data = { date: body.date };
    } else if (typeof body.completed === 'boolean') {
      data = { completed: body.completed, status: body.completed ? 'COMPLETED' : 'ACTIVE' };
    } else {
      throw new BadRequestException('Informe uma data válida (AAAA-MM-DD), null ou um estado de conclusão booleano.');
    }

    return this.prisma.$transaction(async tx => {
      // A trava de escrita vem antes da leitura; retries concorrentes observam o estado já salvo.
      const where = { id, userId, ...PERSONAL_TASK };
      const { count } = await tx.task.updateMany({ where, data: { id } });
      if (!count) throw new NotFoundException('Tarefa pessoal não encontrada.');
      const previous = await tx.task.findUniqueOrThrow({ where: { id } });
      const dateChanged = 'date' in body && previous.date !== body.date;
      const completionChanged = 'completed' in body &&
        (previous.completed !== body.completed || previous.status !== (body.completed ? 'COMPLETED' : 'ACTIVE'));
      if (!dateChanged && !completionChanged) return this.toTask(previous);
      const record = await tx.task.update({ where, data });
      await tx.taskActivity.create({ data: {
        userId, taskId: id,
        kind: dateChanged ? 'rescheduled' : body.completed ? 'completed' : 'reopened',
        fromDate: previous.date, toDate: record.date,
      } });
      return this.toTask(record);
    });
  }

  async personalHistory(userId: string, taskId: string) {
    const task = await this.prisma.task.findFirst({ where: { id: taskId, userId, ...PERSONAL_TASK }, select: { id: true } });
    if (!task) throw new NotFoundException('Tarefa pessoal não encontrada.');
    return this.prisma.taskActivity.findMany({
      where: { userId, taskId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 50,
      select: { id: true, kind: true, fromDate: true, toDate: true, createdAt: true },
    });
  }

  async findAll(
    userId: string,
    filter?: { goalId?: string; status?: TaskStatus; from?: string; to?: string },
  ): Promise<Task[]> {
    const { from, to } = filter ?? {};
    if (filter?.status !== undefined && !TASK_STATUSES.includes(filter.status)) {
      throw new BadRequestException('O status deve ser ACTIVE, COMPLETED ou CANCELLED.');
    }
    if ((from !== undefined && !isCivilDate(from)) || (to !== undefined && !isCivilDate(to))) {
      throw new BadRequestException('As datas devem ser válidas no formato AAAA-MM-DD.');
    }
    if (from && to && from > to) {
      throw new BadRequestException('A data inicial deve ser anterior ou igual à data final.');
    }

    const records = await this.prisma.task.findMany({
      where: {
        userId,
        ...(filter?.goalId && { goalId: filter.goalId }),
        ...(filter?.status && { status: filter.status }),
        ...(from || to ? { date: { gte: from, lte: to } } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
    return records.map(r => this.toTask(r));
  }

  async findOne(userId: string, id: string): Promise<Task> {
    const record = await this.prisma.task.findFirst({ where: { id, userId } });
    if (!record) throw new NotFoundException(`Task ${id} not found`);
    return this.toTask(record);
  }

  async update(userId: string, id: string, dto: UpdateTaskDTO): Promise<Task> {
    const task = await this.findOne(userId, id);
    let status = dto.status;
    if (status === undefined && dto.completed !== undefined) {
      status = task.status === 'CANCELLED' ? 'CANCELLED' : dto.completed ? 'COMPLETED' : 'ACTIVE';
    }
    const record = await this.prisma.task.update({
      where: { id, userId },
      data: {
        ...(dto.title !== undefined && { title: dto.title }),
        ...(dto.description !== undefined && { description: dto.description }),
        ...(status !== undefined && { status, completed: status === 'COMPLETED' }),
        ...(dto.date !== undefined && { date: dto.date }),
      },
    });
    return this.toTask(record);
  }

  async toggle(userId: string, id: string): Promise<Task> {
    const task = await this.findOne(userId, id);
    if (task.status === 'CANCELLED') return task;
    const status = task.status === 'COMPLETED' ? 'ACTIVE' : 'COMPLETED';
    const record = await this.prisma.task.update({
      where: { id, userId },
      data: { status, completed: status === 'COMPLETED' },
    });
    return this.toTask(record);
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.findOne(userId, id);
    await this.prisma.task.delete({ where: { id } });
  }

  private toTask(r: any): Task {
    return {
      id: r.id,
      goalId: r.goalId || undefined,
      milestoneId: r.milestoneId || undefined,
      title: r.title,
      description: r.description || undefined,
      status: r.status as TaskStatus,
      date: r.date || undefined,
      completed: r.completed,
      createdAt: r.createdAt.toISOString(),
    };
  }
}
