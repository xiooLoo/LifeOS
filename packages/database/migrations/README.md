# SQL Migrations

Reviewed SQL is the source of truth for database schema, constraints, functions and RLS.

## Current migrations

| Batch    | File                          | Purpose                                                                                                                    | Status                        |
| -------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| P4-04-M1 | `0001_iam_schema.sql`         | `iam` schema, 4 enums, 5 tables, constraints, indexes, `updated_at` trigger                                                | Executed on `lifeos_p404_dev` |
| P4-04-M2 | `0002_iam_rls.sql`            | Context helpers, RLS enablement and policies, least-privilege grants for `lifeos_app`                                      | Executed on `lifeos_p404_dev` |
| P4-05-M1 | `0003_iam_credential.sql`     | `iam.credential` (Argon2id PHC hash, OWNER-only trigger, case-insensitive unique login, RLS with no app privileges)        | Executed on `lifeos_p404_dev` |
| P4-05-M2 | `0004_iam_auth_functions.sql` | `lookup_owner_credential`, `resolve_session`, `current_default_workspace_id`, `list_current_workspaces`, `bootstrap_owner`; least-privilege EXECUTE grants | Executed on `lifeos_p404_dev` |
| P4-06-M1 | `0005_core_schema.sql`      | `core` schema: `entry`, `document`, `document_version`, `audit_log`, constraints, indexes, `updated_at` triggers | Executed on `lifeos_p404_dev` |
| P4-06-M2 | `0006_core_rls.sql`         | `core` RLS policies, least-privilege grants for `lifeos_app` (column-level UPDATE on entry/document, append-only `audit_log`, no DELETE) | Executed on `lifeos_p404_dev` |

All files target only the approved local disposable database `lifeos_p404_dev`
(see `docs/engineering/P4-04_GATE_B_REVIEW.md`, `P4-05_GATE_B_REVIEW.md`, `P4-06_TO_P4-09_DELIVERY.md`).
Checksums and execution evidence are recorded in the corresponding Gate D / delivery reports:

- `0005_core_schema.sql` — `6823514b5694ed5953a915294265d82c9c54bc74372bbbe838501ac0d4d96dab`
- `0006_core_rls.sql` — `2d0fdba5f429a34b673042c503f141b7717e80e04700fee58729ff2742c598d1`

## Rules

- SQL migrations are the reviewed source of truth; `drizzle-kit push` is forbidden.
- Never run migrations against a real NAS or production database.
- Every migration is tested against an empty disposable database first.
- Roles (`lifeos_migrator`, `lifeos_app`) are provisioned outside migrations and
  must exist before applying `0002_iam_rls.sql`.
- Application transactions must set `app.principal_id` and `app.workspace_id`
  with `set_config(..., true)` (transaction-local); pool connections must not
  retain identity context after the transaction ends.
- `iam.credential` has no table privileges for `lifeos_app`; credentials and
  sessions are resolved only through the reviewed `SECURITY DEFINER` functions.
- `iam.bootstrap_owner` is executable by `lifeos_migrator` only. The CLI wrapper
  `scripts/bootstrap-owner.mjs` must run in the Mac runtime mirror with a
  migrator connection string supplied via local environment variables.
- The local one-command launcher `scripts/dev/start-local.sh` applies `0005`/`0006`
  only when `core.entry` / the `entry_select` policy is missing, and only against
  the disposable local instance on `127.0.0.1:55432`.
- Destructive changes require an ADR, backup plan, rollback plan and Owner approval.
- Each migration batch requires explicit Owner approval (Gate B) and an approved
  execution window (Gate C) before it is executed.
