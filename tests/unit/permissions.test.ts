import { describe, expect, it } from 'vitest';
import type { SensitivityLevel } from '../../packages/contracts/src/index.ts';
import {
  canAccess,
  type AccessContext,
  type Action,
  type Grant,
  type Resource,
} from '../../packages/permissions/src/index.ts';

const NOW = 1_800_000_000_000;
const WORKSPACE_ID = 'ws-personal';
const OWNER_ID = 'owner-1';
const AGENT_ID = 'agent-1';

const ownerContext = (): AccessContext => ({
  principal: { id: OWNER_ID, type: 'OWNER', active: true },
  workspace: { id: WORKSPACE_ID, ownerId: OWNER_ID, active: true },
  membership: {
    principalId: OWNER_ID,
    workspaceId: WORKSPACE_ID,
    active: true,
    revokedAt: null,
  },
  session: { principalId: OWNER_ID, expiresAt: NOW + 60_000, revokedAt: null },
  grants: [],
});

const agentContext = (grants: readonly Grant[] = []): AccessContext => ({
  principal: { id: AGENT_ID, type: 'AGENT', active: true },
  workspace: { id: WORKSPACE_ID, ownerId: OWNER_ID, active: true },
  membership: {
    principalId: AGENT_ID,
    workspaceId: WORKSPACE_ID,
    active: true,
    revokedAt: null,
  },
  session: { principalId: AGENT_ID, expiresAt: NOW + 60_000, revokedAt: null },
  grants,
});

const resource = (sensitivity: SensitivityLevel = 2): Resource => ({
  workspaceId: WORKSPACE_ID,
  type: 'EVENT',
  id: 'event-1',
  sensitivity,
});

const grant = (overrides: Partial<Grant> = {}): Grant => ({
  principalId: AGENT_ID,
  workspaceId: WORKSPACE_ID,
  resourceType: 'EVENT',
  resourceId: 'event-1',
  actions: ['READ'],
  purpose: 'assistant',
  maxSensitivity: 2,
  effect: 'ALLOW',
  expiresAt: NOW + 60_000,
  revokedAt: null,
  ...overrides,
});

const allowedActions: readonly Action[] = ['READ', 'CREATE', 'UPDATE', 'DELETE', 'EXPORT'];

describe('canAccess default deny', () => {
  it('denies an agent without any grant', () => {
    expect(canAccess(agentContext(), resource(0), 'READ', 'assistant', NOW)).toBe(false);
  });

  it('denies an agent with an unknown principal type even if a grant matches', () => {
    const ctx = agentContext([grant()]);
    const unknown = {
      ...ctx,
      principal: { ...ctx.principal, type: 'GUEST' },
    } as unknown as AccessContext;
    expect(canAccess(unknown, resource(2), 'READ', 'assistant', NOW)).toBe(false);
  });

  it('denies when required identifiers, purpose or timestamps are invalid', () => {
    expect(
      canAccess(
        { ...agentContext([grant()]), principal: { ...agentContext().principal, id: ' ' } },
        resource(2),
        'READ',
        'assistant',
        NOW,
      ),
    ).toBe(false);
    expect(canAccess(agentContext([grant()]), resource(2), 'READ', '  ', NOW)).toBe(false);
    expect(canAccess(agentContext([grant()]), resource(2), 'READ', 'assistant', Number.NaN)).toBe(
      false,
    );
    expect(
      canAccess(
        { ...agentContext([grant()]), session: { ...agentContext().session, expiresAt: NOW } },
        resource(2),
        'READ',
        'assistant',
        NOW,
      ),
    ).toBe(false);
  });

  it('denies when principal, workspace, membership or session is inactive or revoked', () => {
    const cases: AccessContext[] = [
      { ...agentContext([grant()]), principal: { ...agentContext().principal, active: false } },
      { ...agentContext([grant()]), workspace: { ...agentContext().workspace, active: false } },
      {
        ...agentContext([grant()]),
        membership: { ...agentContext().membership, active: false },
      },
      {
        ...agentContext([grant()]),
        membership: { ...agentContext().membership, revokedAt: NOW - 1 },
      },
      { ...agentContext([grant()]), session: { ...agentContext().session, revokedAt: NOW - 1 } },
      {
        ...agentContext([grant()]),
        membership: { ...agentContext().membership, principalId: 'someone-else' },
      },
      {
        ...agentContext([grant()]),
        membership: { ...agentContext().membership, workspaceId: 'other-workspace' },
      },
      {
        ...agentContext([grant()]),
        session: { ...agentContext().session, principalId: 'someone-else' },
      },
    ];
    for (const ctx of cases) {
      expect(canAccess(ctx, resource(2), 'READ', 'assistant', NOW)).toBe(false);
    }
  });

  it('denies cross-workspace and invalid resource sensitivity access', () => {
    expect(
      canAccess(
        agentContext([grant()]),
        { ...resource(2), workspaceId: 'other-workspace' },
        'READ',
        'assistant',
        NOW,
      ),
    ).toBe(false);
    expect(
      canAccess(ownerContext(), { ...resource(2), sensitivity: 4 }, 'READ', 'owner', NOW),
    ).toBe(false);
    expect(
      canAccess(
        ownerContext(),
        { ...resource(2), sensitivity: -1 as SensitivityLevel },
        'READ',
        'owner',
        NOW,
      ),
    ).toBe(false);
    expect(canAccess(agentContext([grant()]), resource(2), 'READ', 'assistant', NOW)).toBe(true);
  });
});

describe('owner access', () => {
  it('allows the owner every action on their own workspace resources', () => {
    for (const action of allowedActions) {
      expect(canAccess(ownerContext(), resource(3), action, 'owner', NOW)).toBe(true);
    }
  });

  it('still honours an explicit matching DENY grant', () => {
    const ctx: AccessContext = {
      ...ownerContext(),
      grants: [
        grant({
          principalId: OWNER_ID,
          effect: 'DENY',
          maxSensitivity: 3,
        }),
      ],
    };
    expect(canAccess(ctx, resource(2), 'READ', 'assistant', NOW)).toBe(false);
  });
});

describe('AI principal access to sensitive data', () => {
  it('allows an agent read only when grant matches resource, action, purpose and sensitivity', () => {
    expect(
      canAccess(
        agentContext([grant({ maxSensitivity: 2 })]),
        resource(2),
        'READ',
        'assistant',
        NOW,
      ),
    ).toBe(true);
    expect(
      canAccess(
        agentContext([grant({ maxSensitivity: 1 })]),
        resource(2),
        'READ',
        'assistant',
        NOW,
      ),
    ).toBe(false);
    expect(
      canAccess(agentContext([grant({ maxSensitivity: 2 })]), resource(2), 'READ', 'export', NOW),
    ).toBe(false);
    expect(
      canAccess(
        agentContext([grant({ resourceId: 'event-2' })]),
        resource(2),
        'READ',
        'assistant',
        NOW,
      ),
    ).toBe(false);
    expect(
      canAccess(
        agentContext([grant({ resourceType: 'DOCUMENT' })]),
        resource(2),
        'READ',
        'assistant',
        NOW,
      ),
    ).toBe(false);
  });

  it('never lets non-owner principals mutate or export data even with ALLOW grants', () => {
    for (const action of ['CREATE', 'UPDATE', 'DELETE', 'EXPORT'] as const) {
      const ctx = agentContext([grant({ actions: allowedActions, maxSensitivity: 3 })]);
      expect(canAccess(ctx, resource(2), action, 'assistant', NOW)).toBe(false);
    }
  });

  it('requires higher sensitivity grants for S3 and never exposes S4', () => {
    expect(
      canAccess(
        agentContext([grant({ maxSensitivity: 2 })]),
        resource(3),
        'READ',
        'assistant',
        NOW,
      ),
    ).toBe(false);
    expect(
      canAccess(
        agentContext([grant({ maxSensitivity: 3 })]),
        resource(3),
        'READ',
        'assistant',
        NOW,
      ),
    ).toBe(true);
    expect(
      canAccess(
        agentContext([grant({ maxSensitivity: 3 })]),
        { ...resource(3), sensitivity: 4 },
        'READ',
        'assistant',
        NOW,
      ),
    ).toBe(false);
  });

  it('rejects expired or revoked grants', () => {
    expect(
      canAccess(agentContext([grant({ expiresAt: NOW })]), resource(2), 'READ', 'assistant', NOW),
    ).toBe(false);
    expect(
      canAccess(
        agentContext([grant({ expiresAt: Number.NaN })]),
        resource(2),
        'READ',
        'assistant',
        NOW,
      ),
    ).toBe(false);
    expect(
      canAccess(
        agentContext([grant({ revokedAt: NOW - 1 })]),
        resource(2),
        'READ',
        'assistant',
        NOW,
      ),
    ).toBe(false);
  });

  it('lets a matching DENY grant override an ALLOW grant', () => {
    const ctx = agentContext([
      grant({ maxSensitivity: 3, effect: 'ALLOW' }),
      grant({ maxSensitivity: 3, effect: 'DENY' }),
    ]);
    expect(canAccess(ctx, resource(2), 'READ', 'assistant', NOW)).toBe(false);
  });

  it('applies the same read-only rule to integrations', () => {
    const integration = agentContext([grant()]);
    const integrationCtx: AccessContext = {
      ...integration,
      principal: { id: AGENT_ID, type: 'INTEGRATION', active: true },
    };
    expect(canAccess(integrationCtx, resource(2), 'READ', 'assistant', NOW)).toBe(true);
    expect(canAccess(integrationCtx, resource(2), 'UPDATE', 'assistant', NOW)).toBe(false);
  });
});

describe('object-level export requires both READ and EXPORT', () => {
  it('blocks the object for export when owner has a matching DENY on EXPORT only', () => {
    const denied = ownerContext();
    const ctx: AccessContext = {
      ...denied,
      grants: [
        grant({
          principalId: OWNER_ID,
          actions: ['EXPORT'],
          purpose: 'core.export',
          effect: 'DENY',
          maxSensitivity: 3,
        }),
      ],
    };
    expect(canAccess(ctx, resource(2), 'EXPORT', 'core.export', NOW)).toBe(false);
    expect(canAccess(ctx, resource(2), 'READ', 'core.content.read', NOW)).toBe(true);
    expect(canAccess(ctx, resource(2), 'EXPORT', 'core.other', NOW)).toBe(true);
  });

  it('blocks the object for export when owner has a matching DENY on READ only', () => {
    const denied = ownerContext();
    const ctx: AccessContext = {
      ...denied,
      grants: [
        grant({
          principalId: OWNER_ID,
          actions: ['READ'],
          purpose: 'core.content.read',
          effect: 'DENY',
          maxSensitivity: 3,
        }),
      ],
    };
    expect(canAccess(ctx, resource(2), 'EXPORT', 'core.export', NOW)).toBe(true);
    expect(canAccess(ctx, resource(2), 'READ', 'core.content.read', NOW)).toBe(false);
  });

  it('blocks the whole workspace export when a workspace-level DENY covers EXPORT', () => {
    const ctx: AccessContext = {
      ...ownerContext(),
      grants: [
        grant({
          principalId: OWNER_ID,
          resourceType: 'WORKSPACE',
          resourceId: WORKSPACE_ID,
          actions: ['EXPORT'],
          purpose: 'core.export',
          effect: 'DENY',
          maxSensitivity: 3,
        }),
      ],
    };
    expect(
      canAccess(
        ctx,
        { workspaceId: WORKSPACE_ID, type: 'WORKSPACE', id: WORKSPACE_ID, sensitivity: 1 },
        'EXPORT',
        'core.export',
        NOW,
      ),
    ).toBe(false);
  });
});

describe('export authorization edge cases', () => {
  const denyGrant = (overrides: Partial<Grant> = {}): Grant =>
    grant({
      principalId: OWNER_ID,
      actions: ['EXPORT'],
      purpose: 'core.export',
      effect: 'DENY',
      maxSensitivity: 3,
      ...overrides,
    });

  it('lets DENY win over an explicit ALLOW for EXPORT on the same object', () => {
    const ctx: AccessContext = {
      ...ownerContext(),
      grants: [
        denyGrant({
          effect: 'ALLOW',
          actions: ['READ', 'EXPORT'],
          purpose: 'core.export',
        }),
        denyGrant({ effect: 'DENY' }),
      ],
    };
    expect(canAccess(ctx, resource(2), 'EXPORT', 'core.export', NOW)).toBe(false);
  });

  it('ignores expired and revoked DENY grants for READ and EXPORT', () => {
    const expired: AccessContext = {
      ...ownerContext(),
      grants: [
        denyGrant({ expiresAt: NOW - 1_000 }),
        denyGrant({
          actions: ['READ'],
          purpose: 'core.content.read',
          expiresAt: NOW - 1_000,
        }),
      ],
    };
    expect(canAccess(expired, resource(2), 'EXPORT', 'core.export', NOW)).toBe(true);
    expect(canAccess(expired, resource(2), 'READ', 'core.content.read', NOW)).toBe(true);

    const revoked: AccessContext = {
      ...ownerContext(),
      grants: [
        denyGrant({ revokedAt: NOW - 1_000 }),
        denyGrant({
          actions: ['READ'],
          purpose: 'core.content.read',
          revokedAt: NOW - 1_000,
        }),
      ],
    };
    expect(canAccess(revoked, resource(2), 'EXPORT', 'core.export', NOW)).toBe(true);
    expect(canAccess(revoked, resource(2), 'READ', 'core.content.read', NOW)).toBe(true);
  });

  it('ignores expired or revoked workspace DENY grants for export', () => {
    const resourceWs = {
      workspaceId: WORKSPACE_ID,
      type: 'WORKSPACE' as const,
      id: WORKSPACE_ID,
      sensitivity: 1 as const,
    };
    const ctx: AccessContext = {
      ...ownerContext(),
      grants: [
        denyGrant({
          resourceType: 'WORKSPACE',
          resourceId: WORKSPACE_ID,
          expiresAt: NOW - 1_000,
        }),
        denyGrant({
          resourceType: 'WORKSPACE',
          resourceId: WORKSPACE_ID,
          revokedAt: NOW - 1_000,
        }),
      ],
    };
    expect(canAccess(ctx, resourceWs, 'EXPORT', 'core.export', NOW)).toBe(true);
  });
});
