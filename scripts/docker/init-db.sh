#!/usr/bin/env bash
# One-shot database initialization for the local Docker deployment.
# Runs inside the `lifeos-db-init` container as the `postgres` OS user.
#
# 1. Ensures the least-privilege `lifeos_app` login role exists with the
#    password supplied via LIFEOS_APP_DB_PASSWORD.
# 2. Applies the reviewed SQL migrations (0001-0006) when their schema objects
#    are missing. Each migration is a no-op on an already initialized volume.
set -euo pipefail

: "${PGHOST:?PGHOST is required}"
: "${PGPORT:=5432}"
: "${PGUSER:=lifeos_migrator}"
: "${PGDATABASE:=lifeos}"
: "${LIFEOS_APP_DB_PASSWORD:?LIFEOS_APP_DB_PASSWORD is required}"

PSQL=(psql -X -q -v ON_ERROR_STOP=1 --no-psqlrc)

app_role_exists="$("${PSQL[@]}" -tAc "select 1 from pg_roles where rolname = 'lifeos_app'")"
if [ "$app_role_exists" != "1" ]; then
  echo "[db-init] creating role lifeos_app"
  "${PSQL[@]}" -v app_pw="$LIFEOS_APP_DB_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE lifeos_app LOGIN PASSWORD %L', :'app_pw') \gexec
SQL
else
  "${PSQL[@]}" -v app_pw="$LIFEOS_APP_DB_PASSWORD" <<'SQL'
SELECT format('ALTER ROLE lifeos_app WITH LOGIN PASSWORD %L', :'app_pw') \gexec
SQL
fi

"${PSQL[@]}" <<'SQL'
SELECT format('GRANT CONNECT, TEMPORARY ON DATABASE %I TO lifeos_app', current_database()) \gexec
SQL

apply_migration() {
  local check_sql="$1"
  local file="$2"
  local label="$3"
  local present
  present="$("${PSQL[@]}" -tAc "$check_sql")"
  if [ "$present" = "t" ]; then
    echo "[db-init] ${label} already applied"
  else
    echo "[db-init] applying ${file}"
    "${PSQL[@]}" -f "/migrations/${file}" >/dev/null
  fi
}

apply_migration "select to_regclass('iam.principal') is not null" \
  0001_iam_schema.sql "iam schema (0001)"
apply_migration "select exists (select 1 from pg_policies where schemaname = 'iam' and policyname = 'principal_select')" \
  0002_iam_rls.sql "iam rls (0002)"
apply_migration "select to_regclass('iam.credential') is not null" \
  0003_iam_credential.sql "iam credential (0003)"
apply_migration "select exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'iam' and p.proname = 'bootstrap_owner')" \
  0004_iam_auth_functions.sql "iam auth functions (0004)"
apply_migration "select to_regclass('core.entry') is not null" \
  0005_core_schema.sql "core schema (0005)"
apply_migration "select exists (select 1 from pg_policies where schemaname = 'core' and policyname = 'entry_select')" \
  0006_core_rls.sql "core rls (0006)"

echo "[db-init] database initialization complete"
