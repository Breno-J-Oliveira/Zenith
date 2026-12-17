import assert from 'node:assert/strict';
import { test } from 'node:test';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { UploadsService } from '../uploads/uploads.service';
import { UserSyncService } from './user-sync.service';
import { AccountClosureService, subjectHash } from './account-closure.service';
import type { NexusJwtPayload } from './jwks.service';
import type { ZenithAuthClient } from './zenith-auth-client';

test('encerramento exige senha e frase, isola anexos e bloqueia sincronização posterior', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zenith-closure-'));
  const db = new PrismaService({ datasourceUrl: 'file:' + join(dir, 'test.sqlite').replace(/\\/g, '/') });
  const old = process.env.UPLOADS_DIR;
  process.env.UPLOADS_DIR = dir;
  try {
    for (const migration of ['20260709181125_init', '20260711091030_add_chat_and_notifications', '20261212171200_dedupe_routine_notifications', '20261213000000_add_agent_proposals', '20261217090000_closed_account']) {
      const sql = await readFile(join('prisma/migrations', migration, 'migration.sql'), 'utf8');
      for (const statement of sql.split(';').map(value => value.trim()).filter(Boolean)) await db.$executeRawUnsafe(statement);
    }
    const sync = new UserSyncService(db);
    const payload = { sub: 'one', email: 'one@example.test' } as NexusJwtPayload;
    const owner = await sync.syncFromJwt(payload);
    await sync.syncFromJwt({ ...payload, sub: 'two', email: 'two@example.test' });
    const file = (id: string) => join(dir, subjectHash(id), 'test.txt');
    for (const userId of ['one', 'two']) {
      await mkdir(join(dir, subjectHash(userId)));
      await writeFile(file(userId), 'fiction');
      await db.chatThread.create({ data: { userId, messages: { create: { role: 'user', content: 'test' } } } });
      await db.notification.create({ data: { userId, title: 'Test', body: 'Test' } });
    }
    let revoked = false;
    const nexus = {
      client: {
        login: ({ password }: { password: string }) => {
          if (password !== 'fixture') throw new Error('invalid');
          return { accessToken: 'test', refreshToken: 'test' };
        },
        logout: () => { revoked = true; },
      },
      assertActiveSession: (_token: string, id: string) => assert.equal(id, 'one'),
    } as unknown as ZenithAuthClient;
    const service = new AccountClosureService(db, new UploadsService(), nexus);
    const confirmation = 'EXCLUIR ZENITH';
    await assert.rejects(service.close(owner, { password: 'fixture' }), BadRequestException);
    await assert.rejects(service.close(owner, { password: 'wrong', confirmation }), ForbiddenException);
    assert.equal(await db.user.count(), 2);
    assert.deepEqual(await service.close(owner, { password: 'fixture', confirmation }), { closed: true, cleanupPending: false });
    assert.ok(revoked);
    await assert.rejects(sync.syncFromJwt(payload), ForbiddenException);
    assert.equal(await db.user.count(), 1);
    assert.equal(await db.chatMessage.count(), 1);
    assert.equal(await db.notification.count(), 1);
    await assert.rejects(access(file('one')), { code: 'ENOENT' });
    await access(file('two'));
  } finally {
    if (old === undefined) delete process.env.UPLOADS_DIR;
    else process.env.UPLOADS_DIR = old;
    await db.$disconnect();
    await rm(dir, { recursive: true, force: true });
  }
});
