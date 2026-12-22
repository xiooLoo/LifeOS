import type { SensitivityLevel } from '@lifeos/contracts';

export type Action = 'READ' | 'CREATE' | 'UPDATE' | 'DELETE' | 'EXPORT';
export type Resource = {
  workspaceId: string;
  type: 'EVENT' | 'INBOX' | 'DOCUMENT' | 'MEMORY';
  id: string;
  sensitivity: SensitivityLevel;
};
export type Grant = {
  principalId: string;
  workspaceId: string;
  resourceType: Resource['type'];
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
  membership: { principalId: string; workspaceId: string; active: boolean; revokedAt: number | null };
  session: { principalId: string; expiresAt: number; revokedAt: number | null };
  grants: readonly Grant[];
};

// Resolve these snapshots from trusted state on every access, including search and download.
export function canAccess(ctx: AccessContext, resource: Resource, action: Action, purpose: string, now: number): boolean {
  const {principal,workspace,membership,session}=ctx;
  if (!principal.id.trim() || !workspace.id.trim() || !resource.id.trim() || !purpose.trim() ||
      !['EVENT','INBOX','DOCUMENT','MEMORY'].includes(resource.type) ||
      !['READ','CREATE','UPDATE','DELETE','EXPORT'].includes(action) ||
      principal.active !== true || workspace.active !== true || membership.active !== true ||
      membership.revokedAt !== null || session.revokedAt !== null ||
      membership.principalId !== principal.id || session.principalId !== principal.id ||
      membership.workspaceId !== workspace.id || resource.workspaceId !== workspace.id ||
      !Number.isFinite(now) || !Number.isFinite(session.expiresAt) || session.expiresAt <= now ||
      !Number.isInteger(resource.sensitivity) || resource.sensitivity < 0 || resource.sensitivity >= 4) return false;
  const owner = principal.type === 'OWNER' && workspace.ownerId === principal.id;
  if (!owner && (action !== 'READ' || !['AGENT','INTEGRATION'].includes(principal.type))) return false;
  let allowed = owner;
  for(const g of ctx.grants) {
    if(g.principalId !== principal.id || g.workspaceId !== resource.workspaceId ||
       g.resourceType !== resource.type || g.resourceId !== resource.id || g.purpose !== purpose ||
       !Array.isArray(g.actions) || !g.actions.includes(action) || g.revokedAt !== null || g.expiresAt <= now) continue;
    if (g.effect !== 'ALLOW') return false;
    if(Number.isFinite(g.expiresAt) && Number.isInteger(g.maxSensitivity) &&
       g.maxSensitivity <= 3 && g.maxSensitivity >= resource.sensitivity) allowed=true;
  }
  return allowed;
}
