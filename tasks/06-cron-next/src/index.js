// Minimal cron evaluator (only handles exact minute/hour)
export function nextCronRun(expr, fromDate) {
  const [minStr, hourStr] = expr.trim().split(/\s+/)
  const d = new Date(fromDate.getTime() + 60_000)
  d.setUTCSeconds(0, 0)
  if (minStr !== '*') d.setUTCMinutes(Number(minStr))
  if (hourStr !== '*') d.setUTCHours(Number(hourStr))
  return d
}
