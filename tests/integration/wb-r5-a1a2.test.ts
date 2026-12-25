import 'reflect-metadata';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createApiApp } from '../../apps/api/src/app.ts';
import { bootstrapOwner } from '../../packages/database/src/auth-repository.ts';
import { hashPassword } from '../../packages/database/src/credential.ts';
import { withTransaction } from '../../packages/database/src/iam-repository.ts';
import { PosixStorageAdapter } from '../../packages/storage/src/posix-adapter.ts';
import { resetTestDatabase } from './helpers/test-db-guard.ts';

const APP_URL = process.env.LIFEOS_TEST_APP_URL;
const MIGRATOR_URL = process.env.LIFEOS_TEST_MIGRATOR_URL;

if (!APP_URL || !MIGRATOR_URL) {
  throw new Error('LIFEOS_TEST_APP_URL and LIFEOS_TEST_MIGRATOR_URL are required.');
}

const appPool = new Pool({
  connectionString: APP_URL,
  max: 4,
  application_name: 'lifeos_w5_a1a2',
});
const migratorPool = new Pool({
  connectionString: MIGRATOR_URL,
  max: 4,
  application_name: 'lifeos_w5_a1a2_migrator',
});

const PASSWORD = 'correct horse battery staple';
let passwordHash = '';
let storageRoot = '';
let app: NestFastifyApplication;

type AuthContext = { cookie: string; csrf: string };

beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD);
  storageRoot = await mkdtemp(path.join(tmpdir(), 'lifeos-w5-a1a2-'));
});

afterAll(async () => {
  await appPool.end();
  await migratorPool.end();
  await rm(storageRoot, { recursive: true, force: true });
});

beforeEach(async () => {
  await resetTestDatabase(migratorPool, 'ALL');
  await withTransaction(migratorPool, (client) =>
    bootstrapOwner(client, {
      loginName: 'owner',
      passwordHash,
      displayName: 'Owner',
      workspaceName: 'Personal',
      workspaceType: 'PERSONAL',
    }),
  );
  app = await createApiApp(
    { pool: appPool, cookieSecure: true, sessionTtlSeconds: 3600 },
    {
      pool: appPool,
      storage: new PosixStorageAdapter({ rootDir: storageRoot }),
      maxUploadBytes: 5 * 1024 * 1024,
    },
  );
});

afterEach(async () => {
  await app.close();
  await resetTestDatabase(migratorPool, 'ALL');
});

function headerValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) {
    return value[0] ?? '';
  }
  return value ?? '';
}

function injectRequest(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  options: { headers?: Record<string, string>; payload?: Record<string, unknown> } = {},
) {
  const http = app.getHttpAdapter().getInstance();
  return http.inject({
    method,
    url,
    ...(options.headers === undefined ? {} : { headers: options.headers }),
    ...(options.payload === undefined ? {} : { payload: options.payload }),
  });
}

async function authenticate(): Promise<AuthContext> {
  const response = await injectRequest('POST', '/api/v1/auth/login', {
    payload: { loginName: 'owner', password: PASSWORD },
  });
  expect(response.statusCode).toBe(200);
  const body = response.json() as { data: { csrfToken: string } };
  const setCookie = headerValue(response.headers['set-cookie']);
  const token = setCookie.slice('lifeos_session='.length).split(';')[0] ?? '';
  return { cookie: `lifeos_session=${token}`, csrf: body.data.csrfToken };
}

function authed(auth: AuthContext, headers: Record<string, string> = {}): Record<string, string> {
  return { cookie: auth.cookie, 'x-csrf-token': auth.csrf, ...headers };
}

function dataOf<T>(response: { json: () => unknown }): T {
  return (response.json() as { data: T }).data;
}

describe('WB-R5 A1/A2: dashboard cards and inbox review flow', () => {
  it('A1: dashboard exposes pendingReviewCount and lastExportAt', async () => {
    const auth = await authenticate();
    const initial = dataOf<{
      pendingReviewCount: number;
      lastExportAt: string | null;
    }>(await injectRequest('GET', '/api/v1/dashboard', { headers: authed(auth) }));
    expect(initial.pendingReviewCount).toBe(0);
    expect(initial.lastExportAt).toBeNull();

    for (const key of ['a1-item-1', 'a1-item-2']) {
      const created = await injectRequest('POST', '/api/v1/inbox-items', {
        headers: authed(auth, { 'idempotency-key': key }),
        payload: { inputType: 'TEXT', textContent: '待审核内容', sourceId: 'nas-import' },
      });
      expect(created.statusCode).toBe(200);
    }

    const afterImport = dataOf<{ pendingReviewCount: number }>(
      await injectRequest('GET', '/api/v1/dashboard', { headers: authed(auth) }),
    );
    expect(afterImport.pendingReviewCount).toBe(2);

    const exported = await injectRequest('POST', '/api/v1/export', {
      headers: authed(auth),
      payload: { includeOriginals: false, confirmed: true },
    });
    expect(exported.statusCode).toBe(200);

    const afterExport = dataOf<{ lastExportAt: string | null }>(
      await injectRequest('GET', '/api/v1/dashboard', { headers: authed(auth) }),
    );
    expect(afterExport.lastExportAt).not.toBeNull();
  });

  it('A2: accepting an inbox item creates an entry and records an audit event', async () => {
    const auth = await authenticate();
    const created = await injectRequest('POST', '/api/v1/inbox-items', {
      headers: authed(auth, { 'idempotency-key': 'a2-accept-1' }),
      payload: {
        inputType: 'TEXT',
        textContent: '2026 年秋，整理家庭相册',
        sourceId: 'nas-import',
      },
    });
    expect(created.statusCode).toBe(200);
    const { id } = dataOf<{ id: string; created: boolean }>(created);
    expect(id).not.toBe('');

    const listed = dataOf<{ id: string; status: string; sourceId: string | null }[]>(
      await injectRequest('GET', '/api/v1/inbox-items', { headers: authed(auth) }),
    );
    expect(listed).toHaveLength(1);
    expect(listed[0]?.status).toBe('RECEIVED');
    expect(listed[0]?.sourceId).toBe('nas-import');

    const reviewed = await injectRequest('POST', `/api/v1/inbox-items/${id}/review`, {
      headers: authed(auth),
      payload: {
        decision: 'ACCEPT',
        title: '整理家庭相册',
        body: '2026 年秋，整理家庭相册',
        date: '2026 年秋',
        sensitivity: 2,
      },
    });
    expect(reviewed.statusCode).toBe(200);
    const result = dataOf<{
      id: string;
      status: string;
      reviewedAt: string | null;
      entryId: string;
    }>(reviewed);
    expect(result.status).toBe('ACCEPTED');
    expect(result.reviewedAt).not.toBeNull();
    expect(result.entryId).not.toBe('');

    const entries = dataOf<{ items: { id: string; title: string }[] }>(
      await injectRequest('GET', '/api/v1/entries?status=INBOX', { headers: authed(auth) }),
    );
    expect(entries.items.some((entry) => entry.id === result.entryId)).toBe(true);
    expect(entries.items.find((entry) => entry.id === result.entryId)?.title).toBe('整理家庭相册');

    const audit = dataOf<{ action: string; resourceId: string | null }[]>(
      await injectRequest('GET', '/api/v1/audit?limit=50', { headers: authed(auth) }),
    );
    expect(
      audit.some((event) => event.action === 'INBOX_ITEM_REVIEW' && event.resourceId === id),
    ).toBe(true);

    const duplicate = await injectRequest('POST', `/api/v1/inbox-items/${id}/review`, {
      headers: authed(auth),
      payload: { decision: 'REJECT' },
    });
    expect(duplicate.statusCode).toBe(409);

    const dashboard = dataOf<{ pendingReviewCount: number }>(
      await injectRequest('GET', '/api/v1/dashboard', { headers: authed(auth) }),
    );
    expect(dashboard.pendingReviewCount).toBe(0);
  });

  it('A2: rejecting an inbox item creates no entry and rejects invalid requests', async () => {
    const auth = await authenticate();
    const created = await injectRequest('POST', '/api/v1/inbox-items', {
      headers: authed(auth, { 'idempotency-key': 'a2-reject-1' }),
      payload: { inputType: 'LINK', textContent: 'https://example.com/note', sourceId: 'reader' },
    });
    const { id } = dataOf<{ id: string }>(created);

    const reviewed = await injectRequest('POST', `/api/v1/inbox-items/${id}/review`, {
      headers: authed(auth),
      payload: { decision: 'REJECT' },
    });
    expect(reviewed.statusCode).toBe(200);
    expect(dataOf<{ status: string; entryId?: string }>(reviewed).status).toBe('REJECTED');
    expect(dataOf<{ entryId?: string }>(reviewed).entryId).toBeUndefined();

    const entries = dataOf<{ items: unknown[] }>(
      await injectRequest('GET', '/api/v1/entries', { headers: authed(auth) }),
    );
    expect(entries.items).toHaveLength(0);

    const badUuid = await injectRequest('POST', '/api/v1/inbox-items/not-a-uuid/review', {
      headers: authed(auth),
      payload: { decision: 'REJECT' },
    });
    expect(badUuid.statusCode).toBe(400);

    const badDecision = await injectRequest('POST', `/api/v1/inbox-items/${id}/review`, {
      headers: authed(auth),
      payload: { decision: 'MAYBE' },
    });
    expect(badDecision.statusCode).toBe(400);

    const missing = await injectRequest(
      'POST',
      `/api/v1/inbox-items/00000000-0000-4000-8000-000000000000/review`,
      { headers: authed(auth), payload: { decision: 'REJECT' } },
    );
    expect(missing.statusCode).toBe(404);
  });
});
