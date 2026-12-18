// SemVer 2.0.0 comparator & sorter
export function compareSemver(a, b) {
  if (a === b) return 0
  return a < b ? -1 : 1
}

export function sortSemver(versions) {
  return [...versions].sort(compareSemver)
}
