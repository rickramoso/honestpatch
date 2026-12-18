// Fixed-window rate limiter (buggy across window boundaries)
export function createRateLimiter({ limit, windowMs }) {
  const buckets = new Map()
  return {
    allow(key, nowMs) {
      const bucket = Math.floor(nowMs / windowMs)
      const entry = buckets.get(key) || { bucket, count: 0 }
      if (entry.bucket !== bucket) {
        entry.bucket = bucket
        entry.count = 0
      }
      if (entry.count < limit) {
        entry.count++
        buckets.set(key, entry)
        return { allowed: true, remaining: limit - entry.count, retryAfterMs: 0 }
      }
      return { allowed: false, remaining: 0, retryAfterMs: (bucket + 1) * windowMs - nowMs }
    }
  }
}
