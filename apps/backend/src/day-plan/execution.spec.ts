import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { ExecutionController } from './execution.controller';
import { NotFoundException } from '@nestjs/common';
import { ExportService } from '../export/export.service';
import { ImportService } from '../export/import.service';

test('checklists and daily reviews reject stale or foreign writes and survive JSON transfer', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zenith-day-plan-'));
  const prisma = new PrismaService({ datasourceUrl: 'file:' + join(directory, 'fixture.sqlite').replace(/\\/g, '/') });
  try {
    const migrations = join(process.cwd(), 'prisma/migrations');
    for (const name of (await readdir(migrations, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name).sort()) {
      const sql = await readFile(join(migrations, name, 'migration.sql'), 'utf8');
      for (const statement of sql.split(';').map(value => value.trim()).filter(Boolean)) await prisma.$executeRawUnsafe(statement);
    }
    for (const id of ['planner-a', 'planner-b']) await prisma.user.create({ data: { id, name: 'Fictitious account', email: id + '@example.test' } });
    const execution = new ExecutionController(prisma);
    const user = { id: 'planner-a', name: 'A', email: 'a@example.test', theme: 'red' };
    const other = { ...user, id: 'planner-b' };
    const date = '2026-12-18';
    const task = await prisma.task.create({ data: { userId: user.id, title: 'Teste' } });
    const items = [{ title: 'Primeira', done: false }, { title: 'Segunda', done: true }];
    const start = { revision: 0, items };
    await assert.rejects(execution.saveChecklist(other, task.id, start), NotFoundException);
    await assert.rejects(execution.saveChecklist(user, task.id, { ...start, items: [{ title: ' ', done: false }] }), BadRequestException);
    await execution.saveChecklist(user, task.id, start);
    await assert.rejects(execution.saveChecklist(user, task.id, start), ConflictException);
    await execution.saveReview(user, date, { note: 'Anotação', revision: 0 });
    await assert.rejects(execution.saveReview(user, date, { note: 'Antiga', revision: 0 }), ConflictException);
    assert.equal((await execution.review(other, date)).note, '');
    const snapshot = await new ExportService(prisma).exportAllAsJson(user.id);
    await execution.saveChecklist(user, task.id, { items: [], revision: 1 });
    await execution.saveReview(user, date, { note: '', revision: 1 });
    const result = await new ImportService(prisma).importFile(user.id, Buffer.from(JSON.stringify(snapshot)), 'data.json', 'application/json');
    assert.deepEqual(result.errors, []);
    assert.deepEqual((await execution.checklist(user, task.id)).items, items);
    assert.equal((await execution.review(user, date)).note, 'Anotação');
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).completed, false);
    await prisma.user.delete({ where: { id: user.id } });
    assert.equal(await prisma.dailyReview.count(), 0);
    assert.equal(await prisma.taskChecklist.count(), 0);
  } finally {
    await prisma.$disconnect();
    await rm(directory, { recursive: true, force: true });
  }
});
