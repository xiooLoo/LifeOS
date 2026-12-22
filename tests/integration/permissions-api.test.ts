import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, unlink } from 'node:fs/promises';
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
import {
  deriveCsrfToken,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
} from '../../packages/database/src/credential.ts';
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
  application_name: 'lifeos_wbr1_permissions_api',
});
const migratorPool = new Pool({
  connectionString: MIGRATOR_URL,
  max: 4,
  application_name: 'lifeos_wbr1_permissions_migrator',
});

const PASSWORD = 'correct horse battery staple';
const CONTENT_PURPOSE = 'core.content.read';
const AUDIT_PURPOSE = 'core.audit.read';
const EXPORT_PURPOSE = 'core.export';

let passwordHash = '';
let storageRoot = '';
let app: NestFastifyApplication;
let owner: { principalId: string; workspaceId: string };

type LoginBody = { data: AuthSessionPayload };
type ErrorBody = { error: { code: string; message: string; requestId: string } };
type AuthContext = { cookie: string; csrf: string };

type AgentAuth = AuthContext & {
  principalId: string;
  sessionId: string;
};

type GrantOptions = {
  workspaceId?: string;
  resourceType: string;
  resourceId: string;
  effect?: 'ALLOW' | 'DENY';
  actions?: string[];
  purpose?: string;
  maxSensitivity?: number;
  expiresAt?: string;
  createdAt?: string;
};

beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD);
  storageRoot = await mkdtemp(path.join(tmpdir(), 'lifeos-wbr1-permissions-'));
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

async function ownerLogin(): Promise<AuthContext> {
  const response = await injectRequest('POST', '/api/v1/auth/login', {
    payload: { loginName: 'owner', password: PASSWORD },
  });
  expect(response.statusCode).toBe(200);
  const body = response.json() as LoginBody;
  const setCookie = headerValue(response.headers['set-cookie']);
  const token = setCookie.slice('lifeos_session='.length).split(';')[0] ?? '';
  return { cookie: `lifeos_session=${token}`, csrf: body.data.csrfToken };
}

async function createEntry(
  auth: AuthContext,
  overrides: Record<string, unknown> = {},
): Promise<EntrySummary> {
  const response = await injectRequest('POST', '/api/v1/entries', {
    headers: authed(auth),
    payload: {
      title: '合成记录',
      body: '仅用于权限策略验证的合成正文。',
      date: '2026-03-21',
      sensitivity: 2,
      ...overrides,
    },
  });
  expect(response.statusCode).toBe(200);
  return (response.json() as { data: EntrySummary }).data;
}

async function createDocument(
  auth: AuthContext,
  overrides: Record<string, unknown> = {},
): Promise<{ document: DocumentSummary; content: Buffer }> {
  const content = Buffer.from('知生 LifeOS 权限测试文档\n', 'utf8');
  const response = await injectRequest('POST', '/api/v1/documents', {
    headers: authed(auth),
    payload: {
      title: '合成文档',
      filename: 'permission-notes.txt',
      contentBase64: content.toString('base64'),
      sensitivity: 2,
      ...overrides,
    },
  });
  expect(response.statusCode).toBe(201);
  return { document: (response.json() as { data: DocumentSummary }).data, content };
}

async function createAgent(): Promise<AgentAuth> {
  const principalId = randomUUID();
  const sessionId = randomUUID();
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);
  await migratorPool.query(
    `insert into iam.principal (id, principal_type, display_name, status)
     values ($1::uuid, 'AGENT', '集成访客 Agent', 'ACTIVE')`,
    [principalId],
  );
  await migratorPool.query(
    `insert into iam.membership (workspace_id, principal_id, role, status)
     values ($1::uuid, $2::uuid, 'MEMBER', 'ACTIVE')`,
    [owner.workspaceId, principalId],
  );
  await migratorPool.query(
    `insert into iam.session (id, principal_id, token_hash, expires_at)
     values ($1::uuid, $2::uuid, $3, now() + interval '1 hour')`,
    [sessionId, principalId, tokenHash],
  );
  return {
    principalId,
    sessionId,
    cookie: `lifeos_session=${token}`,
    csrf: deriveCsrfToken(tokenHash, sessionId),
  };
}

async function addGrant(agent: AgentAuth, options: GrantOptions): Promise<void> {
  const actions = options.actions ?? ['READ'];
  const createdAt = options.createdAt ?? new Date().toISOString();
  const expiresAt = options.expiresAt ?? new Date(Date.now() + 3600 * 1000).toISOString();
  await migratorPool.query(
    `insert into iam.grant (
       workspace_id, principal_id, resource_type, resource_id,
       effect, actions, purpose, max_sensitivity, created_at, expires_at
     )
     values (
       $1::uuid, $2::uuid, $3, $4::uuid,
       $5::iam.grant_effect, $6::iam.action[], $7, $8::smallint, $9::timestamptz, $10::timestamptz
     )`,
    [
      options.workspaceId ?? owner.workspaceId,
      agent.principalId,
      options.resourceType,
      options.resourceId,
      options.effect ?? 'ALLOW',
      actions,
      options.purpose ?? CONTENT_PURPOSE,
      options.maxSensitivity ?? 2,
      createdAt,
      expiresAt,
    ],
  );
}

describe('unified permission policy on core API', () => {
  it('P01: an Agent without grants is default-denied on read, write, count, search, audit and export', async () => {
    const auth = await ownerLogin();
    const inboxEntry = await createEntry(auth, { title: '默认拒绝收件箱', sensitivity: 2 });
    const archivedEntry = await createEntry(auth, { title: '默认拒绝归档', sensitivity: 1 });
    const archived = await injectRequest('POST', `/api/v1/entries/${archivedEntry.id}/archive`, {
      headers: authed(auth),
      payload: { version: 1 },
    });
    expect(archived.statusCode).toBe(200);
    const { document } = await createDocument(auth);

    const agent = await createAgent();

    const inbox = await injectRequest('GET', '/api/v1/entries?status=INBOX', {
      headers: authed(agent),
    });
    expect(inbox.statusCode).toBe(200);
    const inboxPage = (inbox.json() as { data: PagedResult<EntrySummary> }).data;
    expect(inboxPage.items).toEqual([]);
    expect(inboxPage.total).toBe(0);

    const timeline = await injectRequest('GET', '/api/v1/entries?status=ARCHIVED', {
      headers: authed(agent),
    });
    expect(timeline.statusCode).toBe(200);
    const timelinePage = (timeline.json() as { data: PagedResult<EntrySummary> }).data;
    expect(timelinePage.items).toEqual([]);
    expect(timelinePage.total).toBe(0);

    const detail = await injectRequest('GET', `/api/v1/entries/${inboxEntry.id}`, {
      headers: authed(agent),
    });
    expect(detail.statusCode).toBe(403);
    expect((detail.json() as ErrorBody).error.code).toBe('FORBIDDEN');

    const create = await injectRequest('POST', '/api/v1/entries', {
      headers: authed(agent),
      payload: { title: '越权新建', sensitivity: 1 },
    });
    expect(create.statusCode).toBe(403);
    expect((create.json() as ErrorBody).error.code).toBe('FORBIDDEN');

    const update = await injectRequest('PATCH', `/api/v1/entries/${inboxEntry.id}`, {
      headers: authed(agent),
      payload: {
        version: 1,
        title: '越权修改',
        body: '',
        date: '2026-03-21',
        sensitivity: 2,
      },
    });
    expect(update.statusCode).toBe(403);

    const archiveAttempt = await injectRequest('POST', `/api/v1/entries/${inboxEntry.id}/archive`, {
      headers: authed(agent),
      payload: { version: 1 },
    });
    expect(archiveAttempt.statusCode).toBe(403);

    const remove = await injectRequest('DELETE', `/api/v1/entries/${inboxEntry.id}?version=1`, {
      headers: authed(agent),
    });
    expect(remove.statusCode).toBe(403);

    const documents = await injectRequest('GET', '/api/v1/documents', { headers: authed(agent) });
    expect(documents.statusCode).toBe(200);
    const documentPage = (documents.json() as { data: PagedResult<DocumentSummary> }).data;
    expect(documentPage.items).toEqual([]);
    expect(documentPage.total).toBe(0);

    const download = await injectRequest('GET', `/api/v1/documents/${document.id}/download`, {
      headers: authed(agent),
    });
    expect(download.statusCode).toBe(403);

    const upload = await injectRequest('POST', '/api/v1/documents', {
      headers: authed(agent),
      payload: {
        title: '越权文档',
        filename: 'denied.txt',
        contentBase64: Buffer.from('denied', 'utf8').toString('base64'),
        sensitivity: 1,
      },
    });
    expect(upload.statusCode).toBe(403);

    // Denied upload must not leave a record behind.
    const ownerDocuments = await injectRequest('GET', '/api/v1/documents', {
      headers: authed(auth),
    });
    expect((ownerDocuments.json() as { data: PagedResult<DocumentSummary> }).data.total).toBe(1);

    const search = await injectRequest(
      'GET',
      `/api/v1/search?q=${encodeURIComponent('默认拒绝')}`,
      {
        headers: authed(agent),
      },
    );
    expect(search.statusCode).toBe(200);
    const searchResult = (search.json() as { data: SearchResult }).data;
    expect(searchResult.entries).toEqual([]);
    expect(searchResult.documents).toEqual([]);
    expect(searchResult.totals).toEqual({ entries: 0, documents: 0 });

    const dashboard = await injectRequest('GET', '/api/v1/dashboard', { headers: authed(agent) });
    expect(dashboard.statusCode).toBe(200);
    const summary = (dashboard.json() as { data: DashboardSummary }).data;
    expect(summary.inboxCount).toBe(0);
    expect(summary.timelineCount).toBe(0);
    expect(summary.documentCount).toBe(0);
    expect(summary.recent).toEqual([]);

    const audit = await injectRequest('GET', '/api/v1/audit', { headers: authed(agent) });
    expect(audit.statusCode).toBe(403);

    const exportAttempt = await injectRequest('POST', '/api/v1/export', {
      headers: authed(agent),
      payload: { confirmed: true },
    });
    expect(exportAttempt.statusCode).toBe(403);
    expect((exportAttempt.json() as ErrorBody).error.code).toBe('FORBIDDEN');

    // Owner still sees everything: the denial must not have written or hidden data.
    const ownerInbox = await injectRequest('GET', '/api/v1/entries?status=INBOX', {
      headers: authed(auth),
    });
    expect((ownerInbox.json() as { data: PagedResult<EntrySummary> }).data.total).toBe(1);
  });

  it('P02: an explicit ALLOW grant exposes only the matching object under its sensitivity ceiling', async () => {
    const auth = await ownerLogin();
    const grantedEntry = await createEntry(auth, {
      title: '共享回忆·河岸',
      sensitivity: 2,
      date: '2026-03-21',
    });
    const otherEntry = await createEntry(auth, {
      title: '共享回忆·山寺',
      sensitivity: 2,
      date: '2026-03-22',
    });
    const archivedEntry = await createEntry(auth, {
      title: '归档旧车票',
      sensitivity: 1,
      date: '2020-05-01',
    });
    const archive = await injectRequest('POST', `/api/v1/entries/${archivedEntry.id}/archive`, {
      headers: authed(auth),
      payload: { version: 1 },
    });
    expect(archive.statusCode).toBe(200);
    const { document, content } = await createDocument(auth, {
      title: '共享文档·旧相册',
      sensitivity: 2,
    });

    const agent = await createAgent();
    await addGrant(agent, {
      resourceType: 'INBOX',
      resourceId: grantedEntry.id,
      maxSensitivity: 2,
    });
    await addGrant(agent, {
      resourceType: 'INBOX',
      resourceId: otherEntry.id,
      maxSensitivity: 1,
    });
    await addGrant(agent, {
      resourceType: 'INBOX',
      resourceId: otherEntry.id,
      purpose: AUDIT_PURPOSE,
      maxSensitivity: 3,
    });
    await addGrant(agent, {
      resourceType: 'EVENT',
      resourceId: archivedEntry.id,
      maxSensitivity: 1,
    });
    await addGrant(agent, {
      resourceType: 'DOCUMENT',
      resourceId: document.id,
      maxSensitivity: 2,
    });
    await addGrant(agent, {
      resourceType: 'DOCUMENT',
      resourceId: document.id,
      purpose: AUDIT_PURPOSE,
      maxSensitivity: 3,
    });

    const inbox = await injectRequest('GET', '/api/v1/entries?status=INBOX', {
      headers: authed(agent),
    });
    const inboxPage = (inbox.json() as { data: PagedResult<EntrySummary> }).data;
    expect(inboxPage.items.map((row) => row.id)).toEqual([grantedEntry.id]);
    expect(inboxPage.total).toBe(1);

    const timeline = await injectRequest('GET', '/api/v1/entries?status=ARCHIVED', {
      headers: authed(agent),
    });
    const timelinePage = (timeline.json() as { data: PagedResult<EntrySummary> }).data;
    expect(timelinePage.items.map((row) => row.id)).toEqual([archivedEntry.id]);
    expect(timelinePage.total).toBe(1);

    const allowedDetail = await injectRequest('GET', `/api/v1/entries/${grantedEntry.id}`, {
      headers: authed(agent),
    });
    expect(allowedDetail.statusCode).toBe(200);
    expect((allowedDetail.json() as { data: EntrySummary }).data.id).toBe(grantedEntry.id);

    const ceilingDenied = await injectRequest('GET', `/api/v1/entries/${otherEntry.id}`, {
      headers: authed(agent),
    });
    expect(ceilingDenied.statusCode).toBe(403);

    const documents = await injectRequest('GET', '/api/v1/documents', { headers: authed(agent) });
    const documentPage = (documents.json() as { data: PagedResult<DocumentSummary> }).data;
    expect(documentPage.items.map((row) => row.id)).toEqual([document.id]);
    expect(documentPage.total).toBe(1);

    // Download also requires a DOCUMENT DOWNLOAD audit row. Current RLS only
    // allows the OWNER to insert audit rows, so a non-owner download fails
    // closed with 403 rather than returning an unlogged 500.
    const download = await injectRequest('GET', `/api/v1/documents/${document.id}/download`, {
      headers: authed(agent),
    });
    expect(download.statusCode).toBe(403);
    expect((download.json() as ErrorBody).error.code).toBe('FORBIDDEN');

    const ownerDownload = await injectRequest('GET', `/api/v1/documents/${document.id}/download`, {
      headers: authed(auth),
    });
    expect(ownerDownload.statusCode).toBe(200);
    expect(Buffer.from(ownerDownload.rawPayload).equals(content)).toBe(true);

    const search = await injectRequest('GET', `/api/v1/search?q=${encodeURIComponent('共享')}`, {
      headers: authed(agent),
    });
    const result = (search.json() as { data: SearchResult }).data;
    expect(result.entries.map((row) => row.id)).toEqual([grantedEntry.id]);
    expect(result.documents.map((row) => row.id)).toEqual([document.id]);
    expect(result.totals).toEqual({ entries: 1, documents: 1 });

    const dashboard = await injectRequest('GET', '/api/v1/dashboard', { headers: authed(agent) });
    const summary = (dashboard.json() as { data: DashboardSummary }).data;
    expect(summary.inboxCount).toBe(1);
    expect(summary.timelineCount).toBe(1);
    expect(summary.documentCount).toBe(1);
    const recentIds = summary.recent.map((row) => row.id);
    expect(recentIds).toContain(grantedEntry.id);
    expect(recentIds).not.toContain(otherEntry.id);

    // Non-owner agents may only READ: even an explicit UPDATE action is denied.
    const updater = await createAgent();
    await addGrant(updater, {
      resourceType: 'INBOX',
      resourceId: grantedEntry.id,
      actions: ['READ', 'UPDATE'],
      maxSensitivity: 3,
    });
    const updateAttempt = await injectRequest('PATCH', `/api/v1/entries/${grantedEntry.id}`, {
      headers: authed(updater),
      payload: {
        version: 1,
        title: 'Agent 越权修改',
        body: '',
        date: '2026-03-21',
        sensitivity: 2,
      },
    });
    expect(updateAttempt.statusCode).toBe(403);

    const original = await injectRequest('GET', `/api/v1/entries/${grantedEntry.id}`, {
      headers: authed(auth),
    });
    expect((original.json() as { data: EntrySummary }).data.title).toBe('共享回忆·河岸');
  });

  it('P03: DENY wins over ALLOW in the same policy decision', async () => {
    const auth = await ownerLogin();
    const entry = await createEntry(auth, { title: '拒绝优先验证', sensitivity: 1 });

    const agent = await createAgent();
    await addGrant(agent, {
      resourceType: 'INBOX',
      resourceId: entry.id,
      maxSensitivity: 3,
    });
    await addGrant(agent, {
      resourceType: 'INBOX',
      resourceId: entry.id,
      maxSensitivity: 3,
      effect: 'DENY',
    });

    const list = await injectRequest('GET', '/api/v1/entries?status=INBOX', {
      headers: authed(agent),
    });
    const page = (list.json() as { data: PagedResult<EntrySummary> }).data;
    expect(page.items).toEqual([]);
    expect(page.total).toBe(0);

    const detail = await injectRequest('GET', `/api/v1/entries/${entry.id}`, {
      headers: authed(agent),
    });
    expect(detail.statusCode).toBe(403);

    const search = await injectRequest(
      'GET',
      `/api/v1/search?q=${encodeURIComponent('拒绝优先')}`,
      {
        headers: authed(agent),
      },
    );
    const result = (search.json() as { data: SearchResult }).data;
    expect(result.entries).toEqual([]);
    expect(result.totals).toEqual({ entries: 0, documents: 0 });
  });

  it('P04: purpose, resource type and action mismatches are denied', async () => {
    const auth = await ownerLogin();
    const entry = await createEntry(auth, { title: '匹配性验证', sensitivity: 1 });

    const wrongPurpose = await createAgent();
    await addGrant(wrongPurpose, {
      resourceType: 'INBOX',
      resourceId: entry.id,
      purpose: 'core.other.purpose',
      maxSensitivity: 3,
    });
    const purposeList = await injectRequest('GET', '/api/v1/entries?status=INBOX', {
      headers: authed(wrongPurpose),
    });
    expect((purposeList.json() as { data: PagedResult<EntrySummary> }).data.items).toEqual([]);

    const wrongType = await createAgent();
    await addGrant(wrongType, {
      resourceType: 'DOCUMENT',
      resourceId: entry.id,
      maxSensitivity: 3,
    });
    const typeDetail = await injectRequest('GET', `/api/v1/entries/${entry.id}`, {
      headers: authed(wrongType),
    });
    expect(typeDetail.statusCode).toBe(403);

    const readOnlyMismatch = await createAgent();
    await addGrant(readOnlyMismatch, {
      resourceType: 'INBOX',
      resourceId: entry.id,
      actions: ['UPDATE'],
      maxSensitivity: 3,
    });
    const actionList = await injectRequest('GET', '/api/v1/entries?status=INBOX', {
      headers: authed(readOnlyMismatch),
    });
    expect((actionList.json() as { data: PagedResult<EntrySummary> }).data.items).toEqual([]);
  });

  it('P05: revoked grants, expired grants, revoked memberships and revoked sessions are denied', async () => {
    const auth = await ownerLogin();
    const entry = await createEntry(auth, { title: '撤销与过期验证', sensitivity: 1 });

    const revokedGrant = await createAgent();
    await addGrant(revokedGrant, {
      resourceType: 'INBOX',
      resourceId: entry.id,
      maxSensitivity: 3,
    });
    const beforeRevoke = await injectRequest('GET', '/api/v1/entries?status=INBOX', {
      headers: authed(revokedGrant),
    });
    expect((beforeRevoke.json() as { data: PagedResult<EntrySummary> }).data.items).toHaveLength(1);
    await migratorPool.query(
      `update iam.grant set revoked_at = greatest(now(), created_at)
        where principal_id = $1::uuid`,
      [revokedGrant.principalId],
    );
    const afterRevoke = await injectRequest('GET', '/api/v1/entries?status=INBOX', {
      headers: authed(revokedGrant),
    });
    expect((afterRevoke.json() as { data: PagedResult<EntrySummary> }).data.items).toEqual([]);
    const detailAfterRevoke = await injectRequest('GET', `/api/v1/entries/${entry.id}`, {
      headers: authed(revokedGrant),
    });
    expect(detailAfterRevoke.statusCode).toBe(403);

    const expired = await createAgent();
    await addGrant(expired, {
      resourceType: 'INBOX',
      resourceId: entry.id,
      maxSensitivity: 3,
      createdAt: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
      expiresAt: new Date(Date.now() - 3600 * 1000).toISOString(),
    });
    const expiredDetail = await injectRequest('GET', `/api/v1/entries/${entry.id}`, {
      headers: authed(expired),
    });
    expect(expiredDetail.statusCode).toBe(403);

    const revokedMember = await createAgent();
    await addGrant(revokedMember, {
      resourceType: 'INBOX',
      resourceId: entry.id,
      maxSensitivity: 3,
    });
    await migratorPool.query(
      `update iam.membership set status = 'DISABLED', revoked_at = greatest(now(), created_at)
        where principal_id = $1::uuid and workspace_id = $2::uuid`,
      [revokedMember.principalId, owner.workspaceId],
    );
    const afterMembershipRevoke = await injectRequest('GET', '/api/v1/entries?status=INBOX', {
      headers: authed(revokedMember),
    });
    expect(afterMembershipRevoke.statusCode).toBe(403);
    expect((afterMembershipRevoke.json() as ErrorBody).error.code).toBe('WORKSPACE_FORBIDDEN');

    const revokedSession = await createAgent();
    await addGrant(revokedSession, {
      resourceType: 'INBOX',
      resourceId: entry.id,
      maxSensitivity: 3,
    });
    await migratorPool.query(
      `update iam.session set revoked_at = greatest(now(), created_at)
        where id = $1::uuid`,
      [revokedSession.sessionId],
    );
    const afterSessionRevoke = await injectRequest('GET', '/api/v1/entries?status=INBOX', {
      headers: authed(revokedSession),
    });
    expect(afterSessionRevoke.statusCode).toBe(401);
    expect((afterSessionRevoke.json() as ErrorBody).error.code).toBe('UNAUTHENTICATED');
  });

  it('P06: audit READ may be granted at workspace scope, while export remains owner-only for non-owners', async () => {
    const auth = await ownerLogin();
    await createEntry(auth, { title: '审计轨迹验证', sensitivity: 1 });

    const auditor = await createAgent();
    const beforeGrant = await injectRequest('GET', '/api/v1/audit', { headers: authed(auditor) });
    expect(beforeGrant.statusCode).toBe(403);

    await addGrant(auditor, {
      resourceType: 'WORKSPACE',
      resourceId: owner.workspaceId,
      purpose: AUDIT_PURPOSE,
      actions: ['READ'],
      maxSensitivity: 1,
    });
    const withGrant = await injectRequest('GET', '/api/v1/audit', { headers: authed(auditor) });
    expect(withGrant.statusCode).toBe(200);
    expect((withGrant.json() as { data: AuditEvent[] }).data.length).toBeGreaterThan(0);

    // Even with an explicit WORKSPACE EXPORT grant, non-owners cannot export.
    const exporter = await createAgent();
    await addGrant(exporter, {
      resourceType: 'WORKSPACE',
      resourceId: owner.workspaceId,
      purpose: EXPORT_PURPOSE,
      actions: ['READ', 'EXPORT'],
      maxSensitivity: 3,
    });
    const exportAttempt = await injectRequest('POST', '/api/v1/export', {
      headers: authed(exporter),
      payload: { confirmed: true },
    });
    expect(exportAttempt.statusCode).toBe(403);
    expect((exportAttempt.json() as ErrorBody).error.code).toBe('FORBIDDEN');
  });

  it('P07: export enforces object-level READ and EXPORT per entry/document, and DENY excludes objects everywhere', async () => {
    const auth = await ownerLogin();
    const self: AgentAuth = {
      ...auth,
      principalId: owner.principalId,
      sessionId: '',
    };
    const inboxExportDenied = await createEntry(auth, {
      title: '导出排除·收件箱（拒导出）',
      sensitivity: 2,
    });
    const inboxReadDenied = await createEntry(auth, {
      title: '导出排除·收件箱（拒读取）',
      sensitivity: 2,
    });
    const createArchived = async (title: string): Promise<EntrySummary> => {
      const created = await createEntry(auth, {
        title,
        date: '2024-05-01',
        sensitivity: 1,
      });
      const archived = await injectRequest('POST', `/api/v1/entries/${created.id}/archive`, {
        headers: authed(auth),
        payload: { version: created.version },
      });
      expect(archived.statusCode).toBe(200);
      return (archived.json() as { data: EntrySummary }).data;
    };
    const archivedAllowed = await createArchived('导出保留·归档事件');
    const archivedExportDenied = await createArchived('导出排除·归档事件（拒导出）');
    const archivedReadDenied = await createArchived('导出排除·归档事件（拒读取）');
    const { document: docExportDenied } = await createDocument(auth, {
      title: '导出排除·原件文档（拒导出）',
    });
    const { document: docReadDenied } = await createDocument(auth, {
      title: '导出排除·原件文档（拒读取）',
    });

    const baseline = await injectRequest('POST', '/api/v1/export', {
      headers: authed(auth),
      payload: { confirmed: true, includeOriginals: true },
    });
    expect(baseline.statusCode).toBe(200);
    const baselineBundle = (baseline.json() as { data: ExportBundle }).data;
    expect(baselineBundle.manifest.counts).toEqual({ entries: 5, documents: 2 });
    expect(baselineBundle.documents.every((item) => item.original?.verified === true)).toBe(true);

    // 1) DENY EXPORT only on an INBOX entry (READ still allowed).
    await addGrant(self, {
      resourceType: 'INBOX',
      resourceId: inboxExportDenied.id,
      effect: 'DENY',
      actions: ['EXPORT'],
      purpose: EXPORT_PURPOSE,
      maxSensitivity: 3,
    });
    // 2) DENY READ only on another INBOX entry (EXPORT still allowed).
    await addGrant(self, {
      resourceType: 'INBOX',
      resourceId: inboxReadDenied.id,
      effect: 'DENY',
      actions: ['READ'],
      purpose: CONTENT_PURPOSE,
      maxSensitivity: 3,
    });
    // 3) DENY EXPORT only on an archived EVENT (READ still allowed).
    await addGrant(self, {
      resourceType: 'EVENT',
      resourceId: archivedExportDenied.id,
      effect: 'DENY',
      actions: ['EXPORT'],
      purpose: EXPORT_PURPOSE,
      maxSensitivity: 3,
    });
    // 4) DENY READ only on another archived EVENT (EXPORT still allowed).
    await addGrant(self, {
      resourceType: 'EVENT',
      resourceId: archivedReadDenied.id,
      effect: 'DENY',
      actions: ['READ'],
      purpose: CONTENT_PURPOSE,
      maxSensitivity: 3,
    });
    // 5) DENY EXPORT only on a DOCUMENT, then delete its original file: the
    //    export must exclude it before ever opening the file (no 500).
    await addGrant(self, {
      resourceType: 'DOCUMENT',
      resourceId: docExportDenied.id,
      effect: 'DENY',
      actions: ['EXPORT'],
      purpose: EXPORT_PURPOSE,
      maxSensitivity: 3,
    });
    // 6) DENY READ only on another DOCUMENT.
    await addGrant(self, {
      resourceType: 'DOCUMENT',
      resourceId: docReadDenied.id,
      effect: 'DENY',
      actions: ['READ'],
      purpose: CONTENT_PURPOSE,
      maxSensitivity: 3,
    });
    for (const deniedDocument of [docExportDenied, docReadDenied]) {
      await unlink(
        path.join(
          storageRoot,
          'vault',
          'workspaces',
          owner.workspaceId,
          'documents',
          deniedDocument.id,
          'v1',
        ),
      );
    }

    const response = await injectRequest('POST', '/api/v1/export', {
      headers: authed(auth),
      payload: { confirmed: true, includeOriginals: true },
    });
    expect(response.statusCode).toBe(200);
    const bundle = (response.json() as { data: ExportBundle }).data;
    expect(bundle.entries.map((entry) => entry.id)).toEqual([archivedAllowed.id]);
    expect(bundle.documents).toEqual([]);
    expect(bundle.manifest.counts).toEqual({ entries: 1, documents: 0 });
    expect(bundle.manifest.files).toEqual([]);
    for (const excluded of [
      '导出排除·收件箱（拒导出）',
      '导出排除·收件箱（拒读取）',
      '导出排除·归档事件（拒导出）',
      '导出排除·归档事件（拒读取）',
      '导出排除·原件文档（拒导出）',
      '导出排除·原件文档（拒读取）',
    ]) {
      expect(bundle.formats.entriesJsonl).not.toContain(excluded);
      expect(bundle.formats.entriesMarkdown).not.toContain(excluded);
      expect(bundle.formats.documentsCsv).not.toContain(excluded);
    }
    expect(bundle.formats.entriesJsonl).toContain('导出保留·归档事件');

    // 4) Workspace-level DENY of EXPORT rejects the whole export.
    await addGrant(self, {
      resourceType: 'WORKSPACE',
      resourceId: owner.workspaceId,
      effect: 'DENY',
      actions: ['EXPORT'],
      purpose: EXPORT_PURPOSE,
      maxSensitivity: 3,
    });
    const workspaceDenied = await injectRequest('POST', '/api/v1/export', {
      headers: authed(auth),
      payload: { confirmed: true },
    });
    expect(workspaceDenied.statusCode).toBe(403);
    expect((workspaceDenied.json() as ErrorBody).error.code).toBe('FORBIDDEN');
  });

  it('P08: export authorization ignores expired/revoked DENY grants and resolves ALLOW/DENY conflicts by DENY', async () => {
    const auth = await ownerLogin();
    const self: AgentAuth = { ...auth, principalId: owner.principalId, sessionId: '' };
    const conflictExport = await createEntry(auth, { title: '边界·ALLOW与DENY冲突（导出）' });
    const conflictRead = await createEntry(auth, { title: '边界·ALLOW与DENY冲突（读取）' });
    const expiredDeny = await createEntry(auth, { title: '边界·已过期拒绝' });
    const revokedDeny = await createEntry(auth, { title: '边界·已撤销拒绝' });
    const normal = await createEntry(auth, { title: '边界·正常允许' });
    const { document } = await createDocument(auth, { title: '边界·撤销拒绝后仍允许的原件' });

    // ALLOW + DENY on the same object/action/purpose: DENY wins.
    await addGrant(self, {
      resourceType: 'INBOX',
      resourceId: conflictExport.id,
      effect: 'ALLOW',
      actions: ['READ', 'EXPORT'],
      purpose: EXPORT_PURPOSE,
      maxSensitivity: 3,
    });
    await addGrant(self, {
      resourceType: 'INBOX',
      resourceId: conflictExport.id,
      effect: 'DENY',
      actions: ['EXPORT'],
      purpose: EXPORT_PURPOSE,
      maxSensitivity: 3,
    });
    await addGrant(self, {
      resourceType: 'INBOX',
      resourceId: conflictRead.id,
      effect: 'ALLOW',
      actions: ['READ'],
      purpose: CONTENT_PURPOSE,
      maxSensitivity: 3,
    });
    await addGrant(self, {
      resourceType: 'INBOX',
      resourceId: conflictRead.id,
      effect: 'DENY',
      actions: ['READ'],
      purpose: CONTENT_PURPOSE,
      maxSensitivity: 3,
    });

    // Expired DENY must no longer block export.
    const pastCreated = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
    const pastExpiry = new Date(Date.now() - 3600 * 1000).toISOString();
    await addGrant(self, {
      resourceType: 'INBOX',
      resourceId: expiredDeny.id,
      effect: 'DENY',
      actions: ['EXPORT'],
      purpose: EXPORT_PURPOSE,
      maxSensitivity: 3,
      createdAt: pastCreated,
      expiresAt: pastExpiry,
    });

    // Revoked DENY must no longer block export.
    await addGrant(self, {
      resourceType: 'INBOX',
      resourceId: revokedDeny.id,
      effect: 'DENY',
      actions: ['EXPORT'],
      purpose: EXPORT_PURPOSE,
      maxSensitivity: 3,
    });
    await migratorPool.query(
      `update iam.grant set revoked_at = greatest(now(), created_at)
        where workspace_id = $1::uuid and principal_id = $2::uuid
          and resource_type = 'INBOX' and resource_id = $3::uuid and revoked_at is null`,
      [owner.workspaceId, owner.principalId, revokedDeny.id],
    );

    // Revoked DENY on a DOCUMENT also stops blocking, so the original is exported and verified.
    await addGrant(self, {
      resourceType: 'DOCUMENT',
      resourceId: document.id,
      effect: 'DENY',
      actions: ['READ', 'EXPORT'],
      purpose: EXPORT_PURPOSE,
      maxSensitivity: 3,
    });
    await migratorPool.query(
      `update iam.grant set revoked_at = greatest(now(), created_at)
        where workspace_id = $1::uuid and principal_id = $2::uuid
          and resource_type = 'DOCUMENT' and resource_id = $3::uuid and revoked_at is null`,
      [owner.workspaceId, owner.principalId, document.id],
    );

    // Expired and revoked workspace-level DENY grants for EXPORT are ignored too.
    await addGrant(self, {
      resourceType: 'WORKSPACE',
      resourceId: owner.workspaceId,
      effect: 'DENY',
      actions: ['EXPORT'],
      purpose: EXPORT_PURPOSE,
      maxSensitivity: 3,
      createdAt: pastCreated,
      expiresAt: pastExpiry,
    });
    await addGrant(self, {
      resourceType: 'WORKSPACE',
      resourceId: owner.workspaceId,
      effect: 'DENY',
      actions: ['EXPORT'],
      purpose: EXPORT_PURPOSE,
      maxSensitivity: 3,
    });
    await migratorPool.query(
      `update iam.grant set revoked_at = greatest(now(), created_at)
        where workspace_id = $1::uuid and principal_id = $2::uuid
          and resource_type = 'WORKSPACE' and resource_id = $1::uuid
          and revoked_at is null and expires_at > now()`,
      [owner.workspaceId, owner.principalId],
    );

    const response = await injectRequest('POST', '/api/v1/export', {
      headers: authed(auth),
      payload: { confirmed: true, includeOriginals: true },
    });
    expect(response.statusCode).toBe(200);
    const bundle = (response.json() as { data: ExportBundle }).data;
    const exportedIds = bundle.entries.map((entry) => entry.id);
    expect(exportedIds).toContain(expiredDeny.id);
    expect(exportedIds).toContain(revokedDeny.id);
    expect(exportedIds).toContain(normal.id);
    expect(exportedIds).not.toContain(conflictExport.id);
    expect(exportedIds).not.toContain(conflictRead.id);
    expect(bundle.manifest.counts).toEqual({ entries: 3, documents: 1 });
    expect(bundle.documents).toHaveLength(1);
    expect(bundle.documents[0]?.original?.verified).toBe(true);
    expect(bundle.manifest.files).toHaveLength(1);
    for (const excluded of ['边界·ALLOW与DENY冲突（导出）', '边界·ALLOW与DENY冲突（读取）']) {
      expect(bundle.formats.entriesJsonl).not.toContain(excluded);
      expect(bundle.formats.entriesMarkdown).not.toContain(excluded);
    }
  });
});
