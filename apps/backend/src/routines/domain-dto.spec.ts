import assert from 'node:assert/strict';
import { BadRequestException, Type, ValidationPipe } from '@nestjs/common';
import { test } from 'node:test';
import { CreateGoalBody, CreateMilestoneBody, UpdateGoalBody } from '../goals/goals.dto';
import { AppointmentBody, ManualAppointmentBody } from '../scheduler/appointments.dto';
import { CreateRoutineBody, UpdateRoutineBody } from './routines.dto';

const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });

function validate(value: object, metatype: Type) {
  return pipe.transform(value, { type: 'body', metatype });
}

async function expectBadRequest(value: object, metatype: Type) {
  await assert.rejects(validate(value, metatype), (error: unknown) =>
    error instanceof BadRequestException && error.getStatus() === 400,
  );
}

test('rotinas recebem horários e durações válidos e mantêm PATCH parcial', async () => {
  const routine = { title: 'Leitura', time: '08:10', frequency: 'weekly', duration: 30 };
  assert.equal((await validate(routine, CreateRoutineBody)).duration, 30);
  assert.equal((await validate({ active: false }, UpdateRoutineBody)).active, false);

  for (const invalid of [
    { title: '   ' }, { title: 'a'.repeat(201) }, { time: '24:00' },
    { frequency: 'hourly' }, { duration: 4 }, { duration: 1441 }, { duration: '30' },
    { time: null }, { extra: true },
  ]) {
    await expectBadRequest({ ...routine, ...invalid }, CreateRoutineBody);
  }
  await expectBadRequest({ active: 'false' }, UpdateRoutineBody);
});

test('compromissos exigem data civil, horários válidos e identificador manual', async () => {
  const appointment = { title: 'Consulta', date: '2024-02-29', startTime: '08:00', endTime: '08:30' };
  const requestId = 'efabc123-0000-0000-0000-000000000000';
  assert.equal((await validate(appointment, AppointmentBody)).date, appointment.date);
  assert.equal((await validate({ ...appointment, requestId }, ManualAppointmentBody)).requestId, requestId);
  await expectBadRequest({ ...appointment, date: '2025-02-29' }, AppointmentBody);
  await expectBadRequest({ ...appointment, startTime: '8:00' }, AppointmentBody);
  await expectBadRequest({ ...appointment, endTime: '09:60' }, AppointmentBody);
  await expectBadRequest(appointment, ManualAppointmentBody);
});

test('metas validam opções, aceitam limpar o prazo e validam prazos de marcos', async () => {
  assert.equal((await validate({ title: 'Planejar', description: '' }, CreateGoalBody)).description, '');
  assert.equal((await validate({ deadline: null }, UpdateGoalBody)).deadline, null);
  assert.equal((await validate({ status: 'PAUSED' }, UpdateGoalBody)).status, 'PAUSED');
  await expectBadRequest({ title: 'Planejar', category: 'outra' }, CreateGoalBody);
  await expectBadRequest({ priority: null }, UpdateGoalBody);
  await expectBadRequest({ status: 'INVALID' }, UpdateGoalBody);
  await expectBadRequest({ title: 'Marco', deadline: '2025-02-29' }, CreateMilestoneBody);
});
