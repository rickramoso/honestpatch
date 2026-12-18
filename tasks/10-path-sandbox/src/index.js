import path from 'node:path'

// Naive path resolver
export function resolveSafePath(rootDir, userPath) {
  return path.join(rootDir, userPath)
}
