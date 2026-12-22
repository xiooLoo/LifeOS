-- P4-05-M2 — IAM authentication helper functions and least-privilege grants
-- Status: approved for P4-05 (Gate B, 2026-12-22); applied only to the local
--         disposable database lifeos_p404_dev.
--
-- Design:
--   * SECURITY DEFINER functions run as lifeos_migrator (table owner) so they can
--     read IAM tables without recursive RLS evaluation; search_path is pinned to
--     pg_catalog and every object reference is schema-qualified.
--   * Session- and principal-scoped helpers derive identity exclusively from the
--     transaction-local GUC app.principal_id via iam.current_principal_id().
--   * iam.bootstrap_owner is executable by lifeos_migrator only (never lifeos_app).
-- Prerequisites: 0001, 0002 and 0003 applied.

BEGIN;

-- Resolve an active OWNER credential by login name (case-insensitive, trimmed input).
CREATE FUNCTION iam.lookup_owner_credential(p_login_name text)
RETURNS TABLE (principal_id uuid, password_hash text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT c.principal_id, c.password_hash
  FROM iam.credential c
  JOIN iam.principal p ON p.id = c.principal_id
  WHERE p_login_name IS NOT NULL
    AND btrim(p_login_name) <> ''
    AND lower(c.login_name) = lower(btrim(p_login_name))
    AND p.principal_type = 'OWNER'
    AND p.status = 'ACTIVE'
  LIMIT 1;
$$;

-- Resolve an active, non-expired session by token hash. Only active principals match.
CREATE FUNCTION iam.resolve_session(p_token_hash text)
RETURNS TABLE (
  session_id uuid,
  principal_id uuid,
  expires_at timestamptz,
  principal_type iam.principal_type,
  display_name text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT s.id, s.principal_id, s.expires_at, p.principal_type, p.display_name
  FROM iam.session s
  JOIN iam.principal p ON p.id = s.principal_id
  WHERE p_token_hash IS NOT NULL
    AND char_length(p_token_hash) = 64
    AND s.token_hash = p_token_hash
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND p.status = 'ACTIVE'
  LIMIT 1;
$$;

-- Default workspace for the current identity context: prefer the workspace the
-- principal owns, then earliest created active workspace.
CREATE FUNCTION iam.current_default_workspace_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT w.id
  FROM iam.membership m
  JOIN iam.workspace w ON w.id = m.workspace_id
  JOIN iam.principal p ON p.id = m.principal_id
  WHERE m.principal_id = iam.current_principal_id()
    AND m.status = 'ACTIVE'
    AND m.revoked_at IS NULL
    AND w.status = 'ACTIVE'
    AND p.status = 'ACTIVE'
  ORDER BY (w.owner_principal_id = m.principal_id) DESC, w.created_at, w.id
  LIMIT 1;
$$;

-- Active workspaces visible to the current identity context.
CREATE FUNCTION iam.list_current_workspaces()
RETURNS TABLE (
  workspace_id uuid,
  name text,
  workspace_type text,
  role text,
  is_owner boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT w.id, w.name, w.workspace_type, m.role, (w.owner_principal_id = m.principal_id)
  FROM iam.membership m
  JOIN iam.workspace w ON w.id = m.workspace_id
  JOIN iam.principal p ON p.id = m.principal_id
  WHERE m.principal_id = iam.current_principal_id()
    AND m.status = 'ACTIVE'
    AND m.revoked_at IS NULL
    AND w.status = 'ACTIVE'
    AND p.status = 'ACTIVE'
  ORDER BY w.created_at, w.id;
$$;

-- Controlled first-run bootstrap: creates the single OWNER principal, its default
-- workspace, the OWNER membership and the Argon2id credential atomically.
-- Executable by the migration role only; the application role is not granted this.
CREATE FUNCTION iam.bootstrap_owner(
  p_login_name text,
  p_password_hash text,
  p_display_name text,
  p_workspace_name text,
  p_workspace_type text DEFAULT 'PERSONAL'
)
RETURNS TABLE (principal_id uuid, workspace_id uuid)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_login text := btrim(coalesce(p_login_name, ''));
  v_display text := btrim(coalesce(p_display_name, ''));
  v_workspace text := btrim(coalesce(p_workspace_name, ''));
  v_type text := btrim(coalesce(p_workspace_type, 'PERSONAL'));
  v_principal uuid;
  v_workspace_id uuid;
BEGIN
  IF v_login = '' OR char_length(v_login) > 100 THEN
    RAISE EXCEPTION 'invalid bootstrap login name' USING ERRCODE = 'check_violation';
  END IF;
  IF v_display = '' OR v_workspace = '' OR v_type = '' THEN
    RAISE EXCEPTION 'invalid bootstrap input' USING ERRCODE = 'check_violation';
  END IF;
  IF p_password_hash IS NULL OR p_password_hash !~ '^\$argon2id\$v=19\$m=[0-9]{1,7},t=[0-9]{1,3},p=[0-9]{1,2}\$[A-Za-z0-9+/]{16,64}\$[A-Za-z0-9+/]{32,64}$' THEN
    RAISE EXCEPTION 'invalid bootstrap password hash' USING ERRCODE = 'check_violation';
  END IF;

  IF EXISTS (SELECT 1 FROM iam.principal WHERE principal_type = 'OWNER') THEN
    RAISE EXCEPTION 'an OWNER principal already exists' USING ERRCODE = 'unique_violation';
  END IF;

  INSERT INTO iam.principal (principal_type, display_name, status)
  VALUES ('OWNER', v_display, 'ACTIVE')
  RETURNING id INTO v_principal;

  INSERT INTO iam.workspace (owner_principal_id, name, workspace_type, status)
  VALUES (v_principal, v_workspace, v_type, 'ACTIVE')
  RETURNING id INTO v_workspace_id;

  INSERT INTO iam.membership (workspace_id, principal_id, role, status)
  VALUES (v_workspace_id, v_principal, 'OWNER', 'ACTIVE');

  INSERT INTO iam.credential (principal_id, login_name, password_hash)
  VALUES (v_principal, v_login, p_password_hash);

  RETURN QUERY SELECT v_principal, v_workspace_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- Least-privilege grants
-- ---------------------------------------------------------------------------

REVOKE ALL ON FUNCTION iam.lookup_owner_credential(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION iam.resolve_session(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION iam.current_default_workspace_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION iam.list_current_workspaces() FROM PUBLIC;
REVOKE ALL ON FUNCTION iam.bootstrap_owner(text, text, text, text, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION iam.lookup_owner_credential(text) TO lifeos_app;
GRANT EXECUTE ON FUNCTION iam.resolve_session(text) TO lifeos_app;
GRANT EXECUTE ON FUNCTION iam.current_default_workspace_id() TO lifeos_app;
GRANT EXECUTE ON FUNCTION iam.list_current_workspaces() TO lifeos_app;

COMMENT ON FUNCTION iam.lookup_owner_credential(text) IS
  'Returns the active OWNER credential row for a login name; app role executes via definer.';
COMMENT ON FUNCTION iam.resolve_session(text) IS
  'Resolves an active non-expired session from a SHA-256 token hash.';
COMMENT ON FUNCTION iam.current_default_workspace_id() IS
  'Default active workspace for current_principal_id(); null without active context.';
COMMENT ON FUNCTION iam.list_current_workspaces() IS
  'Active workspace memberships for current_principal_id().';
COMMENT ON FUNCTION iam.bootstrap_owner(text, text, text, text, text) IS
  'First-run Owner/workspace/credential bootstrap; executable by lifeos_migrator only.';

COMMIT;
