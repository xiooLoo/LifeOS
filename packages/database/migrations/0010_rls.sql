-- WB-R2B-W2 RLS: least-privilege policies for core extensions, memory, vault and search.
-- Apply only after 0010_core_extension.sql. Follows 0006/0008_rls context rules.
BEGIN;

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'core.person', 'core.place', 'core.relation', 'core.tag', 'core.entity_tag',
    'memory.entry', 'memory.entry_revision',
    'vault.blob', 'vault.document', 'vault.document_version', 'vault.attachment', 'vault.inbox_item',
    'search.search_document'
  ] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON %s FOR SELECT USING (workspace_id = iam.current_workspace_id() AND iam.has_active_context())',
      replace(split_part(tbl, '.', 2), '.', '_') || '_select', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON %s FOR INSERT WITH CHECK ('
      || 'workspace_id = iam.current_workspace_id() '
      || 'AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id()))',
      replace(split_part(tbl, '.', 2), '.', '_') || '_insert', tbl
    );
  END LOOP;
END
$$;

CREATE POLICY person_update ON core.person FOR UPDATE
  USING (workspace_id = iam.current_workspace_id() AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id()))
  WITH CHECK (workspace_id = iam.current_workspace_id() AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id()));
CREATE POLICY place_update ON core.place FOR UPDATE
  USING (workspace_id = iam.current_workspace_id() AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id()))
  WITH CHECK (workspace_id = iam.current_workspace_id() AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id()));
CREATE POLICY relation_update ON core.relation FOR UPDATE
  USING (workspace_id = iam.current_workspace_id() AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id()))
  WITH CHECK (workspace_id = iam.current_workspace_id() AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id()));
CREATE POLICY memory_entry_update ON memory.entry FOR UPDATE
  USING (workspace_id = iam.current_workspace_id() AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id()))
  WITH CHECK (workspace_id = iam.current_workspace_id() AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id()));
CREATE POLICY vault_blob_update ON vault.blob FOR UPDATE
  USING (workspace_id = iam.current_workspace_id() AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id()))
  WITH CHECK (workspace_id = iam.current_workspace_id() AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id()));
CREATE POLICY vault_document_update ON vault.document FOR UPDATE
  USING (workspace_id = iam.current_workspace_id() AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id()))
  WITH CHECK (workspace_id = iam.current_workspace_id() AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id()));
CREATE POLICY vault_inbox_item_update ON vault.inbox_item FOR UPDATE
  USING (workspace_id = iam.current_workspace_id() AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id()))
  WITH CHECK (workspace_id = iam.current_workspace_id() AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id()));
CREATE POLICY search_document_update ON search.search_document FOR UPDATE
  USING (workspace_id = iam.current_workspace_id() AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id()))
  WITH CHECK (workspace_id = iam.current_workspace_id() AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id()));

REVOKE ALL ON SCHEMA memory, vault, search FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA memory, vault, search FROM PUBLIC;
REVOKE ALL ON TABLE core.person, core.place, core.relation, core.tag, core.entity_tag FROM PUBLIC;
GRANT USAGE ON SCHEMA memory, vault, search TO lifeos_app;

GRANT SELECT, INSERT ON TABLE
  core.person, core.place, core.relation, core.tag, core.entity_tag,
  memory.entry, memory.entry_revision,
  vault.blob, vault.document, vault.document_version, vault.attachment, vault.inbox_item,
  search.search_document
TO lifeos_app;

GRANT UPDATE (display_name, birthday, birthday_precision, bio, consent_status, is_self, updated_at)
  ON TABLE core.person TO lifeos_app;
GRANT UPDATE (name, latitude, longitude, location_precision, updated_at)
  ON TABLE core.place TO lifeos_app;
GRANT UPDATE (valid_from, valid_to, confidence, verification, updated_at)
  ON TABLE core.relation TO lifeos_app;
GRANT UPDATE (entry_type, content_markdown, memory_layer, epistemic_type, verification, observed_at, generated_by, updated_at)
  ON TABLE memory.entry TO lifeos_app;
GRANT UPDATE (state, updated_at)
  ON TABLE vault.blob TO lifeos_app;
GRANT UPDATE (original_name, mime_type, current_version, current_blob_id, updated_at, deleted_at)
  ON TABLE vault.document TO lifeos_app;
GRANT UPDATE (status, reviewed_at)
  ON TABLE vault.inbox_item TO lifeos_app;
GRANT UPDATE (normalized_text, sensitivity, updated_at)
  ON TABLE search.search_document TO lifeos_app;

-- Append-only for lifeos_app: memory.entry_revision, vault.document_version,
-- vault.attachment, core.entity_tag. No DELETE grants anywhere.
COMMIT;
