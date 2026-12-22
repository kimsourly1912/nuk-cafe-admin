import { REFUND_DAYS } from '#shared/contracts/order-values'

const REFUND_WINDOW_MS = REFUND_DAYS * 86_400_000
const MAX_TIMEOUT_MS = 2_147_483_647

/** Tracks the refund cutoff while the detail panel or its dialog is open. */
export function useRefundWindow(paidAt: () => string | null | undefined) {
  const cutoff = computed(() => {
    const paid = paidAt()
    const time = paid ? Date.parse(paid) : NaN
    return Number.isFinite(time) ? time + REFUND_WINDOW_MS : -Infinity
  })
  const expired = ref(false)
  function checkExpired() {
    // Like the API, allow exactly 30 days.
    expired.value = Date.now() > cutoff.value
    return expired.value
  }

  watch(cutoff, (deadline, _, onCleanup) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    function schedule() {
      if (checkExpired() || !import.meta.client) return
      // The 30-day window can exceed the browser's maximum timeout.
      timer = setTimeout(schedule, Math.min(MAX_TIMEOUT_MS, deadline - Date.now() + 1))
    }
    schedule()
    onCleanup(() => clearTimeout(timer))
  }, { immediate: true })

  return { expired, checkExpired }
}
