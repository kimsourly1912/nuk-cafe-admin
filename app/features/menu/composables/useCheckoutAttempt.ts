import type { PlaceOrderInput } from '#shared/contracts/orders'

const STORAGE_KEY = 'nuk-cafe:checkout-attempt'
// The server keeps placement keys for 24 hours from commit. Start the clock before sending.
const ATTEMPT_MS = 24 * 60 * 60 * 1000

interface CheckoutAttempt {
  key: string
  fingerprint: string
  branchId: string
  expectedTotalMinor: number
  expectedUnitPricesMinor?: number[]
  expiresAt: number
}

/** Pending placement in this tab, including across reloads. The body and identity stay in memory. */
export function useCheckoutAttempt() {
  const memory = useState<CheckoutAttempt | null>(STORAGE_KEY)

  function read(): CheckoutAttempt | null {
    const current = memory.value
    if (current !== undefined || import.meta.server) return current ?? null
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY)
      return raw ? JSON.parse(raw) as CheckoutAttempt : null
    }
    catch {
      return null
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

  function match(fingerprint: string) {
    const previous = read()
    if (previous && previous.expiresAt > Date.now() && previous.fingerprint === fingerprint) return previous
  }

  function start(body: PlaceOrderInput, fingerprint: string) {
    const key = crypto.randomUUID()
    write({
      key,
      fingerprint,
      branchId: body.branchId,
      expectedTotalMinor: body.expectedTotalMinor,
      expectedUnitPricesMinor: body.expectedUnitPricesMinor,
      expiresAt: Date.now() + ATTEMPT_MS,
    })
    return key
  }

  function hasPending(branchId: string | undefined) {
    const previous = read()
    return Boolean(previous && previous.branchId === branchId && previous.expiresAt > Date.now())
  }

  return { match, start, hasPending, clear, clearCart }
}

export async function checkoutFingerprint(body: Omit<PlaceOrderInput, 'expectedTotalMinor' | 'expectedUnitPricesMinor'>, slug: string, userId: string): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([slug, userId, body]))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}
