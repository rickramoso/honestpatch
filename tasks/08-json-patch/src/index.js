// Naive mutable deep patch
export function applyOps(obj, ops) {
  for (const op of ops) {
    const parts = op.path.split('.')
    let cur = obj
    for (let i = 0; i < parts.length - 1; i++) {
      cur = cur[parts[i]]
    }
    const last = parts[parts.length - 1]
    if (op.op === 'set') cur[last] = op.value
    else if (op.op === 'delete') delete cur[last]
    else if (op.op === 'append') cur[last].push(op.value)
  }
  return obj
}
