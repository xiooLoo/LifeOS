import type { PoolClient } from 'pg';

/**
 * WB-R2B unified content kernel data access.
 *
 * Every function expects an open transaction whose transaction-local identity
 * and workspace context have already been set (see withIdentityTransaction).
 * Row-level security enforces workspace isolation and OWNER-only writes.
 * Backfill is idempotent: it never overwrites or deletes existing kernel rows
 * and never mutates legacy core.entry / core.document rows.
 */

export type BackfillCounts = {
  entitiesFromEntries: number;
  eventsFromEntries: number;
  sourcesFromEntries: number;
  revisionsFromEntries: number;
  entitySourcesFromEntries: number;
  entitiesFromDocuments: number;
  sourcesFromDocumentVersions: number;
  revisionsFromDocumentVersions: number;
  entitySourcesFromDocuments: number;
};

export type BackfillResult = {
  workspaceId: string;
  counts: BackfillCounts;
  exceptions: {
    entriesWithInvalidTime: number;
    documentsMissingCurrentVersion: number;
    documentVersionsWithInvalidHash: number;
  };
};

const ENTRY_BACKFILL_SQL = `
WITH inserted_entity AS (
  INSERT INTO core.entity (
    id, workspace_id, entity_type, title, summary, sensitivity, status, version,
    created_by, created_at, updated_at, deleted_at, metadata
  )
  SELECT
    e.id, e.workspace_id, 'EVENT',
    e.title,
    CASE WHEN char_length(e.body) > 200 THEN left(e.body, 200) ELSE e.body END,
    e.sensitivity,
    (CASE WHEN e.deleted_at IS NOT NULL THEN 'DELETED'
          WHEN e.status = 'ARCHIVED' THEN 'ARCHIVED'
          ELSE 'ACTIVE' END)::core.entity_status,
    e.version, iam.current_principal_id(), e.created_at, e.updated_at, e.deleted_at,
    jsonb_build_object('legacy', jsonb_build_object(
      'table', 'core.entry',
      'status', e.status,
      'archivedAt', e.archived_at,
      'idempotencyKey', e.idempotency_key
    ))
  FROM core.entry e
  ON CONFLICT (id) DO NOTHING
  RETURNING id
),
inserted_event AS (
  INSERT INTO core.event (
    id, workspace_id, entity_id, category, time_precision, start_date,
    end_date_exclusive, occurred_at, timezone, raw_time_text, description,
    verification, created_at, updated_at
  )
  SELECT
    e.id, e.workspace_id, e.id, 'life', e.time_precision, e.start_date,
    e.end_date_exclusive, e.occurred_at, e.timezone, e.raw_text, e.body,
    'UNCONFIRMED', e.created_at, e.updated_at
  FROM core.entry e
  ON CONFLICT (id) DO NOTHING
  RETURNING id
),
inserted_source AS (
  INSERT INTO core.source (
    workspace_id, source_type, source_ref, captured_at, trust_status, created_at
  )
  SELECT DISTINCT
    e.workspace_id, 'MANUAL'::core.source_type, 'legacy:entry:' || e.id::text,
    e.created_at, 'UNVERIFIED', e.created_at
  FROM core.entry e
  ON CONFLICT (workspace_id, source_ref) DO NOTHING
  RETURNING source_ref
),
inserted_revision AS (
  INSERT INTO core.revision (
    workspace_id, entity_id, version_no, snapshot_json,
    actor_principal_id, change_reason, created_at
  )
  SELECT
    e.workspace_id, e.id, e.version,
    jsonb_build_object(
      'title', e.title,
      'body', e.body,
      'timePrecision', e.time_precision::text,
      'startDate', e.start_date,
      'endDateExclusive', e.end_date_exclusive,
      'occurredAt', e.occurred_at,
      'timezone', e.timezone,
      'rawText', e.raw_text,
      'status', e.status,
      'sensitivity', e.sensitivity
    ),
    iam.current_principal_id(), 'legacy_backfill', e.updated_at
  FROM core.entry e
  ON CONFLICT (workspace_id, entity_id, version_no) DO NOTHING
  RETURNING id
)
SELECT
  (SELECT count(*)::int FROM inserted_entity) AS entities,
  (SELECT count(*)::int FROM inserted_event) AS events,
  (SELECT count(*)::int FROM inserted_source) AS sources,
  (SELECT count(*)::int FROM inserted_revision) AS revisions
`;

const ENTRY_LINK_SQL = `
INSERT INTO core.entity_source (
  workspace_id, entity_id, revision_id, source_id, locator
)
SELECT
  r.workspace_id, r.entity_id, r.id, s.id, 'legacy:entry'
FROM core.revision r
JOIN core.source s ON s.workspace_id = r.workspace_id
  AND s.source_ref = 'legacy:entry:' || r.entity_id::text
WHERE r.change_reason = 'legacy_backfill'
  AND EXISTS (
    SELECT 1 FROM core.entry e
     WHERE e.id = r.entity_id AND e.workspace_id = r.workspace_id
  )
  AND NOT EXISTS (
    SELECT 1 FROM core.entity_source es
     WHERE es.workspace_id = r.workspace_id
       AND es.entity_id = r.entity_id
       AND es.revision_id = r.id
       AND es.source_id = s.id
  )
ON CONFLICT DO NOTHING
`;

const DOCUMENT_BACKFILL_SQL = `
WITH inserted_entity AS (
  INSERT INTO core.entity (
    id, workspace_id, entity_type, title, summary, sensitivity, status, version,
    created_by, created_at, updated_at, deleted_at, metadata
  )
  SELECT
    d.id, d.workspace_id, 'DOCUMENT', d.title, NULL, d.sensitivity,
    (CASE WHEN d.deleted_at IS NOT NULL THEN 'DELETED' ELSE 'ACTIVE' END)::core.entity_status,
    d.current_version, iam.current_principal_id(), d.created_at, d.updated_at, d.deleted_at,
    jsonb_build_object('legacy', jsonb_build_object('table', 'core.document'))
  FROM core.document d
  ON CONFLICT (id) DO NOTHING
  RETURNING id
),
inserted_source AS (
  INSERT INTO core.source (
    workspace_id, source_type, source_ref, captured_at, content_hash,
    trust_status, document_id, created_at
  )
  SELECT DISTINCT
    dv.workspace_id, 'FILE'::core.source_type,
    'legacy:document:' || dv.document_id::text || ':v' || dv.version::text,
    dv.created_at, dv.sha256, 'UNVERIFIED', dv.document_id, dv.created_at
  FROM core.document_version dv
  ON CONFLICT (workspace_id, source_ref) DO NOTHING
  RETURNING source_ref
),
inserted_revision AS (
  INSERT INTO core.revision (
    workspace_id, entity_id, version_no, snapshot_json,
    actor_principal_id, change_reason, created_at
  )
  SELECT
    dv.workspace_id, dv.document_id, dv.version,
    jsonb_build_object(
      'filename', dv.filename,
      'mimeType', dv.mime_type,
      'byteSize', dv.byte_size,
      'sha256', dv.sha256,
      'storageKey', dv.storage_key
    ),
    iam.current_principal_id(), 'legacy_backfill', dv.created_at
  FROM core.document_version dv
  ON CONFLICT (workspace_id, entity_id, version_no) DO NOTHING
  RETURNING id
)
SELECT
  (SELECT count(*)::int FROM inserted_entity) AS entities,
  (SELECT count(*)::int FROM inserted_source) AS sources,
  (SELECT count(*)::int FROM inserted_revision) AS revisions
`;

const DOCUMENT_LINK_SQL = `
INSERT INTO core.entity_source (
  workspace_id, entity_id, revision_id, source_id, locator
)
SELECT
  r.workspace_id, r.entity_id, r.id, s.id, 'legacy:document_version'
FROM core.revision r
JOIN core.source s ON s.workspace_id = r.workspace_id
  AND s.source_ref = 'legacy:document:' || r.entity_id::text || ':v' || r.version_no::text
WHERE r.change_reason = 'legacy_backfill'
  AND EXISTS (
    SELECT 1 FROM core.document d
     WHERE d.id = r.entity_id AND d.workspace_id = r.workspace_id
  )
  AND NOT EXISTS (
    SELECT 1 FROM core.entity_source es
     WHERE es.workspace_id = r.workspace_id
       AND es.entity_id = r.entity_id
       AND es.revision_id = r.id
       AND es.source_id = s.id
  )
ON CONFLICT DO NOTHING
`;

const EXCEPTIONS_SQL = `
SELECT
  (SELECT count(*)::int FROM core.entry e WHERE NOT (
    (e.time_precision = 'UNKNOWN' AND e.start_date IS NULL AND e.end_date_exclusive IS NULL
      AND e.occurred_at IS NULL AND e.timezone IS NULL)
    OR (e.time_precision IN ('YEAR','MONTH','DAY') AND e.start_date IS NOT NULL
      AND e.end_date_exclusive IS NOT NULL AND e.start_date < e.end_date_exclusive
      AND e.occurred_at IS NULL AND e.timezone IS NULL)
    OR (e.time_precision = 'INSTANT' AND e.start_date IS NULL AND e.end_date_exclusive IS NULL
      AND e.occurred_at IS NOT NULL AND e.timezone IS NOT NULL AND btrim(e.timezone) <> '')
    OR (e.time_precision = 'INTERVAL' AND e.occurred_at IS NULL AND e.timezone IS NULL
      AND e.raw_text IS NOT NULL AND btrim(e.raw_text) <> ''
      AND (e.start_date IS NULL OR e.end_date_exclusive IS NULL
           OR e.start_date < e.end_date_exclusive))
  )) AS entries_with_invalid_time,
  (SELECT count(*)::int FROM core.document d WHERE NOT EXISTS (
    SELECT 1 FROM core.document_version v
     WHERE v.document_id = d.id AND v.version = d.current_version
  )) AS documents_missing_current_version,
  (SELECT count(*)::int FROM core.document_version
    WHERE sha256 !~ '^[0-9a-f]{64}$') AS document_versions_with_invalid_hash
`;

/**
 * Idempotent backfill of legacy core entries/documents into the unified kernel.
 * Caller must open an identity transaction (workspace + principal context).
 */
export async function backfillLegacyContent(
  client: PoolClient,
  workspaceId: string,
): Promise<BackfillResult> {
  const entryResult = await client.query<{
    count: number;
    entities: number;
    events: number;
    sources: number;
    revisions: number;
  }>(ENTRY_BACKFILL_SQL);
  const entryLinks = await client.query(ENTRY_LINK_SQL);
  const docResult = await client.query<{
    count: number;
    entities: number;
    sources: number;
    revisions: number;
  }>(DOCUMENT_BACKFILL_SQL);
  const docLinks = await client.query(DOCUMENT_LINK_SQL);
  const exceptionResult = await client.query<{
    count: number;
    entries_with_invalid_time: number;
    documents_missing_current_version: number;
    document_versions_with_invalid_hash: number;
  }>(EXCEPTIONS_SQL);

  const e = entryResult.rows[0];
  const d = docResult.rows[0];
  const x = exceptionResult.rows[0];
  if (e === undefined || d === undefined || x === undefined) {
    throw new Error('Backfill aggregate queries returned no rows');
  }
  return {
    workspaceId,
    counts: {
      entitiesFromEntries: e.entities,
      eventsFromEntries: e.events,
      sourcesFromEntries: e.sources,
      revisionsFromEntries: e.revisions,
      entitySourcesFromEntries: entryLinks.rowCount ?? 0,
      entitiesFromDocuments: d.entities,
      sourcesFromDocumentVersions: d.sources,
      revisionsFromDocumentVersions: d.revisions,
      entitySourcesFromDocuments: docLinks.rowCount ?? 0,
    },
    exceptions: {
      entriesWithInvalidTime: x.entries_with_invalid_time,
      documentsMissingCurrentVersion: x.documents_missing_current_version,
      documentVersionsWithInvalidHash: x.document_versions_with_invalid_hash,
    },
  };
}

export type EntityRecord = {
  id: string;
  workspaceId: string;
  entityType: string;
  title: string;
  summary: string | null;
  sensitivity: number;
  status: string;
  version: number;
};

export async function listEntities(
  client: PoolClient,
  limit = 100,
): Promise<EntityRecord[]> {
  const result = await client.query<{
    id: string;
    workspace_id: string;
    entity_type: string;
    title: string;
    summary: string | null;
    sensitivity: number;
    status: string;
    version: number;
  }>(
    `select id, workspace_id, entity_type, title, summary, sensitivity, status, version
       from core.entity
      where deleted_at is null
      order by updated_at desc, id desc
      limit $1`,
    [limit],
  );
  return result.rows.map((r) => ({
    id: r.id,
    workspaceId: r.workspace_id,
    entityType: r.entity_type,
    title: r.title,
    summary: r.summary,
    sensitivity: r.sensitivity,
    status: r.status,
    version: r.version,
  }));
}
