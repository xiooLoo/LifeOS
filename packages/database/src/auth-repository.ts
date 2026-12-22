import type { PoolClient } from 'pg';

/**
 * P4-05 authentication data-access helpers.
 *
 * Credential rows are not readable directly by the application role; every
 * credential/session lookup goes through the reviewed SECURITY DEFINER
 * functions from 0004_iam_auth_functions.sql.
 */

export type OwnerCredentialLookup = {
  principalId: string;
  passwordHash: string;
};

export type SessionPrincipalType = 'OWNER' | 'AGENT' | 'INTEGRATION';

export type ResolvedSession = {
  sessionId: string;
  principalId: string;
  expiresAt: Date;
  principalType: SessionPrincipalType;
  displayName: string;
};

export type WorkspaceAccess = {
  workspaceId: string;
  name: string;
  workspaceType: string;
  role: string;
  isOwner: boolean;
};

export type BootstrapOwnerInput = {
  loginName: string;
  passwordHash: string;
  displayName: string;
  workspaceName: string;
  workspaceType?: string;
};

export type BootstrapOwnerResult = {
  principalId: string;
  workspaceId: string;
};

function requireRow<T>(row: T | undefined, message: string): T {
  if (row === undefined) {
    throw new Error(message);
  }
  return row;
}

/** Active OWNER credential lookup by login name (case-insensitive, trimmed). */
export async function lookupOwnerCredential(
  client: PoolClient,
  loginName: string,
): Promise<OwnerCredentialLookup | null> {
  const { rows } = await client.query<OwnerCredentialLookup>(
    `select principal_id as "principalId", password_hash as "passwordHash"
       from iam.lookup_owner_credential($1::text)`,
    [loginName],
  );
  return rows[0] ?? null;
}

/** Resolve an active, non-expired session from its token hash. */
export async function resolveSession(
  client: PoolClient,
  tokenHash: string,
): Promise<ResolvedSession | null> {
  const { rows } = await client.query<ResolvedSession>(
    `select session_id as "sessionId",
            principal_id as "principalId",
            expires_at as "expiresAt",
            principal_type as "principalType",
            display_name as "displayName"
       from iam.resolve_session($1::text)`,
    [tokenHash],
  );
  return rows[0] ?? null;
}

/** Default workspace for the transaction-local identity context (app.principal_id). */
export async function getCurrentDefaultWorkspaceId(client: PoolClient): Promise<string | null> {
  const { rows } = await client.query<{ workspaceId: string | null }>(
    `select iam.current_default_workspace_id() as "workspaceId"`,
  );
  return rows[0]?.workspaceId ?? null;
}

/** Active workspace memberships for the transaction-local identity context. */
export async function listCurrentWorkspaces(client: PoolClient): Promise<WorkspaceAccess[]> {
  const { rows } = await client.query<WorkspaceAccess>(
    `select workspace_id as "workspaceId",
            name,
            workspace_type as "workspaceType",
            role,
            is_owner as "isOwner"
       from iam.list_current_workspaces()`,
  );
  return rows;
}

/**
 * First-run Owner/workspace/credential bootstrap. Must run as lifeos_migrator;
 * lifeos_app is not granted EXECUTE on iam.bootstrap_owner.
 */
export async function bootstrapOwner(
  client: PoolClient,
  input: BootstrapOwnerInput,
): Promise<BootstrapOwnerResult> {
  const { rows } = await client.query<BootstrapOwnerResult>(
    `select principal_id as "principalId", workspace_id as "workspaceId"
       from iam.bootstrap_owner($1::text, $2::text, $3::text, $4::text, $5::text)`,
    [
      input.loginName,
      input.passwordHash,
      input.displayName,
      input.workspaceName,
      input.workspaceType ?? 'PERSONAL',
    ],
  );
  return requireRow(rows[0], 'bootstrap_owner returned no row');
}
