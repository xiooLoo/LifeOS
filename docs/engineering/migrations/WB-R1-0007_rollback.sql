-- WB-R1-0007 rollback — DRAFT ONLY. NOT REVIEWED, NOT EXECUTED.
-- Reverts schema changes made by WB-R1-0007_document_workspace_fk.draft.sql.
-- Safe for existing data: it only restores the weaker single-column FK, so no
-- row can become invalid. Take a verified backup before any execution.

BEGIN;

LOCK TABLE core.document, core.document_version IN ACCESS EXCLUSIVE MODE;

ALTER TABLE core.document_version
  DROP CONSTRAINT IF EXISTS document_version_document_workspace_fk;

ALTER TABLE core.document_version
  ADD CONSTRAINT document_version_document_fk
  FOREIGN KEY (document_id)
  REFERENCES core.document (id)
  ON DELETE RESTRICT;

ALTER TABLE core.document
  DROP CONSTRAINT IF EXISTS document_workspace_id_unique;

COMMIT;
