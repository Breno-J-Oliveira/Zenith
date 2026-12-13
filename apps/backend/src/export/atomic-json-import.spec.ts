import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { PrismaService } from '../prisma.service';
import { ExportService } from './export.service';
import { ImportService } from './import.service';

const owner = 'atomic-import-owner';
const other = 'atomic-import-other';
const filename = 'backup.json';
const mime = 'application/json';
let directory: string;
let prisma: PrismaService;
let importer: ImportService;

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'zenith-atomic-json-'));
  prisma = new PrismaService({ datasourceUrl: 'file:' + join(directory, 'fixture.db').replace(/\\/g, '/') });
  importer = new ImportService(prisma);

  const migrations = join(process.cwd(), 'prisma/migrations');
  const entries = await readdir(migrations, { withFileTypes: true });
  for (const entry of entries.filter(item => item.isDirectory()).map(item => item.name).sort()) {
    const migration = await readFile(join(migrations, entry, 'migration.sql'), 'utf8');
    for (const statement of migration.split(';').map(sql => sql.trim()).filter(Boolean)) {
      await prisma.$executeRawUnsafe(statement);
    }
  }
  for (const id of [owner, other]) {
    await prisma.user.create({ data: { id, name: id, email: id + '@example.test' } });
  }
});

after(async () => {
  await prisma?.$disconnect();
  if (directory) {
    for (const file of await readdir(directory)) await unlink(join(directory, file));
    await rmdir(directory);
  }
});

function archive(data: Record<string, unknown>) {
  return Buffer.from(JSON.stringify({ version: '1.0.0', data }));
}

const appointment = { title: 'Planejar', date: '2026-12-14', startTime: '09:00', endTime: '09:30' };

async function ownerCounts() {
  const where = { userId: owner };
  return Promise.all([
    prisma.goal.count({ where }),
    prisma.milestone.count({ where: { goal: where } }),
    prisma.routine.count({ where }),
    prisma.task.count({ where }),
    prisma.appointment.count({ where }),
    prisma.page.count({ where }),
  ]);
}

test('leaves the account unchanged on invalid input and rolls back after a database conflict', async () => {
  const goal = await prisma.goal.create({ data: { id: 'atomic-existing-goal', userId: owner, title: 'Original' } });
  const conflicting = await prisma.appointment.create({
    data: { id: 'atomic-foreign-appointment', userId: other, ...appointment },
  });
  const beforeCounts = await ownerCounts();
  const data = {
    goals: [{ id: goal.id, title: 'Alterada', milestones: [{ id: 'atomic-new-milestone', title: 'Novo marco' }] }],
    routines: [{ id: 'atomic-new-routine', title: 'Rotina', time: '07:00' }],
    tasks: [{ id: 'atomic-new-task', title: 'Tarefa', routineId: 'atomic-new-routine' }],
    pages: [{ id: 'atomic-new-page', title: 'Página' }],
  };
  const malformed = archive({ ...data, tasks: [...data.tasks, { id: 'invalid', time: '99:00' }] });
  const preview = await importer.previewForAccount(owner, malformed, filename, mime);
  assert.equal(preview.errors.length, 1);
  assert.deepEqual(await importer.importFile(owner, malformed, filename, mime), {
    success: false, counts: {}, errors: preview.errors,
  });
  assert.deepEqual(await ownerCounts(), beforeCounts);

  const collision = archive({ ...data, appointments: [{ ...appointment, id: conflicting.id, title: 'Não sobrescrever' }] });
  assert.deepEqual((await importer.previewForAccount(owner, collision, filename, mime)).errors, []);
  const result = await importer.importFile(owner, collision, filename, mime);
  assert.equal(result.success, false);
  assert.deepEqual(result.counts, {});
  assert.match(result.errors[0], /Nenhum registro foi gravado/);
  assert.deepEqual(await ownerCounts(), beforeCounts);
  assert.deepEqual(await prisma.goal.findUniqueOrThrow({ where: { id: goal.id } }), goal);
  assert.deepEqual(await prisma.appointment.findUniqueOrThrow({ where: { id: conflicting.id } }), conflicting);
});

test('restores a full export with routine and milestone links and reimports without duplicates', async () => {
  const id = 'atomic-roundtrip';
  await prisma.user.create({ data: { id, email: 'roundtrip@example.test', name: 'Conta fictícia' } });
  const goal = await prisma.goal.create({ data: { userId: id, title: 'Meta' } });
  const milestone = await prisma.milestone.create({
    data: { goalId: goal.id, title: 'Marco', deadline: '2026-12-20', completed: true },
  });
  const routine = await prisma.routine.create({
    data: {
      userId: id, title: 'Rotina semanal', frequency: 'weekly', time: '08:15',
      duration: 25, adaptable: false, createdAt: new Date('2026-12-07T12:00:00.000Z'),
    },
  });
  const occurrence = await prisma.task.create({
    data: {
      userId: id, title: 'Ocorrência', goalId: goal.id, routineId: routine.id, milestoneId: milestone.id,
      time: '08:45', duration: 35, date: '2026-12-14', status: 'COMPLETED', completed: true,
    },
  });
  const event = await prisma.appointment.create({ data: { userId: id, ...appointment } });
  const page = await prisma.page.create({ data: {
    userId: id,
    title: 'Semana',
    blocks: { create: { type: 'text', order: 0, content: JSON.stringify({ text: 'Prioridades' }) } },
  } });
  const exporter = new ExportService(prisma);
  const input = Buffer.from(JSON.stringify(await exporter.exportAllAsJson(id)));

  await prisma.task.delete({ where: { id: occurrence.id } });
  await prisma.goal.delete({ where: { id: goal.id } });
  await prisma.routine.delete({ where: { id: routine.id } });
  await prisma.appointment.delete({ where: { id: event.id } });
  await prisma.page.delete({ where: { id: page.id } });

  const counts = { goals: 1, milestones: 1, tasks: 1, routines: 1, appointments: 1, pages: 1, blocks: 1 };
  const preview = await importer.previewForAccount(id, input, filename, mime);
  assert.deepEqual(preview.counts, counts);
  assert.deepEqual(preview.errors, []);
  assert.deepEqual(preview.ignored, []);
  assert.deepEqual(await importer.importFile(id, input, filename, mime), { success: true, counts, errors: [] });
  assert.deepEqual(await importer.importFile(id, input, filename, mime), {
    success: true, counts: { ...counts, pages: 0, blocks: 0 }, errors: [],
  });

  const { createdAt: _createdAt, ...expectedOccurrence } = occurrence;
  const { createdAt: _restoredAt, ...restoredOccurrence } = await prisma.task.findUniqueOrThrow({ where: { id: occurrence.id } });
  assert.deepEqual(restoredOccurrence, expectedOccurrence);
  assert.deepEqual(await prisma.routine.findUniqueOrThrow({ where: { id: routine.id } }), routine);
  assert.deepEqual(await prisma.milestone.findUniqueOrThrow({ where: { id: milestone.id } }), milestone);
  const restored = await exporter.exportAllAsJson(id);
  assert.deepEqual([
    restored.data.goals.length, restored.data.goals[0].milestones.length,
    restored.data.tasks.length, restored.data.routines.length, restored.data.appointments.length,
    restored.data.pages.length, restored.data.pages[0].blocks.length,
  ], [1, 1, 1, 1, 1, 1, 1]);
});

test('reports omitted links by count and rechecks the account at confirmation', async () => {
  const ownGoal = await prisma.goal.create({ data: { userId: owner, title: 'Meta própria' } });
  const ownMilestone = await prisma.milestone.create({ data: { goalId: ownGoal.id, title: 'Marco próprio' } });
  const ownRoutine = await prisma.routine.create({ data: { userId: owner, title: 'Rotina própria', time: '09:00' } });
  const foreignGoal = await prisma.goal.create({ data: { userId: other, title: 'Meta de outra conta' } });
  const foreignMilestone = await prisma.milestone.create({ data: { goalId: foreignGoal.id, title: 'Marco de outra conta' } });
  const foreignRoutine = await prisma.routine.create({ data: { userId: other, title: 'Rotina de outra conta', time: '09:00' } });
  const input = archive({ tasks: [
    { id: 'atomic-owned-links', title: 'Vínculos próprios', goalId: ownGoal.id, milestoneId: ownMilestone.id, routineId: ownRoutine.id },
    { id: 'atomic-foreign-links', title: 'Vínculos alheios', goalId: foreignGoal.id, milestoneId: foreignMilestone.id, routineId: foreignRoutine.id, time: '10:30', duration: 20 },
    { id: 'atomic-missing-links', title: 'Vínculos faltantes', routineId: 'missing-atomic-routine' },
  ] });
  const preview = await importer.previewForAccount(owner, input, filename, mime);
  assert.deepEqual(preview.errors, []);
  assert.deepEqual(new Set(preview.ignored), new Set(['goalLinks', 'routineLinks', 'milestoneLinks']));
  assert.deepEqual(preview.ignoredCounts, { goalLinks: 1, routineLinks: 2, milestoneLinks: 1 });
  assert.ok(!JSON.stringify(preview).includes(foreignRoutine.id));
  assert.equal(await prisma.task.count({ where: { id: 'atomic-owned-links' } }), 0);

  await prisma.routine.delete({ where: { id: ownRoutine.id } });
  assert.deepEqual(await importer.importFile(owner, input, filename, mime), {
    success: true, counts: { tasks: 3 }, errors: [],
  });
  const ownTask = await prisma.task.findUniqueOrThrow({ where: { id: 'atomic-owned-links' } });
  assert.deepEqual([ownTask.goalId, ownTask.milestoneId, ownTask.routineId], [ownGoal.id, ownMilestone.id, null]);
  const isolated = await prisma.task.findUniqueOrThrow({ where: { id: 'atomic-foreign-links' } });
  assert.deepEqual([isolated.goalId, isolated.milestoneId, isolated.routineId, isolated.time, isolated.duration],
    [null, null, null, '10:30', 20]);
});
