import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NotFoundException } from '@nestjs/common';
import { AIService } from '../ai/ai.service';
import { CalendarService } from '../calendar/calendar.service';
import { ConflictResolver } from '../shared/conflict-resolver.service';

const date = '2026-11-20';
const firstUser = 'account-a';
const secondUser = 'account-b';

test('calendar scopes reads and rescheduling to the authenticated account', async () => {
  const goalTasks = {
    getTasks: async (userId: string) => [{ id: userId, date, title: `Goal task ${userId}` }],
  };
  const routineTasks = {
    getGeneratedTasks: async (userId: string) => [{ id: userId, date, title: 'Routine task' }],
    getTasksForDate: async (userId: string) => {
      assert.equal(userId, firstUser);
      return [];
    },
    updateGeneratedTask: async (userId: string, id: string) => {
      if (id !== userId) throw new NotFoundException('Task not found');
      return { title: 'Routine task' };
    },
  };
  const scheduler = {
    findAll: async (userId: string) => [{
      id: userId,
      date,
      title: `Appointment ${userId}`,
      startTime: '12:00',
      endTime: '13:00',
    }],
  };
  const calendar = new CalendarService(
    goalTasks as any,
    routineTasks as any,
    scheduler as any,
    new ConflictResolver(),
    {
      $transaction: async (run: (tx: unknown) => unknown) => run({
        user: { updateMany: async () => ({ count: 1 }) },
        task: {
          findFirst: async ({ where }: { where: { id: string; userId: string } }) =>
            (await routineTasks.getGeneratedTasks(where.userId)).find(task => task.id === where.id) ?? null,
          findMany: async () => [],
          update: async ({ where }: { where: { id: string; userId: string } }) => routineTasks.updateGeneratedTask(where.userId, where.id),
        },
        routine: { findMany: async () => [] },
        appointment: {
          findFirst: async ({ where }: { where: { id: string; userId: string } }) =>
            (await scheduler.findAll(where.userId)).find(item => item.id === where.id) ?? null,
          findMany: async () => [],
        },
      }),
    } as any,
  );

  const firstEvents = await calendar.getEvents(firstUser, date, date);
  const secondEvents = await calendar.getEvents(secondUser, date, date);
  assert.deepEqual(firstEvents.map(event => event.sourceId), [firstUser, firstUser, firstUser]);
  assert.deepEqual(secondEvents.map(event => event.sourceId), [secondUser, secondUser, secondUser]);

  const drop = { type: 'task' as const, newStart: `${date}T10:00:00` };
  const result = await calendar.reschedule(firstUser, { ...drop, eventId: `cal-rtask-${firstUser}` });
  assert.equal(result.event.sourceId, firstUser);
  await assert.rejects(
    calendar.reschedule(firstUser, { ...drop, eventId: `cal-rtask-${secondUser}` }),
    NotFoundException,
  );
  await assert.rejects(
    calendar.reschedule(firstUser, { ...drop, type: 'appointment', eventId: `cal-appt-${secondUser}` }),
    NotFoundException,
  );
});

test('parser proposes for the current account, without writing domain data or prompt logs', async () => {
  const goals = {
    findAll: async (userId: string) => [{ id: userId, title: 'Goal ' + userId }],
    getTasks: async () => [],
    getProgress: async (userId: string, goalId: string) => {
      assert.equal(userId, goalId);
      return 50;
    },
  };
  const routines = {
    create: async () => assert.fail('Parser must not write a routine'),
    getTasksForDate: async () => [],
    findAll: async () => [],
  };
  const owners: string[] = [];
  const proposals = {
    prepare: async (userId: string, tool: string) => {
      assert.equal(tool, 'create_routine');
      return { userId };
    },
    save: async (userId: string, threadId: string | null, drafts: { userId: string }[]) => {
      assert.equal(threadId, null);
      assert.equal(drafts[0].userId, userId);
      owners.push(userId);
      return [{ id: userId, status: 'PENDING' }];
    },
  };
  const prisma = {
    task: { findMany: async ({ where }: { where: { userId: string } }) => {
      assert.equal(where.userId, firstUser);
      return [];
    } },
    aILog: { create: async () => assert.fail('Parser must not store prompts') },
  };
  const ai = new AIService(goals as any, routines as any, { findAll: async () => [] } as any, prisma as any, proposals as any);
  Object.assign(ai, { geminiProvider: {
    parse: async () => ({ intent: 'CREATE_ROUTINE', payload: { title: 'Study', frequency: 'daily', time: '08:00' } }),
  } });

  assert.equal((await ai.parse(firstUser, 'First input')).proposal?.status, 'PENDING');
  assert.equal((await ai.parse(secondUser, 'Second input')).proposal?.status, 'PENDING');
  assert.deepEqual(owners, [firstUser, secondUser]);

  Object.assign(proposals, {
    prepare: async (userId: string, tool: string, args: { date: string; category: string }) => {
      assert.equal(tool, 'log_expense');
      assert.equal(args.date, '2026-12-12');
      assert.equal(args.category, 'Alimentação');
      return { userId };
    },
  });
  Object.assign(ai, { geminiProvider: {
    parse: async () => ({
      intent: 'LOG_EXPENSE',
      payload: { description: 'Café fictício', amount: 8, category: 'alimentação', date: '2026-12-13T01:00:00Z' },
    }),
  } });
  assert.equal((await ai.parse(firstUser, 'Gasto fictício')).proposal?.status, 'PENDING');

  Object.assign(ai, { geminiProvider: null });
  assert.match((await ai.getBriefing(firstUser)).text, /Goal account-a/);
  assert.doesNotMatch((await ai.getBriefing(firstUser)).text, /Goal account-b/);
});
