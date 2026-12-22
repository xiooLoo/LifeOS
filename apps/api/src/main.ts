import 'reflect-metadata';
import { loadAuthOptionsFromEnv } from './auth/auth.config.js';
import { createApiApp } from './app.js';
import { loadCoreOptionsFromEnv } from './core/core.config.js';

async function bootstrap(): Promise<void> {
  const port = Number(process.env.API_PORT ?? '3100');
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error('API_PORT must be a positive integer');
  }
  const host = process.env.API_HOST?.trim() || '127.0.0.1';

  const authOptions = loadAuthOptionsFromEnv(process.env);
  const coreOptions = loadCoreOptionsFromEnv(authOptions.pool, process.env);
  const app = await createApiApp(authOptions, coreOptions);
  await app.listen(port, host);
  console.log(`LifeOS API listening on http://${host}:${port}/api/v1`);
}

bootstrap().catch((error: unknown) => {
  console.error('LifeOS API failed to start:', error);
  process.exit(1);
});
