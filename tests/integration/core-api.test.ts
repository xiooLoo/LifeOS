import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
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
  DashboardSummary,
  DocumentSummary,
  EntrySummary,
  ExportBundle,
  PagedResult,
  SearchResult,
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
  application_name: 'lifeos_p407_api',
});
const migratorPool = new Pool({
  connectionString: MIGRATOR_URL,
  max: 4,
  application_name: 'lifeos_p407_api_migrator',
});

const PASSWORD = 'correct horse battery staple';
let passwordHash = '';
let storageRoot = '';
let app: NestFastifyApplication;
let owner: { principalId: string; workspaceId: string };

type LoginBody = { data: AuthSessionPayload };
type ErrorBody = { error: { code: string; message: string; requestId: string; details?: unknown } };
type AuthContext = { cookie: string; csrf: string };

beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD);
  storageRoot = await mkdtemp(path.join(tmpdir(), 'lifeos-core-api-'));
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
  // Leave the disposable database empty so local one-command startup can bootstrap/seed fresh.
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
  const body = response.json() as LoginBody;
  const setCookie = headerValue(response.headers['set-cookie']);
  const token = setCookie.slice('lifeos_session='.length).split(';')[0] ?? '';
  return { cookie: `lifeos_session=${token}`, csrf: body.data.csrfToken };
}

function authed(auth: AuthContext, headers: Record<string, string> = {}): Record<string, string> {
  return { cookie: auth.cookie, 'x-csrf-token': auth.csrf, ...headers };
}

async function createSampleEntry(
  auth: AuthContext,
  overrides: Record<string, unknown> = {},
): Promise<EntrySummary> {
  const response = await injectRequest('POST', '/api/v1/entries', {
    headers: authed(auth),
    payload: {
      title: '沿着河岸，走到春天',
      body: '经过木桥时，河对岸的玉兰已经开花。',
      date: '2026-03-21',
      sensitivity: 2,
      ...overrides,
    },
  });
  expect(response.statusCode).toBe(200);
  return (response.json() as { data: EntrySummary }).data;
}

describe('core API', () => {
  it('K01: requires session, enforces CSRF, supports idempotent capture and dashboard counts', async () => {
    const anonymous = await injectRequest('GET', '/api/v1/entries');
    expect(anonymous.statusCode).toBe(401);
    expect((anonymous.json() as ErrorBody).error.code).toBe('UNAUTHENTICATED');

    const auth = await authenticate();
    const noCsrf = await injectRequest('POST', '/api/v1/entries', {
      headers: { cookie: auth.cookie },
      payload: { title: 'No CSRF' },
    });
    expect(noCsrf.statusCode).toBe(403);
    expect((noCsrf.json() as ErrorBody).error.code).toBe('CSRF_FAILED');

    const first = await injectRequest('POST', '/api/v1/entries', {
      headers: authed(auth, { 'idempotency-key': 'capture-001' }),
      payload: { title: '第一次独立装订一本书', date: '2025-09', sensitivity: 2 },
    });
    expect(first.statusCode).toBe(200);
    const created = (first.json() as { data: EntrySummary }).data;
    expect(created.time).toEqual({
      precision: 'MONTH',
      startDate: '2025-09-01',
      endDateExclusive: '2025-10-01',
    });
    expect(created.status).toBe('INBOX');

    const replay = await injectRequest('POST', '/api/v1/entries', {
      headers: authed(auth, { 'idempotency-key': 'capture-001' }),
      payload: { title: '第一次独立装订一本书', date: '2025-09', sensitivity: 2 },
    });
    expect((replay.json() as { data: EntrySummary }).data.id).toBe(created.id);

    const list = await injectRequest('GET', '/api/v1/entries?status=INBOX', {
      headers: authed(auth),
    });
    expect(list.statusCode).toBe(200);
    const listed = (list.json() as { data: PagedResult<EntrySummary> }).data;
    expect(listed.items).toHaveLength(1);
    expect(listed.total).toBe(1);
    expect(listed.nextCursor).toBeNull();

    const dashboard = await injectRequest('GET', '/api/v1/dashboard', { headers: authed(auth) });
    expect(dashboard.statusCode).toBe(200);
    const summary = (dashboard.json() as { data: DashboardSummary }).data;
    expect(summary).toMatchObject({ inboxCount: 1, timelineCount: 0, documentCount: 0 });
    expect(summary.recent).toHaveLength(1);
  });

  it('K02: entry edit, optimistic locking, archive, soft delete and audit trail', async () => {
    const auth = await authenticate();
    const entry = await createSampleEntry(auth);

    const updated = await injectRequest('PATCH', `/api/v1/entries/${entry.id}`, {
      headers: authed(auth),
      payload: {
        version: 1,
        title: '沿着河岸，走到春天（修订）',
        body: '补充：玉兰之后还有樱花。',
        date: '2026-03-21',
        sensitivity: 3,
      },
    });
    expect(updated.statusCode).toBe(200);
    expect((updated.json() as { data: EntrySummary }).data.version).toBe(2);

    const stale = await injectRequest('PATCH', `/api/v1/entries/${entry.id}`, {
      headers: authed(auth),
      payload: {
        version: 1,
        title: '过期编辑',
        body: '',
        date: '2026-03-21',
        sensitivity: 2,
      },
    });
    expect(stale.statusCode).toBe(409);
    expect((stale.json() as ErrorBody).error.code).toBe('VERSION_CONFLICT');

    const archived = await injectRequest('POST', `/api/v1/entries/${entry.id}/archive`, {
      headers: authed(auth),
      payload: { version: 2 },
    });
    expect(archived.statusCode).toBe(200);
    expect((archived.json() as { data: EntrySummary }).data.status).toBe('ARCHIVED');

    const timeline = await injectRequest('GET', '/api/v1/entries?status=ARCHIVED', {
      headers: authed(auth),
    });
    expect(
      (timeline.json() as { data: PagedResult<EntrySummary> }).data.items.map((row) => row.id),
    ).toEqual([entry.id]);

    const deleted = await injectRequest('DELETE', `/api/v1/entries/${entry.id}?version=3`, {
      headers: authed(auth),
    });
    expect(deleted.statusCode).toBe(200);

    const missing = await injectRequest('GET', `/api/v1/entries/${entry.id}`, {
      headers: authed(auth),
    });
    expect(missing.statusCode).toBe(404);

    const audit = await injectRequest('GET', '/api/v1/audit?limit=20', { headers: authed(auth) });
    expect(audit.statusCode).toBe(200);
    const actions = (audit.json() as { data: AuditEvent[] }).data.map((event) => event.action);
    expect(actions).toEqual(
      expect.arrayContaining(['ENTRY_CREATE', 'ENTRY_UPDATE', 'ENTRY_ARCHIVE', 'ENTRY_DELETE']),
    );
  });

  it('K03: validates input and isolates workspaces via membership header', async () => {
    const auth = await authenticate();
    const invalidCases: Record<string, unknown>[] = [
      { title: '' },
      { title: 'bad date', date: '2026-13-40' },
      { title: 'bad sensitivity', sensitivity: 4 },
      { title: 'x'.repeat(121) },
    ];
    for (const payload of invalidCases) {
      const response = await injectRequest('POST', '/api/v1/entries', {
        headers: authed(auth),
        payload,
      });
      expect(response.statusCode).toBe(400);
      expect((response.json() as ErrorBody).error.code).toBe('INVALID_REQUEST');
    }

    const entry = await createSampleEntry(auth);

    const secondWorkspaceId = randomUUID();
    await migratorPool.query(
      `insert into iam.workspace (id, owner_principal_id, name, workspace_type, status)
       values ($1::uuid, $2::uuid, '创作空间', 'PROJECT', 'ACTIVE')`,
      [secondWorkspaceId, owner.principalId],
    );
    await migratorPool.query(
      `insert into iam.membership (workspace_id, principal_id, role, status)
       values ($1::uuid, $2::uuid, 'OWNER', 'ACTIVE')`,
      [secondWorkspaceId, owner.principalId],
    );

    const firstWorkspaceList = await injectRequest('GET', '/api/v1/entries', {
      headers: authed(auth),
    });
    expect(
      (firstWorkspaceList.json() as { data: PagedResult<EntrySummary> }).data.items.map(
        (row) => row.id,
      ),
    ).toEqual([entry.id]);

    const secondWorkspaceList = await injectRequest('GET', '/api/v1/entries', {
      headers: authed(auth, { 'x-lifeos-workspace-id': secondWorkspaceId }),
    });
    expect(secondWorkspaceList.statusCode).toBe(200);
    expect((secondWorkspaceList.json() as { data: PagedResult<EntrySummary> }).data.items).toEqual(
      [],
    );

    const createdInSecond = await injectRequest('POST', '/api/v1/entries', {
      headers: authed(auth, { 'x-lifeos-workspace-id': secondWorkspaceId }),
      payload: { title: '第二个空间里的记录', date: '', sensitivity: 1 },
    });
    expect(createdInSecond.statusCode).toBe(200);
    expect((createdInSecond.json() as { data: EntrySummary }).data.workspaceId).toBe(
      secondWorkspaceId,
    );

    const defaultList = await injectRequest('GET', '/api/v1/entries', { headers: authed(auth) });
    expect((defaultList.json() as { data: PagedResult<EntrySummary> }).data.items).toHaveLength(1);

    const forbidden = await injectRequest('GET', '/api/v1/entries', {
      headers: authed(auth, { 'x-lifeos-workspace-id': randomUUID() }),
    });
    expect(forbidden.statusCode).toBe(403);
    expect((forbidden.json() as ErrorBody).error.code).toBe('WORKSPACE_FORBIDDEN');
  });

  it('K04: documents upload, download, search and export with audit', async () => {
    const auth = await authenticate();
    await createSampleEntry(auth, { title: '整理旧相册', body: '有一卷海边的底片。' });

    const content = Buffer.from('知生 LifeOS 合成文档内容\n', 'utf8');
    const upload = await injectRequest('POST', '/api/v1/documents', {
      headers: authed(auth),
      payload: {
        title: '旧相册整理笔记',
        filename: 'notes.txt',
        contentBase64: content.toString('base64'),
        sensitivity: 2,
      },
    });
    expect(upload.statusCode).toBe(201);
    const document = (upload.json() as { data: DocumentSummary }).data;
    expect(document.mimeType).toBe('text/plain; charset=utf-8');
    expect(document.byteSize).toBe(content.length);
    expect(document.sha256).toBe(createHash('sha256').update(content).digest('hex'));
    expect(document.currentVersion).toBe(1);

    const list = await injectRequest('GET', '/api/v1/documents', { headers: authed(auth) });
    expect(
      (list.json() as { data: PagedResult<DocumentSummary> }).data.items.map((row) => row.id),
    ).toEqual([document.id]);

    const download = await injectRequest('GET', `/api/v1/documents/${document.id}/download`, {
      headers: authed(auth),
    });
    expect(download.statusCode).toBe(200);
    expect(download.headers['content-type']).toContain('text/plain');
    expect(download.headers['x-content-type-options']).toBe('nosniff');
    expect(download.headers['content-disposition']).toContain('attachment;');
    expect(Buffer.from(download.rawPayload).equals(content)).toBe(true);

    const search = await injectRequest('GET', `/api/v1/search?q=${encodeURIComponent('相册')}`, {
      headers: authed(auth),
    });
    expect(search.statusCode).toBe(200);
    const result = (search.json() as { data: SearchResult }).data;
    expect(result.entries.map((row) => row.title)).toEqual(['整理旧相册']);
    expect(result.documents.map((row) => row.id)).toEqual([document.id]);

    const unconfirmed = await injectRequest('POST', '/api/v1/export', {
      headers: authed(auth),
      payload: { confirmed: false },
    });
    expect(unconfirmed.statusCode).toBe(400);
    expect((unconfirmed.json() as ErrorBody).error.code).toBe('INVALID_REQUEST');

    const exported = await injectRequest('POST', '/api/v1/export', {
      headers: authed(auth),
      payload: { confirmed: true },
    });
    expect(exported.statusCode).toBe(200);
    const bundle = (exported.json() as { data: ExportBundle }).data;
    expect(bundle.workspace.id).toBe(owner.workspaceId);
    expect(bundle.manifest.workspace.id).toBe(owner.workspaceId);
    expect(bundle.manifest.scope).toBe('METADATA_ONLY');
    expect(bundle.manifest.originalsIncluded).toBe(false);
    expect(bundle.manifest.backupIncluded).toBe(false);
    expect(bundle.manifest.integrity.complete).toBe(true);
    expect(bundle.manifest.counts).toEqual({ entries: 1, documents: 1 });
    expect(bundle.manifest.exportedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(bundle.entries).toHaveLength(1);
    expect(bundle.documents).toHaveLength(1);
    expect(bundle.documents[0]?.original).toBeUndefined();
    expect(bundle.formats.entriesJsonl.trim().split('\n')).toHaveLength(1);

    const audit = await injectRequest('GET', '/api/v1/audit?limit=50', { headers: authed(auth) });
    const actions = (audit.json() as { data: AuditEvent[] }).data.map((event) => event.action);
    expect(actions).toEqual(
      expect.arrayContaining(['DOCUMENT_CREATE', 'DOCUMENT_DOWNLOAD', 'EXPORT_CREATE']),
    );

    const badBase64 = await injectRequest('POST', '/api/v1/documents', {
      headers: authed(auth),
      payload: {
        title: 'bad',
        filename: 'bad.txt',
        contentBase64: '***not-base64***',
      },
    });
    expect(badBase64.statusCode).toBe(400);
    const badName = await injectRequest('POST', '/api/v1/documents', {
      headers: authed(auth),
      payload: {
        title: 'bad',
        filename: '../escape.txt',
        contentBase64: content.toString('base64'),
      },
    });
    expect(badName.statusCode).toBe(400);

    // Regression: oversized payloads must be rejected as 400 (never 500 or regexp stack overflow).
    const oversize = await injectRequest('POST', '/api/v1/documents', {
      headers: authed(auth),
      payload: {
        title: 'too big',
        filename: 'big.bin',
        contentBase64: Buffer.alloc(5 * 1024 * 1024 + 1, 65).toString('base64'),
      },
    });
    expect(oversize.statusCode).toBe(400);
    expect((oversize.json() as ErrorBody).error.code).toBe('INVALID_REQUEST');
  });
});
