-- DRAFT (WB-R2) rollback: drop only the additive entity kernel tables/types.
-- Requires that no data written to the new tables is needed; back up first.
BEGIN;
DROP TABLE IF EXISTS core.entity_source;
DROP TABLE IF EXISTS core.revision;
DROP TABLE IF EXISTS core.source;
DROP TABLE IF EXISTS core.event;
DROP TABLE IF EXISTS core.entity;
DROP TYPE IF EXISTS core.source_type;
DROP TYPE IF EXISTS core.entity_status;
DROP TYPE IF EXISTS core.entity_type;
COMMIT;
