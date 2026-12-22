-- DRAFT (WB-R2) rollback: drop additive ops tables/type.
BEGIN;
DROP TABLE IF EXISTS ops.worker_heartbeat;
DROP TABLE IF EXISTS ops.job;
DROP TABLE IF EXISTS ops.outbox;
DROP TYPE IF EXISTS ops.job_status;
COMMIT;
