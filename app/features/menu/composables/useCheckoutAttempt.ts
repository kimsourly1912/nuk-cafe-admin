import type { PlaceOrderInput } from '#shared/contracts/orders'

const STORAGE_KEY = 'nuk-cafe:checkout-attempt'
// The server keeps placement keys for 24 hours from commit. Start the clock before sending.
const ATTEMPT_MS = 24 * 60 * 60 * 1000

interface CheckoutAttempt {
  key: string
  fingerprint: string
  branchId: string
  expectedTotalMinor: number
  expiresAt: number
}

/** Pending placement in this tab, including across reloads. The body and identity stay in memory. */
export function useCheckoutAttempt() {
  const memory = useState<CheckoutAttempt | null>(STORAGE_KEY, () => null)

  function read(): CheckoutAttempt | null {
    if (import.meta.server) return null
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY)
      return raw ? JSON.parse(raw) as CheckoutAttempt : memory.value
    }
    catch {
      return memory.value
    }
  }

  function write(attempt: CheckoutAttempt | null) {
    memory.value = attempt
    if (import.meta.server) return
    try {
      if (attempt) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(attempt))
      else sessionStorage.removeItem(STORAGE_KEY)
    }
    catch {
      // Storage can be blocked. Same-page retries still share the key in memory.
    }
  }

  function clear(key?: string) {
    if (!key || read()?.key === key) write(null)
  }

  function clearCart(branchId: string) {
    if (read()?.branchId === branchId) clear()
  }

  async function prepare(body: PlaceOrderInput, slug: string, userId: string, assertCurrent: () => void) {
    const { expectedTotalMinor, ...input } = body
    const fingerprint = await checkoutFingerprint(input, slug, userId)
    assertCurrent()
    const previous = read()
    // Replay the accepted total if only the shop's price changed. If the first request never
    // committed, the server's normal price guard refuses this old total before writing.
    if (previous && previous.expiresAt > Date.now() && previous.fingerprint === fingerprint) {
      return { body: { ...body, expectedTotalMinor: previous.expectedTotalMinor }, key: previous.key }
    }
    const key = crypto.randomUUID()
    write({ key, fingerprint, branchId: body.branchId, expectedTotalMinor, expiresAt: Date.now() + ATTEMPT_MS })
    return { body, key }
  }

  return { prepare, clear, clearCart }
}

async function checkoutFingerprint(body: Omit<PlaceOrderInput, 'expectedTotalMinor'>, slug: string, userId: string): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([slug, userId, body]))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}
