import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PrismaService } from '../prisma.service';
import { ImportService } from './import.service';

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
    tasks: [{ id: 't1', title: 'Exemplo', routineId: 'r1', completed: false }],
    goals: [{ id: 'g1', title: 'Meta', milestones: [{ id: 'm1' }] }],
    pages: [{ id: 'p1', parentId: 'p0' }],
    routines: [{ id: 'r1', title: 'Rotina', time: '08:00', adaptable: false }],
    databases: [{ id: 'd1' }],
    notifications: [],
    unknown: ['additional data'],
  };
  for (const version of [undefined, '1.0.0']) {
    assert.deepEqual(importer.previewFile(json(data, version), 'rotina.JSON', ''), {
      format: 'json',
      counts: { goals: 1, tasks: 1, routines: 1, pages: 1 },
      ignored: ['databases', 'other', 'milestones', 'pageLinks', 'taskDetails', 'routineDetails'],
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
