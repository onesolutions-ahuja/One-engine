import {McpError} from './errors.js';

export type RateLimitOptions = {perMinute: number; burst: number};

type Bucket = {tokens: number; updatedAt: number};

/**
 * A token bucket per credential. Bursts are absorbed up to `burst`, then refill at
 * `perMinute / 60`. State is per process; with several instances each keeps its own budget,
 * which still caps every token (the effective limit is per instance).
 */
export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  constructor(private readonly options: RateLimitOptions, private readonly now: () => number = Date.now) {}

  private sweep(at: number): void {
    if (this.buckets.size < 1000) return;
    for (const [key, bucket] of this.buckets) {
      if (at - bucket.updatedAt > 10 * 60_000) this.buckets.delete(key);
    }
  }

  /** Throws `rate_limited` with a retry hint when the credential is out of budget. */
  take(key: string): void {
    const at = this.now();
    this.sweep(at);
    const burst = Math.max(1, this.options.burst);
    const refillPerMs = Math.max(0, this.options.perMinute) / 60_000;
    const bucket = this.buckets.get(key) ?? {tokens: burst, updatedAt: at};
    const refilled = Math.min(burst, bucket.tokens + (at - bucket.updatedAt) * refillPerMs);
    if (refilled < 1) {
      const waitMs = Math.ceil((1 - refilled) / Math.max(refillPerMs, 1e-9));
      bucket.tokens = refilled;
      bucket.updatedAt = at;
      this.buckets.set(key, bucket);
      throw new McpError('rate_limited', `Rate limit reached for this token; retry in ${Math.max(1, Math.ceil(waitMs / 1000))}s`, {
        retry_after_seconds: Math.max(1, Math.ceil(waitMs / 1000)),
        per_minute: this.options.perMinute,
        burst
      });
    }
    bucket.tokens = refilled - 1;
    bucket.updatedAt = at;
    this.buckets.set(key, bucket);
  }
}
