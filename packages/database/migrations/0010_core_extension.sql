-- WB-R2B-W2: person, place, relation, tag, memory, vault and search tables.
-- Additive only; depends on 0001-0009. All business rows carry workspace_id
-- and use composite foreign keys to prevent cross-workspace references.
BEGIN;

CREATE SCHEMA IF NOT EXISTS memory;
CREATE SCHEMA IF NOT EXISTS vault;
CREATE SCHEMA IF NOT EXISTS search;

-- ---------------------------------------------------------------------------
-- core.person / core.place / core.relation / core.tag
-- ---------------------------------------------------------------------------

CREATE TABLE core.person (
  entity_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  display_name text NOT NULL,
  birthday date,
  birthday_precision core.time_precision NOT NULL DEFAULT 'UNKNOWN',
  bio text NOT NULL DEFAULT '',
  consent_status text NOT NULL DEFAULT 'UNKNOWN',
  is_self boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT person_entity_workspace_fk FOREIGN KEY (workspace_id, entity_id)
    REFERENCES core.entity (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT person_display_name_present CHECK (display_name = btrim(display_name) AND char_length(display_name) BETWEEN 1 AND 200),
  CONSTRAINT person_bio_length CHECK (char_length(bio) <= 5000),
  CONSTRAINT person_consent_status CHECK (consent_status IN ('UNKNOWN', 'PENDING', 'GRANTED', 'REVOKED', 'WITHDRAWN')),
  CONSTRAINT person_birthday_precision CHECK (
    (birthday IS NULL AND birthday_precision = 'UNKNOWN')
    OR (birthday IS NOT NULL AND birthday_precision IN ('YEAR', 'MONTH', 'DAY'))
  ),
  CONSTRAINT person_updated_at_order CHECK (updated_at >= created_at)
);
CREATE INDEX person_workspace_idx ON core.person (workspace_id, display_name);

CREATE TABLE core.place (
  entity_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  name text NOT NULL,
  latitude double precision,
  longitude double precision,
  location_precision text NOT NULL DEFAULT 'UNKNOWN',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT place_entity_workspace_fk FOREIGN KEY (workspace_id, entity_id)
    REFERENCES core.entity (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT place_name_present CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 200),
  CONSTRAINT place_location_precision CHECK (location_precision IN ('UNKNOWN', 'COARSE', 'CITY', 'STREET', 'EXACT')),
  CONSTRAINT place_coords_consistent CHECK (
    (latitude IS NULL AND longitude IS NULL)
    OR (location_precision IN ('COARSE', 'CITY', 'STREET', 'EXACT')
        AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180)
  ),
  CONSTRAINT place_updated_at_order CHECK (updated_at >= created_at)
);
CREATE INDEX place_workspace_idx ON core.place (workspace_id, name);

CREATE TABLE core.relation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  from_entity_id uuid NOT NULL,
  to_entity_id uuid NOT NULL,
  relation_type text NOT NULL,
  valid_from date,
  valid_to date,
  confidence numeric(3, 2) NOT NULL DEFAULT 1.00,
  verification core.verification_type NOT NULL DEFAULT 'UNCONFIRMED',
  created_by uuid NOT NULL REFERENCES iam.principal (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT relation_from_workspace_fk FOREIGN KEY (workspace_id, from_entity_id)
    REFERENCES core.entity (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT relation_to_workspace_fk FOREIGN KEY (workspace_id, to_entity_id)
    REFERENCES core.entity (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT relation_distinct_ends CHECK (from_entity_id <> to_entity_id),
  CONSTRAINT relation_type_present CHECK (relation_type = btrim(relation_type) AND char_length(relation_type) BETWEEN 1 AND 64),
  CONSTRAINT relation_valid_range CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_from < valid_to),
  CONSTRAINT relation_confidence_range CHECK (confidence >= 0 AND confidence <= 1),
  CONSTRAINT relation_updated_at_order CHECK (updated_at >= created_at)
);
CREATE INDEX relation_workspace_idx ON core.relation (workspace_id, relation_type);
CREATE INDEX relation_from_idx ON core.relation (workspace_id, from_entity_id);
CREATE INDEX relation_to_idx ON core.relation (workspace_id, to_entity_id);

CREATE TABLE core.tag (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES iam.workspace (id) ON DELETE RESTRICT,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tag_name_present CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 64),
  CONSTRAINT tag_workspace_name_unique UNIQUE (workspace_id, name),
  CONSTRAINT tag_workspace_id_unique UNIQUE (workspace_id, id)
);

CREATE TABLE core.entity_tag (
  workspace_id uuid NOT NULL,
  entity_id uuid NOT NULL,
  tag_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, entity_id, tag_id),
  CONSTRAINT entity_tag_entity_fk FOREIGN KEY (workspace_id, entity_id)
    REFERENCES core.entity (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT entity_tag_tag_fk FOREIGN KEY (workspace_id, tag_id)
    REFERENCES core.tag (workspace_id, id) ON DELETE RESTRICT
);

-- ---------------------------------------------------------------------------
-- memory.entry / memory.entry_revision
-- ---------------------------------------------------------------------------

CREATE TABLE memory.entry (
  entity_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  entry_type text NOT NULL,
  content_markdown text NOT NULL DEFAULT '',
  memory_layer smallint NOT NULL DEFAULT 1,
  epistemic_type text NOT NULL DEFAULT 'SELF_REPORT',
  verification core.verification_type NOT NULL DEFAULT 'UNCONFIRMED',
  observed_at timestamptz,
  generated_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT memory_entry_entity_workspace_fk FOREIGN KEY (workspace_id, entity_id)
    REFERENCES core.entity (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT memory_entry_type CHECK (entry_type IN ('DIARY', 'NOTE', 'KNOWLEDGE', 'REFLECTION', 'IDEA')),
  CONSTRAINT memory_layer_range CHECK (memory_layer BETWEEN 1 AND 5),
  CONSTRAINT memory_epistemic_type CHECK (epistemic_type IN ('FACT', 'SELF_REPORT', 'INFERENCE', 'PREDICTION')),
  CONSTRAINT memory_generated_by_length CHECK (generated_by IS NULL OR char_length(generated_by) <= 128),
  CONSTRAINT memory_updated_at_order CHECK (updated_at >= created_at),
  CONSTRAINT memory_entry_workspace_id_unique UNIQUE (workspace_id, entity_id)
);
CREATE INDEX memory_entry_workspace_idx ON memory.entry (workspace_id, entry_type, updated_at DESC);

CREATE TABLE memory.entry_revision (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  entry_id uuid NOT NULL,
  version_no integer NOT NULL CHECK (version_no >= 1),
  content_markdown text NOT NULL DEFAULT '',
  change_reason text,
  actor_principal_id uuid NOT NULL REFERENCES iam.principal (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT entry_revision_entry_workspace_fk FOREIGN KEY (workspace_id, entry_id)
    REFERENCES memory.entry (workspace_id, entity_id) ON DELETE RESTRICT,
  CONSTRAINT entry_revision_change_reason_length CHECK (change_reason IS NULL OR char_length(change_reason) <= 200),
  CONSTRAINT entry_revision_entry_version_unique UNIQUE (workspace_id, entry_id, version_no)
);

-- ---------------------------------------------------------------------------
-- vault.blob / vault.document / vault.document_version / vault.attachment / vault.inbox_item
-- ---------------------------------------------------------------------------

CREATE TABLE vault.blob (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES iam.workspace (id) ON DELETE RESTRICT,
  sha256 text NOT NULL,
  storage_key text NOT NULL,
  size_bytes bigint NOT NULL,
  mime_detected text NOT NULL,
  state text NOT NULL DEFAULT 'STAGING',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT blob_sha256_format CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT blob_storage_key_format CHECK (
    char_length(storage_key) BETWEEN 3 AND 512
    AND storage_key ~ '^[a-z0-9][a-z0-9_-]*(/[a-z0-9][a-z0-9_-]*)*$'
  ),
  CONSTRAINT blob_size_range CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  CONSTRAINT blob_state CHECK (state IN ('STAGING', 'VERIFIED', 'COMMITTED', 'QUARANTINED', 'DELETED')),
  CONSTRAINT blob_storage_key_unique UNIQUE (storage_key),
  CONSTRAINT blob_workspace_sha256_unique UNIQUE (workspace_id, sha256),
  CONSTRAINT blob_workspace_id_unique UNIQUE (workspace_id, id),
  CONSTRAINT blob_updated_at_order CHECK (updated_at >= created_at)
);

CREATE TABLE vault.document (
  entity_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  original_name text NOT NULL,
  mime_type text NOT NULL,
  current_version integer NOT NULL DEFAULT 1,
  current_blob_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT vault_document_entity_workspace_fk FOREIGN KEY (workspace_id, entity_id)
    REFERENCES core.entity (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT vault_document_current_blob_fk FOREIGN KEY (workspace_id, current_blob_id)
    REFERENCES vault.blob (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT vault_document_original_name CHECK (original_name = btrim(original_name) AND char_length(original_name) BETWEEN 1 AND 255),
  CONSTRAINT vault_document_mime_present CHECK (mime_type = btrim(mime_type) AND char_length(mime_type) BETWEEN 1 AND 127),
  CONSTRAINT vault_document_version_positive CHECK (current_version >= 1),
  CONSTRAINT vault_document_updated_at_order CHECK (updated_at >= created_at),
  CONSTRAINT vault_document_workspace_id_unique UNIQUE (workspace_id, entity_id)
);

CREATE TABLE vault.document_version (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  document_id uuid NOT NULL,
  blob_id uuid NOT NULL,
  version_no integer NOT NULL CHECK (version_no >= 1),
  created_by uuid NOT NULL REFERENCES iam.principal (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vault_doc_version_document_workspace_fk FOREIGN KEY (workspace_id, document_id)
    REFERENCES vault.document (workspace_id, entity_id) ON DELETE RESTRICT,
  CONSTRAINT vault_doc_version_blob_workspace_fk FOREIGN KEY (workspace_id, blob_id)
    REFERENCES vault.blob (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT vault_doc_version_unique UNIQUE (workspace_id, document_id, version_no)
);

CREATE TABLE vault.attachment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  entity_id uuid NOT NULL,
  document_id uuid NOT NULL,
  blob_id uuid NOT NULL,
  role text NOT NULL DEFAULT 'ATTACHMENT',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attachment_entity_workspace_fk FOREIGN KEY (workspace_id, entity_id)
    REFERENCES core.entity (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT attachment_document_workspace_fk FOREIGN KEY (workspace_id, document_id)
    REFERENCES vault.document (workspace_id, entity_id) ON DELETE RESTRICT,
  CONSTRAINT attachment_blob_workspace_fk FOREIGN KEY (workspace_id, blob_id)
    REFERENCES vault.blob (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT attachment_role_check CHECK (role IN ('ATTACHMENT', 'EVIDENCE', 'DERIVED'))
);

CREATE TABLE vault.inbox_item (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES iam.workspace (id) ON DELETE RESTRICT,
  input_type text NOT NULL,
  source_id text,
  blob_id uuid,
  text_content text,
  status text NOT NULL DEFAULT 'RECEIVED',
  idempotency_key text,
  received_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  created_by uuid NOT NULL REFERENCES iam.principal (id) ON DELETE RESTRICT,
  CONSTRAINT inbox_blob_workspace_fk FOREIGN KEY (workspace_id, blob_id)
    REFERENCES vault.blob (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT inbox_input_type CHECK (input_type IN ('TEXT', 'FILE', 'LINK')),
  CONSTRAINT inbox_status CHECK (status IN ('RECEIVED', 'PROCESSING', 'NEEDS_REVIEW', 'ACCEPTED', 'REJECTED', 'FAILED')),
  CONSTRAINT inbox_source_id_length CHECK (source_id IS NULL OR char_length(source_id) <= 200),
  CONSTRAINT inbox_idempotency_shape CHECK (
    idempotency_key IS NULL OR (idempotency_key = btrim(idempotency_key) AND char_length(idempotency_key) BETWEEN 1 AND 200)
  ),
  CONSTRAINT inbox_reviewed_at_order CHECK (reviewed_at IS NULL OR reviewed_at >= received_at)
);
CREATE UNIQUE INDEX inbox_idempotency_unique
  ON vault.inbox_item (workspace_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- ---------------------------------------------------------------------------
-- search.search_document (derived index; rebuildable)
-- ---------------------------------------------------------------------------

CREATE TABLE search.search_document (
  entity_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  normalized_text text NOT NULL DEFAULT '',
  sensitivity smallint NOT NULL DEFAULT 2,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT search_doc_entity_workspace_fk FOREIGN KEY (workspace_id, entity_id)
    REFERENCES core.entity (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT search_doc_sensitivity_range CHECK (sensitivity BETWEEN 1 AND 3)
);
CREATE INDEX search_doc_workspace_idx ON search.search_document (workspace_id, updated_at DESC);

COMMIT;
