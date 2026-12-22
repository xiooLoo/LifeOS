import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { safeEqualText } from '@lifeos/database/credential';
import { AuthService } from '../auth/auth.service.js';
import { ApiException, createRequestId } from '../common/api-response.js';
import type { CoreContext } from './core.context.js';

type GuardRequest = {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  lifeosCoreContext?: CoreContext;
};

function singleHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Authenticates the session cookie, enforces CSRF on state-changing requests
 * and resolves the target workspace among the session's memberships.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<GuardRequest>();
    const authenticated = await this.auth.authenticate(request.headers['cookie']);
    if (!authenticated.ok) {
      throw new ApiException(
        authenticated.status,
        authenticated.code,
        authenticated.message,
        createRequestId(),
      );
    }
    const session = authenticated.session;
    const method = (request.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
      const provided = singleHeader(request.headers['x-csrf-token'])?.trim() ?? '';
      if (provided === '' || !safeEqualText(provided, session.csrfToken)) {
        throw new ApiException(403, 'CSRF_FAILED', '请求校验失败。', createRequestId());
      }
    }
    const requestedWorkspace = singleHeader(request.headers['x-lifeos-workspace-id'])?.trim();
    const workspace =
      requestedWorkspace === undefined || requestedWorkspace === ''
        ? session.workspace
        : (session.workspaces.find((item) => item.id === requestedWorkspace) ?? null);
    if (workspace === null) {
      throw new ApiException(
        403,
        'WORKSPACE_FORBIDDEN',
        '当前账号无权访问该空间。',
        createRequestId(),
      );
    }
    request.lifeosCoreContext = {
      session,
      workspaceId: workspace.id,
      workspace,
    };
    return true;
  }
}
