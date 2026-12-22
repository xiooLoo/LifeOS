import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import {
  appendAudit,
  archiveEntry,
  countDocuments,
  countEntries,
  createDocumentWithVersion,
  createEntry,
  findDocumentById,
  findEntryById,
  listAudit,
  listDocuments,
  listEntries,
  softDeleteEntry,
  updateEntry,
  type EntryTimeColumns,
} from '../../packages/database/src/core-repository.ts';
import { bootstrapOwner } from '../../packages/database/src/auth-repository.ts';
import { hashPassword } from '../../packages/database/src/credential.ts';
import {
  withIdentityTransaction,
  withTransaction,
} from '../../packages/database/src/iam-repository.ts';

const APP_URL = process.env.LIFEOS_TEST_APP_URL;
const MIGRATOR_URL = process.env.LIFEOS_TEST_MIGRATOR_URL;

if (!APP_URL || !MIGRATOR_URL) {
  throw new Error('LIFEOS_TEST_APP_URL and LIFEOS_TEST_MIGRATOR_URL are required.');
}

const appPool = new Pool({ connectionString: APP_URL, max: 4, application_name: 'lifeos_p406_core' });
const migratorPool = new Pool({
  connectionString: MIGRATOR_URL,
  max: 4,
  application_name: 'lifeos_p406_core_migrator',
});

const DAY: EntryTimeColumns = {
  precision: 'DAY',
  startDate: '2026-03-21',
  endDateExclusive: '2026-03-22',
  occurredAt: null,
  timezone: null,
  rawText: null,
};

const UNKNOWN: EntryTimeColumns = {
  precision: 'UNKNOWN',
  startDate: null,
  endDateExclusive: null,
  occurredAt: null,
  timezone: null,
  rawText: null,
};

const PASSWORD = 'correct horse battery staple';
let passwordHash = '';
let owner: { principalId: string; workspaceId: string };

beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD);
});

beforeEach(async () => {
  await migratorPool.query(
    `truncate table core.audit_log, core.document_version, core.document, core.entry,
       iam.credential, iam.session, iam.grant, iam.membership, iam.workspace, iam.principal cascade`,
  );
  owner = await withTransaction(migratorPool, (client) =>
    bootstrapOwner(client, {
      loginName: 'owner',
      passwordHash,
      displayName: 'Owner',
      workspaceName: 'Personal',
      workspaceType: 'PERSONAL',
    }),
  );
});

afterEach(async () => {
  // Leave the disposable database empty so local one-command startup can bootstrap/seed fresh.
  await migratorPool.query(
    `truncate table core.audit_log, core.document_version, core.document, core.entry,
       iam.credential, iam.session, iam.grant, iam.membership, iam.workspace, iam.principal cascade`,
  );
});

afterAll(async () => {
  await appPool.end();
  await migratorPool.end();
});

function ctx(): { principalId: string; workspaceId: string } {
  return { principalId: owner.principalId, workspaceId: owner.workspaceId };
}

describe('core schema RLS and privileges', () => {
  it('C01: default deny without context and workspace isolation', async () => {
    const entry = await withIdentityTransaction(appPool, ctx(), (client) =>
      createEntry(client, {
        workspaceId: owner.workspaceId,
        title: 'River walk',
        body: 'Synthetic note',
        time: DAY,
        sensitivity: 2,
      }),
    );

    const noContext = await withTransaction(appPool, (client) =>
      listEntries(client, { workspaceId: owner.workspaceId }),
    );
    expect(noContext).toEqual([]);

    await expect(
      withTransaction(appPool, (client) =>
        createEntry(client, {
          workspaceId: owner.workspaceId,
          title: 'No context',
          body: '',
          time: UNKNOWN,
          sensitivity: 2,
        }),
      ),
    ).rejects.toMatchObject({ code: '42501' });

    const otherWorkspaceId = randomUUID();
    await migratorPool.query(
      `insert into iam.workspace (id, owner_principal_id, name, workspace_type, status)
       values ($1::uuid, $2::uuid, 'Second', 'PROJECT', 'ACTIVE')`,
      [otherWorkspaceId, owner.principalId],
    );
    await migratorPool.query(
      `insert into iam.membership (workspace_id, principal_id, role, status)
       values ($1::uuid, $2::uuid, 'OWNER', 'ACTIVE')`,
      [otherWorkspaceId, owner.principalId],
    );

    const foreign = await withIdentityTransaction(
      appPool,
      { principalId: owner.principalId, workspaceId: otherWorkspaceId },
      (client) => listEntries(client, { workspaceId: owner.workspaceId }),
    );
    expect(foreign).toEqual([]);
    const ownVisible = await withIdentityTransaction(
      appPool,
      { principalId: owner.principalId, workspaceId: otherWorkspaceId },
      (client) => listEntries(client, { workspaceId: otherWorkspaceId }),
    );
    expect(ownVisible).toEqual([]);
    expect(entry.entry.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('C02: application role cannot delete or tamper with audit rows and only OWNER writes', async () => {
    await withIdentityTransaction(appPool, ctx(), async (client) => {
      await client.query('savepoint before_delete_priv');
      await expect(client.query('delete from core.entry')).rejects.toMatchObject({ code: '42501' });
      await client.query('rollback to savepoint before_delete_priv');
    });
    await withIdentityTransaction(appPool, ctx(), async (client) => {
      await appendAudit(client, {
        workspaceId: owner.workspaceId,
        action: 'ENTRY_CREATE',
        resourceType: 'ENTRY',
        resourceId: null,
      });
      await client.query('savepoint before_delete_priv');
      await expect(client.query('delete from core.audit_log')).rejects.toMatchObject({ code: '42501' });
      await client.query('rollback to savepoint before_delete_priv');
      await expect(client.query("update core.audit_log set action = 'EXPORT_CREATE'")).rejects.toMatchObject({
        code: '42501',
      });
    });

    const agentId = randomUUID();
    await migratorPool.query(
      `insert into iam.principal (id, principal_type, display_name, status)
       values ($1::uuid, 'AGENT', 'Readonly agent', 'ACTIVE')`,
      [agentId],
    );
    await migratorPool.query(
      `insert into iam.membership (workspace_id, principal_id, role, status)
       values ($1::uuid, $2::uuid, 'MEMBER', 'ACTIVE')`,
      [owner.workspaceId, agentId],
    );
    await expect(
      withIdentityTransaction(
        appPool,
        { principalId: agentId, workspaceId: owner.workspaceId },
        (client) =>
          createEntry(client, {
            workspaceId: owner.workspaceId,
            title: 'Agent attempt',
            body: '',
            time: UNKNOWN,
            sensitivity: 2,
          }),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('C03: entry CRUD, idempotency, optimistic versioning, soft delete and audit', async () => {
    const key = 'capture-001';
    const first = await withIdentityTransaction(appPool, ctx(), (client) =>
      createEntry(client, {
        workspaceId: owner.workspaceId,
        title: '沿着河岸，走到春天',
        body: '经过木桥时，河对岸的玉兰已经开花。',
        time: DAY,
        sensitivity: 2,
        idempotencyKey: key,
      }),
    );
    expect(first.created).toBe(true);
    expect(first.entry.status).toBe('INBOX');
    expect(first.entry.startDate).toBe('2026-03-21');

    const replay = await withIdentityTransaction(appPool, ctx(), (client) =>
      createEntry(client, {
        workspaceId: owner.workspaceId,
        title: '沿着河岸，走到春天',
        body: '经过木桥时，河对岸的玉兰已经开花。',
        time: DAY,
        sensitivity: 2,
        idempotencyKey: key,
      }),
    );
    expect(replay.created).toBe(false);
    expect(replay.entry.id).toBe(first.entry.id);

    const searchHit = await withIdentityTransaction(appPool, ctx(), (client) =>
      listEntries(client, { workspaceId: owner.workspaceId, query: '玉兰' }),
    );
    expect(searchHit.map((row) => row.id)).toEqual([first.entry.id]);
    const searchMiss = await withIdentityTransaction(appPool, ctx(), (client) =>
      listEntries(client, { workspaceId: owner.workspaceId, query: '不存在' }),
    );
    expect(searchMiss).toEqual([]);

    const updated = await withIdentityTransaction(appPool, ctx(), (client) =>
      updateEntry(client, {
        workspaceId: owner.workspaceId,
        entryId: first.entry.id,
        expectedVersion: 1,
        title: '沿着河岸，走到春天（修订）',
        body: '补充：玉兰之后还有樱花。',
        time: DAY,
        sensitivity: 3,
      }),
    );
    expect(updated?.version).toBe(2);

    const stale = await withIdentityTransaction(appPool, ctx(), (client) =>
      updateEntry(client, {
        workspaceId: owner.workspaceId,
        entryId: first.entry.id,
        expectedVersion: 1,
        title: 'stale',
        body: '',
        time: DAY,
        sensitivity: 2,
      }),
    );
    expect(stale).toBeNull();

    const archived = await withIdentityTransaction(appPool, ctx(), (client) =>
      archiveEntry(client, owner.workspaceId, first.entry.id, 2),
    );
    expect(archived?.status).toBe('ARCHIVED');
    expect(archived?.archivedAt).not.toBeNull();

    const archivedTwice = await withIdentityTransaction(appPool, ctx(), (client) =>
      archiveEntry(client, owner.workspaceId, first.entry.id, 3),
    );
    expect(archivedTwice).toBeNull();

    const second = await withIdentityTransaction(appPool, ctx(), (client) =>
      createEntry(client, {
        workspaceId: owner.workspaceId,
        title: '待整理',
        body: '',
        time: UNKNOWN,
        sensitivity: 1,
      }),
    );
    await withIdentityTransaction(appPool, ctx(), (client) =>
      appendAudit(client, {
        workspaceId: owner.workspaceId,
        action: 'ENTRY_CREATE',
        resourceType: 'ENTRY',
        resourceId: first.entry.id,
        metadata: { source: 'test' },
      }),
    );
    const counts = await withIdentityTransaction(appPool, ctx(), async (client) => ({
      inbox: await countEntries(client, owner.workspaceId, 'INBOX'),
      archived: await countEntries(client, owner.workspaceId, 'ARCHIVED'),
    }));
    expect(counts).toEqual({ inbox: 1, archived: 1 });

    const deleted = await withIdentityTransaction(appPool, ctx(), (client) =>
      softDeleteEntry(client, owner.workspaceId, second.entry.id, 1),
    );
    expect(deleted?.deletedAt).not.toBeNull();
    const afterDelete = await withIdentityTransaction(appPool, ctx(), (client) =>
      findEntryById(client, owner.workspaceId, second.entry.id),
    );
    expect(afterDelete).toBeNull();

    const audit = await withIdentityTransaction(appPool, ctx(), (client) =>
      listAudit(client, { workspaceId: owner.workspaceId, limit: 10 }),
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]?.metadata).toEqual({ source: 'test' });
  });

  it('C04: documents and immutable versions are workspace scoped', async () => {
    const sha = 'a'.repeat(64);
    const doc = await withIdentityTransaction(appPool, ctx(), (client) =>
      createDocumentWithVersion(client, {
        workspaceId: owner.workspaceId,
        title: '体检报告 2026',
        sensitivity: 3,
        filename: 'report.txt',
        mimeType: 'text/plain',
        byteSize: 128,
        sha256: sha,
        storageKey: `workspaces/${owner.workspaceId}/documents/test/v1`,
      }),
    );
    expect(doc.currentVersion).toBe(1);
    expect(doc.byteSize).toBe(128);
    expect(doc.filename).toBe('report.txt');

    const found = await withIdentityTransaction(appPool, ctx(), (client) =>
      findDocumentById(client, owner.workspaceId, doc.id),
    );
    expect(found?.id).toBe(doc.id);

    const hit = await withIdentityTransaction(appPool, ctx(), (client) =>
      listDocuments(client, { workspaceId: owner.workspaceId, query: '体检' }),
    );
    expect(hit.map((row) => row.id)).toEqual([doc.id]);
    const count = await withIdentityTransaction(appPool, ctx(), (client) =>
      countDocuments(client, owner.workspaceId),
    );
    expect(count).toBe(1);

    await expect(
      withIdentityTransaction(appPool, ctx(), (client) =>
        client.query("delete from core.document_version"),
      ),
    ).rejects.toMatchObject({ code: '42501' });

    await expect(
      withIdentityTransaction(appPool, ctx(), async (client) => {
        await client.query('savepoint before_dup_key');
        try {
          await createDocumentWithVersion(client, {
            workspaceId: owner.workspaceId,
            title: '重复 key',
            sensitivity: 1,
            filename: 'dup.txt',
            mimeType: 'text/plain',
            byteSize: 10,
            sha256: sha,
            storageKey: `workspaces/${owner.workspaceId}/documents/test/v1`,
          });
        } finally {
          await client.query('rollback to savepoint before_dup_key');
        }
      }),
    ).rejects.toMatchObject({ code: '23505' });
  });
});
