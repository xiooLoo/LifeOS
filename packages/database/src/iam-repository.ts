import { randomUUID } from 'node:crypto';
import type { Pool, QueryResultRow, PoolClient } from 'pg';

/**
 * Minimal IAM data-access layer for P4-04.
 *
 * All functions take a transaction client. RLS applies to every query; callers must
 * set the transaction-local identity context via `withIdentityTransaction` (or
 * `setIdentityContext` inside their own transaction). Privileged bootstrap/fixture
 * work belongs to the migration role, not this module.
 */

export type PrincipalType = 'OWNER' | 'AGENT' | 'INTEGRATION';
export type Status = 'ACTIVE' | 'DISABLED';
export type GrantEffect = 'ALLOW' | 'DENY';
export type GrantAction = 'READ' | 'CREATE' | 'UPDATE' | 'DELETE' | 'EXPORT';

export type IdentityContext = {
  principalId: string;
  workspaceId?: string;
};

export type PrincipalRecord = {
  id: string;
  principalType: PrincipalType;
  displayName: string;
  status: Status;
  createdAt: Date;
  updatedAt: Date;
};

export type WorkspaceRecord = {
  id: string;
  ownerPrincipalId: string;
  name: string;
  workspaceType: string;
  status: Status;
  createdAt: Date;
};

export type MembershipRecord = {
  workspaceId: string;
  principalId: string;
  role: string;
  status: Status;
  createdAt: Date;
  revokedAt: Date | null;
};

export type GrantRecord = {
  id: string;
  workspaceId: string;
  principalId: string;
  resourceType: string;
  resourceId: string;
  effect: GrantEffect;
  actions: GrantAction[];
  purpose: string;
  maxSensitivity: number;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
};

export type SessionRecord = {
  id: string;
  principalId: string;
  tokenHash: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  lastSeenAt: Date | null;
  ipHash: string | null;
};

const PRINCIPAL_COLUMNS = `
  id,
  principal_type AS "principalType",
  display_name AS "displayName",
  status,
  created_at AS "createdAt",
  updated_at AS "updatedAt"
`;

const WORKSPACE_COLUMNS = `
  id,
  owner_principal_id AS "ownerPrincipalId",
  name,
  workspace_type AS "workspaceType",
  status,
  created_at AS "createdAt"
`;

const MEMBERSHIP_COLUMNS = `
  workspace_id AS "workspaceId",
  principal_id AS "principalId",
  role,
  status,
  created_at AS "createdAt",
  revoked_at AS "revokedAt"
`;

const GRANT_COLUMNS = `
  id,
  workspace_id AS "workspaceId",
  principal_id AS "principalId",
  resource_type AS "resourceType",
  resource_id AS "resourceId",
  effect,
  actions::text[] AS actions,
  purpose,
  max_sensitivity AS "maxSensitivity",
  created_at AS "createdAt",
  expires_at AS "expiresAt",
  revoked_at AS "revokedAt"
`;

const SESSION_COLUMNS = `
  id,
  principal_id AS "principalId",
  token_hash AS "tokenHash",
  created_at AS "createdAt",
  expires_at AS "expiresAt",
  revoked_at AS "revokedAt",
  last_seen_at AS "lastSeenAt",
  ip_hash AS "ipHash"
`;

function requireRow<T extends QueryResultRow>(rows: readonly T[], message: string): T {
  const row = rows[0];
  if (!row) {
    throw new Error(message);
  }
  return row;
}

export async function setIdentityContext(
  client: PoolClient,
  context: IdentityContext,
): Promise<void> {
  await client.query("select set_config('app.principal_id', $1, true)", [context.principalId]);
  await client.query("select set_config('app.workspace_id', $1, true)", [
    context.workspaceId ?? '',
  ]);
}

export async function withTransaction<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (error) {
    try {
      await client.query('rollback');
    } catch {
      // Preserve the original error.
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function withIdentityTransaction<T>(
  pool: Pool,
  context: IdentityContext,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  return withTransaction(pool, async (client) => {
    await setIdentityContext(client, context);
    return fn(client);
  });
}

// ---------------------------------------------------------------------------
// Principals
// ---------------------------------------------------------------------------

export type CreatedPrincipal = Pick<
  PrincipalRecord,
  'id' | 'principalType' | 'displayName' | 'status'
>;

export async function createPrincipal(
  client: PoolClient,
  input: { principalType: PrincipalType; displayName: string; status?: Status },
): Promise<CreatedPrincipal> {
  // A newly inserted principal is not yet a workspace member, so SELECT/RETURNING
  // is intentionally not used: RLS hides it until a membership row exists.
  const id = randomUUID();
  const status = input.status ?? 'ACTIVE';
  await client.query(
    `insert into iam.principal (id, principal_type, display_name, status)
     values ($1::uuid, $2::iam.principal_type, $3, $4::iam.status)`,
    [id, input.principalType, input.displayName, status],
  );
  return {
    id,
    principalType: input.principalType,
    displayName: input.displayName,
    status,
  };
}

export async function findPrincipalById(
  client: PoolClient,
  principalId: string,
): Promise<PrincipalRecord | null> {
  const { rows } = await client.query<PrincipalRecord>(
    `select ${PRINCIPAL_COLUMNS} from iam.principal where id = $1::uuid`,
    [principalId],
  );
  return rows[0] ?? null;
}

export async function renamePrincipal(
  client: PoolClient,
  principalId: string,
  displayName: string,
): Promise<PrincipalRecord | null> {
  const { rows } = await client.query<PrincipalRecord>(
    `update iam.principal
        set display_name = $2
      where id = $1::uuid
      returning ${PRINCIPAL_COLUMNS}`,
    [principalId, displayName],
  );
  return rows[0] ?? null;
}

export async function setPrincipalStatus(
  client: PoolClient,
  principalId: string,
  status: Status,
): Promise<PrincipalRecord | null> {
  const { rows } = await client.query<PrincipalRecord>(
    `update iam.principal
        set status = $2::iam.status
      where id = $1::uuid
      returning ${PRINCIPAL_COLUMNS}`,
    [principalId, status],
  );
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Workspaces
// ---------------------------------------------------------------------------

export async function findWorkspaceById(
  client: PoolClient,
  workspaceId: string,
): Promise<WorkspaceRecord | null> {
  const { rows } = await client.query<WorkspaceRecord>(
    `select ${WORKSPACE_COLUMNS} from iam.workspace where id = $1::uuid`,
    [workspaceId],
  );
  return rows[0] ?? null;
}

export async function renameWorkspace(
  client: PoolClient,
  workspaceId: string,
  name: string,
): Promise<WorkspaceRecord | null> {
  const { rows } = await client.query<WorkspaceRecord>(
    `update iam.workspace
        set name = $2
      where id = $1::uuid
      returning ${WORKSPACE_COLUMNS}`,
    [workspaceId, name],
  );
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Memberships
// ---------------------------------------------------------------------------

export async function createMembership(
  client: PoolClient,
  input: { workspaceId: string; principalId: string; role: string },
): Promise<MembershipRecord> {
  const { rows } = await client.query<MembershipRecord>(
    `insert into iam.membership (workspace_id, principal_id, role, status)
     values ($1::uuid, $2::uuid, $3, 'ACTIVE')
     returning ${MEMBERSHIP_COLUMNS}`,
    [input.workspaceId, input.principalId, input.role],
  );
  return requireRow(rows, 'membership insert returned no row');
}

export async function findMembership(
  client: PoolClient,
  workspaceId: string,
  principalId: string,
): Promise<MembershipRecord | null> {
  const { rows } = await client.query<MembershipRecord>(
    `select ${MEMBERSHIP_COLUMNS}
       from iam.membership
      where workspace_id = $1::uuid and principal_id = $2::uuid`,
    [workspaceId, principalId],
  );
  return rows[0] ?? null;
}

export async function listMemberships(
  client: PoolClient,
  workspaceId: string,
): Promise<MembershipRecord[]> {
  const { rows } = await client.query<MembershipRecord>(
    `select ${MEMBERSHIP_COLUMNS}
       from iam.membership
      where workspace_id = $1::uuid
      order by created_at, principal_id`,
    [workspaceId],
  );
  return rows;
}

export async function updateMembershipRole(
  client: PoolClient,
  workspaceId: string,
  principalId: string,
  role: string,
): Promise<MembershipRecord | null> {
  const { rows } = await client.query<MembershipRecord>(
    `update iam.membership
        set role = $3
      where workspace_id = $1::uuid and principal_id = $2::uuid
      returning ${MEMBERSHIP_COLUMNS}`,
    [workspaceId, principalId, role],
  );
  return rows[0] ?? null;
}

export async function revokeMembership(
  client: PoolClient,
  workspaceId: string,
  principalId: string,
  revokedAt: Date = new Date(),
): Promise<MembershipRecord | null> {
  const { rows } = await client.query<MembershipRecord>(
    `update iam.membership
        set status = 'DISABLED', revoked_at = greatest($3::timestamptz, created_at)
      where workspace_id = $1::uuid and principal_id = $2::uuid
      returning ${MEMBERSHIP_COLUMNS}`,
    [workspaceId, principalId, revokedAt],
  );
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Grants
// ---------------------------------------------------------------------------

export async function createGrant(
  client: PoolClient,
  input: {
    workspaceId: string;
    principalId: string;
    resourceType: string;
    resourceId: string;
    effect: GrantEffect;
    actions: readonly GrantAction[];
    purpose: string;
    maxSensitivity: number;
    expiresAt: Date;
  },
): Promise<GrantRecord> {
  const { rows } = await client.query<GrantRecord>(
    `insert into iam.grant (
       workspace_id, principal_id, resource_type, resource_id,
       effect, actions, purpose, max_sensitivity, expires_at
     )
     values (
       $1::uuid, $2::uuid, $3, $4::uuid,
       $5::iam.grant_effect, $6::iam.action[], $7, $8::smallint, $9::timestamptz
     )
     returning ${GRANT_COLUMNS}`,
    [
      input.workspaceId,
      input.principalId,
      input.resourceType,
      input.resourceId,
      input.effect,
      [...input.actions],
      input.purpose,
      input.maxSensitivity,
      input.expiresAt,
    ],
  );
  return requireRow(rows, 'grant insert returned no row');
}

export async function findGrantById(
  client: PoolClient,
  grantId: string,
): Promise<GrantRecord | null> {
  const { rows } = await client.query<GrantRecord>(
    `select ${GRANT_COLUMNS} from iam.grant where id = $1::uuid`,
    [grantId],
  );
  return rows[0] ?? null;
}

export async function listGrants(client: PoolClient, workspaceId: string): Promise<GrantRecord[]> {
  const { rows } = await client.query<GrantRecord>(
    `select ${GRANT_COLUMNS}
       from iam.grant
      where workspace_id = $1::uuid
      order by created_at, id`,
    [workspaceId],
  );
  return rows;
}

export async function revokeGrant(
  client: PoolClient,
  grantId: string,
  revokedAt: Date = new Date(),
): Promise<GrantRecord | null> {
  const { rows } = await client.query<GrantRecord>(
    `update iam.grant
        set revoked_at = greatest($2::timestamptz, created_at)
      where id = $1::uuid
      returning ${GRANT_COLUMNS}`,
    [grantId, revokedAt],
  );
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

export async function createSession(
  client: PoolClient,
  input: {
    principalId: string;
    tokenHash: string;
    expiresAt: Date;
    ipHash?: string | null;
  },
): Promise<SessionRecord> {
  const { rows } = await client.query<SessionRecord>(
    `insert into iam.session (principal_id, token_hash, expires_at, ip_hash)
     values ($1::uuid, $2, $3::timestamptz, $4)
     returning ${SESSION_COLUMNS}`,
    [input.principalId, input.tokenHash, input.expiresAt, input.ipHash ?? null],
  );
  return requireRow(rows, 'session insert returned no row');
}

export async function findSessionById(
  client: PoolClient,
  sessionId: string,
): Promise<SessionRecord | null> {
  const { rows } = await client.query<SessionRecord>(
    `select ${SESSION_COLUMNS} from iam.session where id = $1::uuid`,
    [sessionId],
  );
  return rows[0] ?? null;
}

export async function listSessions(client: PoolClient): Promise<SessionRecord[]> {
  const { rows } = await client.query<SessionRecord>(
    `select ${SESSION_COLUMNS} from iam.session order by created_at, id`,
  );
  return rows;
}

export async function touchSession(
  client: PoolClient,
  sessionId: string,
  lastSeenAt: Date = new Date(),
): Promise<SessionRecord | null> {
  const { rows } = await client.query<SessionRecord>(
    `update iam.session
        set last_seen_at = greatest($2::timestamptz, created_at)
      where id = $1::uuid
      returning ${SESSION_COLUMNS}`,
    [sessionId, lastSeenAt],
  );
  return rows[0] ?? null;
}

export async function revokeSession(
  client: PoolClient,
  sessionId: string,
  revokedAt: Date = new Date(),
): Promise<SessionRecord | null> {
  const { rows } = await client.query<SessionRecord>(
    `update iam.session
        set revoked_at = greatest($2::timestamptz, created_at)
      where id = $1::uuid
      returning ${SESSION_COLUMNS}`,
    [sessionId, revokedAt],
  );
  return rows[0] ?? null;
}
