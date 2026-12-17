import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PrismaService } from '../prisma.service';
import { ImportService } from './import.service';
import { planJsonImport } from './zenith-json-import';

const prisma = new Proxy({}, {
  get() {
    throw new Error('A prévia não deve chamar o Prisma.');
  },
}) as PrismaService;
const importer = new ImportService(prisma);

function json(data: unknown, version?: unknown) {
  return Buffer.from(JSON.stringify({ version, data }));
}

test('exposes counts and recognized unsupported content without accessing Prisma', () => {
  const data = {
    tasks: [{ id: 't1', title: 'Exemplo', goalId: 'g1', milestoneId: 'm1', routineId: 'r1', date: '2026-01-05', time: '08:00', duration: 15, completed: false }],
    goals: [{ id: 'g1', title: 'Meta', milestones: [{ id: 'm1', title: 'Marco', goalId: 'g1', deadline: null }] }],
    pages: [{ id: 'p1', parentId: 'p0' }],
    routines: [{ id: 'r1', title: 'Rotina', time: '08:00', adaptable: false, createdAt: '2026-01-05T12:00:00.000Z' }],
    databases: [{ id: 'd1' }],
    notifications: [],
    unknown: ['additional data'],
  };
  for (const version of [undefined, '1.0.0']) {
    const plan = planJsonImport(json(data, version));
    assert.deepEqual(plan.data.tasks, data.tasks);
    assert.deepEqual(plan.data.goals, data.goals);
    assert.deepEqual(plan.data.routines, data.routines);
    assert.deepEqual(importer.previewFile(json(data, version), 'rotina.JSON', ''), {
      format: 'json',
      counts: { goals: 1, tasks: 1, routines: 1, pages: 1, milestones: 1 },
      ignored: ['databases', 'other', 'pageLinks'],
      errors: [],
    });
  }
});

test('rejects unsupported versions and malformed collections before Prisma writes', async () => {
  const future = json({ tasks: [{ id: 't1', title: 'Exemplo' }] }, '2.0.0');
  const malformed = json({ goals: [{ id: 'g1', title: 'Válida' }], tasks: { id: 't1' } });
  const duplicates = json({ tasks: [{ id: 't1', title: 'Exemplo' }, { id: 't1', title: 'Exemplo' }] });
  for (const input of [future, malformed, duplicates, Buffer.from('null')]) {
    const preview = importer.previewFile(input, 'rotina.json', '');
    assert.ok(preview.errors.length);
    assert.deepEqual(await importer.importFile('user', input, 'rotina.json', ''), {
      success: false,
      counts: {},
      errors: preview.errors,
    });
  }
});

test('rejeita dados inválidos antes de iniciar a restauração', async () => {
  const invalid = [
    ['tasks', { id: 'd1', title: 'Tarefa', date: '2025-02-29' }],
    ['tasks', { id: 'd2', title: 'Tarefa', status: 'PAUSED' }],
    ['tasks', { id: 'd3', title: 'Tarefa', time: '25:00' }],
    ['tasks', { id: 'd4', title: 'Tarefa', duration: 1441 }],
    ['tasks', { id: 'd5', title: 'Tarefa', routineId: 42 }],
    ['tasks', { id: 'd6', title: 'Tarefa', milestoneId: '' }],
    ['goals', { id: 'g1', title: 'Meta', deadline: '2026-04-31' }],
    ['goals', { id: 'g2', title: 'Meta', status: 'DONE' }],
    ['routines', { id: 'r1', title: 'Rotina', time: '08:00', frequency: 'everyday' }],
    ['routines', { id: 'r2', title: 'Rotina', time: '08:60' }],
    ['routines', { id: 'r3', title: 'Rotina', time: '08:00', duration: 0 }],
    ['routines', { id: 'r4', title: 'Rotina', time: '08:00', createdAt: '2026-02-30T12:00:00.000Z' }],
    ['appointments', { id: 'a1', title: 'Compromisso', date: '2026-12-13', startTime: '10:00', endTime: '09:00' }],
  ] as const;

  for (const [section, record] of invalid) {
    const input = json({ [section]: [record] });
    const { errors } = planJsonImport(input);
    assert.match(errors[0], new RegExp(section));
    assert.deepEqual(await importer.importFile('user', input, 'rotina.json', ''), {
      success: false,
      counts: {},
      errors,
    });
  }
});

test('rejeita marcos com identificador duplicado ou meta contêiner incompatível', () => {
  const goal = { id: 'g1', title: 'Meta A', milestones: [{ id: 'm1', title: 'Marco' }] };
  const duplicate = { id: 'g2', title: 'Meta B', milestones: [{ id: 'm1', title: 'Outro marco' }] };
  const mismatched = { ...goal, milestones: [{ ...goal.milestones[0], goalId: 'g2' }] };

  assert.match(planJsonImport(json({ goals: [goal, duplicate] })).errors[0], /marcos repetidos/);
  assert.match(planJsonImport(json({ goals: [mismatched] })).errors[0], /meta incorreta/);
});
test('previews CSV structure and order without accessing Prisma', () => {
  const valid = Buffer.from('##,Base\nid,order,Nome\nr1,0,"linha 1\nlinha 2"\n');
  assert.deepEqual(importer.previewFile(valid, 'dados.csv', ''), {
    format: 'csv',
    counts: { databases: 1, rows: 1 },
    ignored: [],
    errors: [],
  });

  const malformed = Buffer.from('##,Base\nid,order,Nome\nr1,0,"sem fechamento\n');
  assert.match(importer.previewFile(malformed, 'dados.csv', '').errors[0], /aspas sem fechar/);
  const invalidOrder = Buffer.from('##,Base\nid,order,Nome\nr1,sem ordem,Texto\n');
  assert.match(importer.previewFile(invalidOrder, 'dados.csv', '').errors[0], /ordem/);
  assert.throws(() => importer.previewFile(valid, 'dados.txt', ''), /Use .json ou .csv/);
});


test('JSON import preserves weekday recurrence', () => {
  const routines = [{ id: 'weekday', title: 'Trabalho', time: '08:00', frequency: 'weekdays' }];
  assert.deepEqual(planJsonImport(json({ routines })).data.routines, routines);
});

test('JSON preserves selected days and rejects empty, repeated, unordered or invalid day indices', () => {
  const load = (frequency: string) => planJsonImport(json({ routines: [{ id: 'custom', title: 'Treino', time: '08:00', frequency }] }));
  assert.equal(load('days:026').data.routines[0].frequency, 'days:026');
  for (const invalid of ['days:', 'days:11', 'days:32', 'days:7', 'days:1,2']) assert.ok(load(invalid).errors.length, invalid);
});
