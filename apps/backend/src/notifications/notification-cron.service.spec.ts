import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PrismaService } from '../prisma.service';
import { RoutinesService } from '../routines/routines.service';
import { NotificationCronService } from './notification-cron.service';
import { NotificationsService } from './notifications.service';

test('o cron gera ocorrências para as outras contas quando uma falha', async () => {
  const ids = ['conta-ficticia-a', 'conta-ficticia-b', 'conta-ficticia-c'];
  const processed: string[] = [];
  const prisma = {
    user: { findMany: async () => ids.map(id => ({ id })) },
  } as unknown as PrismaService;
  const routines = {
    async ensureUpcoming(userId: string) {
      processed.push(userId);
      if (userId === ids[1]) throw new Error('Falha simulada');
      return { created: 2 };
    },
  } as unknown as RoutinesService;
  const cron = new NotificationCronService(prisma, {} as NotificationsService, routines);

  await cron.ensureDailyRoutineOccurrences();

  assert.deepEqual(processed, ids);
});
