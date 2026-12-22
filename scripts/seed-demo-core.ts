/**
 * Shared synthetic demo seeding logic used by both the local CLI
 * (scripts/seed-demo.ts) and the Docker initialization container
 * (scripts/docker/container-init.ts).
 *
 * Runs against the disposable local database with the least-privilege
 * application role and a transaction-local OWNER identity context. Skips
 * seeding when entries or documents already exist. Never uses real data.
 */

import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { calendarTime } from '../packages/domain/src/time.ts';
import {
  appendAudit,
  archiveEntry as repoArchiveEntry,
  countDocuments,
  countEntries,
  createDocumentWithVersion,
  createEntry as repoCreateEntry,
  type EntryTimeColumns,
} from '../packages/database/src/core-repository.ts';
import { withIdentityTransaction } from '../packages/database/src/iam-repository.ts';
import { PosixStorageAdapter } from '../packages/storage/src/posix-adapter.ts';

export type SeedDemoOptions = {
  appPool: Pool;
  migratorPool: Pool;
  storageRoot: string;
};

export type SeedDemoResult =
  | { seeded: true; entries: number; archived: number; documents: number }
  | { seeded: false; reason: string };

function timeColumns(dateValue: string): EntryTimeColumns {
  const time = calendarTime(dateValue);
  if (time === null) {
    throw new Error(`Invalid seed date: ${dateValue}`);
  }
  if (time.precision === 'YEAR' || time.precision === 'MONTH' || time.precision === 'DAY') {
    return {
      precision: time.precision,
      startDate: time.startDate,
      endDateExclusive: time.endDateExclusive,
      occurredAt: null,
      timezone: null,
      rawText: null,
    };
  }
  return {
    precision: 'UNKNOWN',
    startDate: null,
    endDateExclusive: null,
    occurredAt: null,
    timezone: null,
    rawText: null,
  };
}

async function* chunksOf(content: Buffer): AsyncIterable<Uint8Array> {
  yield content;
}

const SEED_ENTRIES = [
  {
    title: '沿着河岸，走到春天',
    body: '经过木桥时，河对岸的玉兰已经开花。风里还有一点凉意，但阳光落在水面上，已经有了春天的样子。',
    date: '2026-03-21',
    sensitivity: 2,
    archive: true,
  },
  {
    title: '第一次独立装订一本书',
    body: '把散落的速写装订成册，封面选了亚麻布。线缝得不算整齐，但翻开来的时候，觉得这些画终于有了归处。',
    date: '2025-09',
    sensitivity: 2,
    archive: true,
  },
  {
    title: '开始记录城市的声音',
    body: '第一次带着录音笔出门，录下了清晨的车站：广播、脚步声、卷帘门拉起的声音。',
    date: '2024',
    sensitivity: 1,
    archive: true,
  },
  {
    title: '整理旧相册',
    body: '有一卷海边的底片，还记不清是哪一年。等有空的时候，再慢慢辨认照片里的季节。',
    date: '',
    sensitivity: 2,
    archive: false,
  },
  {
    title: '想读的三本书',
    body: '一本关于植物图鉴，一本地方志，还有一本讲声音与记忆的小书。先把书名记下来，不急着买。',
    date: '',
    sensitivity: 1,
    archive: false,
  },
] as const;

const SEED_DOCUMENT = {
  title: '旧相册整理笔记（合成示例）',
  filename: 'photo-album-notes.txt',
  content: '这是一份用于本地演示的合成文档。\n\n整理原则：按年份归档，模糊年份单独放置，并在标题中标注线索。\n',
  sensitivity: 2,
};

export async function runSeedDemo(options: SeedDemoOptions): Promise<SeedDemoResult> {
  const { appPool, migratorPool, storageRoot } = options;
  const ownerResult = await migratorPool.query(
    `select p.id as "principalId", w.id as "workspaceId"
       from iam.principal p
       join iam.workspace w on w.owner_principal_id = p.id
      where p.principal_type = 'OWNER' and p.status = 'ACTIVE'
      order by w.created_at
      limit 1`,
  );
  const owner = ownerResult.rows[0] as { principalId: string; workspaceId: string } | undefined;
  if (owner === undefined) {
    throw new Error('No active OWNER found; run bootstrap-owner first.');
  }
  const context = { principalId: owner.principalId, workspaceId: owner.workspaceId };

  const existing = await withIdentityTransaction(appPool, context, async (client) => ({
    entries: await countEntries(client, owner.workspaceId),
    documents: await countDocuments(client, owner.workspaceId),
  }));
  if (existing.entries > 0 || existing.documents > 0) {
    return { seeded: false, reason: 'workspace already has data' };
  }

  for (const sample of SEED_ENTRIES) {
    await withIdentityTransaction(appPool, context, async (client) => {
      const created = await repoCreateEntry(client, {
        workspaceId: owner.workspaceId,
        title: sample.title,
        body: sample.body,
        time: timeColumns(sample.date),
        sensitivity: sample.sensitivity,
      });
      await appendAudit(client, {
        workspaceId: owner.workspaceId,
        action: 'ENTRY_CREATE',
        resourceType: 'ENTRY',
        resourceId: created.entry.id,
        metadata: { source: 'seed' },
      });
      if (sample.archive) {
        const archived = await repoArchiveEntry(client, owner.workspaceId, created.entry.id, 1);
        if (archived === null) {
          throw new Error(`Failed to archive seed entry ${created.entry.id}`);
        }
        await appendAudit(client, {
          workspaceId: owner.workspaceId,
          action: 'ENTRY_ARCHIVE',
          resourceType: 'ENTRY',
          resourceId: created.entry.id,
          metadata: { source: 'seed' },
        });
      }
    });
  }

  const storage = new PosixStorageAdapter({ rootDir: storageRoot });
  const content = Buffer.from(SEED_DOCUMENT.content, 'utf8');
  const documentId = randomUUID();
  const storageKey = `workspaces/${owner.workspaceId}/documents/${documentId}/v1`;
  const staged = await storage.stage({
    workspaceId: owner.workspaceId,
    chunks: chunksOf(content),
  });
  const stored = await storage.promote(staged.stagingId, storageKey);
  try {
    await withIdentityTransaction(appPool, context, async (client) => {
      await createDocumentWithVersion(client, {
        documentId,
        workspaceId: owner.workspaceId,
        title: SEED_DOCUMENT.title,
        sensitivity: SEED_DOCUMENT.sensitivity,
        filename: SEED_DOCUMENT.filename,
        mimeType: stored.detectedMimeType,
        byteSize: stored.byteSize,
        sha256: stored.sha256,
        storageKey,
      });
      await appendAudit(client, {
        workspaceId: owner.workspaceId,
        action: 'DOCUMENT_CREATE',
        resourceType: 'DOCUMENT',
        resourceId: documentId,
        metadata: { filename: SEED_DOCUMENT.filename, byteSize: stored.byteSize, source: 'seed' },
      });
    });
  } catch (error) {
    await storage.remove(storageKey).catch(() => undefined);
    throw error;
  }

  return {
    seeded: true,
    entries: SEED_ENTRIES.length,
    archived: SEED_ENTRIES.filter((item) => item.archive).length,
    documents: 1,
  };
}
