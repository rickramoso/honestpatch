// Naive Map cache without LRU promotion or TTL cleanup
export function createLruCache({ capacity, defaultTtlMs = 0 }) {
  const store = new Map()
  return {
    set(key, value, nowMs = 0, ttlMs = defaultTtlMs) {
      if (store.size >= capacity) {
        const firstKey = store.keys().next().value
        store.delete(firstKey)
      }
      store.set(key, { value, expiresAt: ttlMs > 0 ? nowMs + ttlMs : Infinity })
    },
    get(key, nowMs = 0) {
      const item = store.get(key)
      if (!item) return undefined
      if (nowMs >= item.expiresAt) {
        store.delete(key)
        return undefined
      }
      return item.value
    },
    size(nowMs = 0) {
      return store.size
    }
  }
}
