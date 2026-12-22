-- P4-04-M2 — IAM row-level security and role privileges
-- Status: DRAFT for Gate B review; NOT YET APPROVED, NOT EXECUTED.
-- Applies only to the Owner-approved local disposable database lifeos_p404_dev.
--
-- Prerequisites:
--   * Roles lifeos_migrator (owns schema/tables/functions) and lifeos_app
--     (non-superuser, non-owner, no BYPASSRLS) already exist.
--   * 0001_iam_schema.sql has been applied by lifeos_migrator.
-- Context:
--   * App transactions set transaction-local settings via
--       select set_config('app.principal_id', $1, true);
--       select set_config('app.workspace_id', $2, true);
--   * RLS is defense in depth, not a substitute for application authorization.

BEGIN;

-- ---------------------------------------------------------------------------
-- Context helpers (fail closed: absent/invalid context yields null or error)
-- ---------------------------------------------------------------------------

CREATE FUNCTION iam.current_principal_id()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(btrim(current_setting('app.principal_id', true)), '')::uuid;
$$;

CREATE FUNCTION iam.current_workspace_id()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(btrim(current_setting('app.workspace_id', true)), '')::uuid;
$$;

-- SECURITY DEFINER helpers run as the migration role (table owner). They read the
-- IAM tables without triggering policy recursion; row visibility stays filtered by
-- the policies that call them. search_path is pinned to pg_catalog.
CREATE FUNCTION iam.is_active_principal(p_principal uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM iam.principal p
    WHERE p.id = p_principal
      AND p.status = 'ACTIVE'
  );
$$;

CREATE FUNCTION iam.is_active_member(p_workspace uuid, p_principal uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM iam.membership m
    JOIN iam.workspace w ON w.id = m.workspace_id
    JOIN iam.principal p ON p.id = m.principal_id
    WHERE m.workspace_id = p_workspace
      AND m.principal_id = p_principal
      AND m.status = 'ACTIVE'
      AND m.revoked_at IS NULL
      AND w.status = 'ACTIVE'
      AND p.status = 'ACTIVE'
  );
$$;

CREATE FUNCTION iam.has_active_context()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT iam.current_principal_id() IS NOT NULL
    AND iam.current_workspace_id() IS NOT NULL
    AND iam.is_active_member(
      iam.current_workspace_id(),
      iam.current_principal_id()
    );
$$;

CREATE FUNCTION iam.is_workspace_owner(p_workspace uuid, p_principal uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM iam.workspace w
    JOIN iam.principal p ON p.id = w.owner_principal_id
    WHERE w.id = p_workspace
      AND w.owner_principal_id = p_principal
      AND w.status = 'ACTIVE'
      AND p.status = 'ACTIVE'
      AND p.principal_type = 'OWNER'
  )
  AND iam.is_active_member(p_workspace, p_principal);
$$;

-- ---------------------------------------------------------------------------
-- Row-level security (default deny when no policy matches)
-- ---------------------------------------------------------------------------

ALTER TABLE iam.principal ENABLE ROW LEVEL SECURITY;
ALTER TABLE iam.workspace ENABLE ROW LEVEL SECURITY;
ALTER TABLE iam.membership ENABLE ROW LEVEL SECURITY;
ALTER TABLE iam.grant ENABLE ROW LEVEL SECURITY;
ALTER TABLE iam.session ENABLE ROW LEVEL SECURITY;

-- principal: self when active; otherwise principals sharing the active workspace context.
CREATE POLICY principal_select ON iam.principal
  FOR SELECT
  USING (
    (
      iam.is_active_principal(iam.current_principal_id())
      AND id = iam.current_principal_id()
    )
    OR (
      iam.has_active_context()
      AND iam.is_active_member(iam.current_workspace_id(), id)
    )
  );

-- principal: only an active workspace owner may add AGENT/INTEGRATION principals.
CREATE POLICY principal_insert ON iam.principal
  FOR INSERT
  WITH CHECK (
    iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
    AND principal_type IN ('AGENT', 'INTEGRATION')
    AND status = 'ACTIVE'
  );

CREATE POLICY principal_update ON iam.principal
  FOR UPDATE
  USING (
    iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
    AND (
      id = iam.current_principal_id()
      OR iam.is_active_member(iam.current_workspace_id(), id)
    )
  )
  WITH CHECK (
    iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
  );

-- workspace: visible only in the active workspace context; rename by its owner.
CREATE POLICY workspace_select ON iam.workspace
  FOR SELECT
  USING (
    id = iam.current_workspace_id()
    AND iam.has_active_context()
  );

CREATE POLICY workspace_update ON iam.workspace
  FOR UPDATE
  USING (iam.is_workspace_owner(id, iam.current_principal_id()))
  WITH CHECK (iam.is_workspace_owner(id, iam.current_principal_id()));

-- membership: members see their own row; workspace owner manages memberships.
CREATE POLICY membership_select ON iam.membership
  FOR SELECT
  USING (
    workspace_id = iam.current_workspace_id()
    AND iam.has_active_context()
    AND (
      principal_id = iam.current_principal_id()
      OR iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
    )
  );

CREATE POLICY membership_insert ON iam.membership
  FOR INSERT
  WITH CHECK (
    iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
    AND workspace_id = iam.current_workspace_id()
    AND status = 'ACTIVE'
    AND revoked_at IS NULL
  );

CREATE POLICY membership_update ON iam.membership
  FOR UPDATE
  USING (
    iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
    AND workspace_id = iam.current_workspace_id()
  )
  WITH CHECK (
    iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
    AND workspace_id = iam.current_workspace_id()
  );

-- grant: principals see their own grants; workspace owner sees and manages all.
CREATE POLICY grant_select ON iam.grant
  FOR SELECT
  USING (
    workspace_id = iam.current_workspace_id()
    AND iam.has_active_context()
    AND (
      principal_id = iam.current_principal_id()
      OR iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
    )
  );

CREATE POLICY grant_insert ON iam.grant
  FOR INSERT
  WITH CHECK (
    iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
    AND workspace_id = iam.current_workspace_id()
  );

CREATE POLICY grant_update ON iam.grant
  FOR UPDATE
  USING (
    iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
    AND workspace_id = iam.current_workspace_id()
  )
  WITH CHECK (
    iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
    AND workspace_id = iam.current_workspace_id()
  );

-- session: each active principal sees and manages only its own sessions.
CREATE POLICY session_select ON iam.session
  FOR SELECT
  USING (
    principal_id = iam.current_principal_id()
    AND iam.is_active_principal(principal_id)
  );

CREATE POLICY session_insert ON iam.session
  FOR INSERT
  WITH CHECK (
    principal_id = iam.current_principal_id()
    AND iam.is_active_principal(principal_id)
  );

CREATE POLICY session_update ON iam.session
  FOR UPDATE
  USING (
    principal_id = iam.current_principal_id()
    AND iam.is_active_principal(principal_id)
  )
  WITH CHECK (
    principal_id = iam.current_principal_id()
    AND iam.is_active_principal(principal_id)
  );

-- ---------------------------------------------------------------------------
-- Privileges for the application role (least privilege, no DELETE anywhere)
-- ---------------------------------------------------------------------------

REVOKE ALL ON SCHEMA iam FROM PUBLIC;
GRANT USAGE ON SCHEMA iam TO lifeos_app;

REVOKE ALL ON ALL TABLES IN SCHEMA iam FROM PUBLIC;

GRANT SELECT ON TABLE
  iam.principal,
  iam.workspace,
  iam.membership,
  iam.grant,
  iam.session
TO lifeos_app;

GRANT INSERT ON TABLE
  iam.principal,
  iam.membership,
  iam.grant,
  iam.session
TO lifeos_app;

-- Column-level UPDATE grants keep identity keys, ownership and expiry immutable
-- for the application role. Workspace status/ownership is managed by the migrator.
GRANT UPDATE (display_name, status) ON TABLE iam.principal TO lifeos_app;
GRANT UPDATE (name) ON TABLE iam.workspace TO lifeos_app;
GRANT UPDATE (role, status, revoked_at) ON TABLE iam.membership TO lifeos_app;
GRANT UPDATE (revoked_at) ON TABLE iam.grant TO lifeos_app;
GRANT UPDATE (last_seen_at, revoked_at) ON TABLE iam.session TO lifeos_app;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA iam FROM PUBLIC;

GRANT EXECUTE ON FUNCTION iam.current_principal_id() TO lifeos_app;
GRANT EXECUTE ON FUNCTION iam.current_workspace_id() TO lifeos_app;
GRANT EXECUTE ON FUNCTION iam.is_active_principal(uuid) TO lifeos_app;
GRANT EXECUTE ON FUNCTION iam.is_active_member(uuid, uuid) TO lifeos_app;
GRANT EXECUTE ON FUNCTION iam.has_active_context() TO lifeos_app;
GRANT EXECUTE ON FUNCTION iam.is_workspace_owner(uuid, uuid) TO lifeos_app;
GRANT EXECUTE ON FUNCTION iam.touch_updated_at() TO lifeos_app;

COMMENT ON FUNCTION iam.current_principal_id() IS
  'Reads transaction-local app.principal_id; null when unset.';

COMMIT;
