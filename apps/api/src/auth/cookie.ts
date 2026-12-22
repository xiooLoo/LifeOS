export const SESSION_COOKIE_NAME = 'lifeos_session';

export type SessionCookieOptions = {
  name?: string;
  maxAgeSeconds: number;
  secure: boolean;
};

export type ClearSessionCookieOptions = {
  name?: string;
  secure: boolean;
};

/** Extract a single cookie value from a Cookie header. Returns null when absent/empty. */
export function parseCookieHeader(
  header: string | string[] | undefined,
  name: string,
): string | null {
  if (header === undefined) {
    return null;
  }
  const raw = Array.isArray(header) ? header.join('; ') : header;
  for (const part of raw.split(';')) {
    const trimmed = part.trim();
    if (trimmed === '') {
      continue;
    }
    const separator = trimmed.indexOf('=');
    if (separator <= 0) {
      continue;
    }
    const key = trimmed.slice(0, separator).trim();
    if (key !== name) {
      continue;
    }
    const value = trimmed.slice(separator + 1).trim();
    return value === '' ? null : value;
  }
  return null;
}

/** Serialize the opaque session cookie with HttpOnly, Secure, SameSite=Strict and Path=/. */
export function serializeSessionCookie(token: string, options: SessionCookieOptions): string {
  const name = options.name ?? SESSION_COOKIE_NAME;
  const maxAge = Math.max(0, Math.floor(options.maxAgeSeconds));
  const parts = [`${name}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAge}`];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

/** Cookie value that immediately expires the session cookie. */
export function clearSessionCookie(options: ClearSessionCookieOptions): string {
  const name = options.name ?? SESSION_COOKIE_NAME;
  const parts = [
    `${name}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}
