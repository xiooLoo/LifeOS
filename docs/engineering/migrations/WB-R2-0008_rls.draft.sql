-- DRAFT (WB-R2A): RLS and least-privilege grants for the entity kernel.
-- Apply only after WB-R2-0008_entity_event_source_revision.draft.sql.
-- Follows 0006_core_rls.sql: reads use active context + current workspace;
-- writes require the active workspace OWNER; no DELETE for lifeos_app.
BEGIN;

ALTER TABLE core.entity ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.event ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.source ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.revision ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.entity_source ENABLE ROW LEVEL SECURITY;

CREATE POLICY entity_select ON core.entity FOR SELECT
  USING (workspace_id = iam.current_workspace_id() AND iam.has_active_context());
CREATE POLICY entity_insert ON core.entity FOR INSERT
  WITH CHECK (
    workspace_id = iam.current_workspace_id()
    AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
    AND created_by = iam.current_principal_id()
  );
CREATE POLICY entity_update ON core.entity FOR UPDATE
  USING (
    workspace_id = iam.current_workspace_id()
    AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
  )
  WITH CHECK (
    workspace_id = iam.current_workspace_id()
    AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
    AND created_by = iam.current_principal_id()
  );

CREATE POLICY event_select ON core.event FOR SELECT
  USING (workspace_id = iam.current_workspace_id() AND iam.has_active_context());
CREATE POLICY event_insert ON core.event FOR INSERT
  WITH CHECK (
    workspace_id = iam.current_workspace_id()
    AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
  );
CREATE POLICY event_update ON core.event FOR UPDATE
  USING (
    workspace_id = iam.current_workspace_id()
    AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
  )
  WITH CHECK (
    workspace_id = iam.current_workspace_id()
    AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
  );

CREATE POLICY source_select ON core.source FOR SELECT
  USING (workspace_id = iam.current_workspace_id() AND iam.has_active_context());
CREATE POLICY source_insert ON core.source FOR INSERT
  WITH CHECK (
    workspace_id = iam.current_workspace_id()
    AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
  );

CREATE POLICY revision_select ON core.revision FOR SELECT
  USING (workspace_id = iam.current_workspace_id() AND iam.has_active_context());
CREATE POLICY revision_insert ON core.revision FOR INSERT
  WITH CHECK (
    workspace_id = iam.current_workspace_id()
    AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
    AND actor_principal_id = iam.current_principal_id()
  );

CREATE POLICY entity_source_select ON core.entity_source FOR SELECT
  USING (workspace_id = iam.current_workspace_id() AND iam.has_active_context());
CREATE POLICY entity_source_insert ON core.entity_source FOR INSERT
  WITH CHECK (
    workspace_id = iam.current_workspace_id()
    AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
  );

REVOKE ALL ON TABLE core.entity, core.event, core.source, core.revision, core.entity_source FROM PUBLIC;
GRANT SELECT, INSERT ON TABLE core.entity, core.event, core.source, core.revision, core.entity_source TO lifeos_app;
GRANT UPDATE (title, summary, sensitivity, status, version, updated_at, deleted_at, metadata)
  ON TABLE core.entity TO lifeos_app;
GRANT UPDATE (category, time_precision, start_date, end_date_exclusive, occurred_at,
              timezone, raw_time_text, description, verification, updated_at)
  ON TABLE core.event TO lifeos_app;
-- source / revision / entity_source are append-only for lifeos_app (no UPDATE/DELETE).

COMMIT;
