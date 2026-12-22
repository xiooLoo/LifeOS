import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { ApiSuccess, AuthSessionPayload, WorkspaceSummary } from '@lifeos/contracts';
import { ApiException, apiSuccess, createRequestId } from '../common/api-response.js';
import { AuthService, type AuthenticatedSession } from './auth.service.js';

type RequestLike = {
  headers: Record<string, string | string[] | undefined>;
};

type ReplyLike = {
  header(name: string, value: string): ReplyLike;
};

function singleHeader(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

function parseLoginBody(body: unknown): { loginName: string; password: string } | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return null;
  }
  const record = body as Record<string, unknown>;
  const loginName = record['loginName'];
  const password = record['password'];
  if (typeof loginName !== 'string' || typeof password !== 'string') {
    return null;
  }
  const trimmedLogin = loginName.trim();
  if (
    trimmedLogin.length === 0 ||
    trimmedLogin.length > 100 ||
    password.length === 0 ||
    password.length > 1024
  ) {
    return null;
  }
  return { loginName: trimmedLogin, password };
}

function toPayload(session: AuthenticatedSession): AuthSessionPayload {
  return {
    principal: session.principal,
    workspace: session.workspace,
    csrfToken: session.csrfToken,
    expiresAt: session.expiresAt.toISOString(),
  };
}

@Controller()
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Post('auth/login')
  @HttpCode(200)
  async login(
    @Body() body: unknown,
    @Req() request: RequestLike,
    @Res({ passthrough: true }) reply: ReplyLike,
  ): Promise<ApiSuccess<AuthSessionPayload>> {
    const requestId = createRequestId();
    const input = parseLoginBody(body);
    if (input === null) {
      throw new ApiException(400, 'INVALID_REQUEST', '请求参数不合法。', requestId);
    }
    const outcome = await this.auth.login(input);
    if (!outcome.ok) {
      if (outcome.retryAfterSeconds !== undefined) {
        reply.header('retry-after', String(outcome.retryAfterSeconds));
      }
      throw new ApiException(outcome.status, outcome.code, outcome.message, requestId);
    }
    reply.header('set-cookie', outcome.setCookie);
    return apiSuccess(toPayload(outcome.session), requestId);
  }

  @Post('auth/logout')
  @HttpCode(204)
  async logout(
    @Req() request: RequestLike,
    @Res({ passthrough: true }) reply: ReplyLike,
  ): Promise<void> {
    const requestId = createRequestId();
    const outcome = await this.auth.logout(
      request.headers['cookie'],
      singleHeader(request.headers['x-csrf-token']),
    );
    if (!outcome.ok) {
      throw new ApiException(outcome.status, outcome.code, outcome.message, requestId);
    }
    reply.header('set-cookie', outcome.clearCookie);
  }

  @Get('me')
  async me(@Req() request: RequestLike): Promise<ApiSuccess<AuthSessionPayload>> {
    const requestId = createRequestId();
    const outcome = await this.auth.authenticate(request.headers['cookie']);
    if (!outcome.ok) {
      throw new ApiException(outcome.status, outcome.code, outcome.message, requestId);
    }
    return apiSuccess(toPayload(outcome.session), requestId);
  }

  @Get('workspaces')
  async workspaces(@Req() request: RequestLike): Promise<ApiSuccess<WorkspaceSummary[]>> {
    const requestId = createRequestId();
    const outcome = await this.auth.listWorkspaces(request.headers['cookie']);
    if (!outcome.ok) {
      throw new ApiException(outcome.status, outcome.code, outcome.message, requestId);
    }
    return apiSuccess(outcome.workspaces, requestId);
  }
}
