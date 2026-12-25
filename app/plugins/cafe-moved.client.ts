import { useIntervalFn } from '@vueuse/core'

/** How often a page that has to move looks whether it can. */
const CHECK_MS = 1000

/**
 * A page left open at a cafe's former address opens itself at the new one (D319, `useCafeMoved`): at
 * once when nothing could be lost, otherwise as soon as the form is saved or closed, the payment is
 * done or the order is placed. `<CafeMovedBanner>` says so meanwhile, with a button.
 */
export default defineNuxtPlugin(() => {
  const moved = useCafeMoved()
  const waiting = useCafeMoveWaiting()
  const pending = usePendingMutationCount()
  const { hasUnsavedChanges } = useLeaveGuard()

  function check() {
    const { pathname, search, hash } = window.location
    const target = moved.newAddress(`${pathname}${search}${hash}`)
    waiting.value = Boolean(target) && (pending.value > 0 || hasUnsavedChanges.value || moved.held() || dialogOpen() || typing())
    if (!target || waiting.value) return
    pause()
    moved.carryDrafts()
    window.location.replace(target)
  }

  const { pause, resume } = useIntervalFn(check, CHECK_MS, { immediate: false })
  watch(moved.movedTo, (to) => {
    if (to) resume()
  })
})

/** A dialog or side panel: an order being paid, a form, a question. */
const dialogOpen = () => document.querySelector('[role="dialog"], [role="alertdialog"]') !== null

/** The caret is in a field with text: a search, a note, a message. */
function typing() {
  const field = document.activeElement
  return (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && field.value !== ''
}
