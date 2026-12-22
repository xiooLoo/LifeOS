import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import {
  createGrant,
  createMembership,
  createPrincipal,
  createSession,
  findGrantById,
  findMembership,
  findPrincipalById,
  findSessionById,
  findWorkspaceById,
  listGrants,
  listMemberships,
  listSessions,
  renamePrincipal,
  renameWorkspace,
  revokeGrant,
  revokeMembership,
  revokeSession,
  setPrincipalStatus,
  touchSession,
  updateMembershipRole,
  withIdentityTransaction,
  withTransaction,
} from '../../packages/database/src/iam-repository.ts';

const APP_URL = process.env.LIFEOS_TEST_APP_URL;
const MIGRATOR_URL = process.env.LIFEOS_TEST_MIGRATOR_URL;

if (!APP_URL || !MIGRATOR_URL) {
  throw new Error(
    'LIFEOS_TEST_APP_URL and LIFEOS_TEST_MIGRATOR_URL are required for integration tests.',
  );
}

const appPool = new Pool({
  connectionString: APP_URL,
  max: 4,
  application_name: 'lifeos_p404_app_tests',
});
const migratorPool = new Pool({
  connectionString: MIGRATOR_URL,
  max: 4,
  application_name: 'lifeos_p404_migrator_tests',
});

afterAll(async () => {
  await appPool.end();
  await migratorPool.end();
});

const OWNER_ID = '00000000-0000-4000-8000-000000000001';
const AGENT_A_ID = '00000000-0000-4000-8000-000000000002';
const AGENT_B_ID = '00000000-0000-4000-8000-000000000003';
const DISABLED_AGENT_ID = '00000000-0000-4000-8000-000000000004';
const WORKSPACE_A_ID = '00000000-0000-4000-8000-000000000101';
const WORKSPACE_B_ID = '00000000-0000-4000-8000-000000000102';
const WORKSPACE_DISABLED_ID = '00000000-0000-4000-8000-000000000103';
const GRANT_A_ID = '00000000-0000-4000-8000-000000000201';
const GRANT_B_ID = '00000000-0000-4000-8000-000000000202';
const EVENT_ID = '00000000-0000-4000-8000-000000000301';
const SESSION_OWNER_ID = '00000000-0000-4000-8000-000000000401';
const SESSION_A_ID = '00000000-0000-4000-8000-000000000402';
const SESSION_B_ID = '00000000-0000-4000-8000-000000000403';

const TOKEN_OWNER = 'a'.repeat(64);
const TOKEN_A = 'b'.repeat(64);
const TOKEN_B = 'c'.repeat(64);

const OWNER_CONTEXT = { principalId: OWNER_ID, workspaceId: WORKSPACE_A_ID };
const AGENT_A_CONTEXT = { principalId: AGENT_A_ID, workspaceId: WORKSPACE_A_ID };
const AGENT_B_CONTEXT = { principalId: AGENT_B_ID, workspaceId: WORKSPACE_B_ID };

async function seedFixtures(): Promise<void> {
  await migratorPool.query(
    `insert into iam.principal (id, principal_type, display_name, status)
     values
       ($1::uuid, 'OWNER', 'Owner', 'ACTIVE'),
       ($2::uuid, 'AGENT', 'Agent A', 'ACTIVE'),
       ($3::uuid, 'AGENT', 'Agent B', 'ACTIVE'),
       ($4::uuid, 'AGENT', 'Disabled Agent', 'DISABLED')`,
    [OWNER_ID, AGENT_A_ID, AGENT_B_ID, DISABLED_AGENT_ID],
  );
  await migratorPool.query(
    `insert into iam.workspace (id, owner_principal_id, name, workspace_type, status)
     values
       ($1::uuid, $4::uuid, 'Personal', 'PERSONAL', 'ACTIVE'),
       ($2::uuid, $4::uuid, 'Work', 'WORK', 'ACTIVE'),
       ($3::uuid, $4::uuid, 'Disabled workspace', 'PERSONAL', 'DISABLED')`,
    [WORKSPACE_A_ID, WORKSPACE_B_ID, WORKSPACE_DISABLED_ID, OWNER_ID],
  );
  await migratorPool.query(
    `insert into iam.membership (workspace_id, principal_id, role, status, revoked_at)
     values
       ($1::uuid, $4::uuid, 'OWNER', 'ACTIVE', null),
       ($2::uuid, $4::uuid, 'OWNER', 'ACTIVE', null),
       ($1::uuid, $5::uuid, 'MEMBER', 'ACTIVE', null),
       ($2::uuid, $6::uuid, 'MEMBER', 'ACTIVE', null),
       ($1::uuid, $7::uuid, 'MEMBER', 'DISABLED', now()),
       ($3::uuid, $5::uuid, 'MEMBER', 'ACTIVE', null)`,
    [
      WORKSPACE_A_ID,
      WORKSPACE_B_ID,
      WORKSPACE_DISABLED_ID,
      OWNER_ID,
      AGENT_A_ID,
      AGENT_B_ID,
      DISABLED_AGENT_ID,
    ],
  );
  await migratorPool.query(
    `insert into iam.grant (
       id, workspace_id, principal_id, resource_type, resource_id,
       effect, actions, purpose, max_sensitivity, expires_at
     )
     values
       ($1::uuid, $3::uuid, $5::uuid, 'EVENT', $7::uuid, 'ALLOW',
        array['READ']::iam.action[], 'assistant', 2, now() + interval '1 hour'),
       ($2::uuid, $4::uuid, $6::uuid, 'EVENT', $7::uuid, 'ALLOW',
        array['READ']::iam.action[], 'assistant', 2, now() + interval '1 hour')`,
    [GRANT_A_ID, GRANT_B_ID, WORKSPACE_A_ID, WORKSPACE_B_ID, AGENT_A_ID, AGENT_B_ID, EVENT_ID],
  );
  await migratorPool.query(
    `insert into iam.session (id, principal_id, token_hash, expires_at)
     values
       ($1::uuid, $4::uuid, $5, now() + interval '1 hour'),
       ($2::uuid, $6::uuid, $7, now() + interval '1 hour'),
       ($3::uuid, $8::uuid, $9, now() + interval '1 hour')`,
    [
      SESSION_OWNER_ID,
      SESSION_A_ID,
      SESSION_B_ID,
      OWNER_ID,
      TOKEN_OWNER,
      AGENT_A_ID,
      TOKEN_A,
      AGENT_B_ID,
      TOKEN_B,
    ],
  );
}

async function expectPgError(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code });
}

beforeEach(async () => {
  await migratorPool.query(
    'truncate table iam.credential, iam.session, iam.grant, iam.membership, iam.workspace, iam.principal cascade',
  );
  await seedFixtures();
});

afterEach(async () => {
  // Leave the disposable database empty so local one-command startup can bootstrap/seeded fresh.
  await migratorPool.query(
    `truncate table core.audit_log, core.document_version, core.document, core.entry,
       iam.credential, iam.session, iam.grant, iam.membership, iam.workspace, iam.principal cascade`,
  );
});

describe('T01 schema objects', () => {
  it('creates only the six IAM tables, four enums, trigger and key indexes', async () => {
    const tables = await migratorPool.query<{ tablename: string }>(
      `select tablename from pg_tables where schemaname = 'iam' order by tablename`,
    );
    expect(tables.rows.map((row) => row.tablename)).toEqual([
      'credential',
      'grant',
      'membership',
      'principal',
      'session',
      'workspace',
    ]);

    const enums = await migratorPool.query<{ typname: string }>(
      `select t.typname
         from pg_type t
         join pg_namespace n on n.oid = t.typnamespace
        where n.nspname = 'iam' and t.typtype = 'e'
        order by t.typname`,
    );
    expect(enums.rows.map((row) => row.typname)).toEqual([
      'action',
      'grant_effect',
      'principal_type',
      'status',
    ]);

    const indexes = await migratorPool.query<{ indexname: string }>(
      `select indexname from pg_indexes where schemaname = 'iam'`,
    );
    const names = indexes.rows.map((row) => row.indexname);
    expect(names).toContain('principal_single_active_owner');
    expect(names).toContain('grant_lookup');
    expect(names).toContain('membership_principal_idx');
    expect(names).toContain('session_principal_idx');
    expect(names).toContain('workspace_owner_idx');

    const triggers = await migratorPool.query<{ tgname: string }>(
      `select tgname from pg_trigger where tgrelid = 'iam.principal'::regclass and not tgisinternal`,
    );
    expect(triggers.rows.map((row) => row.tgname)).toContain('principal_touch_updated_at');
  });
});

describe('T02 roles and RLS state', () => {
  it('enables RLS on all IAM tables and keeps the app role unprivileged', async () => {
    const rls = await migratorPool.query<{ relname: string; relrowsecurity: boolean }>(
      `select relname, relrowsecurity
         from pg_class
        where relnamespace = 'iam'::regnamespace and relkind = 'r'
        order by relname`,
    );
    expect(rls.rows.every((row) => row.relrowsecurity)).toBe(true);
    expect(rls.rows).toHaveLength(6);

    const role = await appPool.query<{
      current_user: string;
      rolsuper: boolean;
      rolbypassrls: boolean;
    }>(`select current_user, r.rolsuper, r.rolbypassrls
          from pg_roles r where r.rolname = current_user`);
    expect(role.rows[0]?.current_user).toBe('lifeos_app');
    expect(role.rows[0]?.rolsuper).toBe(false);
    expect(role.rows[0]?.rolbypassrls).toBe(false);

    const owner = await migratorPool.query<{ tableowner: string }>(
      `select tableowner from pg_tables where schemaname = 'iam' and tablename = 'principal'`,
    );
    expect(owner.rows[0]?.tableowner).toBe('lifeos_migrator');
  });
});

describe('T03 privilege boundaries', () => {
  it('grants no DELETE, no workspace INSERT and only column-scoped updates', async () => {
    for (const table of ['principal', 'workspace', 'membership', 'grant', 'session']) {
      const result = await appPool.query<{ allowed: boolean }>(
        `select has_table_privilege(current_user, $1, 'DELETE') as allowed`,
        [`iam.${table}`],
      );
      expect(result.rows[0]?.allowed).toBe(false);
    }

    const workspaceInsert = await appPool.query<{ allowed: boolean }>(
      `select has_table_privilege(current_user, 'iam.workspace', 'INSERT') as allowed`,
    );
    expect(workspaceInsert.rows[0]?.allowed).toBe(false);

    const grantEffectUpdate = await appPool.query<{ allowed: boolean }>(
      `select has_column_privilege(current_user, 'iam.grant', 'effect', 'UPDATE') as allowed`,
    );
    expect(grantEffectUpdate.rows[0]?.allowed).toBe(false);

    const grantRevokeUpdate = await appPool.query<{ allowed: boolean }>(
      `select has_column_privilege(current_user, 'iam.grant', 'revoked_at', 'UPDATE') as allowed`,
    );
    expect(grantRevokeUpdate.rows[0]?.allowed).toBe(true);

    const tokenHashUpdate = await appPool.query<{ allowed: boolean }>(
      `select has_column_privilege(current_user, 'iam.session', 'token_hash', 'UPDATE') as allowed`,
    );
    expect(tokenHashUpdate.rows[0]?.allowed).toBe(false);

    const lastSeenUpdate = await appPool.query<{ allowed: boolean }>(
      `select has_column_privilege(current_user, 'iam.session', 'last_seen_at', 'UPDATE') as allowed`,
    );
    expect(lastSeenUpdate.rows[0]?.allowed).toBe(true);
  });
});

describe('T04 default deny', () => {
  it('returns no rows without an identity context', async () => {
    for (const table of ['principal', 'workspace', 'membership', 'grant', 'session']) {
      const result = await appPool.query<{ count: string }>(
        `select count(*)::text as count from iam.${table}`,
      );
      expect(result.rows[0]?.count).toBe('0');
    }
  });
});

describe('T05 invalid context', () => {
  it('denies workspace-scoped rows for mismatched workspace', async () => {
    await withIdentityTransaction(
      appPool,
      { principalId: AGENT_A_ID, workspaceId: WORKSPACE_B_ID },
      async (client) => {
        expect(await findWorkspaceById(client, WORKSPACE_A_ID)).toBeNull();
        expect(await findWorkspaceById(client, WORKSPACE_B_ID)).toBeNull();
        expect(await listMemberships(client, WORKSPACE_B_ID)).toEqual([]);
        expect(await listGrants(client, WORKSPACE_B_ID)).toEqual([]);
      },
    );
  });

  it('denies revoked, disabled and disabled-workspace contexts', async () => {
    await withIdentityTransaction(
      appPool,
      { principalId: DISABLED_AGENT_ID, workspaceId: WORKSPACE_A_ID },
      async (client) => {
        expect(await findWorkspaceById(client, WORKSPACE_A_ID)).toBeNull();
        expect(await findMembership(client, WORKSPACE_A_ID, DISABLED_AGENT_ID)).toBeNull();
      },
    );

    await migratorPool.query(`update iam.principal set status = 'DISABLED' where id = $1::uuid`, [
      AGENT_B_ID,
    ]);
    await withIdentityTransaction(appPool, AGENT_B_CONTEXT, async (client) => {
      expect(await findWorkspaceById(client, WORKSPACE_B_ID)).toBeNull();
      expect(await findPrincipalById(client, AGENT_B_ID)).toBeNull();
      expect(await listGrants(client, WORKSPACE_B_ID)).toEqual([]);
      expect(await listSessions(client)).toEqual([]);
    });

    await withIdentityTransaction(
      appPool,
      { principalId: OWNER_ID, workspaceId: WORKSPACE_DISABLED_ID },
      async (client) => {
        expect(await findWorkspaceById(client, WORKSPACE_DISABLED_ID)).toBeNull();
        expect(await listMemberships(client, WORKSPACE_DISABLED_ID)).toEqual([]);
      },
    );
  });

  it('fails closed on malformed identity settings', async () => {
    await expect(
      withTransaction(appPool, async (client) => {
        await client.query("select set_config('app.workspace_id', 'not-a-uuid', true)");
        await client.query('select 1 from iam.workspace');
      }),
    ).rejects.toThrow(/uuid/i);
  });
});

describe('T06 workspace isolation', () => {
  it('shows the owner all rows in the active workspace and nothing from another workspace', async () => {
    await withIdentityTransaction(appPool, OWNER_CONTEXT, async (client) => {
      expect((await findWorkspaceById(client, WORKSPACE_A_ID))?.name).toBe('Personal');
      expect(await findWorkspaceById(client, WORKSPACE_B_ID)).toBeNull();

      const memberships = await listMemberships(client, WORKSPACE_A_ID);
      expect(memberships.map((row) => row.principalId).sort()).toEqual(
        [OWNER_ID, AGENT_A_ID, DISABLED_AGENT_ID].sort(),
      );

      const grants = await listGrants(client, WORKSPACE_A_ID);
      expect(grants.map((row) => row.id)).toEqual([GRANT_A_ID]);
      expect(await findGrantById(client, GRANT_B_ID)).toBeNull();

      const sessions = await listSessions(client);
      expect(sessions.map((row) => row.id)).toEqual([SESSION_OWNER_ID]);
    });
  });

  it('limits an agent to its own membership, grants, principal and sessions', async () => {
    await withIdentityTransaction(appPool, AGENT_A_CONTEXT, async (client) => {
      const memberships = await listMemberships(client, WORKSPACE_A_ID);
      expect(memberships.map((row) => row.principalId)).toEqual([AGENT_A_ID]);

      const grants = await listGrants(client, WORKSPACE_A_ID);
      expect(grants.map((row) => row.id)).toEqual([GRANT_A_ID]);
      expect(await findGrantById(client, GRANT_B_ID)).toBeNull();

      expect((await findPrincipalById(client, AGENT_A_ID))?.id).toBe(AGENT_A_ID);
      expect(await findPrincipalById(client, AGENT_B_ID)).toBeNull();

      const sessions = await listSessions(client);
      expect(sessions.map((row) => row.id)).toEqual([SESSION_A_ID]);
      expect(await findSessionById(client, SESSION_OWNER_ID)).toBeNull();
      expect(await findSessionById(client, SESSION_B_ID)).toBeNull();
    });
  });
});

describe('T07 owner capabilities', () => {
  it('allows the owner to add agents, memberships, grants and rename the workspace', async () => {
    await withIdentityTransaction(appPool, OWNER_CONTEXT, async (client) => {
      const agent = await createPrincipal(client, {
        principalType: 'AGENT',
        displayName: 'New Agent',
      });
      expect(agent.principalType).toBe('AGENT');
      expect(agent.status).toBe('ACTIVE');

      const membership = await createMembership(client, {
        workspaceId: WORKSPACE_A_ID,
        principalId: agent.id,
        role: 'MEMBER',
      });
      expect(membership.status).toBe('ACTIVE');

      const grant = await createGrant(client, {
        workspaceId: WORKSPACE_A_ID,
        principalId: agent.id,
        resourceType: 'EVENT',
        resourceId: EVENT_ID,
        effect: 'ALLOW',
        actions: ['READ'],
        purpose: 'assistant',
        maxSensitivity: 2,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      expect(grant.effect).toBe('ALLOW');

      const workspace = await renameWorkspace(client, WORKSPACE_A_ID, 'Personal Renamed');
      expect(workspace?.name).toBe('Personal Renamed');

      const renamed = await renamePrincipal(client, OWNER_ID, 'Owner Renamed');
      expect(renamed?.displayName).toBe('Owner Renamed');
    });
  });

  it('rejects creating an OWNER or disabled principal through the app role', async () => {
    await expectPgError(
      withIdentityTransaction(appPool, OWNER_CONTEXT, (client) =>
        createPrincipal(client, { principalType: 'OWNER', displayName: 'Second Owner' }),
      ),
      '42501',
    );
    await expectPgError(
      withIdentityTransaction(appPool, OWNER_CONTEXT, (client) =>
        createPrincipal(client, {
          principalType: 'AGENT',
          displayName: 'Disabled New Agent',
          status: 'DISABLED',
        }),
      ),
      '42501',
    );

    await expectPgError(
      appPool.query(
        `insert into iam.workspace (owner_principal_id, name, workspace_type, status)
         values ($1::uuid, 'Forbidden', 'PERSONAL', 'ACTIVE')`,
        [OWNER_ID],
      ),
      '42501',
    );
  });
});

describe('T08 least privilege for agents', () => {
  it('prevents an agent from mutating IAM administration data', async () => {
    await expectPgError(
      withIdentityTransaction(appPool, AGENT_A_CONTEXT, (client) =>
        createPrincipal(client, { principalType: 'AGENT', displayName: 'Rogue Agent' }),
      ),
      '42501',
    );
    await expectPgError(
      withIdentityTransaction(appPool, AGENT_A_CONTEXT, (client) =>
        createMembership(client, {
          workspaceId: WORKSPACE_A_ID,
          principalId: OWNER_ID,
          role: 'MEMBER',
        }),
      ),
      '42501',
    );
    await expectPgError(
      withIdentityTransaction(appPool, AGENT_A_CONTEXT, (client) =>
        createGrant(client, {
          workspaceId: WORKSPACE_A_ID,
          principalId: AGENT_A_ID,
          resourceType: 'EVENT',
          resourceId: EVENT_ID,
          effect: 'ALLOW',
          actions: ['READ'],
          purpose: 'assistant',
          maxSensitivity: 2,
          expiresAt: new Date(Date.now() + 60_000),
        }),
      ),
      '42501',
    );

    await withIdentityTransaction(appPool, AGENT_A_CONTEXT, async (client) => {
      expect(await renameWorkspace(client, WORKSPACE_A_ID, 'Hacked')).toBeNull();
      expect(await updateMembershipRole(client, WORKSPACE_A_ID, AGENT_A_ID, 'OWNER')).toBeNull();
      expect(await revokeMembership(client, WORKSPACE_A_ID, OWNER_ID)).toBeNull();
      expect(await revokeGrant(client, GRANT_A_ID)).toBeNull();
    });
  });
});

describe('T09 revocation takes effect immediately', () => {
  it('removes workspace access once membership is revoked', async () => {
    await withIdentityTransaction(appPool, OWNER_CONTEXT, async (client) => {
      const revoked = await revokeMembership(client, WORKSPACE_A_ID, AGENT_A_ID);
      expect(revoked?.status).toBe('DISABLED');
      expect(revoked?.revokedAt).toBeInstanceOf(Date);
    });

    await withIdentityTransaction(appPool, AGENT_A_CONTEXT, async (client) => {
      expect(await findWorkspaceById(client, WORKSPACE_A_ID)).toBeNull();
      expect(await listMemberships(client, WORKSPACE_A_ID)).toEqual([]);
      expect(await listGrants(client, WORKSPACE_A_ID)).toEqual([]);
    });
  });

  it('marks a grant revoked and keeps it visible read-only for audit', async () => {
    const revokedAt = new Date();
    await withIdentityTransaction(appPool, OWNER_CONTEXT, async (client) => {
      const revoked = await revokeGrant(client, GRANT_A_ID, revokedAt);
      expect(revoked?.revokedAt).toBeInstanceOf(Date);
    });

    await withIdentityTransaction(appPool, AGENT_A_CONTEXT, async (client) => {
      const grant = await findGrantById(client, GRANT_A_ID);
      expect(grant?.revokedAt).toBeInstanceOf(Date);
      expect(await revokeGrant(client, GRANT_A_ID)).toBeNull();
    });

    await withIdentityTransaction(appPool, OWNER_CONTEXT, async (client) => {
      const grant = await findGrantById(client, GRANT_A_ID);
      expect(grant?.revokedAt).toBeInstanceOf(Date);
    });
  });
});

describe('T10 database constraints', () => {
  it('rejects invalid principal, membership, grant and session rows', async () => {
    await expectPgError(
      migratorPool.query(
        `insert into iam.principal (principal_type, display_name, status)
         values ('OWNER', 'Second Active Owner', 'ACTIVE')`,
      ),
      '23505',
    );
    await expectPgError(
      migratorPool.query(
        `insert into iam.principal (principal_type, display_name, status)
         values ('AGENT', '   ', 'ACTIVE')`,
      ),
      '23514',
    );

    await expectPgError(
      migratorPool.query(
        `insert into iam.membership (workspace_id, principal_id, role, status)
         values ($1::uuid, $2::uuid, 'MEMBER', 'DISABLED')`,
        [WORKSPACE_A_ID, AGENT_B_ID],
      ),
      '23514',
    );
    await expectPgError(
      migratorPool.query(
        `insert into iam.membership (workspace_id, principal_id, role, status, revoked_at)
         values ($1::uuid, $2::uuid, 'MEMBER', 'ACTIVE', now())`,
        [WORKSPACE_A_ID, AGENT_B_ID],
      ),
      '23514',
    );

    await expectPgError(
      migratorPool.query(
        `insert into iam.grant (
           workspace_id, principal_id, resource_type, resource_id,
           effect, actions, purpose, max_sensitivity, expires_at
         )
         values ($1::uuid, $2::uuid, 'EVENT', $3::uuid, 'ALLOW',
                 array['READ']::iam.action[], 'assistant', 4, now() + interval '1 hour')`,
        [WORKSPACE_A_ID, AGENT_A_ID, EVENT_ID],
      ),
      '23514',
    );
    await expectPgError(
      migratorPool.query(
        `insert into iam.grant (
           workspace_id, principal_id, resource_type, resource_id,
           effect, actions, purpose, max_sensitivity, expires_at
         )
         values ($1::uuid, $2::uuid, 'EVENT', $3::uuid, 'ALLOW',
                 array[]::iam.action[], 'assistant', 2, now() + interval '1 hour')`,
        [WORKSPACE_A_ID, AGENT_A_ID, EVENT_ID],
      ),
      '23514',
    );
    await expectPgError(
      migratorPool.query(
        `insert into iam.grant (
           workspace_id, principal_id, resource_type, resource_id,
           effect, actions, purpose, max_sensitivity, created_at, expires_at
         )
         values ($1::uuid, $2::uuid, 'EVENT', $3::uuid, 'ALLOW',
                 array['READ']::iam.action[], 'assistant', 2, now(), now() - interval '1 minute')`,
        [WORKSPACE_A_ID, AGENT_A_ID, EVENT_ID],
      ),
      '23514',
    );

    await expectPgError(
      migratorPool.query(
        `insert into iam.session (principal_id, token_hash, expires_at)
         values ($1::uuid, 'short', now() + interval '1 hour')`,
        [OWNER_ID],
      ),
      '23514',
    );
    await expectPgError(
      migratorPool.query(
        `insert into iam.session (principal_id, token_hash, expires_at)
         values ($1::uuid, $2, now() + interval '1 hour')`,
        [OWNER_ID, TOKEN_A],
      ),
      '23505',
    );
    await expectPgError(
      migratorPool.query(
        `insert into iam.session (principal_id, token_hash, expires_at, ip_hash)
         values ($1::uuid, $2, now() + interval '1 hour', '   ')`,
        [OWNER_ID, 'd'.repeat(64)],
      ),
      '23514',
    );
  });
});

describe('T11 session boundaries', () => {
  it('lets a principal manage only its own sessions and blocks column tampering', async () => {
    const newHash = 'e'.repeat(64);
    await withIdentityTransaction(appPool, AGENT_A_CONTEXT, async (client) => {
      const created = await createSession(client, {
        principalId: AGENT_A_ID,
        tokenHash: newHash,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      expect(created.principalId).toBe(AGENT_A_ID);

      const touched = await touchSession(client, created.id);
      expect(touched?.lastSeenAt).toBeInstanceOf(Date);

      const revoked = await revokeSession(client, created.id);
      expect(revoked?.revokedAt).toBeInstanceOf(Date);

      const own = await listSessions(client);
      expect(own.every((row) => row.principalId === AGENT_A_ID)).toBe(true);
      expect(await findSessionById(client, SESSION_OWNER_ID)).toBeNull();

      await expectPgError(
        createSession(client, {
          principalId: OWNER_ID,
          tokenHash: 'f'.repeat(64),
          expiresAt: new Date(Date.now() + 60_000),
        }),
        '42501',
      );
    });

    await expectPgError(
      withIdentityTransaction(appPool, AGENT_A_CONTEXT, async (client) => {
        await client.query(`update iam.session set token_hash = $2 where id = $1::uuid`, [
          SESSION_A_ID,
          '9'.repeat(64),
        ]);
      }),
      '42501',
    );
  });
});

describe('T12 trigger and delete protection', () => {
  it('refreshes principal updated_at and blocks deleting referenced principals', async () => {
    const before = await migratorPool.query<{ updated_at: Date }>(
      `select updated_at from iam.principal where id = $1::uuid`,
      [OWNER_ID],
    );
    const previous = before.rows[0]?.updated_at;
    expect(previous).toBeInstanceOf(Date);

    await new Promise((resolve) => setTimeout(resolve, 15));

    await withIdentityTransaction(appPool, OWNER_CONTEXT, async (client) => {
      const updated = await renamePrincipal(client, OWNER_ID, 'Owner After Touch');
      expect(updated?.displayName).toBe('Owner After Touch');
      expect(updated?.updatedAt.getTime()).toBeGreaterThanOrEqual(previous?.getTime() ?? 0);
    });

    const after = await migratorPool.query<{ updated_at: Date }>(
      `select updated_at from iam.principal where id = $1::uuid`,
      [OWNER_ID],
    );
    expect(after.rows[0]?.updated_at.getTime()).toBeGreaterThan(previous?.getTime() ?? 0);

    await expectPgError(
      migratorPool.query(`delete from iam.principal where id = $1::uuid`, [OWNER_ID]),
      '23001',
    );
  });
});
