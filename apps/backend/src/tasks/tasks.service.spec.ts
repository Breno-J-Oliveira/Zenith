import { captureDateSuggestion } from '../../../../packages/shared/src/capture-date';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { BadRequestException, NotFoundException, ValidationPipe } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { TasksService } from './tasks.service';
import { TasksController } from './tasks.controller';

const firstUserId = 'test-account-a';
const secondUserId = 'test-account-b';
const requestId = '584e9c1a-7838-4a45-8490-f39deab493dd';
const day = '2028-02-29';
const personal = { goalId: null, milestoneId: null, routineId: null };

test('capture suggestions preserve the title and resolve civil dates at year and leap boundaries', () => {
  const end = '2027-12-31';
  assert.deepEqual(captureDateSuggestion('Pagar hoje', end), { title: 'Pagar', date: end });
  assert.deepEqual(captureDateSuggestion('Pagar AMANHÃ', end), { title: 'Pagar', date: '2028-01-01' });
  assert.deepEqual(captureDateSuggestion('Ler 1/2', end), { title: 'Ler', date: '2028-02-01' });
  assert.equal(captureDateSuggestion('Ler 29/02', end)?.date, day);
  for (const text of ['amanhã', 'Ler 31/04', 'Hoje às oito', 'Ler 12/12/2025', 'versão 3/20']) {
    assert.equal(captureDateSuggestion(text, end), null);
  }
});

function knownError(code: string) {
  return new Prisma.PrismaClientKnownRequestError(code, { code, clientVersion: Prisma.prismaVersion.client });
}

test('capture retries use the same ID and keep the original task, independently per account', async () => {
  type Fixture = { id: string; userId: string; title: string };
  const records = new Map<string, Fixture>();
  const service = new TasksService(null, {
    task: {
      async create({ data }: { data: Fixture }) {
        if (records.has(data.id)) throw knownError('P2002');
        const record = { ...data, createdAt: new Date(), date: null, status: 'ACTIVE', completed: false };
        records.set(record.id, record);
        return record;
      },
      async findFirst({ where }: { where: { id: string; userId: string } }) {
        const record = records.get(where.id);
        return record?.userId === where.userId ? record : null;
      },
    },
  } as any);

  const [original, duplicate] = await Promise.all([
    service.capture(firstUserId, { title: '  Revisar slides  ', requestId }),
    service.capture(firstUserId, { title: 'Título alterado', requestId: requestId.toUpperCase() }),
  ]);
  const otherAccount = await service.capture(secondUserId, { title: 'Atividade em outra conta', requestId });
  assert.deepEqual(duplicate, original);
  assert.equal(original.title, 'Revisar slides');
  assert.equal(original.date, undefined);
  assert.notEqual(otherAccount.id, original.id);
  assert.equal(records.size, 2);

  await assert.rejects(service.capture(firstUserId, { title: ' ', requestId }), BadRequestException);
  await assert.rejects(service.capture(firstUserId, { title: 'x'.repeat(201), requestId }), BadRequestException);
  await assert.rejects(service.capture(firstUserId, { title: 'Revisar slides', requestId: 'invalid' }), BadRequestException);
  assert.equal(records.size, 2);
});

test('tarefas pessoais separam atrasadas, caixa e próximas com limite e isolamento por conta', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zenith-overdue-'));
  const datasourceUrl = 'file:' + join(directory, 'tasks.sqlite').replace(/\\/g, '/');
  const prisma = new PrismaService({ datasourceUrl });
  const service = new TasksService(null, prisma);

  try {
    const path = join(process.cwd(), 'prisma/migrations/20260709181125_init/migration.sql');
    const migration = await readFile(path, 'utf8');
    const organization = await readFile(join(process.cwd(), 'prisma/migrations/20261217170000_daily_organization/migration.sql'), 'utf8');
    for (const statement of (migration + '\n' + organization).split(';').map(sql => sql.trim()).filter(Boolean)) {
      await prisma.$executeRawUnsafe(statement);
    }
    await prisma.user.create({ data: { id: firstUserId, name: 'Conta fictícia', email: 'zenith-overdue@example.com' } });
    const goal = await prisma.goal.create({ data: { userId: firstUserId, title: 'Meta fictícia' } });

    const yesterday = '2028-02-28';
    const older = '2028-02-27';
    const oldCreated = new Date('2028-02-20T00:00:00Z');
    const newCreated = new Date('2028-02-21T00:00:00Z');
    const defaults = { userId: firstUserId, title: 'Tarefa fictícia', date: yesterday, createdAt: oldCreated };
    await prisma.task.createMany({
      data: [
        { ...defaults, id: 'oldest-date', date: older },
        { ...defaults, id: 'yesterday-c' },
        { ...defaults, id: 'yesterday-b', createdAt: newCreated },
        { ...defaults, id: 'yesterday-a', createdAt: newCreated },
        { ...defaults, id: 'other-account', userId: secondUserId },
        { ...defaults, id: 'done', completed: true },
        { ...defaults, id: 'cancelled', status: 'CANCELLED' },
        { ...defaults, id: 'related-goal', goalId: goal.id },
        { ...defaults, id: 'related-milestone', milestoneId: 'fixture-milestone' },
        { ...defaults, id: 'related-routine', routineId: 'fixture-routine' },
        { ...defaults, id: 'inbox', date: null },
        { ...defaults, id: 'today', date: day, completed: true, status: 'COMPLETED' },
      ],
    });

    const ids = (items: { id: string }[]) => items.map(item => item.id);
    const original = await service.findPersonal(firstUserId, day);
    assert.deepEqual(ids(original.inbox), ['inbox']);
    assert.deepEqual(ids(original.upcoming), ['today']);
    assert.equal(original.upcoming[0].completed, true);
    assert.deepEqual(ids(original.overdue), ['oldest-date', 'yesterday-a', 'yesterday-b', 'yesterday-c']);
    assert.equal('overdueTotal' in original, false);
    assert.deepEqual(ids((await service.findPersonal(secondUserId, day)).overdue), ['other-account']);
    await assert.rejects(service.findPersonal(firstUserId, '2027-02-29'), BadRequestException);

    await prisma.task.createMany({
      data: Array.from({ length: 196 }, (_, index) => ({
        ...defaults, id: 'later-' + String(index).padStart(3, '0'),
      })),
    });
    const atLimit = await service.findPersonal(firstUserId, day);
    assert.equal(atLimit.overdue.length, 200);
    assert.equal('overdueTotal' in atLimit, false);

    await prisma.task.create({ data: { ...defaults, id: 'overflow' } });
    const limited = await service.findPersonal(firstUserId, day);
    assert.equal(limited.overdue.length, 200);
    assert.equal(limited.overdueTotal, 201);
    assert.deepEqual(ids(limited.overdue.slice(0, 3)), ['oldest-date', 'yesterday-a', 'yesterday-b']);
    assert.deepEqual(ids(limited.inbox), ['inbox']);
    assert.deepEqual(ids(limited.upcoming), ['today']);
  } finally {
    await prisma.$disconnect();
    for (const file of await readdir(directory)) await unlink(join(directory, file));
    await rmdir(directory);
  }
});

test('triage and completion use absolute states with a scoped write', async () => {
  type TaskMutation = { date?: string | null; completed?: boolean; status?: string };
  let task = { id: 'task-a', date: null, completed: false, status: 'ACTIVE', createdAt: new Date() };
  const tx = {
    task: {
      async updateMany({ where }: { where: { id: string; userId: string } }) {
        assert.deepEqual(where, { id: where.id, userId: firstUserId, ...personal });
        return { count: where.id === task.id ? 1 : 0 };
      },
      async findUniqueOrThrow() { return { ...task }; },
      async update({ where, data }: { where: object; data: TaskMutation }) {
        assert.deepEqual(where, { id: ('id' in where ? where.id : undefined), userId: firstUserId, ...personal });
        if (!('id' in where) || where.id !== task.id) throw knownError('P2025');
        task = { ...task, ...data };
        return task;
      },
    },
    taskActivity: { async create() {} },
  };
  const service = new TasksService(null, { $transaction: async (run: (client: typeof tx) => unknown) => run(tx) } as any);

  assert.equal((await service.updatePersonal(firstUserId, task.id, { date: day })).date, day);
  for (const completed of [true, true, false, false]) {
    const result = await service.updatePersonal(firstUserId, task.id, { completed });
    assert.equal(result.completed, completed);
    assert.equal(result.status, completed ? 'COMPLETED' : 'ACTIVE');
  }
  assert.equal((await service.updatePersonal(firstUserId, task.id, { date: null })).date, undefined);
  await assert.rejects(service.updatePersonal(firstUserId, 'task-b', { completed: true }), NotFoundException);
  await assert.rejects(service.updatePersonal(firstUserId, task.id, { date: '2028-02-30' }), BadRequestException);
  await assert.rejects(service.updatePersonal(firstUserId, task.id, { date: day, completed: true }), BadRequestException);
  assert.equal(task.completed, false);
  assert.equal(task.date, null);
});

test('weekly review uses validated inclusive date bounds while unfiltered reads keep their original shape', async () => {
  const queries: unknown[] = [];
  const service = new TasksService(null, {
    task: {
      async findMany({ where }: { where: unknown }) {
        queries.push(where);
        return [];
      },
    },
  } as any);

  await service.findAll(firstUserId);
  await service.findAll(firstUserId, { from: day, to: '2028-03-06', status: 'COMPLETED' });
  await service.findAll(firstUserId, { from: day });
  await assert.rejects(service.findAll(firstUserId, { from: day, to: '2028-02-28' }), BadRequestException);
  await assert.rejects(service.findAll(firstUserId, { to: '2028-04-31' }), BadRequestException);
  await assert.rejects(service.findAll(firstUserId, { status: 'PENDING' as never }), BadRequestException);
  assert.deepEqual(queries, [
    { userId: firstUserId },
    { userId: firstUserId, status: 'COMPLETED', date: { gte: day, lte: '2028-03-06' } },
    { userId: firstUserId, date: { gte: day, lte: undefined } },
  ]);
});

test('as rotas de escrita recusam campos inválidos e aceitam datas civis ou vazias', async () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  const createBody = Reflect.getMetadata('design:paramtypes', TasksController.prototype, 'create')[1];
  const updateBody = Reflect.getMetadata('design:paramtypes', TasksController.prototype, 'update')[2];

  const create = (body: unknown) => pipe.transform(body, { type: 'body', metatype: createBody });
  const update = (body: unknown) => pipe.transform(body, { type: 'body', metatype: updateBody });
  for (const body of [
    { title: '   ' },
    { title: 'x'.repeat(201) },
    { title: 'Tarefa fictícia', date: '2028-02-30' },
    { title: 'Tarefa fictícia', status: 'COMPLETED' },
  ]) {
    await assert.rejects(create(body), BadRequestException);
  }
  for (const body of [
    { title: null },
    { date: '2028-02-29T09:00:00Z' },
    { status: 'PENDING' },
    { status: null },
    { completed: 'false' },
    { completed: null },
  ]) {
    await assert.rejects(update(body), BadRequestException);
  }

  assert.equal((await create({ title: 'Tarefa fictícia', goalId: 'meta-fictícia', date: day })).date, day);
  assert.equal((await update({ date: null })).date, null);
  assert.equal((await update({ completed: false })).completed, false);
});

test('atualização e alternância persistem conclusão coerente e preservam o cancelamento', async () => {
  let task = {
    id: 'task-a',
    title: 'Tarefa fictícia',
    completed: false,
    status: 'ACTIVE',
    createdAt: new Date(),
  };
  let writes = 0;
  const service = new TasksService(null, {
    async $transaction(run: (tx: unknown) => unknown) { return run(this); },
    taskActivity: { async create() {} },
    task: {
      async updateMany({ where }: { where: { id: string; userId: string } }) {
        return { count: Number(where.id === task.id && where.userId === firstUserId) };
      },
      async findUniqueOrThrow() { return { ...task }; },
      async findFirst({ where }: { where: { id: string; userId: string } }) {
        if (where.id !== task.id || where.userId !== firstUserId) return null;
        return task;
      },
      async update({ where, data }: { where: object; data: Partial<typeof task> }) {
        assert.deepEqual(where, { id: task.id, userId: firstUserId });
        writes++;
        task = { ...task, ...data };
        return task;
      },
    },
  } as unknown as PrismaService);

  const assertState = (status: string, completed: boolean) => {
    assert.equal(task.status, status);
    assert.equal(task.completed, completed);
  };

  await service.update(firstUserId, task.id, { completed: true });
  assertState('COMPLETED', true);
  await service.toggle(firstUserId, task.id);
  assertState('ACTIVE', false);
  await service.update(firstUserId, task.id, { status: 'COMPLETED', completed: false });
  assertState('COMPLETED', true);
  await service.update(firstUserId, task.id, { status: 'CANCELLED', completed: true });
  assertState('CANCELLED', false);
  const beforeToggle = writes;
  await service.toggle(firstUserId, task.id);
  assert.equal(writes, beforeToggle);
  await service.update(firstUserId, task.id, { completed: true });
  assertState('CANCELLED', false);
  await assert.rejects(service.update(secondUserId, task.id, { status: 'ACTIVE' }), NotFoundException);
  await service.update(firstUserId, task.id, { status: 'ACTIVE' });
  assertState('ACTIVE', false);
  await service.toggle(firstUserId, task.id);
  assertState('COMPLETED', true);
});
