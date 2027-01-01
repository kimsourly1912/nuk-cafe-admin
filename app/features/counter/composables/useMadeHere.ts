import { useLocalStorage } from '@vueuse/core'

/** Enough for the orders still unpaid on one device. */
const KEPT = 50

/**
 * The ids of the orders made on this device (D339): its queue doesn't ring or mark them new, in any
 * of its tabs. Ids only, so nothing of the order or the person who made it is kept.
 */
export function useMadeHere() {
  const ids = useLocalStorage<string[]>('counter:made-here', [])
  const madeHere = computed<ReadonlySet<string>>(() => new Set(ids.value))

  function note(orderId: string) {
    ids.value = [...ids.value.filter(id => id !== orderId), orderId].slice(-KEPT)
  }

  return { madeHere, note }
}
