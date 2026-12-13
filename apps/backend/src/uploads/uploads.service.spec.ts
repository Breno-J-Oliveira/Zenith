import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { UploadsService } from './uploads.service';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN5kAAAAASUVORK5CYII=', 'base64');
const owner = 'upload-test-owner';
const visitor = 'upload-test-visitor';

function serviceWith(dir: string | undefined, limits?: { bytes?: number; files?: number }, production = false) {
  const previous = {
    UPLOADS_DIR: process.env.UPLOADS_DIR,
    UPLOADS_MAX_BYTES: process.env.UPLOADS_MAX_BYTES,
    UPLOADS_MAX_FILES: process.env.UPLOADS_MAX_FILES,
    NODE_ENV: process.env.NODE_ENV,
  };
  function setEnvironment(config: Record<string, string | undefined>) {
    for (const [key, value] of Object.entries(config)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  setEnvironment({
    UPLOADS_DIR: dir,
    UPLOADS_MAX_BYTES: limits?.bytes?.toString(),
    UPLOADS_MAX_FILES: limits?.files?.toString(),
    NODE_ENV: production ? 'production' : 'test',
  });
  try {
    return new UploadsService();
  } finally {
    setEnvironment(previous);
  }
}

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'zenith-upload-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('exige configuração absoluta em produção e limites inteiros positivos', () => {
  assert.throws(() => serviceWith(undefined, undefined, true), /UPLOADS_DIR é obrigatório/);
  assert.throws(() => serviceWith('uploads'), /caminho absoluto/);
  assert.throws(() => serviceWith(tmpdir(), { files: 0 }), /UPLOADS_MAX_FILES/);
  assert.throws(() => serviceWith(tmpdir(), { bytes: 1.5 }), /UPLOADS_MAX_BYTES/);
});

test('rejeita HTML, SVG e assinatura falsa apesar de nome e MIME PNG', async (t) => {
  const service = serviceWith(await fixture(t));
  for (const data of [
    Buffer.from('<html><h1>Arquivo de teste</h1></html>'),
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
    Buffer.from('89504e470d0a1a00', 'hex'),
  ]) {
    await assert.rejects(service.saveFile(owner, data, 'arquivo.png', 'image/png'), { status: 400 });
  }
});

test('detecta extensão e MIME por conteúdo, sem expor uploads a outra conta', async (t) => {
  const service = serviceWith(await fixture(t));
  const fixtures = [
    { contents: png, extension: 'png', mimeType: 'image/png' },
    { contents: Buffer.from('ffd8ffe000104a46494600', 'hex'), extension: 'jpg', mimeType: 'image/jpeg' },
    { contents: Buffer.from('GIF89a'), extension: 'gif', mimeType: 'image/gif' },
    { contents: Buffer.from('524946460400000057454250', 'hex'), extension: 'webp', mimeType: 'image/webp' },
    { contents: Buffer.from('%PDF-1.7'), extension: 'pdf', mimeType: 'application/pdf' },
  ];
  for (const { contents, extension, mimeType } of fixtures) {
    const saved = await service.saveFile(owner, contents, 'metadados.html', 'text/html');
    assert.ok(saved.filename.endsWith(`.${extension}`));
    assert.equal(saved.mimeType, mimeType);
    assert.equal(saved.url, `/uploads/${saved.filename}`);
    assert.deepEqual(await service.readFile(owner, saved.filename), { buffer: contents, mimeType });
    await assert.rejects(service.readFile(visitor, saved.filename), { status: 404 });
  }
});

test('lê uploads legados válidos pelo nome armazenado e recusa SVG legado', async (t) => {
  const dir = await fixture(t);
  const service = serviceWith(dir);
  const contents = join(dir, createHash('sha256').update(owner).digest('hex'));
  await mkdir(contents);
  await writeFile(join(contents, '1700000000000-0102030405060708.bin'), png);
  await writeFile(join(contents, '1700000000000-1122334455667788.svg'), '<svg/>');

  assert.deepEqual(await service.readFile(owner, '1700000000000-0102030405060708.bin'), {
    buffer: png, mimeType: 'image/png',
  });
  await assert.rejects(service.readFile(owner, '1700000000000-1122334455667788.svg'), { status: 404 });
});

test('a cota de quantidade vale entre instâncias e a limpeza se restringe à conta', async (t) => {
  const dir = await fixture(t);
  const first = serviceWith(dir, { files: 1 });
  const second = serviceWith(dir, { files: 1 });
  const results = await Promise.allSettled([first, second].map(service => service.saveFile(owner, png, 'foto.png', 'image/png')));
  const saved = results.filter(item => item.status === 'fulfilled');
  const rejected = results.filter(item => item.status === 'rejected');
  assert.equal(saved.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.status, 413);

  const other = await first.saveFile(visitor, png, 'foto.png', 'image/png');
  await first.removeAccountFiles(owner);
  await first.removeAccountFiles(owner);
  await assert.rejects(second.readFile(owner, saved[0].value.filename), { status: 404 });
  assert.deepEqual(await second.readFile(visitor, other.filename), { buffer: png, mimeType: 'image/png' });
  await first.saveFile(owner, png, 'foto.png', 'image/png');
});

test('a cota cumulativa de bytes aceita o limite exato e rejeita o próximo arquivo', async (t) => {
  const service = serviceWith(await fixture(t), { bytes: png.length * 2 });
  await service.saveFile(owner, png, 'foto.png', 'image/png');
  await service.saveFile(owner, png, 'foto.png', 'image/png');
  await assert.rejects(service.saveFile(owner, png, 'foto.png', 'image/png'), { status: 413 });
});
