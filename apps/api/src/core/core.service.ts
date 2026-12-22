import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type {
  AuditEvent,
  DashboardSummary,
  DocumentSummary,
  EntryStatus,
  EntrySummary,
  ExportBundle,
  LifeEventTime,
  SearchResult,
} from '@lifeos/contracts';
import type { StoragePort } from '@lifeos/storage';
import {
  appendAudit,
  archiveEntry as repoArchiveEntry,
  countDocuments,
  countEntries,
  createDocumentWithVersion,
  createEntry as repoCreateEntry,
  findDocumentById,
  findEntryById,
  listAudit,
  listDocuments,
  listEntries,
  softDeleteEntry,
  updateEntry as repoUpdateEntry,
  type DocumentRecord,
  type EntryRecord,
} from '@lifeos/database/core-repository';
import { withIdentityTransaction } from '@lifeos/database/iam-repository';
import type { CoreContext } from './core.context.js';
import { toAuditEvent, toDocumentSummary, toEntrySummary, toTimeColumns } from './entry-mappers.js';

export type CoreServiceOptions = {
  pool: Pool;
  storage: StoragePort;
  maxUploadBytes: number;
};

export type EntryDraft = {
  title: string;
  body: string;
  time: LifeEventTime;
  sensitivity: number;
};

export type EntryUpdateDraft = EntryDraft & { version: number };

export type DocumentUpload = {
  title: string;
  filename: string;
  sensitivity: number;
  content: Buffer;
};

export type DownloadedDocument = {
  document: DocumentSummary;
  content: Buffer;
  filename: string;
  mimeType: string;
};

export class CoreNotFoundError extends Error {}
export class CoreConflictError extends Error {}
export class CoreDocumentError extends Error {}

async function* singleChunk(content: Buffer): AsyncIterable<Uint8Array> {
  yield content;
}

export class CoreService {
  private readonly pool: Pool;
  private readonly storage: StoragePort;
  private readonly maxUploadBytes: number;

  constructor(options: CoreServiceOptions) {
    this.pool = options.pool;
    this.storage = options.storage;
    this.maxUploadBytes = options.maxUploadBytes;
  }

  getMaxUploadBytes(): number {
    return this.maxUploadBytes;
  }

  private withContext<T>(ctx: CoreContext, fn: (client: Parameters<typeof findEntryById>[0]) => Promise<T>): Promise<T> {
    return withIdentityTransaction(
      this.pool,
      { principalId: ctx.session.principal.id, workspaceId: ctx.workspaceId },
      fn,
    );
  }

  // -------------------------------------------------------------------------
  // Entries
  // -------------------------------------------------------------------------

  async listEntries(
    ctx: CoreContext,
    filter: { status?: EntryStatus; query?: string },
  ): Promise<EntrySummary[]> {
    const rows = await this.withContext(ctx, (client) =>
      listEntries(client, {
        workspaceId: ctx.workspaceId,
        ...(filter.status === undefined ? {} : { status: filter.status }),
        ...(filter.query === undefined ? {} : { query: filter.query }),
        limit: 200,
      }),
    );
    return rows.map(toEntrySummary);
  }

  async getEntry(ctx: CoreContext, entryId: string): Promise<EntrySummary> {
    const row = await this.withContext(ctx, (client) =>
      findEntryById(client, ctx.workspaceId, entryId),
    );
    if (row === null) {
      throw new CoreNotFoundError('记录不存在或已删除。');
    }
    return toEntrySummary(row);
  }

  async createEntry(
    ctx: CoreContext,
    draft: EntryDraft,
    idempotencyKey: string | null,
  ): Promise<EntrySummary> {
    return this.withContext(ctx, async (client) => {
      const result = await repoCreateEntry(client, {
        workspaceId: ctx.workspaceId,
        title: draft.title,
        body: draft.body,
        time: toTimeColumns(draft.time),
        sensitivity: draft.sensitivity,
        ...(idempotencyKey === null ? {} : { idempotencyKey }),
      });
      if (result.created) {
        await appendAudit(client, {
          workspaceId: ctx.workspaceId,
          action: 'ENTRY_CREATE',
          resourceType: 'ENTRY',
          resourceId: result.entry.id,
          metadata: { status: 'INBOX' },
        });
      }
      return toEntrySummary(result.entry);
    });
  }

  async updateEntry(
    ctx: CoreContext,
    entryId: string,
    draft: EntryUpdateDraft,
  ): Promise<EntrySummary> {
    return this.withContext(ctx, async (client) => {
      const updated = await repoUpdateEntry(client, {
        workspaceId: ctx.workspaceId,
        entryId,
        expectedVersion: draft.version,
        title: draft.title,
        body: draft.body,
        time: toTimeColumns(draft.time),
        sensitivity: draft.sensitivity,
      });
      if (updated === null) {
        const existing = await findEntryById(client, ctx.workspaceId, entryId);
        if (existing === null) {
          throw new CoreNotFoundError('记录不存在或已删除。');
        }
        throw new CoreConflictError('记录已被更新，请刷新后重试。');
      }
      await appendAudit(client, {
        workspaceId: ctx.workspaceId,
        action: 'ENTRY_UPDATE',
        resourceType: 'ENTRY',
        resourceId: entryId,
        metadata: { version: updated.version },
      });
      return toEntrySummary(updated);
    });
  }

  async archiveEntry(
    ctx: CoreContext,
    entryId: string,
    expectedVersion: number,
  ): Promise<EntrySummary> {
    return this.withContext(ctx, async (client) => {
      const archived = await repoArchiveEntry(
        client,
        ctx.workspaceId,
        entryId,
        expectedVersion,
      );
      if (archived === null) {
        const existing = await findEntryById(client, ctx.workspaceId, entryId);
        if (existing === null) {
          throw new CoreNotFoundError('记录不存在或已删除。');
        }
        throw new CoreConflictError('记录状态已变化，请刷新后重试。');
      }
      await appendAudit(client, {
        workspaceId: ctx.workspaceId,
        action: 'ENTRY_ARCHIVE',
        resourceType: 'ENTRY',
        resourceId: entryId,
        metadata: { version: archived.version },
      });
      return toEntrySummary(archived);
    });
  }

  async deleteEntry(ctx: CoreContext, entryId: string, expectedVersion: number): Promise<void> {
    await this.withContext(ctx, async (client) => {
      const deleted = await softDeleteEntry(client, ctx.workspaceId, entryId, expectedVersion);
      if (deleted === null) {
        const existing = await findEntryById(client, ctx.workspaceId, entryId);
        if (existing === null) {
          throw new CoreNotFoundError('记录不存在或已删除。');
        }
        throw new CoreConflictError('记录已被更新，请刷新后重试。');
      }
      await appendAudit(client, {
        workspaceId: ctx.workspaceId,
        action: 'ENTRY_DELETE',
        resourceType: 'ENTRY',
        resourceId: entryId,
        metadata: { version: deleted.version },
      });
    });
  }

  async dashboard(ctx: CoreContext): Promise<DashboardSummary> {
    return this.withContext(ctx, async (client) => {
      // pg 的单个 client 不支持并发查询，顺序执行以避免驱动排队与弃用告警。
      const inboxCount = await countEntries(client, ctx.workspaceId, 'INBOX');
      const timelineCount = await countEntries(client, ctx.workspaceId, 'ARCHIVED');
      const documentCount = await countDocuments(client, ctx.workspaceId);
      const recent = await listEntries(client, { workspaceId: ctx.workspaceId, limit: 5 });
      return {
        inboxCount,
        timelineCount,
        documentCount,
        recent: recent.map(toEntrySummary),
      };
    });
  }

  async search(ctx: CoreContext, query: string): Promise<SearchResult> {
    const keyword = query.trim();
    if (keyword === '') {
      return { query: '', entries: [], documents: [] };
    }
    return this.withContext(ctx, async (client) => {
      const entries = await listEntries(client, {
        workspaceId: ctx.workspaceId,
        query: keyword,
        limit: 100,
      });
      const documents = await listDocuments(client, {
        workspaceId: ctx.workspaceId,
        query: keyword,
        limit: 100,
      });
      return {
        query: keyword,
        entries: entries.map(toEntrySummary),
        documents: documents.map(toDocumentSummary),
      };
    });
  }

  // -------------------------------------------------------------------------
  // Documents
  // -------------------------------------------------------------------------

  async listDocuments(ctx: CoreContext): Promise<DocumentSummary[]> {
    const rows = await this.withContext(ctx, (client) =>
      listDocuments(client, { workspaceId: ctx.workspaceId, limit: 200 }),
    );
    return rows.map(toDocumentSummary);
  }

  async createDocument(ctx: CoreContext, input: DocumentUpload): Promise<DocumentSummary> {
    if (input.content.length > this.maxUploadBytes) {
      throw new CoreDocumentError('文件大小超过允许上限。');
    }
    const documentId = randomUUID();
    const storageKey = `workspaces/${ctx.workspaceId}/documents/${documentId}/v1`;
    let stagingId: string | null = null;
    try {
      const staged = await this.storage.stage({
        workspaceId: ctx.workspaceId,
        chunks: singleChunk(input.content),
      });
      stagingId = staged.stagingId;
      if (staged.byteSize > this.maxUploadBytes) {
        throw new CoreDocumentError('文件大小超过允许上限。');
      }
      const stored = await this.storage.promote(staged.stagingId, storageKey);
      stagingId = null;
      try {
        const record = await this.withContext(ctx, async (client) => {
          const created = await createDocumentWithVersion(client, {
            documentId,
            workspaceId: ctx.workspaceId,
            title: input.title,
            sensitivity: input.sensitivity,
            filename: input.filename,
            mimeType: stored.detectedMimeType,
            byteSize: stored.byteSize,
            sha256: stored.sha256,
            storageKey,
          });
          await appendAudit(client, {
            workspaceId: ctx.workspaceId,
            action: 'DOCUMENT_CREATE',
            resourceType: 'DOCUMENT',
            resourceId: documentId,
            metadata: { filename: input.filename, byteSize: stored.byteSize },
          });
          return created;
        });
        return toDocumentSummary(record);
      } catch (error) {
        await this.storage.remove(storageKey).catch(() => undefined);
        throw error;
      }
    } catch (error) {
      if (stagingId !== null) {
        await this.storage.discardStaging(stagingId).catch(() => undefined);
      }
      if (error instanceof CoreDocumentError) {
        throw error;
      }
      if (error instanceof RangeError) {
        throw new CoreDocumentError(error.message);
      }
      throw error;
    }
  }

  async downloadDocument(ctx: CoreContext, documentId: string): Promise<DownloadedDocument> {
    const record: DocumentRecord = await this.withContext(ctx, async (client) => {
      const found = await findDocumentById(client, ctx.workspaceId, documentId);
      if (found === null) {
        throw new CoreNotFoundError('文档不存在或已删除。');
      }
      await appendAudit(client, {
        workspaceId: ctx.workspaceId,
        action: 'DOCUMENT_DOWNLOAD',
        resourceType: 'DOCUMENT',
        resourceId: documentId,
        metadata: { filename: found.filename },
      });
      return found;
    });
    try {
      const parts: Buffer[] = [];
      for await (const chunk of this.storage.open(record.storageKey)) {
        parts.push(Buffer.from(chunk));
      }
      return {
        document: toDocumentSummary(record),
        content: Buffer.concat(parts),
        filename: record.filename,
        mimeType: record.mimeType,
      };
    } catch (error) {
      if (error !== null && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
        throw new CoreNotFoundError('文档文件不存在。');
      }
      throw error;
    }
  }

  // -------------------------------------------------------------------------
  // Audit & export
  // -------------------------------------------------------------------------

  async listAuditEvents(ctx: CoreContext, limit: number): Promise<AuditEvent[]> {
    const rows = await this.withContext(ctx, (client) =>
      listAudit(client, { workspaceId: ctx.workspaceId, limit }),
    );
    return rows.map(toAuditEvent);
  }

  async exportWorkspace(ctx: CoreContext): Promise<ExportBundle> {
    return this.withContext(ctx, async (client) => {
      const entries = await listEntries(client, { workspaceId: ctx.workspaceId, limit: 500 });
      const documents = await listDocuments(client, { workspaceId: ctx.workspaceId, limit: 500 });
      await appendAudit(client, {
        workspaceId: ctx.workspaceId,
        action: 'EXPORT_CREATE',
        resourceType: 'EXPORT',
        resourceId: null,
        metadata: { entries: entries.length, documents: documents.length },
      });
      const mappedEntries: EntrySummary[] = entries.map(toEntrySummary);
      return {
        exportedAt: new Date().toISOString(),
        workspace: ctx.workspace,
        entries: mappedEntries,
        documents: documents.map(toDocumentSummary),
      };
    });
  }

  async readEntry(ctx: CoreContext, entryId: string): Promise<EntryRecord> {
    const row = await this.withContext(ctx, (client) =>
      findEntryById(client, ctx.workspaceId, entryId),
    );
    if (row === null) {
      throw new CoreNotFoundError('记录不存在或已删除。');
    }
    return row;
  }
}
