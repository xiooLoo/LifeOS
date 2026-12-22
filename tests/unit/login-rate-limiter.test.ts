import { describe, expect, it } from 'vitest';
import { LoginRateLimiter } from '../../apps/api/src/auth/login-rate-limiter.ts';

describe('LoginRateLimiter', () => {
  it('blocks a key after consecutive failures and reports retry-after seconds', () => {
    const limiter = new LoginRateLimiter(3, 60_000);
    expect(limiter.check('owner', 1000).allowed).toBe(true);
    limiter.recordFailure('owner', 1000);
    limiter.recordFailure('owner', 2000);
    limiter.recordFailure('owner', 3000);

    const blocked = limiter.check('owner', 3000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(60);
    expect(limiter.check('other', 3000).allowed).toBe(true);
  });

  it('unblocks after the window expires and resets failures', () => {
    const limiter = new LoginRateLimiter(2, 10_000);
    limiter.recordFailure('owner', 0);
    limiter.recordFailure('owner', 100);
    expect(limiter.check('owner', 200).allowed).toBe(false);

    expect(limiter.check('owner', 10_101).allowed).toBe(true);
    limiter.recordFailure('owner', 10_101);
    expect(limiter.check('owner', 10_102).allowed).toBe(true);
  });

  it('resets on successful login', () => {
    const limiter = new LoginRateLimiter(2, 10_000);
    limiter.recordFailure('owner', 0);
    limiter.reset('owner');
    limiter.recordFailure('owner', 100);
    expect(limiter.check('owner', 101).allowed).toBe(true);
  });

  it('validates constructor arguments', () => {
    expect(() => new LoginRateLimiter(0, 1000)).toThrow();
    expect(() => new LoginRateLimiter(1, 0)).toThrow();
  });
});
