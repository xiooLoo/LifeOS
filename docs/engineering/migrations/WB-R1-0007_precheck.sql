-- WB-R1-0007 precheck — READ ONLY. Safe to run before review; writes nothing.
-- Run as a role that can read core.* (for example lifeos_migrator) against the
-- disposable target database. A zero result in both queries is required before
-- applying WB-R1-0007_document_workspace_fk.draft.sql.

-- 1) Cross-workspace document_version rows (must be 0).
--    Any row here would make the composite FK fail validation.
SELECT count(*) AS cross_workspace_document_versions
  FROM core.document_version dv
  JOIN core.document d ON d.id = dv.document_id
 WHERE dv.workspace_id <> d.workspace_id;

-- 2) Sample rows for manual triage if query 1 is non-zero (no personal data
--    beyond identifiers is needed for triage).
SELECT dv.id AS document_version_id,
       dv.workspace_id AS version_workspace_id,
       dv.document_id,
       d.workspace_id AS document_workspace_id,
       dv.version
  FROM core.document_version dv
  JOIN core.document d ON d.id = dv.document_id
 WHERE dv.workspace_id <> d.workspace_id
 ORDER BY dv.created_at
 LIMIT 50;

-- 3) Informational: versions whose version number exceeds document.current_version
--    (not a blocker for WB-R1-0007; recorded for follow-up review).
SELECT count(*) AS versions_ahead_of_current
  FROM core.document_version dv
  JOIN core.document d ON d.id = dv.document_id
 WHERE dv.version > d.current_version;

-- 4) Informational: documents whose current_version has no matching version row
--    (not a blocker for WB-R1-0007; recorded for follow-up review).
SELECT count(*) AS documents_missing_current_version_row
  FROM core.document d
 WHERE NOT EXISTS (
   SELECT 1
     FROM core.document_version dv
    WHERE dv.document_id = d.id
      AND dv.version = d.current_version
 );
