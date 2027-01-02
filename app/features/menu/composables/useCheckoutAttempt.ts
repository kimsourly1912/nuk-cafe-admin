import type { PlaceOrderInput } from '#shared/contracts/orders'
import type { SessionSurface } from '~/composables/useSessionIdentity'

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
  /** It used the free drink (D346): the same order again after a reload says so too. */
  useFreeDrink?: boolean
  /** Sent without an account: it stays through that person's own sign-in on the customer site. */
  guest?: boolean
}

interface StartOptions {
  body: PlaceOrderInput
  fingerprint: string
  guest: boolean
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

  function match(fingerprint: string) {
    const previous = read()
    if (previous && previous.expiresAt > Date.now() && previous.fingerprint === fingerprint) return previous
  }

  /**
   * The identity changed. A guest who signs in or up may already have an order at the counter, so
   * checkout keeps the attempt once and asks before a new order (its fingerprint no longer matches).
   * Every other change ends it: signing out, a workspace's sign-in, another account.
   */
  function sessionChanged(change: { signedIn: boolean, source?: SessionSurface }) {
    const previous = read()
    if (previous?.guest && change.signedIn && change.source === 'account') write({ ...previous, guest: false })
    else write(null)
  }

  function start(options: StartOptions) {
    const { body, fingerprint, guest } = options
    const key = crypto.randomUUID()
    write({
      key,
      fingerprint,
      branchId: body.branchId,
      expectedTotalMinor: body.expectedTotalMinor,
      expectedUnitPricesMinor: body.expectedUnitPricesMinor,
      expiresAt: Date.now() + ATTEMPT_MS,
      guest,
      useFreeDrink: body.useFreeDrink,
    })
    return key
  }

  function hasPending(branchId: string | undefined) {
    const previous = read()
    return Boolean(previous && previous.branchId === branchId && previous.expiresAt > Date.now())
  }

  /** The order without an answer at this branch used the free drink, which may be held by it now. */
  function usedFreeDrink(branchId: string | undefined) {
    return hasPending(branchId) && Boolean(read()?.useFreeDrink)
  }

  /** An order whose answer never came, at any branch: this device's question about guest orders asks for it too (D317). */
  const uncertain = computed(() => (read()?.expiresAt ?? 0) > Date.now())

  return { match, start, hasPending, usedFreeDrink, uncertain, sessionChanged, clear }
}

/** The branch names the cafe: its web address isn't part of it, since that can change (D319). */
export async function checkoutFingerprint(body: Omit<PlaceOrderInput, 'expectedTotalMinor' | 'expectedUnitPricesMinor'>, userId: string): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([userId, body]))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}
