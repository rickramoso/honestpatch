// Naive query string appender
export function mergeQuery(rawUrl, params) {
  const qs = Object.entries(params)
    .map(([k, v]) => `${k}=${v}`)
    .join('&')
  return qs ? `${rawUrl}?${qs}` : rawUrl
}
