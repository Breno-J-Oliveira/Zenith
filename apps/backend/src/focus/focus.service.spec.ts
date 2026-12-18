import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { elapsedSeconds, toggleFocus } from '../../../../packages/shared/src/focus-clock';
import { PrismaService } from '../prisma.service';
import { FocusService } from './focus.service';

test('elapsed time excludes pauses and caps at timer expiry', () => {
  const clock = { taskId: 'example', durationMs: 60000, until: 65000, remainingMs: 60000 };
  const paused = toggleFocus(clock, 17500);
  assert.equal(elapsedSeconds(paused, 600000), 12);
  assert.equal(elapsedSeconds(toggleFocus(paused, 600000), 602000), 14);
  assert.equal(elapsedSeconds(clock, 90000), 60);
});

test('focus is opt-in, owner-scoped, idempotent and deleted with the task', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zenith-focus-'));
  const prisma = new PrismaService({ datasourceUrl: 'file:' + join(dir, 'focus.sqlite').replace(/\\/g, '/') });
  const service = new FocusService(prisma);
  try {
    for (const name of ['20260709181125_init', '20261217170000_daily_organization', '20261218170000_execution']) {
      const sql = await readFile(join(process.cwd(), 'prisma/migrations', name, 'migration.sql'), 'utf8');
      for (const statement of sql.split(';').map(value => value.trim()).filter(Boolean)) await prisma.$executeRawUnsafe(statement);
    }
    const taskId = 'personal';
    await prisma.user.create({ data: { id: 'owner', email: 'focus@example.test', name: 'A' } });
    await prisma.task.createMany({ data: [
      { id: taskId, userId: 'owner', title: 'Study' },
      { id: 'routine', userId: 'owner', title: 'Routine', routineId: 'example' },
    ] });
    const data = { taskId, requestId: 'b8713b8b-49ce-45a1-bcba-2826cec35cd2', durationSeconds: 25 };
    assert.deepEqual(await service.history('owner'), []);
    for (const durationSeconds of [0, 86401, 25.5, '60']) {
      await assert.rejects(service.record('owner', { ...data, durationSeconds }), BadRequestException);
    }
    await assert.rejects(service.record('other', data), NotFoundException);
    await assert.rejects(service.record('owner', { ...data, taskId: 'routine' }), NotFoundException);
    const entry = await service.record('owner', data);
    assert.deepEqual(await service.record('owner', data), entry);
    await assert.rejects(service.record('owner', { ...data, durationSeconds: 30 }), ConflictException);
    assert.deepEqual(await service.history('other'), []);
    assert.deepEqual(await service.history('owner'), [entry]);
    await prisma.task.deleteMany({ where: { id: taskId } });
    assert.equal(await prisma.focusSession.count(), 0);
  } finally {
    await prisma.$disconnect();
    await rm(dir, { recursive: true, force: true });
  }
});
