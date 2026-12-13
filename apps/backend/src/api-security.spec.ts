import assert from 'node:assert/strict';
import { AddressInfo } from 'node:net';
import { test } from 'node:test';
import {
  CanActivate, Controller, ExecutionContext, Get, HttpCode, Injectable, Module, Post,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { apiSecurityHeaders, apiThrottleOptions } from './api-security';

@Controller()
class FixtureController {
  @Get('uploads/:filename')
  download() { return { ok: true }; }

  @Post('uploads')
  @HttpCode(200)
  upload() { return { ok: true }; }

  @Post('ai/parse')
  @HttpCode(200)
  ai() { return { ok: true }; }

  @Get('chat/threads')
  chat() { return { ok: true }; }

  @Post('routines/:id/generate-tasks')
  @HttpCode(200)
  generate() { return { ok: true }; }

  @Get('routines')
  routines() { return { ok: true }; }

  @Get('ready')
  ready() { return { ok: true }; }
}

@Injectable()
class FixtureAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const id = request.header('x-fixture-account');
    if (id) request.zenithUser = { id };
    return true;
  }
}

@Module({
  imports: [ThrottlerModule.forRoot(apiThrottleOptions(new ConfigService({
    RATE_LIMIT_UPLOADS_REQUESTS: '2',
    RATE_LIMIT_AI_REQUESTS: '1',
    RATE_LIMIT_CHAT_REQUESTS: '1',
    RATE_LIMIT_ROUTINE_GENERATION_REQUESTS: '1',
  })))],
  controllers: [FixtureController],
  providers: [
    { provide: APP_GUARD, useClass: FixtureAuthGuard },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
class FixtureModule {}

test('limits only selected route families and isolates account and IP buckets', async () => {
  const app = await NestFactory.create(FixtureModule, { logger: false });
  app.use(apiSecurityHeaders(false));
  try {
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    const request = (path: string, method = 'GET', account: string | null = 'account-a') =>
      fetch(`http://127.0.0.1:${port}${path}`, { method, headers: account ? { 'x-fixture-account': account } : {} });

    const first = await request('/uploads/file-a');
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(first.headers.get('cross-origin-resource-policy'), 'cross-origin');
    assert.match(first.headers.get('content-security-policy') ?? '', /default-src 'none'/);
    assert.equal(first.headers.get('strict-transport-security'), null);

    assert.equal((await request('/uploads', 'POST')).status, 200);
    const rejected = await request('/uploads/file-b');
    assert.equal(rejected.status, 429);
    assert.ok(Number(rejected.headers.get('retry-after-uploads')) > 0);
    assert.equal((await request('/uploads/file-b', 'GET', 'account-b')).status, 200);

    assert.equal((await request('/Ai/parse/', 'POST')).status, 200);
    assert.equal((await request('/ai/parse', 'POST')).status, 429);
    assert.equal((await request('/chat/threads')).status, 200);
    assert.equal((await request('/chat/threads')).status, 429);
    assert.equal((await request('/routines/one/generate-tasks', 'POST')).status, 200);
    assert.equal((await request('/routines/two/generate-tasks', 'POST')).status, 429);

    for (let attempt = 0; attempt < 3; attempt++) {
      assert.equal((await request('/routines')).status, 200);
      assert.equal((await request('/ready')).status, 200);
    }

    assert.equal((await request('/ai/parse', 'POST', null)).status, 200);
    assert.equal((await request('/ai/parse', 'POST', null)).status, 429);
  } finally {
    await app.close();
  }
});
