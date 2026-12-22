import 'reflect-metadata';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createApiApp } from '../../apps/api/src/app.ts';
import { PosixStorageAdapter } from '../../packages/storage/src/posix-adapter.ts';

const APP_URL = process.env.LIFEOS_TEST_APP_URL;

if (!APP_URL) {
  throw new Error('LIFEOS_TEST_APP_URL is required.');
}

const appPool = new Pool({
  connectionString: APP_URL,
  max: 2,
  application_name: 'lifeos_wbr1_health_api',
});

let storageRoot = '';
let badStorageRoot = '';

type ReadinessBody = {
  status: 'ready' | 'not_ready';
  checks: {
    process: 'ok';
    database: 'ok' | 'unavailable';
    storage: 'ok' | 'unavailable';
  };
};

beforeAll(async () => {
  storageRoot = await mkdtemp(path.join(tmpdir(), 'lifeos-wbr1-health-ok-'));
  const badDir = await mkdtemp(path.join(tmpdir(), 'lifeos-wbr1-health-bad-'));
  badStorageRoot = path.join(badDir, 'not-a-directory');
  await writeFile(badStorageRoot, 'this path is a regular file, not a directory', 'utf8');
});

afterAll(async () => {
  await appPool.end();
  await rm(storageRoot, { recursive: true, force: true });
  await rm(path.dirname(badStorageRoot), { recursive: true, force: true });
});

function inject(app: NestFastifyApplication, url: string) {
  return app.getHttpAdapter().getInstance().inject({ method: 'GET', url });
}

describe('health readiness reflects real dependencies', () => {
  it('H01: reports ready with 200 when database and storage are both usable', async () => {
    const app = await createApiApp(
      { pool: appPool, cookieSecure: true, sessionTtlSeconds: 3600 },
      {
        pool: appPool,
        storage: new PosixStorageAdapter({ rootDir: storageRoot }),
        maxUploadBytes: 5 * 1024 * 1024,
      },
    );
    try {
      const live = await inject(app, '/api/v1/health/live');
      expect(live.statusCode).toBe(200);
      expect(live.json()).toEqual({ status: 'ok', service: 'lifeos-api' });

      const ready = await inject(app, '/api/v1/health/ready');
      expect(ready.statusCode).toBe(200);
      expect(ready.json()).toEqual({
        status: 'ready',
        checks: { process: 'ok', database: 'ok', storage: 'ok' },
      } satisfies ReadinessBody);
    } finally {
      await app.close();
    }
  });

  it('H02: reports 503 not_ready when the database is unavailable', async () => {
    const deadPool = new Pool({
      connectionString: APP_URL,
      connectionTimeoutMillis: 100,
      max: 1,
    });
    await deadPool.end();

    const app = await createApiApp(
      { pool: deadPool, cookieSecure: true, sessionTtlSeconds: 3600 },
      {
        pool: deadPool,
        storage: new PosixStorageAdapter({ rootDir: storageRoot }),
        maxUploadBytes: 5 * 1024 * 1024,
      },
    );
    try {
      const ready = await inject(app, '/api/v1/health/ready');
      expect(ready.statusCode).toBe(503);
      expect(ready.json()).toEqual({
        status: 'not_ready',
        checks: { process: 'ok', database: 'unavailable', storage: 'ok' },
      } satisfies ReadinessBody);

      const live = await inject(app, '/api/v1/health/live');
      expect(live.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('H03: reports 503 not_ready when storage is unusable or not configured', async () => {
    const badRoot = await mkdtemp(path.join(tmpdir(), 'lifeos-wbr1-health-root-'));
    try {
      await writeFile(
        path.join(badRoot, 'root-is-a-file'),
        'this path is a regular file, not a directory',
        'utf8',
      );
      const app = await createApiApp(
        { pool: appPool, cookieSecure: true, sessionTtlSeconds: 3600 },
        {
          pool: appPool,
          storage: new PosixStorageAdapter({ rootDir: path.join(badRoot, 'root-is-a-file') }),
          maxUploadBytes: 5 * 1024 * 1024,
        },
      );
      try {
        const ready = await inject(app, '/api/v1/health/ready');
        expect(ready.statusCode).toBe(503);
        expect(ready.json()).toEqual({
          status: 'not_ready',
          checks: { process: 'ok', database: 'ok', storage: 'unavailable' },
        } satisfies ReadinessBody);
      } finally {
        await app.close();
      }
    } finally {
      await rm(badRoot, { recursive: true, force: true });
    }

    // Without a configured vault (core disabled) readiness must not claim ready.
    const noCoreApp = await createApiApp({
      pool: appPool,
      cookieSecure: true,
      sessionTtlSeconds: 3600,
    });
    try {
      const ready = await inject(noCoreApp, '/api/v1/health/ready');
      expect(ready.statusCode).toBe(503);
      expect(ready.json()).toEqual({
        status: 'not_ready',
        checks: { process: 'ok', database: 'ok', storage: 'unavailable' },
      } satisfies ReadinessBody);
    } finally {
      await noCoreApp.close();
    }
  });
});
