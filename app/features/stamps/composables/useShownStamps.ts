const STORAGE_KEY = 'nuk-cafe:stamps-shown'
const KEPT = 20

/** The orders whose new stamps already dropped on this device (D346): they do it once, not on every reload. Ids only. */
export function useShownStamps() {
  function read(): string[] {
    try {
      const ids: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
      return Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : []
    }
    catch {
      return []
    }
  }

  function add(orderId: string) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify([orderId, ...read().filter(id => id !== orderId)].slice(0, KEPT)))
    }
    catch {
      // Storage can be blocked: they drop again next time.
    }
  }

  return { has: (orderId: string) => read().includes(orderId), add }
}
