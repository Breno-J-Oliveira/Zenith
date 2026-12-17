import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConflictResolver } from '../shared/conflict-resolver.service';
import { CalendarService, type RescheduleDTO } from './calendar.service';

const account = 'conta-ficticia';
const occurrenceId = 'ocorrencia-ficticia';
const date = '2026-12-12';

function setup(duration = 60) {
  const writes: Array<{ date: string; time: string }> = [];
  const occurrence = { id: occurrenceId, date, time: '09:00', title: 'Ocorrência', duration };
  const goals = {
    async getTasks() {
      return [
        { id: 'pessoal', date, title: 'Pessoal' },
        { id: 'meta', date, title: 'Meta', goalId: 'meta-pai' },
        { id: 'marco', date, title: 'Marco', milestoneId: 'marco-pai' },
      ];
    },
  };
  const routines = {
    async getGeneratedTasks(userId: string) {
      assert.equal(userId, account);
      return [occurrence];
    },
    async getTasksForDate() { return []; },
    async updateGeneratedTask(userId: string, id: string, changes: { date: string; time: string }) {
      assert.equal(userId, account);
      assert.equal(id, occurrenceId);
      writes.push(changes);
      return { ...occurrence, ...changes };
    },
  };
  const scheduler = {
    async findAll(userId: string) {
      assert.equal(userId, account);
      return [{ id: 'compromisso', date, title: 'Compromisso', startTime: '12:00', endTime: '13:00' }];
    },
  };
  const prisma = {
    $transaction: async (run: (tx: unknown) => unknown) => run({
      user: { updateMany: async () => ({ count: 1 }) },
      task: {
        findFirst: async ({ where }: { where: { id: string } }) => where.id === occurrenceId ? occurrence : null,
        findMany: async () => [],
        update: async ({ where, data }: { where: { id: string }; data: { date: string; time: string } }) => routines.updateGeneratedTask(account, where.id, data),
      },
      appointment: {
        findFirst: async ({ where }: { where: { id: string } }) => where.id === 'compromisso' ? { title: 'Compromisso' } : null,
        findMany: async () => [],
      },
      routine: { findMany: async () => [] },
    }),
  };
  const collaborators = [goals, routines, scheduler, new ConflictResolver(), prisma] as unknown as ConstructorParameters<typeof CalendarService>;
  return { calendar: new CalendarService(...collaborators), writes };
}

const reschedule: RescheduleDTO = {
  eventId: 'cal-rtask-' + occurrenceId,
  type: 'task',
  newStart: date + 'T10:30:00',
};

test('rejeita datas impossíveis, horários inválidos e duração fora do intervalo sem gravar', async () => {
  const { calendar, writes } = setup();
  for (const changes of [
    { newStart: '2026-02-30T10:30:00' },
    { newStart: date + 'T25:30:00' },
    { newStart: date + 'T10:30:60' },
    { newStart: date + 'T10:30:00-03:60' },
    { newEnd: date + 'T10:30:00' },
    { newEnd: date + 'T10:15:00' },
    { newEnd: '2026-12-14T10:30:00' },
    { eventId: 'cal-task-pessoal' },
  ]) {
    await assert.rejects(calendar.reschedule(account, { ...reschedule, ...changes }), BadRequestException);
  }
  await assert.rejects(calendar.reschedule(account, { ...reschedule, eventId: 'cal-rtask-pessoal' }), NotFoundException);
  assert.deepEqual(writes, []);

  for (const duration of [0, -5, 1.5, 1441]) {
    const invalid = setup(duration);
    await assert.rejects(invalid.calendar.reschedule(account, reschedule), BadRequestException);
    assert.deepEqual(invalid.writes, []);
  }
});

test('preserva a hora civil do FullCalendar com offset e representa o fim após meia-noite', async () => {
  const { calendar, writes } = setup(60);
  const withOffset = await calendar.reschedule(account, { ...reschedule, newStart: date + 'T23:30:00-03:00' });
  assert.equal(withOffset.event.end, '2026-12-13T00:30:00');
  assert.deepEqual(writes, [{ date, time: '23:30' }]);

  await calendar.reschedule(account, { ...reschedule, newStart: date });
  assert.deepEqual(writes[1], { date, time: '08:00' });
});

test('classifica a origem das tarefas sem publicar os identificadores dos vínculos', async () => {
  const { calendar } = setup();
  const events = await calendar.getEvents(account, date, date);
  const origin = events.filter(event => event.type === 'task').map(event => [event.sourceId, event.personal]);
  assert.deepEqual(origin, [['pessoal', true], ['meta', false], ['marco', false]]);
  assert.ok(events.every(event => !('goalId' in event) && !('milestoneId' in event)));
});

test('explica a restrição de reagendamento de compromissos e não grava', async () => {
  const { calendar, writes } = setup();
  const result = await calendar.reschedule(account, { ...reschedule, type: 'appointment', eventId: 'cal-appt-compromisso' });
  assert.equal(result.event.type, 'appointment');
  assert.match(result.message, /Compromissos não podem/);
  assert.deepEqual(writes, []);
});
