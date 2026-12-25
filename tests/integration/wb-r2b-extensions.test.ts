import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { resetTestDatabase } from './helpers/test-db-guard.ts';
import { bootstrapOwner } from '../../packages/database/src/auth-repository.ts';
import { hashPassword } from '../../packages/database/src/credential.ts';
import {
  withIdentityTransaction,
  withTransaction,
} from '../../packages/database/src/iam-repository.ts';
import {
  addDocumentVersion,
  attachTag,
  createInboxItem,
  createMemoryEntry,
  createPerson,
  createPlace,
  createRelation,
  createTag,
  createVaultBlob,
  createVaultDocument,
  searchIndexedDocuments,
  updateMemoryEntry,
} from '../../packages/database/src/extension-repository.ts';

const APP_URL = process.env.LIFEOS_TEST_APP_URL;
const MIGRATOR_URL = process.env.LIFEOS_TEST_MIGRATOR_URL;
if (!APP_URL || !MIGRATOR_URL) {
  throw new Error('LIFEOS_TEST_APP_URL and LIFEOS_TEST_MIGRATOR_URL are required.');
}

const appPool = new Pool({
  connectionString: APP_URL,
  max: 6,
  application_name: 'lifeos_p_wb_r2b_ext',
});
const migratorPool = new Pool({
  connectionString: MIGRATOR_URL,
  max: 4,
  application_name: 'lifeos_p_wb_r2b_ext_migrator',
});

let passwordHash = '';
let owner: { principalId: string; workspaceId: string };
let otherWorkspaceId = '';

function ctx(
  target: { principalId: string; workspaceId: string } = owner,
): { principalId: string; workspaceId: string } {
  return { principalId: target.principalId, workspaceId: target.workspaceId };
}

beforeAll(async () => {
  passwordHash = await hashPassword('correct horse battery staple');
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
  otherWorkspaceId = await withTransaction(migratorPool, async (client) => {
    const inserted = await client.query<{ id: string }>(
      `insert into iam.workspace (owner_principal_id, name, workspace_type, status)
       values ($1, 'OtherSpace', 'WORK', 'ACTIVE') returning id::text`,
      [owner.principalId],
    );
    const id = inserted.rows[0]?.id;
    if (id === undefined) {
      throw new Error('Failed to create second workspace');
    }
    await client.query(
      `insert into iam.membership (workspace_id, principal_id, role, status)
       values ($1, $2, 'OWNER', 'ACTIVE')`,
      [id, owner.principalId],
    );
    return id;
  });
});

afterEach(async () => {
  await resetTestDatabase(migratorPool, 'ALL');
});

afterAll(async () => {
  await appPool.end();
  await migratorPool.end();
});

describe('WB-R2B extension model', () => {
  it('E01: person, place, relation and tag enforce composite workspace FKs', async () => {
    const personId = await withIdentityTransaction(appPool, ctx(), (client) =>
      createPerson(client, {
        workspaceId: owner.workspaceId,
        displayName: 'Synthetic Person',
        birthday: '1990-05-01',
        birthdayPrecision: 'DAY',
        isSelf: true,
      }),
    );
    const placeId = await withIdentityTransaction(appPool, ctx(), (client) =>
      createPlace(client, {
        workspaceId: owner.workspaceId,
        name: 'Synthetic City',
        latitude: 31.23,
        longitude: 121.47,
        locationPrecision: 'CITY',
      }),
    );
    const relationId = await withIdentityTransaction(appPool, ctx(), (client) =>
      createRelation(client, {
        workspaceId: owner.workspaceId,
        fromEntityId: personId,
        toEntityId: placeId,
        relationType: 'LIVED_IN',
      }),
    );
    const tagId = await withIdentityTransaction(appPool, ctx(), (client) =>
      createTag(client, owner.workspaceId, 'synthetic-tag'),
    );
    await withIdentityTransaction(appPool, ctx(), (client) =>
      attachTag(client, owner.workspaceId, personId, tagId),
    );

    expect(relationId).not.toBe('');
    const counts = await withIdentityTransaction(appPool, ctx(), async (client) => {
      const p = await client.query<{ count: string }>(
        'select count(*)::text as count from core.person where workspace_id = $1',
        [owner.workspaceId],
      );
      const t = await client.query<{ count: string }>(
        'select count(*)::text as count from core.entity_tag where workspace_id = $1',
        [owner.workspaceId],
      );
      return { persons: p.rows[0]?.count, tags: t.rows[0]?.count };
    });
    expect(counts).toEqual({ persons: '1', tags: '1' });

    await expect(
      withIdentityTransaction(appPool, ctx({ principalId: owner.principalId, workspaceId: otherWorkspaceId }), (client) =>
        createRelation(client, {
          workspaceId: otherWorkspaceId,
          fromEntityId: personId,
          toEntityId: placeId,
          relationType: 'CROSS_SPACE',
        }),
      ),
    ).rejects.toThrow();
  });

  it('E02: memory revisions preserve history and optimistic locking', async () => {
    const entityId = await withIdentityTransaction(appPool, ctx(), (client) =>
      createMemoryEntry(client, {
        workspaceId: owner.workspaceId,
        entryType: 'DIARY',
        title: 'Synthetic diary',
        contentMarkdown: 'First version',
      }),
    );
    const nextVersion = await withIdentityTransaction(appPool, ctx(), (client) =>
      updateMemoryEntry(client, {
        workspaceId: owner.workspaceId,
        entityId,
        expectedVersion: 1,
        contentMarkdown: 'Second version with unique token',
      }),
    );
    expect(nextVersion).toBe(2);

    await expect(
      withIdentityTransaction(appPool, ctx(), (client) =>
        updateMemoryEntry(client, {
          workspaceId: owner.workspaceId,
          entityId,
          expectedVersion: 1,
          contentMarkdown: 'Stale update',
        }),
      ),
    ).rejects.toThrow('VERSION_CONFLICT');

    const rows = await withIdentityTransaction(appPool, ctx(), async (client) => {
      const revisions = await client.query<{ version_no: number; content_markdown: string }>(
        `select version_no, content_markdown from memory.entry_revision
          where workspace_id = $1 and entry_id = $2 order by version_no`,
        [owner.workspaceId, entityId],
      );
      const found = await searchIndexedDocuments(client, 'unique token');
      return { revisions: revisions.rows, found };
    });
    expect(rows.revisions.map((r) => r.content_markdown)).toEqual([
      'First version',
      'Second version with unique token',
    ]);
    expect(rows.found.map((r) => r.entityId)).toContain(entityId);
  });

  it('E03: vault blobs support multi-version documents and inbox idempotency', async () => {
    const sha1 = 'd'.repeat(64);
    const sha2 = 'e'.repeat(64);
    const blob1 = await withIdentityTransaction(appPool, ctx(), (client) =>
      createVaultBlob(client, {
        workspaceId: owner.workspaceId,
        sha256: sha1,
        storageKey: `ws/${owner.workspaceId}/blob/1`,
        sizeBytes: 12,
        mimeDetected: 'text/plain',
      }),
    );
    const docId = await withIdentityTransaction(appPool, ctx(), (client) =>
      createVaultDocument(client, {
        workspaceId: owner.workspaceId,
        title: 'Synthetic doc',
        originalName: 'one.txt',
        mimeType: 'text/plain',
        blobId: blob1,
        sha256: sha1,
        sensitivity: 3,
      }),
    );
    const blob2 = await withIdentityTransaction(appPool, ctx(), (client) =>
      createVaultBlob(client, {
        workspaceId: owner.workspaceId,
        sha256: sha2,
        storageKey: `ws/${owner.workspaceId}/blob/2`,
        sizeBytes: 20,
        mimeDetected: 'text/plain',
      }),
    );
    const v2 = await withIdentityTransaction(appPool, ctx(), (client) =>
      addDocumentVersion(client, {
        workspaceId: owner.workspaceId,
        documentId: docId,
        blobId: blob2,
      }),
    );
    expect(v2).toBe(2);

    const first = await withIdentityTransaction(appPool, ctx(), (client) =>
      createInboxItem(client, {
        workspaceId: owner.workspaceId,
        inputType: 'TEXT',
        textContent: 'synthetic inbox',
        idempotencyKey: 'inbox-key-1',
      }),
    );
    const second = await withIdentityTransaction(appPool, ctx(), (client) =>
      createInboxItem(client, {
        workspaceId: owner.workspaceId,
        inputType: 'TEXT',
        textContent: 'synthetic inbox',
        idempotencyKey: 'inbox-key-1',
      }),
    );
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.id).toBe(first.id);

    const results = await withIdentityTransaction(appPool, ctx(), async (client) => {
      const restricted = await searchIndexedDocuments(client, 'Synthetic doc', 2);
      const allowed = await searchIndexedDocuments(client, 'Synthetic doc', 3);
      const versions = await client.query<{ count: string }>(
        'select count(*)::text as count from vault.document_version where workspace_id = $1',
        [owner.workspaceId],
      );
      return { restricted, allowed, versions: versions.rows[0]?.count };
    });
    expect(results.restricted).toHaveLength(0);
    expect(results.allowed.map((r) => r.entityId)).toContain(docId);
    expect(results.versions).toBe('2');
  });

  it('E04: RLS default deny without context and cross-workspace isolation', async () => {
    const personId = await withIdentityTransaction(appPool, ctx(), (client) =>
      createPerson(client, {
        workspaceId: owner.workspaceId,
        displayName: 'Private person',
      }),
    );
    const noContext = await withTransaction(appPool, (client) =>
      client.query('select count(*)::int as count from core.person'),
    );
    expect(noContext.rows[0]?.count).toBe(0);

    const otherCtx = {
      principalId: owner.principalId,
      workspaceId: otherWorkspaceId,
    };
    const cross = await withIdentityTransaction(appPool, ctx(otherCtx), (client) =>
      client.query('select count(*)::int as count from core.person where entity_id = $1', [
        personId,
      ]),
    );
    expect(cross.rows[0]?.count).toBe(0);

    const blobId = randomUUID();
    const sha = 'f'.repeat(64);
    await expect(
      withIdentityTransaction(appPool, ctx(otherCtx), (client) =>
        createVaultBlob(client, {
          workspaceId: otherWorkspaceId,
          sha256: sha,
          storageKey: `ws/${otherWorkspaceId}/blob/cross`,
          sizeBytes: 8,
          mimeDetected: 'text/plain',
        }),
      ),
    ).resolves.toBeDefined();
    expect(blobId).not.toBe('');
  });
});
