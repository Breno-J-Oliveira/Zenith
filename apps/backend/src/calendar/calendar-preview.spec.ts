import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, readFile, readdir, rmdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { ConflictResolver } from '../shared/conflict-resolver.service';
import { CalendarService } from './calendar.service';

let directory: string;
let prisma: PrismaService;
let calendar: CalendarService;
const userId = 'calendar-preview-owner';
const date = '2026-12-14';
const dto = { eventId: 'cal-rtask-source', type: 'task' as const, newStart: date + 'T10:00:00' };

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'zenith-calendar-preview-'));
  prisma = new PrismaService({ datasourceUrl: 'file:' + join(directory, 'preview.sqlite').replace(/\\/g, '/') });
  const migration = await readFile(join(process.cwd(), 'prisma/migrations/20260709181125_init/migration.sql'), 'utf8');
  const organization = await readFile(join(process.cwd(), 'prisma/migrations/20261217170000_daily_organization/migration.sql'), 'utf8');
  for (const statement of (migration + '\n' + organization).split(';').map(sql => sql.trim()).filter(Boolean)) await prisma.$executeRawUnsafe(statement);
  await prisma.user.create({ data: { id: userId, email: 'calendar-preview@example.test', name: 'Ficticio' } });
  await prisma.routine.create({ data: { id: 'series', userId, title: 'Serie', time: '09:00', duration: 60 } });
  await prisma.task.createMany({ data: [
    { id: 'source', userId, routineId: 'series', title: 'Fonte', date, time: '09:00', duration: 60 },
    { id: 'other', userId, routineId: 'series', title: 'Outra', date, time: '10:00', duration: 60 },
  ] });
  calendar = new CalendarService({} as any, {} as any, {} as any, new ConflictResolver(), prisma);
});

after(async () => {
  await prisma?.$disconnect();
  if (directory) {
    for (const file of await readdir(directory)) await unlink(join(directory, file));
    await rmdir(directory);
  }
});

const positions = () => prisma.task.findMany({ where: { userId }, orderBy: { id: 'asc' }, select: { id: true, date: true, time: true } });

async function reset() {
  await prisma.task.update({ where: { id: 'source' }, data: { time: '09:00' } });
  await prisma.task.update({ where: { id: 'other' }, data: { time: '10:00' } });
}

test('preview does not write; confirmation atomically applies the exact proposed moves', async () => {
  const before = await positions();
  const preview = await calendar.previewReschedule(userId, dto);
  assert.deepEqual(await positions(), before);
  assert.deepEqual(preview.moved, [{ taskId: 'other', taskTitle: 'Outra', from: { date, time: '10:00' }, to: { date, time: '11:00' } }]);
  const saved = await calendar.confirmReschedule(userId, { ...dto, revision: preview.revision });
  assert.deepEqual(saved.moved, preview.moved);
  assert.deepEqual(await positions(), [{ id: 'other', date, time: '11:00' }, { id: 'source', date, time: '10:00' }]);
});

test('rejects stale proposals and foreign occurrences without writing', async () => {
  await reset();
  const preview = await calendar.previewReschedule(userId, dto);
  await prisma.task.update({ where: { id: 'other' }, data: { time: '12:00' } });
  const before = await positions();
  await assert.rejects(calendar.confirmReschedule(userId, { ...dto, revision: preview.revision }), ConflictException);
  await assert.rejects(calendar.previewReschedule('another-owner', dto), NotFoundException);
  assert.deepEqual(await positions(), before);
});

test('a failed dependent move rolls back the source move too', async () => {
  await reset();
  const preview = await calendar.previewReschedule(userId, dto);
  const before = await positions();
  await prisma.$executeRawUnsafe("CREATE TRIGGER calendar_fixture_failure BEFORE UPDATE OF time ON Task WHEN NEW.id = 'other' BEGIN SELECT RAISE(ABORT, 'fictional fixture failure'); END");
  try {
    await assert.rejects(calendar.confirmReschedule(userId, { ...dto, revision: preview.revision }));
    assert.deepEqual(await positions(), before);
  } finally {
    await prisma.$executeRawUnsafe('DROP TRIGGER calendar_fixture_failure');
  }
});

test('blocks an occurrence from the previous day that crosses midnight', async () => {
  await reset();
  await prisma.task.create({ data: { id: 'overnight', userId, routineId: 'series', title: 'Madrugada', date: '2026-12-13', time: '23:30', duration: 60 } });
  const before = await positions();
  const midnight = { ...dto, newStart: date + 'T00:15:00' };
  try {
    await assert.rejects(calendar.previewReschedule(userId, midnight), ConflictException);
    await assert.rejects(calendar.reschedule(userId, midnight), ConflictException);
    assert.deepEqual(await positions(), before);
  } finally {
    await prisma.task.delete({ where: { id: 'overnight' } });
  }
});

test('blocks conflicts with commitments and fixed routines without changing the agenda', async () => {
  await reset();
  const before = await positions();
  await prisma.routine.update({ where: { id: 'series' }, data: { adaptable: false } });
  await assert.rejects(calendar.previewReschedule(userId, dto), ConflictException);
  await prisma.routine.update({ where: { id: 'series' }, data: { adaptable: true } });
  await prisma.appointment.create({ data: { id: 'fixed', userId, title: 'Compromisso', date, startTime: '10:00', endTime: '11:00' } });
  await assert.rejects(calendar.previewReschedule(userId, dto), ConflictException);
  assert.deepEqual(await positions(), before);
});
