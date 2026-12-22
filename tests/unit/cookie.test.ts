import { describe, expect, it } from 'vitest';
import {
  SESSION_COOKIE_NAME,
  clearSessionCookie,
  parseCookieHeader,
  serializeSessionCookie,
} from '../../apps/api/src/auth/cookie.ts';

describe('session cookie helpers', () => {
  it('parses a named cookie out of a multi-cookie header', () => {
    const header = `theme=dark; ${SESSION_COOKIE_NAME}=abc_def-123; other=1`;
    expect(parseCookieHeader(header, SESSION_COOKIE_NAME)).toBe('abc_def-123');
    expect(parseCookieHeader([header], SESSION_COOKIE_NAME)).toBe('abc_def-123');
  });

  it('returns null for missing, empty or unrelated cookies', () => {
    expect(parseCookieHeader(undefined, SESSION_COOKIE_NAME)).toBeNull();
    expect(parseCookieHeader('', SESSION_COOKIE_NAME)).toBeNull();
    expect(parseCookieHeader('theme=dark', SESSION_COOKIE_NAME)).toBeNull();
    expect(parseCookieHeader(`${SESSION_COOKIE_NAME}=`, SESSION_COOKIE_NAME)).toBeNull();
    expect(parseCookieHeader(`lifeos_session_extra=abc`, SESSION_COOKIE_NAME)).toBeNull();
  });

  it('serializes secure HttpOnly SameSite cookies with Max-Age and Path', () => {
    const cookie = serializeSessionCookie('token-value', {
      maxAgeSeconds: 3600,
      secure: true,
    });
    expect(cookie).toBe(
      'lifeos_session=token-value; Path=/; HttpOnly; SameSite=Strict; Max-Age=3600; Secure',
    );
  });

  it('omits Secure only when explicitly disabled and honours a custom cookie name', () => {
    const cookie = serializeSessionCookie('v', {
      name: 'custom',
      maxAgeSeconds: 10.9,
      secure: false,
    });
    expect(cookie).toBe('custom=v; Path=/; HttpOnly; SameSite=Strict; Max-Age=10');
    expect(cookie).not.toContain('Secure');
  });

  it('clears the cookie with an expired Max-Age', () => {
    const cookie = clearSessionCookie({ secure: true });
    expect(cookie).toContain('lifeos_session=;');
    expect(cookie).toContain('Max-Age=0');
    expect(cookie).toContain('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Secure');
  });
});
