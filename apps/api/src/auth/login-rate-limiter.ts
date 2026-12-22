export type RateLimitDecision = {
  allowed: boolean;
  retryAfterSeconds: number;
};

type AttemptEntry = {
  failures: number;
  windowStartedAt: number;
  blockedUntil: number;
};

/**
 * In-memory sliding-window login failure limiter (single process, V0.1).
 *
 * A key (normalized login name) is blocked for `windowMs` once it reaches
 * `maxAttempts` consecutive failures inside the window. Successful login resets it.
 */
export class LoginRateLimiter {
  private readonly entries = new Map<string, AttemptEntry>();

  constructor(
    private readonly maxAttempts: number,
    private readonly windowMs: number,
    private readonly maxEntries = 10_000,
  ) {
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
      throw new RangeError('maxAttempts must be an integer >= 1');
    }
    if (!Number.isFinite(windowMs) || windowMs < 1) {
      throw new RangeError('windowMs must be a positive number');
    }
  }

  check(key: string, now: number): RateLimitDecision {
    const entry = this.entries.get(key);
    if (entry === undefined) {
      return { allowed: true, retryAfterSeconds: 0 };
    }
    if (entry.blockedUntil > now) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((entry.blockedUntil - now) / 1000)),
      };
    }
    const blockExpired = entry.blockedUntil > 0 && entry.blockedUntil <= now;
    const staleWindow = entry.blockedUntil === 0 && now - entry.windowStartedAt >= this.windowMs;
    if (blockExpired || staleWindow) {
      this.entries.delete(key);
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  recordFailure(key: string, now: number): void {
    const existing = this.entries.get(key);
    if (existing === undefined) {
      this.entries.set(key, {
        failures: 1,
        windowStartedAt: now,
        blockedUntil: this.maxAttempts <= 1 ? now + this.windowMs : 0,
      });
      this.prune(now);
      return;
    }
    const blockExpired = existing.blockedUntil > 0 && existing.blockedUntil <= now;
    const staleWindow =
      existing.blockedUntil === 0 && now - existing.windowStartedAt >= this.windowMs;
    if (blockExpired || staleWindow) {
      this.entries.set(key, {
        failures: 1,
        windowStartedAt: now,
        blockedUntil: this.maxAttempts <= 1 ? now + this.windowMs : 0,
      });
      return;
    }
    existing.failures += 1;
    if (existing.failures >= this.maxAttempts) {
      existing.blockedUntil = now + this.windowMs;
    }
  }

  reset(key: string): void {
    this.entries.delete(key);
  }

  private prune(now: number): void {
    if (this.entries.size <= this.maxEntries) {
      return;
    }
    for (const [key, entry] of this.entries) {
      const blockExpired = entry.blockedUntil > 0 && entry.blockedUntil <= now;
      const staleWindow = entry.blockedUntil === 0 && now - entry.windowStartedAt >= this.windowMs;
      if (blockExpired || staleWindow) {
        this.entries.delete(key);
      }
    }
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.entries.delete(oldestKey);
    }
  }
}
