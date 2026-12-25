import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { resetTestDatabase } from './helpers/test-db-guard.ts';
import { bootstrapOwner } from '../../packages/database/src/auth-repository.ts';
import { hashPassword } from '../../packages/database/src/credential.ts';
import {
  createDocumentWithVersion,
  createEntry,
  type EntryTimeColumns,
} from '../../packages/database/src/core-repository.ts';
import {
  withIdentityTransaction,
  withTransaction,
} from '../../packages/database/src/iam-repository.ts';
import { backfillLegacyContent, listEntities } from '../../packages/database/src/kernel-repository.ts';
import {
  claimJobs,
  completeJob,
  computeBackoffSeconds,
  dispatchOutbox,
  enqueueOutbox,
  failJob,
  getWorkerHealth,
  heartbeat,
} from '../../packages/database/src/ops-repository.ts';
import { createWorkerRuntime } from '../../apps/worker/src/main.ts';

const APP_URL = process.env.LIFEOS_TEST_APP_URL;
const MIGRATOR_URL = process.env.LIFEOS_TEST_MIGRATOR_URL;
if (!APP_URL || !MIGRATOR_URL) {
  throw new Error('LIFEOS_TEST_APP_URL and LIFEOS_TEST_MIGRATOR_URL are required.');
}

const appPool = new Pool({
  connectionString: APP_URL,
  max: 6,
  application_name: 'lifeos_p_wb_r2b',
});
const migratorPool = new Pool({
  connectionString: MIGRATOR_URL,
  max: 4,
  application_name: 'lifeos_p_wb_r2b_migrator',
});

const DAY_TIME: EntryTimeColumns = {
  precision: 'DAY',
  startDate: '2026-03-21',
  endDateExclusive: '2026-03-22',
  occurredAt: null,
  timezone: null,
  rawText: null,
};

let passwordHash = '';
let owner: { principalId: string; workspaceId: string };
let other: { principalId: string; workspaceId: string };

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
  const otherWorkspaceId = await withTransaction(migratorPool, async (client) => {
    const inserted = await client.query<{ id: string }>(
      `insert into iam.workspace (owner_principal_id, name, workspace_type, status)
       values ($1, 'OtherSpace', 'WORK', 'ACTIVE') returning id::text`,
      [owner.principalId],
    );
    const workspaceId = inserted.rows[0]?.id;
    if (workspaceId === undefined) {
      throw new Error('Failed to create second workspace');
    }
    await client.query(
      `insert into iam.membership (workspace_id, principal_id, role, status)
       values ($1, $2, 'OWNER', 'ACTIVE')`,
      [workspaceId, owner.principalId],
    );
    return workspaceId;
  });
  other = { principalId: owner.principalId, workspaceId: otherWorkspaceId };
});

afterEach(async () => {
  await resetTestDatabase(migratorPool, 'ALL');
});

afterAll(async () => {
  await appPool.end();
  await migratorPool.end();
});

describe('WB-R2B unified kernel and worker', () => {
  it('K01: backfills legacy entries and documents idempotently with source traceability', async () => {
    const entry = await withIdentityTransaction(appPool, ctx(), (client) =>
      createEntry(client, {
        workspaceId: owner.workspaceId,
        title: 'Synthetic memory',
        body: 'Synthetic body for backfill verification',
        time: DAY_TIME,
        sensitivity: 2,
      }),
    );
    const sha256 = 'a'.repeat(64);
    await withIdentityTransaction(appPool, ctx(), (client) =>
      createDocumentWithVersion(client, {
        workspaceId: owner.workspaceId,
        title: 'Synthetic doc',
        sensitivity: 2,
        filename: 'synthetic.txt',
        mimeType: 'text/plain',
        byteSize: 12,
        sha256,
        storageKey: `ws/${owner.workspaceId}/doc/synthetic`,
      }),
    );

    const first = await withIdentityTransaction(appPool, ctx(), (client) =>
      backfillLegacyContent(client, owner.workspaceId),
    );
    expect(first.counts.entitiesFromEntries).toBe(1);
    expect(first.counts.eventsFromEntries).toBe(1);
    expect(first.counts.revisionsFromEntries).toBe(1);
    expect(first.counts.entitySourcesFromEntries).toBe(1);
    expect(first.counts.entitiesFromDocuments).toBe(1);
    expect(first.counts.revisionsFromDocumentVersions).toBe(1);
    expect(first.counts.entitySourcesFromDocuments).toBe(1);
    expect(first.exceptions).toEqual({
      entriesWithInvalidTime: 0,
      documentsMissingCurrentVersion: 0,
      documentVersionsWithInvalidHash: 0,
    });

    const second = await withIdentityTransaction(appPool, ctx(), (client) =>
      backfillLegacyContent(client, owner.workspaceId),
    );
    expect(Object.values(second.counts).every((value) => value === 0)).toBe(true);

    const entities = await withIdentityTransaction(appPool, ctx(), (client) =>
      listEntities(client),
    );
    expect(entities.map((e) => e.id).sort()).toEqual([entry.entry.id, entities.find((e) => e.entityType === 'DOCUMENT')?.id].sort());

    const linked = await withIdentityTransaction(appPool, ctx(), (client) =>
      client.query<{ count: string }>(
        `select count(*)::text as count from core.entity_source
          where workspace_id = $1 and entity_id = $2`,
        [owner.workspaceId, entry.entry.id],
      ),
    );
    expect(linked.rows[0]?.count).toBe('1');

    const noContext = await withTransaction(appPool, (client) => listEntities(client));
    expect(noContext).toEqual([]);
  });

  it('K02: enforces composite workspace FK on document versions (0007)', async () => {
    const sha256 = 'b'.repeat(64);
    await withIdentityTransaction(appPool, ctx(), (client) =>
      createDocumentWithVersion(client, {
        workspaceId: owner.workspaceId,
        title: 'Owner doc',
        sensitivity: 2,
        filename: 'owner.txt',
        mimeType: 'text/plain',
        byteSize: 8,
        sha256,
        storageKey: `ws/${owner.workspaceId}/doc/owner`,
      }),
    );
    const doc = await withIdentityTransaction(appPool, ctx(), (client) =>
      client.query<{ id: string }>('select id::text from core.document limit 1'),
    );
    expect(doc.rows[0]?.id).toBeDefined();

    await expect(
      withTransaction(migratorPool, (client) =>
        client.query(
          `insert into core.document_version
             (workspace_id, document_id, version, filename, mime_type, byte_size, sha256, storage_key, created_by)
           values ($1, $2, 2, 'bad.txt', 'text/plain', 8, $3, $4, $5)`,
          [
            other.workspaceId,
            doc.rows[0]?.id,
            'c'.repeat(64),
            `ws/${other.workspaceId}/doc/bad`,
            other.principalId,
          ],
        ),
      ),
    ).rejects.toThrow();
  });

  it('K03: outbox dispatch, lease, backoff and worker heartbeat are atomic and whitelisted', async () => {
    const eventId = await withIdentityTransaction(appPool, ctx(), (client) =>
      enqueueOutbox(client, {
        workspaceId: owner.workspaceId,
        aggregateType: 'SYNTHETIC',
        aggregateId: randomUUID(),
        aggregateVersion: 1,
        eventType: 'SYNTHETIC_ECHO_REQUESTED',
        payloadSafeJson: { kind: 'synthetic' },
        dedupeKey: 'synthetic-echo-1',
      }),
    );
    expect(eventId).not.toBe('');

    const duplicate = await withIdentityTransaction(appPool, ctx(), (client) =>
      enqueueOutbox(client, {
        workspaceId: owner.workspaceId,
        aggregateType: 'SYNTHETIC',
        aggregateId: randomUUID(),
        aggregateVersion: 1,
        eventType: 'SYNTHETIC_ECHO_REQUESTED',
        dedupeKey: 'synthetic-echo-1',
      }),
    );
    expect(duplicate).toBe('');

    const whitelist = new Map([['SYNTHETIC_ECHO_REQUESTED', 'SYNTHETIC_ECHO']]);
    const runtime = createWorkerRuntime(appPool, { workerId: 'test-worker-1' });
    const tick = await runtime.tick();
    expect(tick.dispatched).toBe(1);
    expect(tick.claimed).toBe(1);
    expect(tick.succeeded).toBe(1);

    const health = await withTransaction(appPool, (client) => getWorkerHealth(client));
    expect(health.workers.some((w) => w.workerId === 'test-worker-1')).toBe(true);
    expect(health.counts.SUCCEEDED).toBe(1);

    await withTransaction(appPool, (client) =>
      heartbeat(client, 'test-worker-2', '0.2.0-wb-r2b'),
    );

    const second = await withTransaction(appPool, (client) =>
      dispatchOutbox(client, whitelist),
    );
    expect(second).toEqual({ published: 0, skippedUnknown: 0 });
    await runtime.shutdown();
  });

  it('K04: failed jobs back off and become DEAD after max attempts', async () => {
    let jobId = '';
    await withIdentityTransaction(appPool, ctx(), (client) =>
      enqueueOutbox(client, {
        workspaceId: owner.workspaceId,
        aggregateType: 'SYNTHETIC',
        aggregateId: randomUUID(),
        aggregateVersion: 1,
        eventType: 'SYNTHETIC_AUDIT_REQUESTED',
        dedupeKey: 'synthetic-audit-1',
      }),
    );
    await withTransaction(appPool, (client) =>
      dispatchOutbox(client, new Map([['SYNTHETIC_AUDIT_REQUESTED', 'SYNTHETIC_AUDIT']])),
    );
    const claimed = await withTransaction(appPool, (client) => claimJobs(client, 'fail-worker'));
    expect(claimed).toHaveLength(1);
    jobId = claimed[0]?.id ?? '';
    expect(jobId).not.toBe('');

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const status = await withTransaction(appPool, (client) =>
        failJob(client, jobId, 'TEST_ERROR', 'synthetic failure'),
      );
      expect(status).toBe(attempt === 5 ? 'DEAD' : 'FAILED');
      if (attempt < 5) {
        const next = await withTransaction(appPool, (client) =>
          claimJobs(client, 'fail-worker'),
        );
        expect(next).toHaveLength(0);
        await withTransaction(migratorPool, (client) =>
          client.query('update ops.job set next_run_at = now() where id = $1', [jobId]),
        );
        const reclaimed = await withTransaction(appPool, (client) =>
          claimJobs(client, 'fail-worker'),
        );
        expect(reclaimed).toHaveLength(1);
      }
    }
    expect(computeBackoffSeconds(1)).toBe(10);
    expect(computeBackoffSeconds(100)).toBe(3600);
    expect(await withTransaction(appPool, (client) => completeJob(client, jobId))).toBe(false);
  });
});
