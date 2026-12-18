import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, readFile, readdir, rmdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { TasksService } from './tasks.service';

let directory: string;
let prisma: PrismaService;
let second: PrismaService;
let service: TasksService;
let otherClient: TasksService;
const owner = 'history-owner';
const outsider = 'history-outsider';

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'zenith-task-history-'));
  const datasourceUrl = 'file:' + join(directory, 'history.sqlite').replace(/\\/g, '/');
  prisma = new PrismaService({ datasourceUrl });
  second = new PrismaService({ datasourceUrl });
  service = new TasksService(null, prisma);
  otherClient = new TasksService(null, second);
  for (const name of ['20260709181125_init', '20261213000100_add_task_owner_fk', '20261217170000_daily_organization']) {
    const sql = await readFile(join(process.cwd(), 'prisma/migrations', name, 'migration.sql'), 'utf8');
    await prisma.$transaction(async tx => {
      for (const statement of sql.split(';').map(part => part.trim()).filter(Boolean)) {
        if (/^(BEGIN IMMEDIATE|COMMIT)$/.test(statement)) continue;
        await tx.$executeRawUnsafe(statement);
      }
    });
  }
  await prisma.user.createMany({ data: [
    { id: owner, email: 'history-owner@example.test', name: 'Ficticio' },
    { id: outsider, email: 'history-outsider@example.test', name: 'Ficticio' },
  ] });
  await prisma.task.create({ data: { id: 'legacy', userId: owner, title: 'Existente', date: '2026-12-14', completed: true, status: 'COMPLETED' } });
  const sql = await readFile(join(process.cwd(), 'prisma/migrations/20261214150000_task_activity/migration.sql'), 'utf8');
  for (const statement of sql.split(';').map(part => part.trim()).filter(Boolean)) await prisma.$executeRawUnsafe(statement);
});

after(async () => {
  await prisma?.$disconnect();
  await second?.$disconnect();
  if (directory) {
    for (const file of await readdir(directory)) await unlink(join(directory, file));
    await rmdir(directory);
  }
});

const create = (id: string, userId = owner) => prisma.task.create({ data: { id, userId, title: 'Conteudo privado nao deve ir ao historico' } });

test('migration preserves existing tasks without inventing past events', async () => {
  assert.deepEqual(await service.personalHistory(owner, 'legacy'), []);
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: 'legacy' } })).date, '2026-12-14');
});

test('records personal date/completion transitions and ignores absolute-state retries', async () => {
  const task = await create('transitions');
  await service.updatePersonal(owner, task.id, { date: '2026-12-14' });
  await service.updatePersonal(owner, task.id, { date: '2026-12-14' });
  await service.updatePersonal(owner, task.id, { date: '2026-12-15' });
  await service.updatePersonal(owner, task.id, { date: null });
  await service.updatePersonal(owner, task.id, { completed: true });
  await service.updatePersonal(owner, task.id, { completed: true });
  await service.updatePersonal(owner, task.id, { completed: false });
  await service.updatePersonal(owner, task.id, { completed: false });
  const entries = await prisma.taskActivity.findMany({ where: { taskId: task.id } });
  assert.equal(entries.length, 5);
  assert.deepEqual(entries.map(({ kind, fromDate, toDate }) => ({ kind, fromDate, toDate })), [
    { kind: 'rescheduled', fromDate: null, toDate: '2026-12-14' },
    { kind: 'rescheduled', fromDate: '2026-12-14', toDate: '2026-12-15' },
    { kind: 'rescheduled', fromDate: '2026-12-15', toDate: null },
    { kind: 'completed', fromDate: null, toDate: null },
    { kind: 'reopened', fromDate: null, toDate: null },
  ]);
  assert.ok((await service.personalHistory(owner, task.id)).every(entry => !('title' in entry) && !('description' in entry) && !('userId' in entry)));
});

test('two independent clients retrying a change produce one event', async () => {
  const task = await create('concurrent');
  await Promise.all([
    service.updatePersonal(owner, task.id, { date: '2026-12-14' }),
    otherClient.updatePersonal(owner, task.id, { date: '2026-12-14' }),
  ]);
  assert.equal(await prisma.taskActivity.count({ where: { taskId: task.id } }), 1);
});

test('history and writes refuse foreign, missing and non-personal tasks', async () => {
  const foreign = await create('foreign', outsider);
  const routine = await prisma.task.create({ data: { id: 'routine', userId: owner, title: 'Rotina', routineId: 'series' } });
  for (const id of [foreign.id, routine.id, 'missing']) {
    await assert.rejects(service.personalHistory(owner, id), NotFoundException);
    await assert.rejects(service.updatePersonal(owner, id, { completed: true }), NotFoundException);
  }
  assert.equal(await prisma.taskActivity.count({ where: { taskId: { in: [foreign.id, routine.id] } } }), 0);
});

test('event insertion failure rolls back the task update', async () => {
  const task = await create('rollback');
  await prisma.$executeRawUnsafe("CREATE TRIGGER history_fixture_failure BEFORE INSERT ON TaskActivity WHEN NEW.taskId = 'rollback' BEGIN SELECT RAISE(ABORT, 'fictional fixture failure'); END");
  try {
    await assert.rejects(service.updatePersonal(owner, task.id, { date: '2026-12-14' }));
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).date, null);
    assert.equal(await prisma.taskActivity.count({ where: { taskId: task.id } }), 0);
  } finally {
    await prisma.$executeRawUnsafe('DROP TRIGGER history_fixture_failure');
  }
});

test('returns at most the last fifty events in descending order', async () => {
  const task = await create('limited');
  await prisma.taskActivity.createMany({ data: Array.from({ length: 65 }, (_, index) => ({
    id: 'activity-' + String(index).padStart(2, '0'), taskId: task.id, userId: owner, kind: 'rescheduled',
    fromDate: null, toDate: '2026-12-14', createdAt: new Date(Date.UTC(2026, 11, 14, 0, 0, index)),
  })) });
  const history = await service.personalHistory(owner, task.id);
  assert.equal(history.length, 50);
  assert.equal(history[0].id, 'activity-64');
  assert.equal(history[49].id, 'activity-15');
});

test('a confirmed capture date is atomic and a replay cannot reschedule it', async () => {
  const data = { requestId: '48a3fc12-8dd8-46ea-815c-fdfcc0aa504a', title: 'Revisar' };
  for (const invalid of [{ plannedDate: '2027-02-29' }, { plannedDate: null }, { date: '2027-01-01' }]) {
    await assert.rejects(service.capture(owner, { ...data, ...invalid }), /válid/);
  }
  await assert.rejects(service.capture(owner, { ...data, description: 'x'.repeat(2001) }), /2000/);
  const planned = await service.capture(owner, { ...data, plannedDate: '2028-02-29', description: 'Nota de captura' });
  assert.equal(planned.description, 'Nota de captura');
  assert.equal(planned.date, '2028-02-29');
  assert.deepEqual(await service.capture(owner, { ...data, plannedDate: '2028-03-01' }), planned);
});

test('estimates are bounded, removable, idempotent and isolated', async () => {
  const { id } = await create('estimate');
  for (const duration of [0, 1441, 1.5, '15']) {
    await assert.rejects(service.updatePersonal(owner, id, { duration }), /1440/);
  }
  await assert.rejects(service.updatePersonal(outsider, id, { duration: 15 }), NotFoundException);
  assert.equal((await service.updatePersonal(owner, id, { duration: 15 })).duration, 15);
  await service.updatePersonal(owner, id, { duration: 15 });
  assert.equal((await service.updatePersonal(owner, id, { duration: null })).duration, undefined);
  assert.deepEqual((await service.personalHistory(owner, id)).map(e => e.kind), ['estimated', 'estimated']);
});

test('generic edit and toggle record personal changes without copying contents', async () => {
  const { id } = await create('generic');
  const edit = { title: 'fictional-private-title', date: '2026-12-17', completed: true };
  await service.update(owner, id, edit);
  await service.update(owner, id, edit);
  await service.toggle(owner, id);
  const history = await service.personalHistory(owner, id);
  assert.deepEqual(history.map(e => e.kind).sort(), ['completed', 'edited', 'reopened', 'rescheduled']);
  assert.ok(!JSON.stringify(history).includes(edit.title));
});

test('deadline survives scheduling, someday, archive and restore with account isolation', async () => {
  const { id } = await create('sorting');
  const day = '2028-02-29';
  const change = (body: unknown) => service.updatePersonal(owner, id, body);
  await assert.rejects(change({ deadline: '2027-02-29' }));
  await assert.rejects(change({ bucket: 'other' }));
  await assert.rejects(service.updatePersonal(outsider, id, { bucket: 'archived' }), NotFoundException);
  await change({ deadline: day });
  assert.equal((await change({ date: '2028-02-25' })).deadline, day);
  for (const bucket of ['someday', 'archived', 'inbox'] as const) {
    await change({ bucket });
    await change({ bucket });
    const result = await service.findPersonal(owner, day);
    assert.ok(result[bucket].some(t => t.id === id && !t.date && t.deadline === day));
    assert.equal((await service.findAll(owner)).some(t => t.id === id), bucket === 'inbox');
  }
  assert.equal((await service.personalHistory(owner, id)).length, 5);
  assert.equal((await change({ deadline: null })).deadline, undefined);
});

test('deleting a task or its owner cascades to its history', async () => {
  const task = await create('cascade-task');
  await service.updatePersonal(owner, task.id, { completed: true });
  await prisma.task.delete({ where: { id: task.id } });
  assert.equal(await prisma.taskActivity.count({ where: { taskId: task.id } }), 0);
  const taskWithOwner = await create('cascade-owner', outsider);
  await service.updatePersonal(outsider, taskWithOwner.id, { completed: true });
  await prisma.user.delete({ where: { id: outsider } });
  assert.equal(await prisma.taskActivity.count({ where: { taskId: taskWithOwner.id } }), 0);
});
