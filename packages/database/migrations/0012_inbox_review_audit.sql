-- 0012 — WB-R5-A2: allow inbox review audit action.
-- Additive constraint replacement only; no table/column/data changes.
-- Prerequisite: 0011 (audit domain actions).

BEGIN;

ALTER TABLE core.audit_log DROP CONSTRAINT audit_log_action_allowed;
ALTER TABLE core.audit_log ADD CONSTRAINT audit_log_action_allowed CHECK (
  action IN (
    'ENTRY_CREATE', 'ENTRY_UPDATE', 'ENTRY_ARCHIVE', 'ENTRY_DELETE',
    'DOCUMENT_CREATE', 'DOCUMENT_DOWNLOAD', 'EXPORT_CREATE',
    'PERSON_CREATE', 'PLACE_CREATE', 'RELATION_CREATE',
    'TAG_CREATE', 'TAG_ATTACH',
    'MEMORY_CREATE', 'MEMORY_UPDATE', 'INBOX_ITEM_CREATE', 'INBOX_ITEM_REVIEW'
  )
);

COMMIT;
