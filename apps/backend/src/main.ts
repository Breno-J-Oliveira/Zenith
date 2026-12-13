import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { apiSecurityHeaders } from './api-security';
import { webCorsOrigins } from './cors-origins';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.use(apiSecurityHeaders(process.env.NODE_ENV === 'production'));
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    exceptionFactory: (failures) => {
      const errors = failures.map(({ property, constraints }) => ({
        field: property,
        messages: constraints?.whitelistValidation
          ? ['Campo não permitido.']
          : Object.values(constraints ?? {}),
      }));
      return new BadRequestException({
        statusCode: 400,
        message: errors.flatMap(({ messages }) => messages),
        errors,
      });
    },
  }));
  app.enableCors({
    origin: webCorsOrigins(process.env.CORS_ORIGINS, process.env.NODE_ENV === 'production'),
  });
  const port = Number(process.env.PORT ?? 3002);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT deve ser um número inteiro entre 1 e 65535.');
  }
  await app.listen(port, process.env.HOST ?? '127.0.0.1');
  console.log(`Backend running on port ${port}`);
}
bootstrap();
