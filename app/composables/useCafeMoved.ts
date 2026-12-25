import { tryOnScopeDispose } from '@vueuse/core'

interface CafeMove { from: string, to: string }

const useMove = () => useState<CafeMove | null>('cafe:moved', () => null)
const useHolds = () => useState('cafe:moved-holds', () => shallowReactive(new Set<() => boolean>()))

/**
 * The cafe on screen got a new web address (D142, D319). The server forwards a request to a former
 * address (307), so a page left open keeps working: nothing fails, nothing is sent twice. The
 * forwarded answer is how the page learns the new address; `plugins/cafe-moved.client.ts` then opens
 * it there, once nothing typed or unpaid could be lost.
 */
export function useCafeMoved() {
  const move = useMove()
  const holds = useHolds()

  /** Every answer of our API: one that was forwarded names the cafe's current address. */
  function noteResponse(response: Pick<Response, 'redirected' | 'url'>) {
    if (!response.redirected) return
    const from = splitTenantUrl(window.location.pathname)?.slug
    const { origin, pathname } = new URL(response.url)
    const to = splitTenantUrl(pathname.replace(/^\/api(?=\/)/, ''))?.slug
    if (from && to && from !== to && origin === window.location.origin) move.value = { from, to }
  }

  /** The current address of a page at the former one; `null` when it hasn't moved. */
  function newAddress(fullPath: string): string | null {
    const page = splitTenantUrl(fullPath)
    return move.value && page?.slug === move.value.from ? tenantUrl(move.value.to, page.path) : null
  }

  /** Before leaving for the new address: kept form drafts are offered there. */
  function carryDrafts() {
    if (move.value) createFormDraftStore(browserDraftStorage()).moveTenant(move.value.from, move.value.to)
  }

  /** Keeps the page where it is while `active` holds: input no form registers (`useUnsavedChanges`), a payment. */
  function hold(active: () => boolean) {
    holds.value.add(active)
    tryOnScopeDispose(() => holds.value.delete(active))
  }

  return {
    /** The cafe's current address, once this page knows it moved. */
    movedTo: computed(() => move.value?.to ?? null),
    noteResponse,
    newAddress,
    carryDrafts,
    hold,
    held: () => [...holds.value].some(active => active()),
  }
}

/** Set while the page waits to move (`<CafeMovedBanner>`). */
export const useCafeMoveWaiting = () => useState('cafe:moved-waiting', () => false)
