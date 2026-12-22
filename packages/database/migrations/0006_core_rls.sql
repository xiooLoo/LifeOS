-- P4-06-M2 — Core content row-level security and least-privilege grants
-- Applies only to the approved local disposable database lifeos_p404_dev.
--
-- Model:
--   * Reads require an active principal/workspace context (iam.has_active_context()).
--   * Writes require an active OWNER of the current workspace; created_by/principal_id
--     must equal the transaction principal.
--   * There is no DELETE privilege for lifeos_app: deletions are soft (deleted_at).
--   * core.audit_log is append-only for lifeos_app (no UPDATE/DELETE grants).

BEGIN;

ALTER TABLE core.entry ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.document ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.document_version ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.audit_log ENABLE ROW LEVEL SECURITY;

-- entry ---------------------------------------------------------------------
CREATE POLICY entry_select ON core.entry
  FOR SELECT
  USING (
    workspace_id = iam.current_workspace_id()
    AND iam.has_active_context()
  );

CREATE POLICY entry_insert ON core.entry
  FOR INSERT
  WITH CHECK (
    workspace_id = iam.current_workspace_id()
    AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
    AND created_by = iam.current_principal_id()
  );

CREATE POLICY entry_update ON core.entry
  FOR UPDATE
  USING (
    workspace_id = iam.current_workspace_id()
    AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
  )
  WITH CHECK (
    workspace_id = iam.current_workspace_id()
    AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
    AND created_by = iam.current_principal_id()
  );

-- document ------------------------------------------------------------------
CREATE POLICY document_select ON core.document
  FOR SELECT
  USING (
    workspace_id = iam.current_workspace_id()
    AND iam.has_active_context()
  );

CREATE POLICY document_insert ON core.document
  FOR INSERT
  WITH CHECK (
    workspace_id = iam.current_workspace_id()
    AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
    AND created_by = iam.current_principal_id()
  );

CREATE POLICY document_update ON core.document
  FOR UPDATE
  USING (
    workspace_id = iam.current_workspace_id()
    AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
  )
  WITH CHECK (
    workspace_id = iam.current_workspace_id()
    AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
    AND created_by = iam.current_principal_id()
  );

-- document_version ----------------------------------------------------------
CREATE POLICY document_version_select ON core.document_version
  FOR SELECT
  USING (
    workspace_id = iam.current_workspace_id()
    AND iam.has_active_context()
  );

CREATE POLICY document_version_insert ON core.document_version
  FOR INSERT
  WITH CHECK (
    workspace_id = iam.current_workspace_id()
    AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
    AND created_by = iam.current_principal_id()
  );

-- audit_log -----------------------------------------------------------------
CREATE POLICY audit_log_select ON core.audit_log
  FOR SELECT
  USING (
    workspace_id = iam.current_workspace_id()
    AND iam.has_active_context()
  );

CREATE POLICY audit_log_insert ON core.audit_log
  FOR INSERT
  WITH CHECK (
    workspace_id = iam.current_workspace_id()
    AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
    AND principal_id = iam.current_principal_id()
  );

-- Privileges ----------------------------------------------------------------
REVOKE ALL ON SCHEMA core FROM PUBLIC;
GRANT USAGE ON SCHEMA core TO lifeos_app;

REVOKE ALL ON ALL TABLES IN SCHEMA core FROM PUBLIC;

GRANT SELECT, INSERT ON TABLE core.entry TO lifeos_app;
GRANT UPDATE (
  title, body, time_precision, start_date, end_date_exclusive, occurred_at,
  timezone, raw_text, status, archived_at, sensitivity, version, updated_at,
  deleted_at
) ON TABLE core.entry TO lifeos_app;

GRANT SELECT, INSERT ON TABLE core.document TO lifeos_app;
GRANT UPDATE (title, sensitivity, current_version, updated_at, deleted_at)
  ON TABLE core.document TO lifeos_app;

GRANT SELECT, INSERT ON TABLE core.document_version TO lifeos_app;
GRANT SELECT, INSERT ON TABLE core.audit_log TO lifeos_app;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA core FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.touch_updated_at() TO lifeos_app;

COMMENT ON POLICY entry_select ON core.entry IS
  'Workspace members with an active identity context may read entries in that workspace.';
COMMENT ON POLICY entry_insert ON core.entry IS
  'Only the active workspace OWNER may create entries; created_by must be the current principal.';
COMMENT ON POLICY audit_log_insert ON core.audit_log IS
  'Audit records are append-only and bound to the current principal and workspace.';

COMMIT;
