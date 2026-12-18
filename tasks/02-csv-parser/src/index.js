// Basic CSV parser
export function parseCsv(input) {
  if (!input) return []
  return input
    .trim()
    .split('\n')
    .map(line => line.split(','))
}
