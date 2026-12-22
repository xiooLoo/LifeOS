import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetTestDatabase } from './helpers/test-db-guard.ts';
import { Pool } from 'pg';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createApiApp } from '../../apps/api/src/app.ts';
import {
  documentsMetadataJson,
  sha256Hex,
  verifyManifestDigest,
} from '../../apps/api/src/core/export-format.ts';
import type {
  AuditEvent,
  AuthSessionPayload,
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
  application_name: 'lifeos_wbr1_pagination_export_api',
});
const migratorPool = new Pool({
  connectionString: MIGRATOR_URL,
  max: 4,
  application_name: 'lifeos_wbr1_pagination_export_migrator',
});

const PASSWORD = 'correct horse battery staple';
const FIXED_TS = '2026-01-01T00:00:00.123456Z';
const PAGE_LIMIT = 100;
const BOUNDARY_COUNTS = [0, 100, 101, 200, 201, 500, 501, 1001] as const;

let passwordHash = '';
let storageRoot = '';
let app: NestFastifyApplication;
let owner: { principalId: string; workspaceId: string };

type LoginBody = { data: AuthSessionPayload };
type ErrorBody = { error: { code: string; message: string; requestId: string } };
type AuthContext = { cookie: string; csrf: string };

beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD);
  storageRoot = await mkdtemp(path.join(tmpdir(), 'lifeos-wbr1-pagination-'));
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

async function insertInboxEntries(workspaceId: string, count: number): Promise<void> {
  if (count === 0) {
    return;
  }
  await migratorPool.query(
    `insert into core.entry (
       workspace_id, title, body, time_precision, status, sensitivity, version,
       created_by, created_at, updated_at
     )
     select $1::uuid, '分页测试 记录 ' || g, '', 'UNKNOWN', 'INBOX', 1, 1,
            $2::uuid, $3::timestamptz, $3::timestamptz
       from generate_series(1, $4::int) as g`,
    [workspaceId, owner.principalId, FIXED_TS, count],
  );
}

async function insertArchivedEntries(workspaceId: string, count: number): Promise<void> {
  if (count === 0) {
    return;
  }
  await migratorPool.query(
    `insert into core.entry (
       workspace_id, title, body, time_precision, start_date, end_date_exclusive,
       status, archived_at, sensitivity, version, created_by, created_at, updated_at
     )
     select $1::uuid, '分页测试 时间轴 ' || g, '', 'DAY',
            date '2020-01-01' + (g % 97),
            date '2020-01-01' + (g % 97) + 1,
            'ARCHIVED', $3::timestamptz, 1, 1,
            $2::uuid, $3::timestamptz, $3::timestamptz
       from generate_series(1, $4::int) as g`,
    [workspaceId, owner.principalId, FIXED_TS, count],
  );
}

async function insertDocuments(workspaceId: string, count: number): Promise<void> {
  if (count === 0) {
    return;
  }
  await migratorPool.query(
    `insert into core.document (
       workspace_id, title, sensitivity, current_version, created_by, created_at, updated_at
     )
     select $1::uuid, '分页测试 资料 ' || g, 1, 1, $2::uuid, $3::timestamptz, $3::timestamptz
       from generate_series(1, $4::int) as g`,
    [workspaceId, owner.principalId, FIXED_TS, count],
  );
  await migratorPool.query(
    `insert into core.document_version (
       workspace_id, document_id, version, filename, mime_type, byte_size,
       sha256, storage_key, created_by, created_at
     )
     select d.workspace_id, d.id, 1, 'file-' || right(d.id::text, 8) || '.txt',
            'text/plain', 4, repeat('a', 64),
            'workspaces/' || d.workspace_id || '/documents/' || d.id || '/v1',
            $2::uuid, $3::timestamptz
       from core.document d
      where d.workspace_id = $1::uuid`,
    [workspaceId, owner.principalId, FIXED_TS],
  );
}

async function expectedIds(sql: string, params: unknown[]): Promise<string[]> {
  const { rows } = await migratorPool.query<{ id: string }>(sql, params);
  return rows.map((row) => row.id);
}

async function collectUpdatedPages<T extends { id: string }>(
  baseUrl: string,
  workspaceId: string,
  auth: AuthContext,
): Promise<{ ids: string[]; total: number; pages: number }> {
  const ids: string[] = [];
  let cursor: string | null = null;
  let total = 0;
  let pages = 0;
  for (;;) {
    const url =
      cursor === null
        ? `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}limit=${PAGE_LIMIT}`
        : `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}limit=${PAGE_LIMIT}&cursor=${encodeURIComponent(cursor)}`;
    const response = await injectRequest('GET', url, {
      headers: authed(auth, { 'x-lifeos-workspace-id': workspaceId }),
    });
    expect(response.statusCode).toBe(200);
    const page = (response.json() as { data: PagedResult<T> }).data;
    ids.push(...page.items.map((item) => item.id));
    total = page.total;
    pages += 1;
    if (pages > 100) {
      throw new Error('Pagination did not terminate.');
    }
    if (page.nextCursor === null) {
      break;
    }
    if (page.nextCursor === cursor) {
      throw new Error('Pagination cursor did not advance.');
    }
    cursor = page.nextCursor;
  }
  return { ids, total, pages };
}

async function collectSearchPages(
  query: string,
  workspaceId: string,
  auth: AuthContext,
): Promise<{
  entryIds: string[];
  documentIds: string[];
  totals: { entries: number; documents: number };
  pages: number;
}> {
  const entryIds: string[] = [];
  const documentIds: string[] = [];
  let totals = { entries: 0, documents: 0 };
  let cursor: string | null = null;
  let pages = 0;
  for (;;) {
    const encoded = encodeURIComponent(query);
    const url =
      cursor === null
        ? `/api/v1/search?q=${encoded}&limit=${PAGE_LIMIT}`
        : `/api/v1/search?q=${encoded}&limit=${PAGE_LIMIT}&cursor=${encodeURIComponent(cursor)}`;
    const response = await injectRequest('GET', url, {
      headers: authed(auth, { 'x-lifeos-workspace-id': workspaceId }),
    });
    expect(response.statusCode).toBe(200);
    const result = (response.json() as { data: SearchResult }).data;
    entryIds.push(...result.entries.map((row) => row.id));
    documentIds.push(...result.documents.map((row) => row.id));
    totals = result.totals;
    pages += 1;
    if (pages > 100) {
      throw new Error('Search pagination did not terminate.');
    }
    if (result.nextCursor === null) {
      break;
    }
    if (result.nextCursor === cursor) {
      throw new Error('Search pagination cursor did not advance.');
    }
    cursor = result.nextCursor;
  }
  return { entryIds, documentIds, totals, pages };
}

function assertNoDuplicates(ids: string[]): void {
  expect(new Set(ids).size).toBe(ids.length);
}

describe('stable cursor pagination', () => {
  it('L01: entries, documents, timeline and search paginate 0..1001 rows without gaps or duplicates at identical timestamps', async () => {
    const auth = await login();

    for (const count of BOUNDARY_COUNTS) {
      const contentWorkspaceId = await createWorkspace(`分页矩阵内容-${count}`);
      const timelineWorkspaceId = await createWorkspace(`分页矩阵时间轴-${count}`);
      await insertInboxEntries(contentWorkspaceId, count);
      await insertDocuments(contentWorkspaceId, count);
      await insertArchivedEntries(timelineWorkspaceId, count);

      const expectedEntries = await expectedIds(
        `select id from core.entry
            where workspace_id = $1::uuid and status = 'INBOX' and deleted_at is null
            order by updated_at desc, id desc`,
        [contentWorkspaceId],
      );
      const expectedDocuments = await expectedIds(
        `select d.id from core.document d
            where d.workspace_id = $1::uuid and d.deleted_at is null
            order by d.updated_at desc, d.id desc`,
        [contentWorkspaceId],
      );
      const expectedTimeline = await expectedIds(
        `select id from core.entry
            where workspace_id = $1::uuid and status = 'ARCHIVED' and deleted_at is null
            order by coalesce(start_date, '-infinity'::date) desc, updated_at desc, id desc`,
        [timelineWorkspaceId],
      );

      const entriesPage = await collectUpdatedPages<EntrySummary>(
        '/api/v1/entries?status=INBOX',
        contentWorkspaceId,
        auth,
      );
      expect(entriesPage.total).toBe(count);
      expect(entriesPage.ids).toEqual(expectedEntries);
      assertNoDuplicates(entriesPage.ids);

      const documentsPage = await collectUpdatedPages<DocumentSummary>(
        '/api/v1/documents',
        contentWorkspaceId,
        auth,
      );
      expect(documentsPage.total).toBe(count);
      expect(documentsPage.ids).toEqual(expectedDocuments);
      assertNoDuplicates(documentsPage.ids);

      const timelinePage = await collectUpdatedPages<EntrySummary>(
        '/api/v1/entries?status=ARCHIVED',
        timelineWorkspaceId,
        auth,
      );
      expect(timelinePage.total).toBe(count);
      expect(timelinePage.ids).toEqual(expectedTimeline);
      assertNoDuplicates(timelinePage.ids);

      const search = await collectSearchPages('分页测试', contentWorkspaceId, auth);
      expect(search.totals).toEqual({ entries: count, documents: count });
      expect(search.entryIds).toEqual(expectedEntries);
      expect(search.documentIds).toEqual(expectedDocuments);
      assertNoDuplicates(search.entryIds);
      assertNoDuplicates(search.documentIds);
    }
  }, 60_000);

  it('L02: search keeps paginating the remaining stream when entries finish before documents', async () => {
    const auth = await login();
    const workspaceId = await createWorkspace('分页矩阵非对称搜索');
    await insertInboxEntries(workspaceId, 101);
    await insertDocuments(workspaceId, 3);

    const expectedEntries = await expectedIds(
      `select id from core.entry
          where workspace_id = $1::uuid and status = 'INBOX' and deleted_at is null
          order by updated_at desc, id desc`,
      [workspaceId],
    );
    const expectedDocuments = await expectedIds(
      `select d.id from core.document d
          where d.workspace_id = $1::uuid and d.deleted_at is null
          order by d.updated_at desc, d.id desc`,
      [workspaceId],
    );

    const search = await collectSearchPages('分页测试', workspaceId, auth);
    expect(search.totals).toEqual({ entries: 101, documents: 3 });
    expect(search.entryIds).toEqual(expectedEntries);
    expect(search.documentIds).toEqual(expectedDocuments);
    expect(search.pages).toBe(2);
    assertNoDuplicates(search.entryIds);
    assertNoDuplicates(search.documentIds);
  }, 30_000);

  it('L03: rejects malformed or mismatched cursors without returning partial rows', async () => {
    const auth = await login();
    const workspaceId = await createWorkspace('游标校验');
    await insertInboxEntries(workspaceId, 2);
    await insertArchivedEntries(workspaceId, 2);
    await insertDocuments(workspaceId, 2);
    const headers = authed(auth, { 'x-lifeos-workspace-id': workspaceId });

    const badEntries = await injectRequest('GET', '/api/v1/entries?cursor=not-a-cursor', {
      headers,
    });
    expect(badEntries.statusCode).toBe(400);
    expect((badEntries.json() as ErrorBody).error.code).toBe('INVALID_CURSOR');

    const badSearch = await injectRequest('GET', '/api/v1/search?q=x&cursor=not-a-cursor', {
      headers,
    });
    expect(badSearch.statusCode).toBe(400);
    expect((badSearch.json() as ErrorBody).error.code).toBe('INVALID_CURSOR');

    const inboxFirst = await injectRequest('GET', '/api/v1/entries?status=INBOX&limit=1', {
      headers,
    });
    expect(inboxFirst.statusCode).toBe(200);
    const inboxCursor = (inboxFirst.json() as { data: PagedResult<EntrySummary> }).data.nextCursor;
    expect(inboxCursor).not.toBeNull();

    const timelineFirst = await injectRequest('GET', '/api/v1/entries?status=ARCHIVED&limit=1', {
      headers,
    });
    expect(timelineFirst.statusCode).toBe(200);
    const timelineCursor = (timelineFirst.json() as { data: PagedResult<EntrySummary> }).data
      .nextCursor;
    expect(timelineCursor).not.toBeNull();

    // Each cursor kind is bound to its ordering mode and cannot be reused across modes.
    const crossMode = await injectRequest(
      'GET',
      `/api/v1/entries?status=ARCHIVED&limit=1&cursor=${encodeURIComponent(inboxCursor ?? '')}`,
      { headers },
    );
    expect(crossMode.statusCode).toBe(400);
    expect((crossMode.json() as ErrorBody).error.code).toBe('INVALID_CURSOR');

    const crossModeReverse = await injectRequest(
      'GET',
      `/api/v1/entries?status=INBOX&limit=1&cursor=${encodeURIComponent(timelineCursor ?? '')}`,
      { headers },
    );
    expect(crossModeReverse.statusCode).toBe(400);
    expect((crossModeReverse.json() as ErrorBody).error.code).toBe('INVALID_CURSOR');

    const searchFirst = await injectRequest(
      'GET',
      `/api/v1/search?q=${encodeURIComponent('分页测试')}&limit=1`,
      { headers },
    );
    expect(searchFirst.statusCode).toBe(200);
    const searchNext = (searchFirst.json() as { data: SearchResult }).data.nextCursor;
    expect(searchNext).not.toBeNull();

    // A search cursor is bound to the original keyword.
    const keywordMismatch = await injectRequest(
      'GET',
      `/api/v1/search?q=${encodeURIComponent('其他关键词')}&limit=1&cursor=${encodeURIComponent(searchNext ?? '')}`,
      { headers },
    );
    expect(keywordMismatch.statusCode).toBe(400);
    expect((keywordMismatch.json() as ErrorBody).error.code).toBe('INVALID_CURSOR');
  });
});

describe('consistent snapshot export', () => {
  it('E01: exports all rows beyond the 200-row batch with counts, formats and a verifiable manifest', async () => {
    const auth = await login();
    const workspaceId = await createWorkspace('导出全量-501');
    await insertInboxEntries(workspaceId, 501);
    await insertDocuments(workspaceId, 501);

    const response = await injectRequest('POST', '/api/v1/export', {
      headers: authed(auth, { 'x-lifeos-workspace-id': workspaceId }),
      payload: { confirmed: true },
    });
    expect(response.statusCode).toBe(200);
    const bundle = (response.json() as { data: ExportBundle }).data;

    expect(bundle.manifest.scope).toBe('METADATA_ONLY');
    expect(bundle.manifest.originalsIncluded).toBe(false);
    expect(bundle.manifest.backupIncluded).toBe(false);
    expect(bundle.manifest.counts).toEqual({ entries: 501, documents: 501 });
    expect(bundle.manifest.files).toHaveLength(501);
    expect(bundle.manifest.files.every((file) => file.originalIncluded === false)).toBe(true);
    expect(bundle.entries).toHaveLength(501);
    expect(bundle.documents).toHaveLength(501);
    expect(new Set(bundle.entries.map((row) => row.id)).size).toBe(501);
    expect(new Set(bundle.documents.map((row) => row.id)).size).toBe(501);
    expect(bundle.documents.every((row) => row.original === undefined)).toBe(true);

    const jsonlLines = bundle.formats.entriesJsonl.trimEnd().split('\n');
    expect(jsonlLines).toHaveLength(501);
    const csvLines = bundle.formats.documentsCsv.trimEnd().split('\n');
    expect(csvLines).toHaveLength(502);
    expect(csvLines[0]).toContain('original_included');
    expect(bundle.formats.entriesMarkdown).toContain('- 记录数：501');

    expect(bundle.manifest.integrity.complete).toBe(true);
    expect(bundle.manifest.integrity.checksumAlgorithm).toBe('sha256');
    expect(bundle.manifest.integrity.entriesSha256).toBe(sha256Hex(bundle.formats.entriesJsonl));
    expect(bundle.manifest.integrity.documentsSha256).toBe(
      sha256Hex(documentsMetadataJson(bundle.documents)),
    );
    expect(bundle.manifest.integrity.manifestSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyManifestDigest(bundle.manifest)).toBe(true);
    expect(
      verifyManifestDigest({ ...bundle.manifest, counts: { entries: 500, documents: 501 } }),
    ).toBe(false);

    const audit = await injectRequest('GET', '/api/v1/audit?limit=5', {
      headers: authed(auth, { 'x-lifeos-workspace-id': workspaceId }),
    });
    expect(audit.statusCode).toBe(200);
    const events = (audit.json() as { data: AuditEvent[] }).data;
    const exportEvent = events.find((event) => event.action === 'EXPORT_CREATE');
    expect(exportEvent).toBeDefined();
    expect(exportEvent?.metadata).toMatchObject({
      scope: 'METADATA_ONLY',
      originalsIncluded: false,
      entries: 501,
      documents: 501,
    });
  }, 30_000);

  it('E02: export with originals verifies every original and fails closed without a success bundle on corruption', async () => {
    const auth = await login();
    const workspaceId = await createWorkspace('导出原件校验');
    const headers = authed(auth, { 'x-lifeos-workspace-id': workspaceId });

    const contents = [
      Buffer.from('春江潮水连海平，海上明月共潮生。\n', 'utf8'),
      Buffer.from('海上生明月，天涯共此时。\n', 'utf8'),
    ];
    const uploaded: { summary: DocumentSummary; content: Buffer }[] = [];
    for (const [index, content] of contents.entries()) {
      const upload = await injectRequest('POST', '/api/v1/documents', {
        headers,
        payload: {
          title: `原件校验文档-${index + 1}`,
          filename: `original-${index + 1}.txt`,
          contentBase64: content.toString('base64'),
          sensitivity: 1,
        },
      });
      expect(upload.statusCode).toBe(201);
      uploaded.push({
        summary: (upload.json() as { data: DocumentSummary }).data,
        content,
      });
    }

    const metadataOnly = await injectRequest('POST', '/api/v1/export', {
      headers,
      payload: { confirmed: true },
    });
    expect(metadataOnly.statusCode).toBe(200);
    const metadataBundle = (metadataOnly.json() as { data: ExportBundle }).data;
    expect(metadataBundle.manifest.scope).toBe('METADATA_ONLY');
    expect(metadataBundle.documents.every((row) => row.original === undefined)).toBe(true);
    expect(metadataBundle.formats.documentsCsv).toContain('false');
    expect(verifyManifestDigest(metadataBundle.manifest)).toBe(true);

    const withOriginals = await injectRequest('POST', '/api/v1/export', {
      headers,
      payload: { confirmed: true, includeOriginals: true },
    });
    expect(withOriginals.statusCode).toBe(200);
    const bundle = (withOriginals.json() as { data: ExportBundle }).data;
    expect(bundle.manifest.scope).toBe('METADATA_AND_ORIGINALS');
    expect(bundle.manifest.originalsIncluded).toBe(true);
    expect(bundle.manifest.backupIncluded).toBe(false);
    expect(bundle.manifest.files.every((file) => file.originalIncluded === true)).toBe(true);
    expect(verifyManifestDigest(bundle.manifest)).toBe(true);
    expect(bundle.formats.documentsCsv).toContain('true');
    for (const created of uploaded) {
      const exported = bundle.documents.find((row) => row.id === created.summary.id);
      expect(exported?.original).toBeDefined();
      expect(exported?.original?.verified).toBe(true);
      expect(exported?.original?.sha256).toBe(created.summary.sha256);
      expect(
        Buffer.from(exported?.original?.contentBase64 ?? '', 'base64').equals(created.content),
      ).toBe(true);
    }

    const auditBefore = await injectRequest('GET', '/api/v1/audit?limit=200', { headers });
    const auditCountBefore = (auditBefore.json() as { data: AuditEvent[] }).data.length;

    const [first] = uploaded;
    if (first === undefined) {
      throw new Error('Expected at least one uploaded document.');
    }
    const vaultFile = path.join(
      storageRoot,
      'vault',
      'workspaces',
      workspaceId,
      'documents',
      first.summary.id,
      'v1',
    );
    await writeFile(vaultFile, Buffer.from('tampered-content', 'utf8'));

    const corrupted = await injectRequest('POST', '/api/v1/export', {
      headers,
      payload: { confirmed: true, includeOriginals: true },
    });
    expect(corrupted.statusCode).toBe(500);
    const corruptedBody = corrupted.json() as { error?: ErrorBody['error']; data?: unknown };
    expect(corruptedBody.data).toBeUndefined();
    expect(corruptedBody.error?.code).toBe('EXPORT_FAILED');

    const auditAfterCorrupt = await injectRequest('GET', '/api/v1/audit?limit=200', { headers });
    expect((auditAfterCorrupt.json() as { data: AuditEvent[] }).data.length).toBe(auditCountBefore);

    // Missing original must also fail closed.
    await writeFile(vaultFile, first.content);
    const second = uploaded[1];
    if (second !== undefined) {
      const secondFile = path.join(
        storageRoot,
        'vault',
        'workspaces',
        workspaceId,
        'documents',
        second.summary.id,
        'v1',
      );
      await unlink(secondFile);
    }
    const missing = await injectRequest('POST', '/api/v1/export', {
      headers,
      payload: { confirmed: true, includeOriginals: true },
    });
    expect(missing.statusCode).toBe(500);
    const missingBody = missing.json() as { error?: ErrorBody['error']; data?: unknown };
    expect(missingBody.data).toBeUndefined();
    expect(missingBody.error?.code).toBe('EXPORT_FAILED');

    // Metadata-only export still succeeds when a binary is unavailable.
    const metadataAfter = await injectRequest('POST', '/api/v1/export', {
      headers,
      payload: { confirmed: true },
    });
    expect(metadataAfter.statusCode).toBe(200);
    expect((metadataAfter.json() as { data: ExportBundle }).data.manifest.counts.documents).toBe(2);
  });

  it('E03: exports an empty workspace with complete integrity metadata and SHA-256 helper sanity', async () => {
    const auth = await login();
    const response = await injectRequest('POST', '/api/v1/export', {
      headers: authed(auth),
      payload: { confirmed: true },
    });
    expect(response.statusCode).toBe(200);
    const bundle = (response.json() as { data: ExportBundle }).data;
    expect(bundle.manifest.counts).toEqual({ entries: 0, documents: 0 });
    expect(bundle.entries).toEqual([]);
    expect(bundle.documents).toEqual([]);
    expect(bundle.formats.entriesJsonl).toBe('');
    expect(bundle.formats.documentsCsv.trimEnd().split('\n')).toHaveLength(1);
    expect(bundle.manifest.integrity.complete).toBe(true);
    expect(bundle.manifest.integrity.entriesSha256).toBe(
      createHash('sha256').update('', 'utf8').digest('hex'),
    );
    expect(verifyManifestDigest(bundle.manifest)).toBe(true);
  });

  it('E04: export traversal is complete and duplicate-free at every boundary count with identical timestamps', async () => {
    const auth = await login();
    for (const count of BOUNDARY_COUNTS) {
      const workspaceId = await createWorkspace(`导出边界-${count}`);
      await insertInboxEntries(workspaceId, count);
      await insertDocuments(workspaceId, count);

      const response = await injectRequest('POST', '/api/v1/export', {
        headers: authed(auth, { 'x-lifeos-workspace-id': workspaceId }),
        payload: { confirmed: true },
      });
      expect(response.statusCode).toBe(200);
      const bundle = (response.json() as { data: ExportBundle }).data;
      expect(bundle.manifest.counts).toEqual({ entries: count, documents: count });
      expect(bundle.entries).toHaveLength(count);
      expect(bundle.documents).toHaveLength(count);
      expect(new Set(bundle.entries.map((row) => row.id)).size).toBe(count);
      expect(new Set(bundle.documents.map((row) => row.id)).size).toBe(count);
      expect(bundle.manifest.files).toHaveLength(count);
      expect(
        bundle.formats.entriesJsonl === ''
          ? 0
          : bundle.formats.entriesJsonl.trimEnd().split('\n').length,
      ).toBe(count);
      expect(bundle.formats.documentsCsv.trimEnd().split('\n')).toHaveLength(count + 1);
      expect(verifyManifestDigest(bundle.manifest)).toBe(true);
    }
  }, 60_000);

  it('L04: timeline orders by Asia/Shanghai event time with undated rows last and page-consistent cursors', async () => {
    const auth = await login();
    const workspaceId = await createWorkspace('时间轴时区排序');

    const createArchived = async (
      title: string,
      date: string | Record<string, unknown>,
    ): Promise<EntrySummary> => {
      const created = await injectRequest('POST', '/api/v1/entries', {
        headers: authed(auth, { 'x-lifeos-workspace-id': workspaceId }),
        payload: { title, body: '', date, sensitivity: 1 },
      });
      expect(created.statusCode).toBe(200);
      const entry = (created.json() as { data: EntrySummary }).data;
      const archived = await injectRequest('POST', `/api/v1/entries/${entry.id}/archive`, {
        headers: authed(auth, { 'x-lifeos-workspace-id': workspaceId }),
        payload: { version: entry.version },
      });
      expect(archived.statusCode).toBe(200);
      return (archived.json() as { data: EntrySummary }).data;
    };

    // Local Asia/Shanghai calendar: 2026-01-01 09:00 / 00:30 (two rows) / 00:00
    // (DAY), then 2025-12-31 23:59 and 2025-12-31 00:00 (DAY).
    const instantNine = await createArchived('同一日·上午九时', {
      precision: 'INSTANT',
      occurredAt: '2026-01-01T01:00:00Z',
      timezone: 'Asia/Shanghai',
    });
    const instantCrossYearA = await createArchived('跨年·零点三十分甲', {
      precision: 'INSTANT',
      occurredAt: '2025-12-31T16:30:00Z',
      timezone: 'Asia/Shanghai',
    });
    const instantCrossYearB = await createArchived('跨年·零点三十分乙', {
      precision: 'INSTANT',
      occurredAt: '2025-12-31T16:30:00Z',
      timezone: 'Asia/Shanghai',
    });
    const dayNewYear = await createArchived('元旦·整日', '2026-01-01');
    const instantLate = await createArchived('跨年前夜·二三时五十九分', {
      precision: 'INSTANT',
      occurredAt: '2025-12-31T15:59:00Z',
      timezone: 'Asia/Shanghai',
    });
    const dayOldYear = await createArchived('旧年·最后一日', '2025-12-31');
    const intervalOpenStart = await createArchived('开放起点区间', {
      precision: 'INTERVAL',
      rawText: '某个冬天之前',
      endDateExclusive: '2025-06-01',
    });
    const unknown = await createArchived('时间未详', '');

    // Identical updated_at forces id DESC tie-breaks and proves the cursor key
    // matches the ORDER BY key across pages.
    await migratorPool.query(
      `update core.entry set updated_at = $2::timestamptz where workspace_id = $1::uuid`,
      [workspaceId, FIXED_TS],
    );

    const byIdDesc = (a: EntrySummary, b: EntrySummary): number =>
      a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
    const expectedIds: string[] = [
      instantNine.id,
      ...[instantCrossYearA, instantCrossYearB].sort(byIdDesc).map((entry) => entry.id),
      dayNewYear.id,
      instantLate.id,
      dayOldYear.id,
      ...[intervalOpenStart, unknown].sort(byIdDesc).map((entry) => entry.id),
    ];

    const ids: string[] = [];
    let cursor: string | null = null;
    let total = -1;
    let pages = 0;
    for (;;) {
      const query = cursor === null ? 'limit=2' : `limit=2&cursor=${encodeURIComponent(cursor)}`;
      const response = await injectRequest('GET', `/api/v1/entries?status=ARCHIVED&${query}`, {
        headers: authed(auth, { 'x-lifeos-workspace-id': workspaceId }),
      });
      expect(response.statusCode).toBe(200);
      const page = (response.json() as { data: PagedResult<EntrySummary> }).data;
      ids.push(...page.items.map((item) => item.id));
      total = page.total;
      pages += 1;
      if (page.nextCursor === null) {
        break;
      }
      cursor = page.nextCursor;
    }

    expect(total).toBe(8);
    expect(pages).toBe(4);
    expect(new Set(ids).size).toBe(8);
    expect(ids).toEqual(expectedIds);
    // Cross-year instant is grouped under 2026 while the night-before instant
    // stays in 2025; undated rows are last and never interleaved.
    expect(ids.indexOf(instantNine.id)).toBeLessThan(ids.indexOf(instantCrossYearA.id));
    expect(ids.indexOf(dayNewYear.id)).toBeLessThan(ids.indexOf(instantLate.id));
    expect(ids.indexOf(instantLate.id)).toBeLessThan(ids.indexOf(dayOldYear.id));
    expect(ids.indexOf(dayOldYear.id)).toBeLessThan(ids.indexOf(intervalOpenStart.id));
    expect(ids.indexOf(dayOldYear.id)).toBeLessThan(ids.indexOf(unknown.id));
  });
});
