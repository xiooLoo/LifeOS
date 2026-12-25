import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';

/**
 * WB-R2B-W2 extension data access (person, place, relation, tag, memory,
 * vault, search). Every function expects an open transaction whose
 * transaction-local identity and workspace context have already been set.
 * RLS enforces workspace isolation and OWNER-only writes.
 */

export type PersonInput = {
  entityId?: string;
  workspaceId: string;
  displayName: string;
  birthday?: string | null;
  birthdayPrecision?: 'UNKNOWN' | 'YEAR' | 'MONTH' | 'DAY';
  bio?: string;
  consentStatus?: 'UNKNOWN' | 'PENDING' | 'GRANTED' | 'REVOKED' | 'WITHDRAWN';
  isSelf?: boolean;
  sensitivity?: number;
};

export type PlaceInput = {
  entityId?: string;
  workspaceId: string;
  name: string;
  latitude?: number | null;
  longitude?: number | null;
  locationPrecision?: 'UNKNOWN' | 'COARSE' | 'CITY' | 'STREET' | 'EXACT';
  sensitivity?: number;
};

export type RelationInput = {
  workspaceId: string;
  fromEntityId: string;
  toEntityId: string;
  relationType: string;
  validFrom?: string | null;
  validTo?: string | null;
  confidence?: number;
  verification?: 'UNCONFIRMED' | 'OWNER_CONFIRMED' | 'DISPUTED';
};

export type MemoryEntryInput = {
  entityId?: string;
  workspaceId: string;
  entryType: 'DIARY' | 'NOTE' | 'KNOWLEDGE' | 'REFLECTION' | 'IDEA';
  title: string;
  contentMarkdown: string;
  memoryLayer?: number;
  epistemicType?: 'FACT' | 'SELF_REPORT' | 'INFERENCE' | 'PREDICTION';
  verification?: 'UNCONFIRMED' | 'OWNER_CONFIRMED' | 'DISPUTED';
  observedAt?: Date | null;
  generatedBy?: string | null;
  sensitivity?: number;
};

export type CreateBlobInput = {
  workspaceId: string;
  sha256: string;
  storageKey: string;
  sizeBytes: number;
  mimeDetected: string;
};

export type CreateVaultDocumentInput = {
  entityId?: string;
  workspaceId: string;
  title: string;
  originalName: string;
  mimeType: string;
  blobId: string;
  sha256: string;
  sensitivity?: number;
};

async function insertEntity(
  client: PoolClient,
  input: {
    id: string;
    workspaceId: string;
    entityType: 'PERSON' | 'PLACE' | 'MEMORY' | 'DOCUMENT';
    title: string;
    summary?: string | null;
    sensitivity: number;
  },
): Promise<void> {
  await client.query(
    `insert into core.entity (
       id, workspace_id, entity_type, title, summary, sensitivity, created_by
     ) values ($1, $2, $3::core.entity_type, $4, $5, $6, iam.current_principal_id())`,
    [
      input.id,
      input.workspaceId,
      input.entityType,
      input.title,
      input.summary ?? null,
      input.sensitivity,
    ],
  );
}

export async function createPerson(client: PoolClient, input: PersonInput): Promise<string> {
  const entityId = input.entityId ?? randomUUID();
  await insertEntity(client, {
    id: entityId,
    workspaceId: input.workspaceId,
    entityType: 'PERSON',
    title: input.displayName,
    sensitivity: input.sensitivity ?? 2,
  });
  await client.query(
    `insert into core.person (
       entity_id, workspace_id, display_name, birthday, birthday_precision,
       bio, consent_status, is_self
     ) values ($1, $2, $3, $4, $5::core.time_precision, $6, $7, $8)`,
    [
      entityId,
      input.workspaceId,
      input.displayName,
      input.birthday ?? null,
      input.birthdayPrecision ?? 'UNKNOWN',
      input.bio ?? '',
      input.consentStatus ?? 'UNKNOWN',
      input.isSelf ?? false,
    ],
  );
  return entityId;
}

export async function createPlace(client: PoolClient, input: PlaceInput): Promise<string> {
  const entityId = input.entityId ?? randomUUID();
  await insertEntity(client, {
    id: entityId,
    workspaceId: input.workspaceId,
    entityType: 'PLACE',
    title: input.name,
    sensitivity: input.sensitivity ?? 2,
  });
  await client.query(
    `insert into core.place (
       entity_id, workspace_id, name, latitude, longitude, location_precision
     ) values ($1, $2, $3, $4, $5, $6)`,
    [
      entityId,
      input.workspaceId,
      input.name,
      input.latitude ?? null,
      input.longitude ?? null,
      input.locationPrecision ?? 'UNKNOWN',
    ],
  );
  return entityId;
}

export async function createRelation(client: PoolClient, input: RelationInput): Promise<string> {
  const result = await client.query<{ id: string }>(
    `insert into core.relation (
       workspace_id, from_entity_id, to_entity_id, relation_type,
       valid_from, valid_to, confidence, verification, created_by
     ) values ($1, $2, $3, $4, $5, $6, $7, $8::core.verification_type, iam.current_principal_id())
     returning id::text`,
    [
      input.workspaceId,
      input.fromEntityId,
      input.toEntityId,
      input.relationType,
      input.validFrom ?? null,
      input.validTo ?? null,
      input.confidence ?? 1,
      input.verification ?? 'UNCONFIRMED',
    ],
  );
  const id = result.rows[0]?.id;
  if (id === undefined) {
    throw new Error('Relation insert returned no id');
  }
  return id;
}

export async function createTag(
  client: PoolClient,
  workspaceId: string,
  name: string,
): Promise<string> {
  const result = await client.query<{ id: string }>(
    'insert into core.tag (workspace_id, name) values ($1, $2) returning id::text',
    [workspaceId, name],
  );
  const id = result.rows[0]?.id;
  if (id === undefined) {
    throw new Error('Tag insert returned no id');
  }
  return id;
}

export async function attachTag(
  client: PoolClient,
  workspaceId: string,
  entityId: string,
  tagId: string,
): Promise<void> {
  await client.query(
    `insert into core.entity_tag (workspace_id, entity_id, tag_id)
     values ($1, $2, $3) on conflict do nothing`,
    [workspaceId, entityId, tagId],
  );
}

export async function createMemoryEntry(
  client: PoolClient,
  input: MemoryEntryInput,
): Promise<string> {
  const entityId = input.entityId ?? randomUUID();
  const summary =
    input.contentMarkdown.length > 200
      ? input.contentMarkdown.slice(0, 200)
      : input.contentMarkdown;
  await insertEntity(client, {
    id: entityId,
    workspaceId: input.workspaceId,
    entityType: 'MEMORY',
    title: input.title,
    summary,
    sensitivity: input.sensitivity ?? 2,
  });
  await client.query(
    `insert into memory.entry (
       entity_id, workspace_id, entry_type, content_markdown, memory_layer,
       epistemic_type, verification, observed_at, generated_by
     ) values ($1, $2, $3, $4, $5, $6, $7::core.verification_type, $8, $9)`,
    [
      entityId,
      input.workspaceId,
      input.entryType,
      input.contentMarkdown,
      input.memoryLayer ?? 1,
      input.epistemicType ?? 'SELF_REPORT',
      input.verification ?? 'UNCONFIRMED',
      input.observedAt ?? null,
      input.generatedBy ?? null,
    ],
  );
  await client.query(
    `insert into memory.entry_revision (
       workspace_id, entry_id, version_no, content_markdown, change_reason, actor_principal_id
     ) values ($1, $2, 1, $3, 'initial', iam.current_principal_id())`,
    [input.workspaceId, entityId, input.contentMarkdown],
  );
  await upsertSearchDocument(client, {
    workspaceId: input.workspaceId,
    entityId,
    normalizedText: `${input.title}\n${input.contentMarkdown}`,
    sensitivity: input.sensitivity ?? 2,
  });
  return entityId;
}

export async function updateMemoryEntry(
  client: PoolClient,
  input: {
    workspaceId: string;
    entityId: string;
    expectedVersion: number;
    contentMarkdown: string;
    changeReason?: string;
  },
): Promise<number> {
  const current = await client.query<{ version: number }>(
    'select version from core.entity where workspace_id = $1 and id = $2 for update',
    [input.workspaceId, input.entityId],
  );
  const version = current.rows[0]?.version;
  if (version === undefined) {
    throw new Error('Memory entity not found');
  }
  if (version !== input.expectedVersion) {
    throw new Error('VERSION_CONFLICT');
  }
  const nextVersion = version + 1;
  await client.query(
    `update memory.entry set content_markdown = $3, updated_at = now()
      where workspace_id = $1 and entity_id = $2`,
    [input.workspaceId, input.entityId, input.contentMarkdown],
  );
  await client.query(
    `update core.entity set version = $3, summary = $4
      where workspace_id = $1 and id = $2`,
    [input.workspaceId, input.entityId, nextVersion, input.contentMarkdown.slice(0, 200)],
  );
  await client.query(
    `insert into memory.entry_revision (
       workspace_id, entry_id, version_no, content_markdown, change_reason, actor_principal_id
     ) values ($1, $2, $3, $4, $5, iam.current_principal_id())`,
    [
      input.workspaceId,
      input.entityId,
      nextVersion,
      input.contentMarkdown,
      input.changeReason ?? 'entry_update',
    ],
  );
  const title = await client.query<{ title: string }>(
    'select title from core.entity where workspace_id = $1 and id = $2',
    [input.workspaceId, input.entityId],
  );
  const sensitivity = await client.query<{ sensitivity: number }>(
    'select sensitivity from core.entity where workspace_id = $1 and id = $2',
    [input.workspaceId, input.entityId],
  );
  await upsertSearchDocument(client, {
    workspaceId: input.workspaceId,
    entityId: input.entityId,
    normalizedText: `${title.rows[0]?.title ?? ''}\n${input.contentMarkdown}`,
    sensitivity: sensitivity.rows[0]?.sensitivity ?? 2,
  });
  return nextVersion;
}

export async function createVaultBlob(client: PoolClient, input: CreateBlobInput): Promise<string> {
  const result = await client.query<{ id: string }>(
    `insert into vault.blob (
       workspace_id, sha256, storage_key, size_bytes, mime_detected, state
     ) values ($1, $2, $3, $4, $5, 'VERIFIED')
     returning id::text`,
    [input.workspaceId, input.sha256, input.storageKey, input.sizeBytes, input.mimeDetected],
  );
  const id = result.rows[0]?.id;
  if (id === undefined) {
    throw new Error('Blob insert returned no id');
  }
  return id;
}

export async function createVaultDocument(
  client: PoolClient,
  input: CreateVaultDocumentInput,
): Promise<string> {
  const entityId = input.entityId ?? randomUUID();
  await insertEntity(client, {
    id: entityId,
    workspaceId: input.workspaceId,
    entityType: 'DOCUMENT',
    title: input.title,
    sensitivity: input.sensitivity ?? 2,
  });
  await client.query(
    `insert into vault.document (
       entity_id, workspace_id, original_name, mime_type, current_version, current_blob_id
     ) values ($1, $2, $3, $4, 1, $5)`,
    [entityId, input.workspaceId, input.originalName, input.mimeType, input.blobId],
  );
  await client.query(
    `insert into vault.document_version (
       workspace_id, document_id, blob_id, version_no, created_by
     ) values ($1, $2, $3, 1, iam.current_principal_id())`,
    [input.workspaceId, entityId, input.blobId],
  );
  await client.query(
    `insert into core.source (
       workspace_id, source_type, source_ref, content_hash, trust_status, document_id
     ) values ($1, 'FILE', $2, $3, 'UNVERIFIED', $4)`,
    [input.workspaceId, `vault:document:${entityId}:v1`, input.sha256, entityId],
  );
  await upsertSearchDocument(client, {
    workspaceId: input.workspaceId,
    entityId,
    normalizedText: `${input.title}\n${input.originalName}`,
    sensitivity: input.sensitivity ?? 2,
  });
  return entityId;
}

export async function addDocumentVersion(
  client: PoolClient,
  input: { workspaceId: string; documentId: string; blobId: string },
): Promise<number> {
  const result = await client.query<{ current_version: number }>(
    'select current_version from vault.document where workspace_id = $1 and entity_id = $2 for update',
    [input.workspaceId, input.documentId],
  );
  const current = result.rows[0]?.current_version;
  if (current === undefined) {
    throw new Error('Vault document not found');
  }
  const nextVersion = current + 1;
  await client.query(
    `insert into vault.document_version (
       workspace_id, document_id, blob_id, version_no, created_by
     ) values ($1, $2, $3, $4, iam.current_principal_id())`,
    [input.workspaceId, input.documentId, input.blobId, nextVersion],
  );
  await client.query(
    `update vault.document
        set current_version = $3, current_blob_id = $4, updated_at = now()
      where workspace_id = $1 and entity_id = $2`,
    [input.workspaceId, input.documentId, nextVersion, input.blobId],
  );
  await client.query('update core.entity set version = $3 where workspace_id = $1 and id = $2', [
    input.workspaceId,
    input.documentId,
    nextVersion,
  ]);
  return nextVersion;
}

export async function createInboxItem(
  client: PoolClient,
  input: {
    workspaceId: string;
    inputType: 'TEXT' | 'FILE' | 'LINK';
    sourceId?: string;
    blobId?: string | null;
    textContent?: string;
    idempotencyKey?: string;
  },
): Promise<{ id: string; created: boolean }> {
  const result = await client.query<{ id: string }>(
    `insert into vault.inbox_item (
       workspace_id, input_type, source_id, blob_id, text_content, idempotency_key, created_by
     ) values ($1, $2, $3, $4, $5, $6, iam.current_principal_id())
     on conflict (workspace_id, idempotency_key) where idempotency_key is not null do nothing
     returning id::text`,
    [
      input.workspaceId,
      input.inputType,
      input.sourceId ?? null,
      input.blobId ?? null,
      input.textContent ?? null,
      input.idempotencyKey ?? null,
    ],
  );
  const insertedId = result.rows[0]?.id;
  if (insertedId !== undefined) {
    return { id: insertedId, created: true };
  }
  if (input.idempotencyKey !== undefined && input.idempotencyKey !== null) {
    const existing = await client.query<{ id: string }>(
      `select id::text from vault.inbox_item
        where workspace_id = $1 and idempotency_key = $2`,
      [input.workspaceId, input.idempotencyKey],
    );
    return { id: existing.rows[0]?.id ?? '', created: false };
  }
  return { id: '', created: false };
}

export async function upsertSearchDocument(
  client: PoolClient,
  input: {
    workspaceId: string;
    entityId: string;
    normalizedText: string;
    sensitivity: number;
  },
): Promise<void> {
  await client.query(
    `insert into search.search_document (
       entity_id, workspace_id, normalized_text, sensitivity, updated_at
     ) values ($1, $2, $3, $4, now())
     on conflict (entity_id) do update
       set normalized_text = excluded.normalized_text,
           sensitivity = excluded.sensitivity,
           updated_at = now()`,
    [input.entityId, input.workspaceId, input.normalizedText, input.sensitivity],
  );
}

export async function searchIndexedDocuments(
  client: PoolClient,
  query: string,
  maxSensitivity = 3,
  limit = 100,
): Promise<{ entityId: string; sensitivity: number; updatedAt: Date }[]> {
  const result = await client.query<{
    entity_id: string;
    sensitivity: number;
    updated_at: Date;
  }>(
    `select entity_id::text, sensitivity, updated_at
       from search.search_document
      where normalized_text ilike '%' || $1 || '%'
        and sensitivity <= $2
      order by updated_at desc, entity_id desc
      limit $3`,
    [query, maxSensitivity, limit],
  );
  return result.rows.map((r) => ({
    entityId: r.entity_id,
    sensitivity: r.sensitivity,
    updatedAt: r.updated_at,
  }));
}

// ---------------------------------------------------------------------------
// WB-R2B-W3 read models (RLS scopes every query to the current workspace).
// ---------------------------------------------------------------------------

export type PersonRecord = {
  entityId: string;
  displayName: string;
  birthday: string | null;
  birthdayPrecision: string;
  bio: string;
  consentStatus: string;
  isSelf: boolean;
  sensitivity: number;
  createdAt: Date;
  updatedAt: Date;
};

export async function listPersons(client: PoolClient, limit = 100): Promise<PersonRecord[]> {
  const result = await client.query<{
    entity_id: string;
    display_name: string;
    birthday: string | null;
    birthday_precision: string;
    bio: string;
    consent_status: string;
    is_self: boolean;
    sensitivity: number;
    created_at: Date;
    updated_at: Date;
  }>(
    `select p.entity_id::text, p.display_name,
            to_char(p.birthday, 'YYYY-MM-DD') as birthday,
            p.birthday_precision::text, p.bio, p.consent_status, p.is_self,
            e.sensitivity::int, p.created_at, p.updated_at
       from core.person p
       join core.entity e on e.id = p.entity_id and e.workspace_id = p.workspace_id
      where e.deleted_at is null
      order by p.created_at desc, p.entity_id desc
      limit $1`,
    [limit],
  );
  return result.rows.map((r) => ({
    entityId: r.entity_id,
    displayName: r.display_name,
    birthday: r.birthday,
    birthdayPrecision: r.birthday_precision,
    bio: r.bio,
    consentStatus: r.consent_status,
    isSelf: r.is_self,
    sensitivity: r.sensitivity,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export type PlaceRecord = {
  entityId: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
  locationPrecision: string;
  sensitivity: number;
  createdAt: Date;
  updatedAt: Date;
};

export async function listPlaces(client: PoolClient, limit = 100): Promise<PlaceRecord[]> {
  const result = await client.query<{
    entity_id: string;
    name: string;
    latitude: number | null;
    longitude: number | null;
    location_precision: string;
    sensitivity: number;
    created_at: Date;
    updated_at: Date;
  }>(
    `select p.entity_id::text, p.name, p.latitude, p.longitude,
            p.location_precision, e.sensitivity::int, p.created_at, p.updated_at
       from core.place p
       join core.entity e on e.id = p.entity_id and e.workspace_id = p.workspace_id
      where e.deleted_at is null
      order by p.created_at desc, p.entity_id desc
      limit $1`,
    [limit],
  );
  return result.rows.map((r) => ({
    entityId: r.entity_id,
    name: r.name,
    latitude: r.latitude,
    longitude: r.longitude,
    locationPrecision: r.location_precision,
    sensitivity: r.sensitivity,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export type RelationRecord = {
  id: string;
  fromEntityId: string;
  toEntityId: string;
  relationType: string;
  validFrom: string | null;
  validTo: string | null;
  confidence: number;
  verification: string;
  createdAt: Date;
  updatedAt: Date;
};

export async function listRelations(client: PoolClient, limit = 100): Promise<RelationRecord[]> {
  const result = await client.query<{
    id: string;
    from_entity_id: string;
    to_entity_id: string;
    relation_type: string;
    valid_from: string | null;
    valid_to: string | null;
    confidence: number;
    verification: string;
    created_at: Date;
    updated_at: Date;
  }>(
    `select r.id::text, r.from_entity_id::text, r.to_entity_id::text, r.relation_type,
            to_char(r.valid_from, 'YYYY-MM-DD') as valid_from,
            to_char(r.valid_to, 'YYYY-MM-DD') as valid_to,
            r.confidence::float8, r.verification::text, r.created_at, r.updated_at
       from core.relation r
      order by r.created_at desc, r.id desc
      limit $1`,
    [limit],
  );
  return result.rows.map((r) => ({
    id: r.id,
    fromEntityId: r.from_entity_id,
    toEntityId: r.to_entity_id,
    relationType: r.relation_type,
    validFrom: r.valid_from,
    validTo: r.valid_to,
    confidence: r.confidence,
    verification: r.verification,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export type TagRecord = {
  id: string;
  name: string;
  entityCount: number;
  createdAt: Date;
};

export async function listTags(client: PoolClient, limit = 100): Promise<TagRecord[]> {
  const result = await client.query<{
    id: string;
    name: string;
    entity_count: number;
    created_at: Date;
  }>(
    `select t.id::text, t.name, count(et.entity_id)::int as entity_count, t.created_at
       from core.tag t
       left join core.entity_tag et on et.tag_id = t.id and et.workspace_id = t.workspace_id
      group by t.id, t.name, t.created_at
      order by t.created_at desc, t.id desc
      limit $1`,
    [limit],
  );
  return result.rows.map((r) => ({
    id: r.id,
    name: r.name,
    entityCount: r.entity_count,
    createdAt: r.created_at,
  }));
}

export type MemoryRecord = {
  entityId: string;
  title: string;
  entryType: string;
  contentMarkdown: string;
  memoryLayer: number;
  epistemicType: string;
  verification: string;
  observedAt: Date | null;
  generatedBy: string | null;
  sensitivity: number;
  version: number;
  createdAt: Date;
  updatedAt: Date;
};

export async function listMemories(client: PoolClient, limit = 100): Promise<MemoryRecord[]> {
  const result = await client.query<{
    entity_id: string;
    title: string;
    entry_type: string;
    content_markdown: string;
    memory_layer: number;
    epistemic_type: string;
    verification: string;
    observed_at: Date | null;
    generated_by: string | null;
    sensitivity: number;
    version: number;
    created_at: Date;
    updated_at: Date;
  }>(
    `select m.entity_id::text, e.title, m.entry_type, m.content_markdown,
            m.memory_layer::int, m.epistemic_type, m.verification::text, m.observed_at,
            m.generated_by, e.sensitivity::int, e.version, m.created_at, e.updated_at
       from memory.entry m
       join core.entity e on e.id = m.entity_id and e.workspace_id = m.workspace_id
      where e.deleted_at is null
      order by e.updated_at desc, e.id desc
      limit $1`,
    [limit],
  );
  return result.rows.map((r) => ({
    entityId: r.entity_id,
    title: r.title,
    entryType: r.entry_type,
    contentMarkdown: r.content_markdown,
    memoryLayer: r.memory_layer,
    epistemicType: r.epistemic_type,
    verification: r.verification,
    observedAt: r.observed_at,
    generatedBy: r.generated_by,
    sensitivity: r.sensitivity,
    version: r.version,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export type VaultDocumentRecord = {
  entityId: string;
  title: string;
  originalName: string;
  mimeType: string;
  currentVersion: number;
  blobSha256: string | null;
  byteSize: number;
  blobState: string | null;
  sensitivity: number;
  updatedAt: Date;
};

export async function listVaultDocuments(
  client: PoolClient,
  limit = 100,
): Promise<VaultDocumentRecord[]> {
  const result = await client.query<{
    entity_id: string;
    title: string;
    original_name: string;
    mime_type: string;
    current_version: number;
    blob_sha256: string | null;
    byte_size: number;
    blob_state: string | null;
    sensitivity: number;
    updated_at: Date;
  }>(
    `select d.entity_id::text, e.title, d.original_name, d.mime_type, d.current_version,
            b.sha256 as blob_sha256, coalesce(b.size_bytes, 0)::float8 as byte_size,
            b.state as blob_state, e.sensitivity::int, e.updated_at
       from vault.document d
       join core.entity e on e.id = d.entity_id and e.workspace_id = d.workspace_id
       left join vault.blob b on b.id = d.current_blob_id and b.workspace_id = d.workspace_id
      where d.deleted_at is null and e.deleted_at is null
      order by e.updated_at desc, e.id desc
      limit $1`,
    [limit],
  );
  return result.rows.map((r) => ({
    entityId: r.entity_id,
    title: r.title,
    originalName: r.original_name,
    mimeType: r.mime_type,
    currentVersion: r.current_version,
    blobSha256: r.blob_sha256,
    byteSize: r.byte_size,
    blobState: r.blob_state,
    sensitivity: r.sensitivity,
    updatedAt: r.updated_at,
  }));
}

export type InboxItemRecord = {
  id: string;
  inputType: string;
  sourceId: string | null;
  blobId: string | null;
  textContent: string | null;
  status: string;
  idempotencyKey: string | null;
  receivedAt: Date;
  reviewedAt: Date | null;
};

export async function listInboxItems(
  client: PoolClient,
  limit = 100,
  workspaceId?: string,
): Promise<InboxItemRecord[]> {
  const result = await client.query<{
    id: string;
    input_type: string;
    source_id: string | null;
    blob_id: string | null;
    text_content: string | null;
    status: string;
    idempotency_key: string | null;
    received_at: Date;
    reviewed_at: Date | null;
  }>(
    `select id::text, input_type, source_id, blob_id::text, text_content, status,
            idempotency_key, received_at, reviewed_at
       from vault.inbox_item
      where ($2::uuid is null or workspace_id = $2::uuid)
      order by received_at desc, id desc
      limit $1`,
    [limit, workspaceId ?? null],
  );
  return result.rows.map((r) => ({
    id: r.id,
    inputType: r.input_type,
    sourceId: r.source_id,
    blobId: r.blob_id,
    textContent: r.text_content,
    status: r.status,
    idempotencyKey: r.idempotency_key,
    receivedAt: r.received_at,
    reviewedAt: r.reviewed_at,
  }));
}

export async function countPendingInboxItems(
  client: PoolClient,
  workspaceId: string,
): Promise<number> {
  const result = await client.query<{ count: string }>(
    `select count(*)::text as count
       from vault.inbox_item
      where workspace_id = $1::uuid
        and status in ('RECEIVED', 'PROCESSING', 'NEEDS_REVIEW')`,
    [workspaceId],
  );
  return Number(result.rows[0]?.count ?? '0');
}

export async function findLastExportAt(
  client: PoolClient,
  workspaceId: string,
): Promise<string | null> {
  const result = await client.query<{ created_at: Date }>(
    `select created_at
       from core.audit_log
      where workspace_id = $1::uuid
        and action = 'EXPORT_CREATE'
      order by created_at desc
      limit 1`,
    [workspaceId],
  );
  return result.rows[0]?.created_at.toISOString() ?? null;
}

export async function findInboxItemById(
  client: PoolClient,
  workspaceId: string,
  itemId: string,
): Promise<InboxItemRecord | null> {
  const result = await client.query<{
    id: string;
    input_type: string;
    source_id: string | null;
    blob_id: string | null;
    text_content: string | null;
    status: string;
    idempotency_key: string | null;
    received_at: Date;
    reviewed_at: Date | null;
  }>(
    `select id::text, input_type, source_id, blob_id::text, text_content, status,
            idempotency_key, received_at, reviewed_at
       from vault.inbox_item
      where workspace_id = $1::uuid and id = $2::uuid`,
    [workspaceId, itemId],
  );
  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }
  return {
    id: row.id,
    inputType: row.input_type,
    sourceId: row.source_id,
    blobId: row.blob_id,
    textContent: row.text_content,
    status: row.status,
    idempotencyKey: row.idempotency_key,
    receivedAt: row.received_at,
    reviewedAt: row.reviewed_at,
  };
}

export async function reviewInboxItem(
  client: PoolClient,
  workspaceId: string,
  itemId: string,
  nextStatus: 'ACCEPTED' | 'REJECTED',
): Promise<InboxItemRecord | null> {
  const result = await client.query<{
    id: string;
    input_type: string;
    source_id: string | null;
    blob_id: string | null;
    text_content: string | null;
    status: string;
    idempotency_key: string | null;
    received_at: Date;
    reviewed_at: Date | null;
  }>(
    `update vault.inbox_item
        set status = $3, reviewed_at = now()
      where workspace_id = $1::uuid
        and id = $2::uuid
        and status in ('RECEIVED', 'PROCESSING', 'NEEDS_REVIEW')
      returning id::text, input_type, source_id, blob_id::text, text_content, status,
                idempotency_key, received_at, reviewed_at`,
    [workspaceId, itemId, nextStatus],
  );
  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }
  return {
    id: row.id,
    inputType: row.input_type,
    sourceId: row.source_id,
    blobId: row.blob_id,
    textContent: row.text_content,
    status: row.status,
    idempotencyKey: row.idempotency_key,
    receivedAt: row.received_at,
    reviewedAt: row.reviewed_at,
  };
}
