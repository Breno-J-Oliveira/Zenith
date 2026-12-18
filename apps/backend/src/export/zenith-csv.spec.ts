import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { PrismaService } from '../prisma.service';
import { ExportService } from './export.service';
import { ImportService } from './import.service';

const source = 'csv-source';
const target = 'csv-target';
let directory: string;
let prisma: PrismaService;
let importer: ImportService;

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'zenith-csv-'));
  prisma = new PrismaService({ datasourceUrl: `file:${join(directory, 'fixture.db').replace(/\\/g, '/')}` });
  importer = new ImportService(prisma);
  const migrations = join(process.cwd(), 'prisma/migrations');
  for (const entry of (await readdir(migrations, { withFileTypes: true })).filter(dir => dir.isDirectory()).map(dir => dir.name).sort()) {
    const migration = await readFile(join(migrations, entry, 'migration.sql'), 'utf8');
    for (const statement of migration.split(';').map(sql => sql.trim()).filter(Boolean)) {
      await prisma.$executeRawUnsafe(statement);
    }
  }
  for (const id of [source, target]) {
    await prisma.user.create({ data: { id, name: id, email: `${id}@example.test` } });
  }
});

after(async () => {
  await prisma?.$disconnect();
  if (directory) {
    for (const file of await readdir(directory)) await unlink(join(directory, file));
    await rmdir(directory);
  }
});

test('exports and reimports quoted titles, headers, multiline values, and reserved column names', async () => {
  const title = 'Produção, "semana"\r\n2';
  const headers = ['Assunto, "principal"', 'id', ' order '];
  const contents = ['Conferir "campos", vírgulas\r\n## linha de texto\n# observação', '  id externo  ', ''];
  const original = await prisma.database.create({
    data: {
      userId: source,
      title,
      properties: {
        create: headers.map((name, order) => ({ name, order, type: 'text' })),
      },
    },
    include: { properties: { orderBy: { order: 'asc' } } },
  });
  await prisma.row.create({
    data: {
      id: 'row-in-source',
      databaseId: original.id,
      order: 17,
      values: JSON.stringify(Object.fromEntries(original.properties.map((property, i) => [property.id, contents[i]]))),
    },
  });

  const exported = await new ExportService(prisma).exportAllAsCsv(source);
  assert.match(exported, /"Assunto, ""principal"""/);
  for (let i = 0; i < 2; i++) {
    const result = await importer.importFile(target, Buffer.from(exported), 'backup.csv', 'text/csv');
    assert.deepEqual(result, { success: true, counts: { databases: 1, rows: 1 }, errors: [] });
  }
  const restored = await prisma.database.findFirstOrThrow({
    where: { title, userId: target },
    include: { properties: { orderBy: { order: 'asc' } }, rows: true },
  });
  assert.deepEqual(restored.properties.map(property => property.name), headers);
  assert.equal(restored.rows.length, 1);
  const [row] = restored.rows;
  assert.notEqual(row.id, 'row-in-source');
  assert.equal(row.order, 17);
  assert.deepEqual(restored.properties.map(property => JSON.parse(row.values)[property.id]), contents);
  assert.equal(await prisma.row.count({ where: { databaseId: original.id } }), 1);
});

test('supports the historical section marker, BOM and CRLF without discarding column data', async () => {
  const csv = '\uFEFF# Zenith export — databases tabulares\r\n\r\n## Lista, legado\r\nid,order,"Nome, apelido"\r\nlegacy,1,"Luz, ""Lu"""\r\n';
  const result = await importer.importFile(target, Buffer.from(csv), 'legado.csv', 'text/csv');
  assert.deepEqual(result, { success: true, counts: { databases: 1, rows: 1 }, errors: [] });
  const restored = await prisma.database.findFirstOrThrow({
    where: { title: 'Lista, legado', userId: target },
    include: { properties: true, rows: true },
  });
  assert.equal(restored.properties[0].name, 'Nome, apelido');
  assert.equal(JSON.parse(restored.rows[0].values)[restored.properties[0].id], 'Luz, "Lu"');
});

test('malformed records cause a visible error before any section is written', async () => {
  const csv = '##,Descartar tudo\nid,order,Nome\nx,1,ok\n\n##,Inválido\nid,order,Nome\ny,2,"aberto';
  const result = await importer.importFile(target, Buffer.from(csv), 'truncado.csv', 'text/csv');
  assert.equal(result.success, false);
  assert.deepEqual(result.counts, {});
  assert.match(result.errors[0], /aspas sem fechar/);
  assert.equal(await prisma.database.count({ where: { title: 'Descartar tudo', userId: target } }), 0);
});

test('rolls back a failing section and reports successful sections separately', async () => {
  const csv = '##,Base válida\nid,order,Nome\nz,1,ok\n##,Base com ordem inválida\nid,order,Nome\nv,1,ok\nf,péssima,erro';
  const result = await importer.importFile(target, Buffer.from(csv), 'parcial.csv', 'text/csv');
  assert.equal(result.success, false);
  assert.deepEqual(result.counts, { databases: 1, rows: 1 });
  assert.equal(result.errors.length, 1);
  assert.equal(await prisma.database.count({ where: { title: 'Base com ordem inválida', userId: target } }), 0);
});

test('reimporting in the same base preserves existing typed values and refuses ambiguous edits', async () => {
  const title = 'Tipos da conta';
  const properties = [
    { name: 'Número', type: 'number', value: 42 },
    { name: 'Confirmado', type: 'checkbox', value: true },
    { name: 'Etiquetas', type: 'multi_select', value: ['azul', 'verde,escuro'] },
    { name: 'Relacionamento', type: 'relation', value: { id: 'rel-1' } },
  ];
  const database = await prisma.database.create({
    data: {
      userId: target,
      title,
      properties: {
        create: properties.map(({ name, type }, order) => ({ name, type, order })),
      },
    },
    include: { properties: { orderBy: { order: 'asc' } } },
  });
  const contents = Object.fromEntries(database.properties.map((property, i) => [property.id, properties[i].value]));
  const row = await prisma.row.create({
    data: { id: 'typed-row', databaseId: database.id, values: JSON.stringify(contents), order: 3 },
  });
  const exported = await new ExportService(prisma).exportAllAsCsv(target);
  const reimported = await importer.importFile(target, Buffer.from(exported), 'tipos.csv', 'text/csv');
  assert.equal(reimported.success, true);
  const modified = exported.replace('typed-row,3,42,', 'typed-row,3,43,');
  assert.notEqual(modified, exported);
  const rejected = await importer.importFile(target, Buffer.from(modified), 'tipos-editados.csv', 'text/csv');
  assert.equal(rejected.success, false);
  assert.match(rejected.errors[0], /células tipadas/);
  assert.deepEqual(JSON.parse((await prisma.row.findUniqueOrThrow({ where: { id: row.id } })).values), contents);
});


test('marks formula-like cells and preserves their literal values on reimport', async () => {
  const title = '=Base de exemplos';
  const column = '@Nome fictício';
  const cells = [
    '=HYPERLINK("https://example.invalid","Exemplo")',
    '+1+1',
    '-2',
    '@SUM(A1)',
    '\tEntrada',
    '\rEntrada',
    "'=A1",
    "''+1",
    "D'água",
    'vírgula, "aspas" e\nquebra de linha',
  ];
  const database = await prisma.database.create({
    data: {
      userId: source,
      title,
      properties: { create: { name: column, type: 'text' } },
    },
    include: { properties: true },
  });
  await prisma.row.createMany({
    data: cells.map((value, order) => ({
      id: order === 0 ? '=identificador' : `formula-fixture-${order}`,
      databaseId: database.id,
      order,
      values: JSON.stringify({ [database.properties[0].id]: value }),
    })),
  });

  const csv = await new ExportService(prisma).exportAllAsCsv(source);
  assert.ok(csv.includes("##,'=Base de exemplos\n"));
  assert.ok(csv.includes("id,order,'@Nome fictício\n"));
  assert.ok(csv.includes(`'=identificador,0,"'=HYPERLINK(""https://example.invalid"",""Exemplo"")"`));
  assert.ok(csv.includes("formula-fixture-1,1,'+1+1\n"));
  assert.ok(csv.includes('formula-fixture-2,2,-2\n'));
  assert.ok(csv.includes("formula-fixture-3,3,'@SUM(A1)\n"));
  assert.ok(csv.includes("formula-fixture-4,4,'\tEntrada\n"));
  assert.ok(csv.includes(`formula-fixture-5,5,"'\rEntrada"\n`));
  assert.ok(csv.includes("formula-fixture-6,6,''=A1\n"));
  assert.ok(csv.includes("formula-fixture-7,7,'''+1\n"));
  assert.ok(csv.includes("formula-fixture-8,8,D'água\n"));
  assert.ok(csv.includes('formula-fixture-9,9,"vírgula, ""aspas"" e\nquebra de linha"\n'));

  const result = await importer.importFile(target, Buffer.from(csv), 'protegido.csv', 'text/csv');
  assert.equal(result.success, true);
  const restored = await prisma.database.findFirstOrThrow({
    where: { userId: target, title },
    include: { properties: true, rows: { orderBy: { order: 'asc' } } },
  });
  assert.equal(restored.properties[0].name, column);
  assert.deepEqual(restored.rows.map(row => JSON.parse(row.values)[restored.properties[0].id]), cells);
});

test('keeps literal apostrophes in legacy CSV without a protection marker', async () => {
  const csv = "# Zenith export — databases tabulares\r\n## '=Legado\r\nid,order,'@Nome\r\nlegacy-prefix,1,'+literal\r\n";
  const result = await importer.importFile(target, Buffer.from(csv), 'legado.csv', 'text/csv');
  assert.equal(result.success, true);
  const restored = await prisma.database.findFirstOrThrow({
    where: { userId: target, title: "'=Legado" },
    include: { properties: true, rows: true },
  });
  assert.equal(restored.properties[0].name, "'@Nome");
  assert.equal(JSON.parse(restored.rows[0].values)[restored.properties[0].id], "'+literal");
});

test('duplicate source IDs reject the whole file before preview or writes, without exposing cells', async () => {
  const csv = Buffer.from('##,BaseA\nid,order,Notes\nunique,0,A\n##,BaseB\nid,order,Notes\nprivate-id,0,"one\ntwo"\n"private-id",1,Second');
  const before = await prisma.database.count();
  const preview = importer.previewFile(csv, 'test.csv', 'text/csv');
  assert.deepEqual(preview.counts, {});
  assert.equal(preview.errors.length, 1);
  assert.match(preview.errors[0], /Seção 2: ID repetido nos registros 1 e 2/);
  assert.doesNotMatch(preview.errors[0], /private-id|Second/);
  const result = await importer.importFile(target, csv, 'test.csv', 'text/csv');
  assert.deepEqual(result, { success: false, counts: {}, errors: preview.errors });
  assert.equal(await prisma.database.count(), before);
});

test('different bases can reuse source IDs and rows without IDs remain distinct', async () => {
  const csv = Buffer.from('##,Scoped1\nid,order,Notes\nrow1,0,A\n,1,B\n,2,C\n##,Scoped2\nid,order,Notes\nrow1,0,D');
  const result = await importer.importFile(target, csv, 'test.csv', 'text/csv');
  assert.deepEqual(result.errors, []);
  assert.equal(result.counts.rows, 4);
  const bases = await prisma.database.findMany({ where: { userId: target, title: { in: ['Scoped1','Scoped2'] } }, include: { rows: true }, orderBy: { title: 'asc' } });
  assert.deepEqual(bases.map(base => base.rows.length), [3, 1]);
});
