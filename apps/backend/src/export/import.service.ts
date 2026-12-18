import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { CsvSection, parseZenithCsv } from './zenith-csv';
import { JsonImportPlan, planJsonImport } from './zenith-json-import';
import { restorePortablePages } from './zenith-page-transfer';

type ImportFormat = 'json' | 'csv';

export interface ImportPreview {
  format: ImportFormat;
  counts: Record<string, number>;
  ignored: string[];
  ignoredCounts?: Record<string, number>;
  errors: string[];
}

function detectImportFormat(originalName: string, mimeType: string): ImportFormat {
  const filename = originalName.toLowerCase();
  if (filename.endsWith('.json') || mimeType === 'application/json') return 'json';
  if (filename.endsWith('.csv') || mimeType === 'text/csv') return 'csv';
  throw new BadRequestException('Use .json ou .csv');
}

function csvRowOrder(value: string): number | undefined {
  const order = Number(value);
  if (Number.isInteger(order) && order >= -2147483648 && order <= 2147483647) return order;
}

class CsvIncompatibleCellError extends Error {}

function mergeCsvValues(
  properties: { id: string; type: string }[],
  cells: string[],
  stored: Record<string, unknown>,
) {
  const values = { ...stored };
  for (const [index, { id, type }] of properties.entries()) {
    const cell = cells[index];
    const previous = stored[id];
    if (String(previous ?? '') === cell && (previous !== undefined || type !== 'text')) continue;
    if (type === 'multi_select' || type === 'relation' || (previous != null && typeof previous !== 'string')) {
      throw new CsvIncompatibleCellError();
    }
    values[id] = cell;
  }
  return JSON.stringify(values);
}

type TaskImport = NonNullable<JsonImportPlan['data']['tasks']>[number];
type LinkKey = 'goalLinks' | 'routineLinks' | 'milestoneLinks';
type TaskLinks = Pick<TaskImport, 'goalId' | 'routineId' | 'milestoneId'>;
type ImportContext = Pick<Prisma.TransactionClient, 'goal' | 'milestone' | 'routine' | 'task'>;

class JsonImportFailure extends Error {}

// SQLite tem limite de parâmetros por consulta. Consulte apenas as referências
// necessárias em lotes, sem depender do tamanho total do arquivo.
async function readByIds<Row>(
  values: Iterable<string | null | undefined>,
  read: (ids: string[]) => Promise<Row[]>,
): Promise<Row[]> {
  const ids = [...new Set(Array.from(values).filter((value): value is string => Boolean(value)))];
  const rows: Row[] = [];
  for (let offset = 0; offset < ids.length; offset += 400) {
    rows.push(...await read(ids.slice(offset, offset + 400)));
  }
  return rows;
}

async function resolveTaskLinks(db: ImportContext, userId: string, data: JsonImportPlan['data']) {
  const tasks = data.tasks ?? [];
  const goals = new Set((data.goals ?? []).map(goal => goal.id));
  const routines = new Set((data.routines ?? []).map(routine => routine.id));
  const milestoneGoals = new Map<string, string>();
  for (const goal of data.goals ?? []) {
    for (const milestone of goal.milestones ?? []) milestoneGoals.set(milestone.id, goal.id);
  }

  const [ownedGoals, ownedRoutines, ownedMilestones] = await Promise.all([
    readByIds(tasks.map(task => goals.has(task.goalId) ? undefined : task.goalId), ids =>
      db.goal.findMany({ where: { userId, id: { in: ids } }, select: { id: true } })),
    readByIds(tasks.map(task => routines.has(task.routineId) ? undefined : task.routineId), ids =>
      db.routine.findMany({ where: { userId, id: { in: ids } }, select: { id: true } })),
    readByIds(tasks.map(task => milestoneGoals.has(task.milestoneId) ? undefined : task.milestoneId), ids =>
      db.milestone.findMany({ where: { goal: { userId }, id: { in: ids } }, select: { id: true, goalId: true } })),
  ]);
  for (const goal of ownedGoals) goals.add(goal.id);
  for (const routine of ownedRoutines) routines.add(routine.id);
  for (const milestone of ownedMilestones) milestoneGoals.set(milestone.id, milestone.goalId);

  const ignoredCounts: Partial<Record<LinkKey, number>> = {};
  function omit(field: LinkKey) {
    ignoredCounts[field] = (ignoredCounts[field] ?? 0) + 1;
    return undefined;
  }

  const links = new Map<string, TaskLinks>();
  for (const task of tasks) {
    let goalId = task.goalId && !goals.has(task.goalId) ? omit('goalLinks') : task.goalId;
    const routineId = task.routineId && !routines.has(task.routineId) ? omit('routineLinks') : task.routineId;
    let milestoneId = task.milestoneId;
    if (milestoneId) {
      const milestoneGoal = milestoneGoals.get(milestoneId);
      if (!milestoneGoal || (task.goalId !== undefined && goalId !== milestoneGoal)) {
        milestoneId = omit('milestoneLinks');
      } else if (task.goalId === undefined) {
        goalId = milestoneGoal;
      }
    }
    links.set(task.id, { goalId, routineId, milestoneId });
  }
  return { links, ignoredCounts };
}

@Injectable()
export class ImportService {
  private readonly logger = new Logger(ImportService.name);
  constructor(private readonly prisma: PrismaService) {}

  previewFile(buffer: Buffer, originalName: string, mimeType: string): ImportPreview {
    const format = detectImportFormat(originalName, mimeType);
    if (format === 'json') {
      const { counts, ignored, errors } = planJsonImport(buffer);
      return { format, counts, ignored, errors };
    }

    try {
      const sections = parseZenithCsv(buffer.toString('utf8'));
      const errors = sections.some(section => section.rows.some(([, order]) => csvRowOrder(order) === undefined))
        ? ['Uma seção contém ordem de linha inválida.']
        : [];
      return {
        format,
        counts: { databases: sections.length, rows: sections.reduce((sum, section) => sum + section.rows.length, 0) },
        ignored: [],
        errors,
      };
    } catch (error) {
      return { format, counts: {}, ignored: [], errors: [error instanceof Error ? error.message : 'Formato CSV inválido.'] };
    }
  }

  async previewForAccount(userId: string, buffer: Buffer, originalName: string, mimeType: string): Promise<ImportPreview> {
    if (detectImportFormat(originalName, mimeType) === 'csv') return this.previewFile(buffer, originalName, mimeType);
    const plan = planJsonImport(buffer);
    const { counts, ignored, errors } = plan;
    if (errors.length) return { format: 'json', counts, ignored, errors };
    const { ignoredCounts } = await resolveTaskLinks(this.prisma, userId, plan.data);
    const omittedLinks = Object.keys(ignoredCounts);
    return {
      format: 'json',
      counts,
      ignored: [...ignored, ...omittedLinks],
      errors,
      ...(omittedLinks.length && { ignoredCounts }),
    };
  }

  async importFile(
    userId: string,
    buffer: Buffer,
    originalName: string,
    mimeType: string,
  ): Promise<{ success: boolean; counts: Record<string, number>; errors: string[] }> {
    if (detectImportFormat(originalName, mimeType) === 'json') {
      const plan = planJsonImport(buffer);
      if (plan.errors.length) return { success: false, counts: {}, errors: plan.errors };
      try {
        const counts = await this.importJson(userId, plan);
        this.logger.log('Import JSON: ' + JSON.stringify(counts));
        return { success: true, counts, errors: [] };
      } catch (error) {
        const message = error instanceof JsonImportFailure
          ? error.message : 'Não foi possível importar o JSON. Nenhum registro foi gravado.';
        return { success: false, counts: {}, errors: [message] };
      }
    }

    const errors: string[] = [];
    const counts: Record<string, number> = {};
    await this.importCsv(userId, buffer, counts, errors);
    return { success: errors.length === 0, counts, errors };
  }

  private async importJson(userId: string, plan: JsonImportPlan): Promise<Record<string, number>> {
    return this.prisma.$transaction(async tx => {
      const { data, portablePages } = plan;
      const { links } = await resolveTaskLinks(tx, userId, data);
      const counts: Record<string, number> = {};
      function increment(field: string) {
        counts[field] = (counts[field] ?? 0) + 1;
      }

      for (const goal of data.goals ?? []) {
        const { id, title, description, category, priority, status, deadline } = goal;
        const fields = { title, description, category, priority, status, deadline };
        await tx.goal.upsert({
          where: { id, userId },
          update: fields,
          create: { id, userId, ...fields },
        });
        increment('goals');
        for (const milestone of goal.milestones ?? []) {
          const { id: milestoneId, title, deadline, completed, createdAt } = milestone;
          // Um marco já existente só pode ser alterado no mesmo destino autenticado.
          await tx.milestone.upsert({
            where: { id: milestoneId, goalId: id, goal: { userId } },
            update: { title, deadline, completed },
            create: { id: milestoneId, goalId: id, title, deadline, completed, createdAt },
          });
          increment('milestones');
        }
      }

      for (const routine of data.routines ?? []) {
        const { id, title, frequency, time, duration, active, adaptable, createdAt } = routine;
        if (routine.resumeOn && active !== false) throw new JsonImportFailure('A retomada exige uma rotina pausada.');
        const fields = { title, frequency, time, duration, active, adaptable, resumeOn: active ? null : routine.resumeOn };
        await tx.routine.upsert({
          where: { id, userId },
          update: fields,
          create: { id, userId, ...fields, createdAt },
        });
        increment('routines');
      }

      const storedTasks = await readByIds((data.tasks ?? []).map(task => task.id), ids =>
        tx.task.findMany({
          where: { id: { in: ids }, userId },
          select: { id: true, goalId: true, status: true, bucket: true, date: true, routineId: true, milestoneId: true },
        }));
      const tasksById = new Map(storedTasks.map(task => [task.id, task]));
      for (const task of data.tasks ?? []) {
        const { id, title, description, date, time, duration } = task;
        const stored = tasksById.get(id);
        const { goalId, routineId, milestoneId } = links.get(id)!;
        const changedGoal = stored && goalId !== undefined && stored.goalId !== goalId;
        const status = task.status ?? (task.completed === undefined ? undefined
          : stored?.status === 'CANCELLED' ? 'CANCELLED' : task.completed ? 'COMPLETED' : 'ACTIVE');
        const fields = {
          title, description, date, time, duration, goalId, routineId, deadline: task.deadline, bucket: task.bucket,
          milestoneId: milestoneId === undefined && changedGoal ? null : milestoneId,
          status, completed: status === undefined ? undefined : status === 'COMPLETED',
        };
        const bucket = task.bucket ?? stored?.bucket ?? 'inbox';
        if (bucket !== 'inbox' && ((date === undefined ? stored?.date : date) ||
            (goalId === undefined ? stored?.goalId : goalId) || (routineId === undefined ? stored?.routineId : routineId) ||
            (milestoneId === undefined ? stored?.milestoneId : milestoneId) || (status ?? stored?.status ?? 'ACTIVE') !== 'ACTIVE')) {
          throw new JsonImportFailure('Somente tarefas pessoais pendentes e sem data podem ficar em Algum dia ou no arquivo.');
        }
        await tx.task.upsert({ where: { id, userId }, update: fields, create: { id, userId, ...fields } });
        increment('tasks');
      }

      for (const list of data.checklists ?? []) {
        const taskId = list.id;
        const task = await tx.task.findFirst({ where: { id: taskId, userId, goalId: null, routineId: null, milestoneId: null } });
        if (!task) throw new JsonImportFailure('A lista exige uma tarefa pessoal desta conta.');
        const items = JSON.stringify(list.items);
        await tx.taskChecklist.upsert({ where: { taskId }, create: { taskId, items }, update: { items, revision: { increment: 1 } } });
        increment('checklists');
      }
      for (const { date, note } of data.dailyReviews ?? []) {
        await tx.dailyReview.upsert({ where: { userId_date: { userId, date } },
          create: { userId, date, note }, update: { note, revision: { increment: 1 } } });
        increment('dailyReviews');
      }

      for (const plan of data.dayPlans ?? []) {
        const priorities = plan.priorities!;
        const tasks = await tx.task.findMany({ where: { userId, id: { in: priorities }, date: plan.date, status: { not: 'CANCELLED' } }, select: { id: true } });
        if (tasks.length !== priorities.length) throw new JsonImportFailure('O plano contém prioridades ausentes ou fora da data. Nenhum registro foi gravado.');
        const fields = { capacityMinutes: plan.capacityMinutes!, priorities: JSON.stringify(priorities) };
        await tx.dayPlan.upsert({
          where: { userId_date: { userId, date: plan.date } },
          create: { ...fields, userId, date: plan.date },
          update: { ...fields, revision: { increment: 1 } },
        });
        increment('dayPlans');
      }

      for (const appointment of data.appointments ?? []) {
        const { id, title, date, startTime, endTime } = appointment;
        const fields = { title, date, startTime, endTime };
        await tx.appointment.upsert({
          where: { id, userId },
          update: fields,
          create: { id, userId, ...fields },
        });
        increment('appointments');
      }

      if (portablePages) {
        try {
          Object.assign(counts, await restorePortablePages(tx, userId, portablePages));
        } catch {
          throw new JsonImportFailure('Não foi possível restaurar as páginas do arquivo. Nenhuma página desse conjunto foi gravada. A importação foi revertida.');
        }
      } else {
        for (const page of data.pages ?? []) {
          const { id, title, icon } = page;
          await tx.page.upsert({ where: { id, userId }, update: { title, icon }, create: { id, userId, title, icon } });
          increment('pages');
        }
      }
      return counts;
    }, { timeout: 30_000, maxWait: 5_000 });
  }

  private async importCsv(userId: string, buffer: Buffer, counts: Record<string, number>, errors: string[]) {
    let sections: CsvSection[];
    try {
      sections = parseZenithCsv(buffer.toString('utf8'));
    } catch (error) {
      errors.push(error instanceof Error ? error.message : 'Formato CSV inválido.');
      return;
    }

    for (const section of sections) {
      try {
        await this.prisma.$transaction((tx) => this.importCsvSection(tx, userId, section));
        counts.databases = (counts.databases ?? 0) + 1;
        counts.rows = (counts.rows ?? 0) + section.rows.length;
      } catch (error) {
        errors.push(error instanceof CsvIncompatibleCellError
          ? 'Uma base tem alterações em células tipadas que o formato CSV não pode aplicar com segurança.'
          : 'Não foi possível importar uma das bases do arquivo.');
      }
    }
  }

  private async importCsvSection(tx: Prisma.TransactionClient, userId: string, section: CsvSection) {
    const { title, header, rows } = section;
    const matching = await tx.database.findMany({
      where: { userId, title },
      select: { id: true },
      take: 2,
    });
    if (matching.length > 1) throw new Error('Título duplicado.');
    const database = matching[0] ?? await tx.database.create({ data: { userId, title } });
    const stored = await tx.property.findMany({ where: { databaseId: database.id }, orderBy: [{ order: 'asc' }, { id: 'asc' }] });
    const unusedByName = new Map<string, { id: string; type: string }[]>();
    for (const property of stored) {
      const ids = unusedByName.get(property.name) ?? [];
      ids.push(property);
      unusedByName.set(property.name, ids);
    }
    const properties: { id: string; type: string }[] = [];
    let nextOrder = stored.reduce((max, property) => Math.max(max, property.order + 1), 0);
    for (const name of header.slice(2)) {
      const existing = unusedByName.get(name)?.shift();
      if (existing) {
        properties.push(existing);
      } else {
        const created = await tx.property.create({
          data: { databaseId: database.id, name, type: 'text', order: nextOrder++ },
        });
        properties.push(created);
      }
    }

    const destinations = new Set<string>();
    for (const [sourceId, rawOrder, ...cells] of rows) {
      const order = csvRowOrder(rawOrder);
      if (order === undefined) {
        throw new Error('Ordem inválida.');
      }

      if (!sourceId) {
        await tx.row.create({
          data: { databaseId: database.id, values: mergeCsvValues(properties, cells, {}), order },
        });
        continue;
      }

      const destinationId = createHash('sha256').update(JSON.stringify([database.id, sourceId])).digest('hex');
      const candidates = await tx.row.findMany({
        where: { id: { in: [sourceId, destinationId] }, databaseId: database.id },
        select: { id: true, values: true },
      });
      const current = candidates.find(row => row.id === sourceId) ?? candidates[0];
      const id = current?.id ?? destinationId;
      if (destinations.has(id)) throw new Error('Duas linhas apontam para o mesmo destino.');
      destinations.add(id);
      const values = mergeCsvValues(properties, cells, current ? JSON.parse(current.values) : {});
      await tx.row.upsert({
        where: { id, databaseId: database.id },
        create: { id, databaseId: database.id, values, order },
        update: { values, order },
      });
    }
  }
}
