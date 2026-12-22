-- P4-05-M1 — IAM owner credentials
-- Status: approved for P4-05 (Gate B, 2026-12-22); applied only to the local
--         disposable database lifeos_p404_dev.
--
-- Scope: adds iam.credential for the single OWNER login (Argon2id PHC hash only).
-- Design:
--   * Exactly one credential per principal (principal_id PK); only OWNER principals
--     may own credentials (enforced by trigger).
--   * login_name is unique case-insensitively and stored trimmed.
--   * password_hash must be a PHC-format Argon2id v19 string; plaintext or other
--     KDF formats are rejected by a CHECK constraint.
--   * RLS is enabled with no policies and the application role receives no table
--     privileges; the app reads credentials only through the reviewed SECURITY
--     DEFINER lookup function in 0004_iam_auth_functions.sql.
-- Prerequisites: 0001_iam_schema.sql and 0002_iam_rls.sql already applied; roles
--                lifeos_migrator (owner) and lifeos_app exist.

BEGIN;

CREATE TABLE iam.credential (
  principal_id uuid PRIMARY KEY,
  login_name text NOT NULL,
  password_hash text NOT NULL,
  password_updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT credential_principal_fk FOREIGN KEY (principal_id)
    REFERENCES iam.principal (id) ON DELETE RESTRICT,
  CONSTRAINT credential_login_name_present CHECK (btrim(login_name) <> ''),
  CONSTRAINT credential_login_name_trimmed CHECK (login_name = btrim(login_name)),
  CONSTRAINT credential_login_name_length CHECK (char_length(login_name) BETWEEN 1 AND 100),
  CONSTRAINT credential_password_hash_format CHECK (
    password_hash ~ '^\$argon2id\$v=19\$m=[0-9]{1,7},t=[0-9]{1,3},p=[0-9]{1,2}\$[A-Za-z0-9+/]{16,64}\$[A-Za-z0-9+/]{32,64}$'
  ),
  CONSTRAINT credential_created_order CHECK (password_updated_at >= created_at),
  CONSTRAINT credential_updated_at_order CHECK (updated_at >= created_at)
);

CREATE UNIQUE INDEX credential_login_name_lower_unique
  ON iam.credential (lower(login_name));

-- V0.1 login is Owner-only: reject credentials attached to AGENT/INTEGRATION principals.
CREATE FUNCTION iam.enforce_owner_credential()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM iam.principal p
    WHERE p.id = NEW.principal_id
      AND p.principal_type = 'OWNER'
  ) THEN
    RAISE EXCEPTION 'credential principal must be an OWNER'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER credential_require_owner
  BEFORE INSERT OR UPDATE ON iam.credential
  FOR EACH ROW
  EXECUTE FUNCTION iam.enforce_owner_credential();

CREATE TRIGGER credential_touch_updated_at
  BEFORE UPDATE ON iam.credential
  FOR EACH ROW
  EXECUTE FUNCTION iam.touch_updated_at();

-- Defense in depth: RLS enabled with no policies; the application role has no
-- table privileges and can only call the controlled functions from 0004.
ALTER TABLE iam.credential ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE iam.credential FROM PUBLIC;
REVOKE ALL ON TABLE iam.credential FROM lifeos_app;
REVOKE ALL ON FUNCTION iam.enforce_owner_credential() FROM PUBLIC;

COMMENT ON TABLE iam.credential IS
  'Owner login credential: Argon2id PHC hash only; no plaintext passwords. Migrator-managed.';
COMMENT ON COLUMN iam.credential.login_name IS
  'Owner login identifier; trimmed and unique case-insensitively.';
COMMENT ON COLUMN iam.credential.password_hash IS
  'Argon2id v19 PHC string ($argon2id$v=19$m=...,t=...,p=...$salt$tag); never plaintext.';

COMMIT;
