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
    if (!isBody(body) || Object.keys(body).some(key => !['title', 'requestId', 'plannedDate', 'description'].includes(key)) || typeof body.title !== 'string' ||
        typeof body.requestId !== 'string' || body.requestId.length !== 36 ||
        !REQUEST_ID_PATTERN.test(body.requestId)) {
      throw new BadRequestException('Informe um título e um requestId UUID válido.');
    }

    if (body.description !== undefined && (typeof body.description !== 'string' || body.description.length > 2000)) {
      throw new BadRequestException('A nota deve ter até 2000 caracteres.');
    }
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    const date = body.plannedDate;
    if (date !== undefined && !isCivilDate(date)) {
      throw new BadRequestException('Informe uma data válida para o planejamento.');
    }
    const title = body.title.trim();
    if (!title || title.length > MAX_TITLE_LENGTH) {
      throw new BadRequestException(`O título deve ter de 1 a ${MAX_TITLE_LENGTH} caracteres.`);
    }

    // O índice único de Task.id arbitra requisições concorrentes, inclusive após um timeout.
    const key = JSON.stringify([userId, body.requestId.toLowerCase()]);
    const id = `capture_${createHash('sha256').update(key).digest('hex')}`;

    try {
      const record = await this.prisma.task.create({ data: { id, userId, title, ...(description && { description }), ...(typeof date === 'string' && { date }) } });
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
    someday: Task[];
    archived: Task[];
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
    const someday: Task[] = [];
    const archived: Task[] = [];
    for (const record of records) {
      const list = record.date !== null ? upcoming : record.bucket === 'archived' ? archived :
        record.bucket === 'someday' ? someday : inbox;
      list.push(this.toTask(record));
    }
    return {
      inbox, someday, archived,
      upcoming,
      overdue: overdueRecords.map(record => this.toTask(record)),
      ...(overdueTotal > MAX_OVERDUE_TASKS && { overdueTotal }),
    };
  }

  async updatePersonal(userId: string, id: string, body: unknown): Promise<Task> {
    if (!isBody(body) || Object.keys(body).length !== 1) {
      throw new BadRequestException('Altere um campo de cada vez.');
    }

    let data: Prisma.TaskUpdateInput;
    if (body.date === null || isCivilDate(body.date)) {
      data = { date: body.date, bucket: 'inbox' };
    } else if (body.deadline === null || isCivilDate(body.deadline)) {
      data = { deadline: body.deadline };
    } else if (body.bucket === 'someday' || body.bucket === 'archived' || body.bucket === 'inbox') {
      data = { bucket: body.bucket, date: null };
    } else if (body.duration === null || (typeof body.duration === 'number' && Number.isInteger(body.duration) && body.duration >= 1 && body.duration <= 1440)) {
      data = { duration: body.duration };
    } else if ('duration' in body) {
      throw new BadRequestException('Informe entre 1 e 1440 minutos ou null.');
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
      const moved = 'bucket' in body && (previous.bucket !== body.bucket || previous.date !== null);
      if (('bucket' in body || previous.bucket && previous.bucket !== 'inbox') && (previous.completed || previous.status !== 'ACTIVE' || 'completed' in body)) {
        throw new BadRequestException('Restaure a tarefa pendente antes de alterar sua conclusão.');
      }
      const deadlineChanged = 'deadline' in body && previous.deadline !== body.deadline;
      const dateChanged = 'date' in body && (previous.date !== body.date || !!previous.bucket && previous.bucket !== 'inbox');
      const completionChanged = 'completed' in body &&
        (previous.completed !== body.completed || previous.status !== (body.completed ? 'COMPLETED' : 'ACTIVE'));
      const estimated = 'duration' in body && previous.duration !== body.duration;
      if (!moved && !deadlineChanged && !estimated && !dateChanged && !completionChanged) return this.toTask(previous);
      const record = await tx.task.update({ where, data });
      await tx.taskActivity.create({ data: {
        userId, taskId: id,
        kind: moved ? (record.bucket === 'inbox' ? 'restored' : record.bucket) :
          deadlineChanged ? 'deadline' : estimated ? 'estimated' : dateChanged ? 'rescheduled' : body.completed ? 'completed' : 'reopened',
        fromDate: deadlineChanged ? previous.deadline : previous.date, toDate: deadlineChanged ? record.deadline : record.date,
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
    return records.filter(r => !r.bucket || r.bucket === 'inbox').map(r => this.toTask(r));
  }

  async findOne(userId: string, id: string): Promise<Task> {
    const record = await this.prisma.task.findFirst({ where: { id, userId } });
    if (!record) throw new NotFoundException(`Task ${id} not found`);
    return this.toTask(record);
  }

  async update(userId: string, id: string, dto: UpdateTaskDTO): Promise<Task> {
    return this.editTask(userId, id, dto);
  }

  async toggle(userId: string, id: string): Promise<Task> {
    return this.editTask(userId, id, null);
  }

  private async editTask(userId: string, id: string, change: UpdateTaskDTO | null): Promise<Task> {
    return this.prisma.$transaction(async tx => {
      const where = { id, userId };
      const { count } = await tx.task.updateMany({ where, data: { id } });
      if (!count) throw new NotFoundException(`Task ${id} not found`);
      const task = await tx.task.findUniqueOrThrow({ where: { id } });
      if (task.bucket && task.bucket !== 'inbox') throw new BadRequestException('Restaure a tarefa na caixa antes de editar.');
      if (!change && task.status === 'CANCELLED') return this.toTask(task);
      const dto: UpdateTaskDTO = change ?? { completed: task.status !== 'COMPLETED' };
      const status = dto.status ?? (dto.completed === undefined || task.status === 'CANCELLED'
        ? task.status : dto.completed ? 'COMPLETED' : 'ACTIVE');
      const record = await tx.task.update({ where, data: {
        title: dto.title, description: dto.description, date: dto.date,
        status, completed: status === 'COMPLETED',
      } });
      if (!task.goalId && !task.routineId && !task.milestoneId) {
        const kinds: string[] = [];
        if (task.date !== record.date) kinds.push('rescheduled');
        if (task.status !== record.status) kinds.push(status === 'CANCELLED' ? 'cancelled' : record.completed ? 'completed' : 'reopened');
        if (task.title !== record.title || task.description !== record.description) kinds.push('edited');
        for (const kind of kinds) {
          await tx.taskActivity.create({ data: { taskId: id, userId, kind, fromDate: task.date, toDate: record.date } });
        }
      }
      return this.toTask(record);
    });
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
      deadline: r.deadline ?? undefined,
      bucket: r.bucket ?? 'inbox',
      duration: r.duration ?? undefined,
      completed: r.completed,
      createdAt: r.createdAt.toISOString(),
    };
  }
}
