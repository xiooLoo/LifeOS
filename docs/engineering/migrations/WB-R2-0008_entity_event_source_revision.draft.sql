-- DRAFT (WB-R2): additive entity/event/source/revision kernel.
-- NOT in packages/database/migrations; must be reviewed, renumbered and
-- approved before execution. Does not modify or backfill existing tables.

BEGIN;

CREATE TYPE core.entity_type AS ENUM (
  'EVENT', 'MEMORY', 'PERSON', 'PLACE', 'DOCUMENT', 'PROJECT', 'OTHER'
);
CREATE TYPE core.entity_status AS ENUM ('ACTIVE', 'ARCHIVED', 'DELETED');
CREATE TYPE core.source_type AS ENUM ('MANUAL', 'FILE', 'IMPORT', 'API', 'AI');

CREATE TABLE core.entity (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES iam.workspace (id) ON DELETE RESTRICT,
  entity_type core.entity_type NOT NULL,
  title text NOT NULL,
  sensitivity smallint NOT NULL DEFAULT 2,
  status core.entity_status NOT NULL DEFAULT 'ACTIVE',
  created_by uuid NOT NULL DEFAULT iam.current_principal_id(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT entity_title_present CHECK (title = btrim(title) AND char_length(title) BETWEEN 1 AND 120),
  CONSTRAINT entity_sensitivity_range CHECK (sensitivity BETWEEN 1 AND 3),
  CONSTRAINT entity_updated_at_order CHECK (updated_at >= created_at),
  CONSTRAINT entity_workspace_id_unique UNIQUE (workspace_id, id)
);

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
  raw_text text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT event_category_present CHECK (category = btrim(category) AND char_length(category) BETWEEN 1 AND 64),
  CONSTRAINT event_time_consistent CHECK (
    (time_precision = 'UNKNOWN' AND start_date IS NULL AND end_date_exclusive IS NULL AND occurred_at IS NULL AND timezone IS NULL)
    OR (time_precision IN ('YEAR','MONTH','DAY') AND start_date IS NOT NULL AND end_date_exclusive IS NOT NULL AND start_date < end_date_exclusive AND occurred_at IS NULL AND timezone IS NULL)
    OR (time_precision = 'INSTANT' AND start_date IS NULL AND end_date_exclusive IS NULL AND occurred_at IS NOT NULL AND timezone IS NOT NULL AND btrim(timezone) <> '')
    OR (time_precision = 'INTERVAL' AND occurred_at IS NULL AND timezone IS NULL AND raw_text IS NOT NULL AND btrim(raw_text) <> '' AND (start_date IS NULL OR end_date_exclusive IS NULL OR start_date < end_date_exclusive))
  ),
  CONSTRAINT event_entity_workspace_fk FOREIGN KEY (workspace_id, entity_id)
    REFERENCES core.entity (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT event_entity_unique UNIQUE (workspace_id, entity_id),
  CONSTRAINT event_workspace_id_unique UNIQUE (workspace_id, id)
);

CREATE TABLE core.source (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES iam.workspace (id) ON DELETE RESTRICT,
  source_type core.source_type NOT NULL,
  source_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT source_ref_no_secret CHECK (source_ref IS NULL OR source_ref !~* '(password|token|secret|bearer|api[_-]?key)'),
  CONSTRAINT source_workspace_id_unique UNIQUE (workspace_id, id)
);

CREATE TABLE core.revision (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES iam.workspace (id) ON DELETE RESTRICT,
  entity_id uuid NOT NULL,
  version_no integer NOT NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  created_by uuid NOT NULL DEFAULT iam.current_principal_id(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT revision_version_positive CHECK (version_no >= 1),
  CONSTRAINT revision_title_present CHECK (title = btrim(title) AND char_length(title) BETWEEN 1 AND 120),
  CONSTRAINT revision_body_length CHECK (char_length(body) <= 10000),
  CONSTRAINT revision_entity_workspace_fk FOREIGN KEY (workspace_id, entity_id)
    REFERENCES core.entity (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT revision_entity_version_unique UNIQUE (workspace_id, entity_id, version_no),
  CONSTRAINT revision_workspace_id_unique UNIQUE (workspace_id, id)
);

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
    REFERENCES core.source (workspace_id, id) ON DELETE RESTRICT
);

CREATE INDEX entity_workspace_type_idx ON core.entity (workspace_id, entity_type, updated_at DESC);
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
CREATE INDEX revision_entity_idx ON core.revision (workspace_id, entity_id, version_no DESC);

-- RLS and grants are intentionally left to a separate reviewed migration
-- (entity/event/source/revision RLS following 0006_core_rls.sql principles);
-- do not enable application access before those policies exist.

COMMIT;
