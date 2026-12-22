-- P4-06-M1 — Core content schema (entries, documents, audit)
-- Applies only to the approved local disposable database lifeos_p404_dev.
-- Source of truth is this reviewed SQL; drizzle-kit push is forbidden.
--
-- Prerequisites:
--   * iam schema, roles lifeos_migrator / lifeos_app and IAM RLS helpers exist
--     (0001..0004 applied).
--   * Application writes always happen inside a transaction that sets
--     app.principal_id and app.workspace_id via set_config(..., true).

BEGIN;

CREATE SCHEMA IF NOT EXISTS core;

CREATE TYPE core.entry_status AS ENUM ('INBOX', 'ARCHIVED');
CREATE TYPE core.time_precision AS ENUM ('UNKNOWN', 'YEAR', 'MONTH', 'DAY', 'INSTANT', 'INTERVAL');

CREATE TABLE core.entry (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  time_precision core.time_precision NOT NULL DEFAULT 'UNKNOWN',
  start_date date,
  end_date_exclusive date,
  occurred_at timestamptz,
  timezone text,
  raw_text text,
  status core.entry_status NOT NULL DEFAULT 'INBOX',
  archived_at timestamptz,
  sensitivity smallint NOT NULL DEFAULT 2,
  version integer NOT NULL DEFAULT 1,
  idempotency_key text,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT entry_workspace_fk FOREIGN KEY (workspace_id)
    REFERENCES iam.workspace (id) ON DELETE RESTRICT,
  CONSTRAINT entry_created_by_fk FOREIGN KEY (created_by)
    REFERENCES iam.principal (id) ON DELETE RESTRICT,
  CONSTRAINT entry_title_present CHECK (title = btrim(title) AND char_length(title) BETWEEN 1 AND 120),
  CONSTRAINT entry_body_length CHECK (char_length(body) <= 10000),
  CONSTRAINT entry_raw_text_length CHECK (raw_text IS NULL OR char_length(raw_text) BETWEEN 1 AND 500),
  CONSTRAINT entry_sensitivity_range CHECK (sensitivity BETWEEN 1 AND 3),
  CONSTRAINT entry_version_positive CHECK (version >= 1),
  CONSTRAINT entry_idempotency_shape CHECK (
    idempotency_key IS NULL OR (idempotency_key = btrim(idempotency_key) AND char_length(idempotency_key) BETWEEN 1 AND 128)
  ),
  CONSTRAINT entry_updated_at_order CHECK (updated_at >= created_at),
  CONSTRAINT entry_status_consistent CHECK (
    (status = 'INBOX' AND archived_at IS NULL)
    OR (status = 'ARCHIVED' AND archived_at IS NOT NULL)
  ),
  CONSTRAINT entry_time_consistent CHECK (
    (
      time_precision = 'UNKNOWN'
      AND start_date IS NULL AND end_date_exclusive IS NULL
      AND occurred_at IS NULL AND timezone IS NULL
    )
    OR (
      time_precision IN ('YEAR', 'MONTH', 'DAY')
      AND start_date IS NOT NULL AND end_date_exclusive IS NOT NULL
      AND start_date < end_date_exclusive
      AND occurred_at IS NULL AND timezone IS NULL
    )
    OR (
      time_precision = 'INSTANT'
      AND start_date IS NULL AND end_date_exclusive IS NULL
      AND occurred_at IS NOT NULL AND timezone IS NOT NULL AND btrim(timezone) <> ''
    )
    OR (
      time_precision = 'INTERVAL'
      AND occurred_at IS NULL AND timezone IS NULL
      AND raw_text IS NOT NULL AND btrim(raw_text) <> ''
      AND (start_date IS NULL OR end_date_exclusive IS NULL OR start_date < end_date_exclusive)
    )
  )
);

CREATE INDEX entry_workspace_status_idx
  ON core.entry (workspace_id, status, updated_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX entry_workspace_timeline_idx
  ON core.entry (workspace_id, start_date DESC, updated_at DESC)
  WHERE deleted_at IS NULL AND status = 'ARCHIVED';

CREATE UNIQUE INDEX entry_idempotency_unique
  ON core.entry (workspace_id, created_by, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE core.document (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  title text NOT NULL,
  sensitivity smallint NOT NULL DEFAULT 2,
  current_version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT document_workspace_fk FOREIGN KEY (workspace_id)
    REFERENCES iam.workspace (id) ON DELETE RESTRICT,
  CONSTRAINT document_created_by_fk FOREIGN KEY (created_by)
    REFERENCES iam.principal (id) ON DELETE RESTRICT,
  CONSTRAINT document_title_present CHECK (title = btrim(title) AND char_length(title) BETWEEN 1 AND 200),
  CONSTRAINT document_sensitivity_range CHECK (sensitivity BETWEEN 1 AND 3),
  CONSTRAINT document_version_positive CHECK (current_version >= 1),
  CONSTRAINT document_updated_at_order CHECK (updated_at >= created_at)
);

CREATE INDEX document_workspace_idx
  ON core.document (workspace_id, updated_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE core.document_version (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  document_id uuid NOT NULL,
  version integer NOT NULL,
  filename text NOT NULL,
  mime_type text NOT NULL,
  byte_size bigint NOT NULL,
  sha256 text NOT NULL,
  storage_key text NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT document_version_document_fk FOREIGN KEY (document_id)
    REFERENCES core.document (id) ON DELETE RESTRICT,
  CONSTRAINT document_version_workspace_fk FOREIGN KEY (workspace_id)
    REFERENCES iam.workspace (id) ON DELETE RESTRICT,
  CONSTRAINT document_version_created_by_fk FOREIGN KEY (created_by)
    REFERENCES iam.principal (id) ON DELETE RESTRICT,
  CONSTRAINT document_version_positive CHECK (version >= 1),
  CONSTRAINT document_version_filename_present CHECK (filename = btrim(filename) AND char_length(filename) BETWEEN 1 AND 255),
  CONSTRAINT document_version_mime_present CHECK (mime_type = btrim(mime_type) AND char_length(mime_type) BETWEEN 1 AND 127),
  CONSTRAINT document_version_byte_size_range CHECK (byte_size > 0 AND byte_size <= 10485760),
  CONSTRAINT document_version_sha256_format CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT document_version_storage_key_format CHECK (
    char_length(storage_key) BETWEEN 3 AND 512
    AND storage_key ~ '^[a-z0-9][a-z0-9_-]*(/[a-z0-9][a-z0-9_-]*)*$'
  ),
  CONSTRAINT document_version_document_unique UNIQUE (document_id, version),
  CONSTRAINT document_version_storage_key_unique UNIQUE (storage_key)
);

CREATE INDEX document_version_workspace_idx
  ON core.document_version (workspace_id, created_at DESC);

CREATE TABLE core.audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  principal_id uuid NOT NULL,
  action text NOT NULL,
  resource_type text NOT NULL,
  resource_id uuid,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT audit_log_workspace_fk FOREIGN KEY (workspace_id)
    REFERENCES iam.workspace (id) ON DELETE RESTRICT,
  CONSTRAINT audit_log_principal_fk FOREIGN KEY (principal_id)
    REFERENCES iam.principal (id) ON DELETE RESTRICT,
  CONSTRAINT audit_log_action_allowed CHECK (
    action IN ('ENTRY_CREATE', 'ENTRY_UPDATE', 'ENTRY_ARCHIVE', 'ENTRY_DELETE',
               'DOCUMENT_CREATE', 'DOCUMENT_DOWNLOAD', 'EXPORT_CREATE')
  ),
  CONSTRAINT audit_log_resource_type_allowed CHECK (
    resource_type IN ('ENTRY', 'DOCUMENT', 'EXPORT', 'WORKSPACE')
  ),
  CONSTRAINT audit_log_metadata_object CHECK (
    jsonb_typeof(metadata) = 'object' AND pg_column_size(metadata) <= 16384
  )
);

CREATE INDEX audit_log_workspace_time_idx
  ON core.audit_log (workspace_id, created_at DESC, id DESC);

CREATE FUNCTION core.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER entry_touch_updated_at
  BEFORE UPDATE ON core.entry
  FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();

CREATE TRIGGER document_touch_updated_at
  BEFORE UPDATE ON core.document
  FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();

COMMENT ON TABLE core.entry IS
  'Inbox captures and archived life-timeline entries; soft-deleted via deleted_at.';
COMMENT ON TABLE core.document IS
  'Logical documents; binaries live in the storage vault and are never stored in PostgreSQL.';
COMMENT ON TABLE core.document_version IS
  'Immutable document versions referencing an opaque vault storage key and SHA-256.';
COMMENT ON TABLE core.audit_log IS
  'Append-only audit trail per workspace; immutable for the application role.';

COMMIT;
