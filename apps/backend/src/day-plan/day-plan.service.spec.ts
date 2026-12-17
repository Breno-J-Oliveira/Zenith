import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { TasksService } from '../tasks/tasks.service';
import { DayPlanService } from './day-plan.service';
import { ExportService } from '../export/export.service';
import { ImportService } from '../export/import.service';

test('day plan persists, isolates accounts, rejects stale revisions and roundtrips JSON', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zenith-day-plan-'));
  const prisma = new PrismaService({ datasourceUrl: 'file:' + join(directory, 'fixture.sqlite').replace(/\\/g, '/') });
  try {
    const migrations = join(process.cwd(), 'prisma/migrations');
    for (const name of (await readdir(migrations, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name).sort()) {
      const sql = await readFile(join(migrations, name, 'migration.sql'), 'utf8');
      for (const statement of sql.split(';').map(value => value.trim()).filter(Boolean)) await prisma.$executeRawUnsafe(statement);
    }
    for (const id of ['planner-a', 'planner-b']) await prisma.user.create({ data: { id, name: 'Fictitious account', email: id + '@example.test' } });
    const service = new DayPlanService(prisma);
    const date = '2026-12-14';
    const task = await prisma.task.create({ data: { userId: 'planner-a', title: 'Priority', date } });
    const foreign = await prisma.task.create({ data: { userId: 'planner-b', title: 'Private', date } });
    assert.deepEqual(await service.read('planner-a', date), { date, capacityMinutes: 480, priorities: [], revision: 0 });
    const payload = { capacityMinutes: 120, priorities: [task.id], revision: 0 };
    const saved = await service.save('planner-a', date, payload);
    assert.equal(saved.revision, 1);
    assert.deepEqual(await service.read('planner-a', date), saved);
    assert.equal((await service.read('planner-b', date)).revision, 0);
    await assert.rejects(service.save('planner-a', date, payload), ConflictException);
    await assert.rejects(service.save('planner-a', date, { ...payload, priorities: [foreign.id], revision: 1 }), BadRequestException);
    for (const change of [{ capacityMinutes: -1 }, { capacityMinutes: 1441 }, { capacityMinutes: 1.5 }, { priorities: [task.id, task.id] }, { priorities: ['a', 'b', 'c', 'd'] }, { revision: -1 }, { unknown: true }]) {
      await assert.rejects(service.save('planner-a', date, { ...payload, ...change }), BadRequestException);
    }
    await assert.rejects(service.read('planner-a', '2026-02-30'), BadRequestException);
    await new TasksService(null, prisma).updatePersonal('planner-a', task.id, { completed: true });
    const exportData = await new ExportService(prisma).exportAllAsJson('planner-a');
    assert.equal(exportData.data.taskActivities!.length, 1);
    await prisma.dayPlan.deleteMany({ where: { userId: 'planner-a' } });
    const importer = new ImportService(prisma);
    const buffer = Buffer.from(JSON.stringify(exportData));
    assert.ok(importer.previewFile(buffer, 'plan.json', 'application/json').ignored.includes('taskActivities'));
    const imported = await importer.importFile('planner-a', buffer, 'plan.json', 'application/json');
    assert.equal(imported.success, true, JSON.stringify(imported.errors));
    assert.equal(imported.counts.dayPlans, 1);
    assert.equal(await prisma.taskActivity.count({ where: { userId: 'planner-a' } }), 1);
    assert.deepEqual((await service.read('planner-a', date)).priorities, [task.id]);
    assert.equal((await service.read('planner-a', date)).capacityMinutes, 120);
    await prisma.task.update({ where: { id: task.id }, data: { date: '2026-12-15' } });
    assert.deepEqual((await service.read('planner-a', date)).priorities, []);
    const fresh = await new ExportService(prisma).exportAllAsJson('planner-a');
    assert.deepEqual(fresh.data.dayPlans![0].priorities, []);
    const restoredAfterMove = await importer.importFile('planner-a', Buffer.from(JSON.stringify(fresh)), 'plan.json', 'application/json');
    assert.equal(restoredAfterMove.success, true);
    const broken = { ...exportData, data: { dayPlans: exportData.data.dayPlans } };
    const rejected = await importer.importFile('planner-a', Buffer.from(JSON.stringify(broken)), 'plan.json', 'application/json');
    assert.equal(rejected.success, false);
    await prisma.user.delete({ where: { id: 'planner-a' } });
    assert.equal(await prisma.dayPlan.count(), 0);
  } finally {
    await prisma.$disconnect();
    await rm(directory, { recursive: true, force: true });
  }
});
