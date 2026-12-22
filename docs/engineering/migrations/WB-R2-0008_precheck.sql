-- DRAFT (WB-R2A) read-only migration precheck for the legacy content tables.
-- Safe to run on any ROLE with SELECT; makes no changes (single read-only tx).
-- Never prints row bodies; only counts, IDs and aggregate diagnostics.
BEGIN READ ONLY;

-- 1) Legacy table row counts
SELECT 'core.entry' AS table_name, count(*)::bigint AS total,
       count(*) FILTER (WHERE deleted_at IS NOT NULL) AS deleted,
       count(*) FILTER (WHERE status = 'ARCHIVED') AS archived,
       count(*) FILTER (WHERE status = 'INBOX') AS inbox
  FROM core.entry
UNION ALL
SELECT 'core.document', count(*), count(*) FILTER (WHERE deleted_at IS NOT NULL), NULL, NULL
  FROM core.document
UNION ALL
SELECT 'core.document_version', count(*), NULL, NULL, NULL
  FROM core.document_version
UNION ALL
SELECT 'core.audit_log', count(*), NULL, NULL, NULL
  FROM core.audit_log;

-- 2) Time precision distribution and raw text preservation candidates
SELECT time_precision::text AS precision, count(*)::bigint AS rows,
       count(raw_text)::bigint AS rows_with_raw_text,
       max(char_length(raw_text))::int AS max_raw_text_length
  FROM core.entry
 GROUP BY time_precision
 ORDER BY time_precision;

SELECT count(*)::bigint AS raw_text_over_500
  FROM core.entry WHERE char_length(raw_text) > 500;

SELECT count(*)::bigint AS blank_raw_text
  FROM core.entry WHERE raw_text IS NOT NULL AND btrim(raw_text) = '';

-- 3) Time invariant violations (should be zero; CHECK constraints exist)
SELECT count(*)::bigint AS time_invariant_violations
  FROM core.entry
 WHERE NOT (
   (time_precision = 'UNKNOWN' AND start_date IS NULL AND end_date_exclusive IS NULL
      AND occurred_at IS NULL AND timezone IS NULL)
   OR (time_precision IN ('YEAR','MONTH','DAY') AND start_date IS NOT NULL
      AND end_date_exclusive IS NOT NULL AND start_date < end_date_exclusive
      AND occurred_at IS NULL AND timezone IS NULL)
   OR (time_precision = 'INSTANT' AND start_date IS NULL AND end_date_exclusive IS NULL
      AND occurred_at IS NOT NULL AND timezone IS NOT NULL AND btrim(timezone) <> '')
   OR (time_precision = 'INTERVAL' AND occurred_at IS NULL AND timezone IS NULL
      AND raw_text IS NOT NULL AND btrim(raw_text) <> ''
      AND (start_date IS NULL OR end_date_exclusive IS NULL OR start_date < end_date_exclusive))
 );

-- 4) Documents: missing current version, orphan versions, cross-workspace versions
SELECT count(*)::bigint AS documents_missing_current_version
  FROM core.document d
 WHERE NOT EXISTS (
   SELECT 1 FROM core.document_version v
    WHERE v.document_id = d.id AND v.version = d.current_version
 );

SELECT count(*)::bigint AS orphan_document_versions
  FROM core.document_version v
 WHERE NOT EXISTS (SELECT 1 FROM core.document d WHERE d.id = v.document_id);

SELECT count(*)::bigint AS cross_workspace_document_versions
  FROM core.document_version v
  JOIN core.document d ON d.id = v.document_id
 WHERE v.workspace_id <> d.workspace_id;

SELECT v.document_id, v.workspace_id AS version_workspace_id,
       d.workspace_id AS document_workspace_id
  FROM core.document_version v
  JOIN core.document d ON d.id = v.document_id
 WHERE v.workspace_id <> d.workspace_id
 ORDER BY v.document_id
 LIMIT 50;

-- 5) Expected mapped row counts (informational estimate only)
SELECT
  (SELECT count(*)::bigint FROM core.entry) AS expected_entities_from_entries,
  (SELECT count(*)::bigint FROM core.entry) AS expected_events_from_entries,
  (SELECT count(*)::bigint FROM core.entry) AS expected_revisions_from_entries,
  (SELECT count(*)::bigint FROM core.document) AS expected_entities_from_documents,
  (SELECT count(*)::bigint FROM core.document_version) AS expected_revisions_from_document_versions;

-- 6) Workspace distribution (IDs only; no content)
SELECT workspace_id, count(*)::bigint AS entries
  FROM core.entry GROUP BY workspace_id ORDER BY entries DESC LIMIT 20;

SELECT workspace_id, count(*)::bigint AS documents
  FROM core.document GROUP BY workspace_id ORDER BY documents DESC LIMIT 20;

COMMIT;
