// Naive retry delay calculator
export function computeRetryDelay({ attempt = 1, baseMs = 1000, maxMs = 30000, retryAfter = null, nowMs = Date.now() }) {
  if (retryAfter) {
    return Number(retryAfter) * 1000
  }
  return baseMs * Math.pow(2, attempt)
}
