import type { Pool, PoolClient } from 'pg';
import type { PrincipalSummary, WorkspaceSummary } from '@lifeos/contracts';
import {
  createSession,
  findPrincipalById,
  revokeSession,
  touchSession,
  withIdentityTransaction,
  withTransaction,
} from '@lifeos/database/iam-repository';
import {
  getCurrentDefaultWorkspaceId,
  listCurrentWorkspaces,
  lookupOwnerCredential,
  resolveSession,
} from '@lifeos/database/auth-repository';
import {
  deriveCsrfToken,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  isPlausibleSessionToken,
  safeEqualText,
  verifyPassword,
} from '@lifeos/database/credential';
import { clearSessionCookie, parseCookieHeader, serializeSessionCookie } from './cookie.js';
import { DEFAULT_SESSION_TTL_SECONDS, type AuthOptions } from './auth.config.js';
import { LoginRateLimiter } from './login-rate-limiter.js';

export type LoginInput = {
  loginName: string;
  password: string;
};

export type AuthFailureStatus = 400 | 401 | 403 | 429;

export type AuthFailure = {
  ok: false;
  status: AuthFailureStatus;
  code: string;
  message: string;
  retryAfterSeconds?: number;
};

export type AuthenticatedSession = {
  sessionId: string;
  tokenHash: string;
  principal: PrincipalSummary;
  workspace: WorkspaceSummary | null;
  workspaces: WorkspaceSummary[];
  csrfToken: string;
  expiresAt: Date;
};

export type LoginOutcome =
  { ok: true; session: AuthenticatedSession; setCookie: string } | AuthFailure;

export type SessionOutcome = { ok: true; session: AuthenticatedSession } | AuthFailure;

export type LogoutOutcome = { ok: true; clearCookie: string } | AuthFailure;

export type WorkspacesOutcome = { ok: true; workspaces: WorkspaceSummary[] } | AuthFailure;

const DUMMY_PASSWORD = 'lifeos-dummy-password-for-timing-equalization';

function failure(
  status: AuthFailureStatus,
  code: string,
  message: string,
  retryAfterSeconds?: number,
): AuthFailure {
  return retryAfterSeconds === undefined
    ? { ok: false, status, code, message }
    : { ok: false, status, code, message, retryAfterSeconds };
}

function unauthenticated(): AuthFailure {
  return failure(401, 'UNAUTHENTICATED', '需要登录。');
}

class SessionInvalidatedError extends Error {}

export class AuthService {
  private readonly pool: Pool;
  private readonly cookieName: string;
  private readonly cookieSecure: boolean;
  private readonly sessionTtlSeconds: number;
  private readonly now: () => Date;
  private readonly rateLimiter: LoginRateLimiter;
  private dummyHashPromise: Promise<string> | null = null;

  constructor(options: AuthOptions) {
    this.pool = options.pool;
    this.cookieName = options.cookieName ?? 'lifeos_session';
    this.cookieSecure = options.cookieSecure ?? true;
    this.sessionTtlSeconds = options.sessionTtlSeconds ?? DEFAULT_SESSION_TTL_SECONDS;
    if (!Number.isInteger(this.sessionTtlSeconds) || this.sessionTtlSeconds <= 0) {
      throw new RangeError('sessionTtlSeconds must be a positive integer');
    }
    this.now = options.now ?? (() => new Date());
    this.rateLimiter = new LoginRateLimiter(
      options.loginMaxAttempts ?? 5,
      options.loginWindowMs ?? 900_000,
    );
  }

  async login(input: LoginInput): Promise<LoginOutcome> {
    const normalizedLogin = input.loginName.trim().toLowerCase();
    const currentMs = this.now().getTime();
    const decision = this.rateLimiter.check(normalizedLogin, currentMs);
    if (!decision.allowed) {
      return failure(
        429,
        'RATE_LIMITED',
        '登录尝试过于频繁，请稍后再试。',
        decision.retryAfterSeconds,
      );
    }

    const credential = await withTransaction(this.pool, (client) =>
      lookupOwnerCredential(client, input.loginName),
    );

    let passwordValid = false;
    if (credential === null) {
      // Perform a dummy verification so unknown accounts take comparable time.
      const dummyHash = await this.getDummyHash();
      await verifyPassword(input.password, dummyHash);
    } else {
      passwordValid = await verifyPassword(input.password, credential.passwordHash);
    }

    if (credential === null || !passwordValid) {
      this.rateLimiter.recordFailure(normalizedLogin, this.now().getTime());
      return failure(401, 'INVALID_CREDENTIALS', '登录名或密码不正确。');
    }
    this.rateLimiter.reset(normalizedLogin);

    const token = generateSessionToken();
    const tokenHash = hashSessionToken(token);
    const expiresAt = new Date(this.now().getTime() + this.sessionTtlSeconds * 1000);

    const session = await withIdentityTransaction(
      this.pool,
      { principalId: credential.principalId },
      async (client) => {
        const created = await createSession(client, {
          principalId: credential.principalId,
          tokenHash,
          expiresAt,
        });
        const principal = await findPrincipalById(client, credential.principalId);
        if (principal === null) {
          throw new Error('authenticated principal unavailable during session creation');
        }
        return this.buildSession(
          client,
          created.id,
          tokenHash,
          {
            id: principal.id,
            type: principal.principalType,
            displayName: principal.displayName,
          },
          created.expiresAt,
        );
      },
    );

    const setCookie = serializeSessionCookie(token, {
      name: this.cookieName,
      maxAgeSeconds: this.sessionTtlSeconds,
      secure: this.cookieSecure,
    });
    return { ok: true, session, setCookie };
  }

  async authenticate(cookieHeader: string | string[] | undefined): Promise<SessionOutcome> {
    const token = parseCookieHeader(cookieHeader, this.cookieName);
    if (token === null || !isPlausibleSessionToken(token)) {
      return unauthenticated();
    }
    const tokenHash = hashSessionToken(token);
    const resolved = await withTransaction(this.pool, (client) =>
      resolveSession(client, tokenHash),
    );
    if (resolved === null) {
      return unauthenticated();
    }
    if (resolved.expiresAt.getTime() <= this.now().getTime()) {
      return unauthenticated();
    }

    try {
      const session = await withIdentityTransaction(
        this.pool,
        { principalId: resolved.principalId },
        async (client) => {
          const principal = await findPrincipalById(client, resolved.principalId);
          if (principal === null || principal.status !== 'ACTIVE') {
            throw new SessionInvalidatedError();
          }
          await touchSession(client, resolved.sessionId, this.now());
          return this.buildSession(
            client,
            resolved.sessionId,
            tokenHash,
            {
              id: principal.id,
              type: principal.principalType,
              displayName: principal.displayName,
            },
            resolved.expiresAt,
          );
        },
      );
      return { ok: true, session };
    } catch (error) {
      if (error instanceof SessionInvalidatedError) {
        return unauthenticated();
      }
      throw error;
    }
  }

  async logout(
    cookieHeader: string | string[] | undefined,
    csrfHeader: string | undefined,
  ): Promise<LogoutOutcome> {
    const authenticated = await this.authenticate(cookieHeader);
    if (!authenticated.ok) {
      return authenticated;
    }
    const providedCsrf = csrfHeader?.trim() ?? '';
    if (providedCsrf === '' || !safeEqualText(providedCsrf, authenticated.session.csrfToken)) {
      return failure(403, 'CSRF_FAILED', '请求校验失败。');
    }
    await withIdentityTransaction(
      this.pool,
      { principalId: authenticated.session.principal.id },
      async (client) => {
        await revokeSession(client, authenticated.session.sessionId, this.now());
      },
    );
    const clearCookie = clearSessionCookie({
      name: this.cookieName,
      secure: this.cookieSecure,
    });
    return { ok: true, clearCookie };
  }

  async listWorkspaces(cookieHeader: string | string[] | undefined): Promise<WorkspacesOutcome> {
    const authenticated = await this.authenticate(cookieHeader);
    if (!authenticated.ok) {
      return authenticated;
    }
    return { ok: true, workspaces: authenticated.session.workspaces };
  }

  private async buildSession(
    client: PoolClient,
    sessionId: string,
    tokenHash: string,
    principal: PrincipalSummary,
    expiresAt: Date,
  ): Promise<AuthenticatedSession> {
    const defaultWorkspaceId = await getCurrentDefaultWorkspaceId(client);
    const accesses = await listCurrentWorkspaces(client);
    const workspaces: WorkspaceSummary[] = accesses.map((access) => ({
      id: access.workspaceId,
      name: access.name,
      workspaceType: access.workspaceType,
      role: access.role,
      isOwner: access.isOwner,
    }));
    const defaultWorkspace =
      defaultWorkspaceId === null
        ? undefined
        : workspaces.find((workspace) => workspace.id === defaultWorkspaceId);
    return {
      sessionId,
      tokenHash,
      principal,
      workspace: defaultWorkspace ?? workspaces[0] ?? null,
      workspaces,
      csrfToken: deriveCsrfToken(tokenHash, sessionId),
      expiresAt,
    };
  }

  private getDummyHash(): Promise<string> {
    if (this.dummyHashPromise === null) {
      const pending = hashPassword(DUMMY_PASSWORD);
      this.dummyHashPromise = pending;
      return pending;
    }
    return this.dummyHashPromise;
  }
}
