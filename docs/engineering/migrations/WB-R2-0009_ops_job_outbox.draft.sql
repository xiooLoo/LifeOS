-- DRAFT (WB-R2A): additive transactional outbox, job queue and worker heartbeat.
-- NOT in packages/database/migrations; review, renumber and approve before use.
BEGIN;

CREATE SCHEMA IF NOT EXISTS ops;
CREATE TYPE ops.job_status AS ENUM ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'DEAD');

CREATE TABLE ops.outbox (
  id bigserial PRIMARY KEY,
  event_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  schema_version integer NOT NULL DEFAULT 1,
  workspace_id uuid NOT NULL REFERENCES iam.workspace (id) ON DELETE RESTRICT,
  aggregate_type text NOT NULL,
  aggregate_id uuid NOT NULL,
  aggregate_version integer NOT NULL,
  event_type text NOT NULL,
  payload_safe_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  dedupe_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT outbox_schema_version_positive CHECK (schema_version >= 1),
  CONSTRAINT outbox_aggregate_version_positive CHECK (aggregate_version >= 1),
  CONSTRAINT outbox_aggregate_type_present CHECK (aggregate_type = btrim(aggregate_type) AND char_length(aggregate_type) BETWEEN 1 AND 64),
  CONSTRAINT outbox_event_type_present CHECK (event_type = btrim(event_type) AND char_length(event_type) BETWEEN 1 AND 100),
  CONSTRAINT outbox_payload_object CHECK (jsonb_typeof(payload_safe_json) = 'object'),
  CONSTRAINT outbox_payload_size CHECK (octet_length(payload_safe_json::text) <= 8192),
  CONSTRAINT outbox_dedupe_unique UNIQUE (dedupe_key)
);
CREATE INDEX outbox_unpublished_idx ON ops.outbox (created_at) WHERE published_at IS NULL;
CREATE INDEX outbox_workspace_idx ON ops.outbox (workspace_id, occurred_at DESC);

CREATE TABLE ops.job (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid REFERENCES iam.workspace (id) ON DELETE RESTRICT,
  task_type text NOT NULL,
  status ops.job_status NOT NULL DEFAULT 'PENDING',
  payload_version integer NOT NULL DEFAULT 1,
  payload_safe_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key text,
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  next_run_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  locked_by text,
  last_error_code text,
  last_error_summary text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT job_task_type_present CHECK (task_type = btrim(task_type) AND char_length(task_type) BETWEEN 1 AND 100),
  CONSTRAINT job_payload_version_positive CHECK (payload_version >= 1),
  CONSTRAINT job_payload_object CHECK (jsonb_typeof(payload_safe_json) = 'object'),
  CONSTRAINT job_payload_size CHECK (octet_length(payload_safe_json::text) <= 8192),
  CONSTRAINT job_attempts_range CHECK (attempts >= 0 AND max_attempts BETWEEN 1 AND 20),
  CONSTRAINT job_idempotency_shape CHECK (
    idempotency_key IS NULL OR (idempotency_key = btrim(idempotency_key) AND char_length(idempotency_key) BETWEEN 1 AND 200)
  ),
  CONSTRAINT job_error_code_length CHECK (last_error_code IS NULL OR char_length(last_error_code) <= 64),
  CONSTRAINT job_error_summary_length CHECK (last_error_summary IS NULL OR char_length(last_error_summary) <= 500),
  CONSTRAINT job_updated_at_order CHECK (updated_at >= created_at),
  CONSTRAINT job_lease_consistent CHECK (
    (status = 'RUNNING') = (lease_until IS NOT NULL)
    AND (status = 'RUNNING') = (locked_by IS NOT NULL)
  )
);
CREATE UNIQUE INDEX job_type_idempotency_unique ON ops.job (task_type, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX job_claim_idx ON ops.job (status, next_run_at)
  WHERE status IN ('PENDING', 'RUNNING');
CREATE INDEX job_workspace_status_idx ON ops.job (workspace_id, status);

CREATE TABLE ops.worker_heartbeat (
  worker_id text PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  version text NOT NULL,
  CONSTRAINT worker_id_present CHECK (char_length(worker_id) BETWEEN 1 AND 128),
  CONSTRAINT worker_version_present CHECK (char_length(version) BETWEEN 1 AND 64)
);

COMMIT;
