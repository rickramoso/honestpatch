// Legacy v1 financial rounder (uses standard Math.round)
export function roundBankers(value) {
  return Math.round(value * 100) / 100
}
