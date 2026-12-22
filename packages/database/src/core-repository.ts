import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';

/**
 * Core content data-access layer (P4-06).
 *
 * Every function expects an open transaction whose transaction-local identity
 * and workspace context have already been set (see withIdentityTransaction).
 * Row-level security enforces workspace isolation and OWNER-only writes.
 */

export type EntryStatus = 'INBOX' | 'ARCHIVED';
export type TimePrecision = 'UNKNOWN' | 'YEAR' | 'MONTH' | 'DAY' | 'INSTANT' | 'INTERVAL';

export type EntryTimeColumns = {
  precision: TimePrecision;
  startDate: string | null;
  endDateExclusive: string | null;
  occurredAt: Date | null;
  timezone: string | null;
  rawText: string | null;
};

export type EntryRecord = {
  id: string;
  workspaceId: string;
  title: string;
  body: string;
  timePrecision: TimePrecision;
  startDate: string | null;
  endDateExclusive: string | null;
  occurredAt: Date | null;
  timezone: string | null;
  rawText: string | null;
  status: EntryStatus;
  archivedAt: Date | null;
  sensitivity: number;
  version: number;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
};

export type DocumentRecord = {
  id: string;
  workspaceId: string;
  title: string;
  sensitivity: number;
  currentVersion: number;
  filename: string;
  mimeType: string;
  byteSize: number;
  sha256: string;
  storageKey: string;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
};

export type AuditRecord = {
  id: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
};

export type CreateEntryInput = {
  workspaceId: string;
  title: string;
  body: string;
  time: EntryTimeColumns;
  sensitivity: number;
  idempotencyKey?: string | null;
  createdBy?: string;
};

export type UpdateEntryInput = {
  workspaceId: string;
  entryId: string;
  expectedVersion: number;
  title: string;
  body: string;
  time: EntryTimeColumns;
  sensitivity: number;
};

export type ListEntryOptions = {
  workspaceId: string;
  status?: EntryStatus;
  query?: string;
  timeline?: boolean;
  limit?: number;
};

const ENTRY_COLUMNS = `
  id,
  workspace_id AS "workspaceId",
  title,
  body,
  time_precision AS "timePrecision",
  start_date::text AS "startDate",
  end_date_exclusive::text AS "endDateExclusive",
  occurred_at AS "occurredAt",
  timezone,
  raw_text AS "rawText",
  status,
  archived_at AS "archivedAt",
  sensitivity,
  version,
  created_by AS "createdBy",
  created_at AS "createdAt",
  updated_at AS "updatedAt",
  deleted_at AS "deletedAt"
`;

const DOCUMENT_COLUMNS = `
  d.id,
  d.workspace_id AS "workspaceId",
  d.title,
  d.sensitivity,
  d.current_version AS "currentVersion",
  v.filename,
  v.mime_type AS "mimeType",
  v.byte_size::int AS "byteSize",
  v.sha256,
  v.storage_key AS "storageKey",
  d.created_by AS "createdBy",
  d.created_at AS "createdAt",
  d.updated_at AS "updatedAt",
  d.deleted_at AS "deletedAt"
`;

const DOCUMENT_FROM = `
  FROM core.document d
  JOIN core.document_version v
    ON v.document_id = d.id AND v.version = d.current_version
`;

function requireRow<T>(row: T | undefined, message: string): T {
  if (row === undefined) {
    throw new Error(message);
  }
  return row;
}

function entryValue(input: {
  title: string;
  body: string;
  time: EntryTimeColumns;
  sensitivity: number;
}): unknown[] {
  return [
    input.title,
    input.body,
    input.time.precision,
    input.time.startDate,
    input.time.endDateExclusive,
    input.time.occurredAt,
    input.time.timezone,
    input.time.rawText,
    input.sensitivity,
  ];
}

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

export async function createEntry(
  client: PoolClient,
  input: CreateEntryInput,
): Promise<{ entry: EntryRecord; created: boolean }> {
  const values = entryValue(input);
  const idempotencyKey = input.idempotencyKey ?? null;
  const createdBySql = input.createdBy === undefined ? 'iam.current_principal_id()' : '$12::uuid';
  const params: unknown[] = [input.workspaceId, ...values, idempotencyKey];
  if (input.createdBy !== undefined) {
    params.push(input.createdBy);
  }
  const { rows } = await client.query<EntryRecord>(
    `INSERT INTO core.entry (
       workspace_id, title, body, time_precision, start_date, end_date_exclusive,
       occurred_at, timezone, raw_text, sensitivity, idempotency_key, created_by
     )
     VALUES (
       $1::uuid, $2, $3, $4::core.time_precision, $5::date, $6::date,
       $7::timestamptz, $8, $9, $10::smallint, $11, ${createdBySql}
     )
     ON CONFLICT (workspace_id, created_by, idempotency_key)
       WHERE idempotency_key IS NOT NULL
       DO NOTHING
     RETURNING ${ENTRY_COLUMNS}`,
    params,
  );
  const inserted = rows[0];
  if (inserted !== undefined) {
    return { entry: inserted, created: true };
  }
  if (idempotencyKey === null) {
    throw new Error('entry insert returned no row');
  }
  const existing = await client.query<EntryRecord>(
    `SELECT ${ENTRY_COLUMNS}
       FROM core.entry
      WHERE workspace_id = $1::uuid
        AND created_by = iam.current_principal_id()
        AND idempotency_key = $2
        AND deleted_at IS NULL`,
    [input.workspaceId, idempotencyKey],
  );
  return { entry: requireRow(existing.rows[0], 'idempotent entry lookup returned no row'), created: false };
}

export async function findEntryById(
  client: PoolClient,
  workspaceId: string,
  entryId: string,
): Promise<EntryRecord | null> {
  const { rows } = await client.query<EntryRecord>(
    `SELECT ${ENTRY_COLUMNS}
       FROM core.entry
      WHERE id = $1::uuid AND workspace_id = $2::uuid AND deleted_at IS NULL`,
    [entryId, workspaceId],
  );
  return rows[0] ?? null;
}

export async function listEntries(
  client: PoolClient,
  options: ListEntryOptions,
): Promise<EntryRecord[]> {
  const conditions = ['workspace_id = $1::uuid', 'deleted_at IS NULL'];
  const params: unknown[] = [options.workspaceId];
  if (options.status !== undefined) {
    params.push(options.status);
    conditions.push(`status = $${params.length}::core.entry_status`);
  }
  const keyword = options.query?.trim().toLowerCase() ?? '';
  if (keyword !== '') {
    params.push(keyword);
    conditions.push(
      `(strpos(lower(title), $${params.length}) > 0 OR strpos(lower(body), $${params.length}) > 0)`,
    );
  }
  const order = options.timeline
    ? 'start_date DESC NULLS LAST, updated_at DESC, id DESC'
    : 'updated_at DESC, id DESC';
  let limitSql = '';
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
  params.push(limit);
  limitSql = ` LIMIT $${params.length}`;
  const { rows } = await client.query<EntryRecord>(
    `SELECT ${ENTRY_COLUMNS}
       FROM core.entry
      WHERE ${conditions.join(' AND ')}
      ORDER BY ${order}${limitSql}`,
    params,
  );
  return rows;
}

export async function updateEntry(
  client: PoolClient,
  input: UpdateEntryInput,
): Promise<EntryRecord | null> {
  const values = entryValue(input);
  const { rows } = await client.query<EntryRecord>(
    `UPDATE core.entry
        SET title = $3,
            body = $4,
            time_precision = $5::core.time_precision,
            start_date = $6::date,
            end_date_exclusive = $7::date,
            occurred_at = $8::timestamptz,
            timezone = $9,
            raw_text = $10,
            sensitivity = $11::smallint,
            version = version + 1,
            updated_at = now()
      WHERE id = $1::uuid
        AND workspace_id = $2::uuid
        AND version = $12
        AND deleted_at IS NULL
      RETURNING ${ENTRY_COLUMNS}`,
    [input.entryId, input.workspaceId, ...values, input.expectedVersion],
  );
  return rows[0] ?? null;
}

export async function archiveEntry(
  client: PoolClient,
  workspaceId: string,
  entryId: string,
  expectedVersion: number,
): Promise<EntryRecord | null> {
  const { rows } = await client.query<EntryRecord>(
    `UPDATE core.entry
        SET status = 'ARCHIVED',
            archived_at = greatest(now(), created_at),
            version = version + 1,
            updated_at = now()
      WHERE id = $1::uuid
        AND workspace_id = $2::uuid
        AND version = $3
        AND status = 'INBOX'
        AND deleted_at IS NULL
      RETURNING ${ENTRY_COLUMNS}`,
    [entryId, workspaceId, expectedVersion],
  );
  return rows[0] ?? null;
}

export async function softDeleteEntry(
  client: PoolClient,
  workspaceId: string,
  entryId: string,
  expectedVersion: number,
): Promise<EntryRecord | null> {
  const { rows } = await client.query<EntryRecord>(
    `UPDATE core.entry
        SET deleted_at = greatest(now(), created_at),
            version = version + 1,
            updated_at = now()
      WHERE id = $1::uuid
        AND workspace_id = $2::uuid
        AND version = $3
        AND deleted_at IS NULL
      RETURNING ${ENTRY_COLUMNS}`,
    [entryId, workspaceId, expectedVersion],
  );
  return rows[0] ?? null;
}

export async function countEntries(
  client: PoolClient,
  workspaceId: string,
  status?: EntryStatus,
): Promise<number> {
  const params: unknown[] = [workspaceId];
  let statusSql = '';
  if (status !== undefined) {
    params.push(status);
    statusSql = ` AND status = $${params.length}::core.entry_status`;
  }
  const { rows } = await client.query<{ count: number }>(
    `SELECT count(*)::int AS count
       FROM core.entry
      WHERE workspace_id = $1::uuid AND deleted_at IS NULL${statusSql}`,
    params,
  );
  return rows[0]?.count ?? 0;
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

export async function createDocumentWithVersion(
  client: PoolClient,
  input: {
    documentId?: string;
    workspaceId: string;
    title: string;
    sensitivity: number;
    filename: string;
    mimeType: string;
    byteSize: number;
    sha256: string;
    storageKey: string;
  },
): Promise<DocumentRecord> {
  const id = input.documentId ?? randomUUID();
  await client.query(
    `INSERT INTO core.document (id, workspace_id, title, sensitivity, current_version, created_by)
     VALUES ($1::uuid, $2::uuid, $3, $4::smallint, 1, iam.current_principal_id())`,
    [id, input.workspaceId, input.title, input.sensitivity],
  );
  await client.query(
    `INSERT INTO core.document_version (
       workspace_id, document_id, version, filename, mime_type,
       byte_size, sha256, storage_key, created_by
     )
     VALUES ($1::uuid, $2::uuid, 1, $3, $4, $5::bigint, $6, $7, iam.current_principal_id())`,
    [
      input.workspaceId,
      id,
      input.filename,
      input.mimeType,
      input.byteSize,
      input.sha256,
      input.storageKey,
    ],
  );
  const { rows } = await client.query<DocumentRecord>(
    `SELECT ${DOCUMENT_COLUMNS}
       ${DOCUMENT_FROM}
      WHERE d.id = $1::uuid`,
    [id],
  );
  return requireRow(rows[0], 'document insert returned no row');
}

export async function findDocumentById(
  client: PoolClient,
  workspaceId: string,
  documentId: string,
): Promise<DocumentRecord | null> {
  const { rows } = await client.query<DocumentRecord>(
    `SELECT ${DOCUMENT_COLUMNS}
       ${DOCUMENT_FROM}
      WHERE d.id = $1::uuid AND d.workspace_id = $2::uuid AND d.deleted_at IS NULL`,
    [documentId, workspaceId],
  );
  return rows[0] ?? null;
}

export async function listDocuments(
  client: PoolClient,
  options: { workspaceId: string; query?: string; limit?: number },
): Promise<DocumentRecord[]> {
  const conditions = ['d.workspace_id = $1::uuid', 'd.deleted_at IS NULL'];
  const params: unknown[] = [options.workspaceId];
  const keyword = options.query?.trim().toLowerCase() ?? '';
  if (keyword !== '') {
    params.push(keyword);
    conditions.push(
      `(strpos(lower(d.title), $${params.length}) > 0 OR strpos(lower(v.filename), $${params.length}) > 0)`,
    );
  }
  params.push(Math.min(Math.max(options.limit ?? 100, 1), 500));
  const { rows } = await client.query<DocumentRecord>(
    `SELECT ${DOCUMENT_COLUMNS}
       ${DOCUMENT_FROM}
      WHERE ${conditions.join(' AND ')}
      ORDER BY d.updated_at DESC, d.id DESC
      LIMIT $${params.length}`,
    params,
  );
  return rows;
}

export async function countDocuments(client: PoolClient, workspaceId: string): Promise<number> {
  const { rows } = await client.query<{ count: number }>(
    `SELECT count(*)::int AS count
       FROM core.document
      WHERE workspace_id = $1::uuid AND deleted_at IS NULL`,
    [workspaceId],
  );
  return rows[0]?.count ?? 0;
}

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

export async function appendAudit(
  client: PoolClient,
  input: {
    workspaceId: string;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    metadata?: Record<string, unknown>;
  },
): Promise<AuditRecord> {
  const { rows } = await client.query<AuditRecord>(
    `INSERT INTO core.audit_log (workspace_id, principal_id, action, resource_type, resource_id, metadata)
     VALUES ($1::uuid, iam.current_principal_id(), $2, $3, $4::uuid, $5::jsonb)
     RETURNING id,
               action,
               resource_type AS "resourceType",
               resource_id AS "resourceId",
               metadata,
               created_at AS "createdAt"`,
    [
      input.workspaceId,
      input.action,
      input.resourceType,
      input.resourceId ?? null,
      JSON.stringify(input.metadata ?? {}),
    ],
  );
  return requireRow(rows[0], 'audit insert returned no row');
}

export async function listAudit(
  client: PoolClient,
  options: { workspaceId: string; limit?: number },
): Promise<AuditRecord[]> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const { rows } = await client.query<AuditRecord>(
    `SELECT id,
            action,
            resource_type AS "resourceType",
            resource_id AS "resourceId",
            metadata,
            created_at AS "createdAt"
       FROM core.audit_log
      WHERE workspace_id = $1::uuid
      ORDER BY created_at DESC, id DESC
      LIMIT $2`,
    [options.workspaceId, limit],
  );
  return rows;
}
