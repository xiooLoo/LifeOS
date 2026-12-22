import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetTestDatabase } from './helpers/test-db-guard.ts';
import { Pool } from 'pg';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createApiApp } from '../../apps/api/src/app.ts';
import type {
  AuditEvent,
  AuthSessionPayload,
  EntrySummary,
  LifeEventTime,
  PagedResult,
} from '../../packages/contracts/src/index.ts';
import { bootstrapOwner } from '../../packages/database/src/auth-repository.ts';
import { hashPassword } from '../../packages/database/src/credential.ts';
import { withTransaction } from '../../packages/database/src/iam-repository.ts';
import { PosixStorageAdapter } from '../../packages/storage/src/posix-adapter.ts';

const APP_URL = process.env.LIFEOS_TEST_APP_URL;
const MIGRATOR_URL = process.env.LIFEOS_TEST_MIGRATOR_URL;

if (!APP_URL || !MIGRATOR_URL) {
  throw new Error('LIFEOS_TEST_APP_URL and LIFEOS_TEST_MIGRATOR_URL are required.');
}

const appPool = new Pool({
  connectionString: APP_URL,
  max: 4,
  application_name: 'lifeos_wbr1_idempotency_api',
});
const migratorPool = new Pool({
  connectionString: MIGRATOR_URL,
  max: 4,
  application_name: 'lifeos_wbr1_idempotency_migrator',
});

const PASSWORD = 'correct horse battery staple';

let passwordHash = '';
let storageRoot = '';
let app: NestFastifyApplication;
let owner: { principalId: string; workspaceId: string };

type LoginBody = { data: AuthSessionPayload };
type ErrorBody = { error: { code: string; message: string; requestId: string } };
type AuthContext = { cookie: string; csrf: string };

beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD);
  storageRoot = await mkdtemp(path.join(tmpdir(), 'lifeos-wbr1-idempotency-'));
});

afterAll(async () => {
  await appPool.end();
  await migratorPool.end();
  await rm(storageRoot, { recursive: true, force: true });
});

beforeEach(async () => {
  await resetTestDatabase(migratorPool, 'ALL');
  owner = await withTransaction(migratorPool, (client) =>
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

function headerValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) {
    return value[0] ?? '';
  }
  return value ?? '';
}

function authed(auth: AuthContext, headers: Record<string, string> = {}): Record<string, string> {
  return { cookie: auth.cookie, 'x-csrf-token': auth.csrf, ...headers };
}

async function login(): Promise<AuthContext> {
  const response = await injectRequest('POST', '/api/v1/auth/login', {
    payload: { loginName: 'owner', password: PASSWORD },
  });
  expect(response.statusCode).toBe(200);
  const body = response.json() as LoginBody;
  const setCookie = headerValue(response.headers['set-cookie']);
  const token = setCookie.slice('lifeos_session='.length).split(';')[0] ?? '';
  return { cookie: `lifeos_session=${token}`, csrf: body.data.csrfToken };
}

async function createWorkspace(name: string): Promise<string> {
  const workspaceId = randomUUID();
  await migratorPool.query(
    `insert into iam.workspace (id, owner_principal_id, name, workspace_type, status)
     values ($1::uuid, $2::uuid, $3, 'PROJECT', 'ACTIVE')`,
    [workspaceId, owner.principalId, name],
  );
  await migratorPool.query(
    `insert into iam.membership (workspace_id, principal_id, role, status)
     values ($1::uuid, $2::uuid, 'OWNER', 'ACTIVE')`,
    [workspaceId, owner.principalId],
  );
  return workspaceId;
}

function entryPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: '幂等记录',
    body: '原始正文',
    date: '2026-03-21',
    sensitivity: 2,
    ...overrides,
  };
}

async function createEntry(
  auth: AuthContext,
  key: string,
  payload: Record<string, unknown> = entryPayload(),
  headers: Record<string, string> = {},
) {
  return injectRequest('POST', '/api/v1/entries', {
    headers: authed(auth, { 'idempotency-key': key, ...headers }),
    payload,
  });
}

async function listEntryTitles(auth: AuthContext, headers: Record<string, string> = {}) {
  const response = await injectRequest('GET', '/api/v1/entries?status=INBOX', {
    headers: authed(auth, headers),
  });
  expect(response.statusCode).toBe(200);
  return (response.json() as { data: PagedResult<EntrySummary> }).data;
}

async function entryCreateAuditCount(auth: AuthContext): Promise<number> {
  const response = await injectRequest('GET', '/api/v1/audit?limit=200', {
    headers: authed(auth),
  });
  expect(response.statusCode).toBe(200);
  return (response.json() as { data: AuditEvent[] }).data.filter(
    (event) => event.action === 'ENTRY_CREATE',
  ).length;
}

describe('idempotent entry creation contract', () => {
  it('R01: retrying with the same key and payload returns the original entry without a duplicate', async () => {
    const auth = await login();
    const first = await createEntry(auth, 'retry-001');
    expect(first.statusCode).toBe(200);
    const created = (first.json() as { data: EntrySummary }).data;

    // Simulates a retry after the first response was lost on the network.
    const retry = await createEntry(auth, 'retry-001');
    expect(retry.statusCode).toBe(200);
    const replayed = (retry.json() as { data: EntrySummary }).data;
    expect(replayed.id).toBe(created.id);
    expect(replayed.version).toBe(1);

    const listed = await listEntryTitles(auth);
    expect(listed.items.map((row) => row.id)).toEqual([created.id]);
    expect(listed.total).toBe(1);
    expect(await entryCreateAuditCount(auth)).toBe(1);
  });

  it('R02: reusing a key with a different payload conflicts with 409 and leaves the original untouched', async () => {
    const auth = await login();
    const first = await createEntry(auth, 'conflict-001');
    expect(first.statusCode).toBe(200);
    const created = (first.json() as { data: EntrySummary }).data;

    const conflictingPayloads = [
      entryPayload({ title: '不同标题' }),
      entryPayload({ body: '不同正文' }),
      entryPayload({ date: '2026-03-22' }),
      entryPayload({ date: '' }),
      entryPayload({ sensitivity: 3 }),
    ];
    for (const payload of conflictingPayloads) {
      const response = await createEntry(auth, 'conflict-001', payload);
      expect(response.statusCode).toBe(409);
      expect((response.json() as ErrorBody).error.code).toBe('IDEMPOTENCY_CONFLICT');
    }

    const listed = await listEntryTitles(auth);
    expect(listed.total).toBe(1);
    expect(listed.items[0]).toMatchObject({
      id: created.id,
      title: '幂等记录',
      body: '原始正文',
      sensitivity: 2,
      version: 1,
    });
    expect(await entryCreateAuditCount(auth)).toBe(1);
  });

  it('R03: replaying a key after soft delete cannot resurrect the entry; a new key creates a fresh one', async () => {
    const auth = await login();
    const first = await createEntry(auth, 'deleted-001');
    expect(first.statusCode).toBe(200);
    const created = (first.json() as { data: EntrySummary }).data;

    const deleted = await injectRequest('DELETE', `/api/v1/entries/${created.id}?version=1`, {
      headers: authed(auth),
    });
    expect(deleted.statusCode).toBe(200);

    const missing = await injectRequest('GET', `/api/v1/entries/${created.id}`, {
      headers: authed(auth),
    });
    expect(missing.statusCode).toBe(404);

    const replay = await createEntry(auth, 'deleted-001');
    expect(replay.statusCode).toBe(409);
    expect((replay.json() as ErrorBody).error.code).toBe('IDEMPOTENCY_CONFLICT');

    const stillMissing = await injectRequest('GET', `/api/v1/entries/${created.id}`, {
      headers: authed(auth),
    });
    expect(stillMissing.statusCode).toBe(404);

    const afterReplay = await listEntryTitles(auth);
    expect(afterReplay.total).toBe(0);
    expect(afterReplay.items).toEqual([]);

    const rowsAfterReplay = await migratorPool.query<{ total: number; deleted: number }>(
      `select count(*)::int as total,
              count(*) filter (where deleted_at is not null)::int as deleted
         from core.entry
        where workspace_id = $1::uuid`,
      [owner.workspaceId],
    );
    expect(rowsAfterReplay.rows[0]).toEqual({ total: 1, deleted: 1 });

    const fresh = await createEntry(auth, 'deleted-002');
    expect(fresh.statusCode).toBe(200);
    const freshEntry = (fresh.json() as { data: EntrySummary }).data;
    expect(freshEntry.id).not.toBe(created.id);
    const listed = await listEntryTitles(auth);
    expect(listed.total).toBe(1);
    expect(listed.items.map((row) => row.id)).toEqual([freshEntry.id]);
    expect(await entryCreateAuditCount(auth)).toBe(2);
  });

  it('R04: idempotency keys are scoped per workspace', async () => {
    const auth = await login();
    const secondWorkspaceId = await createWorkspace('幂等第二空间');

    const first = await createEntry(auth, 'shared-key-001');
    expect(first.statusCode).toBe(200);
    const firstEntry = (first.json() as { data: EntrySummary }).data;

    const second = await createEntry(
      auth,
      'shared-key-001',
      entryPayload({ title: '第二空间同名键记录' }),
      { 'x-lifeos-workspace-id': secondWorkspaceId },
    );
    expect(second.statusCode).toBe(200);
    const secondEntry = (second.json() as { data: EntrySummary }).data;
    expect(secondEntry.id).not.toBe(firstEntry.id);
    expect(secondEntry.workspaceId).toBe(secondWorkspaceId);

    const firstList = await listEntryTitles(auth);
    expect(firstList.items.map((row) => row.id)).toEqual([firstEntry.id]);
    const secondList = await listEntryTitles(auth, { 'x-lifeos-workspace-id': secondWorkspaceId });
    expect(secondList.items.map((row) => row.id)).toEqual([secondEntry.id]);
  });
});

describe('structured time precision over HTTP', () => {
  it('R05: INSTANT and INTERVAL survive create and title-only edits unchanged', async () => {
    const auth = await login();
    const instant: LifeEventTime = {
      precision: 'INSTANT',
      occurredAt: '2026-03-21T08:30:00.123Z',
      timezone: 'Asia/Shanghai',
    };
    const interval: LifeEventTime = {
      precision: 'INTERVAL',
      rawText: '那年冬天',
      startDate: '2021-12-01',
      endDateExclusive: '2022-03-01',
    };

    const createdInstant = await createEntry(
      auth,
      'time-instant-001',
      entryPayload({ title: '时刻记录', body: '正文', date: instant }),
    );
    expect(createdInstant.statusCode).toBe(200);
    const instantEntry = (createdInstant.json() as { data: EntrySummary }).data;
    expect(instantEntry.time).toEqual(instant);

    const patchedInstant = await injectRequest('PATCH', `/api/v1/entries/${instantEntry.id}`, {
      headers: authed(auth),
      payload: {
        version: instantEntry.version,
        title: '只改标题的时刻记录',
        body: instantEntry.body,
        date: instant,
        sensitivity: instantEntry.sensitivity,
      },
    });
    expect(patchedInstant.statusCode).toBe(200);
    const updatedInstant = (patchedInstant.json() as { data: EntrySummary }).data;
    expect(updatedInstant.title).toBe('只改标题的时刻记录');
    expect(updatedInstant.time).toEqual(instant);
    expect(updatedInstant.version).toBe(2);

    const createdInterval = await createEntry(
      auth,
      'time-interval-001',
      entryPayload({ title: '区间记录', body: '正文', date: interval }),
    );
    expect(createdInterval.statusCode).toBe(200);
    const intervalEntry = (createdInterval.json() as { data: EntrySummary }).data;
    expect(intervalEntry.time).toEqual(interval);

    const patchedInterval = await injectRequest('PATCH', `/api/v1/entries/${intervalEntry.id}`, {
      headers: authed(auth),
      payload: {
        version: intervalEntry.version,
        title: '只改标题的区间记录',
        body: intervalEntry.body,
        date: interval,
        sensitivity: intervalEntry.sensitivity,
      },
    });
    expect(patchedInterval.statusCode).toBe(200);
    const updatedInterval = (patchedInterval.json() as { data: EntrySummary }).data;
    expect(updatedInterval.title).toBe('只改标题的区间记录');
    expect(updatedInterval.time).toEqual(interval);

    const fetched = await injectRequest('GET', `/api/v1/entries/${instantEntry.id}`, {
      headers: authed(auth),
    });
    expect(fetched.statusCode).toBe(200);
    expect((fetched.json() as { data: EntrySummary }).data.time).toEqual(instant);
  });

  it('R06: malformed structured time payloads are rejected with 400', async () => {
    const auth = await login();
    const invalidDates: unknown[] = [
      { precision: 'UNKNOWN', startDate: '2026-01-01' },
      { precision: 'INSTANT', occurredAt: '2026-03-21T08:30:00Z' },
      { precision: 'INSTANT', occurredAt: '2026-03-21T08:30:00Z', timezone: 'Not/AZone' },
      { precision: 'INTERVAL', startDate: '2026-01-01' },
      { precision: 'YEAR', startDate: '2018-01-01', endDateExclusive: '2020-01-01' },
      { precision: 'DAY', startDate: '2026-02-30', endDateExclusive: '2026-03-01' },
      { precision: 'INTERVAL', rawText: 'x'.repeat(201) },
    ];
    let index = 0;
    for (const date of invalidDates) {
      index += 1;
      const response = await createEntry(auth, `invalid-time-${index}`, entryPayload({ date }));
      expect(response.statusCode).toBe(400);
      expect((response.json() as ErrorBody).error.code).toBe('INVALID_REQUEST');
    }
    const listed = await listEntryTitles(auth);
    expect(listed.total).toBe(0);
  });
});
