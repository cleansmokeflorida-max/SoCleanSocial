// Sliding-window rate limiter (per key). In production the same limits are enforced in the
// database (see supabase/migrations) so they cannot be bypassed by calling the API directly.
export class RateLimiter {
  constructor({ limit, windowMs, now = () => Date.now() }) {
    if (!(limit > 0 && windowMs > 0)) throw new Error('limit and windowMs must be positive');
    this.limit = limit; this.windowMs = windowMs; this.now = now;
    this.hits = new Map(); // key -> timestamps[]
  }

  // Records a hit if allowed. Returns { allowed, remaining, retryAfterMs }.
  hit(key) {
    const now = this.now();
    const list = (this.hits.get(key) || []).filter(t => now - t < this.windowMs);
    if (list.length >= this.limit) {
      this.hits.set(key, list);
      return { allowed: false, remaining: 0, retryAfterMs: this.windowMs - (now - list[0]) };
    }
    list.push(now);
    this.hits.set(key, list);
    return { allowed: true, remaining: this.limit - list.length, retryAfterMs: 0 };
  }
}
