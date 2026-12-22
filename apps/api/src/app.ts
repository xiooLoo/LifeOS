import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module.js';
import type { AuthOptions } from './auth/auth.config.js';
import { ApiExceptionFilter } from './common/api-response.js';
import type { CoreOptions } from './core/core.config.js';

/**
 * Build and initialize the API application without binding a network port.
 * Used by main.ts (listen) and by integration tests (Fastify inject).
 */
export async function createApiApp(
  auth: AuthOptions,
  core?: CoreOptions,
): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register({ auth, ...(core === undefined ? {} : { core }) }),
    new FastifyAdapter({ logger: false, bodyLimit: 12 * 1024 * 1024 }),
  );
  app.setGlobalPrefix('api/v1');
  app.useGlobalFilters(new ApiExceptionFilter());
  await app.init();
  return app;
}
