import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { PrismaService } from '../prisma.service';
import { ExportService } from './export.service';
import { ImportService } from './import.service';
import { PAGE_EXPORT_VERSION } from './zenith-page-transfer';

const source = 'page-source';
const target = 'page-target';
let directory: string;
let prisma: PrismaService;
let importer: ImportService;
let exporter: ExportService;

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'zenith-page-transfer-'));
  prisma = new PrismaService({ datasourceUrl: 'file:' + join(directory, 'fixture.db').replace(/\\/g, '/') });
  importer = new ImportService(prisma);
  exporter = new ExportService(prisma);

  const migrations = join(process.cwd(), 'prisma/migrations');
  for (const entry of (await readdir(migrations, { withFileTypes: true })).filter(dir => dir.isDirectory()).map(dir => dir.name).sort()) {
    const migration = await readFile(join(migrations, entry, 'migration.sql'), 'utf8');
    for (const statement of migration.split(';').map(sql => sql.trim()).filter(Boolean)) {
      await prisma.$executeRawUnsafe(statement);
    }
  }
  for (const id of [source, target]) {
    await prisma.user.create({ data: { id, name: id, email: id + '@example.test' } });
  }
});

after(async () => {
  await prisma?.$disconnect();
  if (directory) {
    for (const file of await readdir(directory)) await unlink(join(directory, file));
    await rmdir(directory);
  }
});

test('restores private page copies and safe blocks with the correct tree and order', async () => {
  const unrelated = await prisma.page.create({ data: { userId: target, title: 'Subpágina' } });
  const root = await prisma.page.create({
    data: { userId: source, title: 'Raiz', icon: 'tree', parentId: unrelated.id },
  });
  const branch = await prisma.page.create({
    data: { userId: source, title: 'Pasta', parentId: root.id },
  });
  const leaf = await prisma.page.create({
    data: {
      userId: source,
      title: 'Subpágina',
      parentId: branch.id,
      blocks: { create: [
        { type: 'todo', order: 7, content: JSON.stringify({ text: 'Feito', checked: true }) },
        { type: 'text', order: 2, content: JSON.stringify({ text: 'Linha um\nLinha dois, com "aspas".' }) },
        { type: 'image', order: 8, content: JSON.stringify({ url: '/uploads/foto-privada' }) },
        { type: 'task_ref', order: 9, content: JSON.stringify({ taskId: 'referencia-privada' }) },
        { type: 'divider', order: 11, content: '{}' },
      ] },
    },
  });
  const exported = await exporter.exportAllAsJson(source);
  assert.equal(exported.version, PAGE_EXPORT_VERSION);
  const exportedLeaf = exported.data.pages.find(page => page.id === leaf.id);
  const exportedRoot = exported.data.pages.find(page => page.id === root.id);
  assert.ok(exportedLeaf && exportedRoot);
  assert.equal(exportedRoot.parentId, null);
  assert.equal(exportedRoot.omittedParent, true);
  assert.equal(exportedLeaf.omittedBlocks, 2);
  assert.ok(!JSON.stringify(exported.data.pages).includes('referencia-privada'));
  assert.ok(!JSON.stringify(exported.data.pages).includes(unrelated.id));

  const input = Buffer.from(JSON.stringify(exported));
  const preview = importer.previewFile(input, 'export.json', 'application/json');
  assert.deepEqual(preview, {
    format: 'json',
    counts: { goals: 0, tasks: 0, routines: 0, appointments: 0, pages: 3, blocks: 3 },
    ignored: ['pageLinks', 'pageBlocks'],
    errors: [],
  });
  assert.equal(await prisma.page.count({ where: { userId: target } }), 1);

  assert.deepEqual(await importer.importFile(target, input, 'export.json', 'application/json'), {
    success: true,
    counts: { pages: 3, blocks: 3 },
    errors: [],
  });

  const restoredRoot = await prisma.page.findFirstOrThrow({ where: { userId: target, title: 'Raiz' } });
  const restoredBranch = await prisma.page.findFirstOrThrow({ where: { userId: target, parentId: restoredRoot.id } });
  const restoredLeaf = await prisma.page.findFirstOrThrow({
    where: { userId: target, parentId: restoredBranch.id },
    include: { blocks: { orderBy: { order: 'asc' } } },
  });
  assert.equal(restoredRoot.parentId, null);
  assert.equal(restoredRoot.icon, 'tree');
  assert.equal(restoredBranch.title, 'Pasta');
  assert.equal(restoredLeaf.title, 'Subpágina');
  assert.notEqual(restoredLeaf.id, leaf.id);
  assert.deepEqual(restoredLeaf.blocks.map(block => [block.type, JSON.parse(block.content)]), [
    ['text', { text: 'Linha um\nLinha dois, com "aspas".' }],
    ['todo', { text: 'Feito', checked: true }],
    ['divider', {}],
  ]);
  assert.equal(await prisma.block.count({ where: { pageId: leaf.id } }), 5);

  await prisma.page.update({ where: { id: restoredLeaf.id }, data: { title: 'Editada no destino' } });
  assert.deepEqual(await importer.importFile(target, input, 'export.json', 'application/json'), {
    success: true,
    counts: { pages: 0, blocks: 0 },
    errors: [],
  });
  assert.equal(await prisma.page.count({ where: { userId: target } }), 4);
  assert.equal((await prisma.page.findUniqueOrThrow({ where: { id: restoredLeaf.id } })).title, 'Editada no destino');
});

test('rejects cycles, missing parents and malformed blocks before import writes', async () => {
  for (const pages of [
    [{ id: 'p1', parentId: 'p2' }, { id: 'p2', parentId: 'p1' }],
    [{ id: 'p1', parentId: 'not-in-file' }],
    [{ id: 'p1', blocks: [{ type: 'todo', order: 0, content: { text: 'Inválido', checked: 'yes' } }] }],
  ]) {
    const input = Buffer.from(JSON.stringify({
      version: PAGE_EXPORT_VERSION,
      data: { pages, tasks: [{ id: 'should-not-be-inserted', title: 'Sem gravação' }] },
    }));
    const preview = importer.previewFile(input, 'export.json', '');
    assert.equal(preview.errors.length, 1);
    const result = await importer.importFile(target, input, 'export.json', '');
    assert.deepEqual(result, { success: false, counts: {}, errors: preview.errors });
    assert.equal(await prisma.task.count({ where: { id: 'should-not-be-inserted' } }), 0);
  }
});

test('rolls back the entire page set if any destination cannot be created', async () => {
  const digest = createHash('sha256').update(JSON.stringify([target, 'conflicting-child'])).digest('hex');
  await prisma.page.create({ data: { userId: source, id: 'imported_' + digest, title: 'Página alheia' } });
  const input = Buffer.from(JSON.stringify({
    version: PAGE_EXPORT_VERSION,
    data: { pages: [
      { id: 'new-root', title: 'Isto deve ser revertido' },
      { id: 'conflicting-child', parentId: 'new-root' },
    ] },
  }));
  const result = await importer.importFile(target, input, 'export.json', '');
  assert.equal(result.success, false);
  assert.match(result.errors[0], /Nenhuma página desse conjunto foi gravada/);
  assert.equal(await prisma.page.count({ where: { userId: target, title: 'Isto deve ser revertido' } }), 0);
  assert.equal((await prisma.page.findUniqueOrThrow({ where: { id: 'imported_' + digest } })).userId, source);
});

test('preserves the unversioned and 1.0.0 metadata-only format', async () => {
  for (const version of [undefined, '1.0.0']) {
    const input = Buffer.from(JSON.stringify({
      version,
      data: { pages: [{ id: 'legacy-page', title: 'Legado', icon: 'star', parentId: 'missing' }] },
    }));
    const preview = importer.previewFile(input, 'export.json', '');
    assert.deepEqual(preview.ignored, ['pageLinks']);
    assert.deepEqual(await importer.importFile(target, input, 'export.json', ''), {
      success: true,
      counts: { pages: 1 },
      errors: [],
    });
  }
  const page = await prisma.page.findUniqueOrThrow({ where: { id: 'legacy-page' } });
  assert.equal(page.parentId, null);
  assert.equal(page.icon, 'star');
});
