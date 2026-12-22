import type { WorkspaceSummary } from '@lifeos/contracts';
import type { AuthenticatedSession } from '../auth/auth.service.js';

export type CoreContext = {
  session: AuthenticatedSession;
  workspaceId: string;
  workspace: WorkspaceSummary;
};

type RequestWithContext = {
  lifeosCoreContext?: CoreContext;
};

export function getCoreContext(request: unknown): CoreContext {
  const context = (request as RequestWithContext).lifeosCoreContext;
  if (context === undefined) {
    throw new Error('Core request context is missing; SessionGuard must run first.');
  }
  return context;
}
