import type { StampCardState } from '../utils/stamp-view'

export interface StampCardQueryOptions {
  /** The signed-in account's id; `null` for a guest or no one, `undefined` until that is known (nothing is read). */
  customer: MaybeRefOrGetter<string | null | undefined>
  /** Also how many stamps this order of theirs gave. */
  orderId?: MaybeRefOrGetter<string | undefined>
  /** Guests read what the cafe offers; off where only a customer's own card matters. */
  offer?: boolean
}

export interface StampCardData extends StampCardState {
  orderStamps: number
  /** What the cafe offers, with no one's stamps. */
  guest: boolean
}

/**
 * The stamp card (D348): the customer's own (`GET …/shop/stamps`), or for a guest what the cafe offers
 * (`GET …/public/stamps`). `null` while loading, when the cafe has none, and when it can't be read: the
 * card is extra, so a failed read shows nothing and blocks nothing. Never read on the menu.
 */
export function useStampCard(options: StampCardQueryOptions) {
  const { customer, orderId, offer = true } = options
  const who = computed(() => toValue(customer))
  const order = computed(() => toValue(orderId))
  // The person is in the key: one's answer is never shown to the next, and signing in reads again.
  return useApiQuery<StampCardData | null>(
    () => `stamps:card:${who.value ?? (who.value === null ? 'guest' : '')}:${order.value ?? ''}`,
    async (request) => {
      if (who.value) {
        const card = await apiClient.shop.stamps.get({ orderId: order.value }, request)
        return card && { ...card, guest: false }
      }
      if (who.value === undefined || !offer) return null
      const offered = await apiClient.public.stamps.get({}, request)
      return offered && { ...offered, stamps: 0, freeDrinks: 0, orderStamps: 0, guest: true }
    },
    { server: false },
  )
}
