-- 0011 — WB-R2B-W3: extend the audit whitelist for domain extension writes.
-- Additive constraint replacement only; no table/column/data changes.
-- Prerequisite: 0005 (core schema), 0010 (domain extension tables).

BEGIN;

ALTER TABLE core.audit_log DROP CONSTRAINT audit_log_action_allowed;
ALTER TABLE core.audit_log ADD CONSTRAINT audit_log_action_allowed CHECK (
  action IN (
    'ENTRY_CREATE', 'ENTRY_UPDATE', 'ENTRY_ARCHIVE', 'ENTRY_DELETE',
    'DOCUMENT_CREATE', 'DOCUMENT_DOWNLOAD', 'EXPORT_CREATE',
    'PERSON_CREATE', 'PLACE_CREATE', 'RELATION_CREATE',
    'TAG_CREATE', 'TAG_ATTACH',
    'MEMORY_CREATE', 'MEMORY_UPDATE', 'INBOX_ITEM_CREATE'
  )
);

ALTER TABLE core.audit_log DROP CONSTRAINT audit_log_resource_type_allowed;
ALTER TABLE core.audit_log ADD CONSTRAINT audit_log_resource_type_allowed CHECK (
  resource_type IN (
    'ENTRY', 'DOCUMENT', 'EXPORT', 'WORKSPACE',
    'ENTITY', 'PERSON', 'PLACE', 'RELATION', 'TAG', 'MEMORY', 'INBOX_ITEM'
  )
);

COMMIT;
