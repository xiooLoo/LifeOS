-- DRAFT (WB-R2): additive transactional outbox, job queue and worker heartbeat.
-- NOT in packages/database/migrations; review, renumber and approve before use.
BEGIN;

CREATE TYPE ops.job_status AS ENUM ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'DEAD');

CREATE TABLE ops.outbox (
  id bigserial PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES iam.workspace (id) ON DELETE RESTRICT,
  event_type text NOT NULL,
  aggregate_type text NOT NULL,
  aggregate_id uuid,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  dedupe_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  CONSTRAINT outbox_event_type_present CHECK (event_type = btrim(event_type) AND char_length(event_type) BETWEEN 1 AND 64),
  CONSTRAINT outbox_dedupe_unique UNIQUE (dedupe_key)
);
CREATE INDEX outbox_unpublished_idx ON ops.outbox (created_at) WHERE published_at IS NULL;

CREATE TABLE ops.job (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid REFERENCES iam.workspace (id) ON DELETE RESTRICT,
  job_type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status ops.job_status NOT NULL DEFAULT 'PENDING',
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  next_run_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  lease_owner text,
  idempotency_key text,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT job_type_present CHECK (job_type = btrim(job_type) AND char_length(job_type) BETWEEN 1 AND 64),
  CONSTRAINT job_attempts_range CHECK (attempts >= 0 AND max_attempts BETWEEN 1 AND 20),
  CONSTRAINT job_idempotency_unique UNIQUE (job_type, idempotency_key)
);
CREATE INDEX job_claim_idx ON ops.job (status, next_run_at) WHERE status IN ('PENDING', 'RUNNING');
CREATE INDEX job_workspace_status_idx ON ops.job (workspace_id, status);

CREATE TABLE ops.worker_heartbeat (
  worker_id text PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  version text NOT NULL,
  CONSTRAINT worker_id_present CHECK (char_length(worker_id) BETWEEN 1 AND 128)
);

-- Dedicated least-privilege worker role, RLS policies and grants are separate
-- reviewed migrations; do not enable worker consumption before they exist.

COMMIT;
