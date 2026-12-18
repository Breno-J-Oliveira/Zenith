import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getCivilDate, addCivilDays } from '../../../../packages/shared/src/civil-date';
import { PrismaService } from '../prisma.service';
import { AIService } from './ai.service';

test('briefing counts personal work and deadlines once, scoped to pending items of the signed-in account', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zenith-briefing-'));
  const prisma = new PrismaService({ datasourceUrl: 'file:' + join(dir, 'briefing.sqlite').replace(/\\/g, '/') });
  const today = getCivilDate();
  const yesterday = addCivilDays(today, -1);
  const tomorrow = addCivilDays(today, 1);
  const empty = { findAll: async () => [] };
  const service = new AIService(empty as never, empty as never, empty as never, prisma, null);
  Object.assign(service, { geminiProvider: null });
  const read = async () => (await service.getBriefing('owner')).text;
  try {
    await prisma.$executeRawUnsafe('CREATE TABLE Task (id TEXT PRIMARY KEY, userId TEXT, title TEXT, date TEXT, deadline TEXT, status TEXT, completed BOOLEAN, bucket TEXT, goalId TEXT, routineId TEXT, time TEXT, createdAt DATETIME)');
    const base = { title: 'Estudar SQL', userId: 'owner', date: today, status: 'ACTIVE', completed: false, bucket: 'inbox' };
    await prisma.task.createMany({ data: [
      { ...base, userId: 'other' }, { ...base, status: 'CANCELLED' }, { ...base, completed: true },
      { ...base, date: null, bucket: 'archived', deadline: yesterday },
      { ...base, date: null, bucket: 'someday', deadline: today },
      { ...base, date: tomorrow, deadline: tomorrow },
    ] });
    assert.match(await read(), /0 itens hoje/);
    await prisma.task.createMany({ data: [{ ...base, id: 'today' }] });
    assert.match(await read(), /1 item hoje/);
    await prisma.task.updateMany({ where: { id: 'today' }, data: { deadline: today } });
    await prisma.task.createMany({ data: [{ ...base, date: null, deadline: yesterday }] });
    assert.match(await read(), /2 itens hoje.*Um prazo vence hoje.*Um prazo está vencido/);
  } finally {
    await prisma.$disconnect();
    await rm(dir, { recursive: true, force: true });
  }
});
