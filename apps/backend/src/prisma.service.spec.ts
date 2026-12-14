import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MOCK_USER_ID, PrismaService } from './prisma.service';

async function runStartup(nodeEnv: string, testBackend: string | undefined, existing = false) {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousTestBackend = process.env.ZENITH_TEST_BACKEND;
  const calls: string[] = [];
  const prisma = {
    $connect: async () => { calls.push('connect'); },
    user: {
      findUnique: async ({ where: { id } }: { where: { id: string } }) => {
        calls.push(`find:${id}`);
        return existing ? { id } : null;
      },
      create: async ({ data: { id } }: { data: { id: string } }) => {
        calls.push(`create:${id}`);
        return { id };
      },
    },
    logger: { log: () => undefined },
  } as unknown as PrismaService;

  process.env.NODE_ENV = nodeEnv;
  if (testBackend === undefined) delete process.env.ZENITH_TEST_BACKEND;
  else process.env.ZENITH_TEST_BACKEND = testBackend;
  try {
    await PrismaService.prototype.onModuleInit.call(prisma);
    return calls;
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousTestBackend === undefined) delete process.env.ZENITH_TEST_BACKEND;
    else process.env.ZENITH_TEST_BACKEND = previousTestBackend;
  }
}

test('produção conecta sem consultar nem criar a conta de demonstração', async () => {
  assert.deepEqual(await runStartup('production', 'false'), ['connect']);
});

test('a fixture isolada conecta sem consultar nem criar a conta de demonstração', async () => {
  assert.deepEqual(await runStartup('development', 'true'), ['connect']);
});

test('em desenvolvimento, cria a conta de demonstração apenas quando ausente', async () => {
  assert.deepEqual(await runStartup('development', undefined), ['connect', `find:${MOCK_USER_ID}`, `create:${MOCK_USER_ID}`]);
  assert.deepEqual(await runStartup('development', 'false', true), ['connect', `find:${MOCK_USER_ID}`]);
});
