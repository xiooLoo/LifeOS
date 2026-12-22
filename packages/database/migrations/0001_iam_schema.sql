-- P4-04-M1 — IAM schema foundation
-- Status: DRAFT for Gate B review; NOT YET APPROVED, NOT EXECUTED.
-- Applies only to the Owner-approved local disposable database lifeos_p404_dev.
--
-- Scope: iam.principal, iam.workspace, iam.membership, iam.grant, iam.session
-- Source of truth for schema changes is this reviewed SQL, not drizzle-kit push.
-- Prerequisites: database exists, migration role owns it; roles are provisioned
-- separately (see docs/engineering/P4-04_GATE_B_REVIEW.md). No roles are created here.

BEGIN;

CREATE SCHEMA IF NOT EXISTS iam;

CREATE TYPE iam.principal_type AS ENUM ('OWNER', 'AGENT', 'INTEGRATION');
CREATE TYPE iam.status AS ENUM ('ACTIVE', 'DISABLED');
CREATE TYPE iam.grant_effect AS ENUM ('ALLOW', 'DENY');
CREATE TYPE iam.action AS ENUM ('READ', 'CREATE', 'UPDATE', 'DELETE', 'EXPORT');

-- Identity principals. Exactly one active OWNER is allowed by the partial unique index.
CREATE TABLE iam.principal (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  principal_type iam.principal_type NOT NULL,
  display_name text NOT NULL,
  status iam.status NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT principal_display_name_present CHECK (btrim(display_name) <> ''),
  CONSTRAINT principal_updated_at_order CHECK (updated_at >= created_at)
);

CREATE UNIQUE INDEX principal_single_active_owner
  ON iam.principal (principal_type)
  WHERE principal_type = 'OWNER' AND status = 'ACTIVE';

-- Workspaces always belong to an OWNER principal (ownership type is enforced by
-- the application layer and bootstrap seed; a CHECK cannot span tables).
CREATE TABLE iam.workspace (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_principal_id uuid NOT NULL,
  name text NOT NULL,
  workspace_type text NOT NULL,
  status iam.status NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workspace_owner_fk FOREIGN KEY (owner_principal_id)
    REFERENCES iam.principal (id) ON DELETE RESTRICT,
  CONSTRAINT workspace_name_present CHECK (btrim(name) <> ''),
  CONSTRAINT workspace_type_present CHECK (btrim(workspace_type) <> '')
);

CREATE INDEX workspace_owner_idx ON iam.workspace (owner_principal_id);

-- Membership links a principal to a workspace. Revocation is explicit and consistent.
CREATE TABLE iam.membership (
  workspace_id uuid NOT NULL,
  principal_id uuid NOT NULL,
  role text NOT NULL,
  status iam.status NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  CONSTRAINT membership_pk PRIMARY KEY (workspace_id, principal_id),
  CONSTRAINT membership_workspace_fk FOREIGN KEY (workspace_id)
    REFERENCES iam.workspace (id) ON DELETE RESTRICT,
  CONSTRAINT membership_principal_fk FOREIGN KEY (principal_id)
    REFERENCES iam.principal (id) ON DELETE RESTRICT,
  CONSTRAINT membership_role_present CHECK (btrim(role) <> ''),
  CONSTRAINT membership_revocation_consistent CHECK (
    (status = 'ACTIVE' AND revoked_at IS NULL)
    OR (status = 'DISABLED' AND revoked_at IS NOT NULL)
  ),
  CONSTRAINT membership_revoked_after_created CHECK (
    revoked_at IS NULL OR revoked_at >= created_at
  )
);

CREATE INDEX membership_principal_idx ON iam.membership (principal_id);

-- Resource-scoped grants. Default deny; DENY rules win in application policy.
-- max_sensitivity covers S0..S3 only: S4 never enters ordinary storage or AI context.
CREATE TABLE iam.grant (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  principal_id uuid NOT NULL,
  resource_type text NOT NULL,
  resource_id uuid NOT NULL,
  effect iam.grant_effect NOT NULL,
  actions iam.action[] NOT NULL,
  purpose text NOT NULL,
  max_sensitivity smallint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CONSTRAINT grant_membership_fk FOREIGN KEY (workspace_id, principal_id)
    REFERENCES iam.membership (workspace_id, principal_id) ON DELETE RESTRICT,
  CONSTRAINT grant_resource_type_present CHECK (btrim(resource_type) <> ''),
  CONSTRAINT grant_actions_present CHECK (cardinality(actions) > 0),
  CONSTRAINT grant_purpose_present CHECK (btrim(purpose) <> ''),
  CONSTRAINT grant_max_sensitivity_range CHECK (max_sensitivity BETWEEN 0 AND 3),
  CONSTRAINT grant_expires_after_created CHECK (expires_at > created_at),
  CONSTRAINT grant_revoked_after_created CHECK (
    revoked_at IS NULL OR revoked_at >= created_at
  )
);

CREATE INDEX grant_lookup
  ON iam.grant (workspace_id, principal_id, resource_type, resource_id);

-- Opaque sessions. token_hash stores only a hash of the random token, never plaintext.
-- Approaches such as Argon2id credentials are outside this migration (see Gate B review).
CREATE TABLE iam.session (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  principal_id uuid NOT NULL,
  token_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_seen_at timestamptz,
  ip_hash text,
  CONSTRAINT session_principal_fk FOREIGN KEY (principal_id)
    REFERENCES iam.principal (id) ON DELETE RESTRICT,
  CONSTRAINT session_token_hash_unique UNIQUE (token_hash),
  CONSTRAINT session_token_hash_present CHECK (btrim(token_hash) <> ''),
  CONSTRAINT session_token_hash_length CHECK (char_length(token_hash) >= 32),
  CONSTRAINT session_expires_after_created CHECK (expires_at > created_at),
  CONSTRAINT session_revoked_after_created CHECK (
    revoked_at IS NULL OR revoked_at >= created_at
  ),
  CONSTRAINT session_last_seen_after_created CHECK (
    last_seen_at IS NULL OR last_seen_at >= created_at
  ),
  CONSTRAINT session_ip_hash_present CHECK (
    ip_hash IS NULL OR btrim(ip_hash) <> ''
  )
);

CREATE INDEX session_principal_idx ON iam.session (principal_id);

CREATE FUNCTION iam.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER principal_touch_updated_at
  BEFORE UPDATE ON iam.principal
  FOR EACH ROW
  EXECUTE FUNCTION iam.touch_updated_at();

COMMENT ON TABLE iam.principal IS
  'LifeOS principals: OWNER is the single root authority; AGENT/INTEGRATION are least-privilege actors.';
COMMENT ON TABLE iam.membership IS
  'Workspace membership; revocation is explicit (DISABLED + revoked_at).';
COMMENT ON TABLE iam.grant IS
  'Resource-scoped grants; application checks principal, workspace, action, purpose, sensitivity and expiry. Default deny, DENY wins.';
COMMENT ON COLUMN iam.grant.max_sensitivity IS
  'Maximum sensitivity level covered by the grant (S0..S3). S4 is never accessible.';
COMMENT ON TABLE iam.session IS
  'Opaque sessions; token_hash holds a hash only, never the plaintext token.';

COMMIT;
