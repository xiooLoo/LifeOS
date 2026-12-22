import type { SensitivityLevel } from '@lifeos/contracts';

export type Action = 'READ' | 'CREATE' | 'UPDATE' | 'DELETE' | 'EXPORT';

export type ResourceType =
  'EVENT' | 'INBOX' | 'DOCUMENT' | 'MEMORY' | 'AUDIT' | 'EXPORT' | 'WORKSPACE';

export type Resource = {
  workspaceId: string;
  type: ResourceType;
  id: string;
  sensitivity: SensitivityLevel;
};

export type Grant = {
  principalId: string;
  workspaceId: string;
  resourceType: ResourceType;
  resourceId: string;
  actions: readonly Action[];
  purpose: string;
  maxSensitivity: number;
  effect: 'ALLOW' | 'DENY';
  expiresAt: number;
  revokedAt: number | null;
};

export type AccessContext = {
  principal: { id: string; type: 'OWNER' | 'AGENT' | 'INTEGRATION'; active: boolean };
  workspace: { id: string; ownerId: string; active: boolean };
  membership: {
    principalId: string;
    workspaceId: string;
    active: boolean;
    revokedAt: number | null;
  };
  session: { principalId: string; expiresAt: number; revokedAt: number | null };
  grants: readonly Grant[];
};

const RESOURCE_TYPES: readonly ResourceType[] = [
  'EVENT',
  'INBOX',
  'DOCUMENT',
  'MEMORY',
  'AUDIT',
  'EXPORT',
  'WORKSPACE',
];
const ACTIONS: readonly Action[] = ['READ', 'CREATE', 'UPDATE', 'DELETE', 'EXPORT'];

/**
 * Unified object-level authorization policy (default deny, DENY wins).
 *
 * Resolve the AccessContext from trusted state on every access, including
 * list, count, search, download, audit and export. S4 and invalid resources
 * are never accessible. Non-owner principals may only READ, and only when a
 * matching, unexpired, unrevoked ALLOW grant includes the requested purpose
 * and covers the resource sensitivity.
 */
export function canAccess(
  ctx: AccessContext,
  resource: Resource,
  action: Action,
  purpose: string,
  now: number,
): boolean {
  const { principal, workspace, membership, session } = ctx;
  if (
    !principal.id.trim() ||
    !workspace.id.trim() ||
    !resource.id.trim() ||
    !purpose.trim() ||
    !RESOURCE_TYPES.includes(resource.type) ||
    !ACTIONS.includes(action) ||
    principal.active !== true ||
    workspace.active !== true ||
    membership.active !== true ||
    membership.revokedAt !== null ||
    session.revokedAt !== null ||
    membership.principalId !== principal.id ||
    session.principalId !== principal.id ||
    membership.workspaceId !== workspace.id ||
    resource.workspaceId !== workspace.id ||
    !Number.isFinite(now) ||
    !Number.isFinite(session.expiresAt) ||
    session.expiresAt <= now ||
    !Number.isInteger(resource.sensitivity) ||
    resource.sensitivity < 0 ||
    resource.sensitivity >= 4
  ) {
    return false;
  }

  const owner = principal.type === 'OWNER' && workspace.ownerId === principal.id;
  if (!owner && (action !== 'READ' || !['AGENT', 'INTEGRATION'].includes(principal.type))) {
    return false;
  }

  let allowed = owner;
  for (const grant of ctx.grants) {
    if (
      grant.principalId !== principal.id ||
      grant.workspaceId !== resource.workspaceId ||
      grant.resourceType !== resource.type ||
      grant.resourceId !== resource.id ||
      grant.purpose !== purpose ||
      !Array.isArray(grant.actions) ||
      !grant.actions.includes(action) ||
      grant.revokedAt !== null ||
      !Number.isFinite(grant.expiresAt) ||
      grant.expiresAt <= now
    ) {
      continue;
    }
    if (grant.effect !== 'ALLOW') {
      return false;
    }
    if (
      Number.isInteger(grant.maxSensitivity) &&
      grant.maxSensitivity <= 3 &&
      grant.maxSensitivity >= resource.sensitivity
    ) {
      allowed = true;
    }
  }
  return allowed;
}

/**
 * Workspace-scoped checks (audit, export, cross-resource administration) use
 * a synthetic WORKSPACE resource whose id is the workspace id. Owners pass;
 * other principals are default-denied unless explicitly wired with grants.
 */
export function canAccessWorkspace(
  ctx: AccessContext,
  action: Action,
  purpose: string,
  now: number,
): boolean {
  return canAccess(
    ctx,
    {
      workspaceId: ctx.workspace.id,
      type: 'WORKSPACE',
      id: ctx.workspace.id,
      sensitivity: 1,
    },
    action,
    purpose,
    now,
  );
}
