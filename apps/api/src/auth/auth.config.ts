import { Pool } from 'pg';

export const DEFAULT_SESSION_TTL_SECONDS = 43_200; // 12 hours
export const DEFAULT_LOGIN_MAX_ATTEMPTS = 5;
export const DEFAULT_LOGIN_WINDOW_SECONDS = 900; // 15 minutes

export type AuthOptions = {
  pool: Pool;
  cookieName?: string;
  cookieSecure?: boolean;
  sessionTtlSeconds?: number;
  loginMaxAttempts?: number;
  loginWindowMs?: number;
  now?: () => Date;
};

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}

function parseBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true') {
    return true;
  }
  if (normalized === 'false') {
    return false;
  }
  throw new Error('LIFEOS_COOKIE_SECURE must be "true" or "false"');
}

/**
 * Build auth module options from environment. The database URL must be for the
 * least-privilege application role (`lifeos_app`) and is never logged.
 */
export function loadAuthOptionsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  existingPool?: Pool,
): AuthOptions {
  const pool = existingPool ?? createPoolFromEnv(env);
  const cookieSecure = parseBoolean(env.LIFEOS_COOKIE_SECURE, true);
  const sessionTtlSeconds = parsePositiveInt(
    env.LIFEOS_SESSION_TTL_SECONDS,
    DEFAULT_SESSION_TTL_SECONDS,
    'LIFEOS_SESSION_TTL_SECONDS',
  );
  const loginMaxAttempts = parsePositiveInt(
    env.LIFEOS_LOGIN_MAX_ATTEMPTS,
    DEFAULT_LOGIN_MAX_ATTEMPTS,
    'LIFEOS_LOGIN_MAX_ATTEMPTS',
  );
  const loginWindowMs =
    parsePositiveInt(
      env.LIFEOS_LOGIN_WINDOW_SECONDS,
      DEFAULT_LOGIN_WINDOW_SECONDS,
      'LIFEOS_LOGIN_WINDOW_SECONDS',
    ) * 1000;
  return {
    pool,
    cookieSecure,
    sessionTtlSeconds,
    loginMaxAttempts,
    loginWindowMs,
  };
}

function createPoolFromEnv(env: NodeJS.ProcessEnv): Pool {
  const url = env.LIFEOS_API_DATABASE_URL?.trim();
  if (url === undefined || url === '') {
    throw new Error('LIFEOS_API_DATABASE_URL is required for the auth module.');
  }
  return new Pool({
    connectionString: url,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    application_name: 'lifeos_api',
  });
}
