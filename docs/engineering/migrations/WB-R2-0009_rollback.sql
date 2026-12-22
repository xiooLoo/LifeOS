-- DRAFT (WB-R2A) rollback: drop additive ops tables/type (requires no queued
-- job data needed; take a backup first).
BEGIN;
DROP TABLE IF EXISTS ops.worker_heartbeat;
DROP TABLE IF EXISTS ops.job;
DROP TABLE IF EXISTS ops.outbox;
DROP TYPE IF EXISTS ops.job_status;
COMMIT;
