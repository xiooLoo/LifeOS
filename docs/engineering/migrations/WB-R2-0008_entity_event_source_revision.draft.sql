-- DRAFT (WB-R2A): additive unified content kernel tables.
-- NOT in packages/database/migrations; must be reviewed, renumbered and
-- approved before execution. Does not modify, rename or delete legacy tables.
-- Backfill is a separate application task (see WB-R2A_DATA_MAPPING.md).
BEGIN;

CREATE TYPE core.entity_type AS ENUM (
  'EVENT', 'MEMORY', 'PERSON', 'PLACE', 'DOCUMENT', 'PROJECT', 'OTHER'
);
CREATE TYPE core.entity_status AS ENUM ('ACTIVE', 'ARCHIVED', 'DELETED');
CREATE TYPE core.source_type AS ENUM ('MANUAL', 'FILE', 'IMPORT', 'API', 'AI');
CREATE TYPE core.verification_type AS ENUM ('UNCONFIRMED', 'OWNER_CONFIRMED', 'DISPUTED');

CREATE TABLE core.entity (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES iam.workspace (id) ON DELETE RESTRICT,
  entity_type core.entity_type NOT NULL,
  title text NOT NULL,
  summary text,
  sensitivity smallint NOT NULL DEFAULT 2,
  status core.entity_status NOT NULL DEFAULT 'ACTIVE',
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES iam.principal (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT entity_title_present CHECK (title = btrim(title) AND char_length(title) BETWEEN 1 AND 200),
  CONSTRAINT entity_summary_length CHECK (summary IS NULL OR char_length(summary) <= 1000),
  CONSTRAINT entity_sensitivity_range CHECK (sensitivity BETWEEN 1 AND 3),
  CONSTRAINT entity_version_positive CHECK (version >= 1),
  CONSTRAINT entity_updated_at_order CHECK (updated_at >= created_at),
  CONSTRAINT entity_status_consistent CHECK (
    (status = 'DELETED') = (deleted_at IS NOT NULL)
  ),
  CONSTRAINT entity_metadata_object CHECK (jsonb_typeof(metadata) = 'object'),
  CONSTRAINT entity_workspace_id_unique UNIQUE (workspace_id, id)
);
CREATE INDEX entity_workspace_type_idx ON core.entity (workspace_id, entity_type, updated_at DESC)
  WHERE deleted_at IS NULL;

CREATE TRIGGER entity_touch_updated_at
  BEFORE UPDATE ON core.entity
  FOR EACH ROW EXECUTE FUNCTION iam.touch_updated_at();

CREATE TABLE core.event (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES iam.workspace (id) ON DELETE RESTRICT,
  entity_id uuid NOT NULL,
  category text NOT NULL DEFAULT 'life',
  time_precision core.time_precision NOT NULL DEFAULT 'UNKNOWN',
  start_date date,
  end_date_exclusive date,
  occurred_at timestamptz,
  timezone text,
  raw_time_text text,
  description text NOT NULL DEFAULT '',
  verification core.verification_type NOT NULL DEFAULT 'UNCONFIRMED',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT event_entity_workspace_fk FOREIGN KEY (workspace_id, entity_id)
    REFERENCES core.entity (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT event_entity_unique UNIQUE (workspace_id, entity_id),
  CONSTRAINT event_workspace_id_unique UNIQUE (workspace_id, id),
  CONSTRAINT event_category_present CHECK (category = btrim(category) AND char_length(category) BETWEEN 1 AND 64),
  CONSTRAINT event_raw_time_length CHECK (raw_time_text IS NULL OR char_length(raw_time_text) BETWEEN 1 AND 500),
  CONSTRAINT event_description_length CHECK (char_length(description) <= 10000),
  CONSTRAINT event_updated_at_order CHECK (updated_at >= created_at),
  CONSTRAINT event_time_consistent CHECK (
    (time_precision = 'UNKNOWN' AND start_date IS NULL AND end_date_exclusive IS NULL
      AND occurred_at IS NULL AND timezone IS NULL)
    OR (time_precision IN ('YEAR','MONTH','DAY') AND start_date IS NOT NULL
      AND end_date_exclusive IS NOT NULL AND start_date < end_date_exclusive
      AND occurred_at IS NULL AND timezone IS NULL)
    OR (time_precision = 'INSTANT' AND start_date IS NULL AND end_date_exclusive IS NULL
      AND occurred_at IS NOT NULL AND timezone IS NOT NULL AND btrim(timezone) <> '')
    OR (time_precision = 'INTERVAL' AND occurred_at IS NULL AND timezone IS NULL
      AND raw_time_text IS NOT NULL AND btrim(raw_time_text) <> ''
      AND (start_date IS NULL OR end_date_exclusive IS NULL OR start_date < end_date_exclusive))
  )
);
CREATE INDEX event_timeline_idx ON core.event (
  workspace_id,
  (CASE
     WHEN time_precision = 'INSTANT' THEN (occurred_at AT TIME ZONE 'Asia/Shanghai')
     WHEN start_date IS NOT NULL THEN start_date::timestamp
     ELSE NULL
   END) DESC NULLS LAST,
  updated_at DESC,
  id DESC
);
CREATE TRIGGER event_touch_updated_at
  BEFORE UPDATE ON core.event
  FOR EACH ROW EXECUTE FUNCTION iam.touch_updated_at();

CREATE TABLE core.source (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES iam.workspace (id) ON DELETE RESTRICT,
  source_type core.source_type NOT NULL,
  source_ref text,
  captured_at timestamptz NOT NULL DEFAULT now(),
  content_hash text,
  trust_status text NOT NULL DEFAULT 'UNVERIFIED',
  integration_id text,
  document_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT source_ref_length CHECK (source_ref IS NULL OR char_length(source_ref) <= 512),
  CONSTRAINT source_ref_no_secret CHECK (
    source_ref IS NULL OR source_ref !~* '(password|passwd|token|secret|bearer|api[_-]?key)'
  ),
  CONSTRAINT source_content_hash_format CHECK (content_hash IS NULL OR content_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT source_trust_status CHECK (trust_status IN ('UNVERIFIED','REVIEWED','TRUSTED')),
  CONSTRAINT source_integration_length CHECK (integration_id IS NULL OR char_length(integration_id) <= 128),
  CONSTRAINT source_workspace_id_unique UNIQUE (workspace_id, id),
  CONSTRAINT source_workspace_ref_unique UNIQUE (workspace_id, source_ref)
);
CREATE INDEX source_workspace_type_idx ON core.source (workspace_id, source_type);

CREATE TABLE core.revision (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES iam.workspace (id) ON DELETE RESTRICT,
  entity_id uuid NOT NULL,
  version_no integer NOT NULL,
  snapshot_json jsonb NOT NULL,
  actor_principal_id uuid NOT NULL REFERENCES iam.principal (id) ON DELETE RESTRICT,
  change_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT revision_entity_workspace_fk FOREIGN KEY (workspace_id, entity_id)
    REFERENCES core.entity (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT revision_version_positive CHECK (version_no >= 1),
  CONSTRAINT revision_snapshot_object CHECK (jsonb_typeof(snapshot_json) = 'object'),
  CONSTRAINT revision_change_reason_length CHECK (change_reason IS NULL OR char_length(change_reason) <= 200),
  CONSTRAINT revision_entity_version_unique UNIQUE (workspace_id, entity_id, version_no),
  CONSTRAINT revision_workspace_id_unique UNIQUE (workspace_id, id)
);
CREATE INDEX revision_entity_idx ON core.revision (workspace_id, entity_id, version_no DESC);

CREATE TABLE core.entity_source (
  workspace_id uuid NOT NULL REFERENCES iam.workspace (id) ON DELETE RESTRICT,
  entity_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  source_id uuid NOT NULL,
  locator text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, entity_id, revision_id, source_id),
  CONSTRAINT entity_source_entity_fk FOREIGN KEY (workspace_id, entity_id)
    REFERENCES core.entity (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT entity_source_revision_fk FOREIGN KEY (workspace_id, revision_id)
    REFERENCES core.revision (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT entity_source_source_fk FOREIGN KEY (workspace_id, source_id)
    REFERENCES core.source (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT entity_source_locator_length CHECK (locator IS NULL OR char_length(locator) <= 512)
);

COMMIT;
