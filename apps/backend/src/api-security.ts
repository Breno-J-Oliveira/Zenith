import { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerModuleOptions } from '@nestjs/throttler';
import { Request } from 'express';
import helmet from 'helmet';

type AccountRequest = Request & { zenithUser?: { id: string } };

const routeLimits = [
  { name: 'uploads', matches: /^\/uploads(?:\/|$)/, limit: 120 },
  { name: 'ai', matches: /^\/ai(?:\/|$)/, limit: 20 },
  { name: 'chat', matches: /^\/chat(?:\/|$)/, limit: 120 },
  { name: 'routineGeneration', matches: /^\/routines\/[^/]+\/generate-tasks\/?$/, limit: 30 },
] as const;

const envNames = {
  uploads: 'UPLOADS',
  ai: 'AI',
  chat: 'CHAT',
  routineGeneration: 'ROUTINE_GENERATION',
} as const;

function integerConfig(config: ConfigService, key: string, fallback: number): number {
  const raw = config.get<string>(key);
  if (raw === undefined) return fallback;
  const number = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isInteger(number) || number < 1 || number > 2_147_483_647) {
    throw new Error(`${key} deve ser um inteiro positivo de até 2147483647.`);
  }
  return number;
}

export function apiThrottleOptions(config: ConfigService): ThrottlerModuleOptions {
  return {
    throttlers: routeLimits.map(({ name, matches, limit }) => {
      const prefix = `RATE_LIMIT_${envNames[name]}`;
      return {
        name,
        limit: integerConfig(config, `${prefix}_REQUESTS`, limit),
        ttl: integerConfig(config, `${prefix}_WINDOW_MS`, 60_000),
        skipIf(context: ExecutionContext) {
          const request = context.switchToHttp().getRequest<Request>();
          const route: unknown = request.route?.path;
          return typeof route !== 'string' || !matches.test(route);
        },
      };
    }),
    getTracker(request: AccountRequest): Promise<string> {
      const tracker = request.zenithUser?.id
        ? `account:${request.zenithUser.id}`
        : `ip:${request.ip ?? request.socket.remoteAddress ?? 'unknown'}`;
      return Promise.resolve(tracker);
    },
    // Share the budget within a route family, including different resource IDs.
    generateKey: (_context, tracker, name) => JSON.stringify([name, tracker]),
  };
}

export function apiSecurityHeaders(production: boolean) {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], sandbox: [] },
    },
    // The web client and API can use distinct origins. CORS still controls browser reads.
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    strictTransportSecurity: production,
  });
}
