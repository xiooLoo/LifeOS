-- WB-R1-0007 — DRAFT ONLY. NOT REVIEWED, NOT APPROVED, NOT EXECUTED.
-- Target: local disposable database only, after Owner / Gate B review.
-- Prerequisite: 0001..0006 applied.
--
-- Purpose:
--   core.document_version currently references core.document(id) and
--   iam.workspace(id) with two independent foreign keys. A version row could
--   therefore point at a document that belongs to a different workspace.
--   This draft replaces the single-column document FK with a composite
--   (workspace_id, document_id) FK so both columns must match the same
--   parent document row.
--
-- Review notes:
--   * Constraint name and lock level (ACCESS EXCLUSIVE on both tables while
--     the constraint is validated) need Owner approval before execution.
--   * Existing single-column FK document_version_document_fk is dropped and
--     replaced by document_version_document_workspace_fk.
--   * No application query changes are required; createDocumentWithVersion
--     already inserts document and version with the same workspace_id inside
--     one transaction. The repository's version lookup joins by (document_id,
--     version) and is unaffected.
--   * Any cross-workspace row (see WB-R1-0007_precheck.sql) aborts the whole
--     transaction before schema changes; do not delete or rewrite data silently.
--   * Rollback: see WB-R1-0007_rollback.sql (also draft, not executed).

BEGIN;

LOCK TABLE core.document, core.document_version IN ACCESS EXCLUSIVE MODE;

DO $$
DECLARE
  mismatch_count bigint;
BEGIN
  SELECT count(*)
    INTO mismatch_count
    FROM core.document_version dv
    JOIN core.document d ON d.id = dv.document_id
   WHERE dv.workspace_id <> d.workspace_id;

  IF mismatch_count > 0 THEN
    RAISE EXCEPTION
      'WB-R1-0007 aborted: % document_version row(s) reference a document in another workspace; run WB-R1-0007_precheck.sql and resolve manually.',
      mismatch_count
      USING ERRCODE = 'check_violation';
  END IF;
END
$$;

ALTER TABLE core.document
  ADD CONSTRAINT document_workspace_id_unique UNIQUE (workspace_id, id);

ALTER TABLE core.document_version
  DROP CONSTRAINT document_version_document_fk;

ALTER TABLE core.document_version
  ADD CONSTRAINT document_version_document_workspace_fk
  FOREIGN KEY (workspace_id, document_id)
  REFERENCES core.document (workspace_id, id)
  ON DELETE RESTRICT;

COMMENT ON CONSTRAINT document_version_document_workspace_fk ON core.document_version IS
  'WB-R1-0007: a document version must belong to the same workspace as its document.';

COMMENT ON CONSTRAINT document_workspace_id_unique ON core.document IS
  'WB-R1-0007: composite key target for document_version (workspace_id, document_id) FK.';

COMMIT;
