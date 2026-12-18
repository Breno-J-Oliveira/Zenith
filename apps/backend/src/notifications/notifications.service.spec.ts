import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { PrismaService } from '../prisma.service';
import { NotificationsService } from './notifications.service';

let directory: string;
let prisma: PrismaService;
let otherPrisma: PrismaService;
let notifications: NotificationsService;
let parallel: NotificationsService;

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'zenith-notifications-'));
  const datasourceUrl = `file:${join(directory, 'notifications.db').replace(/\\/g, '/')}`;
  prisma = new PrismaService({ datasourceUrl });
  otherPrisma = new PrismaService({ datasourceUrl });
  notifications = new NotificationsService(prisma);
  parallel = new NotificationsService(otherPrisma);

  const migrationsPath = join(process.cwd(), 'prisma/migrations');
  const migrations = await readdir(migrationsPath, { withFileTypes: true });
  const names = migrations.filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  for (const name of names) {
    const sql = await readFile(join(migrationsPath, name, 'migration.sql'), 'utf8');
    for (const statement of sql.split(';').map(text => text.trim()).filter(Boolean)) {
      await prisma.$executeRawUnsafe(statement);
    }
  }
});

after(async () => {
  await Promise.all([prisma?.$disconnect(), otherPrisma?.$disconnect()]);
  if (directory) {
    for (const file of await readdir(directory)) await unlink(join(directory, file));
    await rmdir(directory);
  }
});

async function weeklyRoutine(userId: string, active = true) {
  await prisma.user.upsert({
    where: { id: userId },
    create: { id: userId, email: `${userId}@example.test`, name: 'Conta fictícia' },
    update: {},
  });
  return prisma.routine.create({
    data: { userId, title: 'Estudar', frequency: 'weekly', time: '09:00', duration: 30, active, createdAt: new Date('2026-12-07T10:00:00Z') },
  });
}

test('lembra a rotina semanal apenas no dia civil devido e para a conta correta', async () => {
  const userId = 'notification-frequency';
  const routine = await weeklyRoutine(userId);
  await weeklyRoutine(userId, false);
  const otherUser = 'notification-external';
  await weeklyRoutine(otherUser);

  const sunday = new Date('2026-12-14T02:59:00Z');
  const monday = new Date('2026-12-14T03:00:00Z');
  assert.deepEqual(await notifications.notifyTodaysRoutines(userId, sunday), { count: 0, notifications: [] });

  const first = await notifications.notifyTodaysRoutines(userId, monday);
  assert.equal(first.count, 1);
  assert.equal(first.notifications[0].relatedId, routine.id);
  assert.equal(await prisma.notification.count({ where: { userId: otherUser } }), 0);
  assert.deepEqual(await notifications.notifyTodaysRoutines(userId, monday), { count: 0, notifications: [] });
  assert.equal((await notifications.notifyTodaysRoutines(userId, new Date('2026-12-21T03:00:00Z'))).count, 1);
});

test('dois clientes concorrentes criam um único lembrete automático da rotina', async () => {
  const userId = 'notification-concurrency';
  const routine = await weeklyRoutine(userId);
  const monday = new Date('2026-12-14T03:00:00Z');
  const both = await Promise.all([
    notifications.notifyTodaysRoutines(userId, monday),
    parallel.notifyTodaysRoutines(userId, monday),
  ]);

  assert.equal(both.reduce((count, result) => count + result.count, 0), 1);
  const saved = await prisma.notification.findMany({ where: { userId, relatedId: routine.id } });
  assert.equal(saved.length, 1);
  assert.ok(saved[0].dedupeKey);
});

test('preserva lembrete legado do dia e não aplica deduplicação a notificações comuns', async () => {
  const userId = 'notification-legacy';
  const routine = await weeklyRoutine(userId);
  const monday = new Date('2026-12-14T03:00:00Z');
  const legacy = await prisma.notification.create({
    data: { userId, title: 'Lembrete legado', body: 'Rotina semanal', type: 'reminder', relatedType: 'routine', relatedId: routine.id, createdAt: monday },
  });
  assert.deepEqual(await notifications.notifyTodaysRoutines(userId, monday), { count: 0, notifications: [] });
  assert.equal(await prisma.notification.count({ where: { userId, relatedId: routine.id } }), 1);
  assert.equal((await prisma.notification.findUniqueOrThrow({ where: { id: legacy.id } })).dedupeKey, null);

  const ordinary = { title: 'Aviso comum', body: 'Mesmo conteúdo' };
  await notifications.create(userId, ordinary);
  await notifications.create(userId, ordinary);
  assert.equal(await prisma.notification.count({ where: { userId, title: ordinary.title, dedupeKey: null } }), 2);
});

test('central filtra antes de paginar e valida dono do aviso e do destino', async () => {
  const user = 'central-owner';
  const routine = await weeklyRoutine(user);
  const other = await weeklyRoutine('central-other');
  const create = (relatedId: string) => notifications.create(user, {
    title: 'Aviso', body: 'Teste', relatedType: 'routine', relatedId,
  });
  const own = await create(routine.id);
  await notifications.markAsRead(user, own.id);
  const foreign = await create(other.id);
  assert.deepEqual((await notifications.findAll(user, false, undefined, 1, true)).map(n => n.id), [own.id]);
  assert.deepEqual((await notifications.findAll(user, true)).map(n => n.id), [foreign.id]);
  assert.deepEqual(await notifications.findAll(user, false, undefined, 1, false, 2), []);
  assert.equal((await notifications.target(user, own.id)).title, routine.title);
  await assert.rejects(notifications.target(user, foreign.id), /indisponível/);
  await assert.rejects(notifications.target('central-other', own.id), /não encontrada/);
  await prisma.routine.delete({ where: { id: routine.id } });
  await assert.rejects(notifications.target(user, own.id), /indisponível/);
});
