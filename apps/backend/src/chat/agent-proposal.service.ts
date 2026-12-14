
import {
  BadRequestException, ConflictException, Injectable, NotFoundException,
} from '@nestjs/common';
import type { AgentProposal, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { getCivilDate } from '../../../../packages/shared/src/civil-date';
import { isCivilDate } from '../common/is-civil-date';
import { PrismaService } from '../prisma.service';
import { DatabasesService } from '../databases/databases.service';
import { GoalsService } from '../goals/goals.service';
import { RoutinesService } from '../routines/routines.service';
import { SchedulerService } from '../scheduler/scheduler.service';
import { TasksService } from '../tasks/tasks.service';

export const WRITE_TOOLS = [
  'create_goal', 'create_task', 'create_routine', 'create_appointment',
  'create_database', 'create_database_from_preset', 'add_to_database', 'log_expense',
  'complete_task', 'update_routine_time',
] as const;
type ToolName = typeof WRITE_TOOLS[number];

const CLOCK_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const LIFETIME_MS = 24 * 60 * 60 * 1000;
const QUICK_THREAD = 'Entrada rápida da IA';

function invalid(): never {
  throw new BadRequestException('A proposta contém dados inválidos ou insuficientes.');
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}

function words(value: unknown, max = 200): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) invalid();
  return value.trim();
}

function optionalText(value: unknown, max?: number) {
  return value === undefined ? undefined : words(value, max);
}

function date(value: unknown) {
  if (!isCivilDate(value)) invalid();
  return value;
}

function time(value: unknown) {
  if (typeof value !== 'string' || !CLOCK_TIME.test(value)) invalid();
  return value;
}

function choice<T extends string>(value: unknown, options: readonly T[]): T {
  if (typeof value !== 'string' || !options.includes(value as T)) invalid();
  return value as T;
}

function number(value: unknown, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) invalid();
  return value;
}

function strings(value: unknown, max = 30) {
  if (!Array.isArray(value) || value.length > max) invalid();
  return value.map((entry) => words(entry, 200));
}

export function isWriteTool(value: string): value is ToolName {
  return (WRITE_TOOLS as readonly string[]).includes(value);
}

export function parseWriteTool(tool: ToolName, raw: unknown) {
  const args = object(raw);
  const title = () => words(args.title);
  const optionalDate = (value: unknown) => value === undefined ? undefined : date(value);
  const target = () => {
    const databaseId = optionalText(args.databaseId);
    const databaseTitle = optionalText(args.databaseTitle);
    if (!databaseId && !databaseTitle) invalid();
    return { databaseId, databaseTitle };
  };

  switch (tool) {
    case 'create_goal':
      return { tool, args: {
        title: title(), description: optionalText(args.description, 1000),
        category: choice(args.category ?? 'pessoal', ['pessoal', 'trabalho', 'financeiro', 'saude', 'estudo'] as const),
        priority: choice(args.priority ?? 'media', ['baixa', 'media', 'alta'] as const),
        deadline: optionalDate(args.deadline),
      } };
    case 'create_task':
      return { tool, args: {
        title: title(), description: optionalText(args.description, 1000),
        date: optionalDate(args.date), goalId: optionalText(args.goalId),
      } };
    case 'create_routine': {
      const duration = number(args.duration ?? 60, 1, 1440);
      if (!Number.isInteger(duration)) invalid();
      return { tool, args: {
        title: title(), time: time(args.time), duration,
        frequency: choice(args.frequency ?? 'daily', ['daily', 'weekdays', 'weekly', 'monthly'] as const),
      } };
    }
    case 'create_appointment': {
      const startTime = time(args.startTime);
      const endTime = time(args.endTime);
      if (endTime <= startTime) invalid();
      return { tool, args: { title: title(), date: date(args.date), startTime, endTime } };
    }
    case 'create_database': {
      const properties = args.properties ?? [];
      if (!Array.isArray(properties) || properties.length > 25) invalid();
      const validated = properties.map((property) => {
        const p = object(property);
        return {
          name: words(p.name, 80),
          type: choice(p.type, ['text', 'number', 'currency', 'date', 'checkbox', 'select', 'multi_select'] as const),
          options: p.options === undefined ? undefined : strings(p.options),
        };
      });
      if (new Set(validated.map(p => p.name)).size !== validated.length) invalid();
      return { tool, args: { title: title(), icon: optionalText(args.icon, 50), properties: validated } };
    }
    case 'create_database_from_preset':
      return { tool, args: { presetType: choice(args.presetType, ['finance', 'shopping', 'study', 'habits'] as const) } };
    case 'add_to_database': {
      const input = Object.entries(object(args.values));
      if (!input.length || input.length > 25) invalid();
      const values = Object.fromEntries(input.map(([key, value]) => {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') invalid();
        const column = words(key, 200);
        if (Array.isArray(value)) return [column, strings(value)];
        if (typeof value === 'string') return [column, words(value, 1000)];
        if (value === null || typeof value === 'boolean') return [column, value];
        return [column, number(value, -1e12, 1e12)];
      }));
      return { tool, args: { ...target(), values } };
    }
    case 'log_expense':
      return { tool, args: {
        description: words(args.description),
        amount: number(args.amount, 0.01, 1e9),
        category: choice(args.category ?? 'Outros', ['Alimentação', 'Transporte', 'Lazer', 'Saúde', 'Educação', 'Moradia', 'Outros'] as const),
        date: args.date === undefined ? getCivilDate() : date(args.date),
      } };
    case 'complete_task':
      return { tool, args: { taskId: words(args.taskId) } };
    case 'update_routine_time': {
      const newTime = args.newTime === undefined ? undefined : time(args.newTime);
      const newDate = optionalDate(args.newDate);
      const taskId = optionalText(args.taskId);
      if ((!taskId && (!newTime || newDate)) || (taskId && !newTime && !newDate)) invalid();
      return { tool, args: { routineId: words(args.routineId), newTime, newDate, taskId } };
    }
  }
}

type Validated = ReturnType<typeof parseWriteTool>;
type ProposalResult = { id: string; changed?: number };
const presetLabels = { finance: 'Finanças', shopping: 'Lista de Compras', study: 'Estudos', habits: 'Hábitos' };

@Injectable()
export class AgentProposalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly goals: GoalsService,
    private readonly tasks: TasksService,
    private readonly routines: RoutinesService,
    private readonly scheduler: SchedulerService,
    private readonly databases: DatabasesService,
  ) {}

  async prepare(userId: string, tool: ToolName, args: unknown) {
    const action = parseWriteTool(tool, args);
    if (action.tool === 'add_to_database') {
      // Fixe a base mostrada na revisão para que uma renomeação não redirecione a escrita.
      const database = await this.findDatabase(this.prisma, userId, action.args);
      const columns = await this.rowValues(this.prisma, database.id, action.args.values);
      action.args.databaseId = database.id;
      action.args.values = columns.values;
      return {
        tool: action.tool,
        argsJson: JSON.stringify(action.args),
        summary: ['Adicionar registro', database.title, ...columns.labels].join(' · '),
      };
    }
    const summary = await this.summary(userId, action);
    return { tool: action.tool, argsJson: JSON.stringify(action.args), summary };
  }

  private async summary(userId: string, action: Validated): Promise<string> {
    switch (action.tool) {
      case 'create_goal':
        return ['Criar meta', action.args.title, action.args.deadline].filter(Boolean).join(' · ');
      case 'create_task':
        return ['Criar tarefa', action.args.title, action.args.date].filter(Boolean).join(' · ');
      case 'create_routine':
        return ['Criar rotina', action.args.title, action.args.frequency, action.args.time].join(' · ');
      case 'create_appointment':
        return ['Criar compromisso', action.args.title, action.args.date, action.args.startTime + '–' + action.args.endTime, 'pode reagendar rotinas em conflito'].join(' · ');
      case 'create_database':
        return ['Criar base', action.args.title, ...action.args.properties.map(p => p.name)].join(' · ');
      case 'create_database_from_preset':
        return ['Criar base a partir do modelo', presetLabels[action.args.presetType]].join(' · ');
      case 'add_to_database':
        throw new BadRequestException('O destino da proposta precisa ser validado.');
      case 'log_expense':
        return ['Registrar gasto', action.args.description, action.args.amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }), action.args.category, action.args.date, 'cria a base Finanças se necessário'].join(' · ');
      case 'complete_task': {
        const task = await this.prisma.task.findFirst({ where: { id: action.args.taskId, userId }, select: { title: true, status: true } });
        if (!task) throw new NotFoundException('Tarefa não encontrada.');
        if (task.status === 'CANCELLED') throw new ConflictException('Tarefa cancelada.');
        return ['Concluir tarefa', task.title].join(' · ');
      }
      case 'update_routine_time': {
        const routine = await this.routines.findOne(userId, action.args.routineId);
        if (action.args.taskId) {
          const task = await this.prisma.task.findFirst({
            where: { id: action.args.taskId, userId, routineId: routine.id }, select: { title: true, date: true, time: true },
          });
          if (!task) throw new NotFoundException('Ocorrência não encontrada.');
          return ['Reagendar ocorrência', task.title, task.date, 'para', action.args.newDate ?? task.date, action.args.newTime ?? task.time].filter(Boolean).join(' · ');
        }
        return ['Alterar horário da rotina', routine.title, routine.time, 'para', action.args.newTime].join(' · ');
      }
    }
  }

  private async findDatabase(
    tx: Prisma.TransactionClient, userId: string, target: { databaseId?: string; databaseTitle?: string },
  ) {
    const byId = target.databaseId && await tx.database.findFirst({
      where: { id: target.databaseId, userId },
      select: { id: true, title: true },
    });
    if (target.databaseId) {
      if (!byId) throw new NotFoundException('Base não encontrada.');
      return byId;
    }
    const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
    const all = await tx.database.findMany({ where: { userId }, select: { id: true, title: true } });
    const matches = all.filter(database => normalize(database.title) === normalize(target.databaseTitle ?? ''));
    if (!matches.length) throw new NotFoundException('Base não encontrada.');
    if (matches.length !== 1) throw new BadRequestException('Há mais de uma base com esse nome. Identifique a base pelo ID.');
    return matches[0];
  }

  private async rowValues(
    tx: Prisma.TransactionClient, databaseId: string, input: Record<string, unknown>, byIdOnly = false,
  ) {
    const columns = await tx.property.findMany({
      where: { databaseId }, select: { id: true, name: true, type: true, options: true },
    });
    const labels: string[] = [];
    const entries = Object.entries(input).map(([key, value]) => {
      const matches = columns.filter(column => column.id === key || (!byIdOnly && column.name === key));
      if (matches.length !== 1) {
        throw new BadRequestException('Uma coluna da proposta não está disponível ou é ambígua.');
      }
      const column = matches[0];
      const matchesType = value === null ||
        ((column.type === 'number' || column.type === 'currency') && typeof value === 'number') ||
        (column.type === 'checkbox' && typeof value === 'boolean') ||
        (column.type === 'date' && isCivilDate(value)) ||
        ((column.type === 'text' || column.type === 'select') && typeof value === 'string') ||
        (column.type === 'multi_select' && Array.isArray(value));
      if (!matchesType) throw new BadRequestException('O valor não corresponde ao tipo da coluna.');
      if (value !== null && column.options && ['select', 'multi_select'].includes(column.type)) {
        const settings = JSON.parse(column.options);
        const choices = Array.isArray(settings) ? settings : settings.options;
        if (Array.isArray(choices) && (Array.isArray(value) ? value : [value]).some(item =>
          !choices.some(choice => choice === item || choice?.label === item)
        )) throw new BadRequestException('Uma opção de seleção não está disponível.');
      }
      labels.push(column.name + ' = ' + JSON.stringify(value));
      return [column.id, value];
    });
    if (new Set(entries.map(([id]) => id)).size !== entries.length) invalid();
    return { values: Object.fromEntries(entries), labels };
  }

  async save(
    userId: string, threadId: string | null, drafts: Awaited<ReturnType<AgentProposalService['prepare']>>[],
  ) {
    if (!drafts.length) return [];
    return this.prisma.$transaction(async (tx) => {
      // Escreve primeiro para serializar com a exclusão da conversa e com outros envios.
      const thread = threadId
        ? await tx.chatThread.updateMany({ where: { id: threadId, userId }, data: { updatedAt: new Date() } }).then(result => result.count ? { id: threadId } : null)
        : (await tx.chatThread.findFirst({ where: { userId, title: QUICK_THREAD } })) ??
          await tx.chatThread.create({ data: { userId, title: QUICK_THREAD } });
      if (!thread) throw new NotFoundException('Conversa não encontrada.');
      const expiresAt = new Date(Date.now() + LIFETIME_MS);
      const results = [];
      for (const draft of drafts) {
        const record = await tx.agentProposal.create({
          data: { userId, threadId: thread.id, ...draft, expiresAt, executionKey: randomUUID() },
        });
        results.push(this.present(record));
      }
      return results;
    });
  }

  async list(userId: string, threadId: string) {
    const records = await this.prisma.agentProposal.findMany({
      where: { userId, threadId }, orderBy: { createdAt: 'asc' },
    });
    return records.map(record => this.present(record));
  }

  async decide(userId: string, id: string, decision: 'confirm' | 'reject') {
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const owned = { id, userId, thread: { userId } };
      // Um UPDATE no início adquire a trava de escrita do SQLite para toda a transação.
      await tx.agentProposal.updateMany({
        where: { ...owned, status: 'PENDING', expiresAt: { lte: now } },
        data: { status: 'EXPIRED', resolvedAt: now },
      });
      const record = await tx.agentProposal.findFirst({ where: owned });
      if (!record) throw new NotFoundException('Proposta não encontrada.');
      if (record.status === 'EXPIRED') return this.present(record);
      const status = decision === 'confirm' ? 'CONFIRMED' : 'REJECTED';
      if (record.status === status) return this.present(record);
      if (record.status !== 'PENDING') throw new ConflictException('A proposta já foi resolvida.');

      let result: ProposalResult | undefined;
      if (decision === 'confirm') {
        if (!isWriteTool(record.tool)) throw new BadRequestException('A ação não está mais disponível.');
        result = await this.execute(tx, userId, parseWriteTool(record.tool, JSON.parse(record.argsJson)));
      }
      const resolved = await tx.agentProposal.update({
        where: { executionKey: record.executionKey },
        data: { status, resolvedAt: now, resultJson: result ? JSON.stringify(result) : null },
      });
      return this.present(resolved);
    });
  }

  private async execute(tx: Prisma.TransactionClient, userId: string, action: Validated): Promise<ProposalResult> {
    switch (action.tool) {
      case 'create_goal':
        return { id: (await this.goals.create(userId, action.args, tx)).id };
      case 'create_task':
        return { id: (await this.tasks.create(userId, action.args, tx)).id };
      case 'create_routine': {
        const routine = await this.routines.create(userId, action.args, tx);
        const occurrences = await this.routines.generateTasks(userId, routine.id, 7, tx);
        return { id: routine.id, changed: occurrences.length };
      }
      case 'create_appointment': {
        const result = await this.scheduler.createAppointment(userId, action.args, tx);
        return { id: result.appointment.id, changed: result.moved.length };
      }
      case 'create_database': {
        const { properties, ...input } = action.args;
        const database = await this.databases.create(userId, input, tx);
        for (const field of properties) {
          await this.databases.addProperty(userId, database.id, {
            name: field.name, type: field.type,
            options: field.options ? JSON.stringify({ options: field.options }) : undefined,
          }, tx);
        }
        return { id: database.id };
      }
      case 'create_database_from_preset':
        return { id: (await this.databases.createFromPreset(userId, action.args.presetType, tx)).id };
      case 'add_to_database': {
        const database = await this.findDatabase(tx, userId, action.args);
        const { values } = await this.rowValues(tx, database.id, action.args.values, true);
        const row = await this.databases.addRow(userId, database.id, { values }, tx);
        return { id: row.id };
      }
      case 'log_expense': {
        const { description, amount, category, date } = action.args;
        const row = await this.databases.addRowToPreset(userId, 'finance', {
          'Descrição': description, 'Valor': amount, 'Categoria': category, 'Data': date, 'Tipo': 'Despesa',
        }, tx);
        return { id: row.id };
      }
      case 'complete_task': {
        const { count } = await tx.task.updateMany({
          where: { id: action.args.taskId, userId, status: { not: 'CANCELLED' } },
          data: { completed: true, status: 'COMPLETED' },
        });
        if (!count) throw new NotFoundException('Tarefa não encontrada.');
        return { id: action.args.taskId };
      }
      case 'update_routine_time': {
        const { taskId, routineId, newDate, newTime } = action.args;
        if (!taskId) {
          return { id: (await this.routines.update(userId, routineId, { time: newTime }, tx)).id };
        }
        const task = await tx.task.findFirst({
          where: { id: taskId, userId, routineId }, select: { id: true },
        });
        if (!task) throw new NotFoundException('Ocorrência não encontrada.');
        const updated = await this.routines.updateGeneratedTask(userId, task.id, {
          ...(newDate && { date: newDate }), ...(newTime && { time: newTime }),
        }, tx);
        if (!updated) throw new NotFoundException('Ocorrência não encontrada.');
        return { id: task.id };
      }
    }
  }

  private present(record: AgentProposal) {
    const expired = record.status === 'PENDING' && record.expiresAt.getTime() <= Date.now();
    return {
      id: record.id, threadId: record.threadId, summary: record.summary,
      status: expired ? 'EXPIRED' : record.status, expiresAt: record.expiresAt,
      result: record.resultJson ? JSON.parse(record.resultJson) as ProposalResult : null,
    };
  }
}
