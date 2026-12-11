import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { PrismaService, MOCK_USER_ID } from '../prisma.service';
import { CsvSection, parseZenithCsv } from './zenith-csv';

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
    if (String(previous ?? '') === cell && (Object.hasOwn(stored, id) || type !== 'text')) continue;
    if (type === 'multi_select' || type === 'relation' || (previous != null && typeof previous !== 'string')) {
      throw new CsvIncompatibleCellError();
    }
    values[id] = cell;
  }
  return JSON.stringify(values);
}

@Injectable()
export class ImportService {
  private readonly logger = new Logger(ImportService.name);
  constructor(private readonly prisma: PrismaService) {}

  async importFile(
    userId: string = MOCK_USER_ID,
    buffer: Buffer,
    originalName: string,
    mimeType: string,
  ): Promise<{ success: boolean; counts: Record<string, number>; errors: string[] }> {
    const errors: string[] = [];
    const counts: Record<string, number> = {};
    if (originalName.endsWith('.json') || mimeType === 'application/json') {
      await this.importJson(userId, buffer, counts, errors);
    } else if (originalName.endsWith('.csv') || mimeType === 'text/csv') {
      await this.importCsv(userId, buffer, counts, errors);
    } else {
      throw new BadRequestException('Use .json ou .csv');
    }
    return { success: errors.length === 0, counts, errors };
  }

  private async importJson(userId: string, buffer: Buffer, counts: Record<string, number>, errors: string[]) {
    let payload: any;
    try { payload = JSON.parse(buffer.toString('utf8')); }
    catch (e: any) { errors.push(`JSON inválido: ${e.message}`); return; }
    if (!payload.data) { errors.push('JSON sem campo "data"'); return; }
    for (const g of payload.data.goals || []) {
      try {
        await this.prisma.goal.upsert({
          where: { id: g.id, userId },
          update: { title: g.title, description: g.description, category: g.category, priority: g.priority, status: g.status, deadline: g.deadline },
          create: { id: g.id, userId, title: g.title, description: g.description, category: g.category, priority: g.priority, status: g.status, deadline: g.deadline },
        });
        counts.goals = (counts.goals || 0) + 1;
      } catch (e: any) { errors.push(`goal ${g.id}: ${e.message}`); }
    }
    for (const t of payload.data.tasks || []) {
      try {
        if (t.goalId && !await this.prisma.goal.findUnique({
          where: { id: t.goalId, userId },
          select: { id: true },
        })) {
          errors.push('Uma tarefa referencia uma meta indisponível para esta conta.');
          continue;
        }
        await this.prisma.task.upsert({
          where: { id: t.id, userId },
          update: { title: t.title, description: t.description, date: t.date, completed: t.completed, status: t.status },
          create: { id: t.id, userId, title: t.title, description: t.description, date: t.date, completed: t.completed, status: t.status, goalId: t.goalId },
        });
        counts.tasks = (counts.tasks || 0) + 1;
      } catch (e: any) { errors.push(`task ${t.id}: ${e.message}`); }
    }
    for (const r of payload.data.routines || []) {
      try {
        await this.prisma.routine.upsert({
          where: { id: r.id, userId },
          update: { title: r.title, frequency: r.frequency, time: r.time, duration: r.duration, active: r.active },
          create: { id: r.id, userId, title: r.title, frequency: r.frequency, time: r.time, duration: r.duration, active: r.active },
        });
        counts.routines = (counts.routines || 0) + 1;
      } catch (e: any) { errors.push(`routine ${r.id}: ${e.message}`); }
    }
    for (const a of payload.data.appointments || []) {
      try {
        await this.prisma.appointment.upsert({
          where: { id: a.id, userId },
          update: { title: a.title, date: a.date, startTime: a.startTime, endTime: a.endTime },
          create: { id: a.id, userId, title: a.title, date: a.date, startTime: a.startTime, endTime: a.endTime },
        });
        counts.appointments = (counts.appointments || 0) + 1;
      } catch (e: any) { errors.push(`appointment ${a.id}: ${e.message}`); }
    }
    for (const p of payload.data.pages || []) {
      try {
        await this.prisma.page.upsert({
          where: { id: p.id, userId },
          update: { title: p.title, icon: p.icon },
          create: { id: p.id, userId, title: p.title, icon: p.icon },
        });
        counts.pages = (counts.pages || 0) + 1;
      } catch (e: any) { errors.push(`page ${p.id}: ${e.message}`); }
    }
    this.logger.log(`Import JSON: ${JSON.stringify(counts)}`);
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

    for (const [sourceId, rawOrder, ...cells] of rows) {
      const order = Number(rawOrder);
      if (!Number.isInteger(order) || order < -2147483648 || order > 2147483647) {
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
      const values = mergeCsvValues(properties, cells, current ? JSON.parse(current.values) : {});
      await tx.row.upsert({
        where: { id, databaseId: database.id },
        create: { id, databaseId: database.id, values, order },
        update: { values, order },
      });
    }
  }
}
