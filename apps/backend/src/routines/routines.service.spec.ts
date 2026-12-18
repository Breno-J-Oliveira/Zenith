import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { after, before, test } from 'node:test';
import { addCivilDays, getCivilDate } from '../../../../packages/shared/src/civil-date';
import { PrismaService } from '../prisma.service';
import { RoutinesService } from './routines.service';
import { RoutinesController } from './routines.controller';
import { occursOn } from './occurs-on';

const userId = 'routine-test-user';
let directory: string;
let prisma: PrismaService;
let otherPrisma: PrismaService;
let service: RoutinesService;

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'zenith-routines-'));
  const databaseUrl = `file:${join(directory, 'routine.db').replace(/\\/g, '/')}`;
  prisma = new PrismaService({ datasourceUrl: databaseUrl });
  otherPrisma = new PrismaService({ datasourceUrl: databaseUrl });
  service = new RoutinesService(prisma);
  const migrations = await readdir(join(process.cwd(), 'prisma/migrations'), { withFileTypes: true });
  for (const entry of migrations.filter(entry => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const migration = await readFile(join(process.cwd(), 'prisma/migrations', entry.name, 'migration.sql'), 'utf8');
    for (const statement of migration.split(';').map(sql => sql.trim()).filter(Boolean)) {
      await prisma.$executeRawUnsafe(statement);
    }
  }
  await prisma.user.create({ data: { id: userId, name: 'Routine test', email: 'routine-test@example.test' } });
});

after(async () => {
  await Promise.all([prisma?.$disconnect(), otherPrisma?.$disconnect()]);
  if (directory) {
    for (const file of await readdir(directory)) await unlink(join(directory, file));
    await rmdir(directory);
  }
});

async function createDailyRoutine(title: string) {
  return service.create(userId, { title, frequency: 'daily', time: '09:00', duration: 30 });
}

test('concurrent generators on separate Prisma clients save each occurrence once', async () => {
  const routine = await createDailyRoutine('Estudo');
  const today = getCivilDate();
  const otherService = new RoutinesService(otherPrisma);

  const results = await Promise.all(Array.from({ length: 6 }, (_, attempt) =>
    (attempt % 2 ? service : otherService).generateTasks(userId, routine.id, 3),
  ));
  const stored = await prisma.task.findMany({
    where: { userId, routineId: routine.id },
    orderBy: { date: 'asc' },
  });

  assert.deepEqual(stored.map(task => task.date), [today, addCivilDays(today, 1), addCivilDays(today, 2)]);
  assert.deepEqual(results.flat().map(task => task.id).sort(), stored.map(task => task.id).sort());
  assert.deepEqual(await service.generateTasks(userId, routine.id, 3), []);
});

test('rescheduling a new occurrence keeps its identity and leaves the next occurrence available', async () => {
  const routine = await createDailyRoutine('Caminhada');
  const today = getCivilDate();
  const tomorrow = addCivilDays(today, 1);

  const [first] = await service.generateTasks(userId, routine.id, 1);
  await service.updateGeneratedTask(userId, first.id, { date: tomorrow, time: '12:00' });
  const [next] = await service.generateTasks(userId, routine.id, 2);
  const stored = await prisma.task.findMany({ where: { userId, routineId: routine.id } });

  assert.notEqual(next.id, first.id);
  assert.equal(next.date, tomorrow);
  assert.equal(stored.length, 2);
  assert.ok(stored.some(task => task.id === first.id && task.date === tomorrow && task.time === '12:00'));
  assert.ok(stored.some(task => task.id === next.id && task.date === tomorrow && task.time === '09:00'));
  assert.deepEqual(await service.generateTasks(userId, routine.id, 2), []);
});

test('generation preserves a legacy occurrence and its completion on the stored date', async () => {
  const routine = await createDailyRoutine('Revisão');
  const today = getCivilDate();
  const existing = await prisma.task.create({
    data: {
      userId, routineId: routine.id, title: 'Revisão antiga', date: today,
      time: '08:30', duration: 45, completed: true, status: 'COMPLETED',
    },
  });

  const generated = await service.generateTasks(userId, routine.id, 2);
  const storedToday = await prisma.task.findMany({ where: { userId, routineId: routine.id, date: today } });

  assert.deepEqual(generated.map(task => task.date), [addCivilDays(today, 1)]);
  assert.deepEqual(storedToday, [existing]);
});

test('ocorre diariamente, no dia semanal de São Paulo e só no dia mensal existente', () => {
  const createdAt = '2026-02-01T02:30:00.000Z'; // Em São Paulo, sábado, dia 31.
  const routine = { createdAt, frequency: 'daily' };
  assert.equal(occursOn(routine, '2026-02-28'), true);
  assert.equal(occursOn({ ...routine, frequency: 'weekly' }, '2026-02-07'), true);
  assert.equal(occursOn({ ...routine, frequency: 'weekly' }, '2026-02-08'), false);
  assert.equal(occursOn({ ...routine, frequency: 'monthly' }, '2026-02-28'), false);
  assert.equal(occursOn({ ...routine, frequency: 'monthly' }, '2026-03-31'), true);
});

test('gera sete dias para rotinas ativas da conta, sem duplicar em chamadas sequenciais ou concorrentes', async () => {
  const ownerId = 'routine-ensure-test-user';
  await prisma.user.create({ data: { id: ownerId, name: 'Agenda teste', email: 'routine-ensure@example.test' } });
  const dto = { title: 'Planejamento', frequency: 'daily', time: '09:00', duration: 30 } as const;
  const active = await service.create(ownerId, dto);
  const inactive = await service.create(ownerId, { ...dto, title: 'Pausada' });
  const otherAccount = await service.create(userId, { ...dto, title: 'De outra conta' });
  await service.update(ownerId, inactive.id, { active: false });
  const parallel = new RoutinesService(otherPrisma);
  const controller = new RoutinesController(service);
  const owner = { id: ownerId, name: 'Agenda teste', email: 'routine-ensure@example.test', theme: 'dark' };

  const results = await Promise.all([
    controller.ensureUpcoming(owner),
    parallel.ensureUpcoming(ownerId),
  ]);
  assert.equal(results.reduce((total, { created }) => total + created, 0), 7);
  assert.deepEqual(await controller.ensureUpcoming(owner), { created: 0 });
  assert.deepEqual(await service.ensureUpcoming(ownerId), { created: 0 });

  const generated = await prisma.task.findMany({ where: { userId: ownerId }, orderBy: { date: 'asc' } });
  assert.deepEqual(generated.map(task => task.routineId), Array(7).fill(active.id));
  assert.deepEqual(generated.map(task => task.date), Array.from({ length: 7 }, (_, i) => addCivilDays(getCivilDate(), i)));
  assert.equal(await prisma.task.count({ where: { routineId: { in: [inactive.id, otherAccount.id] } } }), 0);
  await assert.rejects(parallel.generateTasks(ownerId, inactive.id, 1), ConflictException);
  await assert.rejects(parallel.generateTasks(userId, inactive.id, 1), NotFoundException);
  assert.equal(await prisma.task.count({ where: { routineId: inactive.id } }), 0);
  await service.update(ownerId, inactive.id, { active: true });
  assert.equal((await parallel.generateTasks(ownerId, inactive.id, 1)).length, 1);
});

test('recusa quantidade de dias fora do limite ou malformada sem gravar', async () => {
  const routine = await createDailyRoutine('Validação');
  const controller = new RoutinesController(service);
  const owner = { id: userId, name: 'Teste', email: 'routine-test@example.test', theme: 'dark' };
  for (const invalid of ['0', '1000', 'abc', '2abc', '1.5', '']) {
    await assert.rejects(controller.generateTasks(owner, routine.id, invalid), (error: unknown) =>
      error instanceof BadRequestException && error.getStatus() === 400,
    );
  }
  assert.equal(await prisma.task.count({ where: { routineId: routine.id } }), 0);
  assert.equal((await controller.generateTasks(owner, routine.id, '31')).length, 31);
});

test('excluir rotina preserva ocorrências passadas ou concluídas e remove pendências de hoje em diante', async () => {
  const routine = await createDailyRoutine('Remoção segura');
  const today = getCivilDate();
  const [todayTask, tomorrowTask, futureTask] = await service.generateTasks(userId, routine.id, 3);
  const pastTask = await prisma.task.create({
    data: { userId, routineId: routine.id, title: 'Passada', date: addCivilDays(today, -1) },
  });
  await prisma.task.update({
    where: { id: tomorrowTask.id },
    data: { status: 'COMPLETED', completed: true },
  });

  await assert.rejects(service.remove('other-user', routine.id), { status: 404 });
  await service.remove(userId, routine.id);

  assert.equal(await prisma.routine.count({ where: { id: routine.id } }), 0);
  const records = await prisma.task.findMany({ where: { routineId: routine.id }, orderBy: { date: 'asc' } });
  assert.deepEqual(records.map(task => task.id), [pastTask.id, tomorrowTask.id]);
  assert.equal(await prisma.task.count({ where: { id: { in: [todayTask.id, futureTask.id] } } }), 0);
});

test('excluir durante geração concorrente não deixa ocorrências pendentes órfãs', async () => {
  const parallel = new RoutinesService(otherPrisma);
  for (let attempt = 0; attempt < 3; attempt++) {
    const routine = await createDailyRoutine('Exclusão concorrente');
    const [generation, deletion] = await Promise.allSettled([
      parallel.generateTasks(userId, routine.id, 7),
      service.remove(userId, routine.id),
    ]);
    assert.equal(deletion.status, 'fulfilled');
    if (generation.status === 'rejected') assert.equal(generation.reason.status, 404);
    assert.equal(await prisma.task.count({ where: { routineId: routine.id } }), 0);
  }
});

test('pular conserva o ID no banco, não reaparece ao gerar e protege concluídas', async () => {
  const ownerId = 'routine-skip-test-user';
  const owner = await prisma.user.create({
    data: { id: ownerId, name: 'Teste de rotina', email: 'routine-skip@example.test' },
  });
  const routine = await service.create(owner.id, { title: 'Pular', frequency: 'daily', time: '09:00', duration: 30 });
  const [skipped, completed] = await service.generateTasks(owner.id, routine.id, 2);
  await prisma.task.update({
    where: { id: completed.id },
    data: { status: 'COMPLETED', completed: true },
  });
  const personal = await prisma.task.create({ data: { userId: owner.id, title: 'Tarefa pessoal' } });
  const controller = new RoutinesController(service);

  await assert.rejects(service.skipOccurrence(userId, skipped.id), { status: 404 });
  await assert.rejects(controller.skipOccurrence(owner, personal.id), { status: 404 });
  await assert.rejects(controller.skipOccurrence(owner, completed.id), { status: 409 });
  await controller.skipOccurrence(owner, skipped.id);
  await controller.skipOccurrence(owner, skipped.id);
  await controller.ensureUpcoming(owner);
  assert.deepEqual(await service.generateTasks(owner.id, routine.id, 7), []);

  const where = { userId: owner.id, routineId: routine.id, date: skipped.date };
  const day = await prisma.task.findMany({ where, select: { id: true, status: true, completed: true } });
  assert.deepEqual(day, [{ id: skipped.id, status: 'CANCELLED', completed: false }]);
  assert.deepEqual(await service.getTasksForDate(owner.id, skipped.date!), []);
  const generated = await service.getGeneratedTasks(owner.id);
  assert.equal(generated.length, 6);
  assert.equal(generated.find(task => task.id === completed.id)?.status, 'COMPLETED');
});


test('weekdays follows civil dates and excludes both weekend days', () => {
  const routine = { frequency: 'weekdays', createdAt: new Date('2026-12-13T02:00:00Z') };
  for (const day of ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']) {
    assert.equal(occursOn(routine, day), true, day);
  }
  for (const day of ['2026-12-12', '2026-12-13', '2026-12-19', '2026-12-20']) {
    assert.equal(occursOn(routine, day), false, day);
  }
});

test('weekday generation persists frequency and remains idempotent', async () => {
  const routine = await service.create(userId, { title: 'Semana de trabalho', frequency: 'weekdays', time: '09:00', duration: 30 });
  assert.equal((await service.findOne(userId, routine.id)).frequency, 'weekdays');
  await service.generateTasks(userId, routine.id, 14);
  const first = await prisma.task.findMany({ where: { routineId: routine.id } });
  assert.equal(first.length, 10);
  assert.ok(first.every(task => occursOn({ frequency: 'weekdays', createdAt: new Date() }, task.date!)));
  await service.generateTasks(userId, routine.id, 14);
  assert.equal(await prisma.task.count({ where: { routineId: routine.id } }), 10);
});

test('custom days include Sunday, persist on edit and generate once per selected civil day', async () => {
  const routine = await service.create(userId, { title: 'Treino', frequency: 'days:026', time: '09:00', duration: 30 });
  const first = await service.generateTasks(userId, routine.id, 14);
  assert.equal(first.length, 6);
  assert.deepEqual(first.map(task => new Date(task.date! + 'T12:00:00Z').getUTCDay()).sort(), [0, 0, 2, 2, 6, 6]);
  assert.deepEqual(await service.generateTasks(userId, routine.id, 14), []);
  await service.update(userId, routine.id, { frequency: 'days:1' });
  assert.equal((await service.findOne(userId, routine.id)).frequency, 'days:1');
});

test('timed pause respects civil dates, auto-resumes once and can be cancelled', async () => {
  const id = 'pause-owner';
  await prisma.user.create({ data: { id, name: 'Pause', email: 'pause@example.test' } });
  const routine = await service.create(id, { title: 'Pausa', time: '10:00', frequency: 'daily' });
  const today = getCivilDate();
  const tomorrow = addCivilDays(today, 1);
  for (const resumeOn of [today, '2099-02-30']) {
    await assert.rejects(service.update(id, routine.id, { active: false, resumeOn }), BadRequestException);
  }
  await assert.rejects(service.update(id, routine.id, { active: true, resumeOn: tomorrow }), BadRequestException);
  const paused = await service.update(id, routine.id, { active: false, resumeOn: tomorrow });
  assert.equal(paused.resumeOn, tomorrow);
  await assert.rejects(service.generateTasks(id, routine.id, 7), ConflictException);
  assert.equal((await service.findOne(id, routine.id)).resumeOn, tomorrow);
  assert.equal((await service.ensureUpcoming(id)).created, 0);
  await prisma.routine.update({ where: { id: routine.id }, data: { resumeOn: today } });
  assert.equal((await service.findAll(id, { active: true })).length, 1);
  assert.equal((await service.ensureUpcoming(id, 1)).created, 1);
  assert.equal((await service.ensureUpcoming(id, 1)).created, 0);
  assert.equal((await prisma.routine.findUniqueOrThrow({ where: { id: routine.id } })).resumeOn, null);
  await service.update(id, routine.id, { active: false, resumeOn: tomorrow });
  assert.equal((await service.update(id, routine.id, { active: true })).resumeOn, undefined);
});
