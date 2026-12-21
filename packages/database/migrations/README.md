# SQL Migrations

No database migration is included or applied in the skeleton.

Rules:
- SQL migrations are the reviewed source of truth.
- Never run migrations against a real NAS database without explicit approval.
- Every migration must be tested against an empty disposable database.
- Destructive changes require an ADR, backup plan, rollback plan and Owner approval.
