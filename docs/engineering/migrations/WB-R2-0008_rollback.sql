-- DRAFT (WB-R2A) rollback: drop only the additive entity kernel tables/types.
-- Run only before any business write path depends on the new tables (or after
-- a verified backup). Does not touch legacy core.entry/document/audit tables.
BEGIN;
DROP TABLE IF EXISTS core.entity_source;
DROP TABLE IF EXISTS core.revision;
DROP TABLE IF EXISTS core.source;
DROP TABLE IF EXISTS core.event;
DROP TABLE IF EXISTS core.entity;
DROP TYPE IF EXISTS core.verification_type;
DROP TYPE IF EXISTS core.source_type;
DROP TYPE IF EXISTS core.entity_status;
DROP TYPE IF EXISTS core.entity_type;
COMMIT;
