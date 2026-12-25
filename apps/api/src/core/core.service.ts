import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type {
  AuditEvent,
  DashboardSummary,
  DocumentSummary,
  EntryStatus,
  EntrySummary,
  ExportBundle,
  ExportedDocument,
  LifeEventTime,
  PagedResult,
  SearchResult,
  SensitivityLevel,
} from '@lifeos/contracts';
import {
  canAccess,
  canAccessWorkspace,
  type AccessContext,
  type Action,
  type Grant as PolicyGrant,
  type Resource,
  type ResourceType,
} from '@lifeos/permissions';
import type { StoragePort } from '@lifeos/storage';
import {
  appendAudit,
  archiveEntry as repoArchiveEntry,
  countDocumentsMatching,
  countEntriesMatching,
  createDocumentWithVersion,
  createEntry as repoCreateEntry,
  entryMatchesInput,
  findDocumentById,
  findEntryById,
  listAudit,
  listDocumentsPage,
  listEntriesPage,
  softDeleteEntry,
  updateEntry as repoUpdateEntry,
  type DocumentRecord,
  type EntryRecord,
  type PageResult,
  type TimelineCursor,
  type UpdatedCursor,
} from '@lifeos/database/core-repository';
import {
  findMembership,
  findPrincipalById,
  findSessionById,
  findWorkspaceById,
  listGrants,
  setIdentityContext,
  withIdentityTransaction,
  type GrantRecord,
} from '@lifeos/database/iam-repository';
import {
  attachTag as repoAttachTag,
  createInboxItem as repoCreateInboxItem,
  createMemoryEntry as repoCreateMemoryEntry,
  createPerson as repoCreatePerson,
  createPlace as repoCreatePlace,
  createRelation as repoCreateRelation,
  createTag as repoCreateTag,
  countPendingInboxItems,
  findInboxItemById,
  findLastExportAt,
  listInboxItems,
  listMemories,
  listPersons,
  listPlaces,
  listRelations,
  listTags,
  listVaultDocuments,
  reviewInboxItem as repoReviewInboxItem,
  updateMemoryEntry as repoUpdateMemoryEntry,
  type InboxItemRecord,
  type MemoryRecord,
  type PersonInput,
  type PersonRecord,
  type PlaceInput,
  type PlaceRecord,
  type RelationInput,
  type RelationRecord,
  type TagRecord,
  type VaultDocumentRecord,
} from '@lifeos/database/extension-repository';
import {
  listEntities as repoListEntities,
  type EntityRecord,
} from '@lifeos/database/kernel-repository';
import type { CoreContext } from './core.context.js';
import {
  encodeSearchCursor,
  encodeTimelineCursor,
  encodeUpdatedCursor,
  type SearchCursor,
} from './cursor.js';
import { toAuditEvent, toDocumentSummary, toEntrySummary, toTimeColumns } from './entry-mappers.js';
import { buildExportFormats, buildManifest } from './export-format.js';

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

export type EntryListFilter = {
  status?: EntryStatus;
  query?: string;
  limit: number;
  cursor?: UpdatedCursor | TimelineCursor;
};

export type DocumentListOptions = {
  limit: number;
  cursor?: UpdatedCursor;
};

export type SearchOptions = {
  limit: number;
  cursor?: SearchCursor;
};

export type ExportOptions = {
  includeOriginals: boolean;
};

/**
 * Authorization purposes bound into every policy decision. Non-owner subjects
 * (AGENT / INTEGRATION) are denied unless an explicit grant carries the exact
 * purpose, action, resource and sensitivity ceiling.
 */
export const CORE_PURPOSES = {
  contentRead: 'core.content.read',
  contentWrite: 'core.content.write',
  auditRead: 'core.audit.read',
  export: 'core.export',
} as const;

export class CoreNotFoundError extends Error {}
export class CoreConflictError extends Error {}
export class CoreDocumentError extends Error {}
export class CoreForbiddenError extends Error {}
export class CoreIdempotencyError extends Error {}
export class CoreValidationError extends Error {}
export class CoreExportError extends Error {}
export class CoreReferenceError extends Error {}

function isForeignKeyViolation(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    (error as { code?: unknown }).code === '23503'
  );
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    (error as { code?: unknown }).code === '23505'
  );
}

// WB-R2B-W3 drafts (validated by extension-validation.ts before reaching here).
export type PersonDraft = {
  displayName: string;
  birthday?: string | null;
  birthdayPrecision?: 'UNKNOWN' | 'YEAR' | 'MONTH' | 'DAY';
  bio?: string;
  consentStatus?: 'UNKNOWN' | 'PENDING' | 'GRANTED' | 'REVOKED' | 'WITHDRAWN';
  isSelf?: boolean;
  sensitivity?: 1 | 2 | 3;
};

export type PlaceDraft = {
  name: string;
  latitude?: number | null;
  longitude?: number | null;
  locationPrecision?: 'UNKNOWN' | 'COARSE' | 'CITY' | 'STREET' | 'EXACT';
  sensitivity?: 1 | 2 | 3;
};

export type RelationDraft = {
  fromEntityId: string;
  toEntityId: string;
  relationType: string;
  validFrom?: string | null;
  validTo?: string | null;
  confidence?: number;
  verification?: 'UNCONFIRMED' | 'OWNER_CONFIRMED' | 'DISPUTED';
};

export type MemoryDraft = {
  title: string;
  entryType: 'DIARY' | 'NOTE' | 'KNOWLEDGE' | 'REFLECTION' | 'IDEA';
  contentMarkdown: string;
  memoryLayer?: number;
  epistemicType?: 'FACT' | 'SELF_REPORT' | 'INFERENCE' | 'PREDICTION';
  verification?: 'UNCONFIRMED' | 'OWNER_CONFIRMED' | 'DISPUTED';
  observedAt?: Date | null;
  sensitivity?: 1 | 2 | 3;
};

export type MemoryUpdateDraft = {
  version: number;
  contentMarkdown: string;
  changeReason?: string;
};

export type InboxItemDraft = {
  inputType: 'TEXT' | 'LINK';
  sourceId?: string;
  textContent: string;
};

export type InboxItemReviewDraft = {
  decision: 'ACCEPT' | 'REJECT';
  title?: string;
  body?: string;
  date?: string;
  sensitivity?: 1 | 2 | 3;
};

type Authz = {
  context: AccessContext;
  nowMs: number;
  /** Mirrors the owner branch of @lifeos/permissions (optimization hint only). */
  isOwner: boolean;
  hasGrants: boolean;
};

type AuthorizedPageParams<Row, CursorT> = {
  limit: number;
  initialCursor: CursorT | undefined;
  fetch: (limit: number, cursor: CursorT | undefined) => Promise<PageResult<Row>>;
  allow: (row: Row) => boolean;
  cursorOf: (row: Row) => CursorT;
};

type ScanParams<Row, CursorT> = {
  fetch: (limit: number, cursor: CursorT | undefined) => Promise<PageResult<Row>>;
  allow: (row: Row) => boolean;
  cursorOf: (row: Row) => CursorT;
};

const PAGE_SCAN_SIZE = 200;
const EXPORT_BATCH_SIZE = 200;

function isDatabaseAccessDenied(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    (error as { code?: unknown }).code === '42501'
  );
}

function isTimelineCursor(cursor: UpdatedCursor | TimelineCursor): cursor is TimelineCursor {
  return 'sortAt' in cursor;
}

/**
 * Filters rows through the unified policy while preserving stable keyset
 * pagination: denied rows never appear, and the cursor always advances past
 * every scanned row so nothing is skipped or duplicated between pages.
 */
async function collectAuthorizedPage<Row, CursorT>(
  params: AuthorizedPageParams<Row, CursorT>,
): Promise<{ items: Row[]; nextCursor: CursorT | null }> {
  const accepted: Row[] = [];
  let cursor = params.initialCursor;
  for (;;) {
    const page = await params.fetch(params.limit + 1, cursor);
    let last: Row | undefined;
    for (const row of page.rows) {
      last = row;
      if (params.allow(row)) {
        accepted.push(row);
        if (accepted.length > params.limit) {
          accepted.pop();
          const boundary = accepted[accepted.length - 1];
          return {
            items: accepted,
            nextCursor: boundary === undefined ? null : params.cursorOf(boundary),
          };
        }
      }
    }
    if (!page.hasMore || last === undefined) {
      return { items: accepted, nextCursor: null };
    }
    cursor = params.cursorOf(last);
  }
}

async function scanAllAuthorized<Row, CursorT>(params: ScanParams<Row, CursorT>): Promise<number> {
  let count = 0;
  let cursor: CursorT | undefined;
  for (;;) {
    const page = await params.fetch(PAGE_SCAN_SIZE, cursor);
    for (const row of page.rows) {
      if (params.allow(row)) {
        count += 1;
      }
    }
    const last = page.rows[page.rows.length - 1];
    if (!page.hasMore || last === undefined) {
      return count;
    }
    cursor = params.cursorOf(last);
  }
}

function entryUpdatedCursor(row: EntryRecord): UpdatedCursor {
  return { updatedAt: row.sortUpdatedAt, id: row.id };
}

function documentUpdatedCursor(row: DocumentRecord): UpdatedCursor {
  return { updatedAt: row.sortUpdatedAt, id: row.id };
}

function entryResource(
  workspaceId: string,
  entryId: string,
  status: EntryStatus,
  sensitivity: number,
): Resource {
  return {
    workspaceId,
    type: status === 'ARCHIVED' ? 'EVENT' : 'INBOX',
    id: entryId,
    sensitivity: sensitivity as SensitivityLevel,
  };
}

function documentResource(workspaceId: string, documentId: string, sensitivity: number): Resource {
  return {
    workspaceId,
    type: 'DOCUMENT',
    id: documentId,
    sensitivity: sensitivity as SensitivityLevel,
  };
}

const POLICY_RESOURCE_TYPES: readonly ResourceType[] = [
  'EVENT',
  'INBOX',
  'DOCUMENT',
  'MEMORY',
  'AUDIT',
  'EXPORT',
  'WORKSPACE',
];
const POLICY_ACTIONS: readonly Action[] = ['READ', 'CREATE', 'UPDATE', 'DELETE', 'EXPORT'];

function toPolicyGrant(record: GrantRecord): PolicyGrant | null {
  if (!POLICY_RESOURCE_TYPES.includes(record.resourceType as ResourceType)) {
    return null;
  }
  const actions = record.actions.filter((action): action is Action =>
    POLICY_ACTIONS.includes(action as Action),
  );
  return {
    principalId: record.principalId,
    workspaceId: record.workspaceId,
    resourceType: record.resourceType as ResourceType,
    resourceId: record.resourceId,
    actions,
    purpose: record.purpose,
    maxSensitivity: record.maxSensitivity,
    effect: record.effect,
    expiresAt: record.expiresAt.getTime(),
    revokedAt: record.revokedAt === null ? null : record.revokedAt.getTime(),
  };
}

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

  /**
   * Runs `fn` inside an identity transaction after loading the full access
   * context (principal, workspace ownership, membership, session and grants)
   * from trusted database state. Every content read/write below authorizes
   * through @lifeos/permissions; subjects without a matching ALLOW are denied.
   */
  private withAuthz<T>(
    ctx: CoreContext,
    fn: (client: PoolClient, authz: Authz) => Promise<T>,
  ): Promise<T> {
    return withIdentityTransaction(
      this.pool,
      { principalId: ctx.session.principal.id, workspaceId: ctx.workspaceId },
      async (client) => {
        const authz = await this.loadAuthz(client, ctx);
        return fn(client, authz);
      },
    );
  }

  /** Repeatable-read snapshot transaction used by full exports. */
  private async withSnapshot<T>(
    ctx: CoreContext,
    fn: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('begin isolation level repeatable read');
      await setIdentityContext(client, {
        principalId: ctx.session.principal.id,
        workspaceId: ctx.workspaceId,
      });
      const result = await fn(client);
      await client.query('commit');
      return result;
    } catch (error) {
      try {
        await client.query('rollback');
      } catch {
        // Preserve the original error.
      }
      throw error;
    } finally {
      client.release();
    }
  }

  private async loadAuthz(client: PoolClient, ctx: CoreContext): Promise<Authz> {
    const nowMs = Date.now();
    const principalId = ctx.session.principal.id;
    // pg clients cannot run concurrent queries; load sequentially.
    const principal = await findPrincipalById(client, principalId);
    const workspace = await findWorkspaceById(client, ctx.workspaceId);
    const membership = await findMembership(client, ctx.workspaceId, principalId);
    const session = await findSessionById(client, ctx.session.sessionId);
    const grants = await listGrants(client, ctx.workspaceId);
    const policyGrants: PolicyGrant[] = [];
    for (const grant of grants) {
      const mapped = toPolicyGrant(grant);
      if (mapped !== null) {
        policyGrants.push(mapped);
      }
    }
    const context: AccessContext = {
      principal: {
        id: principalId,
        type: principal?.principalType ?? ctx.session.principal.type,
        active: principal !== null && principal.status === 'ACTIVE',
      },
      workspace: {
        id: ctx.workspaceId,
        ownerId: workspace?.ownerPrincipalId ?? '',
        active: workspace !== null && workspace.status === 'ACTIVE',
      },
      membership: {
        principalId,
        workspaceId: ctx.workspaceId,
        active: membership !== null && membership.status === 'ACTIVE',
        revokedAt: membership?.revokedAt == null ? null : membership.revokedAt.getTime(),
      },
      session: {
        principalId,
        expiresAt: ctx.session.expiresAt.getTime(),
        revokedAt:
          session === null
            ? nowMs
            : session.revokedAt === null
              ? null
              : session.revokedAt.getTime(),
      },
      grants: policyGrants,
    };
    const isOwner = context.principal.type === 'OWNER' && context.workspace.ownerId === principalId;
    return { context, nowMs, isOwner, hasGrants: grants.length > 0 };
  }

  private canReadEntry(authz: Authz, workspaceId: string, record: EntryRecord): boolean {
    return canAccess(
      authz.context,
      entryResource(workspaceId, record.id, record.status, record.sensitivity),
      'READ',
      CORE_PURPOSES.contentRead,
      authz.nowMs,
    );
  }

  private canReadDocument(authz: Authz, workspaceId: string, record: DocumentRecord): boolean {
    return canAccess(
      authz.context,
      documentResource(workspaceId, record.id, record.sensitivity),
      'READ',
      CORE_PURPOSES.contentRead,
      authz.nowMs,
    );
  }

  /**
   * Export requires both READ (content purpose) and EXPORT (export purpose)
   * on the individual object. An object-level DENY on either action excludes
   * the row before it enters any data, formatted copy, manifest, count or
   * original-file read.
   */
  private canExportEntry(authz: Authz, workspaceId: string, record: EntryRecord): boolean {
    const resource = entryResource(workspaceId, record.id, record.status, record.sensitivity);
    return (
      canAccess(authz.context, resource, 'READ', CORE_PURPOSES.contentRead, authz.nowMs) &&
      canAccess(authz.context, resource, 'EXPORT', CORE_PURPOSES.export, authz.nowMs)
    );
  }

  private canExportDocument(authz: Authz, workspaceId: string, record: DocumentRecord): boolean {
    const resource = documentResource(workspaceId, record.id, record.sensitivity);
    return (
      canAccess(authz.context, resource, 'READ', CORE_PURPOSES.contentRead, authz.nowMs) &&
      canAccess(authz.context, resource, 'EXPORT', CORE_PURPOSES.export, authz.nowMs)
    );
  }

  private async countEntriesAuthorized(
    client: PoolClient,
    authz: Authz,
    filter: { workspaceId: string; status?: EntryStatus; query?: string },
  ): Promise<number> {
    if (authz.isOwner && !authz.hasGrants) {
      return countEntriesMatching(client, filter);
    }
    return scanAllAuthorized<EntryRecord, UpdatedCursor>({
      fetch: (limit, cursor) =>
        listEntriesPage(client, {
          ...filter,
          timeline: false,
          limit,
          ...(cursor === undefined ? {} : { cursor }),
        }),
      allow: (row) => this.canReadEntry(authz, filter.workspaceId, row),
      cursorOf: entryUpdatedCursor,
    });
  }

  private async countDocumentsAuthorized(
    client: PoolClient,
    authz: Authz,
    filter: { workspaceId: string; query?: string },
  ): Promise<number> {
    if (authz.isOwner && !authz.hasGrants) {
      return countDocumentsMatching(client, filter);
    }
    return scanAllAuthorized<DocumentRecord, UpdatedCursor>({
      fetch: (limit, cursor) =>
        listDocumentsPage(client, {
          ...filter,
          limit,
          ...(cursor === undefined ? {} : { cursor }),
        }),
      allow: (row) => this.canReadDocument(authz, filter.workspaceId, row),
      cursorOf: documentUpdatedCursor,
    });
  }

  // -------------------------------------------------------------------------
  // Entries
  // -------------------------------------------------------------------------

  async listEntries(ctx: CoreContext, filter: EntryListFilter): Promise<PagedResult<EntrySummary>> {
    // Archived entries form the life timeline and are ordered by event time.
    const timeline = filter.status === 'ARCHIVED';
    if (filter.cursor !== undefined && isTimelineCursor(filter.cursor) !== timeline) {
      throw new CoreValidationError('游标与列表排序方式不匹配。');
    }
    return this.withAuthz(ctx, async (client, authz) => {
      const baseFilter = {
        workspaceId: ctx.workspaceId,
        ...(filter.status === undefined ? {} : { status: filter.status }),
        ...(filter.query === undefined ? {} : { query: filter.query }),
      };
      const page = await collectAuthorizedPage<EntryRecord, UpdatedCursor | TimelineCursor>({
        limit: filter.limit,
        initialCursor: filter.cursor,
        fetch: (limit, cursor) =>
          listEntriesPage(client, {
            ...baseFilter,
            timeline,
            limit,
            ...(cursor === undefined ? {} : { cursor }),
          }),
        allow: (row) => this.canReadEntry(authz, ctx.workspaceId, row),
        cursorOf: (row) =>
          timeline
            ? { sortAt: row.sortTimelineAt, updatedAt: row.sortUpdatedAt, id: row.id }
            : entryUpdatedCursor(row),
      });
      const total = await this.countEntriesAuthorized(client, authz, baseFilter);
      let nextCursor: string | null = null;
      if (page.nextCursor !== null) {
        nextCursor = isTimelineCursor(page.nextCursor)
          ? encodeTimelineCursor(page.nextCursor)
          : encodeUpdatedCursor('entries', page.nextCursor);
      }
      return { items: page.items.map(toEntrySummary), nextCursor, total };
    });
  }

  async getEntry(ctx: CoreContext, entryId: string): Promise<EntrySummary> {
    const row = await this.withAuthz(ctx, async (client, authz) => {
      const found = await findEntryById(client, ctx.workspaceId, entryId);
      if (found === null) {
        throw new CoreNotFoundError('记录不存在或已删除。');
      }
      if (!this.canReadEntry(authz, ctx.workspaceId, found)) {
        throw new CoreForbiddenError('无权访问该记录。');
      }
      return found;
    });
    return toEntrySummary(row);
  }

  async createEntry(
    ctx: CoreContext,
    draft: EntryDraft,
    idempotencyKey: string | null,
  ): Promise<EntrySummary> {
    return this.withAuthz(ctx, async (client, authz) => {
      const collection: Resource = {
        workspaceId: ctx.workspaceId,
        type: 'INBOX',
        id: ctx.workspaceId,
        sensitivity: draft.sensitivity as SensitivityLevel,
      };
      if (
        !canAccess(authz.context, collection, 'CREATE', CORE_PURPOSES.contentWrite, authz.nowMs)
      ) {
        throw new CoreForbiddenError('无权在当前空间创建记录。');
      }
      const repoInput = {
        workspaceId: ctx.workspaceId,
        title: draft.title,
        body: draft.body,
        time: toTimeColumns(draft.time),
        sensitivity: draft.sensitivity,
        ...(idempotencyKey === null ? {} : { idempotencyKey }),
      };
      const result = await repoCreateEntry(client, repoInput);
      if (result.created) {
        await appendAudit(client, {
          workspaceId: ctx.workspaceId,
          action: 'ENTRY_CREATE',
          resourceType: 'ENTRY',
          resourceId: result.entry.id,
          metadata: { status: 'INBOX' },
        });
        return toEntrySummary(result.entry);
      }
      if (result.existingDeleted === true) {
        throw new CoreIdempotencyError('该幂等键对应的记录已被删除，不能通过重放创建恢复。');
      }
      if (!entryMatchesInput(result.entry, repoInput)) {
        throw new CoreIdempotencyError('该幂等键已用于不同内容的记录，请使用新的幂等键。');
      }
      return toEntrySummary(result.entry);
    });
  }

  async updateEntry(
    ctx: CoreContext,
    entryId: string,
    draft: EntryUpdateDraft,
  ): Promise<EntrySummary> {
    return this.withAuthz(ctx, async (client, authz) => {
      const existing = await findEntryById(client, ctx.workspaceId, entryId);
      if (existing === null) {
        throw new CoreNotFoundError('记录不存在或已删除。');
      }
      const currentResource = entryResource(
        ctx.workspaceId,
        existing.id,
        existing.status,
        existing.sensitivity,
      );
      const nextResource = entryResource(
        ctx.workspaceId,
        existing.id,
        existing.status,
        draft.sensitivity,
      );
      if (
        !canAccess(
          authz.context,
          currentResource,
          'UPDATE',
          CORE_PURPOSES.contentWrite,
          authz.nowMs,
        ) ||
        !canAccess(authz.context, nextResource, 'UPDATE', CORE_PURPOSES.contentWrite, authz.nowMs)
      ) {
        throw new CoreForbiddenError('无权修改该记录。');
      }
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
        const stillThere = await findEntryById(client, ctx.workspaceId, entryId);
        if (stillThere === null) {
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
    return this.withAuthz(ctx, async (client, authz) => {
      const existing = await findEntryById(client, ctx.workspaceId, entryId);
      if (existing === null) {
        throw new CoreNotFoundError('记录不存在或已删除。');
      }
      const currentResource = entryResource(
        ctx.workspaceId,
        existing.id,
        existing.status,
        existing.sensitivity,
      );
      const archivedResource = entryResource(
        ctx.workspaceId,
        existing.id,
        'ARCHIVED',
        existing.sensitivity,
      );
      if (
        !canAccess(
          authz.context,
          currentResource,
          'UPDATE',
          CORE_PURPOSES.contentWrite,
          authz.nowMs,
        ) ||
        !canAccess(
          authz.context,
          archivedResource,
          'UPDATE',
          CORE_PURPOSES.contentWrite,
          authz.nowMs,
        )
      ) {
        throw new CoreForbiddenError('无权归档该记录。');
      }
      const archived = await repoArchiveEntry(client, ctx.workspaceId, entryId, expectedVersion);
      if (archived === null) {
        const stillThere = await findEntryById(client, ctx.workspaceId, entryId);
        if (stillThere === null) {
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
    await this.withAuthz(ctx, async (client, authz) => {
      const existing = await findEntryById(client, ctx.workspaceId, entryId);
      if (existing === null) {
        throw new CoreNotFoundError('记录不存在或已删除。');
      }
      if (
        !canAccess(
          authz.context,
          entryResource(ctx.workspaceId, existing.id, existing.status, existing.sensitivity),
          'DELETE',
          CORE_PURPOSES.contentWrite,
          authz.nowMs,
        )
      ) {
        throw new CoreForbiddenError('无权删除该记录。');
      }
      const deleted = await softDeleteEntry(client, ctx.workspaceId, entryId, expectedVersion);
      if (deleted === null) {
        const stillThere = await findEntryById(client, ctx.workspaceId, entryId);
        if (stillThere === null) {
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
    return this.withAuthz(ctx, async (client, authz) => {
      // pg 的单个 client 不支持并发查询，顺序执行以避免驱动排队与弃用告警。
      const inboxCount = await this.countEntriesAuthorized(client, authz, {
        workspaceId: ctx.workspaceId,
        status: 'INBOX',
      });
      const timelineCount = await this.countEntriesAuthorized(client, authz, {
        workspaceId: ctx.workspaceId,
        status: 'ARCHIVED',
      });
      const documentCount = await this.countDocumentsAuthorized(client, authz, {
        workspaceId: ctx.workspaceId,
      });
      const pendingReviewCount = await countPendingInboxItems(client, ctx.workspaceId);
      const lastExportAt = await findLastExportAt(client, ctx.workspaceId);
      const recent = await collectAuthorizedPage<EntryRecord, UpdatedCursor>({
        limit: 5,
        initialCursor: undefined,
        fetch: (limit, cursor) =>
          listEntriesPage(client, {
            workspaceId: ctx.workspaceId,
            timeline: false,
            limit,
            ...(cursor === undefined ? {} : { cursor }),
          }),
        allow: (row) => this.canReadEntry(authz, ctx.workspaceId, row),
        cursorOf: entryUpdatedCursor,
      });
      return {
        inboxCount,
        timelineCount,
        documentCount,
        pendingReviewCount,
        lastExportAt,
        recent: recent.items.map(toEntrySummary),
      };
    });
  }

  async search(ctx: CoreContext, query: string, options: SearchOptions): Promise<SearchResult> {
    const keyword = query.trim();
    if (keyword === '') {
      return {
        query: '',
        entries: [],
        documents: [],
        nextCursor: null,
        totals: { entries: 0, documents: 0 },
      };
    }
    if (options.cursor !== undefined && options.cursor.query !== keyword) {
      throw new CoreValidationError('搜索游标与关键词不匹配。');
    }
    return this.withAuthz(ctx, async (client, authz) => {
      const entriesDone = options.cursor?.entries.done === true;
      const documentsDone = options.cursor?.documents.done === true;

      const entryPage = entriesDone
        ? { items: [] as EntryRecord[], nextCursor: null as UpdatedCursor | null }
        : await collectAuthorizedPage<EntryRecord, UpdatedCursor>({
            limit: options.limit,
            initialCursor: options.cursor?.entries.after,
            fetch: (limit, cursor) =>
              listEntriesPage(client, {
                workspaceId: ctx.workspaceId,
                query: keyword,
                timeline: false,
                limit,
                ...(cursor === undefined ? {} : { cursor }),
              }),
            allow: (row) => this.canReadEntry(authz, ctx.workspaceId, row),
            cursorOf: entryUpdatedCursor,
          });

      const documentPage = documentsDone
        ? { items: [] as DocumentRecord[], nextCursor: null as UpdatedCursor | null }
        : await collectAuthorizedPage<DocumentRecord, UpdatedCursor>({
            limit: options.limit,
            initialCursor: options.cursor?.documents.after,
            fetch: (limit, cursor) =>
              listDocumentsPage(client, {
                workspaceId: ctx.workspaceId,
                query: keyword,
                limit,
                ...(cursor === undefined ? {} : { cursor }),
              }),
            allow: (row) => this.canReadDocument(authz, ctx.workspaceId, row),
            cursorOf: documentUpdatedCursor,
          });

      const entryTotal = await this.countEntriesAuthorized(client, authz, {
        workspaceId: ctx.workspaceId,
        query: keyword,
      });
      const documentTotal = await this.countDocumentsAuthorized(client, authz, {
        workspaceId: ctx.workspaceId,
        query: keyword,
      });

      let nextCursor: string | null = null;
      if (entryPage.nextCursor !== null || documentPage.nextCursor !== null) {
        nextCursor = encodeSearchCursor({
          query: keyword,
          entries:
            entryPage.nextCursor === null
              ? { done: true }
              : { done: false, after: entryPage.nextCursor },
          documents:
            documentPage.nextCursor === null
              ? { done: true }
              : { done: false, after: documentPage.nextCursor },
        });
      }
      return {
        query: keyword,
        entries: entryPage.items.map(toEntrySummary),
        documents: documentPage.items.map(toDocumentSummary),
        nextCursor,
        totals: { entries: entryTotal, documents: documentTotal },
      };
    });
  }

  // -------------------------------------------------------------------------
  // Documents
  // -------------------------------------------------------------------------

  async listDocuments(
    ctx: CoreContext,
    options: DocumentListOptions,
  ): Promise<PagedResult<DocumentSummary>> {
    return this.withAuthz(ctx, async (client, authz) => {
      const page = await collectAuthorizedPage<DocumentRecord, UpdatedCursor>({
        limit: options.limit,
        initialCursor: options.cursor,
        fetch: (limit, cursor) =>
          listDocumentsPage(client, {
            workspaceId: ctx.workspaceId,
            limit,
            ...(cursor === undefined ? {} : { cursor }),
          }),
        allow: (row) => this.canReadDocument(authz, ctx.workspaceId, row),
        cursorOf: documentUpdatedCursor,
      });
      const total = await this.countDocumentsAuthorized(client, authz, {
        workspaceId: ctx.workspaceId,
      });
      return {
        items: page.items.map(toDocumentSummary),
        nextCursor:
          page.nextCursor === null ? null : encodeUpdatedCursor('documents', page.nextCursor),
        total,
      };
    });
  }

  async createDocument(ctx: CoreContext, input: DocumentUpload): Promise<DocumentSummary> {
    if (input.content.length > this.maxUploadBytes) {
      throw new CoreDocumentError('文件大小超过允许上限。');
    }
    const documentId = randomUUID();
    const storageKey = `workspaces/${ctx.workspaceId}/documents/${documentId}/v1`;
    const uploadResource = documentResource(ctx.workspaceId, documentId, input.sensitivity);
    // Authorize before touching the staging area so a denied caller writes nothing.
    await this.withAuthz(ctx, async (_client, authz) => {
      if (
        !canAccess(authz.context, uploadResource, 'CREATE', CORE_PURPOSES.contentWrite, authz.nowMs)
      ) {
        throw new CoreForbiddenError('无权上传文档。');
      }
    });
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
        const record = await this.withAuthz(ctx, async (client, authz) => {
          if (
            !canAccess(
              authz.context,
              uploadResource,
              'CREATE',
              CORE_PURPOSES.contentWrite,
              authz.nowMs,
            )
          ) {
            throw new CoreForbiddenError('无权上传文档。');
          }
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
    const record: DocumentRecord = await this.withAuthz(ctx, async (client, authz) => {
      const found = await findDocumentById(client, ctx.workspaceId, documentId);
      if (found === null) {
        throw new CoreNotFoundError('文档不存在或已删除。');
      }
      if (!this.canReadDocument(authz, ctx.workspaceId, found)) {
        throw new CoreForbiddenError('无权下载该文档。');
      }
      try {
        await appendAudit(client, {
          workspaceId: ctx.workspaceId,
          action: 'DOCUMENT_DOWNLOAD',
          resourceType: 'DOCUMENT',
          resourceId: documentId,
          metadata: { filename: found.filename },
        });
      } catch (error) {
        // Current RLS only allows OWNER audit inserts. A permitted non-owner
        // download must not bypass the access trail, so fail closed with 403
        // instead of surfacing a database error.
        if (isDatabaseAccessDenied(error)) {
          throw new CoreForbiddenError('当前数据库策略不允许记录访问审计，已拒绝下载该文档。');
        }
        throw error;
      }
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
      if (
        error !== null &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'ENOENT'
      ) {
        throw new CoreNotFoundError('文档文件不存在。');
      }
      throw error;
    }
  }

  // -------------------------------------------------------------------------
  // Audit & export
  // -------------------------------------------------------------------------

  async listAuditEvents(ctx: CoreContext, limit: number): Promise<AuditEvent[]> {
    return this.withAuthz(ctx, async (client, authz) => {
      if (!canAccessWorkspace(authz.context, 'READ', CORE_PURPOSES.auditRead, authz.nowMs)) {
        throw new CoreForbiddenError('无权查看审计记录。');
      }
      const rows = await listAudit(client, { workspaceId: ctx.workspaceId, limit });
      return rows.map(toAuditEvent);
    });
  }

  private async readVerifiedOriginal(record: DocumentRecord): Promise<Buffer> {
    try {
      const parts: Buffer[] = [];
      for await (const chunk of this.storage.open(record.storageKey)) {
        parts.push(Buffer.from(chunk));
      }
      const content = Buffer.concat(parts);
      const digest = createHash('sha256').update(content).digest('hex');
      if (content.length !== record.byteSize || digest !== record.sha256) {
        throw new CoreExportError(`文档「${record.title}」原件校验失败，导出已中止。`);
      }
      return content;
    } catch (error) {
      if (error instanceof CoreExportError) {
        throw error;
      }
      throw new CoreExportError(`无法读取文档「${record.title}」原件，导出已中止。`);
    }
  }

  /**
   * Full export from a single REPEATABLE READ snapshot. All entries and
   * documents are traversed in cursor batches (no silent truncation) and every
   * row must pass both READ and EXPORT policy per object. Originals are optional; when requested
   * each file is read and re-hashed, and any failure aborts the whole export
   * without returning a partial bundle.
   */
  async exportWorkspace(ctx: CoreContext, options: ExportOptions): Promise<ExportBundle> {
    return this.withSnapshot(ctx, async (client) => {
      const authz = await this.loadAuthz(client, ctx);
      if (!canAccessWorkspace(authz.context, 'EXPORT', CORE_PURPOSES.export, authz.nowMs)) {
        throw new CoreForbiddenError('无权导出该工作空间。');
      }
      const exportedAt = new Date().toISOString();

      const entryRecords: EntryRecord[] = [];
      let entryCursor: UpdatedCursor | undefined;
      for (;;) {
        const page = await listEntriesPage(client, {
          workspaceId: ctx.workspaceId,
          timeline: false,
          limit: EXPORT_BATCH_SIZE,
          ...(entryCursor === undefined ? {} : { cursor: entryCursor }),
        });
        for (const row of page.rows) {
          if (this.canExportEntry(authz, ctx.workspaceId, row)) {
            entryRecords.push(row);
          }
        }
        const last = page.rows[page.rows.length - 1];
        if (!page.hasMore || last === undefined) {
          break;
        }
        entryCursor = entryUpdatedCursor(last);
      }

      const documentRecords: DocumentRecord[] = [];
      let documentCursor: UpdatedCursor | undefined;
      for (;;) {
        const page = await listDocumentsPage(client, {
          workspaceId: ctx.workspaceId,
          limit: EXPORT_BATCH_SIZE,
          ...(documentCursor === undefined ? {} : { cursor: documentCursor }),
        });
        for (const row of page.rows) {
          if (this.canExportDocument(authz, ctx.workspaceId, row)) {
            documentRecords.push(row);
          }
        }
        const last = page.rows[page.rows.length - 1];
        if (!page.hasMore || last === undefined) {
          break;
        }
        documentCursor = documentUpdatedCursor(last);
      }

      const entrySummaries = entryRecords.map(toEntrySummary);
      const exportedDocuments: ExportedDocument[] = [];
      for (const record of documentRecords) {
        const summary = toDocumentSummary(record);
        if (!options.includeOriginals) {
          exportedDocuments.push(summary);
          continue;
        }
        const content = await this.readVerifiedOriginal(record);
        exportedDocuments.push({
          ...summary,
          original: {
            contentBase64: content.toString('base64'),
            sha256: record.sha256,
            verified: true,
          },
        });
      }

      const formats = buildExportFormats(entrySummaries, exportedDocuments, {
        workspaceName: ctx.workspace.name,
        workspaceId: ctx.workspaceId,
        exportedAt,
        includeOriginals: options.includeOriginals,
      });
      const manifest = buildManifest({
        exportId: randomUUID(),
        exportedAt,
        workspace: { id: ctx.workspaceId, name: ctx.workspace.name },
        includeOriginals: options.includeOriginals,
        entries: entrySummaries,
        documents: exportedDocuments,
        formats,
      });
      await appendAudit(client, {
        workspaceId: ctx.workspaceId,
        action: 'EXPORT_CREATE',
        resourceType: 'EXPORT',
        resourceId: null,
        metadata: {
          exportId: manifest.exportId,
          scope: manifest.scope,
          originalsIncluded: manifest.originalsIncluded,
          entries: manifest.counts.entries,
          documents: manifest.counts.documents,
        },
      });
      return {
        manifest,
        workspace: ctx.workspace,
        entries: entrySummaries,
        documents: exportedDocuments,
        formats,
      };
    });
  }

  async readEntry(ctx: CoreContext, entryId: string): Promise<EntryRecord> {
    return this.withAuthz(ctx, async (client, authz) => {
      const row = await findEntryById(client, ctx.workspaceId, entryId);
      if (row === null) {
        throw new CoreNotFoundError('记录不存在或已删除。');
      }
      if (!this.canReadEntry(authz, ctx.workspaceId, row)) {
        throw new CoreForbiddenError('无权访问该记录。');
      }
      return row;
    });
  }

  // ---- W3 domain extensions (person / place / relation / tag / memory / inbox) ----

  /**
   * Domain records share the workspace-level resource for authorization:
   * `@lifeos/permissions` currently models EVENT/INBOX/DOCUMENT/MEMORY/AUDIT/
   * EXPORT/WORKSPACE only. Owners pass; other principals need an explicit
   * ALLOW grant on the WORKSPACE resource (default-deny preserved).
   */
  private async requireWorkspaceAction(
    ctx: CoreContext,
    authz: Authz,
    action: Action,
  ): Promise<void> {
    const resource: Resource = {
      workspaceId: ctx.workspaceId,
      type: 'WORKSPACE',
      id: ctx.workspaceId,
      sensitivity: 1,
    };
    const purpose = action === 'READ' ? CORE_PURPOSES.contentRead : CORE_PURPOSES.contentWrite;
    if (!canAccess(authz.context, resource, action, purpose, authz.nowMs)) {
      throw new CoreForbiddenError('无权在当前空间执行该操作。');
    }
  }

  async listKernelEntities(ctx: CoreContext, limit: number): Promise<EntityRecord[]> {
    return this.withAuthz(ctx, async (client, authz) => {
      await this.requireWorkspaceAction(ctx, authz, 'READ');
      return repoListEntities(client, limit);
    });
  }

  async listPersons(ctx: CoreContext, limit: number): Promise<PersonRecord[]> {
    return this.withAuthz(ctx, async (client, authz) => {
      await this.requireWorkspaceAction(ctx, authz, 'READ');
      return listPersons(client, limit);
    });
  }

  async createPerson(ctx: CoreContext, draft: PersonDraft): Promise<{ id: string }> {
    return this.withAuthz(ctx, async (client, authz) => {
      await this.requireWorkspaceAction(ctx, authz, 'CREATE');
      const input: PersonInput = {
        workspaceId: ctx.workspaceId,
        displayName: draft.displayName,
        ...(draft.birthday === undefined ? {} : { birthday: draft.birthday }),
        ...(draft.birthdayPrecision === undefined
          ? {}
          : { birthdayPrecision: draft.birthdayPrecision }),
        ...(draft.bio === undefined ? {} : { bio: draft.bio }),
        ...(draft.consentStatus === undefined ? {} : { consentStatus: draft.consentStatus }),
        ...(draft.isSelf === undefined ? {} : { isSelf: draft.isSelf }),
        ...(draft.sensitivity === undefined ? {} : { sensitivity: draft.sensitivity }),
      };
      const id = await repoCreatePerson(client, input);
      await appendAudit(client, {
        workspaceId: ctx.workspaceId,
        action: 'PERSON_CREATE',
        resourceType: 'PERSON',
        resourceId: id,
        metadata: { sensitivity: draft.sensitivity ?? 2 },
      });
      return { id };
    });
  }

  async listPlaces(ctx: CoreContext, limit: number): Promise<PlaceRecord[]> {
    return this.withAuthz(ctx, async (client, authz) => {
      await this.requireWorkspaceAction(ctx, authz, 'READ');
      return listPlaces(client, limit);
    });
  }

  async createPlace(ctx: CoreContext, draft: PlaceDraft): Promise<{ id: string }> {
    return this.withAuthz(ctx, async (client, authz) => {
      await this.requireWorkspaceAction(ctx, authz, 'CREATE');
      const input: PlaceInput = {
        workspaceId: ctx.workspaceId,
        name: draft.name,
        ...(draft.latitude === undefined ? {} : { latitude: draft.latitude }),
        ...(draft.longitude === undefined ? {} : { longitude: draft.longitude }),
        ...(draft.locationPrecision === undefined
          ? {}
          : { locationPrecision: draft.locationPrecision }),
        ...(draft.sensitivity === undefined ? {} : { sensitivity: draft.sensitivity }),
      };
      const id = await repoCreatePlace(client, input);
      await appendAudit(client, {
        workspaceId: ctx.workspaceId,
        action: 'PLACE_CREATE',
        resourceType: 'PLACE',
        resourceId: id,
        metadata: { sensitivity: draft.sensitivity ?? 2 },
      });
      return { id };
    });
  }

  async listRelations(ctx: CoreContext, limit: number): Promise<RelationRecord[]> {
    return this.withAuthz(ctx, async (client, authz) => {
      await this.requireWorkspaceAction(ctx, authz, 'READ');
      return listRelations(client, limit);
    });
  }

  async createRelation(ctx: CoreContext, draft: RelationDraft): Promise<{ id: string }> {
    return this.withAuthz(ctx, async (client, authz) => {
      await this.requireWorkspaceAction(ctx, authz, 'CREATE');
      const input: RelationInput = {
        workspaceId: ctx.workspaceId,
        fromEntityId: draft.fromEntityId,
        toEntityId: draft.toEntityId,
        relationType: draft.relationType,
        ...(draft.validFrom === undefined ? {} : { validFrom: draft.validFrom }),
        ...(draft.validTo === undefined ? {} : { validTo: draft.validTo }),
        ...(draft.confidence === undefined ? {} : { confidence: draft.confidence }),
        ...(draft.verification === undefined ? {} : { verification: draft.verification }),
      };
      let id: string;
      try {
        id = await repoCreateRelation(client, input);
      } catch (error) {
        if (isForeignKeyViolation(error)) {
          throw new CoreReferenceError('关系两端的实体不存在或不属于当前空间。');
        }
        throw error;
      }
      await appendAudit(client, {
        workspaceId: ctx.workspaceId,
        action: 'RELATION_CREATE',
        resourceType: 'RELATION',
        resourceId: id,
        metadata: { relationType: draft.relationType },
      });
      return { id };
    });
  }

  async listTags(ctx: CoreContext, limit: number): Promise<TagRecord[]> {
    return this.withAuthz(ctx, async (client, authz) => {
      await this.requireWorkspaceAction(ctx, authz, 'READ');
      return listTags(client, limit);
    });
  }

  async createTag(ctx: CoreContext, name: string): Promise<{ id: string }> {
    return this.withAuthz(ctx, async (client, authz) => {
      await this.requireWorkspaceAction(ctx, authz, 'CREATE');
      let id: string;
      try {
        id = await repoCreateTag(client, ctx.workspaceId, name);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new CoreConflictError('同名标签已存在。');
        }
        throw error;
      }
      await appendAudit(client, {
        workspaceId: ctx.workspaceId,
        action: 'TAG_CREATE',
        resourceType: 'TAG',
        resourceId: id,
        metadata: {},
      });
      return { id };
    });
  }

  async attachTag(
    ctx: CoreContext,
    entityId: string,
    tagId: string,
  ): Promise<{ entityId: string; tagId: string }> {
    return this.withAuthz(ctx, async (client, authz) => {
      await this.requireWorkspaceAction(ctx, authz, 'UPDATE');
      try {
        await repoAttachTag(client, ctx.workspaceId, entityId, tagId);
      } catch (error) {
        if (isForeignKeyViolation(error)) {
          throw new CoreReferenceError('实体或标签不存在，或不属于当前空间。');
        }
        throw error;
      }
      await appendAudit(client, {
        workspaceId: ctx.workspaceId,
        action: 'TAG_ATTACH',
        resourceType: 'ENTITY',
        resourceId: entityId,
        metadata: { tagId },
      });
      return { entityId, tagId };
    });
  }

  async listMemories(ctx: CoreContext, limit: number): Promise<MemoryRecord[]> {
    return this.withAuthz(ctx, async (client, authz) => {
      await this.requireWorkspaceAction(ctx, authz, 'READ');
      return listMemories(client, limit);
    });
  }

  async createMemory(ctx: CoreContext, draft: MemoryDraft): Promise<{ id: string }> {
    return this.withAuthz(ctx, async (client, authz) => {
      await this.requireWorkspaceAction(ctx, authz, 'CREATE');
      const id = await repoCreateMemoryEntry(client, {
        workspaceId: ctx.workspaceId,
        entryType: draft.entryType,
        title: draft.title,
        contentMarkdown: draft.contentMarkdown,
        ...(draft.memoryLayer === undefined ? {} : { memoryLayer: draft.memoryLayer }),
        ...(draft.epistemicType === undefined ? {} : { epistemicType: draft.epistemicType }),
        ...(draft.verification === undefined ? {} : { verification: draft.verification }),
        ...(draft.observedAt === undefined ? {} : { observedAt: draft.observedAt }),
        ...(draft.sensitivity === undefined ? {} : { sensitivity: draft.sensitivity }),
      });
      await appendAudit(client, {
        workspaceId: ctx.workspaceId,
        action: 'MEMORY_CREATE',
        resourceType: 'MEMORY',
        resourceId: id,
        metadata: { entryType: draft.entryType },
      });
      return { id };
    });
  }

  async updateMemory(
    ctx: CoreContext,
    entityId: string,
    draft: MemoryUpdateDraft,
  ): Promise<{ id: string; version: number }> {
    return this.withAuthz(ctx, async (client, authz) => {
      const existing = await client.query<{ version: number }>(
        `select version from core.entity
          where workspace_id = $1 and id = $2 and entity_type = 'MEMORY' and deleted_at is null`,
        [ctx.workspaceId, entityId],
      );
      const row = existing.rows[0];
      if (row === undefined) {
        throw new CoreNotFoundError('记忆不存在或已删除。');
      }
      if (
        !canAccess(
          authz.context,
          {
            workspaceId: ctx.workspaceId,
            type: 'MEMORY',
            id: entityId,
            sensitivity: 2,
          },
          'UPDATE',
          CORE_PURPOSES.contentWrite,
          authz.nowMs,
        )
      ) {
        throw new CoreForbiddenError('无权更新该记忆。');
      }
      try {
        const version = await repoUpdateMemoryEntry(client, {
          workspaceId: ctx.workspaceId,
          entityId,
          expectedVersion: draft.version,
          contentMarkdown: draft.contentMarkdown,
          ...(draft.changeReason === undefined ? {} : { changeReason: draft.changeReason }),
        });
        await appendAudit(client, {
          workspaceId: ctx.workspaceId,
          action: 'MEMORY_UPDATE',
          resourceType: 'MEMORY',
          resourceId: entityId,
          metadata: { version },
        });
        return { id: entityId, version };
      } catch (error) {
        if (error instanceof Error && error.message === 'VERSION_CONFLICT') {
          throw new CoreConflictError('版本冲突：记忆已被其他操作更新。');
        }
        if (error instanceof Error && error.message === 'Memory entity not found') {
          throw new CoreNotFoundError('记忆不存在或已删除。');
        }
        throw error;
      }
    });
  }

  async listVaultDocuments(ctx: CoreContext, limit: number): Promise<VaultDocumentRecord[]> {
    return this.withAuthz(ctx, async (client, authz) => {
      await this.requireWorkspaceAction(ctx, authz, 'READ');
      return listVaultDocuments(client, limit);
    });
  }

  async listInboxItems(ctx: CoreContext, limit: number): Promise<InboxItemRecord[]> {
    return this.withAuthz(ctx, async (client, authz) => {
      await this.requireWorkspaceAction(ctx, authz, 'READ');
      return listInboxItems(client, limit, ctx.workspaceId);
    });
  }

  async createInboxItem(
    ctx: CoreContext,
    draft: InboxItemDraft,
    idempotencyKey: string | null,
  ): Promise<{ id: string; created: boolean }> {
    return this.withAuthz(ctx, async (client, authz) => {
      await this.requireWorkspaceAction(ctx, authz, 'CREATE');
      const result = await repoCreateInboxItem(client, {
        workspaceId: ctx.workspaceId,
        inputType: draft.inputType,
        ...(draft.sourceId === undefined ? {} : { sourceId: draft.sourceId }),
        textContent: draft.textContent,
        ...(idempotencyKey === null ? {} : { idempotencyKey }),
      });
      if (result.created) {
        await appendAudit(client, {
          workspaceId: ctx.workspaceId,
          action: 'INBOX_ITEM_CREATE',
          resourceType: 'INBOX_ITEM',
          resourceId: result.id,
          metadata: { inputType: draft.inputType },
        });
      }
      return result;
    });
  }

  async reviewInboxItem(
    ctx: CoreContext,
    itemId: string,
    draft: InboxItemReviewDraft,
  ): Promise<{ id: string; status: string; reviewedAt: string | null; entryId?: string }> {
    return this.withAuthz(ctx, async (client, authz) => {
      await this.requireWorkspaceAction(ctx, authz, 'UPDATE');
      const item = await findInboxItemById(client, ctx.workspaceId, itemId);
      if (item === null) {
        throw new CoreNotFoundError('未找到该收件条目。');
      }
      if (!['RECEIVED', 'PROCESSING', 'NEEDS_REVIEW'].includes(item.status)) {
        throw new CoreConflictError('该收件条目已审核，不可重复处理。');
      }

      let entryId: string | undefined;
      if (draft.decision === 'ACCEPT') {
        const firstLine = (item.textContent ?? '').split('\n')[0]?.trim() ?? '';
        const title = (draft.title?.trim() ?? firstLine.slice(0, 200)) || '未命名记录';
        const body = draft.body ?? item.textContent ?? '';
        const created = await repoCreateEntry(client, {
          workspaceId: ctx.workspaceId,
          title,
          body,
          time: toTimeColumns(
            draft.date === undefined
              ? { precision: 'UNKNOWN' }
              : { precision: 'UNKNOWN', rawText: draft.date },
          ),
          sensitivity: draft.sensitivity ?? 2,
        });
        entryId = created.entry.id;
        await appendAudit(client, {
          workspaceId: ctx.workspaceId,
          action: 'ENTRY_CREATE',
          resourceType: 'ENTRY',
          resourceId: entryId,
          metadata: { status: 'INBOX', source: 'INBOX_ITEM', inboxItemId: itemId },
        });
      }

      const nextStatus = draft.decision === 'ACCEPT' ? 'ACCEPTED' : 'REJECTED';
      const reviewed = await repoReviewInboxItem(client, ctx.workspaceId, itemId, nextStatus);
      if (reviewed === null) {
        throw new CoreConflictError('该收件条目已审核，不可重复处理。');
      }
      await appendAudit(client, {
        workspaceId: ctx.workspaceId,
        action: 'INBOX_ITEM_REVIEW',
        resourceType: 'INBOX_ITEM',
        resourceId: itemId,
        metadata: { decision: draft.decision, ...(entryId === undefined ? {} : { entryId }) },
      });
      return {
        id: reviewed.id,
        status: reviewed.status,
        reviewedAt: reviewed.reviewedAt?.toISOString() ?? null,
        ...(entryId === undefined ? {} : { entryId }),
      };
    });
  }
}
