import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PrismaService } from '../prisma.service';
import { GoalsService } from './goals.service';

test('project progress includes milestones and excludes cancelled tasks for the current owner', async () => {
  const createdAt = new Date(0);
  const goal = {
    id: 'goal', createdAt, updatedAt: createdAt,
    milestones: [{ createdAt, completed: true }],
    tasks: [
      { createdAt, completed: false, status: 'CANCELLED' },
      { createdAt, completed: false, status: 'ACTIVE' },
    ],
  };
  const service = new GoalsService({
    goal: { findFirst: async ({ where }: { where: { userId: string; id: string } }) =>
      where.userId === 'owner' && where.id === goal.id ? goal : null },
  } as unknown as PrismaService);
  assert.equal(await service.getProgress('owner', goal.id), 50);
  goal.tasks[1] = { createdAt, completed: true, status: 'COMPLETED' };
  assert.equal(await service.getProgress('owner', goal.id), 100);
  await assert.rejects(service.getProgress('other', goal.id), /not found/);
  goal.milestones.length = 0;
  goal.tasks.length = 1;
  assert.equal(await service.getProgress('owner', goal.id), 0);
});
